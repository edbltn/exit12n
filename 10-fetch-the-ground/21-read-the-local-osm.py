"""Read OpenStreetMap from a local extract instead of from an Overpass server.

The extracts are Geofabrik's New York and New Jersey state files (`ensure_extract(region.extract)` downloads one once to
~/.local/state/osm-extracts/ and records its replication date and md5 beside it). `read_osm(box, clauses)` clips each
state the box can reach (REGIONS) with osmium-tool (the clip is cached; without osmium-tool the whole file is scanned),
reads the clips with pyosmium and merges them, an element both states hold coming once. It answers the same tag
filters the Overpass queries asked, in Overpass's JSON element shape (`out geom`): nodes with lat/lon, ways with `nodes`
and `geometry`, relations with `members` that carry their ways' geometry. The callers' parsers take it unchanged.

Overpass's bbox rule is kept: a node is in if it lies in the box, a way if a node lies in it or a segment crosses it,
a relation if a member is in. Elements come sorted nodes, then ways, then relations, each by id, as `out geom` prints them.
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, NamedTuple

import httpx

import refuse_overpass
from measure_in_local_metres import Box

refuse_overpass.install()   # whoever reads OSM here is guarded against Overpass, in the pipeline as well as under pytest

EXTRACT_URL = "https://download.geofabrik.de/north-america/us/new-york-latest.osm.pbf"
EXTRACT_DIR = Path(os.environ.get("OSM_EXTRACT_DIR", "~/.local/state/osm-extracts")).expanduser()
EXTRACT = EXTRACT_DIR / "new-york-latest.osm.pbf"
NEW_JERSEY_URL = "https://download.geofabrik.de/north-america/us/new-jersey-latest.osm.pbf"
#: names no person and no project: a download client's plain name
USER_AGENT = "osm-extract-fetch/1.0"
#: the clip reaches this far (degrees, ~2 km) past the box. osmium keeps a way only if one of its nodes is in the clip, so a way
#: that crosses the box with no node within the pad is lost to the clip (the no-osmium full scan would find it): sparse long
#: segments (coastline, big water outlines) are the only ones that long; 2 km covers every street, rail and bridge here.
CLIP_PAD_DEG = 0.02


class ExtractMissing(FileNotFoundError):
    pass


class Clause(NamedTuple):
    """One Overpass statement: `way["highway"~"^(a|b)$"]["name"](bbox)` is way({"highway": ("a", "b"), "name": True}).
    A tag's value is True (the key exists), a string (equals) or a tuple of strings (is one of). `ids` picks elements by
    id with no box test (`way(id:...)`); `member_of` picks the ways of a relation (`rel(id);way(r)`)."""
    kind: str
    tags: dict
    ids: tuple[int, ...] | None = None
    member_of: int | None = None


class Region(NamedTuple):
    """One state's extract. `covers` is the state's own box: a read box outside it does not open the file (None: always
    read). The extracts' header boxes would not do, since New Jersey's takes in all of Manhattan and New York's most of
    New Jersey's north."""
    name: str
    url: str
    extract: Path
    covers: Box | None


REGIONS = (
    Region("New York", EXTRACT_URL, EXTRACT, None),
    Region("New Jersey", NEW_JERSEY_URL, EXTRACT_DIR / "new-jersey-latest.osm.pbf", Box(-75.57, 38.92, -73.89, 41.37)),
)


def _regions_for(box: Box) -> list[Region]:
    return [r for r in REGIONS if r.covers is None or (box.west <= r.covers.east and box.east >= r.covers.west
                                                       and box.south <= r.covers.north and box.north >= r.covers.south)]


def way(tags: dict | None = None, *, ids=None, member_of: int | None = None) -> Clause:
    return Clause("way", tags or {}, tuple(ids) if ids is not None else None, member_of)


def node(tags: dict | None = None) -> Clause:
    return Clause("node", tags or {})


def relation(tags: dict | None = None, *, ids=None) -> Clause:
    return Clause("relation", tags or {}, tuple(ids) if ids is not None else None)


def _tags_match(want: dict, have: dict) -> bool:
    for k, v in want.items():
        if k not in have or (v is not True and (have[k] != v if isinstance(v, str) else have[k] not in v)):
            return False
    return True


def _hits(c: Clause, kind: str, id_: int, tags: dict, in_relation: Callable[[int], bool] = lambda i: False) -> bool:
    if c.kind != kind or (c.ids is not None and id_ not in c.ids) or not _tags_match(c.tags, tags):
        return False
    return c.member_of is None or in_relation(id_)


# ---- the box rule

def _inside(box: Box, lat: float, lon: float) -> bool:
    return box.south <= lat <= box.north and box.west <= lon <= box.east


def _segment_crosses(box: Box, a: tuple[float, float], b: tuple[float, float]) -> bool:
    """Liang-Barsky: does the segment (lat, lon) -> (lat, lon) pass through the box?"""
    (la, oa), (lb, ob) = a, b
    t0, t1 = 0.0, 1.0
    for p, q in ((-(ob - oa), oa - box.west), (ob - oa, box.east - oa), (-(lb - la), la - box.south), (lb - la, box.north - la)):
        if p == 0:
            if q < 0:
                return False
            continue
        t = q / p
        if p < 0:
            t0 = max(t0, t)
        else:
            t1 = min(t1, t)
        if t0 > t1:
            return False
    return True


def _way_in_box(box: Box, pts: list[tuple[float, float]]) -> bool:
    return any(_inside(box, la, lo) for la, lo in pts) or any(_segment_crosses(box, a, b) for a, b in zip(pts, pts[1:]))


# ---- the clip

def clip_path(box: Box, extract: Path, clip_dir: Path) -> Path:
    """The extract clipped to the box (plus the pad), made once with osmium-tool and reused while the extract is unchanged."""
    w, s, e, n = box.west - CLIP_PAD_DEG, box.south - CLIP_PAD_DEG, box.east + CLIP_PAD_DEG, box.north + CLIP_PAD_DEG
    name = f"{extract.name.split('.')[0]}-{w:.5f}_{s:.5f}_{e:.5f}_{n:.5f}.osm.pbf"
    out = clip_dir / name
    if out.exists() and out.stat().st_mtime >= extract.stat().st_mtime:
        return out
    clip_dir.mkdir(parents=True, exist_ok=True)
    tmp = Path(tempfile.mkdtemp(dir=clip_dir)) / name
    try:
        subprocess.run(["osmium", "extract", "--bbox", f"{w},{s},{e},{n}", "--strategy", "smart", "--overwrite", "-o", str(tmp), str(extract)],
                       check=True, capture_output=True, text=True)
        tmp.replace(out)
    except subprocess.CalledProcessError as err:
        raise RuntimeError(f"osmium extract failed: {err.stderr.strip()}") from err
    finally:
        shutil.rmtree(tmp.parent, ignore_errors=True)
    return out


# ---- the read

def _lat_lon(loc) -> tuple[float, float]:
    return round(loc.lat, 7), round(loc.lon, 7)


def _scan(path: Path, box: Box, clauses: list[Clause]) -> dict:
    import osmium
    want = {k: [c for c in clauses if c.kind == k] for k in ("node", "way", "relation")}
    tags_of = lambda o: {t.k: t.v for t in o.tags}

    # pass 1: the relations that match, and the relations whose member ways a way clause asks for
    parents = {c.member_of for c in want["way"] if c.member_of is not None}
    rels: dict[int, dict] = {}
    member_ways: dict[int, set[int]] = {}
    if want["relation"] or parents:
        for r in osmium.FileProcessor(str(path), osmium.osm.RELATION):
            t = tags_of(r)
            members = [(m.type, m.ref, m.role) for m in r.members]
            if r.id in parents:
                member_ways[r.id] = {ref for typ, ref, _ in members if typ == "w"}
            if any(_hits(c, "relation", r.id, t) for c in want["relation"]):
                rels[r.id] = {"tags": t, "members": members}
    in_relation = lambda i: any(i in member_ways.get(p, ()) for p in parents)
    need_ways = {ref for rel in rels.values() for typ, ref, _ in rel["members"] if typ == "w"}
    need_nodes = {ref for rel in rels.values() for typ, ref, _ in rel["members"] if typ == "n"}

    # pass 2: the nodes and ways
    nodes: dict[int, dict] = {}
    ways: dict[int, dict] = {}
    way_geom: dict[int, list[dict]] = {}
    way_hit: dict[int, bool] = {}
    node_pos: dict[int, tuple[float, float]] = {}
    for o in osmium.FileProcessor(str(path), osmium.osm.NODE | osmium.osm.WAY).with_locations():
        if o.is_node():
            if not o.location.valid():
                continue
            lat, lon = _lat_lon(o.location)
            if o.id in need_nodes:
                node_pos[o.id] = (lat, lon)
            if want["node"] and _inside(box, lat, lon):
                t = tags_of(o)
                if any(_hits(c, "node", o.id, t) for c in want["node"]):
                    nodes[o.id] = {"type": "node", "id": o.id, "lat": lat, "lon": lon, **({"tags": t} if t else {})}
            continue
        t = tags_of(o)
        picked = any(_hits(c, "way", o.id, t, in_relation) for c in want["way"])
        if not picked and o.id not in need_ways:
            continue
        refs = [(n.ref, *_lat_lon(n.location)) for n in o.nodes if n.location.valid()]
        pts = [(la, lo) for _, la, lo in refs]
        if not pts:
            continue
        geometry = [{"lat": la, "lon": lo} for la, lo in pts]
        way_geom[o.id] = geometry
        way_hit[o.id] = _way_in_box(box, pts)
        if picked and (way_hit[o.id] or any(c.ids is not None and o.id in c.ids and _hits(c, "way", o.id, t, in_relation) for c in want["way"])):
            ways[o.id] = {"type": "way", "id": o.id,
                          "bounds": {"minlat": min(p[0] for p in pts), "minlon": min(p[1] for p in pts), "maxlat": max(p[0] for p in pts), "maxlon": max(p[1] for p in pts)},
                          "nodes": [r for r, _, _ in refs], "geometry": geometry, **({"tags": t} if t else {})}

    relations = []
    for rid, rel in sorted(rels.items()):
        members, hit = [], False
        for typ, ref, role in rel["members"]:
            if typ == "w" and ref in way_geom:
                members.append({"type": "way", "ref": ref, "role": role, "geometry": way_geom[ref]})
                hit = hit or way_hit[ref]
            elif typ == "n" and ref in node_pos:
                members.append({"type": "node", "ref": ref, "role": role, "lat": node_pos[ref][0], "lon": node_pos[ref][1]})
                hit = hit or _inside(box, *node_pos[ref])
            else:
                members.append({"type": {"w": "way", "n": "node", "r": "relation"}[typ], "ref": ref, "role": role})
        if not (hit or any(c.ids is not None and rid in c.ids for c in want["relation"])):
            continue
        pts = [(p["lat"], p["lon"]) for m in members for p in m.get("geometry", [])]
        out = {"type": "relation", "id": rid, "members": members, **({"tags": rel["tags"]} if rel["tags"] else {})}
        if pts:
            out["bounds"] = {"minlat": min(p[0] for p in pts), "minlon": min(p[1] for p in pts), "maxlat": max(p[0] for p in pts), "maxlon": max(p[1] for p in pts)}
        relations.append(out)
    return {"elements": [nodes[i] for i in sorted(nodes)] + [ways[i] for i in sorted(ways)] + relations}


def _bounds(pts: list[dict]) -> dict:
    return {"minlat": min(p["lat"] for p in pts), "minlon": min(p["lon"] for p in pts),
            "maxlat": max(p["lat"] for p in pts), "maxlon": max(p["lon"] for p in pts)}


def _fill_members(rel: dict, other: dict) -> dict:
    """The relation with each member that lacks a position taken from the other state's copy of it."""
    found = {(m["type"], m["ref"]): m for m in other["members"] if "geometry" in m or "lat" in m}
    members = [m if "geometry" in m or "lat" in m else found.get((m["type"], m["ref"]), m) for m in rel["members"]]
    pts = [p for m in members for p in m.get("geometry", [])]
    return {**rel, "members": members, **({"bounds": _bounds(pts)} if pts else {})}


def _merge(results: list[list[dict]]) -> list[dict]:
    """Each state's elements as one answer: one of each (type, id), the way with the fuller geometry, sorted as before."""
    got: dict[tuple[str, int], dict] = {}
    for elements in results:
        for e in elements:
            key = e["type"], e["id"]
            have = got.get(key)
            if have is None or (e["type"] == "way" and len(e["geometry"]) > len(have["geometry"])):
                got[key] = e
            elif e["type"] == "relation":
                got[key] = _fill_members(have, e)
    order = {"node": 0, "way": 1, "relation": 2}
    return [got[k] for k in sorted(got, key=lambda k: (order[k[0]], k[1]))]


def read_osm(box: Box, clauses: list[Clause], *, extract: Path | None = None, clip_dir: Path | None = None) -> dict:
    """What the clauses select in the box, as `{"elements": [...]}` in Overpass's `out geom` shape (and no network).
    Reads every state the box can reach; `extract` reads that one file instead."""
    extracts = [Path(extract)] if extract else [r.extract for r in _regions_for(box)]
    for path in extracts:   # a missing state is an error, never a silently one-sided answer
        if not path.exists():
            url = _region_of(path).url
            raise ExtractMissing(f"{path} is missing: run read_the_local_osm.ensure_extract(Path({str(path)!r})) once to download it (Geofabrik, {url})")
    has_osmium = shutil.which("osmium")
    results = []
    for path in extracts:
        if has_osmium:
            source = clip_path(box, path, Path(clip_dir) if clip_dir else path.parent / "clips")
        else:
            print(f"osmium-tool is not installed: scanning all of {path.name} (brew install osmium-tool clips it first)", flush=True)
            source = path
        results.append(_scan(source, box, clauses)["elements"])
    return {"elements": _merge(results),
            "source": {"extract": ", ".join(p.name for p in extracts), "label": source_label(Path(extract)) if extract else source_label(box=box)}}


def read_ways_by_id(ids, box: Box, *, extract: Path | None = None, clip_dir: Path | None = None) -> dict:
    """`way(id:...);out geom;` — the box says where to look in the extract (the ways need not be inside it); a missing id is absent."""
    return read_osm(box, [way(ids=ids)], extract=extract, clip_dir=clip_dir)


def read_relation_ways(rel_id: int, box: Box, *, extract: Path | None = None, clip_dir: Path | None = None) -> dict:
    """`rel(id);way(r)(bbox);out geom;` — the relation's ways that touch the box."""
    return read_osm(box, [way(member_of=rel_id)], extract=extract, clip_dir=clip_dir)


# ---- the extract itself

def info_path(extract: Path = EXTRACT) -> Path:
    return extract.with_name(extract.name + ".info.json")


def _region_of(path: Path) -> Region:
    """The state a file is, by its name (new-jersey-latest...); anything else counts as New York."""
    return next((r for r in REGIONS if path.name.startswith(r.url.rsplit("/", 1)[-1].split(".")[0])), REGIONS[0])


def source_label(extract: Path | None = None, *, box: Box | None = None) -> str:
    """For the `source` fields the pipeline writes: which extracts the OSM data came from and their dates. One file,
    or the states a box reaches, or (neither given) all of them."""
    paths = [extract] if extract else [r.extract for r in (_regions_for(box) if box else REGIONS)]
    parts = []
    for path in paths:
        try:
            date = json.loads(info_path(path).read_text()).get("replication_timestamp")
        except (OSError, ValueError):
            date = None
        parts.append(f"{_region_of(path).name} extract{' ' + date[:10] if date else ''}")
    return f"OpenStreetMap (Geofabrik {', '.join(parts)})"


def _download(url: str, dest: Path) -> None:
    part = dest.with_name(dest.name + ".part")
    with httpx.stream("GET", url, headers={"User-Agent": USER_AGENT}, follow_redirects=True, timeout=600) as r:
        r.raise_for_status()
        with part.open("wb") as f:
            for chunk in r.iter_bytes(1 << 20):
                f.write(chunk)
    part.replace(dest)


def _remote_md5(url: str) -> str | None:
    try:
        r = httpx.get(url + ".md5", headers={"User-Agent": USER_AGENT}, follow_redirects=True, timeout=60)
        r.raise_for_status()
        return r.text.split()[0]
    except (httpx.HTTPError, IndexError):
        return None


def _md5(path: Path) -> str:
    h = hashlib.md5()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _replication_timestamp(path: Path) -> str | None:
    try:
        import osmium
        with osmium.io.Reader(str(path), osmium.osm.osmobject_flags.NOTHING if hasattr(osmium.osm, "osmobject_flags") else osmium.osm.NOTHING) as reader:
            return reader.header().get("osmosis_replication_timestamp") or None
    except Exception:  # noqa: BLE001 - a file without a readable header just has no date
        return None


def ensure_extract(path: Path = EXTRACT, *, download: Callable[[str, Path], None] = _download,
                   md5_of_remote: Callable[[str], str | None] = _remote_md5) -> Path:
    """One state's extract (New York's by default; the file's name picks the state), downloaded once (a plain User-Agent, a single request) and reused ever after; its date and md5 are
    written beside it as <name>.info.json."""
    path.parent.mkdir(parents=True, exist_ok=True)
    url = _region_of(path).url
    downloaded = not path.exists()
    if downloaded:
        download(url, path)
    if downloaded:
        info_path(path).unlink(missing_ok=True)   # a new file gets a new date and md5, never the old file's
    if not info_path(path).exists():
        md5, remote = _md5(path), md5_of_remote(url)
        if remote and remote != md5:
            raise RuntimeError(f"{path.name}: md5 {md5} does not match Geofabrik's {remote}; delete it and run ensure_extract() again")
        info = {"url": url, "file": path.name, "size": path.stat().st_size, "md5": md5, "geofabrik_md5": remote,
                "replication_timestamp": _replication_timestamp(path), "user_agent": USER_AGENT,
                "file_mtime": datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).isoformat(timespec="seconds")}
        info_path(path).write_text(json.dumps(info, indent=1) + "\n")
    return path
