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
import gzip
import array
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
    "Sakura Park": ["the cherry blossoms", "cherry blossom park"],  # not the bare cherry trees: Cherry Walk is the cherry path
}
#: how an area's streets are named and where its park lies along them; an area's file may say otherwise in `voice`
#: (Harlem: East streets up to E 133rd St and West ones above, the park at their east ends, on Harlem River Drive)
DEFAULT_VOICE = {"sides": {"West": [0, 999]}, "end": "west", "drive": "Riverside Drive", "driveSaid": ["riverside drive", "riverside"],
                 "landmarks": [], "skip": []}
#: the area being built (build() sets it; one area at a time)
VOICE: dict = dict(DEFAULT_VOICE)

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


def own_lines() -> set[str]:
    """The lines the area's file names as its own landmarks, and those it leaves out (Harlem's rail bridges), which the
    generic passes over paths and bridges skip."""
    return {lm["line"] for lm in VOICE["landmarks"]} | {lm["name"] for lm in VOICE["landmarks"]} | set(VOICE.get("skip", []))


def side_of(n: int) -> str:
    """The side ("West", "East") the area's cross street `n` is named on."""
    return next((side for side, (a, b) in VOICE["sides"].items() if a <= n <= b), "West")


def short_street(n: int) -> str:
    return f"{side_of(n)[0]} {n}{suffix(n)} St"


def full_street(n: int) -> str:
    return f"{side_of(n)} {n}{suffix(n)} Street"


def street_names(n: int) -> list[str]:
    """The ways a cross street is said and heard: "96th street", "96 street", "ninety sixth street", and above 100
    "a hundred and sixteenth street" and "one sixteenth street"."""
    o = f"{n}{suffix(n)}"
    words = ordinal_words(n)
    w = side_of(n).lower()
    out = [f"{w} {o} street", f"{o} street", f"{n} street", f"{o} st", f"{w} {o}", f"{w[0]} {o}", f"{words} street", f"{w} {words} street", words]
    if n > 100:
        rest = words.removeprefix("one hundred ")
        out += [f"a hundred and {rest} street", f"a hundred {rest} street", f"hundred and {rest} street", f"one {rest} street",
                f"one hundred and {rest} street", f"a hundred and {rest}", f"hundred and {rest}"]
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
    """The number of a cross street the area names its streets by (West ones, or each side in its range of numbers)."""
    m = re.fullmatch(r"(West|East) (\d+)(?:st|nd|rd|th) Street", name)
    if not m:
        return None
    a, b = VOICE["sides"].get(m.group(1), (1, 0))
    return int(m.group(2)) if a <= int(m.group(2)) <= b else None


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
        """The end of a street line toward the park along the streets (where it meets the Drive): its west end, or its east
        end where the area's `voice.end` says so (Harlem)."""
        dx, dy = self.street_dir
        if (dx > 0) == (VOICE["end"] == "west"):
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
    before = re.split(r"\s\d", label, maxsplit=1)[0]
    if before != label and len(before.split()) >= 2:  # "Over the Tracks 119th Street Tennis Courts" is "over the tracks"
        out.append(before)
    if re.search(r"\s(South|North|East|West)$", label):  # "Terrace Promenade South" is "the terrace promenade"
        out.append(re.sub(r"\s(South|North|East|West)$", "", label))
        if re.search(r"\bPromenade\s(South|North|East|West)$", label):  # and, being the only one, "the promenade"
            out.append("the promenade")
    tail = re.search(r"\b(dog run|playground|garden|lawn|meadow|commons|plaza|field house|volunteer house|tot lot)$", label, re.I)
    if tail and plain(tail.group(1)) != plain(label):  # "West 87th Street Dog Run" is "the dog run", "Peter Jay Sharp Volunteer House" "the volunteer house"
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


#: what people call each sport's place, beyond its label
SPORT_WORDS = {"basketball": ["basketball", "hoops", "the basketball courts"], "tennis": ["tennis", "the tennis courts"],
               "pickleball": ["pickleball", "the pickleball courts"], "handball": ["handball", "the handball courts"],
               "volleyball": ["volleyball", "beach volleyball"], "soccer": ["soccer", "the soccer field"],
               "softball": ["softball", "the softball field"], "baseball": ["baseball", "the baseball field"],
               "pingpong": ["ping pong", "table tennis"], "rings": ["the rings"], "skate": ["skate park", "skateboarding"]}


def spoken_extras(name: str) -> list[str]:
    """Words for what a facility's name says it holds ("Skate Park And Basketball Courts" is where kids skateboard)."""
    out = []
    if re.search(r"skate", name, re.I):
        out += ["skate park", "skatepark", "the skate park", "skateboard park", "skateboarding", "skateboards", "skateboard",
                "where the kids skateboard", "skaters", "skating"]
    if re.search(r"basketball", name, re.I):
        out += ["basketball courts", "hoops"]
    if re.search(r"dog run", name, re.I):
        out += ["dog park", "where people take their dogs", "where the dogs run"]
    if re.search(r"beach", name, re.I):
        out += ["the beach", "beach volleyball"]
    return out


def park_things(origin: tuple[float, float], root: Path) -> tuple[list[dict], list[dict]]:
    """Every area's surveyed park facilities and buildings (in-the-park.json), each with `at` in metres about `origin`."""
    sys.path.insert(0, str(root / "10-fetch-the-ground"))
    from measure_in_local_metres import local_xy, lon_lat_of
    facilities, buildings = [], []
    for path in sorted((root / "10-fetch-the-ground" / "data").glob("*/in-the-park.json")):
        d = read(path)
        o = (float(d["origin"]["lat"]), float(d["origin"]["lon"]))

        def here(ring) -> tuple[float, float]:
            x, y = centroid(ring)
            lon, lat = lon_lat_of(x, y, o)
            return local_xy(lat, lon, origin)
        facilities += [{**f, "at": here(f["ring"])} for f in d.get("facilities", [])]
        buildings += [{**b, "at": here(b["ring"])} for b in d.get("buildings", [])]
    return facilities, buildings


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
    VOICE.clear()
    VOICE.update(DEFAULT_VOICE, **(read(root / "10-fetch-the-ground" / "areas" / f"{key}.json").get("voice", {}) if key else {}))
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
    drive = [p for part in named_lines.get(VOICE["drive"], []) for p in part]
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
        if not places.inside(x, y):
            # the street's end is off the board (W 125th St's at the river, north of the rectangle): its westernmost point on it
            on = [p for p in pts if places.inside(*p)]
            # the scan's line may hold only the street's far piece (E 125th St's, at the RFK ramps): the fetched ways' points
            on = on or [p for w in streets if w.get("name") == full_street(n) for p in w["pts"] if places.inside(*p)]
            if on:
                x, y = grid.west_end(on)
        street_ends[n] = (x, y)
        said = street_names(n)
        aka = said + [f"{s} entrance" for s in said[1:3]] + [f"{VOICE['driveSaid'][0]} and {n}{suffix(n)}", f"{n}{suffix(n)} and {VOICE['driveSaid'][1]}"]
        leaf = places.add(short_street(n), "street", x, y, aka, what="the corner and entrance", street=n)
        if leaf:
            leaf["nearStreet"] = n
            leaf["description"] = f"the corner and entrance of {short_street(n)}"

    # short named streets and places (Saint Clair Place, Tiemann Place), at their west ends
    for name, parts in sorted(named_lines.items()):
        if numbered(name) is not None or name in AVENUES or name in own_lines() or re.match(r"(East|West) \d", name):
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
        if name in own_lines():
            continue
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
        if not kind or not f.get("name") or extent(f["ring"]) > HUGE_M or f["name"] in own_lines():
            continue
        label = clean_label(f["name"])
        x, y = centroid(f["ring"])
        if once(label, x, y):
            places.add(label, "landmark" if kind == "park" else kind, x, y, name_variants(label)[1:] + spoken_extras(label), what=kind)
    for b in site["bridges"]:
        name = b.get("name")
        if not name or name in own_lines() or name in AVENUES or numbered(name) is not None or re.match(r"(West|East) \d", name) or length(b["pts"]) > LONG_M * 2:
            continue
        x, y = centroid(b["pts"])
        if once(name, x, y):
            places.add(name, "bridge", *nearest_on(b["pts"], x, y), name_variants(name)[1:], what="bridge")

    # the railway (not the subway): its open tracks once, and each mouth where it leaves a tunnel on the board, as people
    # name them ("the tunnel", "the train tracks", "Amtrak"); the production log of 2026-11-22 asked for a thing at the mouth
    rails = [f for f in site["features"] if f.get("kind") == "rail" and f.get("name") and not re.match(r"(IRT|IND|BMT)\b|.*\b(Yard|layup)\b", f["name"])]
    for name in sorted({f["name"] for f in rails}):
        open_parts = [f["pts"] for f in rails if f["name"] == name and not f["underground"]]
        under_parts = [f["pts"] for f in rails if f["name"] == name and f["underground"]]
        mouths: list[tuple[float, float]] = []
        for u in under_parts:
            for p in (u[0], u[-1]):
                if any(math.hypot(p[0] - q[0], p[1] - q[1]) < 8 for o in open_parts for q in (o[0], o[-1])) and places.inside(*p):
                    if all(math.hypot(p[0] - m[0], p[1] - m[1]) > 30 for m in mouths):
                        mouths.append((p[0], p[1]))
        for x, y in mouths:
            places.add("Railway tunnel mouth", "landmark", x, y, [
                "the tunnel", "tunnel", "the railway tunnel", "railway tunnel", "rail tunnel", "railroad tunnel", "train tunnel",
                "amtrak tunnel", "the amtrak tunnel", "tunnel mouth", "tunnel portal", "tunnel exit", "tunnel entrance", "tunnel opening",
                "the mouth of the tunnel", "the end of the tunnel", "where the trains come out", "where the train comes out of the tunnel",
                "where the tracks come out", f"{name.lower()} tunnel"], what="where the railway comes out of its tunnel")
        on_board = [p for o in open_parts for p in o if places.inside(*p)]
        if on_board:
            cx, cy = centroid(on_board)
            x, y = min(on_board, key=lambda p: math.hypot(p[0] - cx, p[1] - cy))
            places.add("Railway tracks", "landmark", x, y, [
                "the tracks", "the train tracks", "train tracks", "railway tracks", "the railway", "railway", "the railroad", "railroad",
                "the rail line", "rail line", "the train line", "amtrak", "the amtrak line", "amtrak tracks", "the amtrak tracks",
                "the rail", "the rails", "the empire connection", name.lower()], what="the railway's open tracks")

    # the landmarks the region names; the off-ramp's two ends and middle (Exit 12N)
    for lm in region.get("landmarks") or []:
        if once(lm["name"], lm["x"], lm["y"]):
            places.add(lm["name"], "landmark", lm["x"], lm["y"], name_variants(lm["name"])[1:], what="landmark")
    # the landmarks the area's file names (Harlem's bridges, its Drive): each at the point of its named lines (the scan's
    # street names, the site's bridges, the streets' ways) nearest the Drive, on the board
    drive_pts = [p for part in named_lines.get(VOICE["drive"], []) for p in part]
    for lm in VOICE["landmarks"]:
        pts = [p for part in named_lines.get(lm["line"], []) for p in part] + \
              [p for b in site["bridges"] if b.get("name") == lm["line"] for p in b["pts"]] + \
              [p for w in streets if w.get("name") == lm["line"] for p in w["pts"]]
        on = [p for p in pts if places.inside(*p)]
        if not on:
            continue
        if "street" in lm:  # a bridge's Manhattan end, at the cross street it lands by (its far end is in the Bronx)
            near_drive = (lambda p: min(math.hypot(p[0] - q[0], p[1] - q[1]) for q in drive_pts)) if drive_pts else (lambda p: 0.0)
            # a path that runs along the street (the RFK's) is at that street all its length: the end by the Drive, then
            x, y = min(on, key=lambda p: abs(grid.street_at(*p) - lm["street"]) + near_drive(p) / 400)
        elif lm.get("at") == "middle" or not drive_pts:
            cx, cy = centroid(on)
            x, y = min(on, key=lambda p: math.hypot(p[0] - cx, p[1] - cy))
        else:
            x, y = min(on, key=lambda p: min(math.hypot(p[0] - q[0], p[1] - q[1]) for q in drive_pts))
        places.add(lm["name"], lm["kind"], x, y, lm.get("aka", []), what=lm.get("what", lm["kind"]))
    off_ramp = next((w for w in streets if w["id"] == 5669370), None) if not key else None
    ramp_ends = None
    if off_ramp:
        ramp = off_ramp["pts"]  # the off-ramp (36-open-at-the-ramp.ts): north end at St Clair Place, south-west to the gore
        # its north end is where it meets St Clair Place (the line runs on past it, up to the Drive)
        clair = [p for part in named_lines.get("Saint Clair Place", []) for p in part]
        north = (min(ramp, key=lambda p: min(math.hypot(p[0] - q[0], p[1] - q[1]) for q in clair)) if clair
                 else max(ramp, key=lambda p: grid.street_at(*p)))
        south = min(ramp, key=lambda p: grid.street_at(*p))
        ramp_ends = (north, south)
        mx, my = centroid(ramp)
        # Which end is the top: the bare-earth heights cannot say (the south end 3.77 m, the north end 3.91 m, the high
        # point 13.6 m mid-ramp on its embankment), so the way traffic runs does: the northbound exit leaves the parkway at
        # its south end (its start, bottom, foot) and comes off at St Clair Place at its north end (its end, top).
        def ends(*what: str) -> list[str]:
            return [f"{w} of the {r}" for w in what for r in ("ramp", "off ramp", "exit ramp")]
        places.add("North end of the ramp", "ramp", *north, ["north end of the ramp", "the north end", "the poster", "north end of the off ramp",
                                                             *ends("top", "end", "far end", "upper end"), "where the ramp ends", "where the ramp meets st clair",
                                                             "the ramp at st clair"], what="the off-ramp's north end and top, at St Clair Place")
        places.add("South end of the ramp", "ramp", *south, ["south end of the ramp", "the south end", "the gore", "south end of the off ramp",
                                                             *ends("bottom", "foot", "start", "beginning", "lower end"), "where the ramp starts",
                                                             "where the ramp leaves the highway", "where it leaves the parkway"],
                   what="the off-ramp's south end and bottom, where it leaves the parkway")
        places.add("The middle of the ramp", "ramp", *nearest_on(ramp, mx, my), ["the ramp", "middle of the ramp", "the off ramp", "exit 12", "the exit ramp",
                                                                                 "halfway along the ramp"], what="the off-ramp's middle")
        # the two roads the ramp joins, once each where they pass nearest it: "the highway" is the parkway it leaves (at
        # its middle), 12th Avenue the road it comes down to (at its north end) (log and workshop, 11/22); the long roads are
        # otherwise only their cross streets
        for road, label, said, (ax, ay) in (("Henry Hudson Parkway", "Henry Hudson Parkway at the ramp", ["the highway", "highway", "the parkway", "henry hudson parkway",
                                   "the henry hudson", "henry hudson", "the west side highway", "west side highway", "route 9a", "9a", "the hudson parkway"], (mx, my)),
                                  ("12th Avenue", "12th Avenue at the ramp", ["12th avenue", "twelfth avenue", "12th ave", "twelfth ave", "the avenue under the viaduct"], north)):
            pts = [p for part in named_lines.get(road, []) for p in part] or [p for w in streets if w.get("name") == road for p in w["pts"]]
            on = [p for p in pts if places.inside(*p)]
            if on:
                places.add(label, "street", *min(on, key=lambda p: math.hypot(p[0] - ax, p[1] - ay)), said, what=f"{road} beside the ramp")

    # the park's courts, fields, named facilities and buildings (every area's in-the-park.json, carried into this area's
    # metres: Exit 12N's board holds Riverside Park north of W 96th St, whose facilities the Riverside area surveyed)
    origin = (float(site["origin"]["lat"]), float(site["origin"]["lon"]))
    facilities, buildings = park_things(origin, root)
    near = places.nearest_street if places.lines else (lambda x, y: round(grid.street_at(x, y)))
    groups: dict[tuple[str, int], list] = defaultdict(list)
    by_place: dict[str, list] = defaultdict(list)
    by_name: dict[str, list] = defaultdict(list)
    for f in facilities:
        if not places.inside(*f["at"]):
            continue
        groups[(f["label"], near(*f["at"]))].append(f)
        if f.get("place") and f["place"] != "Riverside Park":
            by_place[f["place"]].append(f)
        if f.get("name"):
            by_name[f["name"]].append(f)
    # a place the facilities stand in ("Skate Park And Basketball Courts") and a facility's own name, each one place
    for name, fs in sorted({**by_place, **by_name}.items()):
        x, y = centroid([f["at"] for f in fs])
        sports = sorted({f["label"] for f in fs})
        places.add(name, "sport", x, y, name_variants(name)[1:] + spoken_extras(name), what=", ".join(s.lower() for s in sports))
    for (label, n), fs in sorted(groups.items()):
        x, y = centroid([f["at"] for f in fs])
        many = label if label.endswith("s") else label + "s"
        o = f"{n}{suffix(n)}"
        sport = SPORT_WORDS.get(fs[0]["sport"], [])
        if fs[0]["sport"] == "tennis" and all((f.get("surface") or "").lower() == "clay" for f in fs):  # NYC Parks: "Tennis, Clay"
            sport = [*sport, "the clay courts", "clay courts", "clay tennis court", "clay tennis courts", "the clay tennis courts"]
        aka = [label, many, f"{many} at {o} street", f"{label} at {o} street", f"{o} street {many}", f"{many} near {o} street",
               f"{many} by {o}", *sport, *[f"{w} at {o}" for w in sport[:1]]]  # a facility's own name is its own place, above
        places.add(f"{many if len(fs) > 1 else label} near {short_street(n)}", "sport", x, y, aka, what=label.lower())
    for b in buildings:
        x, y = b["at"]
        if not places.inside(x, y):
            continue
        if b.get("name"):
            kind = "landmark" if (b.get("use") or "").lower() in ("monument", "memorial") else "building"
            if once(b["name"], x, y):
                places.add(b["name"], kind, x, y, name_variants(b["name"])[1:], what=(b.get("use") or kind).lower())
        elif (b.get("use") or "").lower() == "comfort station":
            n = near(x, y)
            o = f"{n}{suffix(n)}"
            places.add(f"Bathroom near {short_street(n)}", "bathroom", x, y,
                       ["bathroom", "bathrooms", "restroom", "comfort station", "toilets", f"bathroom at {o} street", f"restroom at {o} street",
                        f"{o} street bathroom"], what="bathroom (comfort station)")

    # what the map shows but names nowhere: playgrounds, gardens, dog runs (by the street they are nearest), and, beyond
    # the surveyed park, OpenStreetMap's courts (15-scan-the-structures' play areas)
    def unnamed(kind_word: str, kind: str, x: float, y: float, extra: list[str]) -> None:
        if any(p["kind"] in (kind, "sport") and math.hypot(p["x"] - x, p["y"] - y) < 60 for p in places.items):
            return  # a named one (or a surveyed court) is already here
        n = near(x, y)
        o = f"{n}{suffix(n)}"
        w = kind_word.lower()
        places.add(f"{kind_word} near {short_street(n)}", kind, x, y,
                   [w, f"the {w}", f"{w} at {o} street", f"{w} near {o}", f"{o} street {w}", f"{w} by {o}", *extra], what=w)

    for f in site["features"]:
        if f.get("name") or not f.get("ring") or extent(f["ring"]) > HUGE_M:
            continue
        x, y = centroid(f["ring"])
        if f["kind"] == "playground":
            unnamed("Playground", "playground", x, y, ["kids playground", "swings", "the slide", "where the kids play"])
        elif f["kind"] == "dog_park":
            unnamed("Dog run", "dog run", x, y, ["dog park", "where the dogs run", "where people take their dogs"])
        elif f["kind"] == "garden":
            unnamed("Garden", "garden", x, y, ["community garden", "the flowers"])
    play_file = data("15-scan-the-structures", key, "play-areas.json", root)
    if play_file.is_file():
        for a in read(play_file)["areas"]:
            label = {"basketball": "Basketball court", "tennis": "Tennis court"}.get(a["kind"])
            ring = a["rings"][0] if a.get("rings") else None
            if not label or not ring:
                continue
            x, y = centroid(ring)
            if places.inside(x, y) and not any(p["kind"] == "sport" and math.hypot(p["x"] - x, p["y"] - y) < 80 for p in places.items):
                n = near(x, y)
                o = f"{n}{suffix(n)}"
                sport = SPORT_WORDS.get(a["kind"], [])
                places.add(f"{label} near {short_street(n)}", "sport", x, y,
                           [label, label + "s", f"{label}s at {o} street", f"{label}s near {o} street", f"{o} street {label}s", *sport],
                           what=label.lower())

    index = tree(key, region, places, lo, hi)
    index["features"] = gazetteer(key, places.items, named_lines, streets, site, off_ramp, root, ramp_ends)
    return index


def gazetteer(key, leaves, named_lines, streets, site, off_ramp, root, ramp_ends):
    """Add source-backed geometry to the existing places; never turn a tile centre into a route end.

    OSM way 5669370 is the northbound off-ramp, independent of easement array ordering.
    Surveyed facilities retain their surveyed anchor when no access point is recorded.
    """
    paths = defaultdict(list)
    for way in streets:
        if way.get("name") and way["kind"] in PATH_KINDS:
            paths[way["name"]].append(way["pts"])
    out = []
    represented_paths = set()
    for leaf in leaves:
        if leaf["kind"] == "ramp":
            continue
        path_name = next((name for name in paths if leaf["label"] == name or leaf["label"].startswith(name + " at W ")), None)
        if path_name and path_name in represented_paths:
            continue
        f = {k: leaf[k] for k in ("id", "label", "kind", "aka", "x", "y")}
        if path_name:
            represented_paths.add(path_name)
            f["label"] = path_name
            f["aka"] = name_variants(path_name)[1:]
            f["id"] = "osm-way:" + str(min(w["id"] for w in streets if w.get("name") == path_name and w["kind"] in PATH_KINDS))
        f.update(geometry="point", source="voice-index:" + leaf["id"])
        name = full_street(leaf["street"]) if "street" in leaf else leaf["label"]
        parts = paths[path_name] if path_name else named_lines.get(name)
        if parts:
            f.update(geometry="line", parts=parts, source="map-lines:" + (path_name or name))
        else:
            area = next((a for a in site["features"] if a.get("name") == name and a.get("ring")), None)
            if area:
                f.update(geometry="area", parts=[area["ring"]], source="site:" + str(area.get("id", name)))
        out.append(f)
    if off_ramp:
        # The source ends remain meaningful even if the board crops either one.
        # Only in-board points become navigable leaves above.
        north, south = ramp_ends
        top = {"x": round(north[0], 1), "y": round(north[1], 1)}
        bottom = {"x": round(south[0], 1), "y": round(south[1], 1)}
        out.append({"id": "osm-way:5669370", "label": "Exit 12N off-ramp", "kind": "ramp",
                    "aka": ["Exit 12N", "exit 12", "ramp", "off ramp", "exit ramp", "the off-ramp"],
                    "source": "streets.json:way/5669370", "geometry": "line", "parts": [off_ramp["pts"]],
                    "x": bottom["x"], "y": bottom["y"],
                    "ends": {"top": [top["x"], top["y"]], "end": [top["x"], top["y"]],
                             "bottom": [bottom["x"], bottom["y"]], "start": [bottom["x"], bottom["y"]]}})
    sample = elevation_sampler(key, root)
    for f in out:
        if f.get("parts"):
            f["elevations"] = [[sample(*p) for p in part] for part in f["parts"]]
    return out


def elevation_sampler(key, root):
    """Nearest DEM sample, or null outside coverage/no-data. All coordinates use this area's origin."""
    from measure_in_local_metres import lon_lat_of
    meta = read(data("10-fetch-the-ground", key, "heights.json", root))
    raw = data("10-fetch-the-ground", key, meta["int16"]["file"] + ".gz", root)
    values = array.array("h", gzip.decompress(raw.read_bytes()))
    if sys.byteorder != "little":
        values.byteswap()
    west, south, east, north = meta["bbox"]
    origin = (meta["origin"]["lat"], meta["origin"]["lon"])
    def sample(x, y):
        lon, lat = lon_lat_of(x, y, origin)
        col = round((lon - west) / meta["cellLonDeg"] - 0.5)
        row = round((north - lat) / meta["cellLatDeg"] - 0.5)
        if not (0 <= col < meta["width"] and 0 <= row < meta["height"]):
            return None
        value = values[row * meta["width"] + col]
        return None if value == meta["int16"]["noData"] else round(value * meta["int16"]["scale"] + meta["int16"]["offset"], 2)
    return sample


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
