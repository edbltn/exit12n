# Build the street furniture the proposals stand on the map as: clean low-poly glTFs, one
# function per model, in Blender's background mode, so every model can be rebuilt and changed
# by editing numbers here rather than by hand in a modelling program.
#
#   blender -b --factory-startup --python 35-model-the-furniture/10-build-the-models.py -- \
#     --out 40-vote-on-proposals/models [--only bench,cone]
#
# Each model is built in metres in Blender's frame (x along, y across, z up; the side people use
# faces +y, which the preset pictures look at), moved so its footprint's centre is the origin and
# it stands on z = 0, and written Y up. One material, its colours flat per face as a vertex
# colour attribute from the muted palette below (no textures), so the viewer's matte copy keeps
# them. Budget per file: under 40 KB.
import argparse
import importlib
import json
import math
import random
import sys
from pathlib import Path

# Blender's own modules, there only when this runs inside Blender
bpy = importlib.import_module("bpy")
bmesh = importlib.import_module("bmesh")
Matrix = importlib.import_module("mathutils").Matrix
Vector = importlib.import_module("mathutils").Vector

# The palette: an architect's model, materials by value more than by hue (cf. 20-show-the-ground/38-choose-the-palette.ts).
WOOD = "#b48f6a"
WOOD_DARK = "#8f7058"
METAL = "#4c5054"
METAL_MID = "#6f7478"
STEEL = "#9a9ea0"
CONCRETE = "#cbc5b9"
CONCRETE_DARK = "#aaa498"
WHITE = "#ebe8e1"
GLASS = "#bfd0d6"
GLASS_DARK = "#7f9099"
DARK = "#393c3f"
SAGE = "#8d9d76"
SAGE_DARK = "#71825f"
SAGE_LIGHT = "#a6b48c"
SOIL = "#6b5a4b"
CORTEN = "#9c6f55"
TERRACOTTA = "#c27b62"
CANVAS = "#e8e1d2"
ORANGE = "#d9844c"
AMBER = "#d8a64f"
RED = "#b3554b"
GREEN = "#6fa58a"
BLUE = "#3f71a9"
TEAL = "#3e6b73"
BISTRO = "#6f7d6b"
FRAME = "#6c7e84"
LIGHT = "#f2ead6"
WARM = "#d9b48a"
WARM_LIGHT = "#e6c9a3"
BULB = "#f1d69b"


def srgb(hexstr: str) -> tuple[float, float, float, float]:
    """A hex colour as sRGB floats (a byte colour attribute is stored in sRGB; the exporter makes it linear)."""
    return (int(hexstr[1:3], 16) / 255, int(hexstr[3:5], 16) / 255, int(hexstr[5:7], 16) / 255, 1.0)


def rot(rx=0.0, ry=0.0, rz=0.0) -> "Matrix":
    """A rotation from degrees about x, then y, then z."""
    return (Matrix.Rotation(math.radians(rz), 4, "Z") @ Matrix.Rotation(math.radians(ry), 4, "Y")
            @ Matrix.Rotation(math.radians(rx), 4, "X"))


class Model:
    """One model's faces, each with its colour, gathered before they become one mesh."""

    def __init__(self, name: str):
        self.name = name
        self.verts: list[Vector] = []
        self.faces: list[tuple[list[int], str, bool]] = []

    def add(self, verts, faces, colour: str, m: "Matrix", smooth=False) -> None:
        base = len(self.verts)
        self.verts += [m @ Vector(v) for v in verts]
        self.faces += [([base + i for i in f], colour, smooth) for f in faces]

    def box(self, size, at, colour: str, r: "Matrix | None" = None) -> None:
        """A box of size (x, y, z) centred at `at`, turned by `r` about its centre."""
        x, y, z = (s / 2 for s in size)
        v = [(-x, -y, -z), (x, -y, -z), (x, y, -z), (-x, y, -z), (-x, -y, z), (x, -y, z), (x, y, z), (-x, y, z)]
        f = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
        self.add(v, f, colour, Matrix.Translation(at) @ (r or Matrix()))

    def cylinder(self, r0: float, r1: float, h: float, n: int, at, colour: str, r: "Matrix | None" = None,
                 caps=(True, True), top_colour: str | None = None) -> None:
        """A cylinder or frustum along z from `at` (its base centre), radius r0 at the base and r1 at the top."""
        ring = lambda rad, z: [(rad * math.cos(2 * math.pi * i / n), rad * math.sin(2 * math.pi * i / n), z) for i in range(n)]
        top = r1 > 1e-6
        v = ring(r0, 0) + (ring(r1, h) if top else [(0, 0, h)])
        sides = [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)] if top else [(i, (i + 1) % n, n) for i in range(n)]
        m = Matrix.Translation(at) @ (r or Matrix())
        self.add(v, sides, colour, m)
        if caps[0]:
            self.add(v[:n], [tuple(reversed(range(n)))], colour, m)
        if caps[1] and top:
            self.add(v[n:], [tuple(range(n))], top_colour or colour, m)

    def ring(self, radius: float, tube: float, n: int, at, colour: str, r: "Matrix | None" = None) -> None:
        """An open ring (a wheel's tyre) in the x-y plane about `at`, turned by `r`: n straight bars round it."""
        m = Matrix.Translation(at) @ (r or Matrix())
        pts = [m @ Vector((radius * math.cos(2 * math.pi * i / n), radius * math.sin(2 * math.pi * i / n), 0)) for i in range(n + 1)]
        for a, b in zip(pts, pts[1:]):
            self.rod(a, b, tube, 4, colour)

    def rod(self, a, b, radius: float, n: int, colour: str) -> None:
        """A round bar from point a to point b."""
        a, b = Vector(a), Vector(b)
        d = b - a
        q = Vector((0, 0, 1)).rotation_difference(d.normalized()).to_matrix().to_4x4()
        self.cylinder(radius, radius, d.length, n, a, colour, q, caps=(False, False))

    def prism(self, profile, width: float, colour: str, at=(0, 0, 0), axis="x", side_colours=None) -> None:
        """A 2D profile (in the plane across `axis`) extruded `width` along it, centred on `at`. The profile is
        (y, z) for an x axis and (x, z) for a y axis, given counter-clockwise when seen from +axis."""
        n = len(profile)
        if axis == "x":
            v = [(-width / 2, p, q) for p, q in profile] + [(width / 2, p, q) for p, q in profile]
        else:
            v = [(p, width / 2, q) for p, q in profile] + [(p, -width / 2, q) for p, q in profile]
        m = Matrix.Translation(at)
        self.add(v, [tuple(reversed(range(n))), tuple(range(n, 2 * n))], colour, m)
        for i in range(n):
            j = (i + 1) % n
            self.add(v, [(i, j, n + j, n + i)], (side_colours or {}).get(i, colour), m)

    def plate(self, outline, z0: float, z1: float, colour: str, top_colour: str | None = None) -> None:
        """A convex outline in the x-y plane (counter-clockwise from above) extruded up from z0 to z1."""
        n = len(outline)
        v = [(x, y, z0) for x, y in outline] + [(x, y, z1) for x, y in outline]
        self.add(v, [tuple(reversed(range(n)))], colour, Matrix())
        self.add(v, [tuple(range(n, 2 * n))], top_colour or colour, Matrix())
        self.add(v, [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)], colour, Matrix())

    def blob(self, radius: float, at, colour: str, squash=1.0, seed=0) -> None:
        """A lumpy low-poly ball (an icosphere, its points pushed in and out a little, smooth-shaded): a plant's mass."""
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=2, radius=radius)
        rng = random.Random(seed)
        verts = [(v.co.x * rng.uniform(0.88, 1.1), v.co.y * rng.uniform(0.88, 1.1), v.co.z * squash * rng.uniform(0.9, 1.08)) for v in bm.verts]
        faces = [tuple(v.index for v in f.verts) for f in bm.faces]
        bm.free()
        self.add(verts, faces, colour, Matrix.Translation(at), smooth=True)


# ── the models ───────────────────────────────────────────────────────────
def bench() -> Model:
    """A park bench 1.8 m long: four seat slats and three back slats of timber on two charcoal side frames."""
    m = Model("bench")
    for i, y in enumerate((-0.2, -0.07, 0.06, 0.19)):
        m.box((1.8, 0.11, 0.035), (0, y, 0.44), WOOD)
    for z, y in ((0.58, -0.27), (0.7, -0.3), (0.82, -0.33)):
        m.box((1.8, 0.09, 0.03), (0, y, z), WOOD, rot(rx=-15))
    for x in (-0.72, 0.72):
        m.box((0.05, 0.05, 0.42), (x, 0.2, 0.21), METAL)           # front leg
        m.box((0.05, 0.05, 0.42), (x, -0.22, 0.21), METAL)         # back leg
        m.box((0.05, 0.5, 0.04), (x, -0.01, 0.405), METAL)         # seat rail
        m.box((0.05, 0.05, 0.46), (x, -0.27, 0.64), METAL, rot(rx=-15))  # back upright
    return m


def seating_set() -> Model:
    """A café set: a round table on a pedestal and two bistro chairs facing across it."""
    m = Model("seating-set")
    m.cylinder(0.4, 0.4, 0.03, 16, (0, 0, 0.71), CONCRETE)
    m.cylinder(0.035, 0.035, 0.71, 8, (0, 0, 0), METAL, caps=(False, False))
    m.cylinder(0.24, 0.2, 0.03, 12, (0, 0, 0), METAL)
    for side in (-1, 1):
        y0 = side * 0.62
        m.box((0.42, 0.42, 0.03), (0, y0, 0.45), BISTRO)
        for dx in (-0.18, 0.18):
            for dy in (-0.18, 0.18):
                m.box((0.025, 0.025, 0.44), (dx, y0 + dy, 0.22), BISTRO)
        yb = y0 + side * 0.2
        for dx in (-0.18, 0.18):
            m.box((0.025, 0.025, 0.42), (dx, yb + side * 0.02, 0.67), BISTRO, rot(rx=side * 8))
        for z in (0.68, 0.82):
            m.box((0.4, 0.025, 0.06), (0, yb + side * 0.03, z), BISTRO, rot(rx=side * 8))
    return m


def food_truck() -> Model:
    """A box truck 6.5 m long: a terracotta cab, an off-white box with a service hatch, a counter and a striped
    awning on the +y side, and six wheels."""
    m = Model("food-truck")
    # cab, with its windscreen raked back (profile in x-z, extruded across y)
    cab = [(1.3, 0.55), (3.25, 0.55), (3.25, 1.5), (2.95, 2.45), (1.3, 2.45)]
    m.prism(cab, 2.2, TERRACOTTA, axis="y", side_colours={2: GLASS_DARK})
    m.box((0.5, 2.24, 0.5), (2.35, 0, 2.05), GLASS_DARK)            # side windows
    m.box((0.08, 2.3, 0.22), (3.27, 0, 0.62), DARK)                  # bumper
    for y in (-0.85, 0.85):
        m.box((0.04, 0.24, 0.12), (3.27, y, 1.0), LIGHT)            # headlights
    # the box body
    m.box((4.6, 2.3, 2.45), (-1.0, 0, 0.6 + 2.45 / 2), WHITE)
    m.box((4.62, 2.32, 0.18), (-1.0, 0, 0.82), TERRACOTTA)          # a band round the bottom
    m.box((0.9, 0.7, 0.18), (-1.6, 0, 3.14), STEEL)                  # roof vent
    m.box((6.2, 1.8, 0.3), (0.0, 0, 0.45), DARK)                     # chassis
    # the service hatch: the opening, the counter and the menu board
    m.box((2.8, 0.04, 1.0), (-1.2, 1.15, 1.85), DARK)
    m.box((2.9, 0.34, 0.05), (-1.2, 1.3, 1.33), STEEL)
    m.box((0.8, 0.03, 0.6), (0.65, 1.165, 1.95), DARK)
    # the awning over the hatch, striped, leaning out and down
    for i in range(6):
        w = 3.2 / 6
        m.box((w, 1.05, 0.03), (-1.2 - 1.6 + w * (i + 0.5), 1.62, 2.88), TERRACOTTA if i % 2 == 0 else CANVAS, rot(rx=12))
    # wheels: a pair at the front, two pairs at the back
    for x in (2.35, -1.75, -2.65):
        for y in (-1.02, 1.02):
            m.cylinder(0.45, 0.45, 0.28, 10, (x, y - 0.14, 0.45), DARK, rot(rx=-90))
            m.cylinder(0.2, 0.2, 0.29, 8, (x, y - 0.145, 0.45), STEEL, rot(rx=-90))
    return m


def planter() -> Model:
    """A rectangular corten planter with a lipped rim, soil, and a mass of shrubs."""
    m = Model("planter")
    m.box((1.2, 0.55, 0.45), (0, 0, 0.225), CORTEN)
    m.box((1.26, 0.61, 0.05), (0, 0, 0.47), CORTEN)
    m.box((1.14, 0.49, 0.02), (0, 0, 0.485), SOIL)
    for i, (x, y, r, c) in enumerate(((-0.4, 0.06, 0.22, SAGE), (-0.14, -0.08, 0.26, SAGE_DARK), (0.14, 0.08, 0.27, SAGE),
                                      (0.4, -0.05, 0.21, SAGE_LIGHT))):
        m.blob(r, (x, y, 0.49 + r * 0.55), c, squash=0.8, seed=i + 1)
    return m


def lamp() -> Model:
    """A modern street lamp 7 m tall: a tapered pole on a plinth, one slim arm, a flat luminaire."""
    m = Model("lamp")
    m.box((0.32, 0.32, 0.12), (0, 0, 0.06), CONCRETE_DARK)
    m.cylinder(0.075, 0.05, 6.9, 8, (0, 0, 0.1), METAL)
    m.box((1.7, 0.07, 0.07), (0.82, 0, 6.88), METAL, rot(ry=-4))
    m.box((0.72, 0.28, 0.08), (1.75, 0, 6.92), METAL)
    m.box((0.64, 0.22, 0.012), (1.75, 0, 6.875), LIGHT)
    return m


def bus_shelter() -> Model:
    """A bus shelter 4 m long: a glass box open to +y on four posts under a flat roof, an advert panel at one
    end, a glass screen at the other, and a bench along the back."""
    m = Model("bus-shelter")
    m.box((4.2, 1.7, 0.05), (0, 0, 0.025), CONCRETE)
    for x in (-1.95, 1.95):
        for y in (-0.7, 0.7):
            m.box((0.08, 0.08, 2.4), (x, y, 1.25), METAL)
    m.box((4.3, 1.8, 0.12), (0, 0, 2.5), METAL_MID)
    m.box((3.82, 0.03, 1.95), (0, -0.7, 1.22), GLASS)
    m.box((3.9, 0.06, 0.06), (0, -0.7, 2.23), METAL)
    m.box((0.12, 1.25, 1.8), (1.95, -0.05, 1.1), WHITE)            # advert panel
    m.box((0.14, 1.15, 1.7), (1.95, -0.05, 1.1), "#d9d2c3")
    m.box((0.03, 0.95, 1.95), (-1.95, -0.2, 1.22), GLASS)            # end screen
    m.box((2.2, 0.36, 0.05), (-0.3, -0.45, 0.46), WOOD)              # bench
    for x in (-1.25, 0.65):
        m.box((0.05, 0.3, 0.44), (x, -0.47, 0.22), METAL)
    return m


def bike_rack() -> Model:
    """Three inverted-U bike racks 0.9 m apart, galvanised steel."""
    m = Model("bike-rack")
    r, h, w = 0.025, 0.62, 0.3
    for x in (-0.9, 0, 0.9):
        pts = [(x, -w, 0), (x, -w, h)] + [(x, -w * math.cos(a), h + w * math.sin(a)) for a in (math.pi * k / 6 for k in range(1, 6))] + [(x, w, h), (x, w, 0)]
        for a, b in zip(pts, pts[1:]):
            m.rod(a, b, r, 6, STEEL)
    return m


def bike_dock() -> Model:
    """A bike-share dock 7.5 m long: a base plate, a kiosk at one end, seven docks and five blue bikes in them."""
    m = Model("bike-dock")
    m.box((7.5, 0.55, 0.06), (0, 0, 0.03), METAL_MID)
    m.box((0.55, 0.42, 1.9), (-3.4, 0, 0.95), BLUE)                 # kiosk
    m.box((0.4, 0.02, 0.5), (-3.4, 0.22, 1.35), DARK)                # its screen
    m.box((0.6, 0.48, 0.06), (-3.4, 0, 1.92), METAL)
    for i in range(7):
        x = -2.55 + i * 0.9
        m.box((0.14, 0.22, 0.75), (x, 0, 0.4), METAL)                # dock post
        m.box((0.16, 0.24, 0.05), (x, 0.0, 0.79), BLUE)
        if i in (1, 4):
            continue
        # a bike: front wheel in the dock, along +y
        for y in (0.35, 1.4):
            m.ring(0.31, 0.025, 10, (x, y, 0.33), DARK, rot(ry=90))
        m.rod((x, 1.4, 0.33), (x, 0.95, 0.8), 0.03, 4, BLUE)         # seat tube
        m.rod((x, 0.95, 0.8), (x, 0.45, 0.85), 0.03, 4, BLUE)        # top tube
        m.rod((x, 1.4, 0.33), (x, 0.42, 0.75), 0.035, 4, BLUE)       # down tube
        m.rod((x, 0.35, 0.33), (x, 0.45, 0.95), 0.025, 4, BLUE)      # fork
        m.box((0.42, 0.04, 0.04), (x, 0.45, 0.98), DARK)             # handlebar
        m.box((0.1, 0.22, 0.05), (x, 0.95, 0.84), DARK)              # saddle
        m.box((0.32, 0.22, 0.12), (x, 0.3, 0.86), BLUE)              # basket
    return m


def ping_pong() -> Model:
    """An outdoor table-tennis table, 2.74 × 1.525 m: a teal top with white lines and a net, on two concrete
    pedestals."""
    m = Model("ping-pong")
    m.box((2.74, 1.525, 0.04), (0, 0, 0.74), TEAL)
    for y in (-0.75, 0.75):
        m.box((2.74, 0.025, 0.004), (0, y, 0.762), WHITE)
    for x in (-1.355, 1.355):
        m.box((0.025, 1.525, 0.004), (x, 0, 0.762), WHITE)
    m.box((2.74, 0.006, 0.004), (0, 0, 0.762), WHITE)
    m.box((0.02, 1.7, 0.15), (0, 0, 0.835), WHITE)                   # net
    for y in (-0.86, 0.86):
        m.box((0.04, 0.04, 0.18), (0, y, 0.81), METAL)
    for x in (-0.85, 0.85):
        m.box((0.3, 1.1, 0.72), (x, 0, 0.36), CONCRETE)
    return m


def quarter_pipe() -> Model:
    """A concrete quarter pipe 2.4 m wide and 1.2 m high, rising toward -y, with a deck and a steel coping."""
    m = Model("quarter-pipe")
    R, H, deck = 1.6, 1.2, 0.5
    top = math.acos(1 - H / R)
    curve = [(R * math.sin(top * k / 8), R - R * math.cos(top * k / 8)) for k in range(9)]
    ytop = curve[-1][0]
    # the profile in (y, z), the ramp rising toward -y so its face looks at +y
    profile = [(-y, z) for y, z in curve] + [(-(ytop + deck), H), (-(ytop + deck), 0)]
    profile.reverse()
    m.prism(profile, 2.4, CONCRETE)
    m.rod((-1.2, -ytop, H), (1.2, -ytop, H), 0.035, 6, STEEL)
    return m


def skate_ledge() -> Model:
    """A concrete ledge 3 m long, 0.45 m high, with a steel angle on its top edges."""
    m = Model("skate-ledge")
    m.box((3.0, 0.55, 0.45), (0, 0, 0.225), CONCRETE_DARK)
    for y in (-0.27, 0.27):
        m.box((3.0, 0.04, 0.04), (0, y, 0.44), STEEL)
    return m


def skate_rail() -> Model:
    """A round grind rail 3 m long, 0.35 m up on two posts with base plates."""
    m = Model("skate-rail")
    m.rod((-1.5, 0, 0.35), (1.5, 0, 0.35), 0.03, 8, METAL_MID)
    for x in (-1.15, 1.15):
        m.rod((x, 0, 0.0), (x, 0, 0.35), 0.035, 6, METAL_MID)
        m.box((0.3, 0.25, 0.012), (x, 0, 0.006), METAL)
    return m


def playground() -> Model:
    """A playground set: a two-seat swing on A-frames, and a tower with a roof, a ladder and a slide."""
    m = Model("playground")
    top = 2.4
    for x in (-3.2, -0.4):
        for y in (-0.9, 0.9):
            m.rod((x, y, 0), (x, 0, top), 0.05, 6, FRAME)
    m.rod((-3.3, 0, top), (-0.3, 0, top), 0.05, 6, FRAME)
    for x in (-2.4, -1.2):
        for dx in (-0.2, 0.2):
            m.rod((x + dx, 0, top), (x + dx, 0, 0.47), 0.012, 3, METAL)
        m.box((0.5, 0.2, 0.04), (x, 0, 0.45), DARK)
    # the tower: four posts, a deck at 1.2 m, guard rails, a pitched roof
    for x in (1.0, 2.0):
        for y in (-0.5, 0.5):
            m.box((0.09, 0.09, 2.1), (x, y, 1.05), FRAME)
    m.box((1.1, 1.1, 0.06), (1.5, 0, 1.2), WOOD)
    m.box((1.0, 0.04, 0.5), (1.5, -0.5, 1.5), WOOD)
    m.prism([(-0.7, 2.1), (0.7, 2.1), (0.0, 2.65)], 1.3, TERRACOTTA, at=(1.5, 0, 0))
    # the ladder up the -x side
    for y in (-0.25, 0.25):
        m.rod((0.3, y, 0), (1.0, y, 1.25), 0.03, 4, FRAME)
    for k in range(1, 5):
        t = k / 5
        m.rod((0.3 + 0.7 * t, -0.25, 1.25 * t), (0.3 + 0.7 * t, 0.25, 1.25 * t), 0.02, 4, FRAME)
    # the slide down the +x side, with a run-out at the bottom
    run, drop = 2.2, 0.95
    ang = math.degrees(math.atan2(drop, run))
    length = math.hypot(run, drop)
    cx, cz = 2.0 + run / 2, 1.2 - drop / 2
    m.box((length, 0.5, 0.03), (cx, 0, cz), AMBER, rot(ry=ang))
    for y in (-0.25, 0.25):
        m.box((length, 0.03, 0.18), (cx, y, cz + 0.08), AMBER, rot(ry=ang))
    m.box((0.5, 0.5, 0.03), (2.0 + run + 0.25, 0, 0.25), AMBER)
    m.box((0.08, 0.4, 0.25), (2.0 + run + 0.25, 0, 0.12), FRAME)
    return m


def picnic_table() -> Model:
    """A timber picnic table 1.8 m long with its two benches joined to splayed legs."""
    m = Model("picnic-table")
    for y in (-0.25, 0, 0.25):
        m.box((1.8, 0.23, 0.045), (0, y, 0.75), WOOD)
    for y in (-0.62, 0.62):
        m.box((1.8, 0.26, 0.045), (0, y, 0.44), WOOD)
    for x in (-0.62, 0.62):
        for side in (-1, 1):
            m.box((0.06, 0.09, 0.86), (x, side * 0.3, 0.37), WOOD_DARK, rot(rx=side * 28))
        m.box((0.06, 1.5, 0.08), (x, 0, 0.38), WOOD_DARK)
        m.box((0.06, 0.7, 0.06), (x, 0, 0.7), WOOD_DARK)
    return m


def market_stall() -> Model:
    """A market stall 2.6 m wide: a timber counter facing +y with crates of produce, four poles and a striped
    gable canopy."""
    m = Model("market-stall")
    m.box((2.4, 0.7, 0.85), (0, 0.35, 0.425), WOOD)
    for i, c in enumerate((RED, AMBER, SAGE, ORANGE)):
        x = -0.85 + i * 0.57
        m.box((0.48, 0.38, 0.14), (x, 0.38, 0.92), WOOD_DARK)
        m.box((0.42, 0.32, 0.04), (x, 0.38, 1.0), c)
    for x in (-1.25, 1.25):
        for y in (-0.75, 0.75):
            m.cylinder(0.03, 0.03, 2.2, 6, (x, y, 0), METAL, caps=(False, False))
    w = 2.8 / 6
    for i in range(6):
        m.prism([(-1.0, 2.15), (1.0, 2.15), (0.0, 2.6)], w, TERRACOTTA if i % 2 == 0 else CANVAS, at=(-1.4 + w * (i + 0.5), 0, 0))
    return m


def trash_can() -> Model:
    """A litter bin 0.9 m tall: a dark green-grey drum with a rim and a dark mouth."""
    m = Model("trash-can")
    m.cylinder(0.28, 0.3, 0.86, 10, (0, 0, 0), "#55615b")
    m.cylinder(0.32, 0.32, 0.05, 10, (0, 0, 0.84), METAL, top_colour=METAL)
    m.cylinder(0.24, 0.24, 0.01, 10, (0, 0, 0.89), DARK, caps=(False, True))
    return m


def bollard() -> Model:
    """A steel bollard 0.9 m tall with a pale reflective band and a domed cap."""
    m = Model("bollard")
    m.cylinder(0.1, 0.1, 0.72, 8, (0, 0, 0), METAL, caps=(False, False))
    m.cylinder(0.102, 0.102, 0.07, 8, (0, 0, 0.72), WHITE, caps=(False, False))
    m.cylinder(0.1, 0.1, 0.08, 8, (0, 0, 0.79), METAL, caps=(False, False))
    m.cylinder(0.1, 0.0, 0.05, 8, (0, 0, 0.87), METAL)
    return m


def parasol() -> Model:
    """A café parasol 2.6 m tall: a weighted base, a pole and an eight-panel canopy 2.6 m across."""
    m = Model("parasol")
    m.cylinder(0.26, 0.24, 0.08, 10, (0, 0, 0), CONCRETE_DARK)
    m.cylinder(0.025, 0.025, 2.5, 6, (0, 0, 0.08), WHITE, caps=(False, False))
    n, rad, rim, apex = 8, 1.3, 2.1, 2.55
    for i in range(n):
        a0, a1 = 2 * math.pi * i / n, 2 * math.pi * (i + 1) / n
        p0 = (rad * math.cos(a0), rad * math.sin(a0), rim)
        p1 = (rad * math.cos(a1), rad * math.sin(a1), rim)
        c = CANVAS if i % 2 == 0 else "#d9cfbd"
        m.add([p0, p1, (0, 0, apex)], [(0, 1, 2)], c, Matrix())
        m.add([p0, p1, (0, 0, rim + 0.08)], [(1, 0, 2)], c, Matrix())  # its underside
    m.cylinder(0.03, 0.0, 0.1, 6, (0, 0, apex - 0.02), WHITE)
    return m


def cone() -> Model:
    """A traffic cone 0.7 m tall on a square base, with a white band."""
    m = Model("cone")
    m.box((0.4, 0.4, 0.03), (0, 0, 0.015), "#b96d3f")
    m.cylinder(0.17, 0.12, 0.3, 8, (0, 0, 0.03), ORANGE, caps=(False, False))
    m.cylinder(0.12, 0.08, 0.15, 8, (0, 0, 0.33), WHITE, caps=(False, False))
    m.cylinder(0.08, 0.025, 0.22, 8, (0, 0, 0.48), ORANGE)
    return m


def barrier() -> Model:
    """A construction barricade 1.2 m long: two striped boards on splayed A-frame legs."""
    m = Model("barrier")
    for x in (-0.5, 0.5):
        for side in (-1, 1):
            m.box((0.05, 0.04, 1.05), (x, side * 0.12, 0.5), METAL_MID, rot(rx=side * 13))
    for z in (0.6, 0.88):
        for i in range(6):
            m.box((0.2, 0.03, 0.18), (-0.5 + i * 0.2, 0.04, z), ORANGE if i % 2 == 0 else WHITE)
    return m


def traffic_light() -> Model:
    """A traffic signal 4 m tall: a pole on a base, a three-lamp head with visors facing +y, and a pedestrian head."""
    m = Model("traffic-light")
    m.cylinder(0.14, 0.12, 0.3, 8, (0, 0, 0), METAL)
    m.cylinder(0.065, 0.065, 3.7, 8, (0, 0, 0.3), METAL, caps=(False, True))
    m.box((0.36, 0.26, 1.0), (0, 0.2, 3.4), DARK)
    for z, c in ((3.72, RED), (3.4, AMBER), (3.08, GREEN)):
        m.cylinder(0.1, 0.1, 0.03, 10, (0, 0.33, z), c, rot(rx=-90))
        m.box((0.26, 0.14, 0.03), (0, 0.4, z + 0.13), DARK)
    m.box((0.32, 0.22, 0.36), (0, 0.17, 2.3), DARK)
    m.box((0.24, 0.02, 0.28), (0, 0.285, 2.3), "#e3c9a6")
    return m


# ── the parkitecture of 2026-11-01 (NYC Parks' standard amenities; see 40-vote-on-proposals/parkitecture-research.md) ──
def ring_trek() -> Model:
    """Overhead rings ("monkey rings"): two A-frame ends 5 m apart under a top beam 2.3 m up, eight rings hanging
    from short chains, on steel posts."""
    m = Model("ring-trek")
    top = 2.3
    for x in (-2.4, 2.4):
        for y in (-0.55, 0.55):
            m.rod((x, y, 0), (x, 0, top), 0.045, 6, FRAME)
        m.rod((x, -0.55, 1.0), (x, 0.55, 1.0), 0.03, 4, FRAME)       # a brace
    m.rod((-2.5, 0, top), (2.5, 0, top), 0.045, 6, FRAME)
    for i in range(8):
        x = -2.1 + i * 0.6
        m.rod((x, 0, top), (x, 0, top - 0.3), 0.012, 3, METAL)
        m.ring(0.11, 0.016, 8, (x, 0, top - 0.42), AMBER, rot(rx=90))
    return m


def fitness_rig() -> Model:
    """An adult fitness station 6 m long: pull-up bars at three heights, parallel dip bars, a sit-up bench and
    a step box, all steel on posts."""
    m = Model("fitness-rig")
    # pull-up bars: four posts, three bars stepping down
    for x, h in ((-2.7, 2.4), (-1.7, 2.1), (-0.7, 1.8)):
        for y in (-0.5, 0.5):
            m.rod((x, y, 0), (x, y, h), 0.045, 6, FRAME)
        m.rod((x, -0.5, h), (x, 0.5, h), 0.025, 6, METAL)
    m.rod((-2.7, -0.5, 2.4), (-0.7, -0.5, 1.8), 0.025, 4, FRAME)
    m.rod((-2.7, 0.5, 2.4), (-0.7, 0.5, 1.8), 0.025, 4, FRAME)
    # parallel bars 1.4 m long, 1.3 m up
    for y in (-0.25, 0.25):
        for x in (0.3, 1.7):
            m.rod((x, y, 0), (x, y, 1.3), 0.035, 6, FRAME)
        m.rod((0.2, y, 1.3), (1.8, y, 1.3), 0.025, 6, METAL)
    # a sit-up bench, tilted, and a step box
    m.box((1.4, 0.35, 0.05), (2.5, -0.5, 0.45), WOOD, rot(ry=-15))
    m.box((0.06, 0.3, 0.6), (3.1, -0.5, 0.3), FRAME)
    m.box((0.06, 0.3, 0.25), (1.95, -0.5, 0.12), FRAME)
    m.box((0.6, 0.6, 0.45), (2.6, 0.55, 0.225), CONCRETE_DARK)
    return m


def boulder() -> Model:
    """A climbing boulder 2.6 m across and 2.2 m high: a lumpy ball with a flat foot and a few coloured holds."""
    m = Model("boulder")
    m.blob(1.3, (0, 0, 1.0), "#8e8a82", squash=0.85, seed=7)
    rng = random.Random(3)
    for i in range(12):
        a = rng.uniform(0, 2 * math.pi)
        r, z = 1.2 * rng.uniform(0.9, 1.0), rng.uniform(0.4, 1.7)
        m.box((0.12, 0.12, 0.1), (r * math.cos(a), r * math.sin(a), z), (TERRACOTTA, AMBER, TEAL)[i % 3])
    return m


def chess_table() -> Model:
    """A concrete game table 0.8 m square with a chequered top and two stools facing across it."""
    m = Model("chess-table")
    m.cylinder(0.12, 0.12, 0.7, 8, (0, 0, 0), CONCRETE)
    m.box((0.8, 0.8, 0.06), (0, 0, 0.73), CONCRETE)
    for i in range(8):
        for j in range(8):
            if (i + j) % 2 == 0:
                m.box((0.07, 0.07, 0.004), (-0.245 + i * 0.07, -0.245 + j * 0.07, 0.762), DARK)
    for y in (-0.65, 0.65):
        m.cylinder(0.08, 0.08, 0.42, 8, (0, y, 0), CONCRETE)
        m.cylinder(0.18, 0.18, 0.04, 10, (0, y, 0.42), CONCRETE)
    return m


def raised_bed() -> Model:
    """A GreenThumb raised bed 1.2 x 2.4 m of timber, 0.6 m high, full of soil and leafy plants."""
    m = Model("raised-bed")
    for y in (-0.57, 0.57):
        m.box((2.4, 0.06, 0.6), (0, y, 0.3), WOOD)
    for x in (-1.17, 1.17):
        m.box((0.06, 1.2, 0.6), (x, 0, 0.3), WOOD)
    m.box((2.3, 1.1, 0.02), (0, 0, 0.56), SOIL)
    for i, (x, y) in enumerate(((-0.8, -0.3), (-0.3, 0.3), (0.3, -0.25), (0.85, 0.3), (0.0, -0.05))):
        m.blob(0.26, (x, y, 0.72), (SAGE, SAGE_LIGHT, SAGE_DARK, GREEN)[i % 4], squash=0.8, seed=20 + i)
    return m


def grill() -> Model:
    """NYC Parks' pedestal barbecue grill: a steel post with a firebox 0.9 m up and a grate."""
    m = Model("grill")
    m.cylinder(0.06, 0.06, 0.8, 8, (0, 0, 0), METAL, caps=(False, False))
    m.box((0.6, 0.45, 0.22), (0, 0, 0.91), DARK)
    m.box((0.56, 0.41, 0.01), (0, 0, 1.025), METAL_MID)
    for i in range(6):
        m.box((0.56, 0.015, 0.012), (0, -0.17 + i * 0.07, 1.035), STEEL)
    return m


def kiosk() -> Model:
    """A cafe kiosk 3 m square: a timber box with a serving hatch and counter on +y, a striped awning and a
    shallow roof."""
    m = Model("kiosk")
    m.box((3.0, 3.0, 2.8), (0, 0, 1.4), WOOD_DARK)
    m.box((3.2, 3.2, 0.12), (0, 0, 2.86), METAL)
    m.box((2.0, 0.04, 1.0), (0, 1.5, 1.8), DARK)                     # the hatch
    m.box((2.2, 0.4, 0.06), (0, 1.68, 1.3), WOOD)                     # the counter
    m.box((0.7, 0.04, 1.9), (-1.0, -1.51, 0.95), DARK)                # a door at the back
    w = 2.6 / 6
    for i in range(6):
        m.box((w, 1.0, 0.03), (-1.3 + w * (i + 0.5), 1.95, 2.55), TERRACOTTA if i % 2 == 0 else CANVAS, rot(rx=12))
    return m


def repair_stand() -> Model:
    """A bike repair stand 1.5 m tall: a square post with two hanger arms, a hanging tool set and a pump."""
    m = Model("repair-stand")
    m.box((0.1, 0.1, 1.5), (0, 0, 0.75), METAL)
    m.box((0.36, 0.1, 0.04), (0, 0, 1.46), METAL)
    for x in (-0.14, 0.14):
        m.rod((x, 0, 1.44), (x, 0.28, 1.2), 0.012, 4, METAL)
    for i in range(5):
        m.rod((0.06, 0, 1.3 - i * 0.02), (0.06, 0, 0.9), 0.006, 3, STEEL)
    m.cylinder(0.025, 0.025, 1.0, 6, (-0.14, -0.1, 0), STEEL)        # the pump
    m.box((0.2, 0.03, 0.03), (-0.14, -0.1, 1.0), DARK)
    return m


def drinking_fountain() -> Model:
    """NYC Parks' cast-iron drinking fountain: a fluted pedestal with a bowl, a bubbler and a bottle filler."""
    m = Model("drinking-fountain")
    m.cylinder(0.22, 0.18, 0.1, 10, (0, 0, 0), METAL)
    m.cylinder(0.12, 0.1, 0.75, 10, (0, 0, 0.1), "#55615b")
    m.cylinder(0.2, 0.24, 0.12, 12, (0, 0, 0.85), "#55615b", top_colour=METAL_MID)
    m.cylinder(0.015, 0.015, 0.08, 6, (0.05, 0, 0.97), STEEL)
    m.box((0.08, 0.08, 0.3), (-0.2, 0, 0.95), "#55615b")               # the bottle filler
    return m


def wayfinding_sign() -> Model:
    """A park wayfinding sign: a dark green post with a panel 2.5 m tall and a pale map."""
    m = Model("wayfinding-sign")
    m.box((0.08, 0.08, 2.5), (0, 0, 1.25), "#3f5a47")
    m.box((0.6, 0.06, 1.3), (0, 0, 1.75), "#3f5a47")
    m.box((0.5, 0.012, 0.8), (0, 0.035, 1.85), LIGHT)
    m.box((0.5, 0.012, 0.25), (0, 0.035, 1.3), WHITE)
    return m


def comfort_station() -> Model:
    """NYC Parks' comfort station: a brick-and-block restroom 8 x 6 m with a pitched roof, two doors on +y, a
    clerestory band and a bench by the doors."""
    m = Model("comfort-station")
    m.box((8.0, 6.0, 3.0), (0, 0, 1.5), "#b7a493")
    m.box((8.1, 6.1, 0.35), (0, 0, 2.95), GLASS_DARK)                 # the clerestory band
    m.prism([(-3.3, 3.1), (3.3, 3.1), (0.0, 4.2)], 8.8, METAL_MID, at=(0, 0, 0), axis="x")
    for x in (-1.6, 1.6):
        m.box((0.9, 0.04, 2.1), (x, 3.01, 1.05), DARK)
    m.box((3.0, 0.5, 0.05), (0, 3.3, 0.45), WOOD)
    for x in (-1.3, 1.3):
        m.box((0.05, 0.4, 0.44), (x, 3.3, 0.22), METAL)
    return m


def swings() -> Model:
    """A two-bay swing set 6 m long on A-frames, 2.4 m high, with four belt seats on chains."""
    m = Model("swings")
    top = 2.4
    for x in (-3.0, 0.0, 3.0):
        for y in (-1.0, 1.0):
            m.rod((x, y, 0), (x, 0, top), 0.055, 6, FRAME)
    m.rod((-3.1, 0, top), (3.1, 0, top), 0.06, 6, FRAME)
    for x in (-2.2, -0.8, 0.8, 2.2):
        for dx in (-0.22, 0.22):
            m.rod((x + dx, 0, top), (x + dx, 0, 0.5), 0.012, 3, METAL)
        m.box((0.5, 0.2, 0.04), (x, 0, 0.48), DARK)
    return m


def pickleball_net() -> Model:
    """A pickleball net: 6.7 m between the posts, 0.91 m at the posts and 0.86 m at the centre, with a white band."""
    m = Model("pickleball-net")
    for x in (-3.35, 3.35):
        m.cylinder(0.04, 0.04, 0.95, 8, (x, 0, 0), METAL)
    m.box((6.7, 0.02, 0.78), (0, 0, 0.44), "#2b2f33")
    m.box((6.7, 0.03, 0.06), (0, 0, 0.86), WHITE)
    return m


def volleyball_net() -> Model:
    """A volleyball net: posts 9.5 m apart and 2.55 m tall, the net 1 m deep with its top at 2.43 m."""
    m = Model("volleyball-net")
    for x in (-4.75, 4.75):
        m.cylinder(0.05, 0.05, 2.55, 8, (x, 0, 0), METAL)
    m.box((8.6, 0.02, 0.94), (0, 0, 1.92), "#2b2f33")
    m.box((8.6, 0.03, 0.07), (0, 0, 2.42), WHITE)
    m.box((8.6, 0.03, 0.05), (0, 0, 1.46), WHITE)
    return m


def performance_stage() -> Model:
    """A bandshell in the NYC parks way (Naumburg, Summer on the Hudson): a timber deck 10 m wide and 0.6 m up with a
    bowed front and two steps, a quarter-sphere shell of pale concrete behind it whose warm inside is banded in nested
    arches, a white lip round its mouth, two speaker boxes, and a string of festoon bulbs between two posts at the
    front corners. It opens to +y."""
    m = Model("performance-stage")
    deck = 0.6
    # the deck: straight at the back and sides, bowed at the front (an arc through (+-5, 2) and (0, 3.2))
    rad, cy = 11.02, 3.2 - 11.02
    a0 = math.asin(5 / rad)
    front = [(rad * math.sin(a0 - 2 * a0 * k / 8), cy + rad * math.cos(a0 - 2 * a0 * k / 8)) for k in range(9)]
    m.plate([(-5, -4), (5, -4)] + front, 0, deck, WOOD_DARK, top_colour=WOOD)
    # two steps up at the front, 3 m wide: timber treads, dark risers
    m.prism([(2.9, 0), (3.9, 0), (3.9, 0.2), (3.55, 0.2), (3.55, 0.4), (2.9, 0.4)], 3.0, WOOD_DARK, at=(0, 0, 0),
            axis="x", side_colours={2: WOOD, 4: WOOD})
    # the shell: a quarter sphere, its pole at the back on the deck, its mouth an arch at y = mouth, a little taller
    # than round; rings of constant depth are the nested arches inside
    ri, ro, tall, mouth = 4.0, 4.15, 1.15, 0.15
    rings, around = 5, 10

    def at(r, i, j):
        b, a = (math.pi / 2) * j / rings, math.pi * i / around
        return (r * math.sin(b) * math.cos(a), mouth - r * math.cos(b), deck + tall * r * math.sin(b) * math.sin(a))

    for r, out in ((ro, True), (ri, False)):
        pole = at(r, 0, 0)
        for j in range(rings):
            colour = CONCRETE if out else (WARM if j % 2 else WARM_LIGHT)
            for i in range(around):
                if j == 0:
                    tri = [pole, at(r, i, 1), at(r, i + 1, 1)]
                    m.add(tri, [(0, 1, 2) if out else (0, 2, 1)], colour, Matrix())
                else:
                    quad = [at(r, i, j), at(r, i, j + 1), at(r, i + 1, j + 1), at(r, i + 1, j)]
                    m.add(quad, [(0, 3, 2, 1) if out else (0, 1, 2, 3)], colour, Matrix())
    # the shell's foot on the deck (unseen; it closes the solid so its faces turn the right way)
    for i in (0, around):
        for j in range(rings):
            m.add([at(ri, i, j), at(ro, i, j), at(ro, i, j + 1), at(ri, i, j + 1)], [(0, 1, 2, 3)], CONCRETE, Matrix())
    # the lip: a thin white band round the mouth, flaring a little out and forward
    lip_o, lip_y = 0.2, 0.14
    arch = [at(1, i, rings) for i in range(around + 1)]                  # unit arch points (x, mouth, z)
    for (x0, _, z0), (x1, _, z1) in zip(arch, arch[1:]):
        def pt(r, x, z, dy):
            return (r * x, mouth + dy, deck + r * (z - deck))
        ring_pts = [pt(ri, x0, z0, 0), pt(ro, x0, z0, 0), pt(ro + lip_o, x0, z0, lip_y), pt(ri, x0, z0, lip_y),
                    pt(ri, x1, z1, 0), pt(ro, x1, z1, 0), pt(ro + lip_o, x1, z1, lip_y), pt(ri, x1, z1, lip_y)]
        m.add(ring_pts, [(1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)], WHITE, Matrix())
    for x in (1, -1):                                                    # the lip's two feet
        m.add([(ri * x, mouth, deck), (ro * x, mouth, deck), ((ro + lip_o) * x, mouth + lip_y, deck), (ri * x, mouth + lip_y, deck)],
              [(0, 1, 2, 3)], WHITE, Matrix())
    # two speaker boxes either side of the mouth, angled in a little
    for side in (-1, 1):
        m.box((0.55, 0.45, 0.8), (side * 3.4, 1.2, deck + 0.4), DARK, rot(rz=-side * 12))
        m.box((0.4, 0.02, 0.3), (side * 3.4, 1.2, deck + 0.52), METAL_MID,
              Matrix.Translation((0, 0, 0)) @ rot(rz=-side * 12) @ Matrix.Translation((0, 0.235, 0)))
    # festoon posts at the front corners, and a string of bulbs swagging between them
    top = deck + 3.3
    for side in (-1, 1):
        m.box((0.12, 0.12, 3.4), (side * 4.75, 1.85, deck + 1.7), METAL)
    wire = [(-4.75 + 9.5 * k / 10, 1.85, top - 0.75 * (1 - (2 * k / 10 - 1) ** 2)) for k in range(11)]
    for a, b in zip(wire, wire[1:]):
        m.rod(a, b, 0.012, 3, DARK)
    for k in range(1, 10):
        x, y, z = wire[k]
        m.box((0.18, 0.18, 0.18), (x, y, z - 0.12), BULB, rot(rx=45, ry=35))
    return m


BUILDERS = [bench, seating_set, food_truck, planter, lamp, bus_shelter, bike_rack, bike_dock, ping_pong, quarter_pipe,
            skate_ledge, skate_rail, playground, picnic_table, market_stall, trash_can, bollard, parasol, cone, barrier,
            traffic_light,
            # the parkitecture of 2026-11-01
            ring_trek, fitness_rig, boulder, chess_table, raised_bed, grill, kiosk, repair_stand, drinking_fountain,
            wayfinding_sign, comfort_station, swings, pickleball_net, volleyball_net,
            # the bandshell of 2026-11-03
            performance_stage]


# ── into Blender and out as glTF ─────────────────────────────────────────
def flat_material():
    """The one material: matte, its base colour the mesh's colour attribute."""
    mat = bpy.data.materials.new("flat")
    mat.use_backface_culling = True
    nodes = mat.node_tree.nodes
    bsdf = nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (1, 1, 1, 1)
    bsdf.inputs["Roughness"].default_value = 1.0
    bsdf.inputs["Metallic"].default_value = 0.0
    attr = nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "Color"
    mat.node_tree.links.new(attr.outputs["Color"], bsdf.inputs["Base Color"])
    return mat


def to_object(model: Model, mat):
    """The model's faces as one mesh, moved so its footprint's centre is the origin and it stands on z = 0."""
    lo = Vector((min(v.x for v in model.verts), min(v.y for v in model.verts), min(v.z for v in model.verts)))
    hi = Vector((max(v.x for v in model.verts), max(v.y for v in model.verts), max(v.z for v in model.verts)))
    shift = Vector((-(lo.x + hi.x) / 2, -(lo.y + hi.y) / 2, -lo.z))
    bm = bmesh.new()
    verts = [bm.verts.new(v + shift) for v in model.verts]
    colour = bm.loops.layers.color.new("Color")
    for idx, c, smooth in model.faces:
        f = bm.faces.new([verts[i] for i in idx])
        f.smooth = smooth
        for loop in f.loops:
            loop[colour] = srgb(c)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(model.name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(model.name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj, hi - lo


def export(obj, path: Path) -> None:
    for o in bpy.context.scene.objects:
        o.select_set(o is obj)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.export_scene.gltf(filepath=str(path), export_format="GLB", use_selection=True, export_yup=True,
                              export_apply=True, export_texcoords=False, export_normals=True,
                              export_vertex_color="NAME", export_vertex_color_name="Color",
                              export_all_vertex_colors=False, export_materials="EXPORT", export_image_format="NONE",
                              export_extras=False, export_animations=False)


def main() -> None:
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser(description="Build the street furniture as low-poly glTFs.")
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--only", default="", help="comma-separated model names")
    args = ap.parse_args(argv)
    only = {s for s in args.only.split(",") if s}
    args.out.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mat = flat_material()
    report = []
    for build in BUILDERS:
        model = build()
        if only and model.name not in only:
            continue
        obj, size = to_object(model, mat)
        path = args.out / f"{model.name}.glb"
        export(obj, path)
        tris = sum(len(p.vertices) - 2 for p in obj.data.polygons)
        report.append({"name": model.name, "kb": round(path.stat().st_size / 1024, 1), "triangles": tris,
                       "size_m": [round(size.x, 3), round(size.z, 3), round(size.y, 3)]})
        bpy.data.objects.remove(obj)
    print("MODELS " + json.dumps(report))


if __name__ == "__main__":
    main()
