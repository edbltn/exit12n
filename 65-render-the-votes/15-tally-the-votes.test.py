import math

from tally_the_votes import footprint, group, tally


def sub(id_, type_id, coords, votes=(), kind="point", **kw):
    return dict(id=id_, typeId=type_id, kind=kind, coords=[list(c) + [0.0] for c in coords], widthM=kw.pop("widthM", 10.0),
                votes=[{"voterId": f"v{i}", "dir": d} for i, d in enumerate(votes)], createdAt=kw.pop("createdAt", 1), **kw)


def test_up_votes_put_a_proposal_in_and_down_votes_take_it_out():
    t = tally([sub("a", "basketball-court", [(0, 0)], [1]), sub("b", "lawn", [(50, 0)], [-1]), sub("c", "food-truck", [(90, 0)], [])])
    assert [i.ids for i in t.voted_in] == [["a"]]
    assert [i.ids for i in t.voted_down] == [["b"]]
    assert [i.ids for i in t.no_lead] == [["c"]]


def test_a_vote_to_remove_a_road_piece_is_a_plus_on_its_removal():
    road = lambda id_, k, votes: sub(id_, "remove-road", [(0, k * 200), (0, k * 200 + 200)], votes, kind="line",
                                      existing={"kind": "road", "id": f"way:5669370:{k}", "footprint": {}})
    t = tally([road("r1", 1, [1, 1]), road("r2", 2, [1, -1]), road("r3", 3, [-1])])
    assert t.ramp_pieces_closed(5669370) == [1]
    assert [i.ids for i in t.kept] == [["r3"]]
    assert [i.ids for i in t.no_lead] == [["r2"]]


def test_drawings_of_one_type_on_one_spot_are_one_item_and_parallel_lines_are_two():
    line = lambda id_, dx, n=40: sub(id_, "boardwalk", [(dx + 0.3 * math.sin(i), i * 2.0) for i in range(n)], [1], kind="line", widthM=3)
    items = group([sub("s1", "performance-stage", [(0, 0)], [1]), sub("s2", "performance-stage", [(0.5, -1)], [1]),
                   line("b1", 0), line("b2", 0.4, 45), line("b3", 5)])
    assert sorted(sorted(i.ids) for i in items) == [["b1", "b2"], ["b3"], ["s1", "s2"]]


def test_the_footbridge_circles_across_the_road_are_one_bridge():
    items = group([sub(f"p{i}", "add-pedestrian-bridge", [(-512 - 8 * i, -783 + 4 * i)], [1]) for i in range(4)])
    assert len(items) == 1 and len(items[0].ids) == 4


def test_a_square_footprint_turns_like_the_app():
    s = sub("q", "tennis-court", [(10, 20)], widthM=4.0, lengthM=10.0, shape="square", rotationDeg=90)
    ring = footprint(s)
    xs, ys = [p[0] for p in ring], [p[1] for p in ring]
    # width 4 across x and length 10 along y before turning; a quarter turn swaps them
    assert math.isclose(max(xs) - min(xs), 10, abs_tol=1e-9) and math.isclose(max(ys) - min(ys), 4, abs_tol=1e-9)
    assert math.isclose(sum(xs) / 4, 10) and math.isclose(sum(ys) / 4, 20)
