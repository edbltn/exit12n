import { describe, expect, it, vi } from "vitest";
import { MemoryStore, hasSupport, type Submission } from "@vote-on-proposals/20-describe-a-submission";
import type { XYZ } from "@show-the-ground/10-measure-in-metres";
import { CUSTOM_TYPE_ID, TYPES_BY_ID, TYPE_DEFAULTS, sizeLimitsOf } from "@vote-on-proposals/10-define-proposal-types";
import { DrawingTool, OUTSIDE, FADE_MS, SUGGEST_MS, LINK_NEAR_M, boxHits, suggestionFor, suggestionsFor, topShows, distanceTo, edgeResized, editLabel, extendSpots, removalLeadsOn, scaledExtent, scaledWidth, selectionBox, snapTurn, type Change, type LatLon } from "./40-keep-the-drawing-state";
import type { Leg } from "./30-request-a-route";
import type { Thing } from "./65-pick-what-is-there";
import { HttpError } from "@vote-on-proposals/40-store-through-the-api";
import { findAreas } from "@find-areas/00-find-areas";
import { withFamilies } from "./69-find-the-areas";
import { chooseTopMap, topInputOf } from "@choose-the-top-map/00-choose-the-top-map";

/** Votes as the tests mean them: who and which way (the phase a vote carries is the stores' own business). */
const bare = (votes: readonly { voterId: string; dir: number }[]) => votes.map(({ voterId, dir }) => ({ voterId, dir }));
// A flat world: 1e-5 degrees is one metre either way; drawing is allowed where x < 100.
const toXYZ = (p: LatLon, z?: number): XYZ => [p.lon * 1e5, p.lat * 1e5, z ?? 0];
const toLatLon = ([x, y]: XYZ): LatLon => ({ lat: y / 1e5, lon: x / 1e5 });
const straight = async (a: LatLon, b: LatLon): Promise<Leg> => ({ points: [{ ...a, z: 0 }, { lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2, z: 0 }, { ...b, z: 0 }], lengthM: 1, ms: 1 });

function tool(route = straight) {
  const changes: Change[] = [];
  const store = new MemoryStore("me");
  const t = new DrawingTool({
    store, authorId: "me", voterId: "me", route, toXYZ, toLatLon,
    inRegion: (x) => x < 100, onChange: (c) => changes.push(c), onError: (e) => { throw e; },
  });
  return { t, changes, store };
}
const at = (x: number, y: number): LatLon => ({ lat: y / 1e5, lon: x / 1e5 });
/** Points to the micrometre (the flat world's degrees round-trip a hair off). */
const um = (pts: XYZ[] | undefined) => (pts ?? []).map((p) => p.map((v) => Math.round(v * 1e6) / 1e6 + 0));
const theirs = (over: Partial<Submission> = {}): Submission => ({ id: "theirs-1", kind: "point", typeId: "add-tree", widthM: 1.5, shape: "circle", color: "#000000", coords: [[1, 1, 0]], authorId: "them", votes: [{ voterId: "them", dir: 1 }], createdAt: 1, ...over });

describe("placing", () => {
  it("saves the chosen preset at once where the ground was clicked, with its author's +", async () => {
    const { t, changes, store } = tool();
    t.setMode("place");
    await t.setStyle({ typeId: "add-bench" });
    const dot = await t.placeDot(at(10, 20));
    expect(dot).toMatchObject({ typeId: "add-bench", shape: "square" });
    expect(t.mode).toBe("select");
    expect(t.selected()?.id).toBe(dot.id);
    expect(t.isProvisional(dot)).toBe(false);
    expect((await store.list()).map((s) => [s.id, bare(s.votes)])).toEqual([[dot.id, [{ voterId: "me", dir: 1 }]]]);
    expect(t.submissions().map((s) => s.id)).toEqual([dot.id]);
    expect(changes.some((c) => c.submissions)).toBe(true);
  });
  it("drops a placement the store refuses (a 4xx), saying why", async () => {
    const { t, store } = tool();
    store.add = async () => { throw new HttpError("POST /submissions", 422, "coords outside the study area"); };
    t.setMode("place");
    await expect(t.placeDot(at(10, 20))).rejects.toThrow(/422 coords outside/);
    expect(t.subs.size).toBe(0);
    expect(t.selectedId).toBeNull();
  });
  it("places at the turn the ghost showed", async () => {
    const { t } = tool();
    t.setMode("place");
    t.turnPlacement(15); t.turnPlacement(15); t.turnPlacement(-45);
    expect(t.placeTurnDeg).toBe(345);
    expect((await t.placeDot(at(10, 20))).rotationDeg).toBe(345);
  });
  it("hides a saved drawing from the map once its last + is taken back, but keeps it", async () => {
    const { t, store } = tool();
    t.setMode("place");
    const dot = await t.placeDot(at(10, 20));
    await t.vote(1);
    await t.vote(0); // the author un-votes
    expect(t.visible().map((s) => s.id)).toEqual([dot.id]); // still shown while selected, so it can be voted back
    t.select(null);
    expect(t.visible()).toEqual([]);
    expect(t.submissions().map((s) => s.id)).toEqual([dot.id]);
    expect((await store.list()).length).toBe(1);
  });
  it("refuses a place outside the region", async () => {
    const { t } = tool();
    t.setMode("place");
    await expect(t.placeDot(at(150, 0))).rejects.toThrow(OUTSIDE);
    expect(t.subs.size).toBe(0);
  });
  it("names a create-your-own place", async () => {
    const { t } = tool();
    t.setMode("place");
    await t.setStyle({ typeId: CUSTOM_TYPE_ID });
    await t.placeDot(at(5, 5));
    await t.setLabel("  Reading garden ");
    expect(t.selected()?.label).toBe("Reading garden");
  });
});

describe("shaping a placed dot", () => {
  it("moves, turns and resizes the selection, previewing quietly and saving once", async () => {
    const { t, store } = tool();
    t.setMode("place");
    await t.setStyle({ typeId: "food-truck" }); // a fountain, a bench or a tree is never resized (fixed-size types)
    const dot = await t.placeDot(at(10, 10));
    await t.vote(1);
    t.beginMove(dot.id);
    t.moveTo(at(14, 13));
    t.moveTo(at(20, 30));
    expect((await store.list())[0]!.coords[0]).toEqual([10, 10, 0]); // not saved mid-drag
    await t.endMove();
    expect((await store.list())[0]!.coords[0]![0]).toBeCloseTo(20, 6);
    await t.setRotation(400);
    expect(t.selected()?.rotationDeg).toBe(40);
    await t.setRotation(-30);
    expect(t.selected()?.rotationDeg).toBe(330);
    await t.setStyle({ widthM: 8, shape: "square" });
    expect((await store.list())[0]).toMatchObject({ widthM: 8, shape: "square", rotationDeg: 330 });
  });
  it("does not move a drawing out of the region or someone else's drawing", async () => {
    const { t } = tool();
    t.absorb([theirs()]);
    expect(t.beginMove("theirs-1")).toBe(false);
    t.setMode("place");
    const dot = await t.placeDot(at(10, 10));
    t.beginMove(dot.id);
    t.moveTo(at(150, 10));
    await t.endMove();
    expect(t.selected()!.coords[0]![0]).toBeCloseTo(10, 6);
  });
});

describe("drawing a path by pressing and dragging", () => {
  it("routes from the press point to the cursor while dragging and saves the line on release", async () => {
    const { t, store } = tool();
    t.setMode("path");
    t.beginPath(at(0, 0));
    await t.pathTo(at(10, 0));
    await t.pathTo(at(30, 0));
    expect(t.draft?.legs.length).toBe(1);
    const line = await t.endPath();
    expect(line).toMatchObject({ kind: "line", typeId: "add-bike-lane" });
    expect(line!.waypoints!.map((w) => w.map((v) => Math.round(v)))).toEqual([[0, 0, 0], [30, 0, 0]]);
    expect(t.mode).toBe("select");
    expect(t.selected()?.id).toBe(line!.id);
    expect((await store.list()).map((s) => bare(s.votes))).toEqual([[{ voterId: "me", dir: 1 }]]); // saved on release, with my +
  });
  it("follows only the latest cursor while a route is on its way", async () => {
    let calls = 0;
    const slow = async (a: LatLon, b: LatLon) => { calls++; await new Promise((r) => setTimeout(r, 5)); return straight(a, b); };
    const { t } = tool(slow);
    t.setMode("path");
    t.beginPath(at(0, 0));
    const moves = [5, 10, 15, 20, 25].map((x) => t.pathTo(at(x, 0)));
    await Promise.all(moves);
    expect(calls).toBeLessThanOrEqual(2); // the first, then the last; the ones between are skipped
    const line = await t.endPath();
    expect(line!.waypoints![1]![0]).toBeCloseTo(25, 6);
  });
  it("drops a press without a drag, and a path that starts in the fog", async () => {
    const { t } = tool();
    t.setMode("path");
    t.beginPath(at(0, 0));
    expect(await t.endPath()).toBeNull();
    expect(t.subs.size).toBe(0);
    expect(() => t.beginPath(at(150, 0))).toThrow(OUTSIDE);
  });
});

describe("reshaping a line by dragging it", () => {
  async function aLine(t: DrawingTool) {
    t.setMode("path");
    t.beginPath(at(0, 0));
    await t.pathTo(at(40, 0));
    await t.endPath();
    await t.vote(1);
    return t.selected()!;
  }
  it("bends a line where its body is grabbed, routing both halves", async () => {
    const { t, store } = tool();
    const line = await aLine(t);
    const before = t.routeStats.legs;
    expect(t.beginReshape(line.id, at(20, 0), 2)).toBe("bend");
    await t.reshapeTo(at(20, 15));
    const bent = await t.endReshape();
    expect(t.routeStats.legs - before).toBe(2);
    expect(bent!.waypoints!.map((w) => [Math.round(w[0]), Math.round(w[1])])).toEqual([[0, 0], [20, 15], [40, 0]]);
    expect((await store.list())[0]!.waypoints!.length).toBe(3);
  });
  it("moves an existing bend instead of adding another", async () => {
    const { t } = tool();
    const line = await aLine(t);
    await t.bendLine(line.id, at(20, 0), at(20, 15));
    const before = t.routeStats.legs;
    expect(t.beginReshape(line.id, at(20.5, 15), 2)).toBe("move");
    await t.reshapeTo(at(20, 25));
    const moved = await t.endReshape();
    expect(t.routeStats.legs - before).toBe(2);
    expect(moved!.waypoints!.length).toBe(3);
    expect(moved!.waypoints![1]![1]).toBeCloseTo(25, 6);
  });
  it("moves the end that is grabbed, re-routing only its leg, snapped to the 0.5 m grid", async () => {
    const { t, store } = tool();
    const line = await aLine(t);
    let before = t.routeStats.legs;
    expect(t.beginReshape(line.id, at(40, 0.5), 2)).toBe("move-end");
    await t.reshapeTo(at(40.3, 29.8));
    const moved = (await t.endReshape())!;
    expect(t.routeStats.legs - before).toBe(1);
    expect(um(moved.waypoints)).toEqual([[0, 0, 0], [40.5, 30, 0]]); // still two-ended: no new leg
    before = t.routeStats.legs;
    expect(t.beginReshape(line.id, at(0.4, 0), 2)).toBe("move-start");
    await t.reshapeTo(at(-10.1, 0.2));
    const both = (await t.endReshape())!;
    expect(t.routeStats.legs - before).toBe(1);
    expect(um(both.waypoints)).toEqual([[-10, 0, 0], [40.5, 30, 0]]);
    expect(um([both.coords[0]!])).toEqual([[-10, 0, 0]]);
    expect((await store.list())[0]!.waypoints!.length).toBe(2);
  });
  it("moves only the first or last leg of a bent line", async () => {
    const { t } = tool();
    const line = await aLine(t);
    await t.bendLine(line.id, at(20, 0), at(20, 15));
    const before = t.routeStats.legs;
    const moved = await t.moveEnd(line.id, "start", at(0, -10));
    expect(t.routeStats.legs - before).toBe(1);
    expect(moved.waypoints!.map((w) => [w[0], Math.round(w[1] * 1e6) / 1e6])).toEqual([[0, -10], [20, 15], [40, 0]]);
  });
  it("extends a line only from its + beyond an end, routing only the new leg", async () => {
    const { t } = tool();
    const line = await aLine(t);
    const before = t.routeStats.legs;
    expect(t.beginExtend(line.id, "end")).toBe(true);
    expect(t.reshaping()).toMatchObject({ kind: "extend-end", index: 2 });
    await t.reshapeTo(at(40, 30));
    const longer = (await t.endReshape())!;
    expect(t.routeStats.legs - before).toBe(1);
    expect(longer.waypoints!.map((w) => Math.round(w[1]))).toEqual([0, 0, 30]);
    expect(t.beginExtend(line.id, "start")).toBe(true);
    await t.reshapeTo(at(-10, 0));
    expect((await t.endReshape())!.waypoints!.length).toBe(4);
    // a + pressed and let go without a drag adds nothing
    t.beginExtend(line.id, "end");
    expect(await t.endReshape()).toBeNull();
    expect(t.selected()!.waypoints!.length).toBe(4);
  });
  it("puts each end's + just beyond it, along the path", async () => {
    const { t } = tool();
    const line = await aLine(t);
    const spots = extendSpots(line, 3);
    expect(spots.start.map((v) => +v.toFixed(6))).toEqual([-3, 0]);
    expect(spots.end.map((v) => +v.toFixed(6))).toEqual([43, 0]);
  });
  it("leaves the line as it was when the grab does not move, or the drag ends in the fog", async () => {
    const { t, store } = tool();
    const line = await aLine(t);
    t.beginReshape(line.id, at(20, 0), 2);
    expect(await t.endReshape()).toBeNull();
    expect(t.beginReshape(line.id, at(40, 0), 2)).toBe("move-end"); // a click on an end does nothing
    expect(await t.endReshape()).toBeNull();
    t.beginReshape(line.id, at(40, 0), 2);
    await t.reshapeTo(at(150, 0));
    expect(await t.endReshape()).toBeNull();
    expect((await store.list())[0]!.waypoints!.length).toBe(2);
    expect(t.selected()!.waypoints!.length).toBe(2);
  });
  it("does not reshape someone else's line", async () => {
    const { t } = tool();
    t.absorb([theirs({ id: "their-line", kind: "line", typeId: "add-bike-lane", shape: undefined, coords: [[0, 0, 0], [40, 0, 0]], waypoints: [[0, 0, 0], [40, 0, 0]] })]);
    expect(t.beginReshape("their-line", at(20, 0), 2)).toBeNull();
  });
});

describe("style, selection and the room", () => {
  it("clamps widths to the selection's kind and changes a line's type only to another line type", async () => {
    const { t } = tool();
    t.setMode("path");
    t.beginPath(at(0, 0)); await t.pathTo(at(50, 0));
    await t.endPath();
    await t.setStyle({ widthM: 500 });
    expect(t.selected()?.widthM).toBe(sizeLimitsOf("add-bike-lane", "line").max); // its type's largest (it was the kind's 30 m before every type had its own)
    await t.pickType({ id: "add-tree", kind: "point" } as never);
    expect(t.selected()?.typeId).toBe("add-bike-lane");
    await t.setStyle({ typeId: "add-bus-lane" });
    expect(t.selected()).toMatchObject({ typeId: "add-bus-lane", color: TYPES_BY_ID.get("add-bus-lane")!.color });
  });
  it("hides others' drawings but keeps the selection when 'Others'' is off", () => {
    const { t } = tool();
    t.absorb([theirs()]);
    t.setShowOthers(false);
    expect(t.visible()).toEqual([]);
    expect(t.hitTest(1, 1, 1)).toBeNull();
    t.select("theirs-1");
    expect(t.visible().map((s) => s.id)).toEqual(["theirs-1"]);
  });
  it("hits a turned square by its own corners", async () => {
    const { t } = tool();
    t.absorb([theirs({ id: "sq", shape: "square", widthM: 10, coords: [[0, 0, 0]], rotationDeg: 45 })]);
    expect(t.hitTest(6.5, 0, 0)?.id).toBe("sq"); // inside the turned square's corner (7.07 m out)
    expect(t.hitTest(4.5, 4.5, 0)).toBeNull(); // outside it: the unturned square's corner
  });
  it("cuts a stored line into legs in order even when its path comes back past an earlier dot", () => {
    const { t } = tool();
    const coords: XYZ[] = [[0, 0, 0], [1, 0.4, 0], [20, 0, 0], [40, 0, 0], [40, 10, 0], [20, 10, 0], [1.5, 0.5, 0]];
    const legs = t.splitLegs({ id: "u", kind: "line", typeId: "add-bike-lane", widthM: 1.5, color: "#00a650", coords, waypoints: [[0, 0, 0], [40, 0, 0], [1, 0.5, 0]], authorId: "me", votes: [], createdAt: 1 });
    expect(legs.map((l) => l.points.length)).toEqual([4, 4]);
  });
  it("forks someone else's selected drawing when a type is picked, leaving theirs as it is", async () => {
    const { t, store } = tool();
    await store.add(theirs({ id: "theirs-2" }));
    t.absorb(await store.list());
    t.select("theirs-2");
    await t.pickType({ id: "add-bench", kind: "point" } as never);
    expect(t.subs.get("theirs-2")?.typeId).toBe("add-tree");
    expect(t.selected()).toMatchObject({ typeId: "add-bench", forkedFrom: "theirs-2", authorId: "me" });
  });
  it("arms the place tool with a point type and the path tool with a line type", () => {
    const { t } = tool();
    t.setMode("path");
    expect(t.style.typeId).toBe("add-bike-lane");
    t.setMode("place");
    expect(t.style.typeId).toBe("add-tree");
  });
});

describe("gestures that fail or are dropped", () => {
  it("re-routes on release when the last route of a drag failed, so the path reaches its waypoints", async () => {
    let failNext = false;
    const flaky = async (a: LatLon, b: LatLon) => { if (failNext) { failNext = false; throw new Error("no route"); } return straight(a, b); };
    const changes: Change[] = [];
    const errors: unknown[] = [];
    const t = new DrawingTool({ store: new MemoryStore(), authorId: "me", voterId: "me", route: flaky, toXYZ, toLatLon, inRegion: (x) => x < 100, onChange: (c) => changes.push(c), onError: (e) => errors.push(e) });
    t.setMode("path");
    t.beginPath(at(0, 0)); await t.pathTo(at(40, 0));
    const line = (await t.endPath())!;
    t.beginReshape(line.id, at(20, 0), 2);
    await t.reshapeTo(at(20, 10));
    failNext = true;
    await t.reshapeTo(at(20, 20)); // this route fails: the legs still lead to (20, 10)
    const bent = (await t.endReshape())!;
    expect(errors.length).toBe(1);
    const reaches = bent.coords.some((c) => Math.abs(c[0] - 20) < 1e-6 && Math.abs(c[1] - 20) < 1e-6);
    expect(reaches).toBe(true);
  });
  it("puts a dropped move back where it was, unsaved", async () => {
    const { t, store } = tool();
    t.setMode("place");
    const dot = await t.placeDot(at(10, 10));
    await t.vote(1);
    t.beginMove(dot.id);
    t.moveTo(at(30, 30));
    t.cancelMove();
    expect(t.selected()!.coords[0]![0]).toBeCloseTo(10, 6);
    expect((await store.list())[0]!.coords[0]![0]).toBeCloseTo(10, 6);
    expect(t.busy()).toBe(false);
  });
  it("keeps no legs from a reshape whose save failed", async () => {
    const { t, store } = tool();
    t.setMode("path");
    t.beginPath(at(0, 0)); await t.pathTo(at(40, 0));
    const line = (await t.endPath())!;
    await t.vote(1);
    const update = store.update.bind(store);
    store.update = async () => { throw new Error("offline"); };
    t.beginReshape(line.id, at(20, 0), 2);
    await t.reshapeTo(at(20, 30));
    await expect(t.endReshape()).rejects.toThrow("offline");
    expect(t.selected()!.waypoints!.length).toBe(2);
    store.update = update;
    // the next edit cuts the stored line afresh: its far leg is the stored one, not the failed bend's
    const longer = await t.extendLine(line.id, "end", at(60, 0));
    expect(longer.waypoints!.length).toBe(3);
    expect(longer.coords.every((c) => Math.abs(c[1]) < 1e-6)).toBe(true);
  });
});

async function myLine(t: DrawingTool, to = at(40, 0)) {
  t.setMode("path");
  t.beginPath(at(0, 0));
  await t.pathTo(to);
  await t.endPath();
  await t.vote(1);
  return t.selected()!;
}

describe("voted drawings and other people’s drawings are forked", () => {
  const row = async (store: MemoryStore, id: string) => (await store.list()).find(s => s.id === id);
  async function theirsIn(t: DrawingTool, store: MemoryStore, over: Partial<Submission>) {
    await store.add(theirs(over));
    t.absorb(await store.list());
    return t.subs.get(over.id ?? "theirs-1")!;
  }
  it.each([1, -1] as const)("forks my voted drawing (%s), preserving my note and their votes", async (dir) => {
    const { t, store } = tool();
    t.setMode("place");
    const dot = await t.placeDot(at(10, 10));
    await t.setNote("my note");
    await store.vote(dot.id, "them", dir);
    t.absorb(await store.list());
    const original = (await store.list())[0]!;
    expect(t.beginMove(dot.id)).toBe(true);
    t.moveTo(at(20, 20));
    const fork = (await t.endMove())!;
    expect(fork.id).not.toBe(dot.id);
    expect(fork).toMatchObject({ forkedFrom: dot.id, note: "my note", authorId: "me", coords: [toXYZ(at(20, 20))] });
    expect(await row(store, dot.id)).toEqual(original);
    await t.history.undo();
    expect((await row(store, fork.id))?.votes).toEqual([]);
    await t.history.redo();
    expect((await row(store, fork.id))?.votes).toMatchObject([{ voterId: "me", dir: 1 }]);
  });
  it("forks a note edit and leaves the voted note alone", async () => {
    const { t, store } = tool();
    const dot = await t.placeDot(at(10, 10));
    await store.vote(dot.id, "them", -1);
    t.absorb(await store.list());
    await t.setNote("new note");
    expect(t.selected()).toMatchObject({ forkedFrom: dot.id, note: "new note" });
    expect((await row(store, dot.id))?.note).toBeNull();
  });
  it("forks when a vote arrives after the edit starts, without losing the edit", async () => {
    const { t, store } = tool();
    const dot = await t.placeDot(at(10, 10));
    expect(t.beginMove(dot.id)).toBe(true);
    t.moveTo(at(20, 20));
    await store.vote(dot.id, "them", -1); // no poll: the page still believes it can PUT
    const update = store.update.bind(store);
    store.update = async (s) => {
      if (s.id === dot.id) throw new HttpError("PUT /submissions/" + s.id, 409, '"others have voted; save a new proposal"');
      return update(s);
    };
    const fork = (await t.endMove())!;
    expect(fork).toMatchObject({ forkedFrom: dot.id, coords: [toXYZ(at(20, 20))] });
    expect((await row(store, dot.id))?.coords).toEqual(dot.coords);
    expect((await row(store, dot.id))?.votes).toHaveLength(2);
    await t.history.undo();
    expect((await row(store, fork.id))?.votes).toEqual([]);
    await t.history.redo();
    expect((await row(store, fork.id))?.votes).toMatchObject([{ voterId: "me", dir: 1 }]);
    expect((await row(store, dot.id))?.votes).toHaveLength(2);
  });
  it("edits in place again when every other vote is withdrawn", async () => {
    const { t, store } = tool();
    const dot = await t.placeDot(at(10, 10));
    await store.vote(dot.id, "them", -1);
    await store.vote(dot.id, "them", 0);
    t.absorb(await store.list());
    await t.setRotation(90);
    expect(t.selected()).toMatchObject({ id: dot.id, rotationDeg: 90 });
    expect(await store.list()).toHaveLength(1);
  });
  it.each([
    ["size", { widthM: 8, lengthM: 12 }],
    ["shape", { shape: "square" }],
    ["turn", { rotationDeg: 90 }],
    ["type", { typeId: "add-bench" }],
    ["name", { label: "Reading garden" }],
    ["note", { note: "Keep the shade" }],
  ] as const)("forks a locked %s change through the shared save path", async (_field, change) => {
    const { t, store } = tool();
    const dot = await t.placeDot(at(10, 10));
    await store.vote(dot.id, "them", -1);
    t.absorb(await store.list());
    const original = (await row(store, dot.id))!;
    const fork = await t.save({ ...original, ...change }, true);
    expect(fork).toMatchObject({ ...change, forkedFrom: dot.id });
    expect(await row(store, dot.id)).toEqual(original);
  });
  it("undo of an old edit forks if another person has voted since", async () => {
    const { t, store } = tool();
    const dot = await t.placeDot(at(10, 10));
    await t.setRotation(90);
    await store.vote(dot.id, "them", 1);
    t.absorb(await store.list());
    const original = await row(store, dot.id);
    await t.history.undo();
    expect(await row(store, dot.id)).toEqual(original);
    expect((await store.list()).find(s => s.forkedFrom === dot.id)?.rotationDeg ?? 0).toBe(0);
  });
  it("keeps a fork in the save queue when its POST temporarily fails", async () => {
    const { t, store } = tool();
    const dot = await t.placeDot(at(10, 10));
    await store.vote(dot.id, "them", -1);
    t.absorb(await store.list());
    const add = store.add.bind(store);
    let first = true;
    store.add = async s => { if (first) { first = false; throw new TypeError("offline"); } return add(s); };
    t.beginMove(dot.id); t.moveTo(at(20, 20));
    const fork = (await t.endMove())!;
    expect(t.isUnsaved(fork)).toBe(true);
    expect((await row(store, dot.id))?.coords).toEqual(dot.coords);
    await t.retrySaves();
    expect(t.isUnsaved(fork)).toBe(false);
    expect(await row(store, fork.id)).toMatchObject({ forkedFrom: dot.id, coords: [toXYZ(at(20, 20))] });
  });
  it("a saved-for-later drawing edited before its first response forks when another vote arrives", async () => {
    const { t, store } = tool();
    const add = store.add.bind(store), update = store.update.bind(store);
    let release!: () => void;
    store.add = async s => { const saved = await add(s); return new Promise<Submission>(resolve => { release = () => resolve(saved); }); };
    const placing = t.placeDot(at(10, 10));
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    const id = t.selectedId!;
    t.beginMove(id); t.moveTo(at(20, 20)); await t.endMove();
    await store.vote(id, "them", -1);
    store.update = async s => { if (s.id === id) throw new HttpError("PUT /submissions/" + id, 409, "others have voted; save a new proposal"); return update(s); };
    store.add = add;
    release();
    const fork = await placing;
    expect(fork).toMatchObject({ forkedFrom: id, coords: [toXYZ(at(20, 20))] });
    expect((await row(store, id))?.coords).toEqual([toXYZ(at(10, 10))]);
  });
  it("keeps a note typed while the locked drawing's fork is saving", async () => {
    const { t, store } = tool();
    const dot = await t.placeDot(at(10, 10));
    await t.setNote("before");
    await store.vote(dot.id, "them", 1);
    t.absorb(await store.list());
    const add = store.add.bind(store);
    let release!: () => void;
    const pause = new Promise<void>(resolve => { release = resolve; });
    store.add = async s => { await pause; return add(s); };
    const turning = t.setRotation(45);
    const noting = t.setNote("after");
    release();
    await Promise.all([turning, noting]);
    expect(t.selected()).toMatchObject({ forkedFrom: dot.id, note: "after", rotationDeg: 45 });
    expect((await row(store, dot.id))?.note).toBe("before");
  });
  it("does not fork an unchanged voted drawing or an unrelated refusal", async () => {
    const { t, store } = tool();
    const dot = await t.placeDot(at(10, 10));
    await store.vote(dot.id, "them", 1);
    t.absorb(await store.list());
    await t.save(t.selected()!, true);
    expect(await store.list()).toHaveLength(1);
    await store.vote(dot.id, "them", 0);
    t.absorb(await store.list());
    store.update = async () => { throw new HttpError("PUT /submissions/" + dot.id, 409, "another conflict"); };
    await expect(t.setRotation(45)).rejects.toThrow("another conflict");
    expect(await store.list()).toHaveLength(1);
  });
  it("forks a voted path when its end is dragged, keeping its note and original geometry", async () => {
    const { t, store } = tool();
    t.setMode("path");
    t.beginPath(at(0, 0)); await t.pathTo(at(40, 0));
    const line = (await t.endPath())!;
    await t.setNote("A shaded route");
    await store.vote(line.id, "them", -1);
    t.absorb(await store.list());
    const original = await row(store, line.id);
    const fork = await t.moveEnd(line.id, "start", at(-10, 0));
    expect(fork).toMatchObject({ forkedFrom: line.id, note: "A shaded route" });
    expect(um(fork.waypoints)).toEqual([[-10, 0, 0], [40, 0, 0]]);
    expect(await row(store, line.id)).toEqual(original);
  });
  it("takes the API's word (othersVoted) over the votes' ids", () => {
    const { t } = tool();
    t.absorb([theirs({ id: "mine-1", authorId: "me", votes: [{ voterId: "me", dir: 1 }], othersVoted: true })]);
    expect(t.othersVoted(t.subs.get("mine-1")!)).toBe(true);
    t.absorb([theirs({ id: "mine-1", authorId: "me", votes: [{ voterId: "me", dir: 1 }, { voterId: "x", dir: 1 }], othersVoted: false })]);
    expect(t.othersVoted(t.subs.get("mine-1")!)).toBe(false);
  });
  it("forks someone else's selected place when it is moved: a new drawing of mine with my +, theirs untouched", async () => {
    const forks: Submission[] = [];
    const store = new MemoryStore("me");
    const t = new DrawingTool({ store, authorId: "me", voterId: "me", route: straight, toXYZ, toLatLon, inRegion: (x) => x < 100, onChange: () => {}, onError: (e) => { throw e; }, onForked: (s) => forks.push(s) });
    const orig = await theirsIn(t, store, { id: "theirs-1", note: "their note" });
    expect(t.beginMove(orig.id)).toBe(false); // not selected: a press does not take it
    t.select(orig.id);
    expect([t.isMine(orig), t.editable(orig), t.shapeable(orig)]).toEqual([false, false, true]);
    expect(t.beginMove(orig.id)).toBe(true);
    t.moveTo(at(30, 30));
    const fork = (await t.endMove())!;
    expect(fork.id).not.toBe(orig.id);
    expect(fork).toMatchObject({ authorId: "me", forkedFrom: orig.id, votes: [{ voterId: "me", dir: 1 }], note: null, typeId: orig.typeId });
    expect(fork.coords[0]![0]).toBeCloseTo(30, 6);
    expect(t.selectedId).toBe(fork.id);
    expect(t.subs.get(orig.id)!.coords[0]).toEqual([1, 1, 0]);
    expect((await store.list()).find((s) => s.id === orig.id)).toMatchObject({ coords: [[1, 1, 0]], authorId: "them" });
    expect(forks.map((s) => s.id)).toEqual([fork.id]);
    // the fork is mine: the next change goes to it, not to another fork
    await t.setRotation(45);
    expect((await store.list()).length).toBe(2);
    expect(t.selected()).toMatchObject({ id: fork.id, rotationDeg: 45 });
  });
  it("forks someone else's line when its end is moved, and never deletes or notes theirs", async () => {
    const { t, store } = tool();
    const orig = await theirsIn(t, store, { id: "their-line", kind: "line", typeId: "add-bike-lane", shape: undefined, coords: [[0, 0, 0], [20, 0, 0], [40, 0, 0]], waypoints: [[0, 0, 0], [40, 0, 0]] });
    expect(t.beginReshape(orig.id, at(0, 0), 2)).toBeNull(); // not selected
    t.select(orig.id);
    expect(t.nodeAt(orig.id, 0, 0, 2)).toMatchObject({ waypoint: 0 });
    await t.setNote("mine now?");
    await t.removeSelected();
    expect((await store.list()).map((s) => [s.id, s.note ?? null])).toEqual([[orig.id, null]]);
    const fork = await t.moveEnd(orig.id, "start", at(-10, 0));
    expect(fork).toMatchObject({ forkedFrom: orig.id, authorId: "me" });
    expect(um(fork.waypoints)).toEqual([[-10, 0, 0], [40, 0, 0]]);
    expect(um(t.subs.get(orig.id)!.waypoints)).toEqual([[0, 0, 0], [40, 0, 0]]);
    expect((await store.list()).length).toBe(2);
  });
});

describe("while a save is on its way, and saves that change nothing", () => {
  /** A store whose adds wait until `land()`. */
  function slowStore() {
    const store = new MemoryStore("me"), add = store.add.bind(store);
    let land = () => {};
    store.add = (sub) => new Promise((resolve) => { land = () => resolve(add(sub)); });
    return { store, land: () => land() };
  }
  it("keeps a placement put down twice in a row, its +, and a turn made before it landed, each once", async () => {
    const { store, land } = slowStore();
    const t = new DrawingTool({ store, authorId: "me", voterId: "me", route: straight, toXYZ, toLatLon, inRegion: (x) => x < 100, onChange: () => {}, onError: (e) => { throw e; } });
    t.setMode("place");
    const placing = t.placeDot(at(10, 10));
    await t.vote(1); // + while it is on its way: nothing more to save
    await t.setRotation(90); // a turn while it is on its way
    t.select(null); // and something else chosen: it still lands
    land();
    const dot = await placing;
    await new Promise((r) => setTimeout(r, 0));
    expect((await store.list()).map((s) => [s.id, s.rotationDeg, s.votes.length])).toEqual([[dot.id, 90, 1]]);
    expect(t.subs.get(dot.id)?.rotationDeg).toBe(90);
  });
  it("neither forks nor writes when a change leaves the drawing as it was", async () => {
    const { t, store } = tool();
    await store.add(theirs());
    t.absorb(await store.list());
    t.select("theirs-1");
    await t.setRotation(0); // its turn already
    await t.pickType({ id: "add-tree", kind: "point" } as never); // its type already
    expect((await store.list()).length).toBe(1);
    expect(t.selectedId).toBe("theirs-1");
  });
  it("makes one fork of someone else's drawing however many saves overlap", async () => {
    const { store, land } = slowStore();
    await MemoryStore.prototype.add.call(store, theirs());
    const t = new DrawingTool({ store, authorId: "me", voterId: "me", route: straight, toXYZ, toLatLon, inRegion: (x) => x < 100, onChange: () => {}, onError: (e) => { throw e; } });
    t.absorb(await store.list());
    t.select("theirs-1");
    const first = t.setRotation(15), second = t.setRotation(30);
    land();
    await Promise.all([first, second]);
    const all = await store.list();
    expect(all.length).toBe(2);
    expect(all.find((s) => s.id !== "theirs-1")).toMatchObject({ forkedFrom: "theirs-1", rotationDeg: 30 });
    expect(all.find((s) => s.id === "theirs-1")?.rotationDeg ?? 0).toBe(0);
  });
});

describe("the selection box: corners scale, the stem turns", () => {
  it("frames a place's footprint, turned with it, its stem off the north edge", () => {
    const box = selectionBox(theirs({ shape: "square", widthM: 4, coords: [[10, 10, 0]], rotationDeg: 90 }));
    expect(box.corners.map(([x, y]) => [+x.toFixed(6), +y.toFixed(6)])).toEqual([[12, 12], [12, 8], [8, 8], [8, 12]]);
    expect(box.edge.map((v) => +v.toFixed(6))).toEqual([12, 10]); // turned a quarter: north is east
    expect(box.stem.map((v) => +v.toFixed(6))).toEqual([13.5, 10]);
  });
  it("scales uniformly with the corner's distance from the centre", () => {
    const s = theirs({ widthM: 4, coords: [[0, 0, 0]] });
    expect(scaledWidth(s, [2, 2], [4, 4])).toBeCloseTo(8, 6);
    expect(scaledWidth(s, [2, 2], [-1, 1])).toBeCloseTo(2, 6);
  });
  it("snaps a turn to 5°, or 15° with Shift, into [0, 360)", () => {
    expect([snapTurn(37), snapTurn(37, true), snapTurn(-2), snapTurn(358)]).toEqual([35, 30, 0, 0]);
  });
  it("turns and resizes the placement to come and the selection by the wheel's and the pinch's amounts", async () => {
    const { t, store } = tool();
    t.setMode("place");
    await t.setStyle({ typeId: "playground" });
    t.resizePlacement(0.8);
    expect(t.style.widthM).toBeCloseTo(12, 6); // the playground's 15 m, by 0.8 (inside its own 8 to 30 m)
    t.turnPlacement(20);
    const dot = await t.placeDot(at(10, 10));
    expect([dot.widthM, dot.rotationDeg]).toEqual([12, 20]);
    await t.resizeSelection(1.5, true);
    expect(t.selected()!.widthM).toBeCloseTo(18, 6);
    expect((await store.list())[0]!.widthM).toBe(12); // a preview until the gesture rests
    await t.resizeSelection(1);
    expect((await store.list())[0]!.widthM).toBeCloseTo(18, 6);
    t.resizePlacement(1000);
    expect(t.style.widthM).toBeLessThanOrEqual(100);
  });

  it("where the area has fixed sizes (Riverside), never resizes a fixed-size object, placed or selected: a fountain is 1.5 m whatever is asked (Eric, 2026-11-16)", async () => {
    // the tool as Riverside's page loads it (the types read the area's file when they are first imported)
    vi.resetModules();
    vi.stubEnv("VITE_AREA", "riverside-85-120");
    const [{ DrawingTool: RiversideTool }, { TYPES_BY_ID }] = await (async () => { try { return await Promise.all([import("./40-keep-the-drawing-state"), import("@vote-on-proposals/10-define-proposal-types")]); } finally { vi.unstubAllEnvs(); } })();
    const store = new MemoryStore("me");
    const t = new RiversideTool({ store, authorId: "me", voterId: "me", route: straight, toXYZ, toLatLon, inRegion: (x) => x < 100, onChange: () => {}, onError: (e) => { throw e; } });
    t.setMode("place");
    await t.setStyle({ typeId: "drinking-fountain" });
    t.resizePlacement(30);
    await t.setStyle({ widthM: 40 });
    expect(t.style.widthM).toBe(1.5);
    const f = await t.placeDot(at(10, 10));
    expect(f.widthM).toBe(1.5);
    expect(t.sizeable(f)).toBe(false);
    await t.resizeSelection(20);
    await t.setStyle({ widthM: 40 });
    await t.setExtent({ widthM: 30, lengthM: 30, centre: null });
    expect((await store.list())[0]!.widthM).toBe(1.5);
    // and a copy of one stored at 40 m is a 1.5 m one
    t.setMode("place");
    await t.pickType(TYPES_BY_ID.get("drinking-fountain")!);
    await t.setStyle({ widthM: 40, shape: "circle", color: "#24ca21" });
    expect((await t.placeDot(at(20, 20))).widthM).toBe(1.5);
  });

  it("where the area has none (Exit 12N), a bench is sized by hand, as before (the review of 2026-11-16), inside its type's limits", async () => {
    // (Riverside places a bench at its one size; the fountain has one size everywhere since every type has limits, 2026-11-20)
    const { t, store } = tool(); // this test run is Exit 12N's page: no area
    t.setMode("place");
    await t.setStyle({ typeId: "add-bench" });
    await t.setStyle({ widthM: 2.2 });
    expect(t.style.widthM).toBe(2.2);
    const f = await t.placeDot(at(10, 10));
    expect(f.widthM).toBe(2.2);
    expect(t.sizeable(f)).toBe(true);
    expect((await store.list())[0]!.widthM).toBe(2.2);
  });
});

describe("rectangles: a square's edges move one at a time (Eric, 2026-11-04)", () => {
  const rect = (over: Partial<Submission> = {}) => theirs({ shape: "square", widthM: 4, lengthM: 8, coords: [[10, 10, 0]], ...over });
  it("frames the rectangle: corners at ±width/2 across and ±length/2 along, a midpoint on each edge (N, E, S, W)", () => {
    const box = selectionBox(rect());
    expect(box.corners.map(([x, y]) => [+x.toFixed(6), +y.toFixed(6)])).toEqual([[8, 14], [12, 14], [12, 6], [8, 6]]);
    expect(box.mids.map(([x, y]) => [+x.toFixed(6), +y.toFixed(6)])).toEqual([[10, 14], [12, 10], [10, 6], [8, 10]]);
    expect(box.edge.map((v) => +v.toFixed(6))).toEqual([10, 14]);
    expect(box.stem.map((v) => +v.toFixed(6))).toEqual([10, 15.5]);
    // turned a quarter: its length lies east-west
    const turned = selectionBox(rect({ rotationDeg: 90 }));
    expect(turned.mids.map(([x, y]) => [+x.toFixed(6), +y.toFixed(6)])).toEqual([[14, 10], [10, 8], [6, 10], [10, 12]]);
    // a square without a length is today's box
    expect(selectionBox(theirs({ shape: "square", widthM: 4, coords: [[0, 0, 0]] })).mids.map(([x, y]) => [+x.toFixed(6), +y.toFixed(6)])).toEqual([[0, 2], [2, 0], [0, -2], [-2, 0]]);
  });
  it("an edge dragged moves that edge only: the opposite one stays, the centre follows", () => {
    // the north edge (at y 14) to y 17: 11 m long, the south edge still at 6, the centre at 11.5
    const n = edgeResized(rect(), 0, [10.4, 17]);
    expect([n.widthM, +n.lengthM.toFixed(6), +n.centre[0].toFixed(6), +n.centre[1].toFixed(6)]).toEqual([4, 11, 10, 11.5]);
    // the east edge (at x 12) in to x 11: 3 m wide, the west edge still at 8
    const e = edgeResized(rect(), 1, [11, 3]);
    expect([+e.widthM.toFixed(6), e.lengthM, +e.centre[0].toFixed(6), +e.centre[1].toFixed(6)]).toEqual([3, 8, 9.5, 10]);
    // past the opposite edge: the smallest size, never inside out
    const s = edgeResized(rect(), 2, [10, 30]);
    expect(s.lengthM).toBeGreaterThan(0);
    expect(s.lengthM).toBeLessThan(1);
    // turned a quarter, the north edge faces east
    const t = edgeResized(rect({ rotationDeg: 90 }), 0, [17, 10]);
    expect([+t.lengthM.toFixed(6), +t.centre[0].toFixed(6), +t.centre[1].toFixed(6)]).toEqual([11, 11.5, 10]);
  });
  it("a corner scales width and length together", () => {
    const e = scaledExtent(rect({ typeId: "add-pedestrian-plaza" }), [12, 14], [14, 18]); // a plaza may be 40 m; a tree's crown stops at 15 (below)
    expect([+e.widthM.toFixed(6), +e.lengthM.toFixed(6)]).toEqual([8, 16]);
  });
  it("a press anywhere in the rectangle meets it (its edge is the footprint's)", () => {
    expect(distanceTo(rect(), 10, 13.5)).toBeCloseTo(-0.5, 6);
    expect(distanceTo(rect(), 11.5, 10)).toBeCloseTo(-0.5, 6);
    expect(distanceTo(rect(), 10, 15)).toBeCloseTo(1, 6);
  });
  it("an edge drag is one \"resize\" in the history, though the centre moved", () => {
    const was = rect({ typeId: "add-bench" }), now = { ...was, lengthM: 11, coords: [[10, 11.5, 0]] as Submission["coords"] };
    expect(editLabel(was, now)).toBe("resize Bench");
    expect(editLabel(was, { ...was, coords: [[12, 12, 0]] })).toBe("move Bench");
  });
  it("the selection's width and length set together, saved as one write, kept by a later width change", async () => {
    const { t, store } = tool();
    t.setMode("place");
    await t.setStyle({ typeId: "food-truck" });
    const b = await t.placeDot(at(10, 10));
    await t.setExtent({ widthM: 3, lengthM: 7, centre: [10, 12] }, true);
    expect([t.selected()!.widthM, t.selected()!.lengthM]).toEqual([3, 7]);
    expect((await store.list())[0]!.lengthM).toBeUndefined(); // a preview
    await t.setExtent({ widthM: 3, lengthM: 7, centre: [10, 12] });
    const saved = (await store.list()).find((s) => s.id === b.id)!;
    expect([saved.widthM, saved.lengthM, saved.coords[0]![0], saved.coords[0]![1]]).toEqual([3, 7, 10, 12]);
    expect(t.history.undoLabel()).toBe("resize Food truck");
    await t.setStyle({ widthM: 2 });
    expect((await store.list()).find((s) => s.id === b.id)!.lengthM).toBe(7);
    // made round, it has no length
    await t.setStyle({ shape: "circle" });
    expect((await store.list()).find((s) => s.id === b.id)!.lengthM).toBeUndefined();
  });
});

describe("waypoints: a node every 0.5 m along my path", () => {
  it("snaps to the nearest 0.5 m along the path", async () => {
    const { t } = tool();
    const line = await myLine(t);
    expect(t.nodeAt(line.id, 7.3, 1)).toMatchObject({ x: 7.5, y: 0, waypoint: null });
    expect(t.nodeAt(line.id, 7.2, -1)).toMatchObject({ x: 7, y: 0, waypoint: null });
    expect(t.nodeAt(line.id, 0.1, 0)).toMatchObject({ x: 0, y: 0, waypoint: 0 });
    expect(t.nodeAt(line.id, 45, 0)).toMatchObject({ x: 40, y: 0, waypoint: 1 });
  });
  it("counts the bends and ends among the nodes, wherever they fall", async () => {
    const { t } = tool();
    const line = await myLine(t, at(40.3, 0));
    expect(t.nodeAt(line.id, 40.2, 0)).toMatchObject({ x: 40.3, waypoint: 1 }); // the end (0.1 away) beats the node at 40 (0.2)
    expect(t.nodeAt(line.id, 40.1, 0)).toMatchObject({ x: 40, waypoint: null });
    await t.bendLine(line.id, at(20, 0), at(20.2, 15));
    const bend = t.selected()!.waypoints![1]!;
    expect(t.nodeAt(line.id, bend[0], bend[1])).toMatchObject({ waypoint: 1 });
  });
  it("puts a new bend on the node, not under the press", async () => {
    const { t } = tool();
    const line = await myLine(t);
    expect(t.beginReshape(line.id, at(7.3, 0.4), 0.01)).toBe("bend");
    const r = t.reshaping()!;
    expect(r.waypoints.length).toBe(3);
    expect(toXYZ(r.waypoints[1]!)[0]).toBeCloseTo(7.5, 6);
    expect(toXYZ(r.waypoints[1]!)[1]).toBeCloseTo(0, 6);
    t.cancelReshape();
  });
  it("removes a bend clicked without a drag, the path re-routed through its neighbours", async () => {
    const { t, store } = tool();
    const line = await myLine(t);
    const bent = await t.bendLine(line.id, at(20, 0), at(20, 15));
    const [bx, by] = bent.waypoints![1]!;
    const before = t.routeStats.legs;
    expect(t.beginReshape(line.id, at(bx, by), 2)).toBe("move");
    const straightAgain = (await t.endReshape())!;
    expect(t.routeStats.legs - before).toBe(1);
    expect(straightAgain.waypoints!.map((w) => Math.round(w[0]))).toEqual([0, 40]);
    expect(straightAgain.coords.every((c) => Math.abs(c[1]) < 1e-6)).toBe(true);
    expect((await store.list())[0]!.waypoints!.length).toBe(2);
  });
  it("removes nothing for a click on an end or between bends", async () => {
    const { t, store } = tool();
    const line = await myLine(t);
    expect(await t.removeBend(line.id, 0)).toBeNull();
    expect(await t.removeBend(line.id, 1)).toBeNull();
    expect(t.beginReshape(line.id, at(40, 0), 2)).toBe("move-end");
    expect(await t.endReshape()).toBeNull();
    expect((await store.list())[0]!.waypoints!.length).toBe(2);
  });
});

describe("proposing to move or remove what is there", () => {
  const oak: Thing = { kind: "tree", id: "tree:10.0:20.0", label: "tree", x: 10, y: 20, radiusM: 4, heightM: 12, species: "Quercus rubra" };
  it("selects an existing thing, then saves its removal (proposeRemoval: my −) at its footprint with my + and the thing itself, the thing still selected", async () => {
    const { t, changes, store } = tool();
    t.select(null);
    t.selectExisting(oak);
    expect(t.selectedThing?.id).toBe(oak.id);
    expect(t.selectedId).toBeNull();
    expect(changes.at(-1)).toMatchObject({ selection: true, chrome: true, paint: true });
    const rm = await t.proposeRemoval();
    expect(rm).toMatchObject({ kind: "point", typeId: "remove-tree", widthM: 8, shape: "circle", coords: [[10, 20, 0]], label: "Remove tree", existing: { kind: "tree", id: oak.id, footprint: { x: 10, y: 20, radiusM: 4 } } });
    expect(rm.from).toBeUndefined();
    expect(t.selectedThing?.id).toBe(oak.id);
    expect(t.selectedId).toBeNull();
    expect(t.isProvisional(rm)).toBe(false);
    expect((await store.list()).map((s) => [s.id, bare(s.votes)])).toEqual([[rm.id, [{ voterId: "me", dir: 1 }]]]);
    // no object stands in for a change on the map (55 builds nothing for it); the painter and the heat still see it
    expect(t.visible()).toEqual([]);
    expect(t.visibleChanges().map((s) => s.id)).toEqual([rm.id]);
    expect(t.hitTest(10, 20, 0)).toBeNull(); // a press there takes the thing, whose card holds the vote
    expect(t.submissions().map((s) => s.id)).toEqual([rm.id]);
    // selecting a thing again drops the drawing selection, and selecting a drawing drops the thing
    t.selectExisting(oak);
    expect(t.selectedId).toBeNull();
    t.select(rm.id);
    expect(t.selectedThing).toBeNull();
  });
  it("arms a move of the thing (a placement of the same size) and saves the placement as a move with from and to", async () => {
    const { t, changes } = tool();
    t.selectExisting(oak);
    t.beginMoveExisting();
    expect(t.mode).toBe("place");
    expect(t.style).toMatchObject({ typeId: "move-tree", widthM: 8, shape: "circle" });
    expect(t.movingThing?.id).toBe(oak.id);
    expect(t.selectedThing).toBeNull();
    expect(changes.at(-1)).toMatchObject({ chrome: true, handles: true });
    const mv = await t.placeDot(at(30, 40));
    expect(mv).toMatchObject({ typeId: "move-tree", widthM: 8, from: [10, 20, 0], label: "Move tree", existing: { kind: "tree", id: oak.id } });
    expect(um(mv.coords)).toEqual([[30, 40, 0]]);
    expect(t.movingThing).toBeNull();
    expect(t.mode).toBe("select");
    expect(t.selectedId).toBe(mv.id);
    // Escape (back to Select) drops an armed move
    t.selectExisting(oak);
    t.beginMoveExisting();
    t.setMode("select");
    expect(t.movingThing).toBeNull();
    expect(t.selectedThing).toBeNull();
    expect(t.style.typeId).not.toBe("move-tree");
  });
  it("refuses a change outside the editable area, and never retypes or reshapes a change proposal", async () => {
    const { t } = tool();
    t.selectExisting({ ...oak, x: 150, id: "tree:150.0:20.0" });
    await expect(t.proposeRemoval()).rejects.toThrow(OUTSIDE);
    expect(t.subs.size).toBe(0);
    t.selectExisting(oak);
    const rm = await t.proposeRemoval();
    t.select(rm.id); // the removal itself (from the leaderboard, say)
    await t.setStyle({ typeId: "add-bench", widthM: 3, shape: "square" });
    expect(t.selected()).toMatchObject({ typeId: "remove-tree", widthM: 8, shape: "circle" });
    await t.pickType(TYPES_BY_ID.get("add-bench")!);
    expect(t.selected()?.typeId).toBe("remove-tree");
    expect(t.beginMove(rm.id)).toBe(false); // a removal stays where the thing is
    // a move's "to" may still be dragged (it is where the thing would go)
    t.selectExisting(oak);
    t.beginMoveExisting();
    const mv = await t.placeDot(at(30, 40));
    expect(t.beginMove(mv.id)).toBe(true);
    t.moveTo(at(31, 40));
    expect((await t.endMove())?.coords[0]?.[0]).toBeCloseTo(31, 6);
    expect(t.selected()?.from).toEqual([10, 20, 0]);
  });
});

describe("taking my + back hides my drawing, never deletes it (F-03)", () => {
  it("withdraws the + on my own drawing with no other votes: hidden, kept in the store, no delete call", async () => {
    const { t, store } = tool();
    const removed: string[] = [];
    store.remove = async (id) => { removed.push(id); };
    t.setMode("place");
    const dot = await t.placeDot(at(10, 20));
    const out = await t.withdrawSelected();
    expect(out?.id).toBe(dot.id);
    expect(removed).toEqual([]);
    expect(t.subs.has(dot.id)).toBe(true);
    expect(t.submissions().map((s) => s.id)).toEqual([dot.id]);
    expect((await store.list())[0]!.votes).toMatchObject([]);
    expect(t.selectedId).toBeNull();
    expect(t.visible()).toEqual([]);
    expect(t.hiddenOfMine().map((s) => s.id)).toEqual([dot.id]);
  });
  it("hides and unselects it at once, before the store answers (Backspace on a slow API left it selected)", async () => {
    const { t, store } = tool();
    t.setMode("place");
    const dot = await t.placeDot(at(10, 20));
    const vote = store.vote.bind(store);
    let answer: () => void = () => undefined;
    store.vote = (id, voter, dir) => new Promise((resolve) => { answer = () => resolve(vote(id, voter, dir)); });
    const out = t.withdrawSelected();
    expect(t.selectedId).toBeNull();
    expect(t.visible()).toEqual([]);
    expect(t.hiddenOfMine().map((s) => s.id)).toEqual([dot.id]);
    answer();
    expect((await out)?.votes).toMatchObject([]);
    expect(t.selectedId).toBeNull();
  });
  it("lets Undo, pressed before the store answers, put the + back after the withdrawal (the writes stay in order)", async () => {
    const { t, store } = tool();
    t.setMode("place");
    const dot = await t.placeDot(at(10, 20));
    const vote = store.vote.bind(store), order: number[] = [];
    let answer: () => void = () => undefined;
    store.vote = (id, voter, dir) => { order.push(dir); return dir === 0 ? new Promise((resolve) => { answer = () => resolve(vote(id, voter, dir)); }) : vote(id, voter, dir); };
    const out = t.withdrawSelected();
    const undone = t.undoWithdraw();
    answer();
    await out;
    expect(await undone).toBe(true);
    expect(order).toEqual([0, 1]);
    expect((await store.list())[0]!.votes).toMatchObject([{ voterId: "me", dir: 1 }]);
    expect(t.selectedId).toBe(dot.id);
  });
  it("puts it back, selected, when the store refuses the withdrawal", async () => {
    const { t, store } = tool();
    t.setMode("place");
    const dot = await t.placeDot(at(10, 20));
    store.vote = async () => { throw new TypeError("Failed to fetch"); };
    await expect(t.withdrawSelected()).rejects.toThrow("Failed to fetch");
    expect(t.selectedId).toBe(dot.id);
    expect(t.visible().map((s) => s.id)).toEqual([dot.id]);
    expect(t.hiddenOfMine()).toEqual([]);
  });
  it("puts the + back on Undo however long after, and takes it away again on Redo (Eric, 11/21: no time limit)", async () => {
    vi.useFakeTimers();
    try {
      const { t, store } = tool();
      t.setMode("place");
      const dot = await t.placeDot(at(10, 20));
      await t.withdrawSelected();
      expect((await store.list())[0]!.votes).toMatchObject([]);
      vi.advanceTimersByTime(60 * 60 * 1000); // an hour: far past the old five seconds
      // the bar's Undo is the history's undo
      expect(t.history.undoLabel()).toMatch(/^take your \+ back from /);
      expect((await t.history.undo()).did).toBe("done");
      expect((await store.list())[0]!.votes).toMatchObject([{ voterId: "me", dir: 1 }]);
      expect(t.selectedId).toBe(dot.id);
      expect(t.visible().map((s) => s.id)).toEqual([dot.id]);
      expect(t.hiddenOfMine()).toEqual([]);
      expect((await t.history.redo()).did).toBe("done");
      expect((await store.list())[0]!.votes).toMatchObject([]);
      expect(t.selectedId).toBeNull();
      expect(t.hiddenOfMine().map((s) => s.id)).toEqual([dot.id]);
      // and again, later still, through the notice's shortcut (the same entry)
      vi.advanceTimersByTime(60 * 60 * 1000);
      expect(await t.undoWithdraw()).toBe(true); // Redo put the withdrawal back on top: it is the step to undo again
      expect((await store.list())[0]!.votes).toMatchObject([{ voterId: "me", dir: 1 }]);
      await t.withdrawSelected();
      vi.advanceTimersByTime(24 * 60 * 60 * 1000);
      expect(await t.undoWithdraw()).toBe(true);
      expect((await store.list())[0]!.votes).toMatchObject([{ voterId: "me", dir: 1 }]);
    } finally { vi.useRealTimers(); }
  });
  it("brings a drawing not saved yet back on Undo however long after, and drops it again on Redo", async () => {
    vi.useFakeTimers();
    try {
      const { t, store } = tool();
      const calls: string[] = [];
      store.add = async () => { calls.push("add"); throw new TypeError("Failed to fetch"); };
      store.vote = async () => { calls.push("vote"); throw new Error("not expected"); };
      t.setMode("place");
      const dot = await t.placeDot(at(10, 20));
      expect(t.isProvisional(dot)).toBe(true);
      await t.withdrawSelected();
      expect(t.subs.has(dot.id)).toBe(false);
      vi.advanceTimersByTime(60 * 60 * 1000);
      expect((await t.history.undo()).did).toBe("done");
      expect(t.subs.has(dot.id)).toBe(true);
      expect(t.selectedId).toBe(dot.id);
      expect(t.visible().map((s) => s.id)).toEqual([dot.id]);
      expect((await t.history.redo()).did).toBe("done");
      expect(t.subs.has(dot.id)).toBe(false);
      expect(t.selectedId).toBeNull();
      expect(calls.filter((c) => c === "vote")).toEqual([]);
    } finally { vi.useRealTimers(); }
  });
  it("only takes my + back when others are for it: it stays on the map, still selected", async () => {
    const { t, store } = tool();
    t.setMode("place");
    const dot = await t.placeDot(at(10, 20));
    await store.vote(dot.id, "them", 1);
    t.absorb(await store.list());
    const out = await t.withdrawSelected();
    expect(out?.votes).toMatchObject([{ voterId: "them", dir: 1 }]);
    expect(t.selectedId).toBe(dot.id);
    expect(t.visible().map((s) => s.id)).toEqual([dot.id]);
  });
  it("withdraws nothing that is not mine, and drops a drawing not saved yet without a store call", async () => {
    const { t, store } = tool();
    t.absorb([theirs()]);
    t.select("theirs-1");
    expect(await t.withdrawSelected()).toBeNull();
    const calls: string[] = [];
    store.add = async () => { calls.push("add"); throw new TypeError("Failed to fetch"); };
    store.vote = async () => { calls.push("vote"); throw new Error("not expected"); };
    t.setMode("place");
    const dot = await t.placeDot(at(10, 20));
    expect(t.isProvisional(dot)).toBe(true);
    expect(await t.withdrawSelected()).toMatchObject({ id: dot.id });
    expect(t.subs.has(dot.id)).toBe(false);
    expect(calls).toEqual(["add"]);
  });
  it("brings a hidden drawing of mine back with Show again", async () => {
    const { t, store } = tool();
    t.setMode("place");
    const dot = await t.placeDot(at(10, 20));
    await t.withdrawSelected();
    await t.showAgain(dot.id);
    expect((await store.list())[0]!.votes).toMatchObject([{ voterId: "me", dir: 1 }]);
    expect(t.hiddenOfMine()).toEqual([]);
    expect(t.selectedId).toBe(dot.id);
  });
});

describe("a first save that fails keeps the drawing and tries again (F-01)", () => {
  /** A store whose add fails `failures` times (as a dropped connection does), then saves. */
  function flaky(failures: number) {
    const store = new MemoryStore(), add = store.add.bind(store);
    let adds = 0;
    store.add = async (sub) => { adds++; if (adds <= failures) throw new TypeError("Failed to fetch"); return add(sub); };
    return { store, adds: () => adds };
  }
  it("keeps a placement whose save failed on the map, not saved yet, and saves it once on the retries", async () => {
    vi.useFakeTimers();
    try {
      const { store, adds } = flaky(2);
      const changes: Change[] = [];
      const t = new DrawingTool({ store, authorId: "me", voterId: "me", route: straight, toXYZ, toLatLon, inRegion: (x) => x < 100, onChange: (c) => changes.push(c), onError: (e) => { throw e; } });
      t.setMode("place");
      const dot = await t.placeDot(at(10, 20));
      expect(adds()).toBe(1);
      expect(t.isUnsaved(dot)).toBe(true);
      expect(t.isProvisional(dot)).toBe(true);
      expect(t.visible().map((s) => s.id)).toEqual([dot.id]);
      expect(t.submissions()).toEqual([]); // not saved anywhere yet
      expect(t.unsavedDrawings().map((s) => s.id)).toEqual([dot.id]);
      expect(t.selectedId).toBe(dot.id);
      expect(await store.list()).toEqual([]);
      await vi.advanceTimersByTimeAsync(1000); // the first retry: fails again
      expect(adds()).toBe(2);
      expect(t.isUnsaved(dot)).toBe(true);
      await vi.advanceTimersByTimeAsync(2000); // the second, after twice the wait: lands
      expect(adds()).toBe(3);
      expect(t.isUnsaved(dot)).toBe(false);
      expect(t.isProvisional(dot)).toBe(false);
      expect((await store.list()).map((s) => [s.id, bare(s.votes)])).toEqual([[dot.id, [{ voterId: "me", dir: 1 }]]]);
      expect(t.submissions().map((s) => s.id)).toEqual([dot.id]);
      await vi.advanceTimersByTimeAsync(60000);
      expect(adds()).toBe(3); // no more tries once it is saved
    } finally { vi.useRealTimers(); }
  });
  it("saves it as it stands at the retry: a note typed and a turn made meanwhile go with it", async () => {
    const { store } = flaky(1);
    const t = new DrawingTool({ store, authorId: "me", voterId: "me", route: straight, toXYZ, toLatLon, inRegion: (x) => x < 100, onChange: () => {}, onError: (e) => { throw e; } });
    t.setMode("place");
    const dot = await t.placeDot(at(10, 20));
    await t.setNote("Shade here");
    await t.setRotation(90);
    await t.retrySaves(); // the app calls it when the browser is back online, or a poll answered
    expect((await store.list())[0]).toMatchObject({ id: dot.id, note: "Shade here", rotationDeg: 90, votes: [{ voterId: "me", dir: 1 }] });
    expect(t.isUnsaved(dot)).toBe(false);
  });
  it("keeps a path whose save failed, and a lost answer counts as saved once the list holds it", async () => {
    const { store, adds } = flaky(1);
    const t = new DrawingTool({ store, authorId: "me", voterId: "me", route: straight, toXYZ, toLatLon, inRegion: (x) => x < 100, onChange: () => {}, onError: (e) => { throw e; } });
    t.setMode("path");
    t.beginPath(at(0, 0));
    await t.pathTo(at(30, 0));
    const line = await t.endPath();
    expect(line && t.isUnsaved(line)).toBe(true);
    expect(t.visible().map((s) => s.kind)).toEqual(["line"]);
    // the server had taken it after all (the answer was lost): the next list carries it
    const saved = await MemoryStore.prototype.add.call(store, line!);
    t.absorb([saved]);
    await new Promise((r) => setTimeout(r, 0));
    expect(t.isUnsaved(line)).toBe(false);
    expect(t.submissions().map((s) => s.id)).toEqual([line!.id]);
    await t.retrySaves();
    expect(adds()).toBe(1); // nothing left to retry
  });
});

describe("the store swapped under the tool: the memory store was a buffer (F-02)", () => {
  it("pushes my buffered drawings to the new store as my own, with my +, and drops what was withdrawn", async () => {
    const { t } = tool();
    t.setMode("place");
    const a = await t.placeDot(at(10, 20));
    const b = await t.placeDot(at(12, 20));
    await t.withdrawSelected(); // b: hidden, no +
    const api = new MemoryStore();
    const seen: string[] = [];
    const add = api.add.bind(api);
    api.add = async (s) => { seen.push(s.authorId); return add({ ...s, authorName: "Amber Capybara" }); };
    await t.setStore({ store: api, authorId: "api-me", voterId: "ip-1" });
    expect(seen).toEqual(["api-me"]);
    expect((await api.list()).map((s) => [s.id, s.authorId, bare(s.votes)])).toEqual([[a.id, "api-me", [{ voterId: "api-me", dir: 1 }]]]);
    expect(t.subs.has(b.id)).toBe(false);
    expect(t.isMine(t.subs.get(a.id)!)).toBe(true);
    expect(t.isUnsaved(t.subs.get(a.id))).toBe(false);
    expect(t.unsavedDrawings()).toEqual([]);
  });
  it("keeps a buffered drawing not saved yet when the new store fails too, and saves it on the next retry", async () => {
    const { t } = tool();
    t.setMode("place");
    const a = await t.placeDot(at(10, 20));
    const api = new MemoryStore(), add = api.add.bind(api);
    let fail = true;
    api.add = async (s) => { if (fail) throw new TypeError("Failed to fetch"); return add(s); };
    await t.setStore({ store: api, authorId: "api-me", voterId: "ip-1" });
    expect(t.unsavedDrawings().map((s) => s.id)).toEqual([a.id]);
    expect(t.visible().map((s) => s.id)).toEqual([a.id]);
    fail = false;
    await t.retrySaves();
    expect((await api.list()).map((s) => s.id)).toEqual([a.id]);
    expect(t.unsavedDrawings()).toEqual([]);
  });
});

describe("a note typed across the first save (F-04) and writes in flight (F-15)", () => {
  it("shows the local note once the save lands, and saves it after, in order", async () => {
    const store = new MemoryStore(), add = store.add.bind(store), update = store.update.bind(store);
    let land = (): void => {};
    store.add = (sub) => new Promise((resolve) => { land = () => resolve(add(sub)); });
    const notes: (string | null | undefined)[] = [];
    store.update = async (s) => { notes.push(s.note); return update(s); };
    const seenOnChrome: (string | null | undefined)[] = [];
    const t = new DrawingTool({ store, authorId: "me", voterId: "me", route: straight, toXYZ, toLatLon, inRegion: (x) => x < 100,
      onChange: (c) => { if (c.chrome) seenOnChrome.push(t.selected()?.note); }, onError: (e) => { throw e; } });
    t.setMode("place");
    const placing = t.placeDot(at(10, 20));
    await t.setNote("Shade here");
    expect(t.writesInFlight()).toBe(1);
    land();
    await placing;
    expect(seenOnChrome.at(-1)).toBe("Shade here"); // the card never saw the server's empty note
    await new Promise((r) => setTimeout(r, 0));
    await t.setNote("Shade here for the bus stop");
    expect(notes).toEqual(["Shade here", "Shade here for the bus stop"]);
    expect((await store.list())[0]!.note).toBe("Shade here for the bus stop");
    expect(t.writesInFlight()).toBe(0);
  });
  it("lands writes in the order they were made, however the store answers", async () => {
    const store = new MemoryStore(), update = store.update.bind(store);
    const landed: (string | null | undefined)[] = [];
    let slow = true;
    store.update = async (s) => { if (slow) { slow = false; await new Promise((r) => setTimeout(r, 20)); } landed.push(s.note); return update(s); };
    const t = new DrawingTool({ store, authorId: "me", voterId: "me", route: straight, toXYZ, toLatLon, inRegion: (x) => x < 100, onChange: () => {}, onError: (e) => { throw e; } });
    t.setMode("place");
    await t.placeDot(at(10, 20));
    const first = t.setNote("one"), second = t.setNote("one two");
    expect(t.writesInFlight()).toBe(2);
    await Promise.all([first, second]);
    expect(landed).toEqual(["one", "one two"]);
    expect((await store.list())[0]!.note).toBe("one two");
  });
  it("leaves a drawing whose save is on its way out of what a list puts back", async () => {
    const { t, store } = tool();
    const add = store.add.bind(store);
    store.add = async (s) => { await new Promise((r) => setTimeout(r, 10)); return add(s); };
    t.setMode("place");
    const placing = t.placeDot(at(10, 20));
    const id = t.selectedId!;
    expect(t.absorb([])).toBe(false); // a list fetched before the save landed
    expect(t.subs.has(id)).toBe(true);
    await placing;
    expect(t.submissions().map((s) => s.id)).toEqual([id]);
  });
});

describe("here today: a vote on a thing that is there is a vote on its removal (+ keep it, − remove it)", () => {
  const oak: Thing = { kind: "tree", id: "tree:10.0:20.0", label: "tree", x: 10, y: 20, radiusM: 4, heightM: 12, species: "Quercus rubra" };
  /** A store like the API: a new drawing is saved with its author's + under the author's counting id (not the device
   *  id), in the same write; every call is recorded. */
  function recorded() {
    const calls: string[] = [];
    const inner = new MemoryStore();
    const store = {
      list: () => inner.list(),
      // authored by the device, its + cast under the counting id (as the API does)
      async add(s: Submission) { calls.push(`add ${s.typeId} ${s.existing?.id ?? ""}`); await inner.add(s); await inner.vote(s.id, s.authorId, 0); return inner.vote(s.id, "me-count", 1); },
      update: (s: Submission) => inner.update(s),
      remove: (id: string) => inner.remove(id),
      async vote(id: string, voterId: string, dir: 1 | -1 | 0) { calls.push(`vote ${voterId} ${dir}`); return inner.vote(id, voterId, dir); },
      joints: () => inner.joints(),
      saveJoint: (members: readonly string[]) => inner.saveJoint(members),
      voteJoint: (jointId: string, ids: readonly string[], dir: 1 | 0) => inner.voteJoint(jointId, ids, dir),
      instead: (mineId: string, targetId: string) => inner.instead(mineId, targetId),
      undoInstead: (mineId: string, targetId: string) => inner.undoInstead(mineId, targetId),
      me: () => inner.me(),
      adminDelete: (id: string) => inner.adminDelete(id),
      adminRestore: (id: string) => inner.adminRestore(id),
    };
    const t = new DrawingTool({ store, authorId: "me-device", voterId: "me-count", route: straight, toXYZ, toLatLon, inRegion: (x) => x < 100, onChange: () => {}, onError: (e) => { throw e; } });
    return { t, calls, inner };
  }
  it("never lists a removal I made by a keep as a hidden drawing of mine (its Show again would vote to remove it)", async () => {
    const { t } = recorded();
    await t.voteOnThing(oak, 1);
    expect(t.hiddenOfMine()).toEqual([]);
    await t.voteOnThing(oak, 0);
    expect(t.hiddenOfMine()).toEqual([]);
  });
  it("selecting a thing makes nothing: only a vote does", () => {
    const { t, calls } = recorded();
    t.selectExisting(oak);
    expect(calls).toEqual([]);
    expect(t.removalFor(oak)).toBeNull();
    expect(t.thingVote(oak)).toBe(0);
  });
  it("+ (keep it) on a thing with no removal makes the removal, then sets my vote on it to −1 in the same flow, never leaving the author's +", async () => {
    const { t, calls, inner } = recorded();
    t.selectExisting(oak);
    const rm = await t.voteOnThing(oak, 1);
    expect(calls).toEqual([`add remove-tree ${oak.id}`, "vote me-count -1"]);
    expect(rm).toMatchObject({ typeId: "remove-tree", existing: { kind: "tree", id: oak.id } });
    expect((await inner.list()).map((s) => bare(s.votes))).toEqual([[{ voterId: "me-count", dir: -1 }]]);
    expect(t.removalFor(oak)?.id).toBe(rm!.id);
    expect(t.thingVote(oak)).toBe(1);
    // the thing still reads "here today": keep leads, so no removal is drawn and the thing stays selected
    expect(t.removalLeads(oak)).toBe(false);
    expect(t.visibleChanges()).toEqual([]);
    expect(t.selectedThing?.id).toBe(oak.id);
    expect(t.selectedId).toBeNull();
  });
  it("− (remove it) on a thing with no removal makes the removal with the author's + and no other vote; remove then leads", async () => {
    const { t, calls, inner } = recorded();
    t.selectExisting(oak);
    const rm = await t.voteOnThing(oak, -1);
    expect(calls).toEqual([`add remove-tree ${oak.id}`]);
    expect((await inner.list()).map((s) => bare(s.votes))).toEqual([[{ voterId: "me-count", dir: 1 }]]);
    expect(t.thingVote(oak)).toBe(-1);
    expect(t.removalLeads(oak)).toBe(true);
    expect(t.visibleChanges().map((s) => s.id)).toEqual([rm!.id]);
    expect(t.selectedThing?.id).toBe(oak.id);
  });
  it("+ then + again takes my vote back (the removal hides, never deleted); − after it votes on the same removal", async () => {
    const { t, calls, inner } = recorded();
    t.selectExisting(oak);
    const rm = await t.voteOnThing(oak, 1);
    await t.voteOnThing(oak, 0);
    expect(calls).toEqual([`add remove-tree ${oak.id}`, "vote me-count -1", "vote me-count 0"]);
    expect((await inner.list()).map((s) => [s.id, bare(s.votes)])).toEqual([[rm!.id, []]]);
    expect(t.thingVote(oak)).toBe(0);
    expect(t.visibleChanges()).toEqual([]);
    await t.voteOnThing(oak, -1);
    expect(calls.slice(3)).toEqual(["vote me-count 1"]);
    expect(t.removalLeads(oak)).toBe(true);
    expect((await inner.list()).length).toBe(1);
  });
  it("votes on the removal someone else made, and two quick presses make one removal", async () => {
    const { t, calls, inner } = recorded();
    const theirsRm: Submission = { id: "rm-theirs", kind: "point", typeId: "remove-tree", widthM: 8, shape: "circle", color: "#000000", coords: [[10, 20, 0]], authorId: "them", votes: [], createdAt: 1, existing: { kind: "tree", id: oak.id, footprint: { x: 10, y: 20, radiusM: 4 } } };
    await inner.add(theirsRm);
    t.absorb(await inner.list());
    await t.voteOnThing(oak, 1);
    expect(calls).toEqual(["vote me-count -1"]);
    expect(t.removalFor(oak)?.votes).toMatchObject([{ voterId: "them", dir: 1 }, { voterId: "me-count", dir: -1 }]);
    expect(t.removalLeads(oak)).toBe(false); // one each: a tie keeps it
    const pine: Thing = { ...oak, id: "tree:30.0:20.0", x: 30 };
    await Promise.all([t.voteOnThing(pine, 1), t.voteOnThing(pine, 1)]);
    expect((await inner.list()).filter((s) => s.existing?.id === pine.id).length).toBe(1);
  });
  it("proposeRemoval (the debug handle's) is a − that never makes a second removal, and keeps the thing selected", async () => {
    const { t, calls } = recorded();
    t.selectExisting(oak);
    const a = await t.proposeRemoval();
    const b = await t.proposeRemoval();
    expect(a.id).toBe(b.id);
    expect(calls).toEqual([`add remove-tree ${oak.id}`]);
    expect(t.selectedThing?.id).toBe(oak.id);
  });
  it("draws a removal only while remove leads (the net of its votes over 0); a move whatever its votes", async () => {
    const { t } = tool();
    const rm = (id: string, votes: { voterId: string; dir: 1 | -1 }[], typeId = "remove-tree"): Submission => ({ id, kind: "point", typeId, widthM: 8, shape: "circle", color: "#000000", coords: [[10, 20, 0]], authorId: "them", votes, createdAt: 1, existing: { kind: "tree", id: `tree:${id.length}.0:20.0`, footprint: { x: 10, y: 20, radiusM: 4 } }, ...(typeId.startsWith("move") ? { from: [10, 20, 0] as XYZ } : {}) });
    t.absorb([
      rm("a", [{ voterId: "x", dir: 1 }]),
      rm("bb", [{ voterId: "x", dir: 1 }, { voterId: "y", dir: -1 }]),
      rm("ccc", [{ voterId: "x", dir: 1 }, { voterId: "y", dir: -1 }, { voterId: "z", dir: -1 }]),
      rm("dddd", [{ voterId: "x", dir: 1 }, { voterId: "y", dir: -1 }], "move-tree"),
    ]);
    expect(t.visibleChanges().map((s) => s.id)).toEqual(["a", "dddd"]);
    // a removal is never what a press takes: the thing under it is (its card holds the vote)
    expect(t.hitTest(10, 20, 0)?.id).toBe("dddd");
  });
});

describe("removalLeadsOn", () => {
  const v = (voterId: string, dir: 1 | -1) => ({ voterId, dir });
  it("is a strict lead of removes over keeps, the author's vote counted", () => {
    expect(removalLeadsOn({ votes: [v("a", 1), v("b", 1), v("c", -1)] })).toBe(true);
    expect(removalLeadsOn({ votes: [v("a", 1), v("b", -1)] })).toBe(false);
    expect(removalLeadsOn({ votes: [v("a", 1), v("b", -1), v("c", -1)] })).toBe(false);
    expect(removalLeadsOn({ votes: [v("a", -1)] })).toBe(false);
  });
});

describe("hiding a drawing for this viewer (the View window's eye)", () => {
  it("drops it from what is shown, keeps it in the submissions, announces it, and keeps the set under exit12n.hidden", async () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) });
    try {
      const { t, changes } = tool();
      const a = await t.placeDot(at(10, 20)), b = await t.placeDot(at(40, 20));
      t.select(null);
      changes.length = 0;
      t.viewerHidden.hide(b.id);
      expect(t.visible().map((s) => s.id)).toEqual([a.id]);
      expect(t.submissions().map((s) => s.id).sort()).toEqual([a.id, b.id].sort());
      expect(t.hitTest(40, 20, 1)).toBeNull();
      expect(changes.at(-1)).toMatchObject({ paint: true, submissions: true });
      expect(JSON.parse(kept.get("exit12n.hidden")!)).toEqual([b.id]);
      // hiding it again changes nothing and says nothing
      changes.length = 0;
      t.viewerHidden.hide(b.id);
      expect(changes).toEqual([]);
      // selected, it shows (a row of the list selects it); the next tool (a reload) still hides it
      t.select(b.id);
      expect(t.visible().map((s) => s.id).sort()).toEqual([a.id, b.id].sort());
      expect(tool().t.viewerHidden.has(b.id)).toBe(true);
      t.viewerHidden.showAll();
      t.select(null);
      expect(t.visible()).toHaveLength(2);
      expect(kept.has("exit12n.hidden")).toBe(false);
    } finally { vi.unstubAllGlobals(); }
  });
  it("reads a kept set through zod: nonsense or the wrong shape is an empty set, stray non-strings are not kept", () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) });
    try {
      for (const [raw, want] of [["{broken", []], ['{"a":1}', []], ['["x", 3]', []], ['["x","y"]', ["x", "y"]]] as const) {
        kept.set("exit12n.hidden", raw);
        expect(tool().t.viewerHidden.ids()).toEqual(want);
      }
    } finally { vi.unstubAllGlobals(); }
  });
  it("keeps only the ids still in the store when told (keepOnly), saying so once", async () => {
    const { t, changes } = tool();
    const a = await t.placeDot(at(10, 20));
    t.viewerHidden.hide(a.id); t.viewerHidden.hide("gone-1"); t.viewerHidden.hide("gone-2");
    changes.length = 0;
    t.viewerHidden.keepOnly([a.id, "other"]);
    expect(t.viewerHidden.ids()).toEqual([a.id]);
    expect(changes).toHaveLength(1);
    t.viewerHidden.keepOnly([a.id]);
    expect(changes).toHaveLength(1);
  });
  it("works with no storage at all (a private window)", async () => {
    const { t } = tool();
    const a = await t.placeDot(at(10, 20));
    t.viewerHidden.hide(a.id);
    t.select(null);
    expect(t.visible()).toEqual([]);
    t.viewerHidden.show(a.id);
    expect(t.visible().map((s) => s.id)).toEqual([a.id]);
  });
});

describe("every drawing under a point, for the list a click opens where several overlap (overlap-copy, 2026-11-03)", () => {
  it("lists all within the tolerance, the nearest edge first (deepest inside first), never a removal, never a hidden one", () => {
    const { t } = tool();
    t.absorb([
      theirs({ id: "big", widthM: 20, coords: [[0, 0, 0]] }),
      theirs({ id: "small", widthM: 2, coords: [[0.5, 0, 0]] }),
      theirs({ id: "far", widthM: 2, coords: [[30, 0, 0]] }),
      theirs({ id: "rm", typeId: "remove-tree", widthM: 20, coords: [[0, 0, 0]], existing: { kind: "tree", id: "t-1", footprint: { x: 0, y: 0, radiusM: 10 } } }),
      theirs({ id: "gone", widthM: 4, coords: [[0, 0, 0]], votes: [] }),
    ]);
    expect(t.allWithin(0.5, 0, 0.5).map((s) => s.id)).toEqual(["big", "small"]);
    expect(t.allWithin(0.5, 0, 0.5)[0]?.id).toBe(t.hitTest(0.5, 0, 0.5)?.id);
    expect(t.allWithin(30, 0, 0).map((s) => s.id)).toEqual(["far"]);
    expect(t.allWithin(100, 100, 1)).toEqual([]);
  });
});

describe("undo and redo: this viewer's own actions, one stack (undo-redo, 2026-11-03)", () => {
  const oak: Thing = { kind: "tree", id: "tree:10.0:20.0", label: "tree", x: 10, y: 20, radiusM: 4, heightM: 12, species: "Quercus rubra" };
  const row = async (store: { list(): Promise<Submission[]> }, id: string) => (await store.list()).find((s) => s.id === id);
  async function bench(t: DrawingTool, x = 10, y = 20) {
    t.setMode("place");
    await t.setStyle({ typeId: "add-bench" });
    return t.placeDot(at(x, y));
  }
  /** A food truck: a thing that is sized by hand (a bench is a fixed-size object, 2026-11-16). */
  async function truck(t: DrawingTool, x = 10, y = 20) {
    t.setMode("place");
    await t.setStyle({ typeId: "food-truck" });
    return t.placeDot(at(x, y));
  }

  it("undoes a placement by hiding it (my + taken back, the row kept) and redoes it by showing it again, selected", async () => {
    const { t, store } = tool();
    const b = await bench(t);
    expect(t.history.undoLabel()).toBe("place Bench");
    await t.history.undo();
    expect((await row(store, b.id))?.votes).toMatchObject([]);
    expect(t.visible()).toEqual([]);
    expect(t.selectedId).toBeNull();
    expect(t.history.redoLabel()).toBe("place Bench");
    await t.history.redo();
    expect((await row(store, b.id))?.votes).toMatchObject([{ voterId: "me", dir: 1 }]);
    expect(t.selectedId).toBe(b.id);
    expect(t.history.canRedo()).toBe(false);
  });

  it("keeps selections out of the history: only the shared writes are in it", async () => {
    const { t } = tool();
    const a = await bench(t, 10, 20), b = await bench(t, 30, 20);
    const label = t.history.undoLabel();
    t.select(a.id); t.select(null); t.selectExisting(oak); t.toggleSelected(b.id);
    expect(t.history.undoLabel()).toBe(label);
    expect(t.history.canRedo()).toBe(false);
  });

  it("undoes a vote on someone else's drawing to the vote before, through the store", async () => {
    const { t, store } = tool();
    const them = await store.add(theirs());
    t.absorb(await store.list());
    t.select(them.id);
    await t.vote(1);
    expect(t.history.undoLabel()).toBe("vote for Tree");
    await t.vote(-1);
    await t.history.undo();
    expect((await row(store, them.id))?.votes.find((v) => v.voterId === "me")?.dir).toBe(1);
    await t.history.undo();
    expect((await row(store, them.id))?.votes.some((v) => v.voterId === "me")).toBe(false);
    await t.history.redo();
    expect((await row(store, them.id))?.votes.find((v) => v.voterId === "me")?.dir).toBe(1);
  });

  it("undoes − on mine (the + back) and the 5 s Undo is the same entry", async () => {
    const { t, store } = tool();
    const b = await bench(t);
    await t.withdrawSelected();
    expect(t.history.undoLabel()).toBe("take your + back from Bench");
    expect(await t.undoWithdraw()).toBe(true);
    expect((await row(store, b.id))?.votes).toMatchObject([{ voterId: "me", dir: 1 }]);
    expect(t.selectedId).toBe(b.id);
    expect(t.history.redoLabel()).toBe("take your + back from Bench");
    // the notice's Undo does not undo something done after the withdrawal
    await t.withdrawSelected();
    await bench(t, 40, 40);
    expect(await t.undoWithdraw()).toBe(false);
    expect(t.history.undoLabel()).toBe("place Bench");
  });

  it("− on mine is a downvote (cast-vote, 2026-11-04): my vote −1 in the store, hidden with no + left, one entry whose undo puts the + back", async () => {
    const { t, store } = tool();
    const b = await bench(t);
    const out = await t.withdrawSelected(-1);
    expect(out?.votes).toMatchObject([{ voterId: "me", dir: -1 }]);
    expect((await row(store, b.id))?.votes).toMatchObject([{ voterId: "me", dir: -1 }]);
    expect(t.selectedId).toBeNull();
    expect(t.visible()).toEqual([]);
    expect(t.hiddenOfMine().map((s) => s.id)).toEqual([b.id]);
    expect(t.history.undoLabel()).toBe("vote against Bench");
    await t.history.undo();
    expect((await row(store, b.id))?.votes).toMatchObject([{ voterId: "me", dir: 1 }]);
    expect(t.selectedId).toBe(b.id);
    await t.history.redo();
    expect((await row(store, b.id))?.votes).toMatchObject([{ voterId: "me", dir: -1 }]);
    expect(t.history.undoLabel()).toBe("vote against Bench");
  });
  it("− on mine beside someone else's +: my vote −1, still on the map and selected; the notice's Undo puts the + back", async () => {
    const { t, store } = tool();
    const b = await bench(t);
    await store.vote(b.id, "them", 1);
    t.absorb(await store.list());
    t.select(b.id);
    await t.withdrawSelected(-1);
    expect((await row(store, b.id))?.votes).toMatchObject([{ voterId: "them", dir: 1 }, { voterId: "me", dir: -1 }]);
    expect(t.selectedId).toBe(b.id);
    expect(t.visible().map((s) => s.id)).toEqual([b.id]);
    expect(t.myVoteOn(t.selected()!)).toBe(-1);
    expect(await t.undoWithdraw()).toBe(true);
    expect((await row(store, b.id))?.votes.find((v) => v.voterId === "me")?.dir).toBe(1);
  });

  it("undoes a move, a resize, a turn and a type change through the store, each one entry", async () => {
    const { t, store } = tool();
    const b = await truck(t);
    expect(t.beginMove(b.id)).toBe(true);
    t.moveTo(at(14, 20));
    await t.endMove();
    expect(t.history.undoLabel()).toBe("move Food truck");
    await t.setStyle({ widthM: 5 });
    expect(t.history.undoLabel()).toBe("resize Food truck");
    await t.setRotation(40);
    expect(t.history.undoLabel()).toBe("turn Food truck");
    await t.pickType(TYPES_BY_ID.get("add-planter-boxes")!);
    expect(t.history.undoLabel()).toMatch(/^change Food truck to Planter boxes$/);
    await t.history.undo();
    expect((await row(store, b.id))?.typeId).toBe("food-truck");
    await t.history.undo();
    expect((await row(store, b.id))?.rotationDeg ?? 0).toBe(0);
    await t.history.undo();
    expect((await row(store, b.id))?.widthM).toBe(b.widthM);
    await t.history.undo();
    expect((await row(store, b.id))?.coords[0]?.[0]).toBeCloseTo(10, 6);
    await t.history.redo();
    expect((await row(store, b.id))?.coords[0]?.[0]).toBeCloseTo(14, 6);
    expect(t.history.redoLabel()).toBe("resize Food truck");
  });

  it("previews (quiet) record nothing; the save they end in is one entry", async () => {
    const { t } = tool();
    await truck(t);
    const n = t.history.undoLabel();
    await t.setStyle({ widthM: 3 }, true);
    await t.setRotation(20, true);
    expect(t.history.undoLabel()).toBe(n);
    await t.setStyle({ widthM: 3 });
    expect(t.history.undoLabel()).toBe("resize Food truck");
  });

  it("a size slider's drag (W or L, quiet while it moves) is one entry on release", async () => {
    const { t } = tool();
    await truck(t);
    const n = t.history.undoLabel();
    for (const w of [3, 3.5, 4, 4.5]) await t.setExtent({ widthM: w, lengthM: 6, centre: null }, true);
    expect(t.history.undoLabel()).toBe(n);
    await t.setExtent({ widthM: 4.5, lengthM: 6, centre: null });
    expect(t.history.undoLabel()).toBe("resize Food truck");
    await t.history.undo();
    expect(t.history.undoLabel()).toBe(n);
  });

  it("undoes a bend of a line, its waypoints back in the store", async () => {
    const { t, store } = tool();
    t.setMode("path");
    t.beginPath(at(0, 0));
    await t.pathTo(at(40, 0));
    const line = (await t.endPath())!;
    expect(t.history.undoLabel()).toMatch(/^draw /);
    await t.bendLine(line.id, at(20, 0), at(20, 15));
    expect(t.history.undoLabel()).toMatch(/^bend /);
    await t.history.undo();
    expect((await row(store, line.id))?.waypoints?.length).toBe(2);
    await t.history.redo();
    expect((await row(store, line.id))?.waypoints?.length).toBe(3);
  });

  it("undoes a note edit to the note before", async () => {
    const { t, store } = tool();
    const b = await bench(t);
    await t.setNote("Shade");
    await t.setNote("Shade at noon");
    expect(t.history.undoLabel()).toBe("edit the note on Bench");
    await t.history.undo();
    expect((await row(store, b.id))?.note).toBe("Shade");
    await t.history.undo();
    expect((await row(store, b.id))?.note ?? null).toBeNull();
  });

  it("undoes a change to someone else's drawing by hiding my version and selecting theirs", async () => {
    const { t, store } = tool();
    const them = await store.add(theirs({ typeId: "food-truck", shape: "square", widthM: 7 }));
    t.absorb(await store.list());
    t.select(them.id);
    await t.setStyle({ widthM: 4 });
    const fork = t.selected()!;
    expect(fork.forkedFrom).toBe(them.id);
    expect(t.history.undoLabel()).toBe("resize Food truck");
    await t.history.undo();
    expect(t.selectedId).toBe(them.id);
    expect((await row(store, fork.id))?.votes).toMatchObject([]);
    await t.history.redo();
    expect((await row(store, fork.id))?.votes).toMatchObject([{ voterId: "me", dir: 1 }]);
    expect(t.selectedId).toBe(fork.id);
  });

  it("undoes a vote on a thing that is there, and the eye's hide", async () => {
    const { t } = tool();
    t.selectExisting(oak);
    await t.voteOnThing(oak, -1);
    expect(t.history.undoLabel()).toBe("vote to remove Tree");
    await t.history.undo();
    expect(t.thingVote(oak)).toBe(0);
    await t.history.redo();
    expect(t.thingVote(oak)).toBe(-1);
    const b = await bench(t, 40, 40);
    const label = t.history.undoLabel();
    t.viewerHidden.hide(b.id);
    t.viewerHidden.show(b.id);
    t.viewerHidden.showAll();
    expect(t.history.undoLabel()).toBe(label);
  });

  it("skips an action on a drawing that has since vanished", async () => {
    const { t, store } = tool();
    const b = await bench(t);
    t.beginMove(b.id); t.moveTo(at(12, 20)); await t.endMove();
    await store.remove(b.id);
    t.absorb(await store.list());
    expect(await t.history.undo()).toMatchObject({ did: "gone", label: "move Bench" });
    expect(t.history.canRedo()).toBe(false);
  });

  it("records nothing while it replays, and a new action clears the redo stack", async () => {
    const { t } = tool();
    const a = await bench(t, 10, 20);
    await bench(t, 30, 20);
    await t.history.undo(); await t.history.undo();
    expect(t.history.canUndo()).toBe(false);
    expect(t.history.redoLabel()).toBe("place Bench");
    await bench(t, 50, 20);
    expect(t.history.canRedo()).toBe(false);
  });

  it("forgets an action whose write the store refused", async () => {
    const { t, store } = tool();
    const them = await store.add(theirs());
    t.absorb(await store.list());
    t.select(them.id);
    const label = t.history.undoLabel();
    store.vote = async () => { throw new HttpError("POST /vote", 403, "no"); };
    await expect(t.vote(1)).rejects.toThrow(/403/);
    expect(t.history.undoLabel()).toBe(label);
  });

  it("leaves the switches out of the stack: a step's remember() records nothing (the panel's back and forward cover views)", () => {
    const { t } = tool();
    t.remember("turn Mine off", () => {}, () => {});
    expect(t.history.canUndo()).toBe(false);
  });
});

import { permanentFailure } from "./40-keep-the-drawing-state";

describe("a failed save that is never retried", () => {
  it("is a 4xx refusal, but not a 429: a rate limit means try later, so the drawing is kept", () => {
    expect(permanentFailure(new HttpError("POST /submissions", 409, "id exists"))).toBe(true);
    expect(permanentFailure(new HttpError("POST /submissions", 429, "too many requests"))).toBe(false);
    expect(permanentFailure(new HttpError("POST /submissions", 503, ""))).toBe(false);
  });
});

describe('a path whose final drag has no route', () => {
  it('does not save the last successful preview as a half path', async () => {
    const store=new MemoryStore();const errors:unknown[]=[];
    let fail=false;
    const t=new DrawingTool({store,authorId:'me',voterId:'me',toXYZ,toLatLon,inRegion:()=>true,onChange:()=>{},onError:e=>errors.push(e),route:async(a,b)=>{if(fail)throw new Error('no permitted surface');return straight(a,b);}});
    t.setMode('path');t.beginPath(at(0,0));await t.pathTo(at(10,10));fail=true;await t.pathTo(at(20,20));
    expect(await t.endPath()).toBeNull();expect(await store.list()).toEqual([]);expect(errors.length).toBeGreaterThan(0);
  });
});

describe('ribbon width when drawing and editing',()=>{
  it('passes width through every route, and keeps a width the surface cannot fit, the path laid anyway',async()=>{
    const widths:number[]=[];const store=new MemoryStore();
    const route=async(a:LatLon,b:LatLon,widthM?:number,anyway?:boolean)=>{widths.push(widthM!);if(widthM!>4&&!anyway)throw new Error('width does not fit');return straight(a,b);};
    const t=new DrawingTool({store,authorId:'me',voterId:'me',toXYZ,toLatLon,inRegion:()=>true,onChange:()=>{},onError:()=>{},route});
    t.setMode('path');await t.setStyle({typeId:'widen-sidewalk'});await t.setStyle({widthM:2});t.beginPath(at(0,0));await t.pathTo(at(10,10));const line=(await t.endPath())!; // a sidewalk may be 10 m wide
    expect(widths).toEqual([2]);await t.setStyle({widthM:8});
    expect((await store.list())[0]!.widthM).toBe(8);expect(t.selected()!.widthM).toBe(8);
    expect(t.selected()!.waypoints).toEqual(line.waypoints);expect(t.selected()!.coords.length).toBeGreaterThan(1);
  });
});

// Eric, 11/21: "shaping the drawing: the path width or endpoint does not fit the permitted surface – this error should
// never appear! I should always be allowed to reshape". The router refuses what the surface forbids unless told to lay
// it anyway; a reshape tells it to, and keeps the end where it was dropped and the width as chosen.
describe('reshaping a path the surface would refuse',()=>{
  const xy=(w:readonly number[])=>[Math.round(w[0]!*1e4)/1e4,Math.round(w[1]!*1e4)/1e4];
  const refusing=()=>{
    const calls:{widthM?:number;anyway?:boolean}[]=[];
    const route=async(a:LatLon,b:LatLon,widthM?:number,anyway?:boolean)=>{
      calls.push({widthM,anyway});
      if(!anyway&&(widthM!>4||toXYZ(a)[0]>=50||toXYZ(b)[0]>=50)) throw new Error('The path width or endpoint does not fit the permitted surface');
      return straight(a,b);
    };
    const errors:unknown[]=[];const store=new MemoryStore('me');
    const t=new DrawingTool({store,authorId:'me',voterId:'me',toXYZ,toLatLon,inRegion:()=>true,onChange:()=>{},onError:(e)=>errors.push(e),route});
    return {t,store,errors,calls};
  };
  const drawn=async(t:DrawingTool)=>{t.setMode('path');await t.setStyle({typeId:'widen-sidewalk'});await t.setStyle({widthM:2});t.beginPath(at(0,0));await t.pathTo(at(20,0));return (await t.endPath())!;};
  it('keeps an end dropped on a cell the surface refuses, where it was dropped',async()=>{
    const {t,store,errors}=refusing();const line=await drawn(t);
    expect(t.beginReshape(line.id,at(20,0),1)).toBe('move-end');
    await t.reshapeTo(at(60,0));
    const saved=(await t.endReshape())!;
    expect(saved).not.toBeNull();expect(errors).toEqual([]);
    expect(xy(saved.waypoints!.at(-1)!)).toEqual([60,0]);expect(xy(saved.waypoints![0]!)).toEqual([0,0]);
    expect(saved.widthM).toBe(2);expect(xy(saved.coords.at(-1)!)).toEqual([60,0]);
    expect(xy((await store.list()).find((s)=>s.id===line.id)!.waypoints!.at(-1)!)).toEqual([60,0]);
  });
  it('keeps a bend dropped there, and a start',async()=>{
    const {t,errors}=refusing();const line=await drawn(t);
    t.beginReshape(line.id,at(10,0),0.5);await t.reshapeTo(at(70,5));let saved=(await t.endReshape())!;
    expect(saved.waypoints!.map(xy)).toEqual([[0,0],[70,5],[20,0]]);
    t.beginReshape(line.id,at(0,0),1);await t.reshapeTo(at(55,-5));saved=(await t.endReshape())!;
    expect(xy(saved.waypoints![0]!)).toEqual([55,-5]);expect(errors).toEqual([]);
  });
  it('keeps a width too wide for where the ends sit, and the ends',async()=>{
    const {t,store,errors}=refusing();const line=await drawn(t);
    await t.setStyle({widthM:8});
    expect(errors).toEqual([]);expect(t.selected()!.widthM).toBe(8);
    const stored=(await store.list()).find((s)=>s.id===line.id)!;
    expect(stored.widthM).toBe(8);expect(stored.waypoints).toEqual(line.waypoints);
  });
  it('does the same while the width slider moves (quiet) and when a bend is removed',async()=>{
    const {t,errors}=refusing();const line=await drawn(t);
    await t.setStyle({widthM:9},true);expect(t.selected()!.widthM).toBe(9);
    t.setStyle({widthM:2});t.beginReshape(line.id,at(10,0),0.5);await t.reshapeTo(at(10,3));await t.endReshape();
    expect(await t.removeBend(line.id,1)).not.toBeNull();expect(errors).toEqual([]);
  });
  it('lays a first drawing the same way: a drag to a refused cell ends in a path',async()=>{
    const {t,errors}=refusing();
    t.setMode('path');await t.setStyle({typeId:'widen-sidewalk'});await t.setStyle({widthM:2});t.beginPath(at(0,0));await t.pathTo(at(80,0));
    const line=(await t.endPath())!;
    expect(xy(line.waypoints!.at(-1)!)).toEqual([80,0]);expect(errors).toEqual([]);
  });
  it('still routes an ordinary reshape through the route it was given',async()=>{
    const {t,calls}=refusing();const line=await drawn(t);calls.length=0;
    t.beginReshape(line.id,at(20,0),1);await t.reshapeTo(at(30,10));const saved=(await t.endReshape())!;
    expect(xy(saved.waypoints!.at(-1)!)).toEqual([30,10]);
    expect(calls.length).toBeGreaterThan(0);for(const c of calls) expect(c.widthM).toBe(2);
  });
});

describe("width of an unselected path edit", () => {
  it("uses the path's own clearance when removing its bend", async () => {
    const widths: number[] = [], store = new MemoryStore();
    const t = new DrawingTool({ store, authorId: "me", voterId: "me", toXYZ, toLatLon, inRegion: () => true, onChange() {}, onError(e) { throw e; },
      route: async (a, b, width) => { widths.push(width!); return straight(a, b); } });
    t.setMode("path"); await t.setStyle({ widthM: 2 }); t.beginPath(at(0, 0)); await t.pathTo(at(20, 0));
    const line = (await t.endPath())!;
    await t.bendLine(line.id, at(10, 0), at(10, 2));
    t.select(null); await t.setStyle({ widthM: 8 }); widths.length = 0;
    await t.removeBend(line.id, 1);
    expect(widths).toEqual([2]);
  });
});


// ── the panel+phases round: a set of selected proposals, joint votes, the take, the flight, the top map ──────────────────
import { afterEach } from "vitest";
import type { Joint } from "@vote-on-proposals/20-describe-a-submission";

/** A tool for one user "me" over a MemoryStore that knows its user, so phases, joints and takes work as the API does. */
function mine(extra: Partial<ConstructorParameters<typeof DrawingTool>[0]> = {}) {
  const changes: Change[] = [], suggestions: (Suggestion | null)[] = [], phases: number[] = [];
  const store = new MemoryStore("me");
  const t = new DrawingTool({
    store, authorId: "me", voterId: "me", route: straight, toXYZ, toLatLon, inRegion: (x) => x < 100,
    onChange: (c) => changes.push(c), onError: (e) => { throw e; },
    suggest: true, onSuggestion: (s) => suggestions.push(s), onPhase: (n) => phases.push(n), ...extra,
  });
  return { t, store, changes, suggestions, phases };
}
/** Someone else's bench, saved through the store by them (so their phase and + are the store's). */
async function theirBench(store: MemoryStore, id: string, x: number, y: number, over: Partial<Submission> = {}) {
  const other = new MemoryStore("them");
  void other;
  return store.add({ id, kind: "point", typeId: "add-bench", widthM: 1.8, shape: "square", color: "#000", coords: [[x, y, 0]], authorId: "them", votes: [], createdAt: 1, ...over });
}
import type { Suggestion } from "@show-the-ground/05-keep-the-app-state";

describe("the selection is a set (multi-select)", () => {
  it("selects several in the order given, none of which is 'the' selection", async () => {
    const { t } = mine();
    const a = await t.placeDot(at(10, 20)), b = await t.placeDot(at(30, 20)), c = await t.placeDot(at(50, 20));
    t.selectIds([c.id, a.id]);
    expect(t.selectedIds()).toEqual([c.id, a.id]);
    expect(t.selectedId).toBeNull();
    expect(t.selected()).toBeNull();
    t.selectIds([b.id]);
    expect(t.selectedId).toBe(b.id);
    expect(t.selectedIds()).toEqual([b.id]);
  });
  it("toggles one: a second toggle takes it out, the rest stay in their order", async () => {
    const { t } = mine();
    const a = await t.placeDot(at(10, 20)), b = await t.placeDot(at(30, 20)), c = await t.placeDot(at(50, 20));
    t.selectIds([]);
    t.toggleSelected(a.id); t.toggleSelected(b.id); t.toggleSelected(c.id);
    expect(t.selectedIds()).toEqual([a.id, b.id, c.id]);
    t.toggleSelected(b.id);
    expect(t.selectedIds()).toEqual([a.id, c.id]);
  });
  it("drops ids it does not know, and keeps at most 50", async () => {
    const { t } = mine();
    const a = await t.placeDot(at(10, 20));
    t.selectIds([a.id, "nope"]);
    expect(t.selectedIds()).toEqual([a.id]);
    for (let i = 0; i < 55; i++) t.subs.set(`x${i}`, { ...a, id: `x${i}` });
    t.selectIds([...t.subs.keys()]);
    expect(t.selectedIds()).toHaveLength(50);
  });
  it("says selection changed, and nothing when the list is the same", async () => {
    const { t, changes } = mine();
    const a = await t.placeDot(at(10, 20)), b = await t.placeDot(at(30, 20));
    changes.length = 0;
    t.selectIds([a.id, b.id]);
    expect(changes.some((c) => c.selection)).toBe(true);
    changes.length = 0;
    t.selectIds([a.id, b.id]);
    expect(changes).toEqual([]);
  });
  it("a selection of several shows every one of them even where the eye or the top map would hide it", async () => {
    const { t } = mine();
    const a = await t.placeDot(at(10, 20)), b = await t.placeDot(at(30, 20));
    t.selectIds([]);
    t.viewerHidden.hide(a.id); t.viewerHidden.hide(b.id);
    expect(t.visible()).toEqual([]);
    t.selectIds([a.id, b.id]);
    expect(t.visible().map((s) => s.id).sort()).toEqual([a.id, b.id].sort());
  });
});

describe("objects and paths are selected together (Eric, 11/21)", () => {
  /** A placed object and a drawn path of mine, and a second object. */
  async function mixed() {
    const m = mine();
    const sq = await m.t.placeDot(at(10, 20));
    m.t.setMode("path"); m.t.beginPath(at(0, 40)); await m.t.pathTo(at(30, 40));
    const path = (await m.t.endPath())!;
    m.t.setMode("select");
    const sq2 = await m.t.placeDot(at(50, 20));
    m.t.selectIds([]);
    return { ...m, sq, path, sq2 };
  }
  it("takes an object and then a path by toggles, and the path and then the object", async () => {
    const { t, sq, path } = await mixed();
    expect(path.kind).toBe("line");
    t.toggleSelected(sq.id); t.toggleSelected(path.id);
    expect(t.selectedIds()).toEqual([sq.id, path.id]);
    t.selectIds([]);
    t.toggleSelected(path.id); t.toggleSelected(sq.id);
    expect(t.selectedIds()).toEqual([path.id, sq.id]);
  });
  it("holds three things of mixed kinds, and gives one back without disturbing the others", async () => {
    const { t, sq, path, sq2 } = await mixed();
    t.toggleSelected(sq.id); t.toggleSelected(path.id); t.toggleSelected(sq2.id);
    expect(t.selectedIds()).toEqual([sq.id, path.id, sq2.id]);
    t.toggleSelected(path.id);
    expect(t.selectedIds()).toEqual([sq.id, sq2.id]);
    t.toggleSelected(path.id); t.toggleSelected(sq.id);
    expect(t.selectedIds()).toEqual([sq2.id, path.id]);
  });
  it("shows each of them on the map even where the eye hides it, and the selected one of each kind is in the selection", async () => {
    const { t, sq, path, sq2 } = await mixed();
    t.viewerHidden.hide(sq.id); t.viewerHidden.hide(path.id); t.viewerHidden.hide(sq2.id);
    expect(t.visible()).toEqual([]);
    t.selectIds([sq.id, path.id]);
    expect(t.visible().map((s) => s.id).sort()).toEqual([sq.id, path.id].sort());
    expect(t.selectedIds().map((id) => t.subs.get(id)!.kind).sort()).toEqual(["line", "point"]);
  });
  it("sets no one style from a mixed selection and has no single selected drawing (the card's size controls are not for it)", async () => {
    const { t, sq, path } = await mixed();
    t.selectIds([sq.id, path.id]);
    expect(t.selected()).toBeNull();
    expect(t.selectedId).toBeNull();
  });
});

describe("a box drawn on the map toggles what it touches", () => {
  const project = (x: number, y: number): [number, number] => [x, y];
  const point = (id: string, x: number, y: number, over: Partial<Submission> = {}): Submission => ({ id, kind: "point", typeId: "add-bench", widthM: 2, shape: "square", color: "#000", coords: [[x, y, 0]], authorId: "me", votes: [{ voterId: "me", dir: 1 }], createdAt: 1, ...over });
  const line = (id: string, pts: [number, number][]): Submission => ({ id, kind: "line", typeId: "add-bike-lane", widthM: 2, color: "#000", coords: pts.map(([x, y]) => [x, y, 0] as [number, number, number]), authorId: "me", votes: [{ voterId: "me", dir: 1 }], createdAt: 1 });
  it("takes a place whose centre is in the box, not one whose edge only touches it", () => {
    const subs = [point("in", 5, 5), point("out", 20, 5), point("edge", 11.5, 5, { widthM: 4 })];
    expect(boxHits(subs, { x0: 0, y0: 0, x1: 10, y1: 10 }, project).sort()).toEqual(["in"]);
  });
  it("takes a path when any of its nodes is in the box, though its ends are outside", () => {
    const subs = [line("path", [[-20, 5], [40, 5]])];
    expect(boxHits(subs, { x0: 0, y0: 0, x1: 10, y1: 10 }, project)).toEqual(["path"]);
    expect(boxHits(subs, { x0: 0, y0: 20, x1: 10, y1: 30 }, project)).toEqual([]);
  });
  it("never takes a removal, and takes a move by where it would go", () => {
    const subs = [point("rm", 5, 5, { typeId: "remove-tree", existing: { kind: "tree", id: "t1" } as never }), point("mv", 6, 6, { typeId: "move-tree", existing: { kind: "tree", id: "t2" } as never })];
    expect(boxHits(subs, { x0: 0, y0: 0, x1: 10, y1: 10 }, project)).toEqual(["mv"]);
  });
  it("skips what cannot be projected (behind the camera)", () => {
    expect(boxHits([point("a", 5, 5)], { x0: 0, y0: 0, x1: 10, y1: 10 }, () => null)).toEqual([]);
  });
  it("is the same box whichever corner it was dragged from", () => {
    const subs = [point("a", 5, 5)];
    expect(boxHits(subs, { x0: 10, y0: 10, x1: 0, y1: 0 }, project)).toEqual(["a"]);
  });
  it("toggleIds: a box over a selected one deselects it, over an unselected one selects it", async () => {
    const { t } = mine();
    const a = await t.placeDot(at(10, 20)), b = await t.placeDot(at(30, 20));
    t.selectIds([a.id]);
    t.toggleIds([a.id, b.id]);
    expect(t.selectedIds()).toEqual([b.id]);
  });
});

describe("undo covers the shared writes, and shows what it did", () => {
  it("records a placement as a placement, with its id, and a fade out on undo and in on redo", async () => {
    const { t } = mine();
    const a = await t.placeDot(at(10, 20));
    const top = t.history.top()!;
    expect(top).toMatchObject({ kind: "place", ids: [a.id], fade: { id: a.id, undo: "out", redo: "in" } });
  });
  it("records a vote with its proposal, and undoing it selects that proposal so the panel shows it", async () => {
    const { t, store } = mine();
    const them = await theirBench(store, "t1", 40, 40);
    t.absorb(await store.list());
    t.select(null);
    await t.voteOn(them.id, 1);
    expect(t.history.top()).toMatchObject({ kind: "vote", ids: [them.id] });
    const out = await t.history.undo();
    expect(out).toMatchObject({ did: "done", ids: [them.id] });
    expect(t.selectedIds()).toEqual([them.id]);
  });
  it("records edits and notes of mine", async () => {
    const { t } = mine();
    const a = await t.placeDot(at(10, 20));
    await t.setNote("hello");
    expect(t.history.top()).toMatchObject({ kind: "note", ids: [a.id] });
    t.beginMove(a.id); t.moveTo(at(12, 20)); await t.endMove();
    expect(t.history.top()).toMatchObject({ kind: "edit", ids: [a.id] });
  });
});

describe("joint votes", () => {
  async function three() {
    const m = mine();
    const a = await m.t.placeDot(at(10, 20)), b = await m.t.placeDot(at(30, 20)), c = await m.t.placeDot(at(50, 20));
    return { ...m, a, b, c };
  }
  it("makes the joint if needed and sets my conditional votes on the members given", async () => {
    const { t, store, a, b, c } = await three();
    await t.voteJoint([a.id, b.id, c.id], [a.id, b.id], 1);
    const [j] = await store.joints();
    expect(j!.members.sort()).toEqual([a.id, b.id, c.id].sort());
    expect(j!.votes.map((v) => v.submissionId).sort()).toEqual([a.id, b.id].sort());
    expect(t.joints()).toHaveLength(1);
  });
  it("is one entry in the history whose undo clears exactly what it set, and redo sets it again", async () => {
    const { t, store, a, b, c } = await three();
    await t.voteJoint([a.id, b.id, c.id], [a.id, b.id, c.id], 1);
    expect(t.history.top()).toMatchObject({ kind: "joint-vote", ids: expect.arrayContaining([a.id, b.id, c.id]) });
    await t.history.undo();
    expect((await store.joints())[0]!.votes).toEqual([]);
    expect(t.joints()[0]!.votes).toEqual([]);
    await t.history.redo();
    expect((await store.joints())[0]!.votes).toHaveLength(3);
  });
  it("undoes only the members it changed: one already voted stays", async () => {
    const { t, store, a, b, c } = await three();
    await t.voteJoint([a.id, b.id, c.id], [a.id], 1);
    await t.voteJoint([a.id, b.id, c.id], [a.id, b.id], 1);
    await t.history.undo();
    expect((await store.joints())[0]!.votes.map((v) => v.submissionId)).toEqual([a.id]);
  });
  it("a vote that changes nothing writes nothing and records nothing", async () => {
    const { t, a, b } = await three();
    await t.voteJoint([a.id, b.id], [a.id, b.id], 1);
    const n = (t as unknown as { history: { top(): unknown } }).history.top();
    await t.voteJoint([a.id, b.id], [a.id, b.id], 1);
    expect(t.history.top()).toBe(n);
  });
  it("takes the store's list of joints as the truth", async () => {
    const { t, a, b } = await three();
    const j: Joint = { id: "jx", members: [a.id, b.id], votes: [] };
    t.absorbJoints([j]);
    expect(t.joints()).toEqual([j]);
  });
  it("says how my vote shows on a pin: for or against when cast alone, conditional when only cast with others", async () => {
    const { t, a, b } = await three();
    expect(t.myMarkOn(a)).toBe("for"); // its author's +
    expect(t.myMarkOn({ ...a, votes: [{ voterId: "me", dir: -1 }] })).toBe("against");
    const theirs = { ...b, votes: [{ voterId: "them", dir: 1 as const }] };
    expect(t.myMarkOn(theirs)).toBeNull();
    t.absorbJoints([{ id: "jx", members: [a.id, b.id], votes: [{ voterId: "me", submissionId: b.id }, { voterId: "acct", submissionId: a.id }] }]);
    expect(t.myMarkOn(theirs)).toBe("conditional");
    expect(t.myMarkOn(a)).toBe("for"); // a direct vote shows as direct
    // a signed-in account's joint votes are kept under its counting id
    expect(t.myMarkOn({ ...a, votes: [] })).toBeNull();
    expect(t.myMarkOn({ ...a, votes: [] }, "acct")).toBe("conditional");
  });
});

describe("the suggestion: Vote for this instead", () => {
  const bench = (id: string, x: number, y: number, over: Partial<Submission> = {}): Submission => ({ id, kind: "point", typeId: "add-bench", widthM: 1.8, shape: "square", color: "#000", coords: [[x, y, 0]], authorId: "them", votes: [{ voterId: "them", dir: 1 }], createdAt: 1, ...over });
  it("finds a type within the reach of its edge (a circle: touching counts)", () => {
    const mineB = bench("m", 0, 0, { authorId: "me", votes: [{ voterId: "me", dir: 1 }], widthM: 2, shape: "circle" });
    const near = bench("n", 1.5, 0, { widthM: 1, shape: "circle" });   // footprints just touch: my centre is 1 m from its edge, my radius 1
    const far = bench("f", 15, 0, { widthM: 1, shape: "circle" });   // 13.5 m off its edge: past LINK_NEAR_M and my radius
    expect(suggestionFor(mineB, [near], "me", 0)?.targetId).toBe("n");
    expect(suggestionFor(mineB, [far], "me", 0)).toBeNull();
    expect(suggestionFor(mineB, [near], "me", 1000)).toMatchObject({ mineId: "m", targetId: "n", expiresAt: 13000, targetVotes: 1 });
  });
  it("offers a link to any other object within LINK_NEAR_M of the gap, however small mine is (Eric, 11/21: \"I never get a suggestion to link a vote\")", () => {
    expect(LINK_NEAR_M).toBe(10);
    const mineB = bench("m", 0, 0, { authorId: "me", votes: [{ voterId: "me", dir: 1 }] });   // a 1.8 m bench: its own side is no reach at all
    expect(suggestionFor(mineB, [bench("six", 7.8, 0)], "me", 0), "a bench 6 m off its edge").toMatchObject({ targetId: "six", distanceM: expect.closeTo(6, 6) });
    expect(suggestionFor(mineB, [bench("ten", 11.8, 0)], "me", 0), "10 m: still near").toMatchObject({ targetId: "ten", distanceM: expect.closeTo(10, 6) });
    expect(suggestionFor(mineB, [bench("far", 12.8, 0)], "me", 0), "11 m: not near").toBeNull();
  });
  it("offers it for another kind of object too (a link needs no matching type)", () => {
    const mineB = bench("m", 0, 0, { authorId: "me" }), tree = bench("t", 3, 0, { typeId: "add-tree" });
    expect(suggestionFor(mineB, [tree], "me", 0)).toMatchObject({ mineId: "m", targetId: "t" });
    const own = (id: string, label: string | null, over: Partial<Submission> = {}) => bench(id, 0, 0, { typeId: CUSTOM_TYPE_ID, label, ...over });
    expect(suggestionFor(own("m", "Hammock", { authorId: "me" }), [own("t", "Swing")], "me", 0)?.targetId).toBe("t");
  });
  it("counts a centre inside the other as distance 0", () => {
    const mineB = bench("m", 0, 0, { authorId: "me", widthM: 1, shape: "circle" });
    expect(suggestionFor(mineB, [bench("i", 0.2, 0, { widthM: 6, shape: "circle" })], "me", 0)?.distanceM).toBe(0);
  });
  it("uses half the larger side as a rectangle's radius", () => {
    const mineB = bench("m", 0, 0, { authorId: "me", widthM: 1, lengthM: 6, shape: "square" });
    expect(suggestionFor(mineB, [bench("n", 3, 0, { widthM: 1, shape: "circle" })], "me", 0)?.targetId).toBe("n");
  });
  it("wants an object (not a path), someone else's, with a + left on it, and not a removal", () => {
    const mineB = bench("m", 0, 0, { authorId: "me" });
    expect(suggestionFor(mineB, [bench("l", 0.5, 0, { kind: "line" })], "me", 0)).toBeNull();
    expect(suggestionFor(mineB, [bench("o", 0.5, 0, { authorId: "me" })], "me", 0)).toBeNull();
    expect(suggestionFor(mineB, [bench("h", 0.5, 0, { votes: [] })], "me", 0)).toBeNull();
    expect(suggestionFor(mineB, [bench("r", 0.5, 0, { typeId: "remove-tree" })], "me", 0)).toBeNull();
  });
  it("prefers the nearest (the votes only break a tie), then the older", () => {
    const mineB = bench("m", 0, 0, { authorId: "me", widthM: 4 });
    const many = bench("many", 1.5, 0, { votes: [{ voterId: "a", dir: 1 }, { voterId: "b", dir: 1 }] });
    const nearer = bench("nearer", 0.5, 0), farther = bench("farther", 1, 0);
    expect(suggestionFor(mineB, [nearer, farther, many], "me", 0)?.targetId).toBe("nearer");
    expect(suggestionFor(mineB, [farther, nearer], "me", 0)?.targetId).toBe("nearer");
    expect(suggestionFor(mineB, [many, bench("same", 1.5, 0)], "me", 0)?.targetId).toBe("many");
  });
  it("skips one I am already for", () => {
    const mineB = bench("m", 0, 0, { authorId: "me" });
    expect(suggestionFor(mineB, [bench("t", 0.5, 0, { votes: [{ voterId: "them", dir: 1 }, { voterId: "me", dir: 1 }] })], "me", 0)).toBeNull();
  });

  afterEach(() => { vi.useRealTimers(); });
  it("comes up when a placement lands near one, names both, and goes by itself at 12 s", async () => {
    vi.useFakeTimers();
    const { t, store, suggestions } = mine();
    await theirBench(store, "t1", 10, 20, { votes: [] });
    await store.vote("t1", "them", 1);
    t.absorb(await store.list());
    t.setMode("place"); await t.setStyle({ typeId: "add-bench" });
    const m = await t.placeDot(at(10.5, 20));
    expect(t.suggestion).toMatchObject({ mineId: m.id, targetId: "t1" });
    expect(suggestions.at(-1)).toMatchObject({ mineId: m.id, targetId: "t1" });
    vi.advanceTimersByTime(11_900);
    expect(t.suggestion).not.toBeNull();
    vi.advanceTimersByTime(200);
    expect(t.suggestion).toBeNull();
    expect(suggestions.at(-1)).toBeNull();
  });
  it("runs 12 s from when it comes up, even when the save answered late", async () => {
    vi.useFakeTimers();
    const store = new MemoryStore("me");
    await theirBench(store, "t1", 10, 20, { votes: [] });
    await store.vote("t1", "them", 1);
    const add = store.add.bind(store);
    store.add = async (s) => { await new Promise((r) => setTimeout(r, 8000)); return add(s); };   // a cold API, a loaded machine
    const { t, suggestions } = mine({ store });
    t.absorb(await store.list());
    t.setMode("place"); await t.setStyle({ typeId: "add-bench" });
    const placed = t.placeDot(at(10.5, 20));
    await vi.advanceTimersByTimeAsync(8000);
    const m = await placed;
    const cameAt = Date.now();
    expect(t.suggestion).toMatchObject({ mineId: m.id, targetId: "t1" });
    expect(t.suggestion?.expiresAt).toBe(cameAt + SUGGEST_MS);
    vi.advanceTimersByTime(11_900);
    expect(t.suggestion).not.toBeNull();
    vi.advanceTimersByTime(200);
    expect(t.suggestion).toBeNull();
    expect(suggestions.at(-1)).toBeNull();
  });
  it("is not offered for a move of my object, nor when the feature is off", async () => {
    const off = mine({ suggest: false });
    await theirBench(off.store, "t1", 10, 20); await off.store.vote("t1", "them", 1);
    off.t.absorb(await off.store.list());
    off.t.setMode("place"); await off.t.setStyle({ typeId: "add-bench" });
    await off.t.placeDot(at(10.5, 20));
    expect(off.t.suggestion).toBeNull();
    const on = mine();
    await theirBench(on.store, "t1", 10, 20); await on.store.vote("t1", "them", 1);
    on.t.absorb(await on.store.list());
    on.t.setMode("place"); await on.t.setStyle({ typeId: "add-bench" });
    const m = await on.t.placeDot(at(60, 20));
    on.t.dismissSuggestion();
    on.t.beginMove(m.id); on.t.moveTo(at(10.5, 20)); await on.t.endMove();
    expect(on.t.suggestion).toBeNull();
  });
  it("any other action dismisses it, and my object stays", async () => {
    const { t, store } = mine();
    await theirBench(store, "t1", 10, 20); await store.vote("t1", "them", 1);
    t.absorb(await store.list());
    t.setMode("place"); await t.setStyle({ typeId: "add-bench" });
    const m = await t.placeDot(at(10.5, 20));
    expect(t.suggestion).not.toBeNull();
    t.select(null);
    expect(t.suggestion).toBeNull();
    expect(t.subs.get(m.id)).toBeDefined();
  });
  it("Keep mine is dismissSuggestion: nothing is written", async () => {
    const { t, store } = mine();
    await theirBench(store, "t1", 10, 20); await store.vote("t1", "them", 1);
    t.absorb(await store.list());
    t.setMode("place"); await t.setStyle({ typeId: "add-bench" });
    const m = await t.placeDot(at(10.5, 20));
    t.dismissSuggestion();
    expect((await store.list()).find((s) => s.id === m.id)!.votes.some((v) => v.voterId === "me" && v.dir === 1)).toBe(true);
  });
  it("taking it converts mine in one write: mine hidden, my + on the other, the other selected, the phase not advanced twice", async () => {
    const { t, store, phases } = mine();
    await theirBench(store, "t1", 10, 20); await store.vote("t1", "them", 1);
    t.absorb(await store.list());
    t.setMode("place"); await t.setStyle({ typeId: "add-bench" });
    const m = await t.placeDot(at(10.5, 20));
    expect(phases.at(-1)).toBe(1);
    await t.takeInstead(m.id, "t1");
    const rows = await store.list();
    expect(rows.find((s) => s.id === m.id)!.votes).toEqual([]);
    expect(rows.find((s) => s.id === "t1")!.votes.some((v) => v.voterId === "me" && v.dir === 1)).toBe(true);
    expect(t.selectedIds()).toEqual(["t1"]);
    expect(t.suggestion).toBeNull();
    expect(phases.at(-1)).toBe(1);
    expect(t.history.top()).toMatchObject({ kind: "take", ids: [m.id, "t1"] });
  });
  it("undoing a take puts mine back and takes my + off the other; redo takes again", async () => {
    const { t, store } = mine();
    await theirBench(store, "t1", 10, 20); await store.vote("t1", "them", 1);
    t.absorb(await store.list());
    t.setMode("place"); await t.setStyle({ typeId: "add-bench" });
    const m = await t.placeDot(at(10.5, 20));
    await t.takeInstead(m.id, "t1");
    await t.history.undo();
    let rows = await store.list();
    expect(rows.find((s) => s.id === m.id)!.votes.some((v) => v.voterId === "me" && v.dir === 1)).toBe(true);
    expect(rows.find((s) => s.id === "t1")!.votes.some((v) => v.voterId === "me")).toBe(false);
    expect(t.subs.get(m.id)!.votes.some((v) => v.voterId === "me")).toBe(true);
    await t.history.redo();
    rows = await store.list();
    expect(rows.find((s) => s.id === "t1")!.votes.some((v) => v.voterId === "me" && v.dir === 1)).toBe(true);
  });
  it("a take is only for the suggestion's own pair: a refused one reports and keeps mine", async () => {
    const { t, store } = mine();
    await theirBench(store, "t1", 10, 20); await store.vote("t1", "them", 1);
    t.absorb(await store.list());
    t.setMode("place"); await t.setStyle({ typeId: "add-bench" });
    const m = await t.placeDot(at(10.5, 20));
    await expect(t.takeInstead(m.id, "nope")).rejects.toThrow();
    expect(t.subs.get(m.id)!.votes.some((v) => v.voterId === "me" && v.dir === 1)).toBe(true);
  });
});

describe("my phase", () => {
  it("tracks placement turns and accepts a server-confirmed undo", async () => {
    const { t, phases } = mine();
    t.setMyPhase(1);
    await t.placeDot(at(10, 20));
    await t.placeDot(at(30, 20));
    expect(phases.filter((n, i, a) => a[i - 1] !== n)).toEqual([1, 2]);
    t.setMyPhase(1);
    expect(t.myPhase()).toBe(1);
  });
  it("does not rise for a vote, or for a removal made by voting on a thing", async () => {
    const { t, store, phases } = mine();
    await theirBench(store, "t1", 10, 20);
    t.absorb(await store.list());
    await t.voteOn("t1", 1);
    await t.voteOnThing({ kind: "tree", id: "tree:1", label: "tree", x: 1, y: 1, radiusM: 2, heightM: 5 } as Thing, -1);
    expect(phases).toEqual([]);
  });
});

describe("the flight and the fade of an undo", () => {
  afterEach(() => { vi.useRealTimers(); });
  const setup = () => {
    vi.useFakeTimers();
    const flights: (readonly string[])[] = [];
    let land = true;
    const m = mine();
    m.t.setFlight(async (ids) => { flights.push(ids); return { landed: land }; }, () => false);
    return { ...m, flights, stop: () => { land = false; } };
  };
  it("undoes at the press: the store already shows the change while the camera is still flying", async () => {
    const { t, store, flights } = setup();
    const a = await t.placeDot(at(10, 20));
    const out = await t.history.undo();
    expect((await store.list()).find((s) => s.id === a.id)!.votes).toEqual([]);
    expect(flights).toEqual([]);
    const playing = t.playOutcome(out);
    await vi.advanceTimersByTimeAsync(0);
    expect(flights).toEqual([[a.id]]);
    await vi.advanceTimersByTimeAsync(FADE_MS * 2);
    await playing;
  });
  it("keeps the undone object on the map through the flight, fades it out over FADE_MS, then it is gone", async () => {
    const { t, store } = setup();
    const a = await t.placeDot(at(10, 20));
    t.select(null);
    const out = await t.history.undo();
    expect(t.visible().map((s) => s.id)).toEqual([a.id]);
    expect(t.strength(t.subs.get(a.id)!)).toBe(1);
    const playing = t.playOutcome(out);
    await vi.advanceTimersByTimeAsync(FADE_MS / 2);
    const mid = t.strength(t.subs.get(a.id)!);
    expect(mid).toBeGreaterThan(0.05);
    expect(mid).toBeLessThan(0.95);
    await vi.advanceTimersByTimeAsync(FADE_MS);
    await playing;
    expect(t.visible()).toEqual([]);
    expect((await store.list()).find((s) => s.id === a.id)!.votes).toEqual([]);
  });
  it("holds an undone placement through its flight when the phase becomes empty", async () => {
    const { t } = setup();
    const a = await t.placeDot(at(10, 20));
    t.select(null);
    const out = await t.history.undo();
    t.setTopFilter({ selected: new Set(), phase: 1 });
    expect(t.visible().map((s) => s.id)).toContain(a.id);
    expect(t.objectStrength(t.subs.get(a.id)!)).toBe(1);
    const playing = t.playOutcome(out);
    await vi.advanceTimersByTimeAsync(FADE_MS * 2);
    await playing;
    expect(t.visible()).toEqual([]);
  });
  it("a touch that stops the flight leaves the change applied: no fade, gone at once", async () => {
    const { t, stop } = setup();
    const a = await t.placeDot(at(10, 20));
    t.select(null);
    const out = await t.history.undo();
    stop();
    await t.playOutcome(out);
    expect(t.visible()).toEqual([]);
    expect(t.subs.get(a.id)).toBeDefined();
  });
  it("redo flies to the place, then fades the object in from nothing", async () => {
    const { t } = setup();
    const a = await t.placeDot(at(10, 20));
    t.select(null);
    const first = t.playOutcome(await t.history.undo());
    await vi.advanceTimersByTimeAsync(FADE_MS * 2);
    await first;
    const out = await t.history.redo();
    expect(t.strength(t.subs.get(a.id)!)).toBe(0);
    const playing = t.playOutcome(out);
    await vi.advanceTimersByTimeAsync(FADE_MS * 2);
    await playing;
    expect(t.strength(t.subs.get(a.id)!)).toBe(1);
  });
  it("under reduced motion there is no flight and no fade, and the object is gone at once", async () => {
    vi.useFakeTimers();
    const flights: unknown[] = [];
    const { t } = mine();
    t.setFlight(async (ids) => { flights.push(ids); return { landed: true }; }, () => true);
    const a = await t.placeDot(at(10, 20));
    t.select(null);
    const out = await t.history.undo();
    expect(t.visible()).toEqual([]);
    expect(await t.playOutcome(out)).toBe("still");
    expect(flights).toEqual([]);
    expect(t.subs.get(a.id)).toBeDefined();
  });
  it("with no flight hook an undo is just applied", async () => {
    const { t } = mine();
    await t.placeDot(at(10, 20));
    t.select(null);
    const out = await t.history.undo();
    expect(t.visible()).toEqual([]);
    expect(await t.playOutcome(out)).toBe("still");
  });
  it("a vote undone flies to its proposal and fades nothing", async () => {
    const { t, store, flights } = setup();
    await theirBench(store, "t1", 40, 40);
    t.absorb(await store.list());
    await t.voteOn("t1", 1);
    const out = await t.history.undo();
    await t.playOutcome(out);
    expect(flights).toEqual([["t1"]]);
    expect(t.visible().map((s) => s.id)).toContain("t1");
  });
});

describe("the top map decides what the map shows", () => {
  const sub = (id: string, over: Partial<Submission> = {}): Submission => ({ id, kind: "point", typeId: "add-bench", widthM: 1, shape: "circle", color: "#000", coords: [[1, 1, 0]], authorId: "them", votes: [{ voterId: "them", dir: 1 }], createdAt: 1, phase: 1, ...over });
  const filter = (selected: string[], phase = 1) => ({ selected: new Set(selected), phase });
  const ctx = { mine: () => false, protectedIds: new Set<string>() };
  it("shows what the top map selected, in full", () => {
    expect(topShows(sub("a"), filter(["a"], 2), ctx)).toBe(1);
  });
  it("hides a proposal of an earlier or later phase that did not make it", () => {
    expect(topShows(sub("b", { phase: 1 }), filter(["a"], 2), ctx)).toBe(0);
    expect(topShows(sub("c", { phase: 3 }), filter(["a"], 2), ctx)).toBe(0);
  });
  it("hides other people's same-turn proposals", () => {
    const k = topShows(sub("b", { phase: 2 }), filter(["a"], 2), ctx);
    expect(k).toBe(0);
  });
  it("excludes same-turn objects from the areas the suggestions go to", () => {
    const { t } = mine();
    const winner = sub("winner", { coords: [[10, 10, 0]] });
    const loop = sub("jogging-loop", { typeId: "jogging-loop", coords: [[30, 10, 0]] });
    t.absorb([winner, loop]);
    t.setTopFilter(filter([winner.id], 1));
    expect(t.strength(loop)).toBe(0);
    const result = findAreas(withFamilies(t.phaseRows()), { cellM: 1, bounds: { minX: 0, minY: 0, maxX: 50, maxY: 30 } });
    expect(result?.areas.flatMap((h) => h.memberIds) ?? []).not.toContain(loop.id);
  });
  it("shows mine but cannot reveal a future proposal by protecting it", () => {
    expect(topShows(sub("m", { authorId: "me", phase: 5 }), filter(["chosen"], 1), { ...ctx, mine: (s) => s.authorId === "me" })).toBe(1);
    expect(topShows(sub("p", { phase: 5 }), filter(["chosen"], 1), { ...ctx, protectedIds: new Set(["p"]) })).toBe(0);
  });
  it("with no filter (Show all) everything shows as it did", () => {
    expect(topShows(sub("z"), null, ctx)).toBe(1);
  });
  it("draws only what was chosen when the admin browses a turn: not even their own losers (Eric, 11/21 18:38)", () => {
    const own = { ...ctx, mine: (s: { authorId?: string }) => s.authorId === "me" };
    const only = { ...filter(["chosen", "my-winner"], 3), onlyChosen: true };
    expect(topShows(sub("my-loser", { authorId: "me", phase: 1 }), only, own)).toBe(0);
    expect(topShows(sub("my-winner", { authorId: "me", phase: 1 }), only, own)).toBe(1);
    expect(topShows(sub("chosen", { phase: 1 }), only, own)).toBe(1);
    expect(topShows(sub("my-loser", { authorId: "me", phase: 1 }), filter(["chosen"], 3), own)).toBe(1); // at my own turn, mine stay
  });
  it("leaves the admin's own losing proposal off the map and its outlines while they browse a turn", async () => {
    const { t, store } = mine();
    await store.add({ id: "my-loser", kind: "point", typeId: "add-bench", widthM: 1.8, shape: "square", color: "#000", coords: [[10, 10, 0]], authorId: "me", votes: [{ voterId: "me", dir: 1 }], createdAt: 2 });
    await theirBench(store, "winner", 10, 10, { votes: [{ voterId: "them", dir: 1 }, { voterId: "x", dir: 1 }] });
    t.absorb(await store.list());
    t.setTopFilter({ selected: new Set(["winner"]), phase: 5, onlyChosen: true });
    expect(t.visible().map((s) => s.id)).toEqual(["winner"]);
    expect(t.phaseRows().map((s) => s.id)).toEqual(["winner"]);
    t.setTopFilter({ selected: new Set(["winner"]), phase: 5 });
    expect(t.visible().map((s) => s.id).sort()).toEqual(["my-loser", "winner"]);
  });
  it("lists for a visitor the proposals their turn lets them see (R3), chosen for the top map or not: none of anyone else's at turn 0", () => {
    const { t } = mine();
    const early = sub("early", { phase: 0 }), loser = sub("loser", { phase: 0 }), later = sub("later", { phase: 1 }), own = sub("own", { authorId: "me", phase: 3 });
    t.absorb([early, loser, later, own]);
    t.setTopFilter(filter(["early"], 0));
    expect(t.eligibleRows().map((s) => s.id)).toEqual(["own"]);                       // a newcomer: their own alone
    t.setTopFilter(filter(["early"], 1));
    expect(t.eligibleRows().map((s) => s.id).sort()).toEqual(["early", "loser", "own"]); // the loser too: it can still be opened and voted for
    t.setTopFilter(null);
    expect(t.eligibleRows().map((s) => s.id).sort()).toEqual(["early", "later", "loser", "own"]);   // Show all, or no phases
  });
  it("feeds phase-visible drawings to outlines, including an empty phase and Show all", async () => {
    const { t, store } = mine();
    await theirBench(store, "jogging-loop", 10, 10, { typeId: "jogging-loop", kind: "line", coords: [[10, 10, 0], [15, 10, 0]] });
    await theirBench(store, "later", 30, 10);
    t.absorb(await store.list());
    const outlines = () => findAreas(withFamilies(t.phaseRows()), { cellM: 1, bounds: { minX: 0, minY: 0, maxX: 50, maxY: 30 } })?.areas.flatMap((h) => h.memberIds) ?? [];
    t.setTopFilter({ selected: new Set(["later"]), phase: 2 });
    expect(outlines()).not.toContain("jogging-loop");
    expect(outlines()).toContain("later");
    expect(t.phaseRows().map((s) => s.id)).toEqual(["later"]);
    expect(t.visible().map((s) => s.id)).toEqual(["later"]);
    t.setTopFilter({ selected: new Set(), phase: 2 });
    expect(t.phaseRows()).toEqual([]);
    expect(outlines()).toEqual([]);
    expect(t.visible()).toEqual([]);
    t.setTopFilter(null);
    expect(t.phaseRows().map((s) => s.id).sort()).toEqual(["jogging-loop", "later"]);
    expect(outlines().sort()).toEqual(["jogging-loop", "later"]);
  });
  it("shares a temporarily selected drawing with the areas' source", async () => {
    const { t, store } = mine();
    await theirBench(store, "chosen", 10, 10); await theirBench(store, "selected", 30, 10);
    t.absorb(await store.list());
    t.setTopFilter({ selected: new Set(["chosen"]), phase: 9 });
    expect(t.phaseRows().map((s) => s.id)).not.toContain("selected");
    t.select("selected");
    expect(t.visible().map((s) => s.id)).toContain("selected");
    expect(t.phaseRows().map((s) => s.id)).toContain("selected");
  });
  it("the tool applies it to visible(), to hit tests, and keeps submissions() whole", async () => {
    const { t, store } = mine();
    await theirBench(store, "w", 10, 10); await theirBench(store, "l", 30, 10);
    t.absorb(await store.list());
    t.setTopFilter({ selected: new Set(["w"]), phase: 5 });
    expect(t.visible().map((s) => s.id)).toEqual(["w"]);
    expect(t.hitTest(30, 10, 1)).toBeNull();
    expect(t.submissions().map((s) => s.id).sort()).toEqual(["l", "w"]);
    t.setTopFilter(null);
    expect(t.visible()).toHaveLength(2);
  });
  it("shows the suggestion's target even where the top map hides it", async () => {
    const { t, store } = mine();
    await theirBench(store, "t1", 10, 20); await store.vote("t1", "them", 1);
    t.absorb(await store.list());
    t.setTopFilter({ selected: new Set(["other"]), phase: 9 });
    t.setMode("place"); await t.setStyle({ typeId: "add-bench" });
    await t.placeDot(at(10.5, 20));
    expect(t.suggestion?.targetId).toBe("t1");
    expect(t.visible().map((s) => s.id)).toContain("t1");
  });
});

describe("a type's own size limits (Brook 5, Morwenna 4; Track R's proposal-sizes.json)", () => {
  const place = async (typeId: string) => { const { t, store } = tool(); t.setMode("place"); await t.setStyle({ typeId }); const s = await t.placeDot(at(10, 10)); return { t, store, s }; };
  const bench = () => theirs({ typeId: "add-bench", shape: "square", widthM: 2, lengthM: 1, coords: [[10, 10, 0]] });
  it("holds the placement to come to its type: a tree's crown grows to its row's largest, not the kind's 40 m, and shrinks to its smallest", async () => {
    const { t } = tool();
    t.setMode("place");
    await t.setStyle({ typeId: "add-tree" });
    const tree = sizeLimitsOf("add-tree", "point");
    expect(tree.max).toBeLessThan(40);
    t.resizePlacement(100);
    expect(t.style.widthM).toBe(tree.max);
    await t.setStyle({ widthM: 0.1 });
    expect(t.style.widthM).toBe(tree.min);
  });
  it("holds a typed W and L to the type: the largest for both sides, the smallest for the longer side only", async () => {
    const { t } = await place("add-bench"); // 1.2 to 2.4 m
    await t.setExtent({ widthM: 30, lengthM: 0.1, centre: null });
    expect([t.selected()!.widthM, t.selected()!.lengthM]).toEqual([2.4, 0.3]);
    await t.setExtent({ widthM: 0.5, lengthM: 0.5, centre: null });
    expect([t.selected()!.widthM, t.selected()!.lengthM]).toEqual([1.2, 0.5]);
  });
  it("holds the pinch and the card's width to the selection's type", async () => {
    const { t } = await place("add-tree");
    await t.setStyle({ widthM: 99 });
    expect(t.selected()!.widthM).toBe(sizeLimitsOf("add-tree", "point").max);
  });
  it("a corner dragged past a limit keeps the rectangle's proportion: the largest factor that keeps both sides inside", () => {
    const out = scaledExtent(bench(), [11, 10.5], [20, 15]); // ten times further out: 2.4 is the most a bench is long
    expect([+out.widthM.toFixed(6), +out.lengthM.toFixed(6)]).toEqual([2.4, 1.2]);
    const inn = scaledExtent(bench(), [11, 10.5], [10.1, 10.05]); // a tenth: 1.2 is the least
    expect([+inn.widthM.toFixed(6), +inn.lengthM.toFixed(6)]).toEqual([1.2, 0.6]);
  });
  it("an edge dragged stops at the type's largest; the shorter side may go down to the kind's smallest", () => {
    expect(edgeResized(bench(), 1, [40, 10]).widthM).toBe(2.4);
    expect(edgeResized(bench(), 0, [10, 9.6]).lengthM).toBeCloseTo(0.3, 6); // the north edge, at 10.5, dragged to 9.6
  });
  it("a type with one size (a signal pole) has nothing to drag", async () => {
    const { t, s } = await place("add-pedestrian-signal");
    expect(t.sizeable(s)).toBe(false);
    expect(t.sizeable((await place("add-tree")).s)).toBe(true);
  });
});

describe("a change of type keeps the size the user set (Brook, 2026-11-19: the W and L she had set were reset)", () => {
  const place = async (typeId: string) => { const { t, store } = tool(); t.setMode("place"); await t.setStyle({ typeId }); const s = await t.placeDot(at(10, 10)); return { t, store, s }; };
  it("keeps W and L where the new type has them, held to what the new type allows", async () => {
    const { t, store } = await place("add-raised-crosswalk");
    await t.setExtent({ widthM: 8, lengthM: 12, centre: null });
    await t.pickType(TYPES_BY_ID.get("daylight-this-corner")!); // 3 to 12 m
    expect(t.selected()).toMatchObject({ typeId: "daylight-this-corner", shape: "square", widthM: 8, lengthM: 12 });
    expect((await store.list())[0]).toMatchObject({ typeId: "daylight-this-corner", widthM: 8, lengthM: 12 });
    await t.pickType(TYPES_BY_ID.get("add-bus-shelter")!); // 3 to 6 m
    expect(t.selected()).toMatchObject({ typeId: "add-bus-shelter", shape: "square", widthM: 6, lengthM: 6 });
  });
  it("keeps a circle its size and its shape", async () => {
    const { t } = await place("add-tree");
    await t.setStyle({ widthM: 9 });
    await t.pickType(TYPES_BY_ID.get("fix-dangerous-intersection")!);
    expect(t.selected()).toMatchObject({ typeId: "fix-dangerous-intersection", shape: "circle", widthM: 9 });
    expect(t.selected()!.lengthM).toBeUndefined();
  });
  it("takes the new type's own size and shape when the size was never set", async () => {
    const { t } = await place("add-bench"); // 1.8 m, a square
    await t.pickType(TYPES_BY_ID.get("add-bus-shelter")!);
    expect(t.selected()).toMatchObject({ typeId: "add-bus-shelter", shape: "square", widthM: 4 });
    expect(t.selected()!.lengthM).toBeUndefined();
    await t.pickType(TYPES_BY_ID.get("add-tree")!);
    expect(t.selected()).toMatchObject({ typeId: "add-tree", shape: "circle", widthM: 1.5 });
  });
  it("keeps a line the width the user set, held to the new type; one never set takes the new type's", async () => {
    const { t } = tool();
    t.setMode("path");
    await t.setStyle({ typeId: "add-bike-lane" });
    t.beginPath(at(0, 0)); await t.pathTo(at(30, 0));
    await t.endPath();
    await t.pickType(TYPES_BY_ID.get("add-bus-lane")!);
    expect(t.selected()).toMatchObject({ typeId: "add-bus-lane", widthM: 3.35 });
    await t.setStyle({ widthM: 4 });
    await t.pickType(TYPES_BY_ID.get("widen-sidewalk")!); // 1 to 10 m
    expect(t.selected()).toMatchObject({ typeId: "widen-sidewalk", widthM: 4 });
    await t.pickType(TYPES_BY_ID.get("add-bike-lane")!); // 1.2 to 3.5 m
    expect(t.selected()).toMatchObject({ typeId: "add-bike-lane", widthM: 3.5 });
  });
});

describe("a placement undone and redone is on the top map again (the shepherd, 2026-11-20: Top at 'Phase 2 of 2' listed nothing while the bench stood on the map)", () => {
  it("at my phase, though its + now carries the phase it was cast again in", async () => {
    const store = new MemoryStore("me");
    let myPhase = 0;
    const t = new DrawingTool({ store, authorId: "me", voterId: "me", route: straight, toXYZ, toLatLon, inRegion: () => true, onChange: () => {}, onError: (e) => { throw e; }, onPhase: (n) => { myPhase = n; } });
    const top = () => { const { proposals, votes, ghosts } = topInputOf(t.submissions(), t.joints()); return chooseTopMap(proposals, votes, ghosts, { phase: myPhase, viewerId: "me" }); };
    t.setMode("place");
    await t.setStyle({ typeId: "add-bench" });
    const bench = await t.placeDot(at(10, 10));
    expect(myPhase).toBe(1);
    expect(top().selected).toEqual([bench.id]);
    await t.history.undo();
    expect(top().selected).toEqual([]);
    await t.history.redo();
    // the bench is phase 1's, its + (cast again) phase 2's: the map of phase 2 holds it
    expect(t.submissions()[0]).toMatchObject({ phase: 0, votes: [{ dir: 1, phase: 0 }] });
    expect(top()).toMatchObject({ selected: [bench.id], phase: 1, maxPhase: 1 });
  });
});

describe("linking a placement (Eric, 11/21)", () => {
  it("keeps the linked zero-vote proposal visible after deselection and a fresh feed", async () => {
    const { t, store } = mine();
    const a = await t.placeDot(at(10, 20));
    const b = await theirBench(store, "neighbour", 11, 20);
    t.absorb(await store.list());
    await t.linkVote(a.id, b.id);
    t.selectIds([]);
    expect(t.submissions().find(s => s.id === a.id)?.votes).toEqual([]);
    expect(t.visible().map(s => s.id)).toContain(a.id);
    expect(t.hiddenOfMine().map(s => s.id)).not.toContain(a.id);
    const fresh = mine(); fresh.t.absorb(await store.list()); fresh.t.absorbJoints(await store.joints());
    expect(fresh.t.visible().map(s => s.id)).toContain(a.id);
  });
});

describe("accepting the offer to link (Eric, 11/21: \"selecting the two objects, and opening that linked proposal\")", () => {
  /** A placement beside someone's bench, its offer on screen. */
  async function offered() {
    const m = mine();
    const a = await m.t.placeDot(at(10, 20)), b = await theirBench(m.store, "neighbour", 12, 20, { votes: [{ voterId: "them", dir: 1 }] });
    m.t.absorb(await m.store.list());
    return { ...m, a, b };
  }
  it("withdraws my separate + on the new object, makes the linked proposal of the two, then selects both, mine first", async () => {
    const { t, store, a, b, changes } = await offered();
    const calls: string[] = [];
    const link = store.link!.bind(store); store.link = async (m, o) => { calls.push("link"); return link(m, o); };
    const was = changes.length;
    await t.linkVote(a.id, b.id);
    expect(calls).toEqual(["link"]);   // the one write: both joint votes cast and my direct + on mine deleted by the API together
    expect((await store.list()).find((x) => x.id === a.id)?.votes).toEqual([]);   // the separate vote is gone
    const [joint] = await store.joints();
    expect(joint?.members.slice().sort()).toEqual([a.id, b.id].sort());
    expect(joint?.votes.map((v) => v.submissionId).sort()).toEqual([a.id, b.id].sort());
    expect(t.selectedIds()).toEqual([a.id, b.id]);   // the two objects selected: the page opens the linked view on two ids
    expect(changes.slice(was).some((c) => c.selection)).toBe(true);   // and says so, so the panel follows
    expect(t.suggestion).toBeNull();   // the offer is answered
  });
  it("selects the two even when the link was a re-link of one already made (another member's vote already there)", async () => {
    const { t, a, b } = await offered();
    await t.voteJoint([a.id, b.id], [b.id], 1);
    t.select(null);
    await t.linkVote(a.id, b.id);
    expect(t.selectedIds()).toEqual([a.id, b.id]);
  });
  it("is undone as one step: my + comes back and the joint votes go; the selection is not part of it", async () => {
    const { t, store, a, b } = await offered();
    await t.linkVote(a.id, b.id);
    await t.history.undo();
    expect((await store.list()).find((x) => x.id === a.id)?.votes.some((v) => v.voterId === "me" && v.dir === 1)).toBe(true);
    expect((await store.joints())[0]?.votes).toEqual([]);
    await t.history.redo();
    expect((await store.list()).find((x) => x.id === a.id)?.votes).toEqual([]);
    expect((await store.joints())[0]?.votes).toHaveLength(2);
  });
  it("leaves the turn where placing put it (a link does not spend one)", async () => {
    const { t, a, b, phases } = await offered();
    const was = t.myPhase();
    await t.linkVote(a.id, b.id);
    expect(t.myPhase()).toBe(was);
    expect(phases.at(-1)).toBe(was);
  });
  it("selects nothing when the link fails, and keeps the offer's objects as they were", async () => {
    const { t, store, a, b } = await offered();
    store.link = async () => { throw new Error("down"); };
    t.select(null);
    await expect(t.linkVote(a.id, b.id)).rejects.toThrow("down");
    expect(t.selectedIds()).toEqual([]);
  });
});

describe("the offer's two answers on a placement on top of another's (Eric, 11/21: \"two suggestion boxes\")", () => {
  async function onTop() {
    const m = mine();
    const a = await m.t.placeDot(at(10, 20)), b = await theirBench(m.store, "neighbour", 10.5, 20, { votes: [{ voterId: "them", dir: 1 }] });
    m.t.absorb(await m.store.list());
    return { ...m, a, b };
  }
  it("downvote casts my − on the existing proposal, then selects it alone (which opens its view)", async () => {
    const { t, store, a, b, changes } = await onTop();
    const calls: string[] = [];
    const vote = store.vote.bind(store); store.vote = async (id, voter, dir) => { calls.push(`vote ${id} ${dir}`); return vote(id, voter, dir); };
    const was = changes.length;
    await t.downvoteNearby(b.id);
    expect(calls).toEqual([`vote ${b.id} -1`]);
    expect((await store.list()).find((x) => x.id === b.id)?.votes.some((v) => v.voterId === "me" && v.dir === -1)).toBe(true);
    expect(t.selectedIds()).toEqual([b.id]);
    expect(changes.slice(was).some((c) => c.selection)).toBe(true);
    expect(t.suggestion).toBeNull();
    expect((await store.list()).find((x) => x.id === a.id)?.votes.some((v) => v.voterId === "me" && v.dir === 1), "mine keeps its +").toBe(true);
  });
  it("downvote is one Undo step: my − comes off", async () => {
    const { t, store, b } = await onTop();
    await t.downvoteNearby(b.id);
    await t.history.undo();
    expect((await store.list()).find((x) => x.id === b.id)?.votes.some((v) => v.voterId === "me")).toBe(false);
  });
  it("link never leaves the object I placed without support, at any step on the store, and it stays listed and placed", async () => {
    const { t, store, a, b } = await onTop();
    const seen: string[] = [];
    const watch = async (what: string) => { const row = (await store.list()).find((x) => x.id === a.id); seen.push(`${what}: ${row && hasSupport(row) ? "stands" : "GONE"}`); };
    for (const k of ["link", "vote", "voteJoint", "saveJoint", "placement"] as const) {
      const f = (store as any)[k]?.bind(store); if (!f) continue;
      (store as any)[k] = async (...args: unknown[]) => { await watch(`before ${k}`); const r = await f(...args); await watch(`after ${k}`); return r; };
    }
    await t.linkVote(a.id, b.id);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.filter((x) => x.endsWith("GONE"))).toEqual([]);
    expect(seen.some((x) => x.startsWith("before placement") || x.startsWith("after placement")), "no withdrawal call").toBe(false);
    const row = (await store.list()).find((x) => x.id === a.id)!;
    expect(row.votes).toEqual([]);   // 0 direct
    expect(row.conditionalVotes).toBe(1);   // 1 linked
    expect(t.visible().map((x) => x.id)).toContain(a.id);
    expect(t.submissions().find((x) => x.id === a.id)).toMatchObject({ conditionalVotes: 1, votes: [] });
  });
  it("Undo of a link brings my + back before it takes the linked votes off, so the object never stands without either", async () => {
    const { t, store, a, b } = await onTop();
    await t.linkVote(a.id, b.id);
    const seen: string[] = [];
    const watch = async (what: string) => { const row = (await store.list()).find((x) => x.id === a.id); seen.push(`${what}: ${row && hasSupport(row) ? "stands" : "GONE"}`); };
    for (const k of ["vote", "voteJoint", "placement"] as const) {
      const f = (store as any)[k].bind(store);
      (store as any)[k] = async (...args: unknown[]) => { await watch(`before ${k}`); const r = await f(...args); await watch(`after ${k}`); return r; };
    }
    await t.history.undo();
    expect(seen.filter((x) => x.endsWith("GONE"))).toEqual([]);
    expect(seen.some((x) => x.includes("placement"))).toBe(false);
    const row = (await store.list()).find((x) => x.id === a.id)!;
    expect(row.votes.some((v) => v.voterId === "me" && v.dir === 1)).toBe(true);
    expect(row.conditionalVotes ?? 0).toBe(0);
  });
  it("a failed link changes nothing: mine keeps its +, stands and is not withdrawn", async () => {
    const { t, store, a, b } = await onTop();
    store.link = async () => { throw new Error("down"); };
    await expect(t.linkVote(a.id, b.id)).rejects.toThrow("down");
    const row = (await store.list()).find((x) => x.id === a.id)!;
    expect(row.votes.some((v) => v.voterId === "me" && v.dir === 1)).toBe(true);
    expect(t.visible().map((x) => x.id)).toContain(a.id);
    expect(t.myPhase()).toBe(1);
  });
});

it("undoes and redoes reciprocal linking without erasing prior conditional support", async () => {
  const { t, store } = mine();
  const a = await t.placeDot(at(10, 20)), b = await theirBench(store, "neighbour", 11, 20);
  t.absorb(await store.list());
  await t.voteJoint([a.id, b.id], [b.id], 1);
  await t.linkVote(a.id, b.id);
  await t.history.undo();
  expect((await store.list()).find(s => s.id === a.id)?.votes.some(v => v.voterId === "me" && v.dir === 1)).toBe(true);
  expect((await store.joints())[0]?.votes.map(v => v.submissionId)).toEqual([b.id]);
  await t.history.redo();
  expect((await store.list()).find(s => s.id === a.id)?.votes).toEqual([]);
  expect((await store.joints())[0]?.votes).toHaveLength(2);
});

describe("the proposals a suggestion in the window is about (68)", () => {
  it("are kept with each one's tie colour for the painter's dotted ring, and a change of them asks for a repaint: the same ones again do not", () => {
    const { t, changes } = tool();
    expect(t.suggested).toEqual([]);
    changes.length = 0;
    t.outlineSuggested([{ id: "a", tie: 0 }, { id: "b", tie: 0 }]);
    expect(t.suggested).toEqual([{ id: "a", tie: 0 }, { id: "b", tie: 0 }]);
    expect(changes).toEqual([{ paint: true }]);
    t.outlineSuggested([{ id: "a", tie: 0 }, { id: "b", tie: 0 }]);
    expect(changes).toHaveLength(1);
    t.outlineSuggested([{ id: "a", tie: 0 }, { id: "b", tie: 1 }]);
    expect(changes).toHaveLength(2);
    t.outlineSuggested([]);
    expect(t.suggested).toEqual([]);
    expect(changes).toHaveLength(3);
  });
});

describe("the undo and redo stacks through a reload (Eric, 2026-11-21: \"now I can't undo\")", () => {
  const oak: Thing = { kind: "tree", id: "tree:10.0:20.0", label: "tree", x: 10, y: 20, radiusM: 4, heightM: 12, species: "Quercus rubra" };
  const rowOf = async (store: { list(): Promise<Submission[]> }, id: string) => (await store.list()).find((s) => s.id === id);
  /** What the page writes down, as the browser would hold it: through JSON, nothing shared with the tool. */
  const writtenDown = (t: DrawingTool): unknown => JSON.parse(JSON.stringify(t.savedActions()));
  /** The page again after a reload: a new tool on the same store, the list taken, the stacks restored. */
  async function reloaded(store: MemoryStore, written: unknown) {
    const next = mine({ store });
    next.t.absorb(await store.list());
    next.t.absorbJoints(await store.joints());
    const restored = next.t.restoreActions(written);
    return { ...next, restored };
  }
  async function benchAt(t: DrawingTool, x = 10, y = 20) {
    t.setMode("place"); await t.setStyle({ typeId: "add-bench" });
    return t.placeDot(at(x, y));
  }

  it("keeps a placement's Undo and Redo: after the reload Undo hides it, Redo shows it again", async () => {
    const { t, store } = mine();
    const b = await benchAt(t);
    const { t: after, restored } = await reloaded(store, writtenDown(t));
    expect(restored).toBe(1);
    expect(after.history.undoLabel()).toBe("place Bench");
    expect(after.history.top()).toMatchObject({ kind: "place", ids: [b.id], fade: { id: b.id, undo: "out", redo: "in" } });
    expect((await after.history.undo()).did).toBe("done");
    expect((await rowOf(store, b.id))?.votes).toEqual([]);
    expect(after.visible()).toEqual([]);
    expect(after.history.redoLabel()).toBe("place Bench");
    expect((await after.history.redo()).did).toBe("done");
    expect((await rowOf(store, b.id))?.votes).toMatchObject([{ voterId: "me", dir: 1 }]);
    expect(after.selectedId).toBe(b.id);
  });

  it("keeps the redo stack too, in order, after an undo before the reload", async () => {
    const { t, store } = mine();
    const a = await benchAt(t, 10, 20), b = await benchAt(t, 30, 20);
    await t.history.undo(); await t.history.undo();
    const { t: after } = await reloaded(store, writtenDown(t));
    expect(after.history.canUndo()).toBe(false);
    expect(after.history.redoLabel()).toBe("place Bench");
    await after.history.redo();
    expect(after.selectedId).toBe(a.id); // the first placement is redone first
    await after.history.redo();
    expect(after.selectedId).toBe(b.id);
  });

  it("drops an entry whose row is gone and keeps the others, in their order", async () => {
    const { t, store } = mine();
    const a = await benchAt(t, 10, 20), b = await benchAt(t, 30, 20), c = await benchAt(t, 50, 20);
    await store.remove(b.id);
    const { t: after, restored } = await reloaded(store, writtenDown(t));
    expect(restored).toBe(2);
    await after.history.undo();
    expect((await rowOf(store, c.id))?.votes).toEqual([]);
    await after.history.undo();
    expect((await rowOf(store, a.id))?.votes).toEqual([]);
    expect(after.history.canUndo()).toBe(false);
  });

  it("takes a vote back, a note and a resize back after a reload", async () => {
    const { t, store } = mine();
    await store.add({ id: "t1", kind: "point", typeId: "add-bench", widthM: 1.8, shape: "square", color: "#000", coords: [[10, 20, 0]], authorId: "them", votes: [{ voterId: "them", dir: 1 }], createdAt: 1 });
    t.absorb(await store.list());
    await t.voteOn("t1", 1);
    const f = await (async () => { t.setMode("place"); await t.setStyle({ typeId: "food-truck" }); return t.placeDot(at(40, 20)); })();
    await t.setStyle({ widthM: 3 });
    await t.setNote("by the shade");
    const { t: after } = await reloaded(store, writtenDown(t));
    expect(after.history.undoLabel()).toBe(`edit the note on Food truck`);
    await after.history.undo();
    expect((await rowOf(store, f.id))?.note ?? null).toBeNull();
    expect(after.history.undoLabel()).toBe("resize Food truck");
    const widthBefore = (await rowOf(store, f.id))!.widthM;
    await after.history.undo();
    expect((await rowOf(store, f.id))!.widthM).not.toBe(widthBefore);
    await after.history.redo();
    expect((await rowOf(store, f.id))!.widthM).toBe(widthBefore);
    await after.history.undo(); // the note's turn is behind us; back to the resize
    await after.history.undo(); // the placement
    await after.history.undo(); // the vote
    expect((await rowOf(store, "t1"))!.votes.some((v) => v.voterId === "me")).toBe(false);
  });

  it("takes a withdrawal back after a reload (my + taken back, shown again by Undo)", async () => {
    const { t, store } = mine();
    const b = await benchAt(t);
    t.selectIds([b.id]);
    await t.withdrawSelected();
    const { t: after } = await reloaded(store, writtenDown(t));
    expect(after.history.undoLabel()).toBe("take your + back from Bench");
    await after.history.undo();
    expect((await rowOf(store, b.id))?.votes).toMatchObject([{ voterId: "me", dir: 1 }]);
    expect(after.selectedId).toBe(b.id);
    await after.history.redo();
    expect((await rowOf(store, b.id))?.votes).toMatchObject([]);
  });
  it("loses a dropped unsaved drawing's Undo with the reload (the drawing was never kept anywhere), and nothing else", async () => {
    const { t, store } = mine();
    const kept = await benchAt(t);
    store.add = async () => { throw new TypeError("Failed to fetch"); };
    const dot = await benchAt(t, 30, 30);
    expect(t.isProvisional(dot)).toBe(true);
    await t.withdrawSelected();
    expect(t.history.undoLabel()).toBe("drop Bench");
    const { t: after } = await reloaded(store, writtenDown(t));
    expect(after.history.undoLabel()).toBe("place Bench"); // the kept bench's own placement, still undoable
    expect(after.subs.has(dot.id)).toBe(false);
    expect(after.subs.has(kept.id)).toBe(true);
  });

  it("takes a vote on a thing that is there back after a reload", async () => {
    const { t, store } = mine();
    t.selectExisting(oak);
    await t.voteOnThing(oak, -1);
    const { t: after } = await reloaded(store, writtenDown(t));
    expect(after.history.undoLabel()).toBe("vote to remove Tree");
    expect(after.thingVote(oak)).toBe(-1);
    await after.history.undo();
    expect(after.thingVote(oak)).toBe(0);
    await after.history.redo();
    expect(after.thingVote(oak)).toBe(-1);
  });

  it("undoes a joint vote, a link and a take after a reload", async () => {
    const { t, store } = mine();
    const a = await t.placeDot(at(10, 20)), b = await theirBench(store, "n1", 11, 20), c = await theirBench(store, "n2", 12, 21);
    t.absorb(await store.list());
    await t.voteJoint([a.id, b.id, c.id], [b.id], 1);
    await t.linkVote(a.id, b.id);
    const { t: after } = await reloaded(store, writtenDown(t));
    expect(after.history.top()).toMatchObject({ kind: "joint-vote" });
    await after.history.undo(); // the link
    expect((await rowOf(store, a.id))?.votes.some((v) => v.voterId === "me" && v.dir === 1)).toBe(true);
    await after.history.redo();
    expect((await rowOf(store, a.id))?.votes).toEqual([]);
    const taker = mine();
    await taker.store.add({ id: "t9", kind: "point", typeId: "add-bench", widthM: 1.8, shape: "square", color: "#000", coords: [[60, 20, 0]], authorId: "them", votes: [{ voterId: "them", dir: 1 }], createdAt: 1 });
    taker.t.absorb(await taker.store.list());
    taker.t.setMode("place"); await taker.t.setStyle({ typeId: "add-bench" });
    const m = await taker.t.placeDot(at(60.5, 20));
    await taker.t.takeInstead(m.id, "t9");
    const { t: again } = await reloaded(taker.store, writtenDown(taker.t));
    expect(again.history.top()).toMatchObject({ kind: "take", ids: [m.id, "t9"] });
    await again.history.undo();
    expect((await rowOf(taker.store, m.id))?.votes.some((v) => v.voterId === "me" && v.dir === 1)).toBe(true);
  });

  it("does not write down an entry whose write is still on its way, and writes it once it has landed", async () => {
    const { t, store } = mine();
    let land!: () => void;
    const slow = store.add.bind(store);
    store.add = (s) => new Promise((resolve) => { land = () => { void slow(s).then(resolve); }; });
    t.setMode("place"); await t.setStyle({ typeId: "add-bench" });
    const placing = t.placeDot(at(10, 20));
    expect((t.savedActions() as { done: unknown[] }).done).toEqual([]);
    land();
    await placing;
    expect((t.savedActions() as { done: unknown[] }).done).toHaveLength(1);
  });

  it("tells the page when an entry's write has landed, so it can write the entry down", async () => {
    const { t, store } = mine();
    let heard = 0;
    t.history.onChange(() => { heard++; });
    let land!: () => void;
    const slow = store.add.bind(store);
    store.add = (s) => new Promise((resolve) => { land = () => { void slow(s).then(resolve); }; });
    t.setMode("place"); await t.setStyle({ typeId: "add-bench" });
    const placing = t.placeDot(at(10, 20));
    const during = heard;
    land();
    await placing;
    await Promise.resolve();
    expect(heard).toBeGreaterThan(during);
  });

  it("restores nothing, and does not throw, from what is not a saved history", async () => {
    const { t, store } = mine();
    await benchAt(t);
    for (const bad of [undefined, null, 4, "x", [], {}, { done: "no" }, { done: [{ label: "x", recipe: { t: "vote" } }] }]) {
      const fresh = mine({ store });
      fresh.t.absorb(await store.list());
      expect(() => fresh.t.restoreActions(bad)).not.toThrow();
      expect(fresh.t.history.canUndo()).toBe(false);
    }
  });

  it("restores what it can of a history whose entries are partly stale or damaged", async () => {
    const { t, store } = mine();
    const a = await benchAt(t, 10, 20);
    const written = writtenDown(t) as { done: unknown[] };
    written.done.unshift({ label: "damaged", recipe: { t: "teleport" } });
    written.done.push({ label: "stale", recipe: { t: "vote", id: "no-such-row", was: 0, dir: 1 } });
    const { t: after, restored } = await reloaded(store, written);
    expect(restored).toBe(1);
    expect(after.history.top()).toMatchObject({ ids: [a.id] });
  });
});

describe("the nearby proposal's offer through a reload (Eric, 2026-11-21: \"I also lost the modal that said vote on the nearby proposal instead\")", () => {
  async function offered() {
    const first = mine();
    await theirBench(first.store, "t1", 10, 20); await first.store.vote("t1", "them", 1);
    first.t.absorb(await first.store.list());
    first.t.setMode("place"); await first.t.setStyle({ typeId: "add-bench" });
    const m = await first.t.placeDot(at(10.5, 20));
    return { ...first, m };
  }
  /** The page again on the same store: what was written is read back through JSON. */
  async function reloaded(store: MemoryStore, written: unknown) {
    const next = mine({ store });
    next.t.absorb(await store.list());
    return { ...next, restored: next.t.restoreOffer(JSON.parse(JSON.stringify(written))) };
  }

  it("keeps the offer on screen: after the reload it is the same offer, for the same two proposals, shown again", async () => {
    const { t, store, m } = await offered();
    const written = t.keptOffer();
    expect(written).toMatchObject({ mineId: m.id, targetId: "t1", targetVotes: 1 });
    const { t: after, suggestions, restored } = await reloaded(store, written);
    expect(restored).toBe(true);
    expect(after.suggestion).toMatchObject({ mineId: m.id, targetId: "t1", targetVotes: 1 });
    expect(suggestions.at(-1)).toMatchObject({ mineId: m.id, targetId: "t1" });
  });

  it("gives it a full 12 s again, and goes by itself after them", async () => {
    vi.useFakeTimers();
    try {
      const { t, store } = await offered();
      const written = t.keptOffer();
      vi.advanceTimersByTime(5000);
      const { t: after } = await reloaded(store, written);
      expect(after.suggestion).not.toBeNull();
      vi.advanceTimersByTime(SUGGEST_MS - 1);
      expect(after.suggestion).not.toBeNull();
      vi.advanceTimersByTime(2);
      expect(after.suggestion).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("says it was restored, so the camera is not flown there a second time", async () => {
    const { t, store } = await offered();
    const written = t.keptOffer();
    const heard: boolean[] = [];
    const next = mine({ store, onSuggestion: (_s, restored) => { heard.push(!!restored); } });
    next.t.absorb(await store.list());
    expect(next.t.restoreOffer(JSON.parse(JSON.stringify(written)))).toBe(true);
    expect(heard).toEqual([true]);
  });

  it("is nothing once it was answered: kept as mine, taken, or any other action ends it", async () => {
    const { t } = await offered();
    t.dismissSuggestion();
    expect(t.keptOffer()).toBeNull();
  });

  it("is dropped when the proposal it points at is gone, when mine is, or when I am already for the other", async () => {
    const { t, store, m } = await offered();
    const written = t.keptOffer();
    store.admin = true;
    await store.adminDelete("t1");
    expect((await reloaded(store, written)).restored).toBe(false);
    const again = await offered();
    await again.store.remove(again.m.id);
    expect((await reloaded(again.store, again.t.keptOffer())).restored).toBe(false);
    const voted = await offered();
    await voted.store.vote("t1", "me", 1);
    expect((await reloaded(voted.store, voted.t.keptOffer())).restored).toBe(false);
    void m;
  });

  it("is dropped when it is old (the page was left alone), and when it is not an offer at all", async () => {
    const { t, store } = await offered();
    const old = { ...t.keptOffer()!, savedAt: Date.now() - 10 * 60_000 };
    expect((await reloaded(store, old)).restored).toBe(false);
    for (const bad of [undefined, null, 3, "x", {}, { mineId: "a" }, [], { mineId: "a", targetId: "b", distanceM: "x", targetVotes: 1, savedAt: 1 }]) {
      const fresh = mine({ store });
      fresh.t.absorb(await store.list());
      expect(() => fresh.t.restoreOffer(bad)).not.toThrow();
      expect(fresh.t.restoreOffer(bad)).toBe(false);
      expect(fresh.t.suggestion).toBeNull();
    }
  });
});

describe("moving a placed shape from where it was grabbed", () => {
  it("carries the shape by the grab's offset, so it does not jump to the pointer", async () => {
    const { t, store } = tool();
    t.setMode("place");
    await t.setStyle({ typeId: "food-truck" });
    const dot = await t.placeDot(at(10, 10));
    expect(t.beginMove(dot.id, at(12, 9))).toBe(true); // grabbed 2 m east and 1 m south of its middle
    t.moveTo(at(22, 19));
    expect(t.selected()!.coords[0]![0]).toBeCloseTo(20, 6);
    expect(t.selected()!.coords[0]![1]).toBeCloseTo(20, 6);
    expect((await store.list())[0]!.coords[0]).toEqual([10, 10, 0]); // not saved mid-drag
    await t.endMove();
    expect((await store.list())[0]!.coords[0]![0]).toBeCloseTo(20, 6);
  });
  it("stops at the editable area's edge by where the shape would stand, not where the pointer is", async () => {
    const { t } = tool();
    t.setMode("place");
    const dot = await t.placeDot(at(10, 10));
    t.beginMove(dot.id, at(5, 10)); // grabbed 5 m west of the middle
    t.moveTo(at(97, 10)); // the pointer is inside, the shape would stand at 102: outside
    await t.endMove();
    expect(t.selected()!.coords[0]![0]).toBeCloseTo(10, 6);
  });
  it("saves one undoable move per release (a press that never moved saves nothing)", async () => {
    const { t, store } = tool();
    t.setMode("place");
    const dot = await t.placeDot(at(10, 10));
    t.beginMove(dot.id, at(10, 10));
    t.moveTo(at(11, 10)); t.moveTo(at(15, 10)); t.moveTo(at(30, 10));
    await t.endMove();
    expect((await store.list())[0]!.coords[0]![0]).toBeCloseTo(30, 6);
    t.beginMove(dot.id, at(30, 10));
    expect(await t.endMove()).toBeNull();
  });
});

describe("the turn follows my placements (Eric, 11/21: place, remove, place did not advance it; redo failed)", () => {
  const meOf = async (store: MemoryStore) => (await store.me()).phase;
  async function putDown(t: DrawingTool, x: number) {
    t.setMode("place");
    await t.setStyle({ typeId: "add-bench" });
    return t.placeDot(at(x, 20));
  }

  it("is one higher after each placement though the one before was taken back with its +, or deleted", async () => {
    const { t, store } = mine();
    const seen: number[] = [];
    const note = async () => { seen.push(t.myPhase()); expect(t.myPhase()).toBe(await meOf(store)); };
    await note();
    await putDown(t, 10); await note();
    await t.withdrawSelected(); await note();             // the card's + pressed again
    await putDown(t, 30); await note();
    await t.withdrawSelected(-1); await note();           // the card's − on mine
    await putDown(t, 50); await note();
    const last = t.selectedId!;
    await t.removeSelected(); await note();               // a delete of one I placed
    await putDown(t, 70); await note();
    expect(seen).toEqual([0, 1, 1, 2, 2, 3, 3, 4]);
    void last;
  });

  it("goes down by one with the Undo of a placement and up by one with its Redo, and only then", async () => {
    const { t, store } = mine();
    await putDown(t, 10);
    await t.history.undo();
    expect([t.myPhase(), await meOf(store)]).toEqual([0, 0]);
    await t.history.redo();
    expect([t.myPhase(), await meOf(store)]).toEqual([1, 1]);
  });

  it("keeps a Redo the web server could not take for another try, the turn where it was, until one goes through", async () => {
    const { t, store } = mine();
    await putDown(t, 10);
    await t.history.undo();
    const real = store.placement.bind(store);
    let refuse = 2;
    store.placement = async (id, active) => { if (refuse-- > 0) throw new TypeError("Failed to fetch"); return real(id, active); };
    await expect(t.history.redo()).rejects.toThrow("Failed to fetch");
    expect(t.history.canRedo()).toBe(true);
    expect(t.history.redoLabel()).toBe("place Bench");
    expect(t.myPhase()).toBe(0);
    await expect(t.history.redo()).rejects.toThrow("Failed to fetch");
    expect(t.history.canRedo()).toBe(true);
    await t.history.redo();
    expect([t.myPhase(), await meOf(store), t.history.canRedo(), t.history.canUndo()]).toEqual([1, 1, false, true]);
  });

  it("is not set back by a /me answer asked before a placement landed, but is by one asked after it", async () => {
    const { t, store } = mine();
    const asked = Date.now() - 5;                          // my poll asked /me, which said 0 ...
    await putDown(t, 10);                                  // ... and meanwhile I placed
    expect(t.myPhase()).toBe(1);
    t.absorbMe({ ...(await store.me()), phase: 0, placementIds: [] }, asked);
    expect(t.myPhase()).toBe(1);                           // the late, old answer changes nothing
    t.absorbMe({ ...(await store.me()), phase: 0, placementIds: [] }, t.lastChangeAt + 1);
    expect(t.myPhase()).toBe(0);                           // a fresh answer is the truth (another tab's Undo)
  });

  it("is not set back by a /me answer while a placement is still on its way", async () => {
    const { t, store } = mine();
    const realAdd = store.add.bind(store);
    let release!: () => void;
    store.add = (s) => new Promise<Submission>((resolve) => { release = () => resolve(realAdd(s)); });
    t.setMode("place"); await t.setStyle({ typeId: "add-bench" });
    const placing = t.placeDot(at(10, 20));
    await Promise.resolve();
    t.absorbMe({ ...(await store.me()), phase: 0, placementIds: [] }, Date.now() + 1000);
    release();
    await placing;
    expect(t.myPhase()).toBe(1);
  });
});

describe("a placement near others of its kind is asked to vote for those instead, one at a time, nearest first (Eric, 11/21)", () => {
  const BRIDGE = "add-pedestrian-bridge";
  const real = TYPE_DEFAULTS[BRIDGE]!;
  /** A bridge as the type's own defaults draw it (a 10 m circle), or a rectangle of the length and width given. */
  const bridge = (id: string, x: number, y: number, over: Partial<Submission> = {}): Submission => ({ id, kind: "point", typeId: BRIDGE, widthM: real.widthM, shape: real.shape ?? "circle", color: "#000", coords: [[x, y, 0]], authorId: "them", votes: [{ voterId: "them", dir: 1 }], createdAt: 1, ...over });
  const span = (id: string, x: number, y: number, over: Partial<Submission> = {}) => bridge(id, x, y, { shape: "square", widthM: 4, lengthM: 30, ...over });
  const myBridge = (over: Partial<Submission> = {}) => bridge("m", 0, 0, { authorId: "me", votes: [{ voterId: "me", dir: 1 }], ...over });

  it("finds a bridge that is not touching mine but a few metres to tens of metres off (the gap between their edges, not centre to edge against half my size)", () => {
    for (const [name, x] of [["3 m", 13], ["8 m", 18], ["10 m", 20]] as const) expect(suggestionFor(myBridge(), [bridge("n", x, 0)], "me", 0), `a default bridge ${name} off`).toMatchObject({ targetId: "n", distanceM: x - 10 });
    expect(suggestionFor(myBridge(), [bridge("far", 45, 0)], "me", 0), "a bridge 35 m off is not near").toBeNull();
  });
  it("finds long rectangles by their edges: side by side, end to end, crossing, turned", () => {
    const mineR = myBridge({ shape: "square", widthM: 4, lengthM: 30 });
    expect(suggestionFor(mineR, [span("side", 9, 0)], "me", 0)).toMatchObject({ targetId: "side", distanceM: 5 });
    expect(suggestionFor(mineR, [span("end", 0, 40)], "me", 0)).toMatchObject({ targetId: "end", distanceM: 10 });
    expect(suggestionFor(mineR, [span("cross", 0, 3, { rotationDeg: 90 })], "me", 0)).toMatchObject({ targetId: "cross", distanceM: 0 });
    expect(suggestionFor(mineR, [span("turned", 0, 40, { rotationDeg: 90 })], "me", 0), "turned: its length lies across mine, 40 − 15 − 2 = 23 m").toMatchObject({ distanceM: 23 });
    expect(suggestionFor(mineR, [span("turned-far", 0, 60, { rotationDeg: 90 })], "me", 0), "turned and 43 m off").toBeNull();
    expect(suggestionFor(mineR, [span("far", 60, 0)], "me", 0)).toBeNull();
  });
  it("offers another type's object near a bridge too", () => {
    for (const [id, typeId] of [["t", "add-tree"], ["p", "add-pedestrian-plaza"]] as const) expect(suggestionFor(myBridge(), [bridge(id, 12, 0, { typeId })], "me", 0)?.targetId).toBe(id);
  });
  it("lists every near one, nearest first (the gap, then the centres, then the votes, then the older)", () => {
    const list = suggestionsFor(myBridge(), [bridge("c", 20, 0), bridge("a", 12, 0), bridge("b", 12, 3, { votes: [{ voterId: "x", dir: 1 }, { voterId: "y", dir: 1 }] }), bridge("a2", 0, 12, { createdAt: 0 }), bridge("mine-too", 12, 0, { authorId: "me" }), bridge("far", 45, 0)], "me", 0);
    expect(list.map((s) => s.targetId)).toEqual(["a2", "a", "b", "c"]);   // a2 and a: the same gap and centre distance, a2 the older
    expect(list.map((s) => s.distanceM)).toEqual([2, 2, expect.closeTo(2.37, 1), 10]);
    expect(suggestionsFor(myBridge(), [], "me", 0)).toEqual([]);
  });

  afterEach(() => { vi.useRealTimers(); });
  async function placing(opts: { others: { id: string; x: number; y: number; over?: Partial<Submission> }[]; filterPhase?: number }) {
    const { t, store, suggestions } = mine();
    for (const o of opts.others) { await store.add(bridge(o.id, o.x, o.y, { votes: [], ...o.over })); await store.vote(o.id, "them", 1); }
    t.absorb((await store.list()).map((s) => { const o = opts.others.find((x) => x.id === s.id); return o?.over?.phase === undefined ? s : { ...s, phase: o.over.phase }; }));   // (the store gives its own phases)
    if (opts.filterPhase !== undefined) t.setTopFilter({ selected: new Set(), phase: opts.filterPhase });
    t.setMode("place"); await t.setStyle({ typeId: BRIDGE });
    return { t, store, suggestions };
  }
  it("offers a bridge placed 14 m from another: the tool's own placement, with the type's own footprint", async () => {
    const { t } = await placing({ others: [{ id: "t1", x: 24, y: 20 }] });
    const m = await t.placeDot(at(10, 20));
    expect(t.suggestion).toMatchObject({ mineId: m.id, targetId: "t1", distanceM: 4 });
  });
  it("offers only what the visitor's turn lets them see: a proposal of a later turn is not offered", async () => {
    const hidden = await placing({ others: [{ id: "t1", x: 24, y: 20, over: { phase: 3 } }], filterPhase: 1 });
    await hidden.t.placeDot(at(10, 20));
    expect(hidden.t.suggestion).toBeNull();
    const seen = await placing({ others: [{ id: "t1", x: 24, y: 20 }], filterPhase: 1 });
    await seen.t.placeDot(at(10, 20));
    expect(seen.t.suggestion).toMatchObject({ targetId: "t1" });
  });
  it("offers the nearest one only (Eric, 11/23: new suggestions replace the old ones, no backlog to X out): Keep mine ends the offer, no next one comes", async () => {
    const { t, suggestions } = await placing({ others: [{ id: "far", x: 30, y: 20 }, { id: "near", x: 22, y: 20 }, { id: "mid", x: 10, y: 33 }] });
    await t.placeDot(at(10, 20));
    expect(t.suggestion?.targetId).toBe("near");
    t.dismissSuggestion();
    expect(t.suggestion).toBeNull();
    expect(suggestions.filter(Boolean).map((s) => s!.targetId)).toEqual(["near"]);
    expect(suggestions.at(-1)).toBeNull();
  });
  it("a new placement with nothing to offer still takes the old placement's offer away", async () => {
    const { t } = await placing({ others: [{ id: "t1", x: 24, y: 20 }] });
    await t.placeDot(at(10, 20));
    expect(t.suggestion?.targetId).toBe("t1");
    t.setMode("place"); await t.setStyle({ typeId: BRIDGE });
    await t.placeDot(at(10, 80));
    expect(t.suggestion).toBeNull();
  });
  it("an offer whose other proposal has gone, or that I have voted for meanwhile, goes at the next look (checkSuggestion); one that still holds stays", async () => {
    const a = await placing({ others: [{ id: "near", x: 22, y: 20 }] });
    await a.t.placeDot(at(10, 20));
    a.t.checkSuggestion();
    expect(a.t.suggestion?.targetId).toBe("near");
    await a.store.vote("near", "me", 1); a.t.absorb(await a.store.list());
    a.t.checkSuggestion();
    expect(a.t.suggestion).toBeNull();
    const b = await placing({ others: [{ id: "near", x: 22, y: 20 }] });
    await b.t.placeDot(at(10, 20));
    b.t.absorb((await b.store.list()).filter((s) => s.id !== "near"));
    b.t.checkSuggestion();
    expect(b.t.suggestion).toBeNull();
  });
  it("never lets a late save put an older placement's offer over a newer one's", async () => {
    vi.useFakeTimers();
    const store = new MemoryStore("me");
    for (const [id, x, y] of [["t1", 24, 20], ["t2", 64, 20]] as const) { await store.add(bridge(id, x, y, { votes: [] })); await store.vote(id, "them", 1); }
    const add = store.add.bind(store);
    store.add = async (s) => { if (s.coords[0]![0] === 10) await new Promise((r) => setTimeout(r, 5000)); return add(s); };   // the first placement's save is slow; the writes go in order
    const { t, suggestions } = mine({ store });
    t.absorb(await store.list());
    t.setMode("place"); await t.setStyle({ typeId: BRIDGE });
    const first = t.placeDot(at(10, 20));
    t.setMode("place");
    const second = t.placeDot(at(50, 20));
    await vi.advanceTimersByTimeAsync(5000);
    await first;
    const m2 = await second;
    expect(t.suggestion, "the first one's offer came late: the newer placement's is the one").toMatchObject({ mineId: m2.id, targetId: "t2" });
    expect(suggestions.filter(Boolean).map((s) => s!.targetId)).toEqual(["t2"]);
  });
  it("is replaced by the next placement's own offer while one is showing", async () => {
    const { t } = await placing({ others: [{ id: "t1", x: 24, y: 20 }, { id: "t2", x: 64, y: 20 }] });
    const m1 = await t.placeDot(at(10, 20));
    expect(t.suggestion).toMatchObject({ mineId: m1.id, targetId: "t1" });
    t.setMode("place"); await t.setStyle({ typeId: BRIDGE });
    const m2 = await t.placeDot(at(50, 20));
    expect(t.suggestion).toMatchObject({ mineId: m2.id, targetId: "t2" });
  });
});

// Eric, 11/22 11:10: "on the live app a DOWNVOTED road removal still blocks a bike path from being placed". A placement is
// kept off when the page's one run of the top map (00's recomputeTopMap: the live map's filter and Top proposals) leaves
// it out; for an admin browsing a turn it is then not drawn at all. Each of this morning's rules, as the page asks.
describe("this morning's conflict rules where I place (Eric, 11/22 11:10)", () => {
  type V = { voterId: string; dir: 1 | -1; phase: number };
  const theirs = (id: string, typeId: string, widthM: number, y: number, votes: V[], over: Partial<Submission> = {}): Submission =>
    ({ id, kind: "line", typeId, widthM, color: "#000000", coords: [[-30, y, 0], [30, y, 0]], waypoints: [[-30, y, 0], [30, y, 0]], authorId: "them", votes, createdAt: 1, phase: 2, ...over }) as Submission;
  const plus = (phase: number, who = "them"): V => ({ voterId: who, dir: 1, phase });
  const minus = (who: string, phase: number): V => ({ voterId: who, dir: -1, phase });
  /** My new bike lane across their row(s), and how the page then shows it: in Top proposals, and drawn for me browsing as an admin. */
  async function placeMine(...rows: Submission[]) {
    const store = new MemoryStore("eric");
    let myPhase = 5;
    const t = new DrawingTool({ store, authorId: "eric", voterId: "eric", route: straight, toXYZ, toLatLon, inRegion: () => true, onChange: () => {}, onError: (e) => { throw e; }, onPhase: (n) => { myPhase = n; } });
    (store as unknown as { counts: Map<string, number> }).counts.set("eric", 5); // I am at turn 5
    t.setMyPhase(5);
    t.setMode("path");
    await t.setStyle({ typeId: "add-bike-lane" });
    t.beginPath(at(-20, 0)); await t.pathTo(at(20, 0));
    const lane = (await t.endPath())!;
    t.selectIds([]); // the selection is always drawn: look at the map as it stands
    t.absorb([...(await store.list()), ...rows]);
    const { proposals, votes, ghosts } = topInputOf(t.submissions(), t.joints());
    const top = chooseTopMap(proposals, votes, ghosts, { phase: myPhase, viewerId: "eric", viewerOwnIds: t.placementIds() });
    t.setTopFilter({ selected: new Set(top.selected), phase: top.phase, onlyChosen: true });
    return { lane, top, drawn: (id: string) => t.strength(t.submissions().find((s) => s.id === id)!) };
  }

  it("a downvoted road removal under it: my bike lane is placed, listed and drawn", async () => {
    // "Close it to cars" on the strip: its + from turn 2, two −s cast at turn 9
    const removal = theirs("road-gone", "remove-road", 8, 0, [plus(2), minus("x", 9), minus("y", 9)], { label: "Close it to cars" });
    const { lane, top, drawn } = await placeMine(removal);
    expect(top.selected).toContain(lane.id);
    expect(drawn(lane.id)).toBe(1);
  });
  it("a removal never competes with a path: a well-voted road removal and my bike lane both show", async () => {
    const removal = theirs("road-gone", "remove-road", 8, 0, [plus(2), plus(2, "b")], { label: "Close it to cars" });
    const { lane, top } = await placeMine(removal);
    expect(top.selected.sort()).toEqual([lane.id, "road-gone"].sort());
  });
  it("a conflict needs more than 10 %: a bus lane just touching mine leaves both, one on top of it keeps mine off", async () => {
    const touching = await placeMine(theirs("bus", "add-bus-lane", 3.35, 2.4, [plus(2), plus(2, "b")]));
    expect(touching.top.selected.sort()).toEqual([touching.lane.id, "bus"].sort());
    const over = await placeMine(theirs("bus", "add-bus-lane", 3.35, 0, [plus(2), plus(2, "b")]));
    expect(over.top.selected).toEqual(["bus"]);
    expect(over.drawn(over.lane.id)).toBe(0);
  });
  it("the same name is never a conflict: their bike lane on the same strip and mine both show", async () => {
    const { lane, top } = await placeMine(theirs("their-lane", "add-bike-lane", 1.5, 0, [plus(2), plus(2, "b")]));
    expect(top.selected.sort()).toEqual([lane.id, "their-lane"].sort());
  });
});
