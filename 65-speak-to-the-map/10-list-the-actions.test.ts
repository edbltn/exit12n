import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import { listTheActions, MAX_PROPOSALS, placesFor, sayBack, spoken, writes } from "./10-list-the-actions";

const sub = (id: string, typeId: string, net: number, label?: string): Submission => ({
  id, kind: "point", typeId, label, widthM: 4, coords: [[0, 0, 0]], authorId: "a", createdAt: 1,
  votes: Array.from({ length: Math.abs(net) }, (_, i) => ({ voterId: `v${i}`, dir: net > 0 ? 1 : -1 })), note: null,
} as Submission);

describe("listTheActions", () => {
  const subs = [sub("p1", "food-truck", 1), sub("p2", "food-truck", 4), sub("p3", "basketball-court", 2), sub("p4", "create-your-own", 0, "Close it to cars")];
  const list = listTheActions(subs);

  it("offers the fixed actions, the places, each proposal name once (its most voted) and every placeable type", () => {
    const ids = list.choices.map((c) => c.id);
    for (const id of ["top", "first-view", "vote-up", "vote-down", "hide-trees", "show-trees", "hide-buildings", "show-buildings", "hide-both", "show-both", "place:ramp", "add:add-bench", "add:basketball-court"]) expect(ids).toContain(id);
    expect(ids.filter((i) => i.startsWith("go:"))).toEqual(["go:p3", "go:p4", "go:p2"]) // by name: Basketball court, Close it to cars, Food truck;
    expect(list.actionOf("go:p2")).toEqual({ kind: "go-proposal", id: "p2", name: "Food truck" });
    expect(list.actionOf("add:add-bench")).toEqual({ kind: "add", typeId: "add-bench", name: "bench" });
    expect(list.actionOf("add:create-your-own")).toBeUndefined();
    expect(list.actionOf("nothing")).toBeUndefined();
  });

  it("fits what the endpoint accepts", () => {
    const many = Array.from({ length: 200 }, (_, i) => sub(`q${i}`, "create-your-own", i, `Idea number ${i}`));
    const big = listTheActions(many);
    expect(big.choices.filter((c) => c.id.startsWith("go:"))).toHaveLength(MAX_PROPOSALS);
    expect(big.choices.length).toBeLessThanOrEqual(254);
    const ids = big.choices.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of big.choices) {
      expect(c.label.length).toBeLessThanOrEqual(120);
      expect((c.description ?? "").length).toBeLessThanOrEqual(300);
      expect((c.keywords ?? []).length).toBeLessThanOrEqual(24);
      for (const k of c.keywords ?? []) expect(k.length).toBeLessThanOrEqual(60);
    }
  });

  it("is the same list for the same drawings, so the endpoint's cache holds", () => {
    expect(JSON.stringify(listTheActions([...subs].reverse()).choices)).toBe(JSON.stringify(list.choices));
  });
});

describe("the ways people ask for the first view and for the whole map", () => {
  // found by probing on 2026-11-16: these fell through the local match ("not sure what to do with that")
  it("include going home, starting again and the beginning", () => {
    const first = listTheActions([]).choices.find((c) => c.id === "first-view")!;
    for (const said of ["back to the beginning", "take me home", "start again"]) expect(first.keywords, said).toContain(said);
  });
  it("include the full map and the entire park, on an area's page", () => {
    const whole = listTheActions([], placesFor(["start", "whole"])).choices.find((c) => c.id === "place:whole")!;
    for (const said of ["the full map", "the entire park", "zoom all the way out"]) expect(whole.keywords, said).toContain(said);
  });
});

describe("what voice says back", () => {
  it("asks before anything that writes", () => {
    expect(writes({ kind: "vote", dir: 1 })).toBe(true);
    expect(writes({ kind: "add", typeId: "add-bench", name: "bench" })).toBe(true);
    expect(writes({ kind: "layer", layer: "trees", on: false })).toBe(false);
    expect(sayBack({ kind: "vote", dir: 1 }, "Food truck")).toBe("Vote + on Food truck?");
    expect(sayBack({ kind: "vote", dir: -1 }, null)).toBe("Open a proposal first, then vote");
    expect(sayBack({ kind: "layer", layer: "both", on: false }, null)).toBe("Hiding the trees and buildings");
    expect(spoken("Add bench")).toBe("bench");
  });
});

// The evaluation (70-measure-the-decisions.py) decides over the choices the page would send for production's drawings
// of 2026-11-10; this keeps its copy in step with the code (WRITE_EVAL_CHOICES=1 rewrites it).
describe("the evaluation's choices", () => {
  it("are what the page would send", () => {
    const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
    const snap = JSON.parse(readFileSync(here("./proposals-for-the-eval.json"), "utf8")) as { proposals: { id: string; kind: "point" | "line"; typeId: string; label: string | null; net: number; createdAt: number }[] };
    const subs = snap.proposals.map((p) => ({ ...sub(p.id, p.typeId, p.net, p.label ?? undefined), kind: p.kind, createdAt: p.createdAt }));
    const text = JSON.stringify({ about: "The choices 65-speak-to-the-map/10-list-the-actions.ts builds for proposals-for-the-eval.json (written by its test).", choices: listTheActions(subs).choices }, null, 1) + "\n";
    if (process.env.WRITE_EVAL_CHOICES) writeFileSync(here("./choices-for-the-eval.json"), text);
    expect(readFileSync(here("./choices-for-the-eval.json"), "utf8")).toBe(text);
  });
});
