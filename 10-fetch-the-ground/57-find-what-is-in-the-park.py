"""Find what is already in the park: its sports facilities (courts, fields, tracks, the skate park) and its buildings, as
things the viewer can name and select. The facilities are read from three sources and cross-checked: OpenStreetMap
(leisure=pitch, track, sports_centre and the like with their sport), NYC Parks' athletic facilities (Socrata qnem-b8re:
surveyed polygons, sport, size, surface) and the planimetrics' open space (y6ja-fw4f: courts, fields, tracks by feature
code); the same facility seen by two or three sources is one, its outline the best one there is (Parks, then the
planimetrics, then OSM), its sources all listed, and a report says what each source found and what only one showed.
The buildings are the city's footprints whose middle lies in the park between the cuts (comfort stations, Parks buildings
and the like; the Drive's apartment houses are outside it), their name and use from OpenStreetMap where it has the same
building. Written as in-the-park.json in the area's step-10 data folder, in local metres."""
from __future__ import annotations

import hashlib
import json
import math
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

import httpx

import read_the_local_osm as local_osm
from measure_in_local_metres import Box, local_xy, point_in_polygons

FEET = 0.3048
PARKS_ATHLETICS = "https://data.cityofnewyork.us/resource/qnem-b8re.json"
PLANIMETRIC_OPEN_SPACE = "https://data.cityofnewyork.us/resource/y6ja-fw4f.json"
#: planimetric open-space feature codes that are facilities (4980 is the park boundary and 4985 greenstreets: not)
PLANIMETRIC_FACILITY_CODES = ("4900", "4910", "4920", "4930", "4950", "4960", "4970")
SOURCES = ("parks", "planimetrics", "osm")
#: the outline to prefer when several sources saw one facility
OUTLINE_ORDER = ("parks", "planimetrics", "osm")
GENERIC = {"pitch", "court"}
#: what the park query asks of OSM: sports ways and relations (with their geometry) and every building (for their names)
SPORTS = ("pitch", "track", "sports_centre", "ice_rink", "swimming_pool", "stadium")
PARK_CLAUSES = [local_osm.way({"leisure": SPORTS}), local_osm.relation({"leisure": SPORTS}), local_osm.way({"building": True}),
                local_osm.way({"historic": True, "building": True})]

LABELS = {
    "tennis": "Tennis court", "basketball": "Basketball court", "handball": "Handball court", "volleyball": "Volleyball court",
    "softball": "Softball field", "baseball": "Baseball field", "soccer": "Soccer field", "football": "Football field", "track": "Running track",
    "skate": "Skate park", "hockey": "Hockey court", "pickleball": "Pickleball court", "court": "Multi-purpose court", "pool": "Pool",
    "rink": "Skating rink", "pingpong": "Ping-pong tables", "rings": "Swing-a-rings", "pitch": "Sports pitch",
}

_OSM_SPORTS = {"tennis": "tennis", "basketball": "basketball", "handball": "handball", "volleyball": "volleyball", "beachvolleyball": "volleyball",
               "softball": "softball", "baseball": "baseball", "soccer": "soccer", "football": "football", "american_football": "football",
               "skateboard": "skate", "running": "track", "athletics": "track", "hockey": "hockey", "pickleball": "pickleball", "multi": "court",
               "swimming": "pool", "ice_skating": "rink", "ice_hockey": "rink", "table_tennis": "pingpong", "gymnastics": "rings", "traveling_rings": "rings"}
_PARKS_SPORTS = {"TNS": "tennis", "BKB": "basketball", "HDB": "handball", "VLB": "volleyball", "SFB": "softball", "BSB": "baseball", "SCR": "soccer",
                 "FTB": "football", "MPPA": "court", "TRK": "track", "PKL": "pickleball", "HKY": "hockey"}
_PLAN_4910 = {"491010": "basketball", "491030": "handball", "491040": "hockey", "491050": "court", "491060": "tennis", "491070": "volleyball"}


def sport_of_osm(tags: dict) -> str | None:
    leisure = tags.get("leisure")
    if leisure == "track":
        return "track"
    if leisure == "ice_rink":
        return "rink"
    if leisure == "swimming_pool":
        return "pool"
    if leisure not in ("pitch", "sports_centre", "stadium") and not tags.get("sport"):
        return None
    if tags.get("building") and not leisure:
        return None   # a gym or a field house tagged with a sport is a building, not a pitch
    for s in (tags.get("sport") or "").split(";"):
        if s.strip() in _OSM_SPORTS:
            return _OSM_SPORTS[s.strip()]
    return "pitch"


def sport_of_parks(row: dict) -> str:
    return _PARKS_SPORTS.get(row.get("primary_sport") or "", "pitch")


def sport_of_planimetrics(feat_code: str, sub_code: str) -> str | None:
    if feat_code == "4900":
        return "softball"
    if feat_code == "4910":
        return _PLAN_4910.get(sub_code, "court")
    return {"4920": "football", "4930": "soccer", "4950": "pool", "4960": "track", "4970": "rink"}.get(feat_code)


@dataclass
class Candidate:
    """One source's sighting of a facility: its sport, outline (local metres) and what it says about it."""
    source: str
    ref: str
    sport: str
    ring: list
    extra: dict = field(default_factory=dict)


def centroid(ring) -> tuple[float, float]:
    a2 = cx = cy = 0.0
    for (x0, y0), (x1, y1) in zip(ring, list(ring[1:]) + [ring[0]]):
        c = x0 * y1 - x1 * y0
        a2 += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c
    if abs(a2) < 1e-9:
        return sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)
    return cx / (3 * a2), cy / (3 * a2)


def radius_of(ring) -> float:
    a = abs(sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(ring, list(ring[1:]) + [ring[0]]))) / 2
    return math.sqrt(a / math.pi)


def _covers(a: Candidate, b: Candidate) -> bool:
    """Whether sighting `a` is of the facility `b` stands for: compatible sports (a generic pitch or court fits any), and
    the middle of one inside the outline of the other, the outline not more than four times the other's radius (a field
    drawn round a whole playground does not take in the courts in it)."""
    if a.sport != b.sport and not (a.sport in GENERIC or b.sport in GENERIC):
        return False
    ra, rb = radius_of(a.ring), radius_of(b.ring)
    if max(ra, rb) > 4 * max(1e-9, min(ra, rb)):
        return False
    return point_in_polygons(centroid(b.ring), [a.ring]) or point_in_polygons(centroid(a.ring), [b.ring])


def merge_facilities(cands: list[Candidate]) -> list[dict]:
    """The sightings merged into facilities. The best source's sightings (Parks' surveyed polygons, then the planimetrics,
    then OSM) each make a facility, an outline from a lower source that covers one or several of them is a sighting of each
    (the planimetrics draw a wall of handball courts as one slab), and one that covers none is a facility of its own. A
    facility's outline is the best source's, its name the first any has, its sport the first specific one."""
    groups: list[list[Candidate]] = []
    for c in sorted(cands, key=lambda c: (OUTLINE_ORDER.index(c.source), c.ref)):
        hit = [g for g in groups if any(m.source != c.source and _covers(c, m) for m in g) and not any(m.source == c.source for m in g)]
        if hit:
            for g in hit:
                g.append(c)
        else:
            groups.append([c])
    out = []
    for g in groups:
        best = g[0]
        sport = next((m.sport for m in g if m.sport not in GENERIC), g[0].sport)
        ring = [[round(x, 2), round(y, 2)] for x, y in best.ring]
        cx, cy = centroid(best.ring)
        name = next((m.extra["name"] for m in sorted(g, key=lambda m: m.source != "osm") if m.extra.get("name")), None)
        place = next((m.extra["place"] for m in g if m.extra.get("place")), None)
        surface = next((m.extra["surface"] for m in g if m.extra.get("surface")), None)
        fid = "fac:" + hashlib.sha1(f"{sport}:{round(cx, 1)}:{round(cy, 1)}".encode()).hexdigest()[:8]
        out.append({"id": fid, "sport": sport, "label": LABELS.get(sport, "Sports pitch"), "name": name, "place": place, "surface": surface, "ring": ring,
                    "sources": [{"source": m.source, "ref": m.ref, "detail": m.extra.get("detail"), "sport": m.sport} for m in g]})
    return out


def report_of(facilities: list[dict], cands: list[Candidate]) -> dict:
    """What each source found per sport, how many facilities that makes together, and the sports only one source shows."""
    by: dict[str, dict] = {}
    for f in facilities:
        row = by.setdefault(f["sport"], {s: 0 for s in SOURCES} | {"merged": 0})
        row["merged"] += 1
        for s in {m["source"] for m in f["sources"]}:
            row[s] += 1
    only: dict[str, list[str]] = {s: [] for s in SOURCES}
    for f in facilities:
        seen = {m["source"] for m in f["sources"]}
        if len(seen) == 1:
            only[next(iter(seen))].append(f["sport"])
    return {"bySport": by, "onlyIn": {s: sorted(v) for s, v in only.items()}, "sightings": {s: sum(c.source == s for c in cands) for s in SOURCES}}


def building_use(tags: dict) -> str:
    if tags.get("amenity") == "toilets" or tags.get("building") == "toilets":
        return "Comfort station"
    if tags.get("historic") in ("monument", "memorial"):
        return "Monument"
    b = tags.get("building")
    if b in ("kiosk", "pavilion", "shed", "service", "greenhouse", "garage", "roof"):
        return {"kiosk": "Kiosk", "pavilion": "Pavilion", "shed": "Shed", "service": "Service building", "greenhouse": "Greenhouse", "garage": "Garage", "roof": "Shelter"}[b]
    if tags.get("leisure") in ("sports_centre", "sports_hall") or tags.get("amenity") in ("community_centre",):
        return "Recreation building"
    if tags.get("amenity") in ("cafe", "restaurant"):
        return "Cafe or restaurant"
    return "Building"


def park_buildings(footprints: list[dict], osm: list[dict], park_rings: list, in_band: Callable[[float, float], bool]) -> list[dict]:
    """The footprints whose middle is in the park (the Parks property's rings) and between the cuts: each with its height in
    metres (the city gives feet), its year, and the name and use of the OpenStreetMap building on it when there is one."""
    out = []
    for f in footprints:
        cx, cy = centroid(f["ring"])
        if not in_band(cx, cy) or not point_in_polygons((cx, cy), park_rings):
            continue
        tags, osm_id = {}, None
        for o in osm:
            ox, oy = centroid(o["ring"])
            if (point_in_polygons((cx, cy), [o["ring"]]) or point_in_polygons((ox, oy), [f["ring"]])) or math.hypot(ox - cx, oy - cy) < 4:
                tags, osm_id = o["tags"], o["id"]
                break
        roof = float(f["height_roof"]) * FEET if f.get("height_roof") not in (None, "") else None
        year = int(f["construction_year"]) if f.get("construction_year") not in (None, "") else None
        sources = [{"source": "footprints", "ref": f"BIN {f['bin']}", "detail": f"NYC building footprints, feature code {f.get('feature_code')}, base BBL {f.get('base_bbl')}"}]
        if osm_id is not None:
            sources.append({"source": "osm", "ref": str(osm_id), "detail": "name and use from OpenStreetMap"})
        out.append({"id": f"bin:{f['bin']}" + (f"-{f['ring_index']}" if f.get("ring_index") else ""), "name": tags.get("name"), "use": building_use(tags), "heightM": round(roof, 1) if roof else None, "builtYear": year,
                    "ring": [[round(x, 2), round(y, 2)] for x, y in f["ring"]], "sources": sources})
    return sorted(out, key=lambda b: b["id"])


# ── the fetching: each source over the board's box, each allowed to fail (said aloud) ──

def _ring_of_geojson(geom: dict, origin) -> list[list[tuple[float, float]]]:
    """Every polygon's outer ring in local metres (a MultiPolygon gives several)."""
    polys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
    return [[local_xy(lat, lon, origin) for lon, lat, *_ in p[0][:-1]] for p in polys]


def parks_candidates(rows: list[dict], origin) -> list[Candidate]:
    out = []
    for r in rows:
        if r.get("featurestatus") not in ("Active", None) or not r.get("multipolygon"):
            continue
        for i, ring in enumerate(_ring_of_geojson(r["multipolygon"], origin)):
            detail = ", ".join(x for x in (r.get("dimensions"), r.get("surface_type")) if x)
            out.append(Candidate("parks", f"{r.get('system') or r.get('gispropnum')}#{i}", sport_of_parks(r), ring,
                                 {"detail": detail or None, "surface": r.get("surface_type"), "name": None, "place": None,
                                  "park": r.get("gispropnum"), "field": r.get("field_number")}))
    return out


def planimetric_candidates(rows: list[dict], origin) -> list[Candidate]:
    out = []
    for r in rows:
        sport = sport_of_planimetrics(str(r.get("feat_code")), str(r.get("sub_code")))
        if sport is None or not r.get("the_geom"):
            continue
        for i, ring in enumerate(_ring_of_geojson(r["the_geom"], origin)):
            out.append(Candidate("planimetrics", f"{r.get('source_id') or r.get('system')}#{i}", sport, ring,
                                 {"detail": f"feature {r.get('feat_code')}/{r.get('sub_code')}", "place": r.get("park_name"), "name": None}))
    return out


def osm_candidates(elements: list[dict], origin) -> tuple[list[Candidate], list[dict]]:
    """The OpenStreetMap pitches and tracks as sightings, and its buildings (with tags) for the buildings' names."""
    cands, buildings = [], []
    for e in elements:
        geom = e.get("geometry")
        tags = e.get("tags", {})
        if e["type"] == "way" and geom and len(geom) >= 3:
            ring = [local_xy(p["lat"], p["lon"], origin) for p in geom]
        elif e["type"] == "relation":
            outer = next((m for m in e.get("members", []) if m.get("role") == "outer" and m.get("geometry")), None)
            if not outer or len(outer["geometry"]) < 3:
                continue
            ring = [local_xy(p["lat"], p["lon"], origin) for p in outer["geometry"]]
        else:
            continue
        if ring[0] == ring[-1]:
            ring = ring[:-1]
        sport = sport_of_osm(tags)
        if sport:
            cands.append(Candidate("osm", f"{e['type']}/{e['id']}", sport, ring,
                                   {"detail": ", ".join(f"{k}={tags[k]}" for k in ("leisure", "sport", "surface") if tags.get(k)), "name": tags.get("name"), "surface": tags.get("surface"), "place": None}))
        if tags.get("building") or tags.get("historic"):
            buildings.append({"id": f"{e['type']}/{e['id']}", "ring": ring, "tags": tags})
    return cands, buildings


def _get_json(client: httpx.Client, url: str, params: dict, tries: int = 5, wait_s: float = 8.0) -> list[dict]:
    """A Socrata page, tried again (with a growing wait) while the service answers 429 or 5xx: it is often busy."""
    for attempt in range(tries):
        r = client.get(url, params=params, timeout=180)
        if r.status_code in (429, 500, 502, 503, 504) and attempt + 1 < tries:
            time.sleep(wait_s * (attempt + 1))
            continue
        r.raise_for_status()
        return r.json()
    raise RuntimeError("unreachable")


def find_what_is_in_the_park(box: Box, origin, park_rings: list, in_band: Callable[[float, float], bool], inside_board: Callable[[float, float], bool],
                             client: httpx.Client, footprints: list[dict], osm_fn: Callable[[Box, list], dict], cache: Path | None = None) -> dict:
    """in-the-park.json's content. Each source may fail (said, and the others carry on); the report says which answered."""
    wkt = f"POLYGON(({box.west} {box.south},{box.east} {box.south},{box.east} {box.north},{box.west} {box.north},{box.west} {box.south}))"
    answered: dict[str, str] = {}
    cands: list[Candidate] = []
    try:
        cands += parks_candidates(_get_json(client, PARKS_ATHLETICS, {"$where": f"intersects(multipolygon,'{wkt}')", "$limit": 5000}), origin)
        answered["parks"] = "live"
    except Exception as e:  # noqa: BLE001 - a public endpoint may be down; the other sources still give the facilities
        print(f"in the park: NYC Parks athletic facilities unavailable ({e})", flush=True)
        answered["parks"] = f"unavailable: {e}"
    try:
        codes = ",".join(f"'{c}'" for c in PLANIMETRIC_FACILITY_CODES)
        cands += planimetric_candidates(_get_json(client, PLANIMETRIC_OPEN_SPACE, {"$where": f"intersects(the_geom,'{wkt}') AND feat_code in({codes})", "$limit": 5000}), origin)
        answered["planimetrics"] = "live"
    except Exception as e:  # noqa: BLE001
        print(f"in the park: planimetric open space unavailable ({e})", flush=True)
        answered["planimetrics"] = f"unavailable: {e}"
    osm_buildings: list[dict] = []
    try:
        if cache and cache.exists():
            data = json.loads(cache.read_text())
            answered["osm"] = "cached"
        else:
            data = osm_fn(box, PARK_CLAUSES)
            if cache:
                cache.write_text(json.dumps(data))
            answered["osm"] = "local extract"
        osm_c, osm_buildings = osm_candidates(data["elements"], origin)
        cands += osm_c
    except Exception as e:  # noqa: BLE001
        print(f"in the park: OpenStreetMap unavailable ({e})", flush=True)
        answered["osm"] = f"unavailable: {e}"
    on_board = [c for c in cands if inside_board(*centroid(c.ring))]
    facilities = merge_facilities(on_board)
    fps = []
    for f in footprints:
        g = f.get("geometry")
        if not g or g.get("type") not in ("Polygon", "MultiPolygon"):
            continue
        for k, ring in enumerate(_ring_of_geojson(g, origin)):
            fps.append({**f.get("properties", {}), "ring": ring, "ring_index": k})   # a MultiPolygon's later rings get their own id
    buildings = park_buildings(fps, osm_buildings, park_rings, in_band)
    return {"origin": {"lat": origin[0], "lon": origin[1]}, "answered": answered, "facilities": facilities, "buildings": buildings, "report": report_of(facilities, on_board)}
