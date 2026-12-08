"""Lay the streets: the ground inside the neighbourhood as crisp draped surfaces, the way a city builder
draws its board, instead of the blurry ortho. Each class is a region of the plane with an exact signed
distance (metres to its edge, negative inside), and each region is meshed by marching squares on a
lattice (2 m cells; 0.5 m within about 12 m of the easement), so an edge lands where the polygon's
edge is (to the lattice's interpolation, a few centimetres on a straight edge) and two classes that
meet share every vertex of their seam. Interior cells follow the terrain: each vertex is draped on
the DTM (bilinear, the 1 m inner grid where it reaches, the 2 m grid elsewhere).

  roadbed    the planimetrics' roadbed (fetched by step 10 into planimetrics.json)
  median     their medians (a grass top on a curb)
  sidewalk   their sidewalks, grown 25 cm so the digitising's slivers against the roadbed close
  footway    OpenStreetMap's paths and footways (not those mapped as sidewalks or crossings), a draped strip 2.5 m
             wide (narrower than the lattice can hold), off the roadbed: the viewer draws it a warm gravel
  lawn       the lawns step 65 found (OSM's lawns and parks off the LiDAR's canopy), edges smoothed
  tennis, basketball, pitch, playground, plaza
             OpenStreetMap's play areas (fetched once into data/play-areas.json): its tennis courts, basketball courts,
             other pitches, playgrounds, and pedestrian areas and squares; over the lawns, under the streets
  water      the river at its flat level, on an 8 m lattice of its own (it is flat), grown 2 m under the shore
  curb       a 0.2 m face round every sidewalk and median, whose tops stand 0.15 m above the roadbed

Earlier classes win where they overlap; everything is cut at the neighbourhood's outline (the board's
edge). Outside any class the viewer's terrain shows its own grass and leaf litter.

The markings (surfaces-lines): NYC's along OSM's street centrelines inside the roadbed, away from the
junctions: a double yellow on two-way streets, white lane lines dashed 10 ft on 30 ft between lanes of
one direction (from the `lanes` tag), 4 in wide; a high-visibility zebra (2 ft bars, 2 ft apart, 15 ft
long) across the roadbed at every OSM crossing node on a street; a 2 ft stop bar before every signal on
each approach; and a darker wear band along each lane's wheel paths. Bridges and tunnels carry none. Each
tennis court mapped on its own (a rectangle about 24 by 11 m) gets its white lines: the baselines, the doubles
and singles sidelines, the service lines and the centre service line. The railways (step 10's site.json `rails`,
OpenStreetMap's railway=rail) come after the markings in the same mesh: where a track is open (a cutting or at
grade) or on a bridge, a 4 m ballast bed, two steel rails 8 cm wide whose inner faces stand the standard gauge
(1.435 m) apart, and 2.6 m ties every 60 cm; in a tunnel, only a dashed course 0.6 m wide (4 m on, 4 m off) on the
ground above. A bridged track sits on its rail deck's surface (decks.json, taken at each vertex's nearest point on
the track), every other one on the DTM, RAIL_LIFT_M over it (above the sidewalks' tops, so nothing hides the course).
`lay_streets(..., lines_only=True)` (00-scan-the-structures.py --lines-only) writes surfaces-lines alone.

The street names (street-names.json): OSM's named streets (not service roads, bridges or tunnels), the ways of
one name chained end to end and simplified to 2 m, for the viewer's names laid on the ground.

Written as int16 centimetres about each 200 m tile's origin (x, y, z, then the class; for the lines,
the class times two plus the side of the strip, for the viewer's edge smoothing) with uint16 indices
per tile, both delta-coded within the tile (see MeshFile.encoding), each binary with a .gz sibling,
described by surfaces-ground.json and surfaces-lines.json.
"""
from __future__ import annotations

import gzip
import json
import math
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from pydantic import BaseModel, ConfigDict
from scipy import ndimage

from lay_the_scan_grid import log
from measure_in_local_metres import Frame, distance_to_lines, point_in_ring

CLASSES = ["roadbed", "median", "sidewalk", "footway", "lawn", "water", "curb", "tennis", "basketball", "pitch", "playground", "plaza"]
#: the play areas and plazas, in the order they win over each other (all under the streets, all over the lawns)
PLAY_CLASSES = ["tennis", "basketball", "pitch", "playground", "plaza"]
#: the markings, then the railways (in this order within each tile, so the ballast draws under the steel and ties)
LINE_CLASSES = ["white", "yellow", "wear", "ballast", "steel", "tie", "tunnel"]
RAIL_CLASSES = ["ballast", "steel", "tie", "tunnel"]
#: how far each class's top stands above the DTM (m): the roadbed a touch over the terrain, the sidewalks and
#: medians a curb higher
LIFT = {"roadbed": 0.03, "median": 0.18, "sidewalk": 0.18, "footway": 0.06, "lawn": 0.04, "water": 0.05,
        "tennis": 0.05, "basketball": 0.05, "pitch": 0.05, "playground": 0.05, "plaza": 0.05}
CURB_BOTTOM_M = -0.02
LINE_LIFT_M = 0.05
CELL_M, FINE_CELL_M, WATER_CELL_M = 2.0, 0.5, 8.0
#: coarse cells this close to the easement (m) are laid on the fine lattice
FINE_REACH_M = 12.0
TILE_M = 200.0
FOOTWAY_HALF_M = 1.25
SIDEWALK_GROW_M = 0.25
PATH_KINDS = {"footway", "path", "pedestrian", "cycleway", "steps", "bridleway", "track"}
ROAD_KINDS = {"motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link", "secondary", "secondary_link",
              "tertiary", "tertiary_link", "residential", "unclassified", "living_street"}
FT = 0.3048
LANE_M = 3.3
LINE_W, DASH, GAP = 4 / 12 * FT, 10 * FT, 30 * FT
JUNCTION_CLEAR_M, CROSSING_CLEAR_M = 9.0, 3.5
ZEBRA_BAR, ZEBRA_LEN, STOP_BAR, STOP_BACK_M = 2 * FT, 15 * FT, 2 * FT, 10.0
#: a tennis court (doubles, m): its length and width, the singles sidelines' inset, the service lines from the net,
#: its lines' width; a polygon this size (give or take) is one court and gets its lines
COURT_L, COURT_W, SINGLES_IN, SERVICE_M, COURT_LINE_W = 23.77, 10.97, 1.37, 6.40, 0.08
#: the railways (m): a ballast bed, two steel rails whose inner faces stand the standard gauge apart, concrete ties
#: across them every 60 cm; in the tunnel only a dashed course (on, off) over the ground above; a track on a bridge
#: within deckReachM of its line sits on the rail deck's surface
#: the railways stand this far over the DTM: over the highest surface they can cross (a sidewalk or median top), so
#: the tunnel's course is not hidden under one
RAIL_LIFT_M = max(LIFT.values()) + LINE_LIFT_M
RAIL = {"ballastM": 4.0, "gaugeM": 1.435, "steelM": 0.08, "tieM": 2.6, "tieW": 0.25, "tieEvery": 0.6,
        "tunnelW": 0.6, "tunnelDash": (4.0, 4.0), "deckReachM": 3.0}
#: the named street kinds whose names are laid on the ground
NAMED_KINDS = ROAD_KINDS | {"pedestrian"}


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class MeshTile(Strict):
    #: local metres the int16 centimetres are about
    origin: tuple[float, float, float]
    #: the tile's first vertex and vertex count, first index and index count, in the shared buffers
    vertexOffset: int
    vertexCount: int
    indexOffset: int
    indexCount: int


class PlayArea(Strict):
    kind: str
    #: the outer ring (local metres, the closing vertex dropped), then its holes
    rings: list[list[tuple[float, float]]]


class PlayAreasFile(Strict):
    origin: dict[str, float]
    source: str
    areas: list[PlayArea]


class StreetName(Strict):
    name: str
    #: the most important OSM highway kind among its ways
    kind: str
    #: the chained centreline, local metres
    pts: list[tuple[float, float]]


class StreetNamesFile(Strict):
    origin: dict[str, float]
    source: str
    streets: list[StreetName]


class MeshFile(Strict):
    origin: dict[str, float]
    #: "delta": within each tile, x, y and z are each the difference from the vertex before (int16, wrapping), and
    #: each triangle is [its first index minus the triangle before's first, the second minus its first, the third
    #: minus its first] (uint16, wrapping), so gzip finds the lattice's regularity
    encoding: str
    classes: list[str]
    #: x, y, z (centimetres about the tile's origin), then the class (lines: class * 2 + side)
    fields: tuple[str, str, str, str]
    vertexFile: str
    indexFile: str
    vertexCount: int
    triangleCount: int
    trianglesByClass: dict[str, int]
    tiles: list[MeshTile]
    sources: dict[str, str]


# ── the lattice and the signed distances ───────────────────────────────────
@dataclass(frozen=True)
class Lattice:
    """Vertices (i, j) at (x0 + i·cell, y0 + j·cell), j north; nx × ny of them, cells between."""
    x0: float
    y0: float
    cell: float
    nx: int
    ny: int

    @staticmethod
    def over(bounds: tuple[float, float, float, float], cell: float, snap: float | None = None) -> "Lattice":
        w, s, e, n = bounds
        if snap:
            w, s = math.floor(w / snap) * snap, math.floor(s / snap) * snap
        return Lattice(w, s, cell, int(math.ceil((e - w) / cell)) + 1, int(math.ceil((n - s) / cell)) + 1)

    def xy(self) -> tuple[np.ndarray, np.ndarray]:
        return np.meshgrid(self.x0 + np.arange(self.nx) * self.cell, self.y0 + np.arange(self.ny) * self.cell)


def rings_to_segments(polygons: list[list[list]], max_len: float = 20.0) -> np.ndarray:
    """(n, 4) segments ax, ay, bx, by of every ring, outer rings counter-clockwise and holes clockwise (so the
    nonzero rule takes the union of overlapping polygons), split to at most max_len."""
    out = []
    for rings in polygons:
        for k, ring in enumerate(rings):
            r = np.asarray(ring, float)
            if len(r) < 3:
                continue
            area = 0.5 * float(np.dot(r[:, 0], np.roll(r[:, 1], -1)) - np.dot(np.roll(r[:, 0], -1), r[:, 1]))
            if (area < 0) == (k == 0):
                r = r[::-1]
            out.append(np.hstack([r, np.roll(r, -1, axis=0)]))
    return split_segments(np.vstack(out) if out else np.zeros((0, 4)), max_len)


def lines_to_segments(lines: list[list], max_len: float = 20.0) -> np.ndarray:
    out = [np.hstack([np.asarray(l[:-1], float), np.asarray(l[1:], float)]) for l in lines if len(l) > 1]
    return split_segments(np.vstack(out) if out else np.zeros((0, 4)), max_len)


def split_segments(s: np.ndarray, max_len: float) -> np.ndarray:
    if not len(s):
        return s
    n = np.maximum(1, np.ceil(np.hypot(s[:, 2] - s[:, 0], s[:, 3] - s[:, 1]) / max_len)).astype(int)
    k = np.repeat(np.arange(len(s)), n)
    t0 = (np.arange(n.sum()) - np.repeat(np.cumsum(n) - n, n)) / n[k]
    t1 = t0 + 1 / n[k]
    a, d = s[k, :2], s[k, 2:] - s[k, :2]
    return np.hstack([a + d * t0[:, None], a + d * t1[:, None]])


def band_distance(L: Lattice, segs: np.ndarray, band: float, chunk: int = 20000) -> np.ndarray:
    """Distance from every lattice vertex to the nearest segment, exact within `band`, `band` beyond."""
    dist = np.full(L.nx * L.ny, band, np.float32)
    for c0 in range(0, len(segs), chunk):
        s = segs[c0:c0 + chunk]
        lo_x, hi_x = np.minimum(s[:, 0], s[:, 2]) - band, np.maximum(s[:, 0], s[:, 2]) + band
        lo_y, hi_y = np.minimum(s[:, 1], s[:, 3]) - band, np.maximum(s[:, 1], s[:, 3]) + band
        i0 = np.clip(np.ceil((lo_x - L.x0) / L.cell), 0, L.nx).astype(np.int64)
        i1 = np.clip(np.floor((hi_x - L.x0) / L.cell), -1, L.nx - 1).astype(np.int64)
        j0 = np.clip(np.ceil((lo_y - L.y0) / L.cell), 0, L.ny).astype(np.int64)
        j1 = np.clip(np.floor((hi_y - L.y0) / L.cell), -1, L.ny - 1).astype(np.int64)
        wi, wj = np.maximum(0, i1 - i0 + 1), np.maximum(0, j1 - j0 + 1)
        cnt = wi * wj
        if not cnt.sum():
            continue
        k = np.repeat(np.arange(len(s)), cnt)
        local = np.arange(cnt.sum()) - np.repeat(np.cumsum(cnt) - cnt, cnt)
        ii = i0[k] + local % wi[k]
        jj = j0[k] + local // wi[k]
        px, py = L.x0 + ii * L.cell, L.y0 + jj * L.cell
        ax, ay, bx, by = s[k, 0], s[k, 1], s[k, 2], s[k, 3]
        dx, dy = bx - ax, by - ay
        l2 = np.maximum(dx * dx + dy * dy, 1e-12)
        t = np.clip(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1)
        d = np.hypot(px - ax - t * dx, py - ay - t * dy).astype(np.float32)
        np.minimum.at(dist, jj * L.nx + ii, d)
    return dist.reshape(L.ny, L.nx)


def nonzero_inside(L: Lattice, segs: np.ndarray) -> np.ndarray:
    """Exact inside test of every lattice vertex by the nonzero rule, one scanline per lattice row."""
    inside = np.zeros((L.ny, L.nx), bool)
    s = segs[segs[:, 1] != segs[:, 3]]
    if not len(s):
        return inside
    ylo, yhi = np.minimum(s[:, 1], s[:, 3]), np.maximum(s[:, 1], s[:, 3])
    j0 = np.clip(np.ceil((ylo - L.y0) / L.cell), 0, L.ny).astype(np.int64)
    j1 = np.clip(np.ceil((yhi - L.y0) / L.cell) - 1, -1, L.ny - 1).astype(np.int64)
    cnt = np.maximum(0, j1 - j0 + 1)
    k = np.repeat(np.arange(len(s)), cnt)
    jj = j0[k] + np.arange(cnt.sum()) - np.repeat(np.cumsum(cnt) - cnt, cnt)
    y = L.y0 + jj * L.cell
    ax, ay, bx, by = s[k, 0], s[k, 1], s[k, 2], s[k, 3]
    xc = ax + (y - ay) * (bx - ax) / (by - ay)
    dirs = np.where(by > ay, 1, -1)
    order = np.lexsort((xc, jj))
    jj, xc, dirs = jj[order], xc[order], dirs[order]
    starts = np.searchsorted(jj, np.arange(L.ny + 1))
    xs = L.x0 + np.arange(L.nx) * L.cell
    for j in range(L.ny):
        a, b = starts[j], starts[j + 1]
        if a == b:
            continue
        cum = np.concatenate([[0], np.cumsum(dirs[a:b])])
        inside[j] = cum[np.searchsorted(xc[a:b], xs, side="left")] != 0
    return inside


def polygon_sdf(L: Lattice, polygons: list[list[list]], band: float) -> np.ndarray:
    """Signed metres to the union of the polygons (negative inside), exact within `band`, ±band beyond."""
    segs = rings_to_segments(polygons)
    d = band_distance(L, segs, band)
    return np.where(nonzero_inside(L, segs), -d, d)


def raster_sdf(mask: np.ndarray, cell: float, smooth_m: float, min_m2: float = 40.0) -> np.ndarray:
    """Signed metres to a mask's edge on its own raster (negative inside), smoothed so its stair-steps round off;
    specks under min_m2 dropped."""
    mask = ndimage.binary_opening(mask, iterations=1)
    lab, n = ndimage.label(mask)
    if n:
        sizes = ndimage.sum(mask, lab, np.arange(1, n + 1)) * cell * cell
        mask = np.isin(lab, np.nonzero(sizes >= min_m2)[0] + 1)
    d = (ndimage.distance_transform_edt(~mask) - ndimage.distance_transform_edt(mask)) * cell
    return ndimage.gaussian_filter(d.astype(np.float32), smooth_m / cell)


def sample_raster(field: np.ndarray, bounds: tuple[float, float, float, float], x: np.ndarray, y: np.ndarray, outside: float) -> np.ndarray:
    """Bilinear samples of a raster whose row 0 is north over `bounds`, `outside` beyond it."""
    w, s, e, n = bounds
    h, wd = field.shape
    c = (x - w) / (e - w) * wd - 0.5
    r = (n - y) / (n - s) * h - 0.5
    ok = (c >= 0) & (r >= 0) & (c <= wd - 1) & (r <= h - 1)
    c0 = np.clip(np.floor(c), 0, wd - 2).astype(np.int64)
    r0 = np.clip(np.floor(r), 0, h - 2).astype(np.int64)
    fc, fr = np.clip(c - c0, 0, 1), np.clip(r - r0, 0, 1)
    v = (field[r0, c0] * (1 - fc) * (1 - fr) + field[r0, c0 + 1] * fc * (1 - fr)
         + field[r0 + 1, c0] * (1 - fc) * fr + field[r0 + 1, c0 + 1] * fc * fr)
    return np.where(ok, v, outside)


# ── marching squares ───────────────────────────────────────────────────────
# A cell's slots: corners 0 BL, 1 BR, 2 TR, 3 TL; edge crossings 4 B, 5 R, 6 T, 7 L.
_RING = [0, 4, 1, 5, 2, 6, 3, 7]
_EDGE_CORNERS = {4: (0, 1), 5: (1, 2), 6: (2, 3), 7: (3, 0)}


def _templates() -> tuple[list[list[tuple[int, int, int]]], list[list[tuple[int, int]]]]:
    """Per case (bit k set: corner k inside): the inside's triangles (counter-clockwise from above) and its edge
    segments (inside on the left). The saddles keep their two corners apart."""
    tris, segs = [], []
    for case in range(16):
        inside = {k for k in range(4) if case >> k & 1}
        if case == 5:
            tris.append([(0, 4, 7), (2, 6, 5)]); segs.append([(4, 7), (6, 5)]); continue
        if case == 10:
            tris.append([(1, 5, 4), (3, 7, 6)]); segs.append([(5, 4), (7, 6)]); continue
        kept = [s for s in _RING if (s < 4 and s in inside) or (s >= 4 and ((_EDGE_CORNERS[s][0] in inside) != (_EDGE_CORNERS[s][1] in inside)))]
        tris.append([(kept[0], kept[i], kept[i + 1]) for i in range(1, len(kept) - 1)] if len(kept) >= 3 else [])
        seg = [(kept[i], kept[(i + 1) % len(kept)]) for i in range(len(kept)) if kept[i] >= 4 and kept[(i + 1) % len(kept)] >= 4]
        segs.append(seg if 0 < case < 15 else [])
    return tris, segs


TRIS, SEGS = _templates()


@dataclass
class Marched:
    """A region meshed on a lattice: vertex ids (corner ids j·nx + i, then horizontal and vertical edge ids)
    in triangles and in edge segments, and where each id lies."""
    triangles: np.ndarray
    segments: np.ndarray
    ids: np.ndarray
    x: np.ndarray
    y: np.ndarray


def march(L: Lattice, v: np.ndarray, cells: np.ndarray | None = None) -> Marched:
    """Mesh the region v < 0 over the cells flagged in `cells` ((ny-1, nx-1); all when None)."""
    nx, ny = L.nx, L.ny
    neg = v < 0
    case = neg[:-1, :-1] * 1 + neg[:-1, 1:] * 2 + neg[1:, 1:] * 4 + neg[1:, :-1] * 8
    if cells is not None:
        case = np.where(cells, case, 0)
    NV, NH = nx * ny, (nx - 1) * ny
    tri_out, seg_out = [], []
    for c in range(1, 16):
        jj, ii = np.nonzero(case == c)
        if not len(jj):
            continue
        slot = np.stack([jj * nx + ii, jj * nx + ii + 1, (jj + 1) * nx + ii + 1, (jj + 1) * nx + ii,
                         NV + jj * (nx - 1) + ii, NV + NH + jj * nx + ii + 1, NV + (jj + 1) * (nx - 1) + ii, NV + NH + jj * nx + ii], axis=1)
        for t in TRIS[c]:
            tri_out.append(slot[:, list(t)])
        for sg in SEGS[c]:
            seg_out.append(slot[:, list(sg)])
    tris = np.vstack(tri_out) if tri_out else np.zeros((0, 3), np.int64)
    segs = np.vstack(seg_out) if seg_out else np.zeros((0, 2), np.int64)
    ids = np.unique(np.concatenate([tris.ravel(), segs.ravel()]))
    x, y = np.empty(len(ids)), np.empty(len(ids))
    corner = ids < NV
    x[corner], y[corner] = L.x0 + (ids[corner] % nx) * L.cell, L.y0 + (ids[corner] // nx) * L.cell
    h = (ids >= NV) & (ids < NV + NH)
    e = ids[h] - NV
    j, i = e // (nx - 1), e % (nx - 1)
    a, b = v[j, i], v[j, i + 1]
    t = np.clip(a / np.where(a == b, 1, a - b), 0, 1)
    x[h], y[h] = L.x0 + (i + t) * L.cell, L.y0 + j * L.cell
    vv = ids >= NV + NH
    e = ids[vv] - NV - NH
    j, i = e // nx, e % nx
    a, b = v[j, i], v[j + 1, i]
    t = np.clip(a / np.where(a == b, 1, a - b), 0, 1)
    x[vv], y[vv] = L.x0 + i * L.cell, L.y0 + (j + t) * L.cell
    return Marched(tris, segs, ids, x, y)


# ── heights ────────────────────────────────────────────────────────────────
class Dtm:
    """Bilinear heights from the finest of step 10's grids that covers a point (same rule as the viewer)."""

    def __init__(self, ground: Path, frame: Frame, files: tuple[str, ...] = ("heights.json", "heights-middle.json")):
        self.grids = []
        for f in files:
            meta = json.loads((ground / f).read_text())
            h = np.fromfile(ground / meta["heightsFile"], "<f4").reshape(meta["height"], meta["width"])
            self.grids.append((meta, h))
        self.frame = frame

    def __call__(self, x: np.ndarray, y: np.ndarray) -> np.ndarray:
        lon, lat = self.frame.to_lonlat(np.asarray(x, float), np.asarray(y, float))
        out = np.full(np.shape(x), np.nan)
        for meta, h in self.grids:
            w, s, e, n = meta["bbox"]
            todo = np.isnan(out) & (lon >= w) & (lon <= e) & (lat >= s) & (lat <= n)
            if not todo.any():
                continue
            c = np.clip((lon[todo] - w) / meta["cellLonDeg"] - 0.5, 0, meta["width"] - 1)
            r = np.clip((n - lat[todo]) / meta["cellLatDeg"] - 0.5, 0, meta["height"] - 1)
            c0, r0 = np.minimum(np.floor(c).astype(np.int64), meta["width"] - 2), np.minimum(np.floor(r).astype(np.int64), meta["height"] - 2)
            fc, fr = c - c0, r - r0
            out[todo] = (h[r0, c0] * (1 - fc) * (1 - fr) + h[r0, c0 + 1] * fc * (1 - fr) + h[r0 + 1, c0] * (1 - fc) * fr + h[r0 + 1, c0 + 1] * fc * fr)
        meta, h = self.grids[-1]
        return np.where(np.isnan(out), float(np.nanmin(h)), out)


# ── assembling the meshes ──────────────────────────────────────────────────
@dataclass
class Soup:
    """Triangles with their own vertices: positions (n, 3) local metres, a code per vertex, indices (m, 3)."""
    pos: np.ndarray
    code: np.ndarray
    tri: np.ndarray

    @staticmethod
    def empty() -> "Soup":
        return Soup(np.zeros((0, 3)), np.zeros(0, np.int16), np.zeros((0, 3), np.int64))

    def add(self, other: "Soup") -> "Soup":
        return Soup(np.vstack([self.pos, other.pos]), np.concatenate([self.code, other.code]), np.vstack([self.tri, other.tri + len(self.pos)]))


def soup_of(m: Marched, z: np.ndarray, code: int) -> Soup:
    """A marched region as a soup: its vertices at (x, y, z), every triangle remapped onto them."""
    remap = np.searchsorted(m.ids, m.triangles)
    return Soup(np.column_stack([m.x, m.y, z]), np.full(len(m.ids), code, np.int16), remap)


def curb_of(m: Marched, top: np.ndarray, bottom: np.ndarray, code: int) -> Soup:
    """A vertical face down every edge segment of a marched region, facing out (the inside is on each segment's left)."""
    if not len(m.segments):
        return Soup.empty()
    a, b = np.searchsorted(m.ids, m.segments[:, 0]), np.searchsorted(m.ids, m.segments[:, 1])
    n = len(a)
    pos = np.empty((4 * n, 3))
    for k, (idx, zz) in enumerate(((a, top), (b, top), (b, bottom), (a, bottom))):
        pos[k::4] = np.column_stack([m.x[idx], m.y[idx], zz[idx]])
    base = 4 * np.arange(n)
    # seen from outside (the right of a→b) a, b on top then b, a below run counter-clockwise
    tri = np.vstack([np.column_stack([base, base + 3, base + 2]), np.column_stack([base, base + 2, base + 1])])
    return Soup(pos, np.full(4 * n, code, np.int16), tri)


def tiles_of(soup: Soup, tile_m: float = TILE_M, max_vertices: int = 65535) -> list[Soup]:
    """Split a soup into tiles by triangle centroid (each tile's vertices its own, at most max_vertices; a crowded
    tile is split again)."""
    if not len(soup.tri):
        return []
    cen = soup.pos[soup.tri].mean(axis=1)
    key = np.floor(cen[:, 0] / tile_m).astype(np.int64) * 100003 + np.floor(cen[:, 1] / tile_m).astype(np.int64)
    out = []
    for k in np.unique(key):
        sel = soup.tri[key == k]
        used, inv = np.unique(sel, return_inverse=True)
        t = Soup(soup.pos[used], soup.code[used], inv.reshape(-1, 3))
        out += [t] if len(used) <= max_vertices else tiles_of(t, tile_m / 2, max_vertices)
    return out


def encode(tiles: list[Soup], codes: list[str], out: Path, stem: str, frame: Frame, sources: dict[str, str], class_of=lambda c: c) -> dict:
    """Write the tiles as int16 centimetres about each tile's origin and uint16 indices, with .gz siblings and the
    JSON index (MeshFile)."""
    verts, idx, meta = [], [], []
    vo = io = 0
    by_class = {c: 0 for c in codes}
    for t in tiles:
        lo, hi = t.pos.min(axis=0), t.pos.max(axis=0)
        o = np.array([round((lo[0] + hi[0]) / 2, 2), round((lo[1] + hi[1]) / 2, 2), round(lo[2], 2)])
        q = np.round((t.pos - o) * 100)
        if np.abs(q).max() > 32767:
            raise ValueError(f"{stem}: a tile spans more than ±327 m about its origin")
        v = np.column_stack([q, t.code]).astype(np.int64)
        v[1:, :3] = np.diff(v[:, :3], axis=0)
        verts.append(((v + 32768) % 65536 - 32768).astype("<i2"))
        idx.append(delta_triangles(t.tri))
        tri_class = t.code[t.tri[:, 0]]
        for c in np.unique(tri_class):
            by_class[codes[class_of(int(c))]] += int((tri_class == c).sum())
        meta.append({"origin": tuple(float(v) for v in o), "vertexOffset": vo, "vertexCount": len(t.pos), "indexOffset": io, "indexCount": t.tri.size})
        vo += len(t.pos)
        io += t.tri.size
    vbytes = np.concatenate(verts).tobytes() if verts else b""
    ibytes = np.concatenate(idx).tobytes() if idx else b""
    for name, data in ((f"{stem}.i16", vbytes), (f"{stem}.u16", ibytes)):
        (out / name).write_bytes(data)
        (out / f"{name}.gz").write_bytes(gzip.compress(data, 9, mtime=0))
    data = {"origin": {"lat": frame.origin[0], "lon": frame.origin[1]}, "encoding": "delta", "classes": codes, "fields": ("x", "y", "z", "class"),
            "vertexFile": f"{stem}.i16", "indexFile": f"{stem}.u16", "vertexCount": vo, "triangleCount": io // 3,
            "trianglesByClass": by_class, "tiles": meta, "sources": sources}
    MeshFile.model_validate(data)
    (out / f"{stem}.json").write_text(json.dumps(data, indent=1))
    return data


def delta_triangles(tri: np.ndarray) -> np.ndarray:
    """Triangles turned (winding kept) to start at their lowest index, sorted, and delta-coded as uint16 (MeshFile.encoding)."""
    t = np.asarray(tri, np.int64)
    k = np.argmin(t, axis=1)
    t = np.stack([t[np.arange(len(t)), (k + r) % 3] for r in range(3)], axis=1)
    t = t[np.lexsort((t[:, 2], t[:, 1], t[:, 0]))]
    d = np.column_stack([np.diff(t[:, 0], prepend=0), t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]])
    return (d % 65536).astype("<u2").ravel()


def undelta(vertices: np.ndarray, indices: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """The inverse of the delta coding for one tile: int16 (n, 4) vertices and uint16 indices back to absolute values."""
    v = vertices.astype(np.int64)
    v[:, :3] = (np.cumsum(v[:, :3], axis=0) + 32768) % 65536 - 32768
    d = indices.astype(np.int64).reshape(-1, 3)
    a = np.cumsum(d[:, 0]) % 65536
    return v, np.column_stack([a, (a + d[:, 1]) % 65536, (a + d[:, 2]) % 65536])


# ── the ground's classes ───────────────────────────────────────────────────
def class_fields(L: Lattice, planimetrics: list[dict], streets: dict, lawn: tuple[np.ndarray, tuple], board: np.ndarray,
                 play: list[dict] | None = None) -> dict[str, np.ndarray]:
    """Each class's signed distance on a lattice, earlier classes cut out of later ones, all cut at the board: the
    roadbed, medians and sidewalks, then the play areas and plazas (PLAY_CLASSES, in order), then the lawns."""
    band = 3 * L.cell
    of = lambda kind: [p["rings"] for p in planimetrics if p["kind"] == kind]
    X, Y = L.xy()
    road = polygon_sdf(L, of("roadbed"), band)
    median = np.maximum(polygon_sdf(L, of("median"), band), -road)
    sidewalk = np.maximum.reduce([polygon_sdf(L, of("sidewalk"), band) - SIDEWALK_GROW_M, -road, -median])
    fields = {"roadbed": road, "median": median, "sidewalk": sidewalk}
    for kind in PLAY_CLASSES:
        rings = [a["rings"] for a in play or [] if a["kind"] == kind]
        if rings:
            fields[kind] = np.maximum.reduce([polygon_sdf(L, rings, band)] + [-v for v in fields.values()])
    lawn_d = sample_raster(lawn[0], lawn[1], X, Y, band)
    fields["lawn"] = np.maximum.reduce([lawn_d] + [-v for v in fields.values()])
    return {k: np.maximum(v, board) for k, v in fields.items()}


def ground_soup(L: Lattice, fields: dict[str, np.ndarray], cells: np.ndarray | None, dtm: Dtm) -> tuple[Soup, dict[str, np.ndarray]]:
    """The classes on one lattice as one soup (with the curbs), and the fields for the markings."""
    soup = Soup.empty()
    for name in ("roadbed", "median", "sidewalk", *PLAY_CLASSES, "lawn"):
        if name not in fields:
            continue
        m = march(L, fields[name], cells)
        if not len(m.ids):
            continue
        ground = dtm(m.x, m.y)
        soup = soup.add(soup_of(m, ground + LIFT[name], CLASSES.index(name)))
        if name in ("median", "sidewalk"):
            soup = soup.add(curb_of(m, ground + LIFT[name], ground + CURB_BOTTOM_M, CLASSES.index("curb")))
    return soup, fields


# ── the markings ───────────────────────────────────────────────────────────
def strip(pts: np.ndarray, offset: float, width: float, keep, step: float = 2.0, dash: tuple[float, float] | None = None) -> list[np.ndarray]:
    """Quads (each (4, 2): left start, right start, right end, left end) of a strip `width` wide along a polyline,
    `offset` to its left, cut into pieces at most `step` long, kept where `keep(x, y)` holds at both ends (and, dashed,
    where the arc length falls in a dash)."""
    seg = np.diff(pts, axis=0)
    seglen = np.hypot(seg[:, 0], seg[:, 1])
    total = seglen.sum()
    if total < 0.5:
        return []
    s = np.arange(0, total + 1e-9, min(step, total))
    if s[-1] < total - 1e-6:
        s = np.append(s, total)
    if dash:
        on, off = dash
        cuts = np.concatenate([np.arange(0, total, on + off), np.arange(on, total, on + off)])
        s = np.unique(np.concatenate([s, cuts[cuts < total]]))
    cum = np.concatenate([[0], np.cumsum(seglen)])
    k = np.clip(np.searchsorted(cum, s, side="right") - 1, 0, len(seg) - 1)
    t = (s - cum[k]) / np.maximum(seglen[k], 1e-9)
    p = pts[k] + seg[k] * t[:, None]
    d = seg[k] / np.maximum(seglen[k], 1e-9)[:, None]
    nrm = np.column_stack([-d[:, 1], d[:, 0]])
    left, right = p + nrm * (offset + width / 2), p + nrm * (offset - width / 2)
    mid = p + nrm * offset
    ok = keep(mid[:, 0], mid[:, 1])
    out = []
    for i in range(len(s) - 1):
        if not (ok[i] and ok[i + 1]) or s[i + 1] - s[i] < 1e-3:
            continue
        if dash and ((s[i] + s[i + 1]) / 2) % (dash[0] + dash[1]) > dash[0]:
            continue
        out.append(np.array([left[i], right[i], right[i + 1], left[i + 1]]))
    return out


def bar(centre: np.ndarray, along: np.ndarray, length: float, width: float) -> np.ndarray:
    """One quad `length` along `along` and `width` across it, about `centre` (left start, right start, right end, left end)."""
    a = along / np.linalg.norm(along)
    n = np.array([-a[1], a[0]])
    return np.array([centre - a * length / 2 + n * width / 2, centre - a * length / 2 - n * width / 2,
                     centre + a * length / 2 - n * width / 2, centre + a * length / 2 + n * width / 2])


def span_across(inside, p: np.ndarray, n: np.ndarray, reach: float = 18.0, step: float = 0.25) -> tuple[float, float]:
    """How far the roadbed reaches either side of p along n (metres), by stepping until it ends."""
    t = np.arange(step, reach, step)
    ext = []
    for sgn in (1, -1):
        q = p[None, :] + sgn * t[:, None] * n[None, :]
        ins = inside(q[:, 0], q[:, 1])
        out = np.nonzero(~ins)[0]
        ext.append(float(t[out[0] - 1]) if len(out) and out[0] > 0 else (0.0 if len(out) else reach))
    return ext[0], ext[1]


def markings(streets: dict, road_at) -> dict[str, list[np.ndarray]]:
    """The markings' quads by line class, from OSM's centrelines, crossings and signals; `road_at(x, y)` is the
    roadbed's signed distance."""
    inside = lambda x, y: road_at(x, y) < -0.05
    ways = [w for w in streets["ways"] if w["kind"] in ROAD_KINDS and not w.get("bridge") and not w.get("tunnel") and len(w["pts"]) > 1]
    uses: dict[int, int] = {}
    for w in ways:
        for nid in set(w["nodes"]):
            uses[nid] = uses.get(nid, 0) + 1
        for nid in (w["nodes"][0], w["nodes"][-1]):
            uses[nid] = uses.get(nid, 0) + 1
    where = {nid: np.asarray(p, float) for w in ways for nid, p in zip(w["nodes"], w["pts"])}
    junctions = np.array([where[n] for n, k in uses.items() if k >= 3 and n in where] or np.zeros((0, 2)))
    crossings = np.array([[x, y] for x, y, _ in streets["crossings"]] or np.zeros((0, 2)))

    def clear(x, y):
        ok = inside(x, y)
        for pts, r in ((junctions, JUNCTION_CLEAR_M), (crossings, CROSSING_CLEAR_M)):
            if len(pts):
                d2 = (x[:, None] - pts[None, :, 0]) ** 2 + (y[:, None] - pts[None, :, 1]) ** 2
                ok &= d2.min(axis=1) > r * r
        return ok

    out: dict[str, list[np.ndarray]] = {c: [] for c in LINE_CLASSES}
    for w in ways:
        pts = np.asarray(w["pts"], float)
        lanes = w["lanes"]
        if w["oneway"]:
            n = lanes or 1
            offsets = [(k - n / 2) * LANE_M for k in range(1, n)]
            centres = [(k + 0.5 - n / 2) * LANE_M for k in range(n)]
        else:
            per = max(1, (lanes or 2) // 2)
            out["yellow"] += strip(pts, 0.1 + LINE_W / 2, LINE_W, clear) + strip(pts, -0.1 - LINE_W / 2, LINE_W, clear)
            offsets = [s * k * LANE_M for s in (1, -1) for k in range(1, per)]
            centres = [s * (k + 0.5) * LANE_M for s in (1, -1) for k in range(per)]
        for o in offsets:
            out["white"] += strip(pts, o, LINE_W, clear, dash=(DASH, GAP))
        for c in centres:
            for wheel in (-0.9, 0.9):
                out["wear"] += strip(pts, c + wheel, 0.7, clear, step=6.0)
    # zebras across the roadbed at every crossing node on a street, stop bars before every signal
    node_dir: dict[int, list[np.ndarray]] = {}
    for w in ways:
        pts = np.asarray(w["pts"], float)
        for i, nid in enumerate(w["nodes"]):
            a, b = pts[max(0, i - 1)], pts[min(len(pts) - 1, i + 1)]
            if np.hypot(*(b - a)) > 0:
                node_dir.setdefault(nid, []).append((b - a) / np.hypot(*(b - a)))
    crossing_ids = {nid for _, _, nid in streets["crossings"]}
    for x, y, nid in streets["crossings"]:
        if nid not in node_dir or uses.get(nid, 0) >= 3:
            continue
        p, a = np.array([x, y]), node_dir[nid][0]
        n = np.array([-a[1], a[0]])
        l, r = span_across(inside, p, n)
        for t in np.arange(-r + ZEBRA_BAR, l - ZEBRA_BAR / 2, 2 * ZEBRA_BAR):
            out["white"].append(bar(p + n * t, a, ZEBRA_LEN, ZEBRA_BAR))
    signals = {nid for _, _, nid in streets["signals"]}
    for w in ways:
        pts = np.asarray(w["pts"], float)
        for i, nid in enumerate(w["nodes"]):
            if nid not in signals:
                continue
            for direction in ((-1,) if w["oneway"] else (-1, 1)):
                # the approach: back along the way from the signal, the bar across the side that drives toward it
                j = i + direction
                if j < 0 or j >= len(pts):
                    continue
                v = pts[j] - pts[i]
                if np.hypot(*v) < STOP_BACK_M:
                    continue
                v = v / np.hypot(*v)
                p = pts[i] + v * (STOP_BACK_M + (ZEBRA_LEN if nid in crossing_ids else 0))
                n = np.array([-v[1], v[0]])
                l, r = span_across(inside, p, n)
                # traffic toward the signal runs along -v, so its own half of a two-way street is on the +n side
                lo, hi = (-r, l) if w["oneway"] else (0.0, l)
                if hi - lo > 1.0:
                    out["white"].append(bar(p + n * (lo + hi) / 2, n, hi - lo, STOP_BAR))
    return out


def lines_soup(quads: dict[str, list[np.ndarray]], dtm: Dtm, step: float = 2.0, lift: float = LIFT["roadbed"] + LINE_LIFT_M) -> Soup:
    """Every marking quad draped on the DTM a little over the roadbed, cut every `step` along its length; each
    vertex coded class · 2 + its side (0 left, 1 right)."""
    pos, code, tri = [], [], []
    n = 0
    for ci, name in enumerate(LINE_CLASSES):
        for q in quads[name]:
            length = np.hypot(*(q[3] - q[0]))
            k = max(1, int(math.ceil(length / step)))
            t = np.linspace(0, 1, k + 1)[:, None]
            left, right = q[0] + (q[3] - q[0]) * t, q[1] + (q[2] - q[1]) * t
            pts = np.empty((2 * (k + 1), 2))
            pts[0::2], pts[1::2] = left, right
            pos.append(pts)
            code.append(np.tile([2 * ci, 2 * ci + 1], k + 1))
            base = n + 2 * np.arange(k)
            # left i, right i, right i+1, left i+1 run counter-clockwise seen from above
            tri.append(np.column_stack([base, base + 1, base + 3]))
            tri.append(np.column_stack([base, base + 3, base + 2]))
            n += 2 * (k + 1)
    if not pos:
        return Soup.empty()
    xy = np.vstack(pos)
    z = dtm(xy[:, 0], xy[:, 1]) + lift
    return Soup(np.column_stack([xy, z]), np.concatenate(code).astype(np.int16), np.vstack(tri))


# ── the railways ───────────────────────────────────────────────────────────
def along(pts: np.ndarray, every: float) -> tuple[np.ndarray, np.ndarray]:
    """Points every `every` metres along a polyline, the first half a step in, with the unit direction there."""
    seg = np.diff(pts, axis=0)
    seglen = np.hypot(seg[:, 0], seg[:, 1])
    cum = np.concatenate([[0], np.cumsum(seglen)])
    s = np.arange(every / 2, cum[-1], every)
    k = np.clip(np.searchsorted(cum, s, side="right") - 1, 0, len(seg) - 1)
    d = seg[k] / np.maximum(seglen[k], 1e-9)[:, None]
    return pts[k] + d * (s - cum[k])[:, None], d


def rail_quads(rails: list[dict], keep) -> dict[str, list[np.ndarray]]:
    """The railways' quads by class, from site.json's rails: open and bridged track as a ballast bed, two steel rails
    and ties every RAIL["tieEvery"]; tunnel as a dashed course on the ground above. Kept where `keep(x, y)` holds."""
    out: dict[str, list[np.ndarray]] = {c: [] for c in RAIL_CLASSES}
    for r in rails:
        pts = np.asarray(r["pts"], float)
        if len(pts) < 2:
            continue
        if r["cover"] == "tunnel":
            out["tunnel"] += strip(pts, 0.0, RAIL["tunnelW"], keep, step=2.0, dash=RAIL["tunnelDash"])
            continue
        out["ballast"] += strip(pts, 0.0, RAIL["ballastM"], keep, step=2.0)
        o = (RAIL["gaugeM"] + RAIL["steelM"]) / 2
        out["steel"] += strip(pts, o, RAIL["steelM"], keep, step=2.0) + strip(pts, -o, RAIL["steelM"], keep, step=2.0)
        p, d = along(pts, RAIL["tieEvery"])
        ok = keep(p[:, 0], p[:, 1])
        out["tie"] += [bar(c, np.array([-v[1], v[0]]), RAIL["tieM"], RAIL["tieW"]) for c, v, k in zip(p, d, ok) if k]
    return out


def nearest_on_lines(x: np.ndarray, y: np.ndarray, lines: list) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Each point's nearest point on any of the polylines: its x, y and the plan distance to it."""
    best = np.full(np.shape(x), np.inf)
    nx, ny = np.array(x, float), np.array(y, float)
    for line in lines:
        for (ax, ay), (bx, by) in zip(line[:-1], line[1:]):
            dx, dy = bx - ax, by - ay
            t = np.clip(((x - ax) * dx + (y - ay) * dy) / max(dx * dx + dy * dy, 1e-12), 0, 1)
            px, py = ax + t * dx, ay + t * dy
            d = np.hypot(x - px, y - py)
            closer = d < best
            best, nx, ny = np.where(closer, d, best), np.where(closer, px, nx), np.where(closer, py, ny)
    return nx, ny, best


def rail_height(rails: list[dict], decks: list[dict], ground):
    """Heights for the railways: a point within RAIL["deckReachM"] of a bridged track takes the rail deck's surface
    (decks.json, inverse-distance from its ring's per-vertex heights) at its nearest point on that track, when that
    point lies on a rail deck, so a bed wider than the planimetric ring stays level across it; every other point
    takes the ground's `ground(x, y)` (under road bridges, in the cut, over the tunnel)."""
    bridged = [r["pts"] for r in rails if r["cover"] == "bridge"]
    rail_decks = [(np.asarray(d["ring"], float), np.asarray(d["z"], float)) for d in decks if d["kind"] == "rail-bridge"]

    def at(x: np.ndarray, y: np.ndarray) -> np.ndarray:
        x, y = np.asarray(x, float), np.asarray(y, float)
        z = np.asarray(ground(x, y), float).copy()
        if not bridged or not rail_decks:
            return z
        near = np.flatnonzero(distance_to_lines(x, y, bridged) <= RAIL["deckReachM"])
        if not len(near):
            return z
        px, py, _ = nearest_on_lines(x[near], y[near], bridged)
        todo = np.ones(len(near), bool)
        for ring, rz in rail_decks:
            on = np.flatnonzero(todo)
            on = on[point_in_ring(px[on], py[on], ring)]
            if not len(on):
                continue
            d2 = (px[on, None] - ring[None, :, 0]) ** 2 + (py[on, None] - ring[None, :, 1]) ** 2
            k = np.argsort(d2, axis=1)[:, :8]
            w = 1 / np.maximum(np.take_along_axis(d2, k, axis=1), 1e-6)
            z[near[on]] = (w * rz[k]).sum(axis=1) / w.sum(axis=1)
            todo[on] = False
        return z
    return at


# ── the play areas and the street names ───────────────────────────────────
def min_area_rect(ring: np.ndarray) -> tuple[np.ndarray, np.ndarray, float, float]:
    """The smallest rectangle round a ring, by its edges' directions: its centre, its long axis (a unit vector), its
    length and its width."""
    best = None
    for a, b in zip(ring, np.roll(ring, -1, axis=0)):
        d = b - a
        if np.hypot(*d) < 1e-6:
            continue
        u = d / np.hypot(*d)
        n = np.array([-u[1], u[0]])
        pu, pn = ring @ u, ring @ n
        area = np.ptp(pu) * np.ptp(pn)
        if best is None or area < best[0]:
            best = (area, u, n, pu, pn)
    _, u, n, pu, pn = best
    centre = u * (pu.min() + pu.max()) / 2 + n * (pn.min() + pn.max()) / 2
    if np.ptp(pu) >= np.ptp(pn):
        return centre, u, float(np.ptp(pu)), float(np.ptp(pn))
    return centre, n, float(np.ptp(pn)), float(np.ptp(pu))


def court_lines(ring: list) -> list[np.ndarray]:
    """A tennis court's white lines (quads, as bar draws them) when the ring is one court, give or take; else none.
    The lines keep a regulation court's layout, stretched to the ring's rectangle."""
    c, u, length, width = min_area_rect(np.asarray(ring, float))
    if not (0.85 * COURT_L <= length <= 1.2 * COURT_L and 0.85 * COURT_W <= width <= 1.25 * COURT_W):
        return []
    n = np.array([-u[1], u[0]])
    su, sn = length / COURT_L, width / COURT_W
    half_l, half_w, single = length / 2, width / 2, (COURT_W / 2 - SINGLES_IN) * sn
    w = COURT_LINE_W
    out = [bar(c + u * s * (half_l - w / 2), n, width, w) for s in (1, -1)]                 # the baselines
    out += [bar(c + n * s * (half_w - w / 2), u, length, w) for s in (1, -1)]               # the doubles sidelines
    out += [bar(c + n * s * single, u, length, w) for s in (1, -1)]                         # the singles sidelines
    out += [bar(c + u * s * SERVICE_M * su, n, 2 * single, w) for s in (1, -1)]             # the service lines
    out.append(bar(c, u, 2 * SERVICE_M * su, w))                                            # the centre service line
    return out


def play_kind(tags: dict) -> str | None:
    """Which play class an OSM element is (PLAY_CLASSES), or None."""
    sports = set((tags.get("sport") or "").split(";"))
    if tags.get("leisure") == "pitch":
        return "tennis" if "tennis" in sports else "basketball" if "basketball" in sports else "pitch"
    if tags.get("leisure") == "playground":
        return "basketball" if "basketball" in sports else "playground"
    if tags.get("highway") == "pedestrian" or tags.get("area:highway") == "pedestrian" or tags.get("place") == "square":
        return "plaza"
    return None


def play_areas_from_elements(elements: list[dict], frame: Frame) -> list[dict]:
    """OSM elements (closed ways, and multipolygons' outer and inner ways, with geometry; Overpass's `out geom` shape) as play areas."""
    def ring_of(geometry: list[dict]) -> list[tuple[float, float]] | None:
        if len(geometry) < 4 or (geometry[0]["lat"], geometry[0]["lon"]) != (geometry[-1]["lat"], geometry[-1]["lon"]):
            return None
        x, y = frame.from_lonlat([p["lon"] for p in geometry[:-1]], [p["lat"] for p in geometry[:-1]])
        return [(round(float(a), 2), round(float(b), 2)) for a, b in zip(x, y)]

    out = []
    for el in elements:
        kind = play_kind(el.get("tags", {}))
        if not kind:
            continue
        if el["type"] == "way":
            ring = ring_of(el.get("geometry", []))
            if ring:
                out.append({"kind": kind, "rings": [ring]})
        elif el["type"] == "relation":
            members = [(m.get("role"), ring_of(m.get("geometry", []))) for m in el.get("members", []) if m.get("type") == "way"]
            holes = [r for role, r in members if role == "inner" and r]
            out += [{"kind": kind, "rings": [r] + holes} for role, r in members if role == "outer" and r]
    return out


def play_clauses() -> list:
    """What the play-areas query asks of OSM: pitches and playgrounds (ways and multipolygons), pedestrian areas and squares."""
    import read_the_local_osm as local_osm
    return [local_osm.way({"leisure": ("pitch", "playground")}), local_osm.relation({"leisure": ("pitch", "playground")}),
            local_osm.way({"highway": "pedestrian", "area": "yes"}), local_osm.way({"area:highway": "pedestrian"}), local_osm.way({"place": "square"})]


def play_areas(out: Path, ground: Path, frame: Frame) -> list[dict]:
    """OSM's courts, pitches, playgrounds and plazas over the streets' box, from data/play-areas.json, which the
    first run reads from the local OSM extract (delete it to read again)."""
    path = out / "play-areas.json"
    if not path.exists():
        import read_the_local_osm as local_osm
        from measure_in_local_metres import Box
        w, s, e, n = json.loads((ground / "streets.json").read_text())["bboxLonLat"]
        osm = local_osm.read_osm(Box(w, s, e, n), play_clauses())
        areas = play_areas_from_elements(osm["elements"], frame)
        data = {"origin": {"lat": frame.origin[0], "lon": frame.origin[1]}, "source": osm["source"]["label"], "areas": areas}
        PlayAreasFile.model_validate(data)
        path.write_text(json.dumps(data, separators=(",", ":")))
    return PlayAreasFile.model_validate_json(path.read_text()).model_dump()["areas"]


def simplify(pts: np.ndarray, tol: float) -> np.ndarray:
    """Douglas-Peucker: the polyline's vertices that keep it within tol metres of itself."""
    if len(pts) < 3:
        return pts
    a, b = pts[0], pts[-1]
    d = b - a
    ln = np.hypot(*d)
    dist = np.abs(d[0] * (pts[:, 1] - a[1]) - d[1] * (pts[:, 0] - a[0])) / ln if ln > 1e-9 else np.hypot(*(pts - a).T)
    k = int(np.argmax(dist))
    if dist[k] <= tol:
        return np.array([a, b])
    return np.vstack([simplify(pts[:k + 1], tol)[:-1], simplify(pts[k:], tol)])


def chain_ways(ways: list[dict]) -> list[list[list[float]]]:
    """Ways (each with nodes and pts) chained end to end where they share an end node, either way round."""
    left = [list(zip(w["nodes"], w["pts"])) for w in ways if len(w["nodes"]) > 1]
    chains = []
    while left:
        chain = left.pop(0)
        grew = True
        while grew:
            grew = False
            for i, w in enumerate(left):
                if w[0][0] == chain[-1][0]:
                    chain += w[1:]
                elif w[-1][0] == chain[-1][0]:
                    chain += w[::-1][1:]
                elif w[-1][0] == chain[0][0]:
                    chain = w[:-1] + chain
                elif w[0][0] == chain[0][0]:
                    chain = w[::-1][:-1] + chain
                else:
                    continue
                left.pop(i)
                grew = True
                break
        chains.append([list(p) for _, p in chain])
    return chains


def street_names(streets: dict, frame: Frame) -> dict:
    """The named streets as chained, simplified centrelines (StreetNamesFile)."""
    rank = {k: i for i, k in enumerate(["motorway", "trunk", "primary", "secondary", "tertiary", "residential", "living_street", "unclassified", "pedestrian"])}
    by_name: dict[str, list[dict]] = {}
    for w in streets["ways"]:
        if w.get("name") and w["kind"] in NAMED_KINDS and not w.get("bridge") and not w.get("tunnel"):
            by_name.setdefault(w["name"], []).append(w)
    out = []
    for name, ways in sorted(by_name.items()):
        kind = min((w["kind"].replace("_link", "") for w in ways), key=lambda k: rank.get(k, 99))
        for chain in chain_ways(ways):
            pts = simplify(np.asarray(chain, float), 2.0)
            if len(pts) > 1 and np.hypot(*np.diff(pts, axis=0).T).sum() > 20:
                out.append({"name": name, "kind": kind, "pts": [(round(float(x), 1), round(float(y), 1)) for x, y in pts]})
    return {"origin": {"lat": frame.origin[0], "lon": frame.origin[1]}, "source": "OpenStreetMap, from 10-fetch-the-ground/data/streets.json",
            "streets": out}


# ── the step ───────────────────────────────────────────────────────────────
def lay_streets(out: Path, ground: Path, frame: Frame, lines_only: bool = False) -> dict:
    """Write surfaces-ground.*, surfaces-lines.* and street-names.json from step 10's region, planimetrics, streets,
    site (its rails) and grids, step 65's class rasters (the lawns and the river), OSM's play areas and decks.json's
    rail decks. lines_only: write surfaces-lines.* alone (the markings and the railways), leaving the ground's
    meshes and the names as they are."""
    region = json.loads((ground / "region.json").read_text())
    planimetrics = json.loads((ground / "planimetrics.json").read_text())["polygons"]
    streets = json.loads((ground / "streets.json").read_text())
    rails = json.loads((ground / "site.json").read_text()).get("rails", [])
    decks = json.loads((out / "decks.json").read_text())["decks"] if (out / "decks.json").exists() else []
    play = play_areas(out, ground, frame)
    if not lines_only:
        names = street_names(streets, frame)
        StreetNamesFile.model_validate(names)
        (out / "street-names.json").write_text(json.dumps(names, separators=(",", ":")))
        log(f"streets: {len(names['streets'])} named centrelines, {len(play)} play areas and plazas")
    surfaces = json.loads((out / "surfaces.json").read_text())
    wide = surfaces["rasters"][-1]
    from PIL import Image
    classes = np.array(Image.open(out / wide["file"]))  # a paletted PNG: each pixel is its palette index, its class
    lawn = (raster_sdf(classes == surfaces["classes"].index("grass"), wide["cellM"], 1.0), tuple(wide["bounds"]))
    water = (raster_sdf(classes == surfaces["classes"].index("water"), wide["cellM"], 2.0), tuple(wide["bounds"]))
    dtm = Dtm(ground, frame)
    hood = [[ring] for ring in region["neighbourhood"]["outlines"]]
    easement = [[ring] for ring in region["easement"]["outlines"]]
    w, s, e, n = region["neighbourhood"]["bounds"]
    bounds = (w - 4, s - 4, e + 4, n + 4)

    # the coarse lattice, the cells near the easement handed to the fine one
    C = Lattice.over(bounds, CELL_M, snap=CELL_M)
    board = polygon_sdf(C, hood, 3 * CELL_M)
    near = polygon_sdf(C, easement, FINE_REACH_M + CELL_M)
    fine_cells = np.maximum.reduce([near[:-1, :-1], near[:-1, 1:], near[1:, :-1], near[1:, 1:]]) < FINE_REACH_M
    fields = class_fields(C, planimetrics, streets, lawn, board, play)
    soup = Soup.empty() if lines_only else ground_soup(C, fields, ~fine_cells, dtm)[0]
    jj, ii = np.nonzero(fine_cells)
    fb = (C.x0 + ii.min() * CELL_M, C.y0 + jj.min() * CELL_M, C.x0 + (ii.max() + 1) * CELL_M, C.y0 + (jj.max() + 1) * CELL_M)
    F = Lattice.over(fb, FINE_CELL_M)
    k = int(round(CELL_M / FINE_CELL_M))
    parent = np.zeros((F.ny - 1, F.nx - 1), bool)
    sub = fine_cells[jj.min():jj.max() + 1, ii.min():ii.max() + 1]
    parent[:sub.shape[0] * k, :sub.shape[1] * k] = np.kron(sub, np.ones((k, k), bool))[:F.ny - 1, :F.nx - 1]
    fine_fields = class_fields(F, planimetrics, streets, lawn, polygon_sdf(F, hood, 3 * FINE_CELL_M), play)
    if not lines_only:
        soup = soup.add(ground_soup(F, fine_fields, parent, dtm)[0])

    # the river, flat, on its own lattice: grown under the shore so the land's edge decides where it shows
    Wl = Lattice.over(bounds, WATER_CELL_M, snap=WATER_CELL_M)
    X, Y = Wl.xy()
    wd = np.maximum(sample_raster(water[0], water[1], X, Y, 3 * WATER_CELL_M) - 2.0, polygon_sdf(Wl, hood, 3 * WATER_CELL_M))
    if not lines_only:
        wm = march(Wl, wd)
        level = float(np.median(dtm(wm.x, wm.y))) if len(wm.ids) else 0.0
        soup = soup.add(soup_of(wm, np.full(len(wm.ids), level + LIFT["water"]), CLASSES.index("water")))

    sources = {"roadbed, median, sidewalk": "NYC Planimetrics in 10-fetch-the-ground/data/planimetrics.json",
               "footway, markings": "OpenStreetMap in 10-fetch-the-ground/data/streets.json",
               "lawn, water": f"step 65's {wide['file']} (OSM lawns off the LiDAR canopy; the river)",
               "tennis, basketball, pitch, playground, plaza": "OpenStreetMap (local extract) in play-areas.json",
               "heights": "10-fetch-the-ground's heights.json and heights-middle.json (bilinear)",
               "board": "region.json's neighbourhood outline"}

    # the footways and the markings, on the roadbed's field (the fine one near the easement)
    def field_at(name):
        def at(x, y):
            d = sample_lattice(C, fields[name], x, y)
            inf = (x >= F.x0) & (x <= F.x0 + (F.nx - 1) * F.cell) & (y >= F.y0) & (y <= F.y0 + (F.ny - 1) * F.cell)
            if inf.any():
                d[inf] = sample_lattice(F, fine_fields[name], x[inf], y[inf])
            return d
        return at
    road_at, walk_at = field_at("roadbed"), field_at("sidewalk")
    on_board = lambda x, y: sample_lattice(C, board, x, y) < -FOOTWAY_HALF_M
    paths = [w["pts"] for w in streets["ways"] if w["kind"] in PATH_KINDS and w.get("footway") not in ("sidewalk", "crossing")
             and not w.get("tunnel") and not w.get("bridge")]
    quads = [q for pts in paths for q in strip(np.asarray(pts, float), 0.0, 2 * FOOTWAY_HALF_M,
                                                lambda x, y: on_board(x, y) & (road_at(x, y) > 0.5) & (walk_at(x, y) > 0.5), step=CELL_M)]
    g = None
    if not lines_only:
        foot = lines_soup({c: quads if c == "white" else [] for c in LINE_CLASSES}, dtm, lift=LIFT["footway"])
        soup = soup.add(Soup(foot.pos, np.full(len(foot.pos), CLASSES.index("footway"), np.int16), foot.tri))
        g = encode(tiles_of(soup), CLASSES, out, "surfaces-ground", frame, sources)
        log(f"streets: surfaces-ground {g['triangleCount']:,} triangles, {g['vertexCount']:,} vertices in {len(g['tiles'])} tiles; "
            + ", ".join(f"{k} {v:,}" for k, v in g["trianglesByClass"].items()))
    quads = markings(streets, road_at)
    quads["white"] += [q for a in play if a["kind"] == "tennis" for q in court_lines(a["rings"][0])]
    lines = lines_soup(quads, dtm)
    # the railways after the markings, on their own heights (the ground, or a rail deck's surface)
    track = rail_quads(rails, lambda x, y: sample_lattice(C, board, x, y) < -0.5)
    lines = lines.add(lines_soup({c: track.get(c, []) for c in LINE_CLASSES}, rail_height(rails, decks, dtm), lift=RAIL_LIFT_M))
    l = encode(tiles_of(lines), LINE_CLASSES, out, "surfaces-lines", frame,
               {"markings": sources["footway, markings"], "railways": "OpenStreetMap's railway=rail in 10-fetch-the-ground/data/site.json; "
                "rail decks from decks.json"}, class_of=lambda c: c // 2)
    log(f"streets: surfaces-lines {l['triangleCount']:,} triangles; " + ", ".join(f"{k} {v:,}" for k, v in l["trianglesByClass"].items()))
    return {"ground": g, "lines": l}


def sample_lattice(L: Lattice, v: np.ndarray, x: np.ndarray, y: np.ndarray) -> np.ndarray:
    """Bilinear samples of a field on a lattice (clamped to its edge)."""
    fx = np.clip((np.asarray(x) - L.x0) / L.cell, 0, L.nx - 1.001)
    fy = np.clip((np.asarray(y) - L.y0) / L.cell, 0, L.ny - 1.001)
    i, j = np.floor(fx).astype(np.int64), np.floor(fy).astype(np.int64)
    tx, ty = fx - i, fy - j
    return (v[j, i] * (1 - tx) * (1 - ty) + v[j, i + 1] * tx * (1 - ty) + v[j + 1, i] * (1 - tx) * ty + v[j + 1, i + 1] * tx * ty)
