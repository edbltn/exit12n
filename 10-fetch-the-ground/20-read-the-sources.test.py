import numpy as np
from read_the_sources import ortho_tiles


def test_ortho_tiles_cover_the_image_within_the_wms_limit():
    tiles = ortho_tiles(9000, 5000, 4096)
    assert all(x1 - x0 <= 4096 and y1 - y0 <= 4096 for x0, y0, x1, y1 in tiles)
    covered = np.zeros((5000, 9000), dtype=np.int8)
    for x0, y0, x1, y1 in tiles:
        covered[y0:y1, x0:x1] += 1
    assert (covered == 1).all()
    assert ortho_tiles(1750, 1700, 4096) == [(0, 0, 1750, 1700)]


def test_rail_ways_come_out_as_local_metre_polylines_with_their_cover(tmp_path):
    import json
    from read_the_sources import rails_from_osm
    from write_the_ground import SiteFile
    origin = (40.81765, -73.961037)
    geom = lambda *pts: [{"lat": origin[0] + dy / 111_320, "lon": origin[1]} for dy in pts]
    tags = {"railway": "rail", "name": "Hudson Line", "operator": "Amtrak"}
    osm = {"elements": [
        {"type": "way", "id": 1, "tags": {**tags, "tunnel": "yes", "layer": "-1"}, "geometry": geom(-200, -100)},
        {"type": "way", "id": 2, "tags": {**tags, "cutting": "yes"}, "geometry": geom(-100, 0)},
        {"type": "way", "id": 3, "tags": {**tags, "bridge": "viaduct", "layer": "1"}, "geometry": geom(0, 100)},
        {"type": "way", "id": 4, "tags": dict(tags), "geometry": geom(100, 150, 200)},
        {"type": "way", "id": 5, "tags": {"railway": "subway", "tunnel": "yes"}, "geometry": geom(0, 50)},   # not a railway
        {"type": "way", "id": 6, "tags": {"highway": "footway"}, "geometry": geom(0, 50)},
        {"type": "node", "id": 7, "lat": origin[0], "lon": origin[1], "tags": {"natural": "tree"}},
    ]}
    rails = rails_from_osm(osm, origin)
    assert [r["id"] for r in rails] == [1, 2, 3, 4]
    assert [r["cover"] for r in rails] == ["tunnel", "open", "bridge", "open"]
    assert rails[1]["cutting"] == "yes" and rails[2]["bridge"] == "viaduct" and rails[0]["tunnel"] == "yes"
    assert rails[3]["tunnel"] is None and rails[3]["name"] == "Hudson Line" and rails[3]["operator"] == "Amtrak"
    assert rails[3]["pts"] == [[0.0, 100.0], [0.0, 150.0], [0.0, 200.0]]          # local metres, x east, y north
    # site.json's model takes them (and an older site.json without rails still reads)
    site = {"origin": {"lat": origin[0], "lon": origin[1]}, "easementBufferM": 3, "ramp": [], "rampSource": "test",
            "trees": [], "buildings": [], "bridges": [], "features": [], "sources": {}}
    assert SiteFile.model_validate(site).rails == []
    back = SiteFile.model_validate_json(json.dumps({**site, "rails": rails}))
    assert [r.cover for r in back.rails] == ["tunnel", "open", "bridge", "open"]
