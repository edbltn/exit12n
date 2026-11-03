import { describe, expect, it } from "vitest";
import { findHotspots } from "@find-hotspots/00-find-hotspots";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import { filterThePair, filterTheView, isMineRow, keptPair, keptView, rememberPair, rememberView, VIEW_KEY } from "./30-filter-by-the-view";

const me = { authorId: "me-author", voterId: "me-voter" };
let n = 0;
const dot = (x: number, typeId: string, authorId: string, voters: string[], against: string[] = []): Submission => ({
  id: `sub-${String(++n).padStart(4, "0")}`, kind: "point", typeId, widthM: 4, shape: "circle", color: "#336633", coords: [[x, 0, 0]],
  authorId, createdAt: n, note: null,
  votes: [...voters.map((voterId) => ({ voterId, dir: 1 as const })), ...against.map((voterId) => ({ voterId, dir: -1 as const }))],
});
const run = (subs: Submission[]) => findHotspots(subs, { cellM: 1, bounds: { minX: -20, minY: -20, maxX: 120, maxY: 20 } });

describe("the two views", () => {
  // a crowd of three agreeing on trees at x≈0; a lone bench at x=60; a contested spot at x=100; my own bench at x=30
  const crowd = [dot(0, "add-tree", "a", ["a", "b"]), dot(1, "add-tree", "b", ["b", "c"]), dot(2, "add-tree", "c", ["c"])];
  const lone = dot(60, "add-bench", "d", ["d"]);
  const fight = [dot(100, "add-tree", "e", ["e", "f"], ["g", "h"]), dot(101, "add-bench", "g", ["g", "h"])];
  const mine = dot(30, "add-bench", me.authorId, [me.voterId]);
  const votedByMe = dot(80, "add-planter", "k", ["k", me.voterId]);
  const all = [...crowd, lone, ...fight, mine, votedByMe];

  it("counts a drawing as mine when I drew it or voted on it", () => {
    expect([isMineRow(mine, me), isMineRow(votedByMe, me), isMineRow(lone, me)]).toEqual([true, true, false]);
  });

  it("Mine: only my drawings and votes, at full strength, and the heat only from them", () => {
    const v = filterTheView("mine", all, me, run(all));
    expect(all.map((s) => v.lookOf(s))).toEqual(all.map((s) => (s === mine || s === votedByMe ? "full" : "hidden")));
    expect(v.heatRows.map((s) => s.id).sort()).toEqual([mine.id, votedByMe.id].sort());
  });

  it("Others': others' drawings only inside clusters of high activity and low conflict; mine faint elsewhere", () => {
    const v = filterTheView("others", all, me, run(all));
    for (const s of crowd) expect(v.lookOf(s)).toBe("full");
    expect(v.lookOf(lone)).toBe(v.outside);
    for (const s of fight) expect(v.lookOf(s)).toBe(v.outside);
    expect(v.lookOf(mine)).toBe("faint");
    // two voters (k and I) on the planter are enough while the map has ten voters: it is emerging, and mine
    expect(v.lookOf(votedByMe)).toBe("full");
    expect(v.heatRows.map((s) => s.id).sort()).toEqual([...crowd, votedByMe].map((s) => s.id).sort());
  });

  it("shows my drawing in full when it is part of an emerging consensus", () => {
    const joined = dot(1.5, "add-tree", me.authorId, [me.voterId]);
    const subs = [...crowd, joined];
    const v = filterTheView("others", subs, me, run(subs));
    expect(v.lookOf(joined)).toBe("full");
    expect(v.heatRows).toContain(joined);
  });

  it("treats a drawing the finder has not seen yet (one being placed) by its owner alone", () => {
    const fresh = dot(10, "add-tree", me.authorId, []);
    const theirs = dot(12, "add-tree", "z", []);
    expect(filterTheView("mine", crowd, me, run(crowd)).lookOf(fresh)).toBe("full");
    expect(filterTheView("others", crowd, me, run(crowd)).lookOf(fresh)).toBe("faint");
    expect(filterTheView("others", crowd, me, run(crowd)).lookOf(theirs)).toBe(filterTheView("others", crowd, me, null).outside);
  });

  it("works on an empty map", () => {
    const v = filterTheView("others", [], me, null);
    expect(v.heatRows).toEqual([]);
  });
});

describe("remembering the view", () => {
  it("keeps the choice between visits and starts on Others'", () => {
    const store = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    expect(keptView()).toBe("others");
    rememberView("mine");
    expect(store.get(VIEW_KEY)).toBe("mine");
    expect(keptView()).toBe("mine");
    store.set(VIEW_KEY, "nonsense");
    expect(keptView()).toBe("others");
    delete (globalThis as { localStorage?: unknown }).localStorage;
    expect(keptView()).toBe("others"); // no storage at all (a private window)
  });
});

describe("the toolbar's two switches, Mine and Others'", () => {
  const crowd = [dot(0, "add-tree", "a", ["a", "b"]), dot(1, "add-tree", "b", ["b", "c"]), dot(2, "add-tree", "c", ["c"])];
  const joined = dot(1.5, "add-tree", me.authorId, [me.voterId, "a"]);
  const theirsIVoted = dot(1.2, "add-tree", "d", ["d", me.voterId]);
  const lone = dot(60, "add-bench", me.authorId, [me.voterId]);
  const all = [...crowd, joined, theirsIVoted, lone];
  const result = run(all);
  const ids = (rows: Submission[]) => rows.map((s) => s.id).sort();

  it("both on is today's Others' view for others' drawings, and mine always in full (the lead, 2026-11-03)", () => {
    const both = filterThePair({ mine: true, others: true }, all, me, result), others = filterTheView("others", all, me, result);
    // the lone bench is mine and outside every emerging cluster: faint in the Others' view, full here
    expect(others.lookOf(lone)).toBe("faint");
    expect(both.lookOf(lone)).toBe("full");
    expect(both.lookOf(joined)).toBe("full");
    const theirs = all.filter((s) => s.authorId !== me.authorId);
    expect(theirs.map((s) => both.lookOf(s))).toEqual(theirs.map((s) => others.lookOf(s)));
    // the heat is found as before
    expect(ids(both.heatRows)).toEqual(ids(others.heatRows));
  });
  it("only Mine is today's Mine view", () => {
    const v = filterThePair({ mine: true, others: false }, all, me, result), mine = filterTheView("mine", all, me, result);
    expect(all.map((s) => v.lookOf(s))).toEqual(all.map((s) => mine.lookOf(s)));
    expect(ids(v.heatRows)).toEqual(ids(mine.heatRows));
  });
  it("only Others' hides my drawings and takes my votes out of the heat", () => {
    const v = filterThePair({ mine: false, others: true }, all, me, result);
    expect(v.lookOf(joined)).toBe("hidden");
    expect(v.lookOf(lone)).toBe("hidden");
    expect(v.lookOf(crowd[0]!)).toBe("full");
    expect(v.heatRows.map((s) => s.id)).not.toContain(joined.id);
    expect(v.heatRows.flatMap((s) => s.votes).some((x) => x.voterId === me.voterId)).toBe(false);
    // their drawing I voted for stays, with their own + only
    expect(v.heatRows.find((s) => s.id === theirsIVoted.id)?.votes).toEqual([{ voterId: "d", dir: 1 }]);
  });
  it("both off shows nothing and finds no heat", () => {
    const v = filterThePair({ mine: false, others: false }, all, me, result);
    expect(all.map((s) => v.lookOf(s)).every((l) => l === "hidden")).toBe(true);
    expect(v.heatRows).toEqual([]);
  });
  it("keeps the pair under the old key, and reads the old single choice", () => {
    const store = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    try {
      expect(keptPair()).toEqual({ mine: true, others: true });
      store.set(VIEW_KEY, "mine");
      expect(keptPair()).toEqual({ mine: true, others: false });
      store.set(VIEW_KEY, "others");
      expect(keptPair()).toEqual({ mine: true, others: true });
      rememberPair({ mine: false, others: true });
      expect(JSON.parse(store.get(VIEW_KEY)!)).toEqual({ mine: false, others: true });
      expect(keptPair()).toEqual({ mine: false, others: true });
      rememberPair({ mine: false, others: false });
      expect(keptPair()).toEqual({ mine: false, others: false });
      store.set(VIEW_KEY, "{broken");
      expect(keptPair()).toEqual({ mine: true, others: true });
      store.set(VIEW_KEY, '{"mine":"yes","others":true}');
      expect(keptPair()).toEqual({ mine: true, others: true });
    } finally { delete (globalThis as { localStorage?: unknown }).localStorage; }
    expect(keptPair()).toEqual({ mine: true, others: true });
  });
});
