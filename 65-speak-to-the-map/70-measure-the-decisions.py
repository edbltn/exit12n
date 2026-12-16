"""Measure voice decisions on the labelled lines: the naive "always ask the model" baseline against the cheap-first
pipeline of 40-vote-on-proposals/51-decide-cheaply.py, for accuracy, the share answered without a model, median and
p95 latency, and dollars per 1,000 decisions.

    CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... .venv/bin/python 65-speak-to-the-map/70-measure-the-decisions.py [--out result.json]

Without the token it measures the pipeline without a model (the fallback), which is what the app does with the
credential unset. Lines come from utterances.json, choices from choices-for-the-eval.json (what the page sends for
the made-up proposals of proposals-for-the-eval.json). An answer counts as the app would act on it: one below the page's confidence
floor (MIN_ACT_CONFIDENCE in 30-follow-the-voice.ts) is "do nothing". Latency is measured in this process: the
model rows are the HTTPS round trip to Workers AI from this machine; the API's own hop is not in them.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import statistics
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT / "40-vote-on-proposals"))
import runpy  # noqa: E402

runpy.run_path(str(ROOT / "00-set-up" / "05-find-numbered-modules.py"))  # `import decide_cheaply` finds 51-decide-cheaply.py

import decide_cheaply as dc  # noqa: E402
import keep_the_votes  # noqa: E402

MIN_ACT_CONFIDENCE = 0.3  # 30-follow-the-voice.ts
FLASH, CLEF = "@cf/cloudflare/clef-flash", "@cf/cloudflare/clef"


def load(lines_file: str = "utterances.json") -> tuple[list[dc.Choice], list[tuple[str, str | None]]]:
    raw = json.loads((HERE / "choices-for-the-eval.json").read_text())["choices"]
    choices = [dc.Choice(c["id"], c["label"], c.get("description", ""), c.get("keywords", [])) for c in raw]
    by_name = {c.label.removeprefix("Show me ").lower(): c.id for c in choices if c.id.startswith("go:")}
    lines = []
    for u in json.loads((HERE / lines_file).read_text())["utterances"]:
        e = u["expect"]
        if e and e.startswith("go="):
            e = by_name[e[3:].lower()]
        assert e is None or any(c.id == e for c in choices), e
        lines.append((u["text"], e))
    return choices, lines


def acted(value, confidence: float):
    return value if value is not None and confidence >= MIN_ACT_CONFIDENCE else None


def summary(name: str, rows: list[dict]) -> dict:
    ms = sorted(r["ms"] for r in rows)
    n = len(rows)
    return {
        "row": name, "n": n,
        "accuracy": sum(r["ok"] for r in rows) / n,
        "no_model": sum(r["by"] != "model" or r["cached"] for r in rows) / n,
        "median_ms": statistics.median(ms),
        "p95_ms": ms[min(n - 1, int(round(0.95 * n)) - 1)],
        "usd_per_1000": 1000 * sum(r["usd"] for r in rows) / n,
        "misses": [(r["text"], r["expect"], r["got"]) for r in rows if not r["ok"]],
    }


def always_the_model(model_id: str, choices, lines) -> list[dict]:
    m = dc.DecisionModel(model=model_id)
    m.deadline_s = 10.0
    rows = []
    for text, expect in lines:
        t = time.perf_counter()
        d = m.decide(dc.model_state("exit12n", text, ""), dc.model_questions("action", "", choices))
        ms = (time.perf_counter() - t) * 1000
        got = dc.read_model("action", d)
        value = acted(*got) if got else None
        rows.append({"text": text, "expect": expect, "got": value, "ok": value == expect, "by": "model" if d.ok else "failed",
                     "cached": False, "ms": ms, "usd": d.usd})
    return rows


async def through_the_pipeline(decider: dc.Decider, choices, lines) -> list[dict]:
    rows = []
    for text, expect in lines:
        t = time.perf_counter()
        a = await decider.decide("exit12n", "action", text, choices)
        ms = (time.perf_counter() - t) * 1000
        value = acted(a.value, a.confidence)
        rows.append({"text": text, "expect": expect, "got": value, "ok": value == expect, "by": a.by, "cached": a.cached, "ms": ms, "usd": a.usd})
    return rows


def table(results: list[dict]) -> str:
    out = ["| Row | Accuracy | Answered without a model | Median ms | p95 ms | $ per 1,000 |", "|---|---|---|---|---|---|"]
    for r in results:
        out.append(f"| {r['row']} | {r['accuracy']:.1%} | {r['no_model']:.0%} | {r['median_ms']:.1f} | {r['p95_ms']:.1f} | {r['usd_per_1000']:.4f} |")
    return "\n".join(out)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, help="write every row and miss as JSON here")
    ap.add_argument("--lines", default="utterances.json", help="the labelled lines (utterances-held-out.json is the held-out set)")
    args = ap.parse_args()
    choices, lines = load(args.lines)
    print(f"{len(lines)} labelled lines, {len(choices)} choices")
    results = []
    with tempfile.TemporaryDirectory() as tmp:
        if os.environ.get("CLOUDFLARE_API_TOKEN"):
            for model_id, name in [(CLEF, "Always Clef"), (FLASH, "Always Clef-flash")]:
                results.append(summary(name, always_the_model(model_id, choices, lines)))
            for model_id, name in [(FLASH, "Pipeline, Clef-flash (empty cache)"), (CLEF, "Pipeline, Clef (empty cache)")]:
                store = keep_the_votes.SqliteStore(Path(tmp) / f"{model_id.rsplit('/', 1)[-1]}.sqlite")
                decider = dc.Decider(store, dc.DecisionModel(model=model_id), daily_usd=5.0, per_client_per_min=10_000, model_per_min=10_000)
                results.append(summary(name, asyncio.run(through_the_pipeline(decider, choices, lines))))
                if model_id == FLASH:  # the same lines again: what a repeat costs once the cache has them
                    results.append(summary("Pipeline, Clef-flash, lines heard before", asyncio.run(through_the_pipeline(decider, choices, lines))))
        else:
            print("CLOUDFLARE_API_TOKEN is unset: measuring the pipeline without a model only")
        store = keep_the_votes.SqliteStore(Path(tmp) / "none.sqlite")
        bare = dc.Decider(store, dc.DecisionModel(token=""), per_client_per_min=10_000, model_per_min=10_000)
        results.append(summary("Pipeline, no credential (fallback)", asyncio.run(through_the_pipeline(bare, choices, lines))))
    print(table(results))
    for r in results:
        print(f"\n{r['row']}: {len(r['misses'])} misses")
        for text, expect, got in r["misses"]:
            print(f"  {text!r}: expected {expect}, got {got}")
    if args.out:
        args.out.write_text(json.dumps(results, indent=1))


if __name__ == "__main__":
    main()
