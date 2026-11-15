"""Measure POST /api/decide/place on the held-out place descriptions (places-held-out.json), per area and per decision
model: the share right (the place named, or nothing for a line that names none), the share at least in the right area
when the walk stopped part way, the share answered without a model, model calls, latency and dollars per 1,000 lines.

Models: none (the local steps only, what the app does without a credential), Clef-flash and Clef (scored choices, as
City Edit's place walk uses them), and small generative models on the same Workers AI account and free daily Neurons
(asked to answer with one option's key), as the free alternatives:

    CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... .venv/bin/python 65-speak-to-the-map/75-measure-the-place-walk.py \
        [--models none,clef-flash,clef,@cf/meta/llama-3.1-8b-instruct-fp8-fast,@cf/ibm-granite/granite-4.0-h-micro]

Each run starts from an empty cache, so every model call is real.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "40-vote-on-proposals")]
import runpy  # noqa: E402

runpy.run_path(str(ROOT / "00-set-up" / "05-find-numbered-modules.py"))
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import decide_cheaply as dc  # noqa: E402
import keep_the_votes  # noqa: E402
import walk_the_voice_index as wv  # noqa: E402

#: where the camera stands when a line is heard: each area's first view (36-open-at-the-ramp.ts, areas/<key>.json)
NEAR = {"exit12n": [-86, -86], "riverside-85-120": [293, 472]}
#: Workers AI's text models, dollars per million input and output tokens (pricing page, 2026-11-12)
GENERATIVE_USD = {"@cf/meta/llama-3.1-8b-instruct-fp8-fast": (0.045, 0.384), "@cf/ibm-granite/granite-4.0-h-micro": (0.017, 0.112),
                  "@cf/meta/llama-3.2-3b-instruct": (0.051, 0.335)}


class GenerativeModel(dc.DecisionModel):
    """A chat model asked for one option's key, read back as a choice with probability 0.9 (none when it names none)."""

    deadline_s = 6.0

    def decide(self, state: str, questions: dict) -> dc.Decision:
        (qid, q), = questions.items()
        opts = q["criteria"]
        listing = "\n".join(f"{k}: {v}" for k, v in opts.items())
        prompt = (f"{q['instructions']}\n\n{state}\n\nOPTIONS (key: text):\n{listing}\n\n"
                  "Reply with exactly one key from the options and nothing else.")
        try:
            res = self._call("POST", f"{dc.API}/accounts/{self.account}/ai/run/{self.model}",
                             {"messages": [{"role": "user", "content": prompt}], "max_tokens": 16, "temperature": 0}).get("result") or {}
        except Exception as e:  # noqa: BLE001 - measured as a failure
            return dc.Decision(ok=False, error=str(e))
        text = str(res.get("response") or "").strip().strip("`'\". ")
        key = text if text in opts else next((k for k in opts if re.search(rf"(?<![\w-]){re.escape(k)}(?![\w-])", text)), "none")
        usage = res.get("usage") or {}
        pin, pout = GENERATIVE_USD.get(self.model, (0.05, 0.4))
        usd = (usage.get("prompt_tokens", 0) * pin + usage.get("completion_tokens", 0) * pout) / 1e6
        return dc.Decision(answers={qid: {"choice": key, "probabilities": {key: 0.9}}}, input_tokens=int(usage.get("prompt_tokens", 0)), usd=usd)


def model_named(name: str) -> dc.DecisionModel:
    token, account = os.environ.get("CLOUDFLARE_API_TOKEN", ""), os.environ.get("CLOUDFLARE_ACCOUNT_ID")
    if name == "none":
        return dc.DecisionModel(token="", account=None)
    if name in ("clef", "clef-flash"):
        return dc.DecisionModel(token=token, account=account, model=f"@cf/cloudflare/{name}")
    return GenerativeModel(token=token, account=account, model=name)


def measure(name: str, area: str, lines: list[dict]) -> dict:
    with tempfile.TemporaryDirectory() as tmp:
        store = keep_the_votes.SqliteStore(Path(tmp) / "m.sqlite")
        app = FastAPI()
        app.state.store = store
        app.state.decider = dc.Decider(store, model_named(name), daily_usd=1.0, per_client_per_min=10_000, model_per_min=10_000)
        app.include_router(wv.router)
        c = TestClient(app)
        right = near = local = 0
        ms: list[float] = []
        wrong: list[str] = []
        calls_before = spend = 0.0
        for line in lines:
            t = time.perf_counter()
            out = c.post("/api/decide/place", json={"app": "measure", "area": "" if area == "exit12n" else area, "question": line["said"], "near": NEAR.get(area)},
                         headers={"Origin": "http://localhost:5173"}).json()
            ms.append((time.perf_counter() - t) * 1000)
            got = out["place"]["id"] if out.get("place") else None
            want = set(line["want"])
            ok = (got in want) if want else out["status"] == "none"
            right += ok
            local += out["by"] == "local" or (out["by"] == "fallback" and not want)
            if not ok and want and out.get("node"):
                node = wv_node(area, out["node"]["id"])
                near += bool(node and want & {x["id"] for x in leaves_under(node)})
            if not ok:
                wrong.append(f"{line['said']!r} → {got or out['status']} ({out['by']})")
        spend = dc.spent_today(store)
        calls = store_calls(store)
    n = len(lines)
    return {"model": name, "area": area, "lines": n, "right": round(right / n, 3), "rightOrRightArea": round((right + near) / n, 3),
            "noModel": round(local / n, 3), "modelCalls": calls, "msMean": round(sum(ms) / n, 1), "msMax": round(max(ms), 1),
            "usdPer1000": round(spend / n * 1000, 4), "wrong": wrong}


def store_calls(store) -> int:
    with store._tx() as cur:
        cur.execute(store._q("SELECT calls FROM decision_spend WHERE day = ?"), (dc.day_key(),))
        r = cur.fetchone()
    return int(dict(r)["calls"]) if r else 0


def wv_node(area: str, node_id: str) -> dict | None:
    def find(n):
        if n.get("id") == node_id:
            return n
        for k in wv.kids(n):
            got = find(k)
            if got:
                return got
        return None
    return find(wv.index_of("" if area == "exit12n" else area)["root"])


def leaves_under(n: dict) -> list[dict]:
    ks = wv.kids(n)
    return [x for k in ks for x in leaves_under(k)] if ks else [n]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", default="none,clef-flash,clef,@cf/meta/llama-3.1-8b-instruct-fp8-fast,@cf/ibm-granite/granite-4.0-h-micro")
    ap.add_argument("--lines", default=str(Path(__file__).with_name("places-held-out.json")))
    ap.add_argument("--json", help="write the results here too")
    args = ap.parse_args()
    held = json.loads(Path(args.lines).read_text())
    results = []
    for name in args.models.split(","):
        for area in [k for k in held if k != "about"]:
            r = measure(name, area, held[area])
            results.append(r)
            print(f"{name:45s} {area:18s} right {r['right']:.0%}  right or right area {r['rightOrRightArea']:.0%}  no model {r['noModel']:.0%}  "
                  f"calls {r['modelCalls']:3d}  mean {r['msMean']:6.0f} ms  max {r['msMax']:6.0f} ms  ${r['usdPer1000']:.4f}/1000")
            for w in r["wrong"]:
                print(f"      {w}")
    if args.json:
        Path(args.json).write_text(json.dumps(results, indent=1))


if __name__ == "__main__":
    main()
