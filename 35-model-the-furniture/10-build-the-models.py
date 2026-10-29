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


BUILDERS = [bench, seating_set, food_truck, planter, lamp, bus_shelter, bike_rack, bike_dock, ping_pong, quarter_pipe,
            skate_ledge, skate_rail, playground, picnic_table, market_stall, trash_can, bollard, parasol, cone, barrier,
            traffic_light]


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
