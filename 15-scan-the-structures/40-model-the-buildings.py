"""Model the buildings: the city's 3D Building Model (tnru-abg2, about 2014; CityGML 1.0 LOD2 in
EPSG:2263 feet), read as the one deflated DA13 member range-read out of the 916 MB zip and cached,
parsed for the buildings near the box, projected to local metres and earcut-triangulated, roof
triangles first. Then the footprints standing in 2021 (class-6 returns over at least half) that have
no LOD2 model, and the mask of everything built that keeps roofs and towers out of the canopy.
"""
from __future__ import annotations

import io
import struct
import zlib
from pathlib import Path
from xml.etree import ElementTree as ET

import numpy as np
import httpx

from lay_the_scan_grid import Grid, log, norm_bin, rings_of
from measure_in_local_metres import US_FT_M, Frame, ft_to_m

GML_ZIP = "https://s-media.nyc.gov/agencies/oti/DA_WISE_GML.zip"
GML_MEMBER = "DA_WISE_GMLs/DA13_3D_Buildings_Merged.gml"


def newell_normal(p: np.ndarray) -> np.ndarray:
    q = np.roll(p, -1, axis=0)
    return np.array([np.sum((p[:, 1] - q[:, 1]) * (p[:, 2] + q[:, 2])),
                     np.sum((p[:, 2] - q[:, 2]) * (p[:, 0] + q[:, 0])),
                     np.sum((p[:, 0] - q[:, 0]) * (p[:, 1] + q[:, 1]))])


def triangulate_polygon(rings: list[np.ndarray]) -> np.ndarray:
    """A planar 3D polygon (outer ring, then holes; no repeated closing vertex) -> (3k, 3) triangle vertices,
    each triangle wound like the outer ring (CityGML: counter-clockwise seen from outside)."""
    import mapbox_earcut as earcut
    rings = [r for r in rings if len(r) >= 3]
    if not rings:
        return np.zeros((0, 3))
    n = newell_normal(rings[0])
    ln = np.linalg.norm(n)
    if ln < 1e-9:
        return np.zeros((0, 3))
    n = n / ln
    a = np.array([1.0, 0, 0]) if abs(n[0]) < 0.9 else np.array([0, 1.0, 0])
    u = np.cross(n, a)
    u /= np.linalg.norm(u)
    v = np.cross(n, u)
    pts = np.concatenate(rings)
    centre = pts.mean(axis=0)
    flat = np.c_[(pts - centre) @ u, (pts - centre) @ v]
    ends = np.cumsum([len(r) for r in rings]).astype(np.uint32)
    idx = earcut.triangulate_float64(flat, ends)
    if len(idx) == 0:
        return np.zeros((0, 3))
    tri = pts[idx.reshape(-1, 3)]
    tn = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    flip = tn @ n < 0
    tri[flip] = tri[flip][:, ::-1]
    return tri.reshape(-1, 3)


class _InflateReader(io.RawIOBase):
    """A file-like view of a raw-deflate file, decompressed as it is read."""

    def __init__(self, path: Path) -> None:
        self.f = open(path, "rb")
        self.z = zlib.decompressobj(-15)
        self.buf = b""

    def readable(self) -> bool:
        return True

    def readinto(self, b: bytearray | memoryview) -> int:  # type: ignore[override]
        while len(self.buf) < len(b) and not self.z.eof:
            chunk = self.f.read(1 << 20)
            if not chunk:
                break
            self.buf += self.z.decompress(chunk)
        n = min(len(b), len(self.buf))
        b[:n] = self.buf[:n]
        self.buf = self.buf[n:]
        return n


def fetch_gml_member(client: httpx.Client, cache: Path) -> tuple[Path, dict]:
    """Range-read the one deflated DA13 member out of the 916 MB zip (about 44 MB) into the cache."""
    head = client.get(GML_ZIP, headers={"Range": "bytes=0-0"})
    size = int(head.headers["content-range"].split("/")[1])
    info = {"zipBytes": size, "lastModified": head.headers.get("last-modified")}
    tail = client.get(GML_ZIP, headers={"Range": f"bytes={size - 65536}-{size - 1}"}).content
    i = tail.rfind(b"PK\x05\x06")
    cd_size, cd_off = struct.unpack("<II", tail[i + 12:i + 20])
    cd = client.get(GML_ZIP, headers={"Range": f"bytes={cd_off}-{cd_off + cd_size - 1}"}).content
    p, member = 0, None
    while p < len(cd):
        fields = struct.unpack("<IHHHHHHIIIHHHHHII", cd[p:p + 46])
        meth, csz, usz, nl, el, cl, off = fields[4], fields[8], fields[9], fields[10], fields[11], fields[12], fields[16]
        if cd[p + 46:p + 46 + nl].decode() == GML_MEMBER:
            member = (meth, csz, usz, off)
        p += 46 + nl + el + cl
    if not member:
        raise RuntimeError(f"{GML_MEMBER} not in {GML_ZIP}")
    meth, csz, usz, off = member
    if meth != 8:
        raise RuntimeError(f"{GML_MEMBER} is stored with method {meth}, not deflate")
    info.update(member=GML_MEMBER, compressedBytes=csz, xmlBytes=usz)
    out = cache / "DA13_3D_Buildings_Merged.gml.deflate"
    if out.exists() and out.stat().st_size == csz:
        return out, info
    lh = client.get(GML_ZIP, headers={"Range": f"bytes={off}-{off + 29}"}).content
    n, e = struct.unpack("<HH", lh[26:30])
    start = off + 30 + n + e
    tmp = out.with_suffix(".part")
    with client.stream("GET", GML_ZIP, headers={"Range": f"bytes={start}-{start + csz - 1}"}) as r, open(tmp, "wb") as f:
        for chunk in r.iter_bytes(1 << 20):
            f.write(chunk)
    if tmp.stat().st_size != csz:
        raise RuntimeError(f"GML member: got {tmp.stat().st_size} of {csz} bytes")
    tmp.rename(out)
    return out, info


NS = {"bldg": "http://www.opengis.net/citygml/building/1.0", "gml": "http://www.opengis.net/gml",
      "gen": "http://www.opengis.net/citygml/generics/1.0"}
SURFACES = {f"{{{NS['bldg']}}}RoofSurface": "roof", f"{{{NS['bldg']}}}WallSurface": "wall",
            f"{{{NS['bldg']}}}GroundSurface": "ground"}


def parse_buildings(deflated: Path, box_ft: tuple[float, float, float, float]) -> list[dict]:
    """Buildings whose vertices reach into box_ft (EPSG:2263 bounds, padded): BIN, DOITT_ID and polygons by kind,
    each polygon a list of rings as (n, 3) arrays in feet."""
    bx0, by0, bx1, by1 = box_ft
    tag_b = f"{{{NS['bldg']}}}Building"
    tag_attr = f"{{{NS['gen']}}}stringAttribute"
    tag_val = f"{{{NS['gen']}}}value"
    tag_poly = f"{{{NS['gml']}}}Polygon"
    tag_ext = f"{{{NS['gml']}}}exterior"
    tag_int = f"{{{NS['gml']}}}interior"
    tag_pos = f"{{{NS['gml']}}}posList"
    out, seen = [], 0
    ctx = ET.iterparse(io.BufferedReader(_InflateReader(deflated), 1 << 20), events=("start", "end"))
    root = None
    for ev, el in ctx:
        if root is None:
            root = el
        if ev != "end" or el.tag != tag_b:
            continue
        seen += 1
        attrs = {a.get("name"): (a.findtext(tag_val) or "") for a in el.findall(tag_attr)}
        polys = {"roof": [], "wall": [], "ground": []}
        lo = np.array([np.inf, np.inf])
        hi = -lo
        for surf in el.iter():
            kind = SURFACES.get(surf.tag)
            if not kind:
                continue
            for poly in surf.iter(tag_poly):
                rings = []
                for part in list(poly):
                    if part.tag not in (tag_ext, tag_int):
                        continue
                    txt = part.findtext(f".//{tag_pos}")
                    if not txt:
                        continue
                    a = np.array(txt.split(), float).reshape(-1, 3)
                    if len(a) > 1 and np.allclose(a[0], a[-1]):
                        a = a[:-1]
                    if part.tag == tag_ext:
                        rings.insert(0, a)
                    else:
                        rings.append(a)
                if rings:
                    polys[kind].append(rings)
                    lo = np.minimum(lo, rings[0][:, :2].min(axis=0))
                    hi = np.maximum(hi, rings[0][:, :2].max(axis=0))
        if hi[0] >= bx0 and lo[0] <= bx1 and hi[1] >= by0 and lo[1] <= by1:
            out.append({"bin": attrs.get("BIN"), "doittId": attrs.get("DOITT_ID"), "polys": polys})
        el.clear()
        root.clear()
    log(f"buildings: {seen} LOD2 buildings in DA13, {len(out)} near the box")
    return out


def build_buildings(raw: list[dict], frame: Frame, g: Grid) -> tuple[np.ndarray, list[dict], list]:
    """Project, keep those whose footprint touches the box, triangulate (roof first). Returns the float32 vertex
    array, the per-building index and each kept building's ground rings in local metres."""
    verts, index, grounds, offset = [], [], [], 0
    for b in raw:
        def local(ring: np.ndarray) -> np.ndarray:
            x, y = frame.from_2263(ring[:, 0], ring[:, 1])
            return np.c_[x, y, ring[:, 2] * US_FT_M]
        polys = {k: [[local(r) for r in p] for p in v] for k, v in b["polys"].items()}
        foot = polys["ground"] or polys["roof"] or polys["wall"]
        if not foot:
            continue
        xy = np.concatenate([p[0][:, :2] for p in foot])
        if xy[:, 0].max() < g.x0 or xy[:, 0].min() > g.x1 or xy[:, 1].max() < g.y0 or xy[:, 1].min() > g.y1:
            continue
        parts = {k: [triangulate_polygon(p) for p in v] for k, v in polys.items()}
        roof = np.concatenate(parts["roof"]) if parts["roof"] else np.zeros((0, 3))
        rest = np.concatenate(parts["wall"] + parts["ground"]) if parts["wall"] or parts["ground"] else np.zeros((0, 3))
        tri = np.concatenate([roof, rest])
        if not len(tri):
            continue
        allz = np.concatenate([r[:, 2] for p in polys["roof"] + polys["wall"] + polys["ground"] for r in p])
        groundz = np.concatenate([p[0][:, 2] for p in polys["ground"]]).min() if polys["ground"] else allz.min()
        roofz = np.concatenate([p[0][:, 2] for p in polys["roof"]]).max() if polys["roof"] else allz.max()
        index.append({"bin": norm_bin(b["bin"]), "doittId": b["doittId"], "offset": offset, "count": len(tri),
                      "roofCount": len(roof), "roofZ": round(float(roofz), 2), "groundZ": round(float(groundz), 2)})
        grounds.append([p[0][:, :2] for p in foot])
        verts.append(tri)
        offset += len(tri)
    arr = np.concatenate(verts).astype("<f4") if verts else np.zeros((0, 3), "<f4")
    return arr, index, grounds


def missing_buildings(fps: list[dict], bindex: list[dict], grounds: list, bld_n: np.ndarray, g: Grid, frame: Frame) -> tuple[list[dict], np.ndarray]:
    """Footprints whose BIN has no LOD2 model and which LOD2 footprints cover under half, yet 2021 class-6
    returns cover at least half (15 m² or more); and the mask of every footprint, LOD2 or not."""
    lod2_bins = {norm_bin(b["bin"]) for b in bindex}
    lod2_mask = np.zeros((g.height, g.width), bool)
    for rings in grounds:
        for ring in rings:
            w = g.window_of(ring)
            if w:
                lod2_mask[w[0]:w[2], w[1]:w[3]] |= g.mask([ring], w)
    built = lod2_mask.copy()
    missing = []
    for f in fps:
        if not f.get("geometry"):
            continue
        props = f["properties"]
        for k, rings in enumerate(rings_of(f["geometry"], frame)):
            w = g.window_of(rings[0])
            if not w:
                continue
            m = g.mask(rings, w)
            built[w[0]:w[2], w[1]:w[3]] |= m
            n = int(m.sum())
            if n * g.cell ** 2 < 15:
                continue
            c6 = float((bld_n[w[0]:w[2], w[1]:w[3]][m] > 0).mean())
            covered = float(lod2_mask[w[0]:w[2], w[1]:w[3]][m].mean())
            if k == 0 and norm_bin(props.get("bin")) not in lod2_bins and covered < 0.5 and c6 >= 0.5:
                missing.append({"bin": norm_bin(props.get("bin")), "name": props.get("name"),
                                "constructionYear": props.get("construction_year"),
                                "roofHeightM": round(ft_to_m(float(props["height_roof"])), 1) if props.get("height_roof") else None,
                                "areaM2": round(n * g.cell ** 2, 1), "class6Fraction": round(c6, 2),
                                "lod2Overlap": round(covered, 2)})
    return missing, built
