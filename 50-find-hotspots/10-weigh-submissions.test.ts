import { describe, expect, it } from "vitest";
import { findHotspots } from "./00-find-hotspots";
import { DEFAULT_OPTIONS, type Vote } from "./05-define-the-contract";
import { weighSubmissions } from "./10-weigh-submissions";
import { ln, pt } from "./check-it-works/10-build-test-submissions";

describe("weigh submissions", () => {
  it("skips unusable input instead of throwing", () => {
    const bad = [
      { ...pt("z1", 0, 0), coords: [] },
      { ...ln("z2", 0, 0, 0, 0) },
      pt("ok", 1, 1),
      pt("ok", 50, 50),
    ];
    const r = findHotspots(bad);
    expect(r.skippedIds).toEqual(["z1", "z2"]);
    expect(r.duplicateIds).toEqual(["ok"]);
    expect(r.hotspots).toHaveLength(1);
    expect(r.hotspots[0]!.representative.coords[0]![0]).toBe(50); // the newer copy
  });

  it("clamps a mistyped width so one submission cannot coarsen everyone's heat", () => {
    const { heat } = findHotspots([pt("w1", 0, 0), pt("w2", 30, 0), pt("w3", 15, 10, { widthM: 1e5 })]);
    expect(heat.cellM).toBe(1);
  });

  it("weighs a removal by its net remove lead, the author's vote counted, and drops it while keep leads or ties", () => {
    const v = (voterId: string, dir: 1 | -1): Vote => ({ voterId, dir });
    // three voters each: the author removes (+1); b and c each remove or keep
    const leads = pt("r-leads", 0, 0, { authorId: "a", votes: [v("a", 1), v("b", 1), v("c", -1)] });
    // c's two entries sum to nothing: one remove against one keep
    const tie = pt("r-tie", 10, 0, { authorId: "a", votes: [v("a", 1), v("b", -1), v("c", 1), v("c", -1)] });
    const keeps = pt("r-keeps", 20, 0, { authorId: "a", votes: [v("a", 1), v("b", -1), v("c", -1)] });
    // made by a keep: its only vote is its author's −1
    const keptOnly = pt("r-kept", 30, 0, { authorId: "a", votes: [v("a", -1)] });
    const subs = [leads, tie, keeps, keptOnly].map((s) => ({ ...s, removal: true }));
    for (const voteWeight of [1, 2]) {
      const r = weighSubmissions(subs, { ...DEFAULT_OPTIONS, voteWeight });
      expect(r.items.map((it) => it.sub.id)).toEqual(["r-leads"]);
      expect(r.items[0]!.weight).toBe(voteWeight * 1);
      expect(r.items[0]!.net).toBe(1);
      expect(r.skippedIds).toEqual(["r-keeps", "r-kept", "r-tie"]);
    }
    // a fade still scales it
    expect(weighSubmissions(subs, { ...DEFAULT_OPTIONS, fade: { "r-leads": 0.5 } }).items[0]!.weight).toBe(0.5);
    // the same drawings without `removal` weigh as every other drawing: author skipped, authoring +1, floored
    const old = weighSubmissions([leads, tie, keeps, keptOnly], DEFAULT_OPTIONS);
    expect(old.skippedIds).toEqual([]);
    expect(old.items.map((it) => [it.sub.id, it.weight, it.net])).toEqual([
      ["r-keeps", 0.25, -1],
      ["r-kept", 1, 1],
      ["r-leads", 1, 1],
      ["r-tie", 0.25, 0],
    ]);
    // and nothing downstream sees a dropped removal
    const found = findHotspots(subs);
    expect(found.hotspots.flatMap((h) => h.allocatedIds)).toEqual(["r-leads"]);
  });
});
