"""The simulated neighbours circle where the default view and ?view=ramp look: each agent's whole circle is inside
the editable area (region.json; skipped without data), every agent has its own type and name, and nothing is placed
unless --place says so."""
import importlib.util
import json
import math
import sys
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
REGION = HERE.parent / "10-fetch-the-ground" / "data" / "region.json"
_spec = importlib.util.spec_from_file_location("simulate_the_neighbours", HERE / "60-simulate-the-neighbours.py")
sim = importlib.util.module_from_spec(_spec)
sys.modules[_spec.name] = sim
_spec.loader.exec_module(sim)


def inside(ring, x, y) -> bool:
    c = False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1):
            c = not c
    return c


@pytest.mark.skipif(not REGION.exists(), reason="no 10-fetch-the-ground/data/region.json")
def test_default_circles_lie_inside_the_editable_area():
    rings = json.loads(REGION.read_text())["easement"]["outlines"]
    a = sim.parse([])
    for i in range(3):  # the start script's default company
        cx, cy, r = sim.circle_of(a, i)
        for k in range(32):
            t = 2 * math.pi * k / 32
            x, y = cx + r * math.cos(t), cy + r * math.sin(t)
            assert sum(inside(ring, x, y) for ring in rings) % 2 == 1, f"agent {i} leaves the editable area at ({x:.0f}, {y:.0f})"


def test_agents_differ_and_place_nothing_by_default():
    assert len({a.type_id for a in sim.AGENTS}) == len(sim.AGENTS)
    assert len({a.name for a in sim.AGENTS}) == len(sim.AGENTS)
    assert sim.parse([]).place == 0
