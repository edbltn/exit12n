import { describe, expect, it } from "vitest";
import { App } from "@show-the-ground/05-keep-the-app-state";
import { MENU_SECTIONS, menuRowOf, placeOf } from "@show-the-ground/68-order-the-menu";
import { OverlapTable, chooseTopMap, finalTurnOf, topInputOf, type FeedSubmission } from "@choose-the-top-map/00-choose-the-top-map";
import { MemoryStore, type Submission } from "@vote-on-proposals/20-describe-a-submission";
import type { XYZ } from "@show-the-ground/10-measure-in-metres";
import { DrawingTool, topShows, type LatLon } from "./40-keep-the-drawing-state";
import { VOTES_ONLY, addressIn, filterShown, topOnlyRowHtml, turnShown, voteLineHtml, voteLineWords, voteModeIn, voteModeOf, topOnlyAtFirst } from "./87-vote-on-everything";
import feed from "../45-choose-the-top-map/fixtures/production-2026-11-21.json";

describe("the app's state: Vote mode", () => {
  it("starts off, and says so only when it changes", () => {
    const app = new App(), seen: boolean[] = [];
    expect(app.state.voteMode).toBe(false);
    app.on("vote-mode", (on) => seen.push(on));
    app.setVoteMode(true); app.setVoteMode(true); app.setVoteMode(false);
    expect(seen).toEqual([true, false]);
    expect(app.state.voteMode).toBe(false);
  });
});

describe("the turn the map shows", () => {
  const base = { voteMode: false, admin: false, mapPhase: null as number | null, myPhase: 2, finalTurn: 9 };
  it("is my own turn for a visitor, whatever turn an admin's stepper left in the state", () => {
    expect(turnShown(base)).toBe(2);
    expect(turnShown({ ...base, mapPhase: 5 })).toBe(2);
  });
  it("is the turn an admin browses, else the admin's own", () => {
    expect(turnShown({ ...base, admin: true, mapPhase: 5 })).toBe(5);
    expect(turnShown({ ...base, admin: true })).toBe(2);
  });
  it("is the final turn in Vote mode, for a visitor and for an admin browsing another", () => {
    expect(turnShown({ ...base, voteMode: true })).toBe(9);
    expect(turnShown({ ...base, voteMode: true, admin: true, mapPhase: 5 })).toBe(9);
  });
});

describe("the filter the map takes", () => {
  const subs = [
    { id: "mine-lost", authorId: "me", phase: 1 }, { id: "theirs-won", authorId: "a", phase: 0 }, { id: "theirs-lost", authorId: "b", phase: 1 },
    { id: "theirs-later", authorId: "c", phase: 4 },
  ];
  const mine = (s: { authorId?: string }) => s.authorId === "me";
  const top = { selected: ["theirs-won"], phase: 2 };
  const visitor = { voteMode: false, admin: false, browsing: false, showAll: false };
  const ctx = { mine, protectedIds: new Set<string>() };
  const shown = (f: ReturnType<typeof filterShown>) => subs.filter((s) => (!f || mine(s) || s.phase < f.phase) && topShows(s, f, ctx) > 0).map((s) => s.id);

  it("at my own turn with Top proposals only: the top map and my own, as before", () => {
    const f = filterShown(top, visitor, subs, mine);
    expect(f).toEqual({ selected: new Set(["theirs-won"]), phase: 2, onlyChosen: false });
    expect(shown(f)).toEqual(["mine-lost", "theirs-won"]);
  });
  it("at my own turn with it off: every proposal my turn lets me see, chosen or not, and none placed later", () => {
    const f = filterShown(top, { ...visitor, showAll: true }, subs, mine);
    expect(shown(f)).toEqual(["mine-lost", "theirs-won", "theirs-lost"]);
    expect(f?.phase).toBe(2);
  });
  it("an admin with it off sees every proposal whatever the turn, as before", () => {
    expect(filterShown(top, { ...visitor, admin: true, showAll: true }, subs, mine)).toBeNull();
  });
  it("an admin browsing a turn sees that turn's map and nothing else", () => {
    const f = filterShown(top, { ...visitor, admin: true, browsing: true }, subs, mine);
    expect(f?.onlyChosen).toBe(true);
    expect(shown(f)).toEqual(["theirs-won"]);
  });
  it("in Vote mode: every proposal; with Top proposals only, exactly the top map, nothing kept for being mine", () => {
    const final = { selected: ["theirs-won", "theirs-later"], phase: 5 };
    expect(shown(filterShown(final, { ...visitor, voteMode: true, showAll: true }, subs, mine))).toEqual(subs.map((s) => s.id));
    const f = filterShown(final, { ...visitor, voteMode: true }, subs, mine);
    expect(f).toEqual({ selected: new Set(final.selected), phase: 5, onlyChosen: true });
    expect(shown(f)).toEqual(["theirs-won", "theirs-later"]);
  });
});

describe("Vote mode on production's proposals of 11/21", () => {
  const production = (feed as unknown as (FeedSubmission & { lengthM?: number | null })[]).map((s) => ({ ...s, lengthM: s.lengthM ?? undefined, authorId: s.authorId ?? "", phase: s.phase ?? undefined }));
  const { proposals, votes, ghosts } = topInputOf(production, []);
  const turn = turnShown({ voteMode: true, admin: false, mapPhase: null, myPhase: 0, finalTurn: finalTurnOf(proposals, votes, ghosts) });
  const top = chooseTopMap(proposals, votes, ghosts, { viewerId: "newcomer", viewerOwnIds: [], phase: turn, overlaps: new OverlapTable() });
  const mine = () => false;
  const drawn = (f: ReturnType<typeof filterShown>) => production.filter((s) => (!f || (s.phase ?? 0) < f.phase) && topShows(s, f, { mine, protectedIds: new Set() }) > 0).map((s) => s.id);

  it("shows a newcomer all 104, each one open to a vote", () => {
    expect(drawn(filterShown(top, { voteMode: true, admin: false, browsing: false, showAll: true }, production, mine)).length).toBe(104);
  });
  it("with Top proposals only shows exactly step 45's answer: 77", () => {
    const ids = drawn(filterShown(top, { voteMode: true, admin: false, browsing: false, showAll: false }, production, mine));
    expect(ids.length).toBe(77);
    expect([...ids].sort()).toEqual([...top.selected].sort());
  });
  it("a newcomer outside Vote mode still sees nothing of anyone else's, with the switch on or off", () => {
    const mineTop = chooseTopMap(proposals, votes, ghosts, { viewerId: "newcomer", viewerOwnIds: [], phase: 0, overlaps: new OverlapTable() });
    for (const showAll of [false, true]) expect(drawn(filterShown(mineTop, { voteMode: false, admin: false, browsing: false, showAll }, production, mine))).toEqual([]);
  });
});

describe("the link", () => {
  it("is the page's own address with ?mode=vote, wherever the app is served, everything else kept", () => {
    expect(addressIn("https://exit12n.org/", true)).toBe("https://exit12n.org/?mode=vote");
    expect(addressIn("https://exit12n.org/map/?p=9182b5cc-add-bike-lane&view=ramp#x", true)).toBe("https://exit12n.org/map/?p=9182b5cc-add-bike-lane&view=ramp&mode=vote#x");
    expect(addressIn("https://exit12n.org/?mode=vote&panel=top", true)).toBe("https://exit12n.org/?mode=vote&panel=top");
  });
  it("drops the parameter on leaving, and nothing else", () => {
    expect(addressIn("https://exit12n.org/map/?mode=vote&p=9182b5cc", false)).toBe("https://exit12n.org/map/?p=9182b5cc");
    expect(addressIn("https://exit12n.org/?mode=vote", false)).toBe("https://exit12n.org/");
    expect(addressIn("https://exit12n.org/?view=ramp", false)).toBe("https://exit12n.org/?view=ramp");
  });
  it("is read from the address: only mode=vote opens it", () => {
    expect(voteModeIn("?mode=vote")).toBe(true);
    expect(voteModeIn("?p=9182b5cc&mode=vote")).toBe(true);
    expect(voteModeIn("")).toBe(false);
    expect(voteModeIn("?mode=edit")).toBe(false);
    expect(voteModeIn("?panel=top&phase=3")).toBe(false);
  });
  it("opens on every area: Riverside has the same menus as Exit 12N (Eric, 11/24)", () => {
    expect(voteModeOf("?mode=vote", { topMap: true })).toBe(true);
    expect(voteModeOf("?mode=vote", { topMap: false })).toBe(true);
    expect(voteModeOf("", { topMap: false })).toBe(false);
  });
  it("starts Top proposals only on where the area has turns, off where it has none (Riverside's map shows every proposal, as before)", () => {
    expect(topOnlyAtFirst({ topMap: true })).toBe(true);
    expect(topOnlyAtFirst({ topMap: false })).toBe(false);
  });
});

describe("the words", () => {
  it("say how many show, and of how many with Top proposals only", () => {
    expect(voteLineWords({ all: 104, top: 77, topOnly: false })).toBe("Vote mode: all 104 proposals");
    expect(voteLineWords({ all: 104, top: 77, topOnly: true })).toBe("Vote mode: the top 77 of 104 proposals");
    expect(voteLineWords({ all: 1, top: 1, topOnly: false })).toBe("Vote mode: the 1 proposal");
    expect(voteLineWords({ all: 0, top: 0, topOnly: false })).toBe("Vote mode: nothing is proposed yet");
  });
  it("the line carries Leave, a button with a name of its own", () => {
    const html = voteLineHtml("Vote mode: all 104 proposals");
    expect(html).toContain(`id="vote-mode-words"`);
    expect(html).toMatch(/<button type="button" class="textbtn" id="vote-mode-leave" aria-label="Leave vote mode">Leave<\/button>/);
  });
  it("the refusal says what to do", () => {
    expect(VOTES_ONLY).toBe("Vote mode takes votes only. Leave it to add a proposal.");
  });
  it("the switch is one of What shows' rows: Top proposals only", () => {
    const html = topOnlyRowHtml(true);
    expect(html).toContain(`id="view-top-only"`);
    expect(html).toContain(`aria-pressed="true"`);
    expect(html).toContain("Top proposals only");
    expect(topOnlyRowHtml(false)).toContain(`aria-pressed="false"`);
  });
});

describe("the menu's row", () => {
  it("stands with Add a proposal and Top proposals, after them", () => {
    expect(MENU_SECTIONS.find((s) => s.key === "propose")!.rows).toEqual(["add", "top", "vote"]);
    expect(menuRowOf({ id: "menu-vote" })).toBe("vote");
    expect(placeOf("vote")).toEqual({ section: "propose", at: 2 });
  });
});

describe("the drawing tool in Vote mode: votes only", () => {
  // a flat world: 1e-5 degrees is one metre either way
  const toXYZ = (p: LatLon, z?: number): XYZ => [p.lon * 1e5, p.lat * 1e5, z ?? 0];
  const toLatLon = ([x, y]: XYZ): LatLon => ({ lat: y / 1e5, lon: x / 1e5 });
  const at = (x: number, y: number): LatLon => ({ lat: y / 1e5, lon: x / 1e5 });
  const theirs: Submission = { id: "theirs-1", kind: "point", typeId: "add-tree", widthM: 1.5, shape: "circle", color: "#000000", coords: [[1, 1, 0]], authorId: "them", votes: [{ voterId: "them", dir: 1 }], createdAt: 1 };
  function tool() {
    let votesOnly = false;
    const store = new MemoryStore("me");
    const t = new DrawingTool({
      store, authorId: "me", voterId: "me", toXYZ, toLatLon, inRegion: () => true, onChange: () => undefined, onError: (e) => { throw e; },
      route: async (a, b) => ({ points: [{ ...a, z: 0 }, { ...b, z: 0 }], lengthM: 1, ms: 1 }),
      votesOnly: () => votesOnly,
    });
    return { t, store, lock: (on: boolean) => { votesOnly = on; } };
  }

  it("does not arm Place or Draw path, and refuses a placement however it is asked for", async () => {
    const { t, store, lock } = tool();
    lock(true);
    t.setMode("place");
    expect(t.mode).toBe("select");
    t.setMode("path");
    expect(t.mode).toBe("select");
    await expect(t.placeDot(at(10, 20))).rejects.toThrow(VOTES_ONLY);   // the voice's "add a bench here" calls it straight
    expect(await store.list()).toEqual([]);
    expect(t.submissions()).toEqual([]);
  });
  it("takes a vote on anyone's proposal", async () => {
    const { t, store, lock } = tool();
    await store.add(theirs);
    t.absorb(await store.list());
    lock(true);
    await t.voteOn("theirs-1", 1);
    expect((await store.list())[0]!.votes.map((v) => [v.voterId, v.dir])).toEqual([["them", 1], ["me", 1]]);
  });
  it("does not fork someone else's proposal: theirs stays as it was and nothing of mine is made", async () => {
    const { t, store, lock } = tool();
    await store.add(theirs);
    t.absorb(await store.list());
    lock(true);
    t.select("theirs-1");
    await expect(t.save({ ...t.subs.get("theirs-1")!, widthM: 4 })).rejects.toThrow(VOTES_ONLY);
    expect((await store.list()).map((s) => [s.id, s.widthM])).toEqual([["theirs-1", 1.5]]);
    expect(t.subs.get("theirs-1")!.widthM).toBe(1.5);
  });
  it("still lets me shape a proposal of my own, and places again once the mode is left", async () => {
    const { t, store, lock } = tool();
    t.setMode("place");
    const mine = await t.placeDot(at(10, 20));
    lock(true);
    await t.save({ ...t.subs.get(mine.id)!, widthM: 3 });
    expect((await store.list())[0]!.widthM).toBe(3);
    lock(false);
    t.setMode("place");
    expect(t.mode).toBe("place");
    await t.placeDot(at(30, 20));
    expect((await store.list()).length).toBe(2);
  });
});

it('uses the final turn when turn-based filtering is disabled, without entering vote-only mode', () => {
  expect(turnShown({ voteMode: false, turnBased: false, admin: false, mapPhase: null, myPhase: 0, finalTurn: 12 })).toBe(12);
  expect(turnShown({ voteMode: false, turnBased: false, admin: true, mapPhase: 2, myPhase: 0, finalTurn: 12 })).toBe(12);
});
