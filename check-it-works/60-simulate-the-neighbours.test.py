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


@pytest.mark.skipif(not REGION.exists(), reason="no 10-fetch-the-ground/data/region.json")
def test_a_hundred_circles_lie_inside_the_editable_area():
    """A stress run's company (--agents 100, and the most it takes): every circle stays inside."""
    rings = json.loads(REGION.read_text())["easement"]["outlines"]
    a = sim.parse(["--agents", str(sim.MAX_AGENTS)])
    for i in range(sim.MAX_AGENTS):
        cx, cy, r = sim.circle_of(a, i)
        for k in range(48):
            t = 2 * math.pi * k / 48
            x, y = cx + r * math.cos(t), cy + r * math.sin(t)
            assert sum(inside(ring, x, y) for ring in rings) % 2 == 1, f"agent {i} leaves the editable area at ({x:.0f}, {y:.0f})"


def test_a_hundred_agents_each_have_their_own_name_and_voter():
    agents = [sim.agent_of(i) for i in range(sim.MAX_AGENTS)]
    assert sim.MAX_AGENTS >= 100
    assert agents[: len(sim.AGENTS)] == sim.AGENTS  # the first six as they were
    assert len({a.name for a in agents}) == len(agents)
    assert len({sim.voter_of(a) for a in agents}) == len(agents)
    assert all(len(a.name) <= 32 for a in agents)  # the live hub's name limit


def test_the_first_three_circles_and_laps_are_unchanged():
    a = sim.parse([])
    assert [sim.circle_of(a, i) for i in range(3)] == [(-313.0, -471.0, 18.0), (-301.0, -481.0, 22.0), (-289.0, -491.0, 26.0)]
    assert [sim.period_of(a, i) for i in range(6)] == pytest.approx([90 * (1 + 0.3 * i) for i in range(6)])
    assert sim.period_of(a, 99) == pytest.approx(sim.period_of(a, 99 % 6))  # laps stay short for a big company


def test_placers_default_to_every_agent():
    assert sim.parse([]).placers is None
    assert sim.parse(["--agents", "100", "--place", "2", "--placers", "30"]).placers == 30


def test_placing_on_production_is_refused():
    """Presence may visit any API; saving rows only staging's or a local one (the workshop's data stays clean)."""
    prod = "wss://exit12n-api-katze52zaq-uc.a.run.app/api/live"
    staging = "wss://exit12n-api-staging-katze52zaq-uc.a.run.app/api/live"
    assert sim.refusal(sim.parse(["--url", prod, "--place", "2"])) is not None
    assert sim.refusal(sim.parse(["--url", staging, "--api", "https://exit12n-api-katze52zaq-uc.a.run.app/api", "--place", "1"])) is not None
    assert sim.refusal(sim.parse(["--url", prod])) is not None  # presence only is refused too: real people would see the ghosts
    assert sim.refusal(sim.parse(["--url", prod, "--allow-production"])) is None  # unless told to
    assert sim.refusal(sim.parse(["--url", prod, "--allow-production", "--place", "1"])) is not None  # --place never
    assert sim.refusal(sim.parse(["--url", staging, "--place", "2"])) is None
    assert sim.refusal(sim.parse(["--place", "2"])) is None  # the local default
