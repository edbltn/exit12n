import json

import numpy as np
import pytest
from lay_the_streets import (Lattice, Soup, chain_ways, court_lines, curb_of, encode, march, undelta, nonzero_inside, play_kind, polygon_sdf,
                             rings_to_segments, simplify, strip, tiles_of)
from measure_in_local_metres import Frame


def area(m):
    p = np.column_stack([m.x, m.y])[np.searchsorted(m.ids, m.triangles)]
    a, b, c = p[:, 0], p[:, 1], p[:, 2]
    return 0.5 * ((b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (c[:, 0] - a[:, 0]) * (b[:, 1] - a[:, 1]))


def test_a_square_comes_back_with_its_own_edges_and_area():
    L = Lattice(0.0, 0.0, 2.0, 11, 11)
    square = [[[[3.3, 3.3], [15.1, 3.3], [15.1, 12.7], [3.3, 12.7]]]]
    m = march(L, polygon_sdf(L, square, 6.0))
    tri_area = area(m)
    assert (tri_area > -1e-9).all()                       # every triangle counter-clockwise from above
    # the square's own area, not the lattice's: only its four corners are cut, by under half a square metre each
    assert 0 < 11.8 * 9.4 - tri_area.sum() < 4 * 0.5
    assert abs(m.x.min() - 3.3) < 1e-6 and abs(m.x.max() - 15.1) < 1e-6 and abs(m.y.max() - 12.7) < 1e-6


def test_overlapping_polygons_are_a_union_and_holes_stay_holes():
    L = Lattice(0.0, 0.0, 1.0, 21, 21)
    a = [[[2, 2], [12, 2], [12, 12], [2, 12]]]
    b = [[[8, 8], [18, 8], [18, 18], [8, 18]]]
    holed = [[[2, 2], [18, 2], [18, 18], [2, 18]], [[6, 6], [6, 14], [14, 14], [14, 6]]]   # its hole wound either way
    inside = nonzero_inside(L, rings_to_segments([a, b]))
    assert inside[10, 10] and inside[4, 4] and inside[16, 16] and not inside[16, 4]
    inside = nonzero_inside(L, rings_to_segments([holed]))
    assert inside[3, 3] and not inside[10, 10]


def test_two_classes_that_meet_share_their_seam():
    L = Lattice(0.0, 0.0, 1.0, 13, 9)
    # both reach past the lattice, so between them they cover all of it
    left = polygon_sdf(L, [[[[-1, -1], [5.25, -1], [6.75, 9], [-1, 9]]]], 3.0)
    right = np.maximum(polygon_sdf(L, [[[[-1, -1], [13, -1], [13, 9], [-1, 9]]]], 3.0), -left)
    a, b = march(L, left), march(L, right)
    # the crossings on the seam (not the lattice's own corners, which each side keeps for itself)
    seam = lambda m: {(round(x, 6), round(y, 6)) for x, y in zip(m.x, m.y) if 0.1 < y < 7.9 and 5 < x < 7 and abs(x - round(x)) > 1e-6}
    assert seam(a) and seam(a) == seam(b)
    assert abs(area(a).sum() + area(b).sum() - 12 * 8) < 1e-6


def test_a_curb_faces_out_of_its_region():
    L = Lattice(0.0, 0.0, 1.0, 8, 8)
    m = march(L, polygon_sdf(L, [[[[2.5, 2.5], [5.5, 2.5], [5.5, 5.5], [2.5, 5.5]]]], 3.0))
    z = np.zeros(len(m.ids))
    c = curb_of(m, z + 0.15, z - 0.05, 6)
    p = c.pos[c.tri]
    nrm = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    cen = p.mean(axis=1)[:, :2] - [4.0, 4.0]
    assert (np.einsum("ij,ij->i", nrm[:, :2], cen) > 0).all()


def test_a_dashed_lane_line_is_ten_feet_on_thirty_off():
    pts = np.array([[0.0, 0.0], [100.0, 0.0]])
    quads = strip(pts, 1.0, 0.1, lambda x, y: np.ones(len(x), bool), dash=(3.048, 9.144))
    covered = sum(q[3][0] - q[0][0] for q in quads)
    assert abs(covered - 9 * 3.048) < 0.05 - 1e-9 or abs(covered - 8 * 3.048 - (100 - 8 * 12.192)) < 0.05
    assert all(abs(q[0][1] - 1.05) < 1e-9 and abs(q[1][1] - 0.95) < 1e-9 for q in quads)


def test_tiles_round_trip_through_the_int16_encoding(tmp_path):
    pos = np.array([[0, 0, 5], [300, 0, 5.5], [300, 300, 6], [0.01, 300, 7]], float)
    soup = Soup(pos, np.array([0, 0, 1, 1], np.int16), np.array([[0, 1, 2], [0, 2, 3]]))
    tiles = tiles_of(soup)
    meta = encode(tiles, ["a", "b"], tmp_path, "t", Frame(), {})
    v = np.frombuffer((tmp_path / "t.i16").read_bytes(), "<i2").reshape(-1, 4)
    i = np.frombuffer((tmp_path / "t.u16").read_bytes(), "<u2")
    got = []
    for t in meta["tiles"]:
        o = np.array(t["origin"])
        vv, tri = undelta(v[t["vertexOffset"]:t["vertexOffset"] + t["vertexCount"]], i[t["indexOffset"]:t["indexOffset"] + t["indexCount"]])
        got.append((vv[:, :3] / 100 + o)[tri])
    back = np.vstack(got).reshape(-1, 3)
    want = pos[np.array([[0, 1, 2], [0, 2, 3]])].reshape(-1, 3)
    assert {tuple(np.round(r, 2)) for r in back} == {tuple(np.round(r, 2)) for r in want}
    assert meta["triangleCount"] == 2 and json.loads((tmp_path / "t.json").read_text())["vertexFile"] == "t.i16"


def test_one_tennis_court_gets_its_nine_lines_and_a_whole_club_none():
    # a court turned 29 degrees, as Manhattan's grid is
    a = np.radians(29)
    u, n = np.array([np.cos(a), np.sin(a)]), np.array([-np.sin(a), np.cos(a)])
    ring = [list(100 * u + su * 11.885 * u + sn * 5.485 * n) for su, sn in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    lines = court_lines(ring)
    assert len(lines) == 9
    ends = np.vstack(lines)
    # every line stays on the court: within its half length and half width of the centre
    rel = ends - 100 * u
    assert (np.abs(rel @ u) <= 11.885 + 1e-6).all() and (np.abs(rel @ n) <= 5.485 + 1e-6).all()
    assert court_lines([[0, 0], [147, 0], [147, 45], [0, 45]]) == []


def test_play_kinds_follow_the_sport_tag():
    assert play_kind({"leisure": "pitch", "sport": "tennis"}) == "tennis"
    assert play_kind({"leisure": "pitch", "sport": "table_tennis"}) == "pitch"
    assert play_kind({"leisure": "pitch", "sport": "soccer;basketball"}) == "basketball"
    assert play_kind({"leisure": "playground"}) == "playground"
    assert play_kind({"highway": "pedestrian", "area": "yes"}) == "plaza"
    assert play_kind({"leisure": "park"}) is None


def test_ways_of_one_name_chain_end_to_end_either_way_round():
    ways = [{"nodes": [2, 3], "pts": [[10, 0], [20, 0]]}, {"nodes": [1, 2], "pts": [[0, 0], [10, 0]]},
            {"nodes": [4, 3], "pts": [[30, 0], [20, 0]]}, {"nodes": [8, 9], "pts": [[0, 50], [10, 50]]}]
    chains = chain_ways(ways)
    assert sorted(len(c) for c in chains) == [2, 4]
    long = max(chains, key=len)
    assert [p[0] for p in long] in ([0, 10, 20, 30], [30, 20, 10, 0])
    assert simplify(np.array([[0, 0], [10, 0.5], [20, 0]], float), 2.0).tolist() == [[0, 0], [20, 0]]


def test_open_track_is_ballast_two_steel_rails_at_standard_gauge_and_ties_every_60_cm():
    from lay_the_streets import RAIL, rail_quads
    keep = lambda x, y: np.ones(len(x), bool)
    q = rail_quads([{"cover": "open", "pts": [[0.0, 0.0], [30.0, 0.0]]}], keep)
    assert not q["tunnel"]
    # the ballast: one strip 4 m wide, centred on the line
    ys = np.vstack(q["ballast"])[:, 1]
    assert ys.max() == pytest.approx(2.0) and ys.min() == pytest.approx(-2.0)
    # the steel: two strips whose inner faces stand the standard gauge apart (1.435 m), each RAIL["steelM"] wide
    left = sorted({round(float(v), 6) for s in q["steel"] for v in s[:, 1]})
    assert len(left) == 4
    assert left[2] - left[1] == pytest.approx(1.435) and left[1] - left[0] == pytest.approx(RAIL["steelM"])
    assert abs(sum(left)) < 1e-6                                    # centred on the line
    # the ties: across the track, every 0.6 m along it, each as long as RAIL["tieM"]
    centres = np.array(sorted(s.mean(axis=0)[0] for s in q["tie"]))
    assert len(centres) == 50 and np.diff(centres) == pytest.approx(np.full(49, 0.6))
    t = q["tie"][0]
    assert np.hypot(*(t[3] - t[0])) == pytest.approx(RAIL["tieM"]) and abs(t[3][0] - t[0][0]) < 1e-9   # runs across (y)


def test_a_tunnel_is_only_a_dashed_course_and_the_board_cuts_the_track():
    from lay_the_streets import RAIL, rail_quads
    q = rail_quads([{"cover": "tunnel", "pts": [[0.0, 0.0], [100.0, 0.0]]}], lambda x, y: np.ones(len(x), bool))
    assert not q["ballast"] and not q["steel"] and not q["tie"]
    on, off = RAIL["tunnelDash"]
    assert sum(s[3][0] - s[0][0] for s in q["tunnel"]) == pytest.approx(100 * on / (on + off), abs=on)
    cut = rail_quads([{"cover": "open", "pts": [[0.0, 0.0], [30.0, 0.0]]}], lambda x, y: x < 15)
    assert cut["tie"] and all(s[:, 0].max() < 15 for k in ("ballast", "steel", "tie") for s in cut[k])


def test_track_on_a_bridge_sits_on_its_deck_and_the_rest_on_the_ground():
    from lay_the_streets import RAIL, rail_height
    deck = {"kind": "rail-bridge", "ring": [[10, -5], [40, -5], [40, 5], [10, 5]], "z": [8.0, 9.0, 9.0, 8.0], "thicknessM": 2.5}
    road = {"kind": "bridge", "ring": [[-40, -5], [-10, -5], [-10, 5], [-40, 5]], "z": [20.0] * 4, "thicknessM": 1.5}
    rails = [{"cover": "bridge", "pts": [[10.0, 0.0], [40.0, 0.0]]}, {"cover": "open", "pts": [[-40.0, 0.0], [10.0, 0.0]]}]
    z = rail_height(rails, [deck, road], lambda x, y: np.full(len(x), 1.0))
    got = z(np.array([25.0, 12.0, 38.0, -25.0, 0.0]), np.array([0.0, 0.0, 0.0, 0.0, 0.0]))
    assert got[0] == pytest.approx(8.5, abs=0.05) and got[1] < got[2]        # on the rail deck, rising with it
    assert got[3] == pytest.approx(1.0) and got[4] == pytest.approx(1.0)      # under a road bridge, and off any deck: the ground


def test_ballast_wider_than_its_deck_ring_stays_on_the_deck():
    # the planimetric deck can be narrower than the 4 m bed: the bed's edge 2 m off the line is outside the ring
    from lay_the_streets import rail_height
    deck = {"kind": "rail-bridge", "ring": [[10, -1], [40, -1], [40, 1], [10, 1]], "z": [8.0, 9.0, 9.0, 8.0], "thicknessM": 2.5}
    rails = [{"cover": "bridge", "pts": [[10.0, 0.0], [40.0, 0.0]]}]
    z = rail_height(rails, [deck], lambda x, y: np.full(len(x), 1.0))
    got = z(np.array([25.0, 25.0, 25.0]), np.array([2.0, -2.0, 0.0]))
    assert got == pytest.approx([got[2]] * 3, abs=0.01) and got[2] == pytest.approx(8.5, abs=0.05)


def test_the_railways_stand_over_every_ground_surface_they_cross():
    from lay_the_streets import LIFT, RAIL_LIFT_M
    assert RAIL_LIFT_M > max(LIFT.values())
