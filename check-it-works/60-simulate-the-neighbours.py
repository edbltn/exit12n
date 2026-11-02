"""Simulate neighbours placing things: a few named agents each carry a proposal slowly round a circle
on the board, so one browser can watch what other people's ghosts look like (the live channel of
30-draw-proposals/70). With --place N each agent also puts a real proposal down once a lap where it
is on its circle (saved through the votes API under its own name, its + cast by the API with the
save), keeps at most N of its own on the map (its oldest deleted), and deletes every row it made
when it stops (Ctrl-C, SIGTERM or --hours), so a run leaves the drawings as it found them. Its
name stays in the people table, under a voter id fixed per agent, so a second run reuses it.

Run:  .venv/bin/python check-it-works/60-simulate-the-neighbours.py [--url ws://127.0.0.1:5112/api/live]
          [--agents 2] [--centre -313,-471] [--radius 18] [--period 90] [--hours 0] [--place 0] [--api URL]
--url wss://exit12n-api-katze52zaq-uc.a.run.app/api/live --origin https://sphericalharmonics.org  talks to the live site.
--api defaults to the --url's host over http(s) (…/api); --place 0 (the default) is presence only, nothing saved.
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
from urllib.parse import quote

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
TICK_S = 0.25          # the channel's 4 Hz ceiling
VIEW_HALF_M = 600.0    # what each agent says it sees (so it also receives ghosts, like a page would)
PATH_M = 12.0          # a path agent's placement: two points this far apart along its circle


def api_of(ws_url: str) -> str:
    """The votes API beside a live channel: ws(s)://host/api/live → http(s)://host/api."""
    base = ws_url.replace("wss://", "https://", 1).replace("ws://", "http://", 1).split("?")[0]
    return base[: -len("/live")] if base.endswith("/live") else base.rstrip("/")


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


def circle_of(a: argparse.Namespace, i: int) -> tuple[float, float, float]:
    """Agent i's circle (centre x, y and radius, local metres): each a little off the last, so their ghosts never sit on one another."""
    cx, cy = (float(v) for v in a.centre.split(","))
    return cx + 12 * i, cy - 10 * i, a.radius + 4 * i


async def main(a: argparse.Namespace, placers: list[Placer]) -> None:
    cx, cy = (float(v) for v in a.centre.split(","))
    stop_at = time.time() + (a.hours * 3600 if a.hours else 10 * 365 * 86400)
    api = a.api or api_of(a.url)
    tasks = []
    for i in range(min(a.agents, len(AGENTS))):
        agent = AGENTS[i]
        placer = Placer(api, agent, a.place) if a.place > 0 else None
        if placer:
            placers.append(placer)
        ax, ay, ar = circle_of(a, i)
        tasks.append(one_agent(a.url, a.origin, agent, placer, ax, ay, ar, a.period * (1 + 0.3 * i), i * 2.1, stop_at))
    # SIGTERM ends a run as Ctrl-C does, so the rows are deleted either way
    me = asyncio.current_task()
    asyncio.get_running_loop().add_signal_handler(signal.SIGTERM, lambda: me and me.cancel())
    print(f"{len(tasks)} agents circling around ({cx:.0f}, {cy:.0f}) m on {a.url}"
          + (f", each placing once a lap and keeping {a.place} (API {api})" if a.place > 0 else ""), flush=True)
    await asyncio.gather(*tasks)


def parse(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--url", default="ws://127.0.0.1:5112/api/live")
    p.add_argument("--origin", default=None, help="Origin header (the live hub refuses foreign browser origins; none means 'not a browser')")
    p.add_argument("--agents", type=int, default=2, help=f"how many (at most {len(AGENTS)})")
    p.add_argument("--centre", default="-313,-471", help="local metres x,y (default: on the ramp, where the default view and ?view=ramp both look)")
    p.add_argument("--radius", type=float, default=18.0)
    p.add_argument("--period", type=float, default=90.0, help="seconds per lap")
    p.add_argument("--hours", type=float, default=0.0, help="stop after this many hours (0 = until Ctrl-C)")
    p.add_argument("--place", type=int, default=0, metavar="N", help="each agent saves a proposal once a lap and keeps at most N (0 = presence only)")
    p.add_argument("--api", default=None, help="the votes API for --place (default: from --url)")
    return p.parse_args(argv)


if __name__ == "__main__":
    args = parse()
    placers: list[Placer] = []
    try:
        asyncio.run(main(args, placers))
    except (KeyboardInterrupt, asyncio.CancelledError):
        pass
    finally:
        if placers:
            gone = sum(p.delete_all() for p in placers)
            print(f"deleted the {gone} proposals this run made", flush=True)
