"""Simulate neighbours placing things: a few named agents each carry a proposal slowly round a circle
on the board, so one browser can watch what other people's ghosts look like (the live channel of
30-draw-proposals/70). Presence only: nothing is ever saved.

Run:  .venv/bin/python check-it-works/60-simulate-the-neighbours.py [--url ws://127.0.0.1:5112/api/live]
          [--agents 2] [--centre -137,-150] [--radius 18] [--period 90] [--hours 0]
--url wss://exit12n-api-katze52zaq-uc.a.run.app/api/live --origin https://sphericalharmonics.org  talks to the live site.
Ctrl-C stops it; --hours stops it by itself.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import math
import random
import time
from urllib.parse import quote

import websockets

AGENTS = [("Wandering Heron", "add-tree", "circle", 2.5), ("Patient Otter", "add-bench", "square", 1.2),
          ("Curious Fox", "x01", "square", 4.0), ("Quiet Moose", "add-planter-boxes", "circle", 1.5)]
TICK_S = 0.25          # the channel's 4 Hz ceiling
VIEW_HALF_M = 600.0    # what each agent says it sees (so it also receives ghosts, like a page would)


async def one_agent(url: str, origin: str | None, name: str, type_id: str, shape: str, r: float,
                    cx: float, cy: float, radius: float, period: float, phase: float, stop_at: float) -> None:
    backoff = 1.0
    while time.time() < stop_at:
        try:
            async with websockets.connect(f"{url}?name={quote(name)}", origin=origin, ping_interval=20, open_timeout=15) as ws:
                backoff = 1.0
                await ws.send(json.dumps({"t": "view", "minX": cx - VIEW_HALF_M, "minY": cy - VIEW_HALF_M, "maxX": cx + VIEW_HALF_M, "maxY": cy + VIEW_HALF_M}))
                t0 = time.time()
                while time.time() < stop_at:
                    a = phase + 2 * math.pi * ((time.time() - t0) / period)
                    x, y = cx + radius * math.cos(a), cy + radius * math.sin(a)
                    await ws.send(json.dumps({"t": "ghost", "x": round(x, 2), "y": round(y, 2), "typeId": type_id, "label": None,
                                              "turn": round((math.degrees(a) + 90) % 360, 1), "shape": shape, "r": r}))
                    # drain what the hub sends (hello, pings, other ghosts) so the socket never backs up
                    try:
                        while True:
                            await asyncio.wait_for(ws.recv(), 0.001)
                    except (asyncio.TimeoutError, TimeoutError):
                        pass
                    await asyncio.sleep(TICK_S)
                await ws.send(json.dumps({"t": "ghost", "gone": True}))
        except Exception as e:  # noqa: BLE001 - a bot: log and reconnect
            print(f"{name}: {type(e).__name__}: {str(e)[:80]}; reconnecting in {backoff:.0f}s", flush=True)
            await asyncio.sleep(backoff)
            backoff = min(30.0, backoff * 2)


async def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--url", default="ws://127.0.0.1:5112/api/live")
    p.add_argument("--origin", default=None, help="Origin header (the live hub refuses foreign browser origins; none means 'not a browser')")
    p.add_argument("--agents", type=int, default=2)
    p.add_argument("--centre", default="-137,-150", help="local metres x,y (default: the middle of the ramp)")
    p.add_argument("--radius", type=float, default=18.0)
    p.add_argument("--period", type=float, default=90.0, help="seconds per lap")
    p.add_argument("--hours", type=float, default=0.0, help="stop after this many hours (0 = until Ctrl-C)")
    a = p.parse_args()
    cx, cy = (float(v) for v in a.centre.split(","))
    stop_at = time.time() + (a.hours * 3600 if a.hours else 10 * 365 * 86400)
    random.seed(7)
    tasks = []
    for i in range(min(a.agents, len(AGENTS))):
        name, type_id, shape, r = AGENTS[i]
        tasks.append(one_agent(a.url, a.origin, name, type_id, shape, r, cx + 12 * i, cy - 10 * i, a.radius + 4 * i, a.period * (1 + 0.3 * i), i * 2.1, stop_at))
    print(f"{len(tasks)} agents circling around ({cx:.0f}, {cy:.0f}) m on {a.url}", flush=True)
    await asyncio.gather(*tasks)


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
