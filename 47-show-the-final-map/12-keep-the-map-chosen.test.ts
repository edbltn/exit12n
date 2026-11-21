import { describe, expect, it } from "vitest";
import { OverlapTable } from "@choose-the-top-map/00-choose-the-top-map";
import { DrawingTool } from "@draw-proposals/40-keep-the-drawing-state";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import { asThePageReadsIt } from "./30-share-the-top-proposals";
import { chooseTheFinalMap } from "./10-choose-the-final-map";
import { FinalChooser, finalFilterOf } from "./12-keep-the-map-chosen";
import { voteOnly } from "./00-show-the-final-map";
import feed from "./fixtures/production-2026-11-21.json";

/** Production's 104 proposals as read on 11/21 (GET /submissions; voter and author hashes replaced by p1, p2, …). */
const production = (): Submission[] => asThePageReadsIt(feed) as Submission[];

/** A tool as the page makes it, its changes counted and handed to `onChange`. */
function pageTool(onChange: () => void = () => {}) {
  const changes = { n: 0 };
  const store = voteOnly({ list: async () => production(), vote: async () => { throw new Error("no votes here"); } });
  const tool = new DrawingTool({
    store, authorId: "final-map-nobody", voterId: "nobody", route: () => Promise.reject(new Error("no")),
    toXYZ: (p) => [p.lon, p.lat, 0], toLatLon: ([x, y]) => ({ lat: y, lon: x }), inRegion: () => false,
    onChange: () => { changes.n++; onChange(); }, onError: (e) => { throw e; },
  });
  return { tool, changes };
}

describe("the final map on production's proposals (the 11/21 freeze)", () => {
  it("is chosen in under 200 ms in node, cold (a new overlap table)", () => {
    const subs = production();
    const t0 = performance.now();
    const top = chooseTheFinalMap(subs, [], new OverlapTable());
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(200);
    expect(top.selected.length).toBeGreaterThan(0);
    expect(top.approximate).toBe(false);
  });

  it("the old filter (phase NaN) is never the same filter twice: the cause of the freeze", () => {
    const { tool, changes } = pageTool();
    const top = chooseTheFinalMap(production());
    tool.setTopFilter({ selected: new Set(top.selected), phase: Number.NaN });
    const after = changes.n;
    tool.setTopFilter({ selected: new Set(top.selected), phase: Number.NaN });
    expect(changes.n).toBe(after + 1); // a "change" for nothing: the page then chose again, and again
  });

  it("the page's filter is: set twice, it changes nothing the second time", () => {
    const { tool, changes } = pageTool();
    const top = chooseTheFinalMap(production());
    tool.setTopFilter(finalFilterOf(top));
    const after = changes.n;
    tool.setTopFilter(finalFilterOf(top));
    expect(changes.n).toBe(after);
  });

  it("settles: the proposals come in, the map is chosen once, and the changes stop", async () => {
    let chooser: FinalChooser | null = null;
    let scheduled = 0;
    const { tool } = pageTool(() => chooser?.changed());
    // a scheduler that gives up after 50 turns, so a loop fails the test instead of hanging it
    chooser = new FinalChooser(tool, new OverlapTable(), () => {}, (f) => { if (++scheduled <= 50) queueMicrotask(f); });
    tool.absorb(production());
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(chooser.runs).toBe(1);
    expect(scheduled).toBeLessThanOrEqual(2);
    expect(chooser.top!.selected).toEqual(chooseTheFinalMap(production()).selected);
  });

  it("chooses again when a vote changes, not when nothing did", async () => {
    let chooser: FinalChooser | null = null;
    const { tool } = pageTool(() => chooser?.changed());
    chooser = new FinalChooser(tool, new OverlapTable(), () => {});
    const subs = production();
    tool.absorb(subs);
    for (let i = 0; i < 10; i++) await Promise.resolve();
    tool.absorb(production()); // the same list again (a poll): nothing to choose
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(chooser.runs).toBe(1);
    const loser = subs.find((s) => !chooser!.top!.selected.includes(s.id) && s.votes.length === 0) ?? subs[0]!;
    tool.absorb(subs.map((s) => (s.id === loser.id ? { ...s, votes: [...s.votes, { voterId: "p99", dir: 1 as const }] } : s)));
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(chooser.runs).toBe(2);
  });
});
