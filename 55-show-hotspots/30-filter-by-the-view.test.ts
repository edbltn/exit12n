import { describe, expect, it } from "vitest";
import { findHotspots } from "@find-hotspots/00-find-hotspots";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import { filterTheView, isMineRow, keptView, rememberView, VIEW_KEY } from "./30-filter-by-the-view";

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
