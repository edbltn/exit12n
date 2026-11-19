import { describe, expect, it, vi } from "vitest";
import { MemoryStore, type Submission } from "@vote-on-proposals/20-describe-a-submission";
import type { XYZ } from "@show-the-ground/10-measure-in-metres";
import { CUSTOM_TYPE_ID, TYPES_BY_ID } from "@vote-on-proposals/10-define-proposal-types";
import { DrawingTool, OUTSIDE, distanceTo, edgeResized, editLabel, extendSpots, removalLeadsOn, scaledExtent, scaledWidth, selectionBox, snapTurn, type Change, type LatLon } from "./40-keep-the-drawing-state";
import type { Leg } from "./30-request-a-route";
import type { Thing } from "./65-pick-what-is-there";
import { HttpError } from "@vote-on-proposals/40-store-through-the-api";

// A flat world: 1e-5 degrees is one metre either way; drawing is allowed where x < 100.
const toXYZ = (p: LatLon, z?: number): XYZ => [p.lon * 1e5, p.lat * 1e5, z ?? 0];
const toLatLon = ([x, y]: XYZ): LatLon => ({ lat: y / 1e5, lon: x / 1e5 });
const straight = async (a: LatLon, b: LatLon): Promise<Leg> => ({ points: [{ ...a, z: 0 }, { lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2, z: 0 }, { ...b, z: 0 }], lengthM: 1, ms: 1 });

function tool(route = straight) {
  const changes: Change[] = [];
  const store = new MemoryStore();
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
    expect((await store.list()).map((s) => [s.id, s.votes])).toEqual([[dot.id, [{ voterId: "me", dir: 1 }]]]);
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
    expect((await store.list()).map((s) => s.votes)).toEqual([[{ voterId: "me", dir: 1 }]]); // saved on release, with my +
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
    expect(t.selected()?.widthM).toBe(30);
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

describe("mine always, theirs forked: my drawings change whoever voted, a change to theirs is a new one of mine", () => {
  async function theirsIn(t: DrawingTool, store: MemoryStore, over: Partial<Submission>) {
    await store.add(theirs(over));
    t.absorb(await store.list());
    return t.subs.get(over.id ?? "theirs-1")!;
  }
  it("keeps my drawing mine to change after others vote, and says they did", async () => {
    const { t, store } = tool();
    t.setMode("place");
    const dot = await t.placeDot(at(10, 10));
    await store.vote(dot.id, "them", -1);
    t.absorb(await store.list());
    const sel = t.selected()!;
    expect([t.isMine(sel), t.othersVoted(sel), t.forkedFrom(sel), t.editable(sel)]).toEqual([true, true, null, true]);
    expect(t.beginMove(dot.id)).toBe(true);
    t.moveTo(at(20, 20));
    expect((await t.endMove())!.id).toBe(dot.id);
    await t.setRotation(90);
    await t.setNote("changed");
    expect((await store.list())[0]).toMatchObject({ id: dot.id, rotationDeg: 90, note: "changed", votes: [{ voterId: "me", dir: 1 }, { voterId: "them", dir: -1 }] });
    await t.removeSelected();
    expect(await store.list()).toEqual([]);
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
    const store = new MemoryStore();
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
    const store = new MemoryStore(), add = store.add.bind(store);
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
    t.resizePlacement(0.5);
    expect(t.style.widthM).toBeCloseTo(7.5, 6); // the playground's 15 m, halved
    t.turnPlacement(20);
    const dot = await t.placeDot(at(10, 10));
    expect([dot.widthM, dot.rotationDeg]).toEqual([7.5, 20]);
    await t.resizeSelection(1.5, true);
    expect(t.selected()!.widthM).toBeCloseTo(11.25, 6);
    expect((await store.list())[0]!.widthM).toBe(7.5); // a preview until the gesture rests
    await t.resizeSelection(1);
    expect((await store.list())[0]!.widthM).toBeCloseTo(11.25, 6);
    t.resizePlacement(1000);
    expect(t.style.widthM).toBeLessThanOrEqual(100);
  });

  it("where the area has fixed sizes (Riverside), never resizes a fixed-size object, placed or selected: a fountain is 1.5 m whatever is asked (Eric, 2026-11-16)", async () => {
    // the tool as Riverside's page loads it (the types read the area's file when they are first imported)
    vi.resetModules();
    vi.stubEnv("VITE_AREA", "riverside-85-120");
    const [{ DrawingTool: RiversideTool }, { TYPES_BY_ID }] = await (async () => { try { return await Promise.all([import("./40-keep-the-drawing-state"), import("@vote-on-proposals/10-define-proposal-types")]); } finally { vi.unstubAllEnvs(); } })();
    const store = new MemoryStore();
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

  it("where the area has none (Exit 12N), the same fountain is sized by hand, as before (the review of 2026-11-16)", async () => {
    const { t, store } = tool(); // this test run is Exit 12N's page: no area
    t.setMode("place");
    await t.setStyle({ typeId: "drinking-fountain" });
    await t.setStyle({ widthM: 4 });
    expect(t.style.widthM).toBe(4);
    const f = await t.placeDot(at(10, 10));
    expect(f.widthM).toBe(4);
    expect(t.sizeable(f)).toBe(true);
    expect((await store.list())[0]!.widthM).toBe(4);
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
    const e = scaledExtent(rect(), [12, 14], [14, 18]);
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
    expect((await store.list()).map((s) => [s.id, s.votes])).toEqual([[rm.id, [{ voterId: "me", dir: 1 }]]]);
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
    expect((await store.list())[0]!.votes).toEqual([]);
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
    expect((await out)?.votes).toEqual([]);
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
    expect((await store.list())[0]!.votes).toEqual([{ voterId: "me", dir: 1 }]);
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
  it("puts the + back on Undo within 5 s, and not after", async () => {
    vi.useFakeTimers();
    try {
      const { t, store } = tool();
      t.setMode("place");
      const dot = await t.placeDot(at(10, 20));
      await t.withdrawSelected();
      vi.advanceTimersByTime(4000);
      expect(await t.undoWithdraw()).toBe(true);
      expect((await store.list())[0]!.votes).toEqual([{ voterId: "me", dir: 1 }]);
      expect(t.selectedId).toBe(dot.id);
      expect(t.visible().map((s) => s.id)).toEqual([dot.id]);
      await t.withdrawSelected();
      vi.advanceTimersByTime(5001);
      expect(await t.undoWithdraw()).toBe(false);
      expect((await store.list())[0]!.votes).toEqual([]);
    } finally { vi.useRealTimers(); }
  });
  it("only takes my + back when others are for it: it stays on the map, still selected", async () => {
    const { t, store } = tool();
    t.setMode("place");
    const dot = await t.placeDot(at(10, 20));
    await store.vote(dot.id, "them", 1);
    t.absorb(await store.list());
    const out = await t.withdrawSelected();
    expect(out?.votes).toEqual([{ voterId: "them", dir: 1 }]);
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
    expect((await store.list())[0]!.votes).toEqual([{ voterId: "me", dir: 1 }]);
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
      expect((await store.list()).map((s) => [s.id, s.votes])).toEqual([[dot.id, [{ voterId: "me", dir: 1 }]]]);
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
    expect((await api.list()).map((s) => [s.id, s.authorId, s.votes])).toEqual([[a.id, "api-me", [{ voterId: "api-me", dir: 1 }]]]);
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
    expect((await inner.list()).map((s) => s.votes)).toEqual([[{ voterId: "me-count", dir: -1 }]]);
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
    expect((await inner.list()).map((s) => s.votes)).toEqual([[{ voterId: "me-count", dir: 1 }]]);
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
    expect((await inner.list()).map((s) => [s.id, s.votes])).toEqual([[rm!.id, []]]);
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
    expect(t.removalFor(oak)?.votes).toEqual([{ voterId: "them", dir: 1 }, { voterId: "me-count", dir: -1 }]);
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
    expect((await row(store, b.id))?.votes).toEqual([]);
    expect(t.visible()).toEqual([]);
    expect(t.selectedId).toBeNull();
    expect(t.history.redoLabel()).toBe("place Bench");
    await t.history.redo();
    expect((await row(store, b.id))?.votes).toEqual([{ voterId: "me", dir: 1 }]);
    expect(t.selectedId).toBe(b.id);
    expect(t.history.canRedo()).toBe(false);
  });

  it("puts the selection back, and forward", async () => {
    const { t } = tool();
    const a = await bench(t, 10, 20), b = await bench(t, 30, 20);
    t.select(a.id);
    expect(t.history.undoLabel()).toBe("select Bench");
    await t.history.undo();
    expect(t.selectedId).toBe(b.id);
    await t.history.redo();
    expect(t.selectedId).toBe(a.id);
    t.select(null);
    expect(t.history.undoLabel()).toBe("deselect Bench");
    t.selectExisting(oak);
    expect(t.history.undoLabel()).toBe("select Tree");
    await t.history.undo();
    expect(t.selectedThing).toBeNull();
    expect(t.selectedId).toBeNull();
    await t.history.undo();
    expect(t.selectedId).toBe(a.id);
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
    expect((await row(store, b.id))?.votes).toEqual([{ voterId: "me", dir: 1 }]);
    expect(t.selectedId).toBe(b.id);
    expect(t.history.redoLabel()).toBe("take your + back from Bench");
    // the notice's Undo does not undo something done after the withdrawal
    await t.withdrawSelected();
    t.selectExisting(oak);
    expect(await t.undoWithdraw()).toBe(false);
    expect(t.history.undoLabel()).toBe("select Tree");
  });

  it("− on mine is a downvote (cast-vote, 2026-11-04): my vote −1 in the store, hidden with no + left, one entry whose undo puts the + back", async () => {
    const { t, store } = tool();
    const b = await bench(t);
    const out = await t.withdrawSelected(-1);
    expect(out?.votes).toEqual([{ voterId: "me", dir: -1 }]);
    expect((await row(store, b.id))?.votes).toEqual([{ voterId: "me", dir: -1 }]);
    expect(t.selectedId).toBeNull();
    expect(t.visible()).toEqual([]);
    expect(t.hiddenOfMine().map((s) => s.id)).toEqual([b.id]);
    expect(t.history.undoLabel()).toBe("vote against Bench");
    await t.history.undo();
    expect((await row(store, b.id))?.votes).toEqual([{ voterId: "me", dir: 1 }]);
    expect(t.selectedId).toBe(b.id);
    await t.history.redo();
    expect((await row(store, b.id))?.votes).toEqual([{ voterId: "me", dir: -1 }]);
    expect(t.history.undoLabel()).toBe("vote against Bench");
  });
  it("− on mine beside someone else's +: my vote −1, still on the map and selected; the notice's Undo puts the + back", async () => {
    const { t, store } = tool();
    const b = await bench(t);
    await store.vote(b.id, "them", 1);
    t.absorb(await store.list());
    t.select(b.id);
    await t.withdrawSelected(-1);
    expect((await row(store, b.id))?.votes).toEqual([{ voterId: "them", dir: 1 }, { voterId: "me", dir: -1 }]);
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
    expect((await row(store, fork.id))?.votes).toEqual([]);
    await t.history.redo();
    expect((await row(store, fork.id))?.votes).toEqual([{ voterId: "me", dir: 1 }]);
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
    t.viewerHidden.hide(b.id);
    expect(t.history.undoLabel()).toBe("hide Bench");
    await t.history.undo();
    expect(t.viewerHidden.has(b.id)).toBe(false);
    await t.history.redo();
    expect(t.viewerHidden.has(b.id)).toBe(true);
    t.viewerHidden.keepOnly([]); // housekeeping, not an action
    expect(t.history.undoLabel()).toBe("hide Bench");

  });

  it("skips an action on a drawing that has since vanished", async () => {
    const { t, store } = tool();
    const b = await bench(t);
    t.beginMove(b.id); t.moveTo(at(12, 20)); await t.endMove();
    await store.remove(b.id);
    t.absorb(await store.list());
    expect(await t.history.undo()).toEqual({ did: "gone", label: "move Bench" });
    expect(t.history.canRedo()).toBe(false);
  });

  it("records nothing while it replays, and a new action clears the redo stack", async () => {
    const { t } = tool();
    const a = await bench(t, 10, 20);
    await bench(t, 30, 20);
    t.select(a.id);
    await t.history.undo(); await t.history.undo();
    expect(t.history.undoLabel()).toBe("place Bench");
    expect(t.history.redoLabel()).toBe("place Bench");
    t.select(a.id);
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

  it("takes another step's action (the Mine and Others' switches) into the same stack", async () => {
    const { t } = tool();
    let mine = true;
    mine = false;
    t.remember("turn Mine off", () => { mine = true; }, () => { mine = false; });
    await t.history.undo();
    expect(mine).toBe(true);
    await t.history.redo();
    expect(mine).toBe(false);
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
  it('passes width through every route and refuses a saved width that cannot fit',async()=>{
    const widths:number[]=[];const store=new MemoryStore();
    const route=async(a:LatLon,b:LatLon,widthM?:number)=>{widths.push(widthM!);if(widthM!>4)throw new Error('width does not fit');return straight(a,b);};
    const t=new DrawingTool({store,authorId:'me',voterId:'me',toXYZ,toLatLon,inRegion:()=>true,onChange:()=>{},onError:()=>{},route});
    t.setMode('path');await t.setStyle({widthM:2});t.beginPath(at(0,0));await t.pathTo(at(10,10));const line=(await t.endPath())!;
    expect(widths).toEqual([2]);await expect(t.setStyle({widthM:8})).rejects.toThrow(/width/);
    expect((await store.list())[0]!.widthM).toBe(line.widthM);expect(t.selected()!.widthM).toBe(line.widthM);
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
