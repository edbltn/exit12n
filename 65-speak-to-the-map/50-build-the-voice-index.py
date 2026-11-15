"""Build an area's voice index: a hierarchy of named places, so a spoken description ("the bench by the 96th Street
steps", "St. Clair entrance", "north end of the ramp", "near the Soldiers' and Sailors' Monument") resolves to one
place and its tile, which the camera flies to.

Built only from the data the app already has for the area (no fetching): the cross streets' lines
(15-scan-the-structures/data/street-names.json), the streets, paths and stairs (10-fetch-the-ground/data/streets.json),
the parks, gardens, playgrounds and fields and the named bridges (site.json), the landmarks and the off-ramp
(region.json), and for a park area the courts, fields and buildings in the park (in-the-park.json). Three levels, as City
Edit's place walk (server/decisions/place_walk.py) walks a city's tree: bands of five cross streets, south to north;
each cross street ("around W 96th St"); the places nearest it (leaves). A place's street is where it lies along
Manhattan's grid, interpolated between the cross streets' lines, so a place in the park west of Riverside Drive counts
as being at the street it faces. A leaf's tile is the 20 m square of the area's local metres it lies in.

Each leaf carries the ways people say it (`aka`: "96th street steps", "ninety sixth street", "st clair entrance"), so
the endpoint's local match (51-decide-cheaply.py) answers most descriptions without a model; the walk
(40-vote-on-proposals/53-walk-the-voice-index.py) asks the model one level at a time only when it is unsure.

    .venv/bin/python 65-speak-to-the-map/50-build-the-voice-index.py            # Exit 12N and every area
    .venv/bin/python 65-speak-to-the-map/50-build-the-voice-index.py riverside-85-120

Writes data/voice-index.json (Exit 12N) and data/<area>/voice-index.json beside this file; the test beside it checks
the file is what the data builds.
"""
from __future__ import annotations

import json
import math
import re
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HERE = Path(__file__).resolve().parent
TILE_M = 20.0
BAND = 5
MAX_OPTIONS = 253  # Clef takes 255 options; "none" is added to each level
#: a named path or bridge longer than this is named once per cross street it passes, not once in its middle
LONG_M = 450.0
#: a feature whose outline is wider than this is the whole area or a big park beyond it, not a place to fly to
HUGE_M = 1400.0
#: only these OpenStreetMap feature kinds become places (water, wood and rail are scenery here)
FEATURE_KINDS = {"park": "park", "garden": "garden", "playground": "playground", "pitch": "field", "grass": "lawn",
                 "dog_park": "dog run", "recreation_ground": "commons", "wood": "woods", "bridge-area": "bridge"}
PATH_KINDS = {"steps", "footway", "path", "pedestrian", "cycleway", "bridleway"}
#: long roads named only through the cross streets they meet
AVENUES = {"Riverside Drive", "Broadway", "Amsterdam Avenue", "Henry Hudson Parkway", "12th Avenue", "West End Avenue",
           "Claremont Avenue", "Morningside Drive", "Morningside Avenue", "Columbus Avenue", "Central Park West", "Manhattan Avenue",
           "Frederick Douglass Boulevard", "Adam Clayton Powell Jr. Boulevard", "Malcolm X Boulevard", "Saint Nicholas Avenue",
           "Convent Avenue", "Edgecombe Avenue", "River Road", "Marginal Street", "Park Avenue", "Madison Avenue", "5th Avenue",
           "Palisade Avenue", "Hudson River Greenway"}
#: what people call some places, beyond their map name
NICKNAMES = {
    "General Grant National Memorial": ["grants tomb", "grant's tomb", "grant memorial", "general grant"],
    "Soldiers' and Sailors' Monument": ["soldiers and sailors", "soldiers and sailors monument", "the monument", "the soldiers monument"],
    "Columbia University, Manhattanville campus": ["manhattanville campus", "columbia manhattanville", "the new campus"],
    "Columbia University, Morningside campus": ["columbia", "columbia university", "the columbia campus", "morningside campus"],
    "West Harlem Piers Park": ["the piers", "west harlem piers", "harlem piers", "the pier"],
    "Riverside Clay Tennis Association": ["clay courts", "the clay tennis courts", "clay tennis"],
    "Swing-A-Rings": ["swing a rings", "swinging rings", "the rings"],
    "Saint Clair Place": ["st clair place", "st. clair place", "st clair", "saint clair", "st. clair", "st clair entrance", "st. clair entrance",
                          "saint clair entrance", "st clair street", "sinclair place", "sinclair entrance", "the st clair entrance"],
    "Saint Clair Stairs": ["st clair stairs", "st. clair stairs", "st clair steps", "saint clair steps", "sinclair stairs"],
    "Riverside Viaduct": ["the viaduct", "riverside drive viaduct", "under the viaduct"],
    "Franz Sigel Stairs": ["franz sigel steps"],
    "Hippo Playground": ["hippo park", "the hippos", "hippo playground"],
    "Dinosaur Playground": ["dinosaur park", "the dinosaur playground"],
    "Pollinator Meadow": ["the meadow", "pollinator garden"],
}
ONES = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen",
        "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"]
TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]
ORD = {"one": "first", "two": "second", "three": "third", "five": "fifth", "eight": "eighth", "nine": "ninth", "twelve": "twelfth"}


# ── words for numbers ────────────────────────────────────────────────────
def cardinal_words(n: int) -> str:
    if n >= 100:
        rest = n % 100
        return "one hundred" + (f" {cardinal_words(rest)}" if rest else "")
    if n < 20:
        return ONES[n]
    return TENS[n // 10] + (f" {ONES[n % 10]}" if n % 10 else "")


def ordinal_words(n: int) -> str:
    words = cardinal_words(n).split()
    last = words[-1]
    if last in ORD:
        words[-1] = ORD[last]
    elif last.endswith("y"):
        words[-1] = last[:-1] + "ieth"
    else:
        words[-1] = last + "th"
    return " ".join(words)


def suffix(n: int) -> str:
    return "th" if 10 <= n % 100 <= 20 else {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")


def short_street(n: int) -> str:
    return f"W {n}{suffix(n)} St"


def street_names(n: int) -> list[str]:
    """The ways a cross street is said and heard: "96th street", "96 street", "ninety sixth street", and above 100
    "a hundred and sixteenth street" and "one sixteenth street"."""
    o = f"{n}{suffix(n)}"
    words = ordinal_words(n)
    out = [f"west {o} street", f"{o} street", f"{n} street", f"{o} st", f"west {o}", f"w {o}", f"{words} street", f"west {words} street"]
    if n > 100:
        rest = words.removeprefix("one hundred ")
        out += [f"a hundred and {rest} street", f"a hundred {rest} street", f"hundred and {rest} street", f"one {rest} street",
                f"one hundred and {rest} street"]
    return out


# ── geometry ─────────────────────────────────────────────────────────────
def tile_of(x: float, y: float) -> str:
    return f"t{math.floor(x / TILE_M)}_{math.floor(y / TILE_M)}"


def centroid(pts) -> tuple[float, float]:
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return sum(xs) / len(xs), sum(ys) / len(ys)


def extent(pts) -> float:
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return math.hypot(max(xs) - min(xs), max(ys) - min(ys))


def length(pts) -> float:
    return sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(pts, pts[1:]))


def nearest_on(pts, x: float, y: float) -> tuple[float, float]:
    return min(((p[0], p[1]) for p in pts), key=lambda p: (p[0] - x) ** 2 + (p[1] - y) ** 2)


def point_in(x: float, y: float, ring) -> bool:
    inside = False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1):
            inside = not inside
    return inside


def seg_dist(x: float, y: float, a, b) -> float:
    dx, dy = b[0] - a[0], b[1] - a[1]
    t = 0.0 if dx == dy == 0 else max(0.0, min(1.0, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)))
    return math.hypot(x - a[0] - t * dx, y - a[1] - t * dy)


def numbered(name: str) -> int | None:
    m = re.fullmatch(r"West (\d+)(?:st|nd|rd|th) Street", name)
    return int(m.group(1)) if m else None


class Grid:
    """Where a point lies along Manhattan's grid, in cross streets: each West Nth Street's line projected on the axis
    across the streets (the median of its points), interpolated between neighbours and carried on past the ends."""

    def __init__(self, streets: dict[int, list]) -> None:
        # the streets' own direction: the mean of their segments, folded to one half-turn
        sx = sy = 0.0
        for pts in streets.values():
            for a, b in zip(pts, pts[1:]):
                dx, dy = b[0] - a[0], b[1] - a[1]
                ang = math.atan2(dy, dx) * 2  # doubled, so opposite directions add
                w = math.hypot(dx, dy)
                sx += w * math.cos(ang)
                sy += w * math.sin(ang)
        along = math.atan2(sy, sx) / 2
        self.street_dir = (math.cos(along), math.sin(along))
        ux, uy = -math.sin(along), math.cos(along)  # across the streets, pointing north-ish
        if uy < 0:
            ux, uy = -ux, -uy
        self.axis = (ux, uy)
        knots = sorted((n, self._median([p[0] * ux + p[1] * uy for p in pts])) for n, pts in streets.items())
        # keep the streets that run in order (a bent street out of line is dropped, not interpolated through)
        kept: list[tuple[int, float]] = []
        for n, u in knots:
            if not kept or u > kept[-1][1] + 20:
                kept.append((n, u))
        if len(kept) < 2:
            raise SystemExit("the voice index needs at least two numbered cross streets")
        self.knots = kept

    @staticmethod
    def _median(v: list[float]) -> float:
        v = sorted(v)
        return v[len(v) // 2]

    def street_at(self, x: float, y: float) -> float:
        u = x * self.axis[0] + y * self.axis[1]
        k = self.knots
        if u <= k[0][1]:
            (n0, u0), (n1, u1) = k[0], k[1]
        elif u >= k[-1][1]:
            (n0, u0), (n1, u1) = k[-2], k[-1]
        else:
            i = next(i for i in range(1, len(k)) if k[i][1] >= u)
            (n0, u0), (n1, u1) = k[i - 1], k[i]
        return n0 + (u - u0) * (n1 - n0) / (u1 - u0)

    def west_end(self, pts) -> tuple[float, float]:
        """The end of a street line furthest west along the streets (where it meets the Drive and the park)."""
        dx, dy = self.street_dir
        if dx > 0:
            dx, dy = -dx, -dy
        return max(((p[0], p[1]) for p in pts), key=lambda p: p[0] * dx + p[1] * dy)


# ── the places ───────────────────────────────────────────────────────────
def clean_label(name: str) -> str:
    """OpenStreetMap's "(105th Street Tot Lot) Children's Play Area" is "105th Street Tot Lot"."""
    m = re.fullmatch(r"\((.+)\) Children's Play Area", name)
    return (m.group(1) if m else name).strip()


def plain(s: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", " ", s.casefold().replace("'", "").replace("’", ""))).strip()


def name_variants(label: str) -> list[str]:
    """The label as people say it: Saint/St., Street/St, "the" in front, "playground" as "park"."""
    out = [label]
    m = re.fullmatch(r"(.*?)\s*\((.+)\)\s*(.*)", label)
    if m:  # "Claremount (Dolphin) Playground": without the brackets' words, and with only them
        out += [f"{m.group(1)} {m.group(3)}".strip(), f"{m.group(2)} {m.group(3)}".strip()]
    tail = re.search(r"\b(dog run|playground|garden|lawn|meadow|commons|plaza|field house|tot lot)$", label, re.I)
    if tail and plain(tail.group(1)) != plain(label):  # "West 87th Street Dog Run" is "the dog run"
        out.append(f"the {tail.group(1).lower()}")
    if label.startswith("Saint "):
        out.append("St " + label[6:])
    if " Street" in label:
        out.append(label.replace(" Street", " St"))
    out += NICKNAMES.get(label, [])
    seen, uniq = set(), []
    for v in out:
        k = plain(v)
        if k and k not in seen:
            seen.add(k)
            uniq.append(v)
    return uniq


class Places:
    def __init__(self, grid: Grid, lo: int, hi: int, bounds: list[list]) -> None:
        self.grid, self.lo, self.hi, self.bounds = grid, lo, hi, bounds
        self.items: list[dict] = []
        self.ids: dict[str, int] = defaultdict(int)
        self.lines: dict[int, list] = {}

    def nearest_street(self, x: float, y: float) -> int:
        """The cross street whose line passes nearest (the grid bends in Manhattanville, so a place's street is the
        nearest line, not where it falls along the grid)."""
        return min(self.lines, key=lambda n: min(seg_dist(x, y, a, b) for a, b in self.lines[n]))

    def inside(self, x: float, y: float) -> bool:
        at = self.grid.street_at(x, y)
        return self.lo - 0.5 <= at <= self.hi + 0.5 and any(point_in(x, y, ring) for ring in self.bounds)

    def add(self, label: str, kind: str, x: float, y: float, aka: list[str] | None = None, what: str = "", **extra) -> dict | None:
        if not self.inside(x, y):
            return None
        if any(plain(p["label"]) == plain(label) and math.hypot(p["x"] - x, p["y"] - y) < 150 for p in self.items):
            return None  # the same place from two sources (a plaza that is both a street and a path)
        at = self.grid.street_at(x, y)
        n = self.nearest_street(x, y) if self.lines else min(self.hi, max(self.lo, round(at)))
        base = re.sub(r"[^a-z0-9]+", "-", plain(label)).strip("-")[:40] or kind
        self.ids[base] += 1
        pid = base if self.ids[base] == 1 else f"{base}-{self.ids[base]}"
        names = []
        for v in [label, *(aka or [])]:
            if plain(v) not in {plain(x) for x in names}:
                names.append(v)
        x, y = round(x, 1), round(y, 1)
        item = {"id": pid, "label": label, "kind": kind, "x": x, "y": y, "tile": tile_of(x, y),
                "streetAt": round(at, 2), "nearStreet": n, "aka": names[1:24],
                "description": f"{what or kind} near {short_street(n)}"[:300], **extra}
        self.items.append(item)
        return item


def read(path: Path):
    return json.loads(path.read_text())


def data(step: str, key: str, name: str, root: Path) -> Path:
    return root / step / "data" / (f"{key}/{name}" if key else name)


def street_range(key: str, root: Path, grid: Grid) -> tuple[int, int]:
    if key:
        cuts = read(root / "10-fetch-the-ground" / "areas" / f"{key}.json")["park"]["cuts"]
        nums = [int(re.search(r"\d+", c["name"]).group()) for c in cuts.values()]
        return min(nums), max(nums)
    return grid.knots[0][0], grid.knots[-1][0]


def build(key: str, root: Path = ROOT) -> dict:
    """The voice index of the area `key` ("" for Exit 12N)."""
    names = read(data("15-scan-the-structures", key, "street-names.json", root))["streets"]
    lines: dict[int, list] = defaultdict(list)
    named_lines: dict[str, list] = defaultdict(list)
    for s in names:
        n = numbered(s["name"])
        if n is not None:
            lines[n] += s["pts"]
        named_lines[s["name"]].append(s["pts"])
    grid = Grid(dict(lines))
    lo, hi = street_range(key, root, grid)
    region = read(data("10-fetch-the-ground", key, "region.json", root))
    places = Places(grid, lo, hi, region["neighbourhood"]["outlines"])  # the board the viewer draws
    for s in names:
        n = numbered(s["name"])
        if n is not None and lo <= n <= hi:
            places.lines.setdefault(n, []).extend(zip(s["pts"], s["pts"][1:]))
    streets = read(data("10-fetch-the-ground", key, "streets.json", root))["ways"]
    site = read(data("10-fetch-the-ground", key, "site.json", root))

    # the cross streets, at the Drive where they meet it (W 125th St under the viaduct), else at their west ends
    drive = [p for part in named_lines.get("Riverside Drive", []) for p in part]
    street_ends: dict[int, tuple[float, float]] = {}
    for n in range(lo, hi + 1):
        pts = lines.get(n)
        if not pts:
            continue
        x, y = grid.west_end(pts)
        if drive:
            d, cx, cy = min((math.hypot(p[0] - q[0], p[1] - q[1]), p[0], p[1]) for p in pts for q in drive)
            if d < 60:
                x, y = cx, cy
        street_ends[n] = (x, y)
        said = street_names(n)
        aka = said + [f"{s} entrance" for s in said[1:3]] + [f"riverside drive and {n}{suffix(n)}", f"{n}{suffix(n)} and riverside"]
        leaf = places.add(short_street(n), "street", x, y, aka, what="the corner and entrance", street=n)
        if leaf:
            leaf["nearStreet"] = n
            leaf["description"] = f"the corner and entrance of {short_street(n)}"

    # short named streets and places (Saint Clair Place, Tiemann Place), at their west ends
    for name, parts in sorted(named_lines.items()):
        if numbered(name) is not None or name in AVENUES or re.match(r"(East|West) \d", name):
            continue
        pts = [p for part in parts for p in part]
        if length(pts) > 900 or extent(pts) > 900:
            continue
        x, y = grid.west_end(pts)
        aka = name_variants(name)
        places.add(name, "street", x, y, aka[1:] + [f"{v} entrance" for v in aka[:2]], what="the street's west end")

    # named paths, stairs and walks: short ones once at their middle, long ones once per cross street they pass
    by_name: dict[tuple[str, bool], list] = defaultdict(list)
    for w in streets:
        if w["kind"] in PATH_KINDS and w.get("name"):
            by_name[(w["name"], w["kind"] == "steps")].append(w["pts"])
    seen_names = set()
    for (name, steps), parts in sorted(by_name.items()):
        n = numbered(name)
        if name in seen_names and not steps:
            continue
        pts = [p for part in parts for p in part]
        if n is not None:
            if not steps:
                continue  # a footway along a cross street is the street
            x, y = centroid(pts)
            places.add(f"{short_street(n)} stairs", "steps", *nearest_on(pts, x, y), [f"{s} steps" for s in street_names(n)[1:4]] +
                       [f"{s} stairs" for s in street_names(n)[1:4]] + [f"steps at {n}{suffix(n)} street", f"staircase at {n}{suffix(n)}"], what="stairs")
            continue
        seen_names.add(name)
        kind = "steps" if steps or re.search(r"stairs|steps", name, re.I) else "path"
        if length(pts) <= LONG_M:
            x, y = centroid(pts)
            places.add(name, kind, *nearest_on(pts, x, y), name_variants(name)[1:], what=kind)
        else:
            per = defaultdict(list)
            for p in pts:
                per[round(grid.street_at(p[0], p[1]))].append(p)
            for m, ps in sorted(per.items()):
                if lo <= m <= hi:
                    x, y = centroid(ps)
                    places.add(f"{name} at {short_street(m)}", kind, *nearest_on(ps, x, y),
                               [name, f"{name} at {m}{suffix(m)} street", f"{name} by {m}{suffix(m)}"], what=kind)

    # the stairs no map names, one per cross street: those nearest the street's west end ("the 96th Street steps")
    for n, (sx, sy) in street_ends.items():
        best = None
        for w in streets:
            if w["kind"] != "steps" or w.get("name"):
                continue
            x, y = centroid(w["pts"])
            if abs(grid.street_at(x, y) - n) > 0.75:
                continue
            d = math.hypot(x - sx, y - sy)
            if d < 250 and (best is None or d < best[0]):
                best = (d, x, y)
        if best:
            said = street_names(n)
            places.add(f"Stairs at {short_street(n)}", "steps", best[1], best[2],
                       [f"{s} steps" for s in said[1:3] + said[6:7]] + [f"{s} stairs" for s in said[1:3] + said[6:7]] +
                       [f"steps at {n}{suffix(n)} street", f"stairs at {n}{suffix(n)} street", f"the {n}{suffix(n)} street steps", f"staircase at {n}{suffix(n)}"],
                       what="stairs into the park")

    # parks, gardens, playgrounds, fields and lawns; named bridges
    taken: dict[str, list[tuple[float, float]]] = defaultdict(list)

    def once(label: str, x: float, y: float) -> bool:
        if any(math.hypot(x - a, y - b) < 150 for a, b in taken[plain(label)]):
            return False
        taken[plain(label)].append((x, y))
        return True

    for f in site["features"]:
        kind = FEATURE_KINDS.get(f["kind"])
        if not kind or not f.get("name") or extent(f["ring"]) > HUGE_M:
            continue
        label = clean_label(f["name"])
        x, y = centroid(f["ring"])
        if once(label, x, y):
            places.add(label, "landmark" if kind == "park" else kind, x, y, name_variants(label)[1:], what=kind)
    for b in site["bridges"]:
        name = b.get("name")
        if not name or name in AVENUES or numbered(name) is not None or re.match(r"(West|East) \d", name) or length(b["pts"]) > LONG_M * 2:
            continue
        x, y = centroid(b["pts"])
        if once(name, x, y):
            places.add(name, "bridge", *nearest_on(b["pts"], x, y), name_variants(name)[1:], what="bridge")

    # the landmarks the region names; the off-ramp's two ends and middle (Exit 12N)
    for lm in region.get("landmarks") or []:
        if once(lm["name"], lm["x"], lm["y"]):
            places.add(lm["name"], "landmark", lm["x"], lm["y"], name_variants(lm["name"])[1:], what="landmark")
    ramps = (region.get("easement") or {}).get("ramp") or []
    if not key and len(ramps) > 1:
        ramp = ramps[1]  # the off-ramp (36-open-at-the-ramp.ts): north end at St Clair Place, south-west to the gore
        # its north end is where it meets St Clair Place (the line runs on past it, up to the Drive)
        clair = [p for part in named_lines.get("Saint Clair Place", []) for p in part]
        north = (min(ramp, key=lambda p: min(math.hypot(p[0] - q[0], p[1] - q[1]) for q in clair)) if clair
                 else max(ramp, key=lambda p: grid.street_at(*p)))
        south = min(ramp, key=lambda p: grid.street_at(*p))
        mx, my = centroid(ramp)
        places.add("North end of the ramp", "ramp", *north, ["north end of the ramp", "top of the ramp", "the north end", "where the ramp starts",
                                                             "the poster", "north end of the off ramp"], what="the off-ramp's north end, at St Clair Place")
        places.add("South end of the ramp", "ramp", *south, ["south end of the ramp", "bottom of the ramp", "the south end", "the gore",
                                                             "where the ramp leaves the highway", "south end of the off ramp"], what="the off-ramp's south end, at the parkway")
        places.add("The middle of the ramp", "ramp", *nearest_on(ramp, mx, my), ["the ramp", "middle of the ramp", "the off ramp", "exit 12", "the exit ramp"],
                   what="the off-ramp")

    # a park area's courts, fields and buildings (in-the-park.json)
    park_file = data("10-fetch-the-ground", key, "in-the-park.json", root)
    if key and park_file.is_file():
        park = read(park_file)
        groups: dict[tuple[str, int], list] = defaultdict(list)
        for f in park["facilities"]:
            x, y = centroid(f["ring"])
            groups[(f["label"], round(grid.street_at(x, y)))].append((x, y, f.get("name")))
        for (label, n), pts in sorted(groups.items()):
            x, y = centroid([(p[0], p[1]) for p in pts])
            many = label if label.endswith("s") else label + "s"
            o = f"{n}{suffix(n)}"
            aka = [label, many, f"{many} at {o} street", f"{label} at {o} street", f"{o} street {many}", f"{many} near {o} street",
                   f"{many} by {o}", *[p[2] for p in pts if p[2]]]
            places.add(f"{many if len(pts) > 1 else label} near {short_street(n)}", "sport", x, y, aka, what=label.lower())
        for b in park["buildings"]:
            x, y = centroid(b["ring"])
            if b.get("name"):
                kind = "landmark" if (b.get("use") or "").lower() in ("monument", "memorial") else "building"
                if once(b["name"], x, y):
                    places.add(b["name"], kind, x, y, name_variants(b["name"])[1:], what=(b.get("use") or kind).lower())
            elif (b.get("use") or "").lower() == "comfort station":
                n = round(grid.street_at(x, y))
                o = f"{n}{suffix(n)}"
                places.add(f"Bathroom near {short_street(n)}", "bathroom", x, y,
                           ["bathroom", "bathrooms", "restroom", "comfort station", "toilets", f"bathroom at {o} street", f"restroom at {o} street",
                            f"{o} street bathroom"], what="bathroom (comfort station)")

    return tree(key, region, places, lo, hi)


def tree(key: str, region: dict, places: Places, lo: int, hi: int) -> dict:
    """Bands of five cross streets, then each cross street, then its places (leaves)."""
    by_street: dict[int, list] = defaultdict(list)
    for p in places.items:
        by_street[p["nearStreet"]].append(p)
    bands = []
    start = lo - (lo % BAND)
    for b0 in range(start, hi + 1, BAND):
        b1 = min(hi, b0 + BAND - 1)
        kids = []
        for n in range(max(lo, b0), b1 + 1):
            ps = sorted(by_street.get(n, []), key=lambda p: (p["kind"] != "street", p["label"]))[:MAX_OPTIONS]
            if not ps:
                continue
            x, y = centroid([(p["x"], p["y"]) for p in ps])
            st = next((p for p in ps if p.get("street") == n), None)
            kids.append({"id": f"s{n}", "label": f"Around {short_street(n)}", "kind": "street", "street": n,
                         "x": st["x"] if st else round(x, 1), "y": st["y"] if st else round(y, 1),
                         "description": ("; ".join(p["label"] for p in ps if p.get("street") != n))[:300], "places": ps})
        if not kids:
            continue
        if bands and len(kids) == 1:  # a band of one street joins the one before
            bands[-1]["children"].append(kids[0])
            prev = bands.pop()
            kids = prev["children"]
        lo_n, hi_n = kids[0]["street"], kids[-1]["street"]
        x, y = centroid([(k["x"], k["y"]) for k in kids])
        named = [p["label"] for k in kids for p in k["places"] if p["kind"] in ("landmark", "playground", "steps", "ramp", "sport", "bridge", "garden")]
        bands.append({"id": f"b{lo_n}", "label": f"{short_street(lo_n)} to {short_street(hi_n)}", "kind": "band", "streets": [lo_n, hi_n],
                      "x": round(x, 1), "y": round(y, 1), "description": ("; ".join(named))[:300], "children": kids})
    name = read(ROOT / "10-fetch-the-ground" / "areas" / f"{key}.json")["name"] if key else "Exit 12N, Riverside Drive to Broadway, W 96th to W 135th St"
    return {"area": key or "exit12n", "name": name, "tileM": TILE_M,
            "sources": ["15-scan-the-structures street-names.json", "10-fetch-the-ground streets.json, site.json, region.json"] +
                       (["10-fetch-the-ground in-the-park.json"] if key else []),
            "root": {"id": "root", "label": name, "kind": "area", "children": bands}}


def all_leaves(node: dict) -> list[dict]:
    if "children" in node:
        return [x for k in node["children"] for x in all_leaves(k)]
    if "places" in node:
        return list(node["places"])
    return [node]


def as_choice(leaf: dict):
    """A leaf as one option for the endpoint's local match."""
    from decide_cheaply import Choice
    return Choice(leaf["id"], leaf["label"], leaf.get("description", ""), list(leaf.get("aka") or []))


def index_path(key: str, root: Path = ROOT) -> Path:
    return root / "65-speak-to-the-map" / "data" / (f"{key}/voice-index.json" if key else "voice-index.json")


def write(key: str, root: Path = ROOT) -> Path:
    index = build(key, root)
    path = index_path(key, root)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")) + "\n")
    n = len(all_leaves(index["root"]))
    print(f"{path.relative_to(root)}: {len(index['root']['children'])} bands, {n} places")
    return path


if __name__ == "__main__":
    keys = sys.argv[1:] or ["", *sorted(p.stem for p in (ROOT / "10-fetch-the-ground" / "areas").glob("*.json"))]
    for k in keys:
        write(k)
