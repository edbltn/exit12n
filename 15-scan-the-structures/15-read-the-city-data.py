"""Read the city's data the scan joins to the LiDAR: NYC Open Data through Socrata (footprints, the Parks
tree inventory, the planimetrics' bridges, stations, elevation points and hydrography, the Digital City
Map's pierhead and bulkhead lines, the parks properties), paged and limited to the scan box.
"""
from __future__ import annotations

import httpx

SOCRATA = "https://data.cityofnewyork.us/resource/{}.{}"
DATASETS = {
    "footprints": "5zhs-2jue", "trees": "hn5i-inap", "transport": "r9cu-9r7b", "railroad": "dwer-xbgx",
    "elevation": "9uxf-ng6q", "hydro": "6hbv-tek4", "dcm": "usmc-hn5p", "parks": "enfh-gkve",
}


def box_wkt(box: dict) -> str:
    w, s, e, n = box["west"], box["south"], box["east"], box["north"]
    return f"POLYGON(({w} {s},{e} {s},{e} {n},{w} {n},{w} {s}))"


def socrata(client: httpx.Client, dataset: str, where: str, fmt: str = "geojson", page: int = 50000) -> list[dict]:
    out, offset = [], 0
    while True:
        r = client.get(SOCRATA.format(dataset, fmt), params={"$where": where, "$limit": page, "$offset": offset,
                                                           "$order": ":id"})
        r.raise_for_status()
        rows = r.json()["features"] if fmt == "geojson" else r.json()
        out += rows
        if len(rows) < page:
            return out
        offset += page

