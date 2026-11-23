"""Read the LiDAR: the NYC 2021 flight (Eagleview, 12 to 21 May 2021, LAS 1.4 point format 6, EPSG:2263
US ft, NAVD88 US ft), 2500 ft tiles from ftp://ftp.gis.ny.gov/elevation/LIDAR/NYC_2021/ named
f"{x0//1000}{y0//1000}". Each tile is downloaded (with resume, a few connections at once), rasterised
into its window of the 0.5 m grid (ground and water means, high-vegetation and building maxima, the
first-return surface) as int16 centimetres in tiles/<tile>.npz, and deleted; a rerun skips the tiles
already rasterised. The windows are then merged into whole-grid float32 rasters.
"""
from __future__ import annotations

import datetime as dt
import ftplib
import json
import queue
import struct
import threading
import time
from pathlib import Path

import numpy as np
from numpy.typing import ArrayLike

from lay_the_scan_grid import Grid, log
from measure_in_local_metres import FRAME_CRS, US_FT_M, Frame, point_in_ring

FTP_HOST = "ftp.gis.ny.gov"
FTP_DIR = "/elevation/LIDAR/NYC_2021/"
LIDAR_URL = f"ftp://{FTP_HOST}{FTP_DIR}"
TILE_FT = 2500
NOISE = (7, 18)
NODATA16 = -32768


def tiles_for_box(frame: Frame, south: float, north: float, west: float, east: float, board: list | None = None) -> list[str]:
    """Names of the 2500 ft LiDAR tiles that intersect the lat/lon box (sampled densely on both shapes). With `board`
    (rings in local metres, even-odd), only the tiles that also hold some of the board: a long board on a slant fills
    little of its box, and every tile is half a gigabyte."""
    t = np.linspace(0, 1, 60)
    lon = np.r_[west + (east - west) * t, np.full(60, east), east - (east - west) * t, np.full(60, west)]
    lat = np.r_[np.full(60, south), south + (north - south) * t, np.full(60, north), north - (north - south) * t]
    X, Y = frame.to_2263(lon, lat)
    n = 26 if board is None else 51  # a denser sample when the board's outline decides, so a tile it only grazes is not missed
    out = []
    for x0 in range(int(X.min() // TILE_FT * TILE_FT), int(X.max()) + 1, TILE_FT):
        for y0 in range(int(Y.min() // TILE_FT * TILE_FT), int(Y.max()) + 1, TILE_FT):
            gx, gy = np.meshgrid(np.linspace(x0, x0 + TILE_FT, n), np.linspace(y0, y0 + TILE_FT, n))
            glon, glat = frame.ft_to_lonlat(gx.ravel(), gy.ravel())
            wanted = (glon >= west) & (glon <= east) & (glat >= south) & (glat <= north)
            if board is not None and wanted.any():
                bx, by = frame.from_lonlat(glon[wanted], glat[wanted])
                inside = np.zeros(len(bx), bool)
                for ring in board:
                    inside ^= point_in_ring(bx, by, ring)
                wanted = inside
            if wanted.any():
                # the city's name: x thousands (from 0 again at 1,000,000 ft, east of Harlem's river) then y thousands, as one number
                out.append(str((x0 // 1000 % 1000) * 1000 + y0 // 1000))
    return out


# ── point rasters ────────────────────────────────────────────────────────

def accumulate_points(g: Grid, x: ArrayLike, y: ArrayLike, z: ArrayLike, cls: ArrayLike, first: ArrayLike) -> dict[str, np.ndarray]:
    """0.5 m rasters over the whole grid from one batch of points: ground (class 2) sum and count, water (class 9)
    sum and count, high-vegetation (5) max and count, building (6) max and count, first-return max (DSM, no noise)."""
    out = new_accumulator(g.height, g.width)
    add_points(out, g, x, y, z, cls, first)
    return out


def new_accumulator(h: int, w: int) -> dict[str, np.ndarray]:
    nan = lambda: np.full((h, w), np.nan, np.float32)
    zero = lambda dtype: np.zeros((h, w), dtype)
    return {"ground_sum": zero(np.float64), "ground_n": zero(np.uint32), "water_sum": zero(np.float64),
            "water_n": zero(np.uint32), "veg_max": nan(), "veg_n": zero(np.uint32), "bld_max": nan(),
            "bld_n": zero(np.uint32), "dsm_max": nan()}


def add_points(acc: dict, g: Grid, x: ArrayLike, y: ArrayLike, z: ArrayLike, cls: ArrayLike, first: ArrayLike, r0: int = 0, c0: int = 0) -> None:
    h, w = acc["ground_n"].shape
    col, row = g.cell_of(x, y)
    row, col = row - r0, col - c0
    ok = (row >= 0) & (row < h) & (col >= 0) & (col < w)
    flat = (row * w + col)[ok]
    z = np.asarray(z, np.float64)[ok]
    cls = np.asarray(cls)[ok]
    first = np.asarray(first)[ok]
    n = h * w

    def summed(sel: np.ndarray, key_sum: str, key_n: str) -> None:
        acc[key_sum] += np.bincount(flat[sel], weights=z[sel], minlength=n).reshape(h, w)
        acc[key_n] += np.bincount(flat[sel], minlength=n).reshape(h, w).astype(np.uint32)

    def maxed(sel: np.ndarray, key: str, key_n: str | None = None) -> None:
        a = acc[key].reshape(-1)
        cur = np.where(np.isnan(a), -np.inf, a)
        np.maximum.at(cur, flat[sel], z[sel].astype(np.float32))
        acc[key] = np.where(np.isinf(cur), np.nan, cur).astype(np.float32).reshape(h, w)
        if key_n:
            acc[key_n] += np.bincount(flat[sel], minlength=n).reshape(h, w).astype(np.uint32)

    summed(cls == 2, "ground_sum", "ground_n")
    summed(cls == 9, "water_sum", "water_n")
    maxed(cls == 5, "veg_max", "veg_n")
    maxed(cls == 6, "bld_max", "bld_n")
    maxed(first & ~np.isin(cls, NOISE), "dsm_max")


def _to16(a: np.ndarray) -> np.ndarray:
    out = np.full(a.shape, NODATA16, np.int16)
    ok = np.isfinite(a)
    out[ok] = np.clip(np.round(a[ok] * 100), -32767, 32767).astype(np.int16)
    return out


def _from16(a: np.ndarray) -> np.ndarray:
    out = a.astype(np.float32) / 100
    out[a == NODATA16] = np.nan
    return out


LAS_DTYPE_6 = [("X", "<i4"), ("Y", "<i4"), ("Z", "<i4"), ("intensity", "<u2"), ("returns", "u1"), ("flags", "u1"),
               ("cls", "u1"), ("user", "u1"), ("angle", "<i2"), ("psid", "<u2"), ("gps", "<f8")]


def read_las_header(path: Path) -> dict:
    with open(path, "rb") as f:
        h = f.read(375)
    if h[:4] != b"LASF":
        raise RuntimeError(f"{path.name} is not a LAS file")
    ver = (h[24], h[25])
    global_enc = struct.unpack("<H", h[6:8])[0]
    offset = struct.unpack("<I", h[96:100])[0]
    fmt = h[104] & 0x3F
    rec = struct.unpack("<H", h[105:107])[0]
    n = struct.unpack("<Q", h[247:255])[0] if ver >= (1, 4) else struct.unpack("<I", h[107:111])[0]
    sx, sy, sz, ox, oy, oz = struct.unpack("<6d", h[131:179])
    maxx, minx, maxy, miny, maxz, minz = struct.unpack("<6d", h[179:227])
    return dict(version=f"{ver[0]}.{ver[1]}", fmt=fmt, rec=rec, n=n, offset=offset, scale=(sx, sy, sz),
                off=(ox, oy, oz), bounds=(minx, miny, maxx, maxy, minz, maxz), adjusted_gps=bool(global_enc & 1))


def gps_to_date(t: float, adjusted: bool) -> str:
    sec = t + 1e9 if adjusted else t
    return (dt.datetime(1980, 1, 6) + dt.timedelta(seconds=sec - 18)).strftime("%Y-%m-%d")


def rasterise_tile(path: Path, frame: Frame, g: Grid, chunk: int = 8_000_000) -> tuple[dict, dict]:
    """One LAS tile -> its window of the 0.5 m rasters (int16 centimetres, nodata -32768) and its facts."""
    h = read_las_header(path)
    if h["fmt"] not in (6, 7, 8) or h["rec"] < 30:
        raise RuntimeError(f"{path.name}: point format {h['fmt']}, record {h['rec']} bytes; expected 6 and 30+")
    dtype = np.dtype({"names": [n for n, _ in LAS_DTYPE_6], "formats": [t for _, t in LAS_DTYPE_6],
                      "offsets": [0, 4, 8, 12, 14, 15, 16, 17, 18, 20, 22], "itemsize": h["rec"]})
    pts = np.memmap(path, dtype=dtype, mode="r", offset=h["offset"], shape=(h["n"],))
    minx, miny, maxx, maxy, *_ = h["bounds"]
    fit = frame.tile_fit_2263(minx, miny, maxx, maxy)
    # the tile's window on the grid
    cx, cy = fit(np.array([minx, maxx, maxx, minx]), np.array([miny, miny, maxy, maxy]))
    c_lo, r_lo = g.cell_of(cx.min(), cy.max())
    c_hi, r_hi = g.cell_of(cx.max(), cy.min())
    r0, c0 = max(int(r_lo) - 1, 0), max(int(c_lo) - 1, 0)
    r1, c1 = min(int(r_hi) + 2, g.height), min(int(c_hi) + 2, g.width)
    if r1 <= r0 or c1 <= c0:
        return {}, {"points": int(h["n"]), "inGrid": 0}
    acc = new_accumulator(r1 - r0, c1 - c0)
    (sx, sy, sz), (ox, oy, oz) = h["scale"], h["off"]
    zf = sz * US_FT_M
    gmin, gmax, classes = np.inf, -np.inf, np.zeros(256, np.int64)
    for s in range(0, h["n"], chunk):
        p = np.array(pts[s:s + chunk])
        classes += np.bincount(p["cls"], minlength=256)
        gps = p["gps"][:: max(1, len(p) // 2000)]
        gmin, gmax = min(gmin, float(gps.min())), max(gmax, float(gps.max()))
        keep = np.isin(p["cls"], (2, 5, 6, 9)) | ((p["returns"] & 0x0F) == 1)
        p = p[keep]
        x, y = fit(p["X"] * sx + ox, p["Y"] * sy + oy)
        z = p["Z"] * zf + oz * US_FT_M
        add_points(acc, g, x, y, z, p["cls"], (p["returns"] & 0x0F) == 1, r0, c0)
    del pts
    with np.errstate(invalid="ignore", divide="ignore"):
        ground = acc["ground_sum"] / acc["ground_n"]
        water = acc["water_sum"] / acc["water_n"]
    sat = lambda a: np.minimum(a, 65535).astype(np.uint16)
    out = {"window": np.array([r0, c0, r1, c1]), "ground": _to16(ground), "ground_n": sat(acc["ground_n"]),
           "water": _to16(water), "water_n": sat(acc["water_n"]), "veg": _to16(acc["veg_max"]),
           "veg_n": sat(acc["veg_n"]), "bld": _to16(acc["bld_max"]), "bld_n": sat(acc["bld_n"]),
           "dsm": _to16(acc["dsm_max"])}
    facts = {"points": int(h["n"]), "lasVersion": h["version"], "pointFormat": h["fmt"],
             "classes": {str(i): int(c) for i, c in enumerate(classes) if c},
             "flownFrom": gps_to_date(gmin, h["adjusted_gps"]), "flownTo": gps_to_date(gmax, h["adjusted_gps"]),
             "window": [r0, c0, r1, c1]}
    return out, facts


# ── downloading the tiles ────────────────────────────────────────────────

def ftp_listing() -> set[str]:
    """Tile names the FTP folder holds (tiles wholly over the river or New Jersey were never delivered)."""
    with ftplib.FTP(FTP_HOST, timeout=60) as f:
        f.login("anonymous", "exit12n-scan@")
        return {n.rsplit("/", 1)[-1][:-4] for n in f.nlst(FTP_DIR) if n.endswith(".las")}


def ftp_download(name: str, dest: Path, attempts: int = 5) -> tuple[int, float]:
    """Download one tile with resume (REST); returns (bytes, seconds)."""
    part = dest.with_suffix(dest.suffix + ".part")
    t0 = time.time()
    for attempt in range(1, attempts + 1):
        try:
            with ftplib.FTP(FTP_HOST, timeout=120) as f:
                f.login("anonymous", "exit12n-scan@")
                f.voidcmd("TYPE I")
                size = int(f.size(FTP_DIR + name) or 0)
                have = part.stat().st_size if part.exists() else 0
                if have < size:
                    with open(part, "ab") as out:
                        f.retrbinary(f"RETR {FTP_DIR}{name}", out.write, blocksize=1 << 20, rest=have or None)
            if part.stat().st_size != size:
                raise RuntimeError(f"{name}: got {part.stat().st_size} of {size} bytes")
            part.rename(dest)
            return size, time.time() - t0
        except (OSError, EOFError, ftplib.Error, RuntimeError) as e:
            log(f"tile {name}: download attempt {attempt} failed ({e}); retrying")
            time.sleep(5 * attempt)
    raise RuntimeError(f"{name}: download failed {attempts} times")


def scan_tiles(tiles: list[str], frame: Frame, g: Grid, scratch: Path, tile_dir: Path, connections: int) -> dict:
    """Download (in parallel), rasterise and delete each tile; skip tiles whose npz exists."""
    tile_dir.mkdir(parents=True, exist_ok=True)
    scratch.mkdir(parents=True, exist_ok=True)
    facts_path = tile_dir / "facts.json"
    facts = json.loads(facts_path.read_text()) if facts_path.exists() else {}
    frame_id = "->".join(FRAME_CRS)
    todo = [t for t in tiles if not (tile_dir / f"{t}.npz").exists() or facts.get(t, {}).get("frame") != frame_id]
    log(f"lidar: {len(tiles)} tiles, {len(tiles) - len(todo)} already rasterised, {len(todo)} to fetch "
        f"with {connections} FTP connections")
    jobs: queue.Queue = queue.Queue()
    for t in todo:
        jobs.put(t)
    ready: queue.Queue = queue.Queue()
    slots = threading.Semaphore(connections + 2)  # at most this many tiles on disk at once

    def worker() -> None:
        while True:
            try:
                t = jobs.get_nowait()
            except queue.Empty:
                return
            slots.acquire()
            dest = scratch / f"{t}.las"
            try:
                nbytes, secs = (dest.stat().st_size, 0.0) if dest.exists() else ftp_download(f"{t}.las", dest)
                ready.put((t, dest, nbytes, secs, None))
            except Exception as e:  # reported by the main thread
                ready.put((t, dest, 0, 0.0, e))

    threads = [threading.Thread(target=worker, daemon=True) for _ in range(min(connections, 4, max(len(todo), 1)))]
    for th in threads:
        th.start()
    t_start = time.time()
    failures = []
    for i in range(len(todo)):
        t, dest, nbytes, secs, err = ready.get()
        try:
            if err:
                failures.append(t)
                log(f"tile {t}: FAILED to download ({err})")
                continue
            log(f"tile {t}: downloaded {nbytes / 1e6:.0f} MB in {secs:.0f} s ({nbytes / 1e6 / max(secs, 1e-3):.1f} MB/s)")
            t0 = time.time()
            arrays, f = rasterise_tile(dest, frame, g)
            if arrays:
                np.savez_compressed(tile_dir / f"{t}.npz", **arrays)
            else:
                np.savez_compressed(tile_dir / f"{t}.npz", window=np.array([0, 0, 0, 0]))
            f.update(bytes=nbytes, downloadS=round(secs, 1), rasteriseS=round(time.time() - t0, 1), frame=frame_id)
            facts[t] = f
            facts_path.write_text(json.dumps(facts, indent=1))
            log(f"tile {t}: {f['points'] / 1e6:.1f}M points, flown {f['flownFrom']}..{f['flownTo']}, "
                f"rasterised in {f['rasteriseS']} s ({i + 1}/{len(todo)}, {time.time() - t_start:.0f} s so far)")
        finally:
            if dest.exists():
                dest.unlink()
            slots.release()
    for th in threads:
        th.join()
    if failures:
        raise RuntimeError(f"tiles not scanned: {failures}; rerun to retry them")
    return {t: facts[t] for t in tiles}


def mosaic(tiles: list[str], g: Grid, tile_dir: Path) -> dict[str, np.ndarray]:
    """Merge the per-tile windows into whole-grid float32 rasters (metres)."""
    H, W = g.height, g.width
    gsum = np.zeros((H, W), np.float64)
    gn = np.zeros((H, W), np.uint32)
    wsum = np.zeros((H, W), np.float64)
    wn = np.zeros((H, W), np.uint32)
    vn = np.zeros((H, W), np.uint32)
    bn = np.zeros((H, W), np.uint32)
    veg = np.full((H, W), np.nan, np.float32)
    bld = np.full((H, W), np.nan, np.float32)
    dsm = np.full((H, W), np.nan, np.float32)
    for t in tiles:
        d = np.load(tile_dir / f"{t}.npz")
        r0, c0, r1, c1 = d["window"].tolist()
        if r1 <= r0:
            continue
        s = np.s_[r0:r1, c0:c1]
        n = d["ground_n"].astype(np.uint32)
        gsum[s] += np.nan_to_num(_from16(d["ground"])) * n
        gn[s] += n
        n = d["water_n"].astype(np.uint32)
        wsum[s] += np.nan_to_num(_from16(d["water"])) * n
        wn[s] += n
        vn[s] += d["veg_n"]
        bn[s] += d["bld_n"]
        veg[s] = np.fmax(veg[s], _from16(d["veg"]))
        bld[s] = np.fmax(bld[s], _from16(d["bld"]))
        dsm[s] = np.fmax(dsm[s], _from16(d["dsm"]))
    with np.errstate(invalid="ignore", divide="ignore"):
        ground = (gsum / gn).astype(np.float32)
        water = (wsum / wn).astype(np.float32)
    return {"ground": ground, "ground_n": gn, "water": water, "veg": veg, "veg_n": vn, "bld": bld, "bld_n": bn,
            "dsm": dsm}

