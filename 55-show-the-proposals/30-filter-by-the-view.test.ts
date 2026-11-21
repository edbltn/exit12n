import { describe, expect, it } from "vitest";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import { filterThePair, isMineRow, keptPair, opacityOfLook, rememberPair, VIEW_KEY } from "./30-filter-by-the-view";

const me = { authorId: "me-author", voterId: "me-voter" };
let n = 0;
const dot = (authorId: string, voters: string[]): Submission => ({
  id: `sub-${String(++n).padStart(4, "0")}`, kind: "point", typeId: "add-tree", widthM: 4, shape: "circle", color: "#336633", coords: [[n, 0, 0]],
  authorId, createdAt: n, note: null, votes: voters.map((voterId) => ({ voterId, dir: 1 as const })),
});
const drawn = dot(me.authorId, [me.voterId]);
const voted = dot("k", ["k", me.voterId]);
const theirs = dot("d", ["d"]);
const alone = dot("e", []); // nobody's + yet: nobody's agreement, still others'
const all = [drawn, voted, theirs, alone];

describe("the toolbar's two switches, Mine and Others'", () => {
  it("counts a drawing as mine when I drew it or voted on it", () => {
    expect([isMineRow(drawn, me), isMineRow(voted, me), isMineRow(theirs, me)]).toEqual([true, true, false]);
  });
  it("both on: every drawing in full, wherever people agree or not", () => {
    const v = filterThePair({ mine: true, others: true }, me);
    expect(all.map((s) => v.lookOf(s))).toEqual(["full", "full", "full", "full"]);
  });
  it("only Mine: the drawings I made or voted on, in full; the rest hidden", () => {
    const v = filterThePair({ mine: true, others: false }, me);
    expect(all.map((s) => v.lookOf(s))).toEqual(["full", "full", "hidden", "hidden"]);
  });
  it("only Others': the drawings I made hidden, everyone else's in full (one I only voted on is theirs)", () => {
    const v = filterThePair({ mine: false, others: true }, me);
    expect(all.map((s) => v.lookOf(s))).toEqual(["hidden", "full", "full", "full"]);
  });
  it("both off: nothing", () => {
    const v = filterThePair({ mine: false, others: false }, me);
    expect(all.map((s) => v.lookOf(s))).toEqual(["hidden", "hidden", "hidden", "hidden"]);
  });
  it("with no one signed in nothing is mine", () => {
    expect(filterThePair({ mine: true, others: false }, null).lookOf(drawn)).toBe("hidden");
    expect(filterThePair({ mine: true, others: true }, null).lookOf(drawn)).toBe("full");
  });
  it("paints a look at full strength or not at all", () => {
    expect([opacityOfLook("full"), opacityOfLook("hidden")]).toEqual([1, 0]);
  });
});

describe("remembering the pair", () => {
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
