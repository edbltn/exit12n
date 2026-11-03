"""Load the live stack: N simulated participants on a running votes API, each one behaving as a page does, every
request timed. Each agent opens the live channel under its own name, says what it sees (the default centre ± 600 m,
so it hears everyone else's ghost, as pages all looking at the ramp would), sends its ghost --ghost-hz times a second
(by default the client's, 1000 / TICK.ghostMs) round its circle (60-simulate-the-neighbours.py's names, circles and laps; with --ghosting
K only the first K do, the rest look on as most of a workshop's pages do between placements), re-reads GET /submissions
--refresh-s plus up to --refresh-jitter-s (drawn once per agent) after the first placed or changed event of a burst
(2 + 0–1 s: the client's refreshSoon) and every 15 s (its open-socket poll). The shape before the load relief of
2026-11-03 is --ghost-hz 4 --refresh-s 0.1 --refresh-jitter-s 0. The first --placers of them
also POST a proposal once a lap (keeping at most --keep, the oldest DELETEd), PUT their newest 2 m along half a lap
later, and POST a + on someone else's drawing once a lap.

It reports, per route, the count, p50, p95, max and the failures (any answer but 2xx, a timeout, a refused
connection; a 404 on deleting a row already gone is fine); the live channel's connects, drops (who closed it, with
what code) and relay latency (one agent's ghost sent to another agent of the same process hearing it); the load
generator's own event-loop lag (a p95 over 100 ms means its numbers are suspect); and the drawings on the API before
and after. Every row it made is deleted when it stops (--minutes, Ctrl-C or SIGTERM: never kill -9), and any of its
rows still there afterwards are listed by id. The verdict is the pass line: p95 under --p95-ms (500) for POST, PUT,
vote and GET /submissions, no failed request and no dropped socket. It writes <out>/load-<agents>.json and .txt.

Run:  .venv/bin/python check-it-works/65-load-the-live-stack.py --url wss://exit12n-api-staging-katze52zaq-uc.a.run.app/api/live
          --origin https://sphericalharmonics.org --agents 100 --placers 30 --minutes 5 --out DIR
The agents run in --procs processes (default one per 10 agents) so the generator keeps up with the fan-out it hears.
It refuses production's API outright, and the shared local API (:5112) unless --allow-shared.
"""
from __future__ import annotations

import argparse
import asyncio
import importlib.util
import json
import math
import multiprocessing as mp
import os
import random
import signal
import sys
import time
from collections import Counter, deque
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlparse

import httpx
import websockets

HERE = Path(__file__).resolve().parent
PASS_ROUTES = ("POST /submissions", "PUT /submissions/{id}", "POST /submissions/{id}/vote", "GET /submissions")
# The page's numbers, TICK in 30-draw-proposals/70-share-the-presence.ts (the flags' defaults): refreshDebounceMs,
# refreshJitterMs, and 1000 / ghostMs.
REFRESH_S, REFRESH_JITTER_S, GHOST_HZ = 2.0, 1.0, 2.0
POLL_S = 15.0              # POLL.open there
VIEW_HALF_M = 600.0


def load_sim() -> Any:
    spec = importlib.util.spec_from_file_location("simulate_the_neighbours", HERE / "60-simulate-the-neighbours.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    return mod


def refusal(url: str, api: str, allow_shared: bool) -> str | None:
    """Why this target may not be loaded: production (the workshop's data, real participants), or the shared local API."""
    for u in (url, api):
        host = urlparse(u).hostname or ""
        if host.startswith("exit12n-api-") and not host.startswith("exit12n-api-staging-"):
            return f"{host} is production's API: this load runs against staging or a local stack only"
        if urlparse(u).port == 5112 and not allow_shared:
            return f"{u} is the shared local API (Eric's votes.sqlite): pass your own, or --allow-shared"
    return None


def pct(xs: list[float], p: float) -> float | None:
    if not xs:
        return None
    s = sorted(xs)
    return round(s[min(len(s) - 1, max(0, math.ceil(p / 100 * len(s)) - 1))], 1)


# ── one process's slice of the agents ──────────────────────────────────────

class Slice:
    def __init__(self, cfg: dict, i0: int, i1: int, stop: Any) -> None:
        self.cfg, self.i0, self.i1, self.stop_evt = cfg, i0, i1, stop
        self.sim = load_sim()
        self.args = self.sim.parse([f"--centre={cfg['centre']}", f"--radius={cfg['radius']}", f"--period={cfg['period']}"])
        self.t0 = time.time()
        self.samples: list[tuple[str, int, float, float]] = []   # route, status (0 = no answer), ms, seconds into the run
        self.errors: Counter[str] = Counter()
        self.ws = {"connects": [], "connect_failures": Counter(), "drops": Counter(), "drop_log": [], "relay_ms": [], "received": 0, "sent": 0}
        self.sent_at: dict[tuple[str, float, float], float] = {}   # (who, x, y) of a ghost an agent here sent → when
        self.mine: set[str] = set()       # the hub's ids of this slice's sockets
        self.made: dict[str, str] = {}    # every row this slice made → the voter who owns it
        self.live_rows: set[str] = set()  # the ones not yet deleted
        self.lag_ms: list[float] = []
        self.list_bytes = 0

    async def timed(self, client: httpx.AsyncClient, route: str, method: str, path: str, voter: str | None, body: Any = None) -> httpx.Response | None:
        t = time.perf_counter()
        try:
            r = await client.request(method, path, json=body, headers={"X-Voter-Id": voter} if voter else None)
        except httpx.HTTPError as e:
            self.samples.append((route, 0, (time.perf_counter() - t) * 1000, time.time() - self.t0))
            self.errors[f"{route}: {type(e).__name__}"] += 1
            return None
        self.samples.append((route, r.status_code, (time.perf_counter() - t) * 1000, time.time() - self.t0))
        return r

    async def lag_probe(self) -> None:
        while True:
            t = time.perf_counter()
            await asyncio.sleep(0.1)
            self.lag_ms.append(max(0.0, (time.perf_counter() - t - 0.1) * 1000))

    async def agent(self, client: httpx.AsyncClient, i: int) -> None:
        sim, cfg = self.sim, self.cfg
        ag = sim.agent_of(i)
        voter = sim.voter_of(ag)
        cx, cy, radius = sim.circle_of(self.args, i)
        period, phase = sim.period_of(self.args, i), i * 2.1
        placer = i < cfg["placers"]
        ghosting = i < cfg["ghosting"]
        rows: deque[tuple[str, dict]] = deque()
        others: list[str] = []
        refresh_due: list[float] = []
        refresh_s = cfg["refresh_s"] + random.uniform(0, cfg["refresh_jitter_s"])  # this page's delay, drawn once
        ghost_s, last_ghost = 1.0 / cfg["ghost_hz"], 0.0
        tasks: set[asyncio.Task] = set()

        def spawn(coro: Any) -> None:  # a page's fetches never hold up its ghost tick
            t = asyncio.create_task(coro)
            tasks.add(t)
            t.add_done_callback(tasks.discard)

        async def read_list() -> None:
            r = await self.timed(client, "GET /submissions", "GET", "/submissions", None)
            if r is not None and r.status_code == 200:
                self.list_bytes = len(r.content)
                mine = {sid for sid, _ in rows}
                others[:] = [s["id"] for s in r.json() if s["id"] not in mine]

        async def place(x: float, y: float, a: float, turn: float) -> None:
            body = sim.submission(ag, x, y, a, turn)
            # noted before it is sent: a run stopped while the save is on its way still deletes it (a 404 if it never landed)
            self.made[body["id"]] = voter
            self.live_rows.add(body["id"])
            r = await self.timed(client, "POST /submissions", "POST", "/submissions", voter, body)
            if r is None or r.status_code != 201:
                return
            rows.append((body["id"], body))
            while len(rows) > cfg["keep"]:
                sid, _ = rows.popleft()
                r = await self.timed(client, "DELETE /submissions/{id}", "DELETE", f"/submissions/{sid}", voter)
                if r is not None and r.status_code in (204, 404):
                    self.live_rows.discard(sid)

        async def move_newest(a: float) -> None:
            if not rows:
                return
            sid, body = rows[-1]
            dx, dy = 2 * math.cos(a), 2 * math.sin(a)
            moved = {**body, "coords": [[round(p[0] + dx, 2), round(p[1] + dy, 2), p[2]] for p in body["coords"]]}
            if body.get("waypoints"):
                moved["waypoints"] = [moved["coords"][0], moved["coords"][-1]]
            r = await self.timed(client, "PUT /submissions/{id}", "PUT", f"/submissions/{sid}", voter, moved)
            if r is not None and r.status_code == 200:
                rows[-1] = (sid, moved)

        async def vote_other() -> None:
            if others:
                sid = random.choice(others)
                r = await self.timed(client, "POST /submissions/{id}/vote", "POST", f"/submissions/{sid}/vote", voter, {"dir": 1})
                if r is not None and r.status_code == 404:  # deleted between the read and the vote: a race, not a failure
                    self.samples[-1] = ("POST /submissions/{id}/vote (gone)", 404, self.samples[-1][2], self.samples[-1][3])

        # people join over the ramp, not in one instant
        await asyncio.sleep(cfg["ramp_s"] * (i / max(1, cfg["agents"])))
        if placer:
            await self.timed(client, "PUT /me", "PUT", "/me", voter, {"name": ag.name})
        start = time.time()
        next_place, next_put, next_vote = start + period * 0.5, start + period, start + period * 0.75
        next_poll = start + random.uniform(0, POLL_S)
        spawn(read_list())  # the page's first read
        url = f"{cfg['url']}?name={quote(ag.name)}"
        while True:
            t = time.perf_counter()
            try:
                ws = await websockets.connect(url, origin=cfg["origin"], ping_interval=20, open_timeout=15, max_queue=None)
            except Exception as e:  # noqa: BLE001 - counted, then retried as the page does
                self.ws["connect_failures"][f"{type(e).__name__}: {str(e)[:60]}"] += 1
                await asyncio.sleep(2.0)
                continue
            self.ws["connects"].append((time.perf_counter() - t) * 1000)
            who: list[str] = []

            async def hear() -> None:
                async for raw in ws:
                    self.ws["received"] += 1
                    now = time.time()
                    m = json.loads(raw)
                    k = m.get("t")
                    if k == "ghost" and not m.get("gone"):
                        sent = self.sent_at.get((m.get("who"), m.get("x"), m.get("y")))
                        if sent is not None:
                            self.ws["relay_ms"].append((now - sent) * 1000)
                    elif k in ("placed", "changed", "resync"):
                        if not refresh_due:
                            refresh_due.append(now + refresh_s)
                    elif k == "hello":
                        who.append(m["who"])
                        self.mine.add(m["who"])

            listener = asyncio.create_task(hear())
            try:
                await ws.send(json.dumps({"t": "view", "minX": cx - VIEW_HALF_M, "minY": cy - VIEW_HALF_M, "maxX": cx + VIEW_HALF_M, "maxY": cy + VIEW_HALF_M}))
                while not listener.done():
                    now = time.time()
                    a = phase + 2 * math.pi * ((now - start) / period)
                    x, y = round(cx + radius * math.cos(a), 2), round(cy + radius * math.sin(a), 2)
                    turn = (math.degrees(a) + 90) % 360
                    send_ghost = ghosting and now - last_ghost >= ghost_s - 0.02  # the loop ticks at 4 Hz; a ghost goes out at --ghost-hz
                    if send_ghost:
                        last_ghost = now
                        await ws.send(json.dumps({"t": "ghost", "x": x, "y": y, "typeId": ag.type_id, "label": None, "turn": round(turn, 1), "shape": ag.shape, "r": ag.r}))
                        self.ws["sent"] += 1
                    if send_ghost and who:
                        self.sent_at[(who[0], x, y)] = now
                    if refresh_due and now >= refresh_due[0]:
                        refresh_due.clear()
                        spawn(read_list())
                    if now >= next_poll:
                        next_poll += POLL_S
                        spawn(read_list())
                    if placer and now >= next_place:
                        next_place += period
                        spawn(place(x, y, a, turn))
                    if placer and now >= next_put:
                        next_put += period
                        spawn(move_newest(a))
                    if placer and now >= next_vote:
                        next_vote += period
                        spawn(vote_other())
                    await asyncio.sleep(self.sim.TICK_S)
                exc = listener.exception()
                code = getattr(getattr(exc, "rcvd", None), "code", None) or getattr(ws, "close_code", None)
                why = f"closed by the server ({code}{': ' + type(exc).__name__ if exc else ''})"
                self.ws["drops"][why] += 1
                self.ws["drop_log"].append([time.strftime("%H:%M:%S"), ag.name, why])
            except asyncio.CancelledError:
                listener.cancel()
                try:
                    await asyncio.wait_for(ws.send(json.dumps({"t": "ghost", "gone": True})), 2)
                    await asyncio.wait_for(ws.close(), 3)
                except Exception:  # noqa: BLE001 - leaving anyway
                    pass
                if tasks:
                    await asyncio.wait(set(tasks), timeout=15)  # a save on its way lands (or fails) before the clean-up
                raise
            except websockets.ConnectionClosed as e:
                listener.cancel()
                why = f"closed by the server ({e.rcvd.code})" if e.rcvd else "connection lost (no close frame)"
                self.ws["drops"][why] += 1
                self.ws["drop_log"].append([time.strftime("%H:%M:%S"), ag.name, why])
            await asyncio.sleep(1.0)

    async def clean_up(self, client: httpx.AsyncClient) -> tuple[int, list[str]]:
        """Delete every row this slice made and has not deleted yet (a 404: it never landed); the ids that would not go."""
        left: list[str] = []
        gone = 0
        for sid in sorted(self.live_rows):
            # an overloaded API answers 429 or 5xx or nothing: try again for about a minute, backing off, before giving up
            for wait in (0, 1, 2, 4, 8, 15, 30):
                await asyncio.sleep(wait)
                r = await self.timed(client, "DELETE (clean-up)", "DELETE", f"/submissions/{sid}", self.made[sid])
                if r is not None and r.status_code in (204, 404, 403):
                    break
            if r is not None and r.status_code in (204, 404):
                gone += 1
            else:
                left.append(sid)
        return gone, left

    async def run(self) -> dict:
        cfg = self.cfg
        limits = httpx.Limits(max_connections=cfg["http_conns"], max_keepalive_connections=cfg["http_conns"])
        async with httpx.AsyncClient(base_url=cfg["api"], timeout=15.0, limits=limits, headers={"Origin": cfg["origin"]} if cfg["origin"] else None) as client:
            probe = asyncio.create_task(self.lag_probe())
            agents = [asyncio.create_task(self.agent(client, i)) for i in range(self.i0, self.i1)]
            while not self.stop_evt.is_set() and time.time() < cfg["stop_at"]:
                await asyncio.sleep(0.2)
                for k in [k for k, t in self.sent_at.items() if time.time() - t > 10]:
                    del self.sent_at[k]
            for t in agents:
                t.cancel()
            await asyncio.gather(*agents, return_exceptions=True)
            probe.cancel()
            gone, left = await self.clean_up(client)
        return {"samples": self.samples, "errors": dict(self.errors), "ws": {**self.ws, "connect_failures": dict(self.ws["connect_failures"]), "drops": dict(self.ws["drops"])},
                "made": list(self.made), "deleted": gone, "left": left, "lag_ms": self.lag_ms, "list_bytes": self.list_bytes}

def worker(cfg: dict, i0: int, i1: int, stop: Any, out: Any) -> None:
    signal.signal(signal.SIGINT, signal.SIG_IGN)   # the parent hears Ctrl-C and SIGTERM and sets `stop`; we clean up then
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    out.put(asyncio.run(Slice(cfg, i0, i1, stop).run()))


# ── the parent: before, the run, after, the summary ───────────────────────

def summarise(cfg: dict, results: list[dict], before: list[str], after: list[str], wall_s: float) -> dict:
    samples = [s for r in results for s in r["samples"]]
    routes: dict[str, dict] = {}
    for route in sorted({s[0] for s in samples}):
        rs = [s for s in samples if s[0] == route]
        ms = [s[2] for s in rs]
        bad = [s for s in rs if not (200 <= s[1] < 300 or (s[1] == 404 and ("DELETE" in route or "(gone)" in route)))]
        routes[route] = {"n": len(rs), "p50": pct(ms, 50), "p95": pct(ms, 95), "max": round(max(ms), 1), "failures": len(bad),
                         "statuses": dict(Counter(str(s[1]) for s in rs))}
    # p95 of the reads per 30 s, to see whether it degrades over the step
    reads = [s for s in samples if s[0] == "GET /submissions"]
    buckets = {}
    for b in sorted({int(s[3] // 30) for s in reads}):
        ms = [s[2] for s in reads if int(s[3] // 30) == b]
        buckets[f"{b * 30}-{b * 30 + 30}s"] = {"n": len(ms), "p95": pct(ms, 95)}
    ws = {"connects": sum(len(r["ws"]["connects"]) for r in results), "connect_p95_ms": pct([c for r in results for c in r["ws"]["connects"]], 95),
          "connect_failures": dict(sum((Counter(r["ws"]["connect_failures"]) for r in results), Counter())),
          "drops": dict(sum((Counter(r["ws"]["drops"]) for r in results), Counter())),
          "drop_log": sorted(d for r in results for d in r["ws"]["drop_log"]),
          "relay_p50_ms": pct([c for r in results for c in r["ws"]["relay_ms"]], 50), "relay_p95_ms": pct([c for r in results for c in r["ws"]["relay_ms"]], 95),
          "relay_n": sum(len(r["ws"]["relay_ms"]) for r in results),
          "received_per_agent_s": round(sum(r["ws"]["received"] for r in results) / max(1, cfg["agents"]) / max(1.0, wall_s), 1),
          "sent": sum(r["ws"]["sent"] for r in results)}
    made = {sid for r in results for sid in r["made"]}
    left = sorted(made & set(after))
    lag = [x for r in results for x in r["lag_ms"]]
    failures = sum(v["failures"] for v in routes.values()) + sum(ws["connect_failures"].values())
    over = [r for r in PASS_ROUTES if routes.get(r, {}).get("p95") is not None and routes[r]["p95"] >= cfg["p95_ms"]]
    missing = [r for r in PASS_ROUTES if r not in routes]
    ok = not over and failures == 0 and not ws["drops"] and not left
    return {"target": {"url": cfg["url"], "api": cfg["api"]}, "agents": cfg["agents"], "ghosting": cfg["ghosting"], "placers": cfg["placers"], "keep": cfg["keep"],
            "page": {"ghost_hz": cfg["ghost_hz"], "refresh_s": cfg["refresh_s"], "refresh_jitter_s": cfg["refresh_jitter_s"]},
            "procs": cfg["procs"], "minutes": round(wall_s / 60, 2), "routes": routes, "reads_by_30s": buckets, "live": ws,
            "generator_lag_p95_ms": pct(lag, 95), "generator_lag_max_ms": round(max(lag), 1) if lag else None,
            "list_bytes": max((r["list_bytes"] for r in results), default=0),
            "drawings": {"before": len(before), "after": len(after), "made": len(made), "deleted": sum(r["deleted"] for r in results), "left": left},
            "errors": dict(sum((Counter(r["errors"]) for r in results), Counter())),
            "verdict": {"pass": ok, "p95_ms": cfg["p95_ms"], "over": over, "missing_routes": missing, "failures": failures}}


def text_of(s: dict) -> str:
    v = s["verdict"]
    pg = s["page"]
    lines = [f"Load: {'PASS' if v['pass'] else 'FAIL'} — {s['agents']} agents ({s['ghosting']} sending ghosts, {s['placers']} placing, keeping {s['keep']}) for {s['minutes']} min on {s['target']['api']}",
             f"each page: ghosts {pg['ghost_hz']:g} a second, re-reads {pg['refresh_s']:g} s + up to {pg['refresh_jitter_s']:g} s after an event",
             f"{'route':34} {'n':>6} {'p50':>8} {'p95':>8} {'max':>8} {'fail':>5}"]
    for route, r in s["routes"].items():
        mark = " *" if route in PASS_ROUTES else ""
        lines.append(f"{route + mark:34} {r['n']:>6} {r['p50']:>8} {r['p95']:>8} {r['max']:>8} {r['failures']:>5}  {r['statuses']}")
    lw = s["live"]
    lines += [f"(* the pass line: p95 under {v['p95_ms']} ms, no failures)",
              f"live: {lw['connects']} connects (p95 {lw['connect_p95_ms']} ms), connect failures {lw['connect_failures'] or 'none'}, drops {lw['drops'] or 'none'}",
              *([f"live: dropped at {', '.join(f'{t} {n} ({w})' for t, n, w in lw['drop_log'][:12])}"] if lw["drop_log"] else []),
              f"live: relay p50 {lw['relay_p50_ms']} ms, p95 {lw['relay_p95_ms']} ms over {lw['relay_n']} ghosts; {lw['received_per_agent_s']} messages a second heard per agent",
              "reads' p95 by 30 s: " + ", ".join(f"{k} {b['p95']} ms (n {b['n']})" for k, b in s["reads_by_30s"].items()),
              f"generator: event-loop lag p95 {s['generator_lag_p95_ms']} ms, max {s['generator_lag_max_ms']} ms over {s['procs']} processes"
              + ("  (over 100 ms: the generator was the bottleneck, read its numbers with care)" if (s["generator_lag_p95_ms"] or 0) > 100 else ""),
              f"drawings: {s['drawings']['before']} before, {s['drawings']['after']} after; this run made {s['drawings']['made']}, deleted {s['drawings']['deleted']} at the end (the rest as it went)"
              + (f"; STILL THERE: {', '.join(s['drawings']['left'])}" if s["drawings"]["left"] else "; none of its rows left"),
              f"the list's size at its largest: {s['list_bytes']} bytes"]
    if s["errors"]:
        lines.append("errors: " + ", ".join(f"{k} ×{n}" for k, n in s["errors"].items()))
    if v["over"]:
        lines.append("over the line: " + ", ".join(v["over"]))
    if v.get("lost_processes"):
        lines.append(f"LOST {v['lost_processes']} of the generator's processes (they died before reporting: their rows may remain)")
    if v["missing_routes"]:
        lines.append("not exercised: " + ", ".join(v["missing_routes"]))
    return "\n".join(lines)


def parse(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--url", default="ws://127.0.0.1:5112/api/live", help="the live channel")
    p.add_argument("--origin", default=None, help="Origin header for the socket and the requests (staging: https://sphericalharmonics.org)")
    p.add_argument("--api", default=None, help="the votes API (default: from --url)")
    p.add_argument("--agents", type=int, default=10)
    p.add_argument("--placers", type=int, default=None, help="how many of them place (default: min(agents, 30))")
    p.add_argument("--ghosting", type=int, default=None, help="how many of them send a ghost (default: all; the placers are the first)")
    p.add_argument("--keep", type=int, default=2, help="each placer keeps at most this many of its own")
    p.add_argument("--ghost-hz", type=float, default=GHOST_HZ, help="ghosts a second per ghosting agent, at most 4 (default: the client's, 1000 / TICK.ghostMs; before 2026-11-03: 4)")
    p.add_argument("--refresh-s", type=float, default=REFRESH_S, help="seconds from an event to the re-read (default: TICK.refreshDebounceMs; before 2026-11-03: 0.1)")
    p.add_argument("--refresh-jitter-s", type=float, default=REFRESH_JITTER_S, help="plus up to this, drawn once per agent (default: TICK.refreshJitterMs; before: 0)")
    p.add_argument("--minutes", type=float, default=5.0)
    p.add_argument("--ramp", type=float, default=10.0, help="seconds over which the agents join")
    p.add_argument("--period", type=float, default=90.0, help="seconds per lap for the first kind (60's --period)")
    p.add_argument("--centre", default="-313,-471")
    p.add_argument("--radius", type=float, default=18.0)
    p.add_argument("--procs", type=int, default=None, help="processes (default: one per 10 agents)")
    p.add_argument("--http-conns", type=int, default=64, help="keep-alive connections per process")
    p.add_argument("--p95-ms", type=float, default=500.0)
    p.add_argument("--out", default=".", help="directory for load-<agents>.json and .txt")
    p.add_argument("--allow-shared", action="store_true")
    return p.parse_args(argv)


def main() -> int:
    a = parse()
    if not 0 < a.ghost_hz <= 4 or a.refresh_s < 0 or a.refresh_jitter_s < 0:
        print("Load: --ghost-hz is over 0 and at most 4 (the loop's tick), --refresh-s and --refresh-jitter-s at least 0", flush=True)
        return 2
    sim = load_sim()
    api = (a.api or sim.api_of(a.url)).rstrip("/")
    why = refusal(a.url, api, a.allow_shared)
    if why:
        print(f"Load: REFUSED ({why})", flush=True)
        return 2
    agents = min(a.agents, sim.MAX_AGENTS)
    procs = max(1, min(a.procs or math.ceil(agents / 10), agents, (os.cpu_count() or 4)))
    headers = {"Origin": a.origin} if a.origin else {}
    before = [s["id"] for s in httpx.get(f"{api}/submissions", headers=headers, timeout=30).json()]
    cfg = {"url": a.url, "origin": a.origin, "api": api, "agents": agents, "placers": min(agents, 30 if a.placers is None else a.placers),
           "ghosting": agents if a.ghosting is None else min(agents, a.ghosting),
           "keep": a.keep, "ramp_s": a.ramp, "period": a.period, "centre": a.centre, "radius": a.radius, "procs": procs,
           "http_conns": a.http_conns, "p95_ms": a.p95_ms, "stop_at": time.time() + a.minutes * 60,
           "ghost_hz": a.ghost_hz, "refresh_s": a.refresh_s, "refresh_jitter_s": a.refresh_jitter_s}
    ctx = mp.get_context("spawn")
    stop, out = ctx.Event(), ctx.Queue()
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    cuts = [round(agents * k / procs) for k in range(procs + 1)]
    workers = [ctx.Process(target=worker, args=(cfg, cuts[k], cuts[k + 1], stop, out), daemon=False) for k in range(procs)]
    t0 = time.time()
    print(f"Load: {agents} agents ({cfg['ghosting']} sending ghosts at {a.ghost_hz:g} Hz, {cfg['placers']} placing, re-reading {a.refresh_s:g} s + up to {a.refresh_jitter_s:g} s after an event) in {procs} processes for {a.minutes} min on {api}; {len(before)} drawings before", flush=True)
    for w in workers:
        w.start()
    results = []
    while len(results) < procs:
        try:
            results.append(out.get(timeout=1.0))
        except Exception:  # noqa: BLE001 - queue.Empty: still running
            if not any(w.is_alive() for w in workers) and out.empty():
                break
    for w in workers:
        w.join(timeout=30)
    wall = time.time() - t0
    after = [s["id"] for s in httpx.get(f"{api}/submissions", headers=headers, timeout=30).json()]
    s = summarise(cfg, results, before, after, min(wall, a.minutes * 60))
    if len(results) < procs:
        s["verdict"]["pass"] = False
        s["verdict"]["lost_processes"] = procs - len(results)
    txt = text_of(s)
    outdir = Path(a.out)
    outdir.mkdir(parents=True, exist_ok=True)
    (outdir / f"load-{agents}.json").write_text(json.dumps(s, indent=1))
    (outdir / f"load-{agents}.txt").write_text(txt + "\n")
    print(txt, flush=True)
    return 0 if s["verdict"]["pass"] else 1


if __name__ == "__main__":
    sys.exit(main())
