import numpy as np
from thin_the_street_surfaces import endelta, thin_file, thin_tile, undelta, weld


def lattice(n: int, step: int, code: int, z=lambda x, y: 0.0, x0: int = 0, y0: int = 0):
    """An n x n lattice of `step` cm cells, two triangles each, wound counter-clockwise seen from above."""
    xs = [(x0 + i * step, y0 + j * step) for j in range(n + 1) for i in range(n + 1)]
    v = np.array([[x, y, round(z(x, y)), code] for x, y in xs], np.int64)
    t = []
    for j in range(n):
        for i in range(n):
            a = j * (n + 1) + i
            t += [(a, a + 1, a + n + 2), (a, a + n + 2, a + n + 1)]
    return v, np.array(t, np.int64)


def height_at(v, t, x, y):
    for a, b, c in t:
        (ax, ay, az), (bx, by, bz), (cx, cy, cz) = v[a, :3], v[b, :3], v[c, :3]
        d = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
        wb = ((x - ax) * (cy - ay) - (y - ay) * (cx - ax)) / d
        wc = ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / d
        if min(wb, wc, 1 - wb - wc) >= -1e-9:
            return (1 - wb - wc) * az + wb * bz + wc * cz
    return None


def area(v, t):
    return sum(abs((v[b, 0] - v[a, 0]) * (v[c, 1] - v[a, 1]) - (v[b, 1] - v[a, 1]) * (v[c, 0] - v[a, 0])) / 2 for a, b, c in t)


def test_a_flat_square_of_one_class_keeps_its_corners_and_little_else():
    v, t = lattice(7, 200, 0)  # 14 m: its diagonal under the 20 m longest edge
    v2, t2 = thin_tile(v, t, np.zeros(len(v), bool), set())
    assert len(t2) <= 4
    assert area(v2, t2) == area(v, t)
    assert {(0, 0), (1400, 0), (0, 1400), (1400, 1400)} <= {tuple(p) for p in v2[:, :2].tolist()}


def test_no_new_edge_is_longer_than_20_m():
    v, t = lattice(20, 200, 0)
    v2, t2 = thin_tile(v, t, np.zeros(len(v), bool), set())
    assert len(t2) < len(t) / 10
    for tri in t2:
        for i in range(3):
            a, b = v2[tri[i], :2], v2[tri[(i + 1) % 3], :2]
            assert np.hypot(*(a - b)) <= 2000


def test_every_removed_vertex_stays_within_a_centimetre_of_the_thinned_surface():
    v, t = lattice(12, 200, 0, z=lambda x, y: 3.0 * np.sin(x / 700.0) + 0.002 * y)
    v2, t2 = thin_tile(v, t, np.zeros(len(v), bool), set())
    assert len(t2) < len(t)
    for x, y, z, _ in v.tolist():
        assert abs(height_at(v2, t2, x, y) - z) <= 1.0 + 1e-9


def test_a_bump_stays():
    v, t = lattice(6, 200, 0, z=lambda x, y: 5.0 if (x, y) == (600, 600) else 0.0)
    v2, _ = thin_tile(v, t, np.zeros(len(v), bool), set())
    assert [600, 600, 5, 0] in v2.tolist()


def test_the_winding_is_kept_and_nothing_folds():
    v, t = lattice(8, 200, 0, z=lambda x, y: 0.001 * x * y / 100)
    v2, t2 = thin_tile(v, t, np.zeros(len(v), bool), set())
    for a, b, c in t2:
        assert (v2[b, 0] - v2[a, 0]) * (v2[c, 1] - v2[a, 1]) - (v2[b, 1] - v2[a, 1]) * (v2[c, 0] - v2[a, 0]) > 0


def test_a_fixed_vertex_and_a_kept_class_stay_as_laid():
    v, t = lattice(6, 200, 0)
    fixed = np.zeros(len(v), bool); fixed[3 * 7 + 3] = True
    v2, _ = thin_tile(v, t, fixed, set())
    assert [600, 600, 0, 0] in v2.tolist()
    v3, t3 = thin_tile(*lattice(6, 200, 6), np.zeros(49, bool), {6})
    assert len(t3) == 72 and len(v3) == 49


def test_a_seam_between_two_classes_keeps_every_vertex_on_both_sides():
    # two classes side by side in one tile, meeting along x = 1200; and a second tile's square sharing its far edge
    a, ta = lattice(6, 200, 0)
    b, tb = lattice(6, 200, 2, x0=1200)
    v = np.vstack([a, b]); t = np.vstack([ta, tb + len(a)])
    pv, pi = endelta(v, t)
    c, tc = lattice(6, 200, 0, x0=2400)
    qv, qi = endelta(c, tc)
    meta = {"classes": ["roadbed", "median", "sidewalk"], "tiles": [
        {"origin": [0.0, 0.0, 0.0], "vertexOffset": 0, "vertexCount": len(v), "indexOffset": 0, "indexCount": len(pi)},
        {"origin": [0.0, 0.0, 0.0], "vertexOffset": len(v), "vertexCount": len(c), "indexOffset": len(pi), "indexCount": len(qi)}]}
    ov, oi, out = thin_file(np.vstack([pv, qv]), np.concatenate([pi, qi]), meta, set(), False)
    t0 = out["tiles"][0]
    w, _ = undelta(ov[:t0["vertexCount"]], oi[:t0["indexCount"]])
    seam = {(x, y) for x, y, _, code in w.tolist() if x == 1200}
    assert seam == {(1200, y) for y in range(0, 1201, 200)}
    for code in (0, 2):
        assert {(x, y) for x, y, _, cd in w.tolist() if x == 1200 and cd == code} == seam
    far = {(x, y) for x, y, _, cd in w.tolist() if x == 2400}
    assert far == {(2400, y) for y in range(0, 1201, 200)}
    assert out["triangleCount"] < (len(t) + len(tc))
    assert out["trianglesByClass"]["roadbed"] + out["trianglesByClass"]["sidewalk"] == out["triangleCount"]


def test_a_straight_lane_line_loses_its_cuts_and_keeps_its_ends():
    # a 0.1 m strip 18 m long cut every 2 m (its diagonal under the 20 m longest edge), sides coded class*2 + side
    left = [[x, 0, 0, 2] for x in range(0, 1801, 200)]
    right = [[x, 10, 0, 3] for x in range(0, 1801, 200)]
    v = np.array(left + right, np.int64)
    n = len(left)
    t = np.array([tri for i in range(n - 1) for tri in ((i, i + 1, n + i + 1), (i, n + i + 1, n + i))], np.int64)
    pv, pi = endelta(v, t)
    meta = {"classes": ["white", "yellow"], "tiles": [{"origin": [0.0, 0.0, 0.0], "vertexOffset": 0, "vertexCount": len(v), "indexOffset": 0, "indexCount": len(pi)}]}
    ov, oi, out = thin_file(pv, pi, meta, set(), True)
    w, tw = undelta(ov, oi)
    assert out["triangleCount"] == 2
    assert sorted(map(tuple, w[:, :2].tolist())) == [(0, 0), (0, 10), (1800, 0), (1800, 10)]
    assert sorted(w[:, 3].tolist()) == [2, 2, 3, 3]


def test_welding_joins_a_repeated_vertex_and_drops_what_folds():
    v = np.array([[0, 0, 0, 0], [100, 0, 0, 0], [0, 100, 0, 0], [100, 0, 0, 0], [100, 100, 0, 0]], np.int64)
    t = np.array([[0, 1, 2], [3, 4, 2], [1, 3, 4]], np.int64)
    w, tw = weld(v, t)
    assert len(w) == 4 and tw.tolist() == [[0, 1, 2], [1, 3, 2]]


def test_the_packing_round_trips():
    v, t = lattice(3, 150, 4, z=lambda x, y: x / 10)
    pv, pi = endelta(v, t)
    w, tw = undelta(pv, pi)
    assert w.tolist() == v.tolist()
    assert sorted(map(sorted, tw.tolist())) == sorted(map(sorted, t.tolist()))
