"""Read the sources the ground is built from, all free and keyless: the USGS 3DEP DEM
(ImageServer exportImage), the NYS leaf-off orthoimagery (WMS, in tiles under its 4,096-pixel
limit), NYC Open Data (building footprints, Parks tree points, NTAs, parks properties; Socrata,
paged through $limit), and OpenStreetMap through the Overpass mirrors (tried in turn). The
study-area pieces and the Exit 12N ramps fall back to the copies kept here when a source is down.
"""
from __future__ import annotations

import io
import json
import math
import time
from pathlib import Path

import httpx
import numpy as np

from measure_in_local_metres import M_PER_DEG_LAT, Box, grid_size_for, local_xy

HERE = Path(__file__).resolve().parent
USER_AGENT = "exit12n/0.1 (local dev)"

DEM_SERVICE = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage"
FOOTPRINTS = "https://data.cityofnewyork.us/resource/5zhs-2jue.geojson"
TREES = "https://data.cityofnewyork.us/resource/hn5i-inap.json"
NTAS = "https://data.cityofnewyork.us/resource/9nt8-h7nd.geojson"
PARKS = "https://data.cityofnewyork.us/resource/enfh-gkve.geojson"
SOCRATA_PAGE = 20000
ORTHO_WMS = "https://orthos.its.ny.gov/arcgis/services/wms/Latest/MapServer/WMSServer"
ORTHO_MAX_PX = 4096
OVERPASS_MIRRORS = [
    "https://lz4.overpass-api.de/api/interpreter",
    "https://z.overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://overpass-api.de/api/interpreter",
]

# The Exit 12N easement: OSM way ids and their geometry as read on 2026-10-19, so the
# region is the same with or without Overpass. Lat/lon, south to north along each ramp.
RAMP_WAYS: dict[int, list[list[float]]] = {
    5669370: [  # off-ramp, Henry Hudson Pkwy northbound -> W 125th St
        [40.810562, -73.967223], [40.810996, -73.966857], [40.811433, -73.966476], [40.812613, -73.965475],
        [40.813319, -73.964863], [40.813904, -73.964394], [40.814594, -73.963887], [40.815432, -73.963329],
        [40.815635, -73.963185], [40.815832, -73.963042], [40.816, -73.962915], [40.816148, -73.962796],
        [40.8163, -73.962665], [40.816437, -73.962535], [40.816924, -73.962031], [40.817217, -73.961707],
        [40.817283, -73.961629], [40.81735, -73.961546], [40.817415, -73.961463], [40.817462, -73.961396],
        [40.817508, -73.961324], [40.817559, -73.961231], [40.817622, -73.961095], [40.817659, -73.961018],
    ],
    5669328: [  # on-ramp, W 125th St -> Henry Hudson Pkwy southbound
        [40.818001, -73.96181], [40.81796, -73.961905], [40.81734, -73.96254], [40.817104, -73.962773],
        [40.816878, -73.962993], [40.816685, -73.963175], [40.816512, -73.96333], [40.816394, -73.963435],
        [40.816195, -73.963598], [40.816, -73.96376], [40.815882, -73.96385], [40.815765, -73.963928],
        [40.815642, -73.964002], [40.81538, -73.964155],
    ],
}


PIECES_COPY = HERE / "study-area-pieces.json"
NEIGHBOURHOOD_NTAS = {"MN0901": "Morningside Heights", "MN0902": "Manhattanville-West Harlem"}
# Every NTA on the west side between W 96th St and W 135th St: the river strip stops at the first of them.
FENCE_NTAS = ("MN0702", "MN0703", "MN0901", "MN0902", "MN0903", "MN1001")
PARK_IDS = {"M071": "Riverside Park", "M376": "West Harlem Piers", "M087": "Sakura Park"}
STATE_LINE_RELATION = 61320  # New York - New Jersey, through the Hudson
LANDMARK_WAYS = {
    118528235: "West Harlem Piers Park", 118528233: "Sakura Park", 271922197: "General Grant National Memorial",
    732228095: "Columbia University, Morningside campus", 137318990: "Columbia University, Manhattanville campus",
}
# W 96th St from Riverside Dr to Central Park West (OSM ways 195743218 ... 5672068, read 2026-10-23), [lat, lon]:
# its straight line, extended to the river, is the south edge of everything.
W96_WEST, W96_EAST = (40.7961053, -73.9752362), (40.7916758, -73.964694)


def fetch_footprints(box: Box, client: httpx.Client) -> list[dict]:
    """NYC building footprints intersecting the box (GeoJSON features with height_roof in feet), paged."""
    where = f"within_box(the_geom,{box.north},{box.west},{box.south},{box.east})"
    out: list[dict] = []
    while True:
        r = client.get(FOOTPRINTS, params={"$where": where, "$order": ":id", "$limit": SOCRATA_PAGE, "$offset": len(out)}, timeout=180)
        r.raise_for_status()
        page = r.json().get("features", [])
        out.extend(page)
        if len(page) < SOCRATA_PAGE:
            return out



def read_dem(box: Box, cell_m: float, client: httpx.Client) -> tuple[np.ndarray, Box]:
    """The raw 3DEP grid over the box (NaN where the service has NoData) and the box it really covers."""
    import tifffile

    width, height = grid_size_for(box, cell_m)
    params = {
        "bbox": f"{box.west},{box.south},{box.east},{box.north}",
        "bboxSR": 4326, "imageSR": 4326,
        "size": f"{width},{height}",
        "format": "tiff", "pixelType": "F32",
        "interpolation": "RS_BilinearInterpolation",
        "f": "json",
    }
    info = client.get(DEM_SERVICE, params=params, timeout=120).json()
    if "href" not in info:
        raise RuntimeError(f"3DEP exportImage failed: {info}")
    ext = info["extent"]
    actual = Box(ext["xmin"], ext["ymin"], ext["xmax"], ext["ymax"])
    tif = client.get(info["href"], timeout=300).content
    arr = tifffile.imread(io.BytesIO(tif)).astype(np.float32)
    if arr.shape != (info["height"], info["width"]):
        raise RuntimeError(f"unexpected DEM shape {arr.shape} vs {info}")
    arr[arr < -1000] = np.nan  # 3DEP NoData is a large negative sentinel
    return arr, actual


def ortho_px_for(box: Box, metres_per_px: float, max_px: int | None = None) -> tuple[int, int]:
    """Image size for the box at metres_per_px (east-west metres at the box's mid-latitude), optionally capped."""
    lat_mid = (box.north + box.south) / 2
    w = box.lon_range * M_PER_DEG_LAT * math.cos(math.radians(lat_mid)) / metres_per_px
    h = box.lat_range * M_PER_DEG_LAT / metres_per_px
    s = min(1.0, max_px / max(w, h)) if max_px else 1.0
    return max(1, round(w * s)), max(1, round(h * s))


def ortho_tiles(width: int, height: int, max_px: int = ORTHO_MAX_PX) -> list[tuple[int, int, int, int]]:
    """Split a width×height image into near-equal tiles no side longer than max_px: (x0, y0, x1, y1), y down."""
    nx, ny = math.ceil(width / max_px), math.ceil(height / max_px)
    xs = [round(i * width / nx) for i in range(nx + 1)]
    ys = [round(j * height / ny) for j in range(ny + 1)]
    return [(xs[i], ys[j], xs[i + 1], ys[j + 1]) for j in range(ny) for i in range(nx)]


def fetch_ortho(box: Box, width: int, height: int, client: httpx.Client) -> bytes:
    """The leaf-off ortho over exactly the box at width×height px, fetched in tiles under the WMS limit."""
    from PIL import Image

    def get(b: Box, w: int, h: int) -> bytes:
        params = {
            "SERVICE": "WMS", "REQUEST": "GetMap", "VERSION": "1.3.0",
            "LAYERS": "0", "STYLES": "", "CRS": "EPSG:4326",
            "BBOX": f"{b.south},{b.west},{b.north},{b.east}",  # WMS 1.3.0 + EPSG:4326 = lat/lon axis order
            "WIDTH": w, "HEIGHT": h, "FORMAT": "image/jpeg",
        }
        r = client.get(ORTHO_WMS, params=params, timeout=300)
        r.raise_for_status()
        if not r.headers.get("content-type", "").startswith("image/"):
            raise RuntimeError(f"WMS returned {r.headers.get('content-type')}: {r.text[:300]}")
        return r.content

    tiles = ortho_tiles(width, height)
    if len(tiles) == 1:
        return get(box, width, height)
    mosaic = Image.new("RGB", (width, height))
    for x0, y0, x1, y1 in tiles:
        b = Box(box.west + box.lon_range * x0 / width, box.north - box.lat_range * y1 / height,
                box.west + box.lon_range * x1 / width, box.north - box.lat_range * y0 / height)
        mosaic.paste(Image.open(io.BytesIO(get(b, x1 - x0, y1 - y0))).convert("RGB"), (x0, y0))
    buf = io.BytesIO()
    mosaic.save(buf, "JPEG", quality=88)
    return buf.getvalue()


def overpass(query: str, client: httpx.Client, attempts: int = 3) -> dict:
    """Run an Overpass query, trying each public mirror a few times (they are often at capacity)."""
    last = "no mirror answered"
    for attempt in range(attempts):
        for url in OVERPASS_MIRRORS:
            try:
                r = client.post(url, data={"data": query}, timeout=120)
                if r.status_code == 200 and r.text.lstrip().startswith("{"):
                    return r.json()
                last = f"{url}: HTTP {r.status_code}"
            except httpx.HTTPError as e:
                last = f"{url}: {e}"
        time.sleep(3 * (attempt + 1))
    raise RuntimeError(f"Overpass unavailable ({last})")


def fetch_ramp(client: httpx.Client) -> tuple[dict[int, list[list[float]]], str]:
    """The two easement ways from OSM, or the copy above if Overpass is down."""
    ids = ",".join(str(i) for i in RAMP_WAYS)
    try:
        d = overpass(f"[out:json][timeout:60];way(id:{ids});out geom;", client)
        ways = {e["id"]: [[p["lat"], p["lon"]] for p in e["geometry"]] for e in d["elements"] if e["type"] == "way"}
        if set(ways) == set(RAMP_WAYS):
            return ways, "OpenStreetMap (Overpass, live)"
    except Exception as e:  # the region must not depend on a public mirror being up
        print(f"site ramp from OSM unavailable ({e}); using the built-in copy", flush=True)
    return RAMP_WAYS, "OpenStreetMap (copied 2026-10-19)"


def fetch_osm_site(box: Box, client: httpx.Client) -> dict:
    """Bridges, rail, parks, woods, water and mapped trees in the box, as raw Overpass elements."""
    b = f"({box.south},{box.west},{box.north},{box.east})"
    q = f"""[out:json][timeout:120];
(
  way["bridge"]{b};
  way["man_made"="bridge"]{b};
  way["railway"~"^(rail|subway|light_rail)$"]{b};
  way["natural"~"^(wood|scrub|grassland|water|coastline)$"]{b};
  way["landuse"~"^(grass|meadow|forest|recreation_ground)$"]{b};
  way["leisure"~"^(park|garden|pitch|playground|dog_park|nature_reserve)$"]{b};
  node["natural"="tree"]{b};
);
out geom;"""
    return overpass(q, client)


def rails_from_osm(osm: dict | None, origin: tuple[float, float]) -> list[dict]:
    """The railway=rail ways of an Overpass answer (the site query's rail clause: Amtrak's West Side Line, Metro-North's
    Park Avenue viaduct; the subway stays in site.json's features) as local-metre polylines with their tags and a
    `cover`: "tunnel" (tunnel=*), "bridge" (bridge=*), else "open" (in a cutting or at grade)."""
    rails = []
    for e in (osm or {}).get("elements", []):
        t = e.get("tags", {})
        if e.get("type") != "way" or t.get("railway") != "rail" or len(e.get("geometry") or []) < 2:
            continue
        tunnel, bridge = t.get("tunnel"), t.get("bridge")
        cover = "tunnel" if tunnel and tunnel != "no" else "bridge" if bridge and bridge != "no" else "open"
        rails.append({"id": e["id"], "name": t.get("name"), "operator": t.get("operator"), "cover": cover,
                      "tunnel": tunnel, "bridge": bridge, "cutting": t.get("cutting"),
                      "pts": [[round(v, 1) for v in local_xy(p["lat"], p["lon"], origin)] for p in e["geometry"]]})
    return rails


def fetch_trees(box: Box, client: httpx.Client) -> list[dict]:
    """NYC Parks tree points in the box (paginated)."""
    out: list[dict] = []
    where = f"within_box(location,{box.north},{box.west},{box.south},{box.east})"
    while True:
        r = client.get(TREES, params={"$where": where, "$select": "dbh,genusspecies,tpstructure,location", "$order": ":id",
                                      "$limit": SOCRATA_PAGE, "$offset": len(out)}, timeout=180)
        r.raise_for_status()
        page = r.json()
        out.extend(page)
        if len(page) < SOCRATA_PAGE:
            return out



def polygons_of(feature: dict) -> list[list[list[tuple[float, float]]]]:
    """GeoJSON (Multi)Polygon → list of polygons, each a list of rings of (lon, lat)."""
    g = feature.get("geometry") or {}
    polys = g.get("coordinates", []) if g.get("type") == "MultiPolygon" else [g.get("coordinates", [])] if g.get("type") == "Polygon" else []
    return [[[(c[0], c[1]) for c in ring] for ring in poly] for poly in polys]


def _polygons(geometry: dict) -> list[list[list[list[float]]]]:
    """GeoJSON (Multi)Polygon coordinates as a list of polygons (rings of [lon, lat])."""
    g = geometry or {}
    if g.get("type") == "Polygon":
        return [g["coordinates"]]
    return g.get("coordinates", []) if g.get("type") == "MultiPolygon" else []


def load_pieces_copy() -> dict:
    """The bundled copy of the study-area pieces (fetched 2026-10-23)."""
    return json.loads(PIECES_COPY.read_text())


def fetch_park_pieces(client: httpx.Client, park_id: str | list[str]) -> tuple[dict, dict[str, str]]:
    """The property (or the properties, for a park of several) a park area is cut from (NYC Parks Properties), live where
    Socrata answers, else the bundled copy."""
    ids = [park_id] if isinstance(park_id, str) else list(park_id)
    copy = load_pieces_copy()
    try:
        listed = ",".join(f"'{i}'" for i in ids)
        r = client.get(PARKS, params={"$where": f"gispropnum in({listed})", "$select": "gispropnum,signname,multipolygon", "$limit": 50}, timeout=180)
        r.raise_for_status()
        parks = [{"id": f["properties"]["gispropnum"], "name": f["properties"]["signname"], "polygons": _polygons(f["geometry"])} for f in r.json()["features"]]
        assert {p["id"] for p in parks} == set(ids), f"no property {sorted(set(ids) - {p['id'] for p in parks})}"
        return {"parks": parks}, {"parks": "live"}
    except Exception as e:  # the area must not depend on a public endpoint being up
        print(f"region park {ids} unavailable live ({e}); using the copy of {copy['fetched']}", flush=True)
        return {"parks": [p for p in copy["parks"] if p["id"] in ids]}, {"parks": f"copy {copy['fetched']}"}


def fetch_study_area_pieces(client: httpx.Client) -> tuple[dict, dict[str, str]]:
    """The NTAs, parks, state line and landmarks, live where the sources answer, else the bundled copy (per piece)."""
    copy = load_pieces_copy()
    pieces, used = dict(copy), {}

    def ntas() -> list[dict]:
        codes = ",".join(f"'{c}'" for c in FENCE_NTAS)
        r = client.get(NTAS, params={"$where": f"nta2020 in({codes})", "$select": "nta2020,ntaname,the_geom", "$limit": 50}, timeout=120)
        r.raise_for_status()
        out = [{"code": f["properties"]["nta2020"], "name": f["properties"]["ntaname"], "polygons": _polygons(f["geometry"])} for f in r.json()["features"]]
        assert {n["code"] for n in out} == set(FENCE_NTAS), "missing NTAs"
        return out

    def parks() -> list[dict]:
        ids = ",".join(f"'{p}'" for p in PARK_IDS)
        r = client.get(PARKS, params={"$where": f"gispropnum in({ids})", "$select": "gispropnum,signname,multipolygon", "$limit": 50}, timeout=120)
        r.raise_for_status()
        out = [{"id": f["properties"]["gispropnum"], "name": f["properties"]["signname"], "polygons": _polygons(f["geometry"])} for f in r.json()["features"]]
        assert "M071" in {p["id"] for p in out}, "Riverside Park missing"
        return out

    def state_line() -> list[dict]:
        d = overpass(f"[out:json][timeout:90];rel({STATE_LINE_RELATION});way(r)(40.77,-74.03,40.86,-73.92);out geom;", client)
        out = [{"osmWay": e["id"], "line": [[p["lon"], p["lat"]] for p in e["geometry"]]} for e in d["elements"] if e["type"] == "way"]
        assert out, "no state-line ways"
        return out

    def landmarks() -> list[dict]:
        d = overpass(f"[out:json][timeout:60];way(id:{','.join(map(str, LANDMARK_WAYS))});out geom;", client)
        out = [{"osmWay": e["id"], "name": LANDMARK_WAYS[e["id"]], "ring": [[p["lon"], p["lat"]] for p in e["geometry"]]} for e in d["elements"] if e["type"] == "way"]
        assert len(out) == len(LANDMARK_WAYS), "missing landmark ways"
        return out

    for name, fn in (("ntas", ntas), ("parks", parks), ("stateLine", state_line), ("landmarks", landmarks)):
        try:
            pieces[name] = fn()
            used[name] = "live"
        except Exception as e:  # the study area must not depend on a public endpoint being up
            print(f"region {name} unavailable live ({e}); using the copy of {copy['fetched']}", flush=True)
            used[name] = f"copy {copy['fetched']}"
    return pieces, used
