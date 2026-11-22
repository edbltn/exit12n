"""Thin the streets' meshes: fewer triangles where the draped surface is flat, the same streets to the centimetre.

Step 70 meshes every class on a 2 m lattice (0.5 m near the easement) and drapes each vertex on the terrain, so a
flat roadbed carries a triangle pair every 2 m and a straight lane line a cut every 2 m. A phone draws all of them
(Eric, 2026-11-21: "more memory optimized by reducing polygon counts"). This step removes a vertex where its
neighbours already describe the surface: every vertex it ever removed stays within `TOL_CM` (1 cm) of the thinned
surface, measured straight up, so a street keeps its height everywhere to the centimetre. What it never changes:

- a seam: a vertex whose position another class or another tile also uses stays, so two classes and two tiles still
  share every vertex of their seam and no crack opens between them;
- an outline: an edge vertex goes only where it stands within `TOL_CM` of the straight line through its neighbours
  on the edge (a straight run of an edge, a straight stretch of a lane line); a corner stays;
- an upright face (the curbs, and anything whose triangles do not all face up): it is left as laid;
- the class and the side code of what stays, the tiles and their origins, the winding.

The vertices are welded first (step 70's soup repeats a vertex where marched regions of one class meet), then removed
in sweeps, the flattest first; each hole a removal leaves is filled by ear clipping, the best-shaped ear first. A new
triangle is no longer than `MAX_EDGE_CM` on a side, so the terrain's lowering under the streets (the viewer's
30-shape-the-terrain) stays local. It works on the packed files as step 62 does, and rewrites them in place.
"""
from __future__ import annotations

import gzip
import json
import math
from pathlib import Path

import numpy as np

TOL_CM = 1.0
MAX_EDGE_CM = 2000.0
#: classes left as laid: the curbs' upright faces (surfaces-ground's class 6)
KEEP = {"surfaces-ground": {6}, "surfaces-lines": set()}
#: the sweeps' tolerances, a share of TOL_CM: the flattest go first, so a later removal finds the better neighbours
SWEEPS = (0.25, 0.5, 1.0, 1.0)


def undelta(vertices: np.ndarray, indices: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """A tile's int16 (n, 4) delta-coded vertices and uint16 delta-coded indices as absolute values (step 70's undelta)."""
    v = vertices.astype(np.int64)
    v[:, :3] = (np.cumsum(v[:, :3], axis=0) + 32768) % 65536 - 32768
    d = indices.astype(np.int64).reshape(-1, 3)
    a = np.cumsum(d[:, 0]) % 65536
    return v, np.column_stack([a, (a + d[:, 1]) % 65536, (a + d[:, 2]) % 65536])


def endelta(v: np.ndarray, tri: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """The inverse: absolute (n, 4) vertices and (m, 3) triangles as step 70 packs them (each triangle turned to start
    at its lowest index, winding kept, sorted, delta-coded)."""
    out = v.astype(np.int64).copy()
    out[1:, :3] = np.diff(out[:, :3], axis=0)
    t = np.asarray(tri, np.int64).reshape(-1, 3)
    if len(t):
        k = np.argmin(t, axis=1)
        t = np.stack([t[np.arange(len(t)), (k + r) % 3] for r in range(3)], axis=1)
        t = t[np.lexsort((t[:, 2], t[:, 1], t[:, 0]))]
        d = np.column_stack([np.diff(t[:, 0], prepend=0), t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]])
    else:
        d = np.zeros((0, 3), np.int64)
    return ((out + 32768) % 65536 - 32768).astype("<i2"), (d % 65536).astype("<u2").ravel()


def _cross(ax, ay, bx, by, cx, cy):
    return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)


class _Mesh:
    """One tile's welded mesh with the topology the removals need, in centimetres."""

    def __init__(self, v: np.ndarray, tri: np.ndarray, keep_codes: set[int], fixed: np.ndarray, lines: bool = False):
        self.x, self.y, self.z = (v[:, k].astype(float).tolist() for k in range(3))
        # what a triangle must share to be thinned as one surface: its class (a marking's code is its class · 2 + side)
        self.code = (v[:, 3] // 2 if lines else v[:, 3]).tolist()
        self.tris: list[list[int] | None] = [list(map(int, t)) for t in tri]
        self.points: list[list[tuple[float, float, float]]] = [[] for _ in self.tris]
        self.around: list[set[int]] = [set() for _ in self.x]
        for k, t in enumerate(self.tris):
            for i in t:
                self.around[i].add(k)
        areas = [self.area(t) for t in self.tris]
        pos = sum(1 for a in areas if a > 0)
        self.sign = 1.0 if pos >= len(areas) - pos else -1.0
        self.fixed = fixed.tolist()
        self.keep_codes = keep_codes

    def area(self, t) -> float:
        a, b, c = t
        return 0.5 * _cross(self.x[a], self.y[a], self.x[b], self.y[b], self.x[c], self.y[c])

    def ring(self, v: int):
        """v's neighbours in order round it and whether they close (interior) or run edge to edge (on the outline);
        None where its fan is not a simple disc or half-disc facing up."""
        nxt: dict[int, int] = {}
        for k in self.around[v]:
            t = self.tris[k]
            if self.code[t[0]] != self.code[v] or self.code[t[1]] != self.code[v] or self.code[t[2]] != self.code[v]:
                return None
            if self.area(t) * self.sign <= 1e-6:
                return None
            i = t.index(v)
            a, b = t[(i + 1) % 3], t[(i + 2) % 3]
            if a in nxt:
                return None
            nxt[a] = b
        if len(nxt) < 2:
            return None
        starts = set(nxt) - set(nxt.values())
        if not starts:  # closed: one cycle through every neighbour
            first = next(iter(nxt))
            order, cur = [first], nxt[first]
            while cur != first:
                if cur not in nxt or len(order) > len(nxt):
                    return None
                order.append(cur)
                cur = nxt[cur]
            return (order, True) if len(order) == len(nxt) else None
        if len(starts) != 1:
            return None
        cur = starts.pop()
        order = [cur]
        while cur in nxt:
            cur = nxt[cur]
            order.append(cur)
            if len(order) > len(nxt) + 1:
                return None
        return (order, False) if len(order) == len(nxt) + 1 else None

    def fill(self, poly: list[int]) -> list[tuple[int, int, int]] | None:
        """Ear-clip a simple polygon (wound with the mesh), the best-shaped ear first; None if it cannot be filled."""
        P = list(poly)
        out = []
        X, Y, s = self.x, self.y, self.sign
        while len(P) > 3:
            best, best_q = -1, -1.0
            n = len(P)
            for i in range(n):
                a, b, c = P[i - 1], P[i], P[(i + 1) % n]
                cr = _cross(X[a], Y[a], X[b], Y[b], X[c], Y[c]) * s
                if cr <= 1e-6:
                    continue
                inside = False
                for q in P:
                    if q in (a, b, c):
                        continue
                    if (_cross(X[a], Y[a], X[b], Y[b], X[q], Y[q]) * s >= 0 and _cross(X[b], Y[b], X[c], Y[c], X[q], Y[q]) * s >= 0
                            and _cross(X[c], Y[c], X[a], Y[a], X[q], Y[q]) * s >= 0):
                        inside = True
                        break
                if inside:
                    continue
                la = math.hypot(X[b] - X[c], Y[b] - Y[c]); lb = math.hypot(X[a] - X[c], Y[a] - Y[c]); lc = math.hypot(X[a] - X[b], Y[a] - Y[b])
                quality = cr / max(la * la + lb * lb + lc * lc, 1e-9)
                if quality > best_q:
                    best, best_q = i, quality
            if best < 0:
                return None
            out.append((P[best - 1], P[best], P[(best + 1) % n]))
            del P[best]
        a, b, c = P
        if _cross(X[a], Y[a], X[b], Y[b], X[c], Y[c]) * s <= 1e-6:
            return None
        out.append((a, b, c))
        return out

    def plane_z(self, t, px, py) -> tuple[float, float]:
        """The height of triangle t's plane over (px, py), and how far outside t the point lies (0 inside, in barycentric units)."""
        a, b, c = t
        X, Y, Z = self.x, self.y, self.z
        d = _cross(X[a], Y[a], X[b], Y[b], X[c], Y[c])
        wb = _cross(X[a], Y[a], px, py, X[c], Y[c]) / d
        wc = _cross(X[a], Y[a], X[b], Y[b], px, py) / d
        wa = 1.0 - wb - wc
        return wa * Z[a] + wb * Z[b] + wc * Z[c], max(0.0, -wa, -wb, -wc)

    def try_remove(self, v: int, tol: float) -> bool:
        if self.fixed[v] or self.code[v] in self.keep_codes or not self.around[v]:
            return False
        r = self.ring(v)
        if r is None:
            return False
        order, closed = r
        X, Y, Z = self.x, self.y, self.z
        if not closed:
            # an outline vertex: it goes only off a straight run, within tol of the line through its two edge neighbours
            p, q = order[0], order[-1]
            dx, dy, dz = X[q] - X[p], Y[q] - Y[p], Z[q] - Z[p]
            L2 = dx * dx + dy * dy
            if L2 < 1e-9:
                return False
            t = ((X[v] - X[p]) * dx + (Y[v] - Y[p]) * dy) / L2
            if not 0.0 < t < 1.0:
                return False
            ex, ey, ez = X[p] + t * dx - X[v], Y[p] + t * dy - Y[v], Z[p] + t * dz - Z[v]
            if math.hypot(ex, ey) > tol or abs(ez) > tol:
                return False
            if len(order) == 2:
                return False  # a lone triangle: nothing left to fill
            fan = self.around[v]
            if any(k not in fan and q in self.tris[k] for k in self.around[p]):
                return False  # p and q already share an edge elsewhere: the new edge would double it
        new = self.fill(order)
        if new is None:
            return False
        for t in new:
            for i in range(3):
                a, b = t[i], t[(i + 1) % 3]
                if math.hypot(X[a] - X[b], Y[a] - Y[b]) > MAX_EDGE_CM:
                    return False
        old = list(self.around[v])
        pts = [(X[v], Y[v], Z[v])] + [pt for k in old for pt in self.points[k]]
        assigned: list[list[tuple[float, float, float]]] = [[] for _ in new]
        for pt in pts:
            best_k, best_out, best_z = -1, float("inf"), 0.0
            for k, t in enumerate(new):
                z, outside = self.plane_z(t, pt[0], pt[1])
                if outside < best_out:
                    best_k, best_out, best_z = k, outside, z
                    if outside == 0.0:
                        break
            if abs(best_z - pt[2]) > tol:
                return False
            assigned[best_k].append(pt)
        for k in old:
            for i in self.tris[k]:
                if i != v:
                    self.around[i].discard(k)
            self.tris[k] = None
            self.points[k] = []
        self.around[v] = set()
        for t, ps in zip(new, assigned):
            k = len(self.tris)
            self.tris.append(list(t))
            self.points.append(ps)
            for i in t:
                self.around[i].add(k)
        return True


def weld(v: np.ndarray, tri: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """One vertex per (position, code), in the order they first appear; triangles that fold to a line go."""
    _, first, inverse = np.unique(v, axis=0, return_index=True, return_inverse=True)
    order = np.argsort(first)
    rank = np.empty_like(order)
    rank[order] = np.arange(len(order))
    t = rank[inverse.ravel()][tri]
    t = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])]
    return v[np.sort(first)], t


def thin_tile(v: np.ndarray, tri: np.ndarray, fixed: np.ndarray, keep_codes: set[int], tol: float = TOL_CM, lines: bool = False) -> tuple[np.ndarray, np.ndarray]:
    """One tile, absolute centimetre vertices (n, 4: x, y, z, code) and (m, 3) triangles, already welded; `fixed` marks
    the vertices that must stay (seams). Returns the thinned vertices (the survivors, in their order) and triangles."""
    m = _Mesh(v, tri, keep_codes, fixed, lines)
    for share in SWEEPS:
        removed = 0
        for i in range(len(m.x)):
            if m.try_remove(i, tol * share):
                removed += 1
        if not removed:
            break
    alive = sorted({i for t in m.tris if t is not None for i in t})
    remap = {i: k for k, i in enumerate(alive)}
    tris = np.array([[remap[i] for i in t] for t in m.tris if t is not None], np.int64).reshape(-1, 3)
    return v[alive], tris


def thin_file(vertices: np.ndarray, indices: np.ndarray, meta: dict, keep_codes: set[int], lines: bool, tol: float = TOL_CM):
    """Every tile of one packed file (step 70's surfaces-ground or surfaces-lines), thinned; returns the packed buffers
    and the updated index. A position two codes (classes, or a marking's two sides) or two tiles share is a seam."""
    tiles = []
    for tile in meta["tiles"]:
        vv = vertices[tile["vertexOffset"]:tile["vertexOffset"] + tile["vertexCount"]]
        ii = indices[tile["indexOffset"]:tile["indexOffset"] + tile["indexCount"]]
        a, t = undelta(vv, ii)
        o = np.round(np.asarray(tile["origin"][:2]) * 100).astype(np.int64)
        a, t = weld(a, t)
        tiles.append((tile, a, t, a[:, 0] + o[0], a[:, 1] + o[1]))
    # who uses each position: a seam where two codes (classes; a marking's sides are one class) or two tiles do
    users: dict[tuple[int, int], set] = {}
    for k, (_, a, _, gx, gy) in enumerate(tiles):
        group = a[:, 3] // 2 if lines else a[:, 3]
        for x, y, c in zip(gx.tolist(), gy.tolist(), group.tolist()):
            users.setdefault((x, y), set()).add((k, c))
    vs, ix, out_tiles = [], [], []
    counts = {name: 0 for name in meta["classes"]}
    vo = io = 0
    for k, (tile, a, t, gx, gy) in enumerate(tiles):
        fixed = np.array([len(users[(x, y)]) > 1 for x, y in zip(gx.tolist(), gy.tolist())], bool)
        a2, t2 = thin_tile(a, t, fixed, keep_codes, tol, lines)
        pv, pi = endelta(a2, t2)
        codes = a2[t2[:, 0], 3] // (2 if lines else 1) if len(t2) else np.zeros(0, np.int64)
        for c in np.unique(codes):
            counts[meta["classes"][int(c)]] += int(np.count_nonzero(codes == c))
        vs.append(pv); ix.append(pi)
        out_tiles.append({**tile, "vertexOffset": vo, "vertexCount": len(a2), "indexOffset": io, "indexCount": len(pi)})
        vo += len(a2); io += len(pi)
    out = {**meta, "tiles": out_tiles, "vertexCount": vo, "triangleCount": io // 3, "trianglesByClass": counts}
    return np.concatenate(vs), np.concatenate(ix), out


def thin_surface_tiles(out: Path, stems=("surfaces-ground", "surfaces-lines"), tol: float = TOL_CM) -> dict[str, dict[str, int]]:
    """Thin the packed street files in `out` in place (the .gz and the plain binaries, and the JSON index)."""
    result = {}
    for stem in stems:
        path = out / (stem + ".json")
        if not path.exists():
            continue
        meta = json.loads(path.read_text())
        vp, ip = out / (meta["vertexFile"] + ".gz"), out / (meta["indexFile"] + ".gz")
        vraw = np.frombuffer(gzip.decompress(vp.read_bytes()), dtype="<i2")
        iraw = np.frombuffer(gzip.decompress(ip.read_bytes()), dtype="<u2")
        if vraw.size != meta["vertexCount"] * 4 or iraw.size != meta["triangleCount"] * 3:
            raise ValueError(f"{stem} buffers do not match their metadata")
        v, i, updated = thin_file(vraw.reshape(-1, 4), iraw, meta, KEEP.get(stem, set()), stem == "surfaces-lines", tol)
        vb, ib = v.astype("<i2", copy=False).tobytes(), i.astype("<u2", copy=False).tobytes()
        vp.write_bytes(gzip.compress(vb, 9, mtime=0)); ip.write_bytes(gzip.compress(ib, 9, mtime=0))
        for raw_path, data in ((out / meta["vertexFile"], vb), (out / meta["indexFile"], ib)):
            if raw_path.exists():
                raw_path.write_bytes(data)
        path.write_text(json.dumps(updated, separators=(",", ":")))
        result[stem] = {"trianglesBefore": meta["triangleCount"], "trianglesAfter": updated["triangleCount"],
                        "verticesBefore": meta["vertexCount"], "verticesAfter": updated["vertexCount"]}
    return result


if __name__ == "__main__":  # .venv/bin/python 15-scan-the-structures/63-thin-the-street-surfaces.py [data dir]
    import sys
    folder = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent / "data"
    print(json.dumps(thin_surface_tiles(folder), indent=1))
