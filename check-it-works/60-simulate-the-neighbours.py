"""Simulate neighbours placing things: a few named agents each carry a proposal slowly round a circle
on the board, so one browser can watch what other people's ghosts look like (the live channel of
30-draw-proposals/70). With --place N each agent also puts a real proposal down once a lap where it
is on its circle (saved through the votes API under its own name, its + cast by the API with the
save), keeps at most N of its own on the map (its oldest deleted), and deletes every row it made
when it stops (Ctrl-C, SIGTERM or --hours), so a run leaves the drawings as it found them. Its
name stays in the people table, under a voter id fixed per agent, so a second run reuses it.

Run:  .venv/bin/python check-it-works/60-simulate-the-neighbours.py [--url ws://127.0.0.1:5112/api/live]
          [--agents 2] [--centre -313,-471] [--radius 18] [--period 90] [--hours 0] [--place 0] [--placers K] [--api URL]
--url wss://exit12n-api-staging-katze52zaq-uc.a.run.app/api/live --origin https://sphericalharmonics.org  talks to staging.
--place against production's API (an exit12n-api- host that is not exit12n-api-staging-) is refused: the workshop's rows stay clean.
--api defaults to the --url's host over http(s) (…/api); --place 0 (the default) is presence only, nothing saved;
--placers K lets only the first K agents place (default: all of them).
Up to MAX_AGENTS (120) agents for a stress run: past the six named ones each kind comes again as "<name> 2", "<name> 3", …,
circling the first three agents' centres on smaller rings (their laps as short as the first six's).
00-set-up/00-start-everything.sh runs three of these against its own API (EXIT12N_NEIGHBOURS=0 turns them off).
The default centre lies between the default view's focus (the easement's centre) and ?view=ramp's, so both
show the agents; every agent's whole circle stays inside the editable area (the .test.py checks it on region.json).
"""
from __future__ import annotations

import argparse
import asyncio
import json
import math
import signal
import time
import urllib.error
import urllib.request
import uuid
from collections import deque
from dataclasses import dataclass, field
from urllib.parse import quote, urlparse

import websockets


@dataclass(frozen=True)
class Agent:
    name: str
    type_id: str
    shape: str
    r: float            # the ghost's and the placement's radius, metres (a line's half width)
    color: str          # the type's colour (typeColor in 40-vote-on-proposals/12-group-the-types.ts)
    kind: str = "point"


AGENTS = [Agent("Wandering Heron", "add-tree", "circle", 2.5, "#6eb81e"),
          Agent("Patient Otter", "add-bench", "square", 1.2, "#691eb8"),
          Agent("Curious Fox", "food-truck", "square", 4.0, "#ca7221"),
          Agent("Quiet Moose", "add-planter-boxes", "square", 1.5, "#83db24"),
          Agent("Bouncing Hare", "basketball-court", "square", 10.0, "#af6745"),
          Agent("Steady Badger", "add-a-path", "circle", 1.0, "#9a9719", kind="line")]
MAX_AGENTS = 120       # a stress run's company (check-it-works/65-load-the-live-stack.py)
TICK_S = 0.25          # the channel's 4 Hz ceiling
VIEW_HALF_M = 600.0    # what each agent says it sees (so it also receives ghosts, like a page would)
PATH_M = 12.0          # a path agent's placement: two points this far apart along its circle


def api_of(ws_url: str) -> str:
    """The votes API beside a live channel: ws(s)://host/api/live → http(s)://host/api."""
    base = ws_url.replace("wss://", "https://", 1).replace("ws://", "http://", 1).split("?")[0]
    return base[: -len("/live")] if base.endswith("/live") else base.rstrip("/")


def agent_of(i: int) -> Agent:
    """Agent i: the six named ones, then each kind again under a numbered name ("Wandering Heron 2"), its own voter."""
    base = AGENTS[i % len(AGENTS)]
    return base if i < len(AGENTS) else Agent(f"{base.name} {i // len(AGENTS) + 1}", base.type_id, base.shape, base.r, base.color, base.kind)


def voter_of(agent: Agent) -> str:
    return "sim-neighbour-" + agent.name.lower().replace(" ", "-")


def http(method: str, url: str, voter: str, body: dict | None = None) -> tuple[int, dict | None]:
    req = urllib.request.Request(url, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Content-Type": "application/json", "X-Voter-Id": voter})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            raw = r.read()
            return r.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        return e.code, None


def submission(agent: Agent, x: float, y: float, a: float, turn: float) -> dict:
    """A placement where the agent is: a point of its radius, or a two-point path along its circle."""
    sid = uuid.uuid4().hex
    if agent.kind == "line":
        # from here PATH_M along the tangent, sampled every metre (the client routes over the ground; this one is straight)
        tx, ty = -math.sin(a), math.cos(a)
        n = int(PATH_M)
        coords = [[round(x + tx * PATH_M * i / n, 2), round(y + ty * PATH_M * i / n, 2), 0.0] for i in range(n + 1)]
        return {"id": sid, "kind": "line", "typeId": agent.type_id, "widthM": 2 * agent.r, "color": agent.color,
                "coords": coords, "waypoints": [coords[0], coords[-1]], "createdAt": int(time.time() * 1000)}
    return {"id": sid, "kind": "point", "typeId": agent.type_id, "widthM": 2 * agent.r, "shape": agent.shape, "color": agent.color,
            "coords": [[round(x, 2), round(y, 2), 0.0]], "rotationDeg": round(turn % 360, 1), "createdAt": int(time.time() * 1000)}


@dataclass
class Placer:
    """One agent's saved rows: at most `keep` on the map, every one deleted at the end."""
    api: str
    agent: Agent
    keep: int
    rows: deque[str] = field(default_factory=deque)

    @property
    def voter(self) -> str:
        return voter_of(self.agent)

    async def name_myself(self) -> None:
        status, _ = await asyncio.to_thread(http, "PUT", f"{self.api}/me", self.voter, {"name": self.agent.name})
        if status != 200:
            print(f"{self.agent.name}: naming answered {status}", flush=True)

    async def place(self, x: float, y: float, a: float, turn: float) -> None:
        body = submission(self.agent, x, y, a, turn)
        # kept before it is sent: a run stopped while the save is on its way still deletes it (a 404 if it never landed)
        self.rows.append(body["id"])
        status, _ = await asyncio.to_thread(http, "POST", f"{self.api}/submissions", self.voter, body)
        if status != 201:
            print(f"{self.agent.name}: placing answered {status}", flush=True)
            self.rows.remove(body["id"])
            return
        while len(self.rows) > self.keep:
            await self.delete(self.rows.popleft())

    async def delete(self, sid: str) -> None:
        status, _ = await asyncio.to_thread(http, "DELETE", f"{self.api}/submissions/{sid}", self.voter)
        if status not in (204, 404):
            print(f"{self.agent.name}: deleting {sid} answered {status}", flush=True)

    def delete_all(self) -> int:
        """Synchronous, for the way out (the loop may be closing)."""
        n = 0
        while self.rows:
            status, _ = http("DELETE", f"{self.api}/submissions/{self.rows.popleft()}", self.voter)
            n += status in (204, 404)
        return n


async def one_agent(url: str, origin: str | None, agent: Agent, placer: Placer | None,
                    cx: float, cy: float, radius: float, period: float, phase: float, stop_at: float) -> None:
    backoff = 1.0
    t0 = time.time()
    next_place = t0 + period * 0.5  # half a lap in, then once a lap
    if placer:
        await placer.name_myself()
    while time.time() < stop_at:
        try:
            async with websockets.connect(f"{url}?name={quote(agent.name)}", origin=origin, ping_interval=20, open_timeout=15) as ws:
                backoff = 1.0
                await ws.send(json.dumps({"t": "view", "minX": cx - VIEW_HALF_M, "minY": cy - VIEW_HALF_M, "maxX": cx + VIEW_HALF_M, "maxY": cy + VIEW_HALF_M}))
                while time.time() < stop_at:
                    a = phase + 2 * math.pi * ((time.time() - t0) / period)
                    x, y = cx + radius * math.cos(a), cy + radius * math.sin(a)
                    turn = (math.degrees(a) + 90) % 360
                    await ws.send(json.dumps({"t": "ghost", "x": round(x, 2), "y": round(y, 2), "typeId": agent.type_id, "label": None,
                                              "turn": round(turn, 1), "shape": agent.shape, "r": agent.r}))
                    if placer and time.time() >= next_place:
                        next_place += period
                        await placer.place(x, y, a, turn)
                    # drain what the hub sends (hello, pings, other ghosts) so the socket never backs up
                    try:
                        while True:
                            await asyncio.wait_for(ws.recv(), 0.001)
                    except (asyncio.TimeoutError, TimeoutError):
                        pass
                    await asyncio.sleep(TICK_S)
                await ws.send(json.dumps({"t": "ghost", "gone": True}))
        except asyncio.CancelledError:
            raise
        except Exception as e:  # noqa: BLE001 - a bot: log and reconnect
            print(f"{agent.name}: {type(e).__name__}: {str(e)[:80]}; reconnecting in {backoff:.0f}s", flush=True)
            await asyncio.sleep(backoff)
            backoff = min(30.0, backoff * 2)


LANES = 3        # the editable strip is about 50 m wide here: only the first three circles fit, the rest ring their centres
RING_MIN_M = 4.0  # the smallest ring; the largest stays RING_MARGIN_M inside its lane's own circle
RING_MARGIN_M = 3.0


def circle_of(a: argparse.Namespace, i: int) -> tuple[float, float, float]:
    """Agent i's circle (centre x, y and radius, local metres): the first three each a little off the last, so their
    ghosts never sit on one another; every later one rings one of those three centres on a smaller circle of its own
    (golden-ratio steps, so no two share a radius), all inside the editable area (the .test.py checks 120 of them)."""
    cx, cy = (float(v) for v in a.centre.split(","))
    lane = i % LANES
    lx, ly, lr = cx + 12 * lane, cy - 10 * lane, a.radius + 4 * lane
    if i < LANES:
        return lx, ly, lr
    frac = (i // LANES * 0.6180339887) % 1.0
    return lx, ly, round(RING_MIN_M + frac * max(0.0, lr - RING_MARGIN_M - RING_MIN_M), 2)


def period_of(a: argparse.Namespace, i: int) -> float:
    """Agent i's lap in seconds: the six kinds' laps, 30 % apart, again for every later six (so all of them place often)."""
    return a.period * (1 + 0.3 * (i % len(AGENTS)))


async def main(a: argparse.Namespace, placers: list[Placer]) -> None:
    cx, cy = (float(v) for v in a.centre.split(","))
    stop_at = time.time() + (a.hours * 3600 if a.hours else 10 * 365 * 86400)
    api = a.api or api_of(a.url)
    tasks = []
    placers_max = a.agents if a.placers is None else a.placers
    for i in range(min(a.agents, MAX_AGENTS)):
        agent = agent_of(i)
        placer = Placer(api, agent, a.place) if a.place > 0 and i < placers_max else None
        if placer:
            placers.append(placer)
        ax, ay, ar = circle_of(a, i)
        tasks.append(one_agent(a.url, a.origin, agent, placer, ax, ay, ar, period_of(a, i), i * 2.1, stop_at))
    # SIGTERM ends a run as Ctrl-C does, so the rows are deleted either way
    me = asyncio.current_task()
    asyncio.get_running_loop().add_signal_handler(signal.SIGTERM, lambda: me and me.cancel())
    print(f"{len(tasks)} agents circling around ({cx:.0f}, {cy:.0f}) m on {a.url}"
          + (f", {len(placers)} of them placing once a lap and keeping {a.place} (API {api})" if a.place > 0 else ""), flush=True)
    await asyncio.gather(*tasks)


def refusal(a: argparse.Namespace) -> str | None:
    """Why this run may not go ahead: production's API, where the workshop's drawings live and real people watch
    (Eric, 2026-11-02: the ghost agents are stopped there). Presence alone needs --allow-production; --place never."""
    for u in (a.url, a.api or api_of(a.url)):
        host = urlparse(u).hostname or ""
        if host.startswith("exit12n-api-") and not host.startswith("exit12n-api-staging-"):
            if a.place > 0:
                return f"--place on {host}, production's API: place on staging or a local stack only"
            if not getattr(a, "allow_production", False):
                return f"{host} is production's API: real participants would see these ghosts; pass --allow-production to insist"
    return None


def parse(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--url", default="ws://127.0.0.1:5112/api/live")
    p.add_argument("--allow-production", action="store_true", help="let a presence-only run talk to production's API (never with --place)")
    p.add_argument("--origin", default=None, help="Origin header (the live hub refuses foreign browser origins; none means 'not a browser')")
    p.add_argument("--agents", type=int, default=2, help=f"how many (at most {MAX_AGENTS}; past {len(AGENTS)} the kinds repeat under numbered names)")
    p.add_argument("--centre", default="-313,-471", help="local metres x,y (default: on the ramp, where the default view and ?view=ramp both look)")
    p.add_argument("--radius", type=float, default=18.0)
    p.add_argument("--period", type=float, default=90.0, help="seconds per lap")
    p.add_argument("--hours", type=float, default=0.0, help="stop after this many hours (0 = until Ctrl-C)")
    p.add_argument("--place", type=int, default=0, metavar="N", help="each agent saves a proposal once a lap and keeps at most N (0 = presence only)")
    p.add_argument("--placers", type=int, default=None, metavar="K", help="with --place, only the first K agents place (default: all)")
    p.add_argument("--api", default=None, help="the votes API for --place (default: from --url)")
    return p.parse_args(argv)


if __name__ == "__main__":
    args = parse()
    if why := refusal(args):
        raise SystemExit(f"refused: {why}")
    placers: list[Placer] = []
    try:
        asyncio.run(main(args, placers))
    except (KeyboardInterrupt, asyncio.CancelledError):
        pass
    finally:
        if placers:
            gone = sum(p.delete_all() for p in placers)
            print(f"deleted the {gone} proposals this run made", flush=True)
