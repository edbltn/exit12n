import { describe, expect, it } from "vitest";
import { MemoryStore, type Submission } from "@vote-on-proposals/20-describe-a-submission";
import type { XYZ } from "@show-the-ground/10-measure-in-metres";
import { CUSTOM_TYPE_ID, TYPES_BY_ID } from "@vote-on-proposals/10-define-proposal-types";
import { DrawingTool, OUTSIDE, type Change, type LatLon } from "./40-keep-the-drawing-state";
import type { Leg } from "./30-request-a-route";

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
const theirs = (over: Partial<Submission> = {}): Submission => ({ id: "theirs-1", kind: "point", typeId: "add-tree", widthM: 1.5, shape: "circle", color: "#000000", coords: [[1, 1, 0]], authorId: "them", votes: [{ voterId: "them", dir: 1 }], createdAt: 1, ...over });

describe("placing", () => {
  it("puts the chosen preset down provisionally where the ground was clicked, and saves it on the author's +", async () => {
    const { t, changes, store } = tool();
    t.setMode("place");
    await t.setStyle({ typeId: "add-bench" });
    const dot = await t.placeDot(at(10, 20));
    expect(dot).toMatchObject({ typeId: "add-bench", shape: "square" });
    expect(t.mode).toBe("select");
    expect(t.selected()?.id).toBe(dot.id);
    expect(t.isProvisional(dot)).toBe(true);
    expect(t.visible().map((s) => s.id)).toEqual([dot.id]); // shown (as a ghost) while it waits
    expect(await store.list()).toEqual([]); // not saved yet
    expect(t.submissions()).toEqual([]);
    await t.vote(-1); // only the author's + places it
    expect(await store.list()).toEqual([]);
    await t.vote(1);
    expect((await store.list()).map((s) => s.id)).toEqual([dot.id]);
    expect(t.selected()?.votes).toEqual([{ voterId: "me", dir: 1 }]);
    expect(t.isProvisional(t.selected())).toBe(false);
    expect(changes.some((c) => c.submissions)).toBe(true);
  });
  it("discards an unconfirmed place when anything else is chosen, or another tool", async () => {
    const { t, store } = tool();
    t.setMode("place");
    await t.placeDot(at(10, 20));
    t.select(null); // Escape, or a click on empty ground
    expect(t.subs.size).toBe(0);
    t.setMode("place");
    await t.placeDot(at(10, 20));
    t.setMode("path");
    expect(t.subs.size).toBe(0);
    expect(await store.list()).toEqual([]);
  });
  it("places at the turn the ghost showed", async () => {
    const { t } = tool();
    t.setMode("place");
    t.turnPlacement(15); t.turnPlacement(15); t.turnPlacement(-45);
    expect(t.placeTurnDeg).toBe(345);
    expect((await t.placeDot(at(10, 20))).rotationDeg).toBe(345);
  });
  it("keeps an unconfirmed drawing through the room's poll", async () => {
    const { t } = tool();
    t.setMode("place");
    const dot = await t.placeDot(at(10, 20));
    t.absorb([theirs()]);
    expect(t.subs.has(dot.id)).toBe(true);
    expect(t.selected()?.id).toBe(dot.id);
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
    expect((await store.list()).length).toBe(0); // provisional until the author's +
    await t.vote(1);
    expect((await store.list()).length).toBe(1);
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
  it("extends a line from the end that is grabbed, routing only the new leg", async () => {
    const { t } = tool();
    const line = await aLine(t);
    const before = t.routeStats.legs;
    expect(t.beginReshape(line.id, at(40, 0.5), 2)).toBe("extend-end");
    await t.reshapeTo(at(40, 30));
    const longer = await t.endReshape();
    expect(t.routeStats.legs - before).toBe(1);
    expect(longer!.waypoints!.map((w) => Math.round(w[1]))).toEqual([0, 0, 30]);
    expect(t.beginReshape(line.id, at(0, 0), 2)).toBe("extend-start");
    await t.reshapeTo(at(-10, 0));
    expect((await t.endReshape())!.waypoints!.length).toBe(4);
  });
  it("leaves the line as it was when the grab does not move, or the drag ends in the fog", async () => {
    const { t, store } = tool();
    const line = await aLine(t);
    t.beginReshape(line.id, at(20, 0), 2);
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
  it("leaves someone else's drawing as it is when a type is picked", async () => {
    const { t } = tool();
    t.absorb([theirs({ id: "theirs-2" })]);
    t.select("theirs-2");
    await t.pickType({ id: "add-bench", kind: "point" } as never);
    expect(t.subs.get("theirs-2")?.typeId).toBe("add-tree");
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

describe("the lock: only my drawings no one else has voted on change", () => {
  it("keeps my drawing mine to shape after my own +, and fixes it the moment someone else votes", async () => {
    const { t, store } = tool();
    t.setMode("place");
    const dot = await t.placeDot(at(10, 10));
    expect(t.editable(dot)).toBe(true); // provisional: mine to shape
    await t.vote(1);
    expect(t.editable(t.selected()!)).toBe(true);
    await store.vote(dot.id, "them", -1); // against counts too
    t.absorb(await store.list());
    const sel = t.selected()!;
    expect(t.fixed(sel)).toBe(true);
    expect(t.editable(sel)).toBe(false);
    expect(t.beginMove(dot.id)).toBe(false);
    await t.setRotation(90);
    await t.setStyle({ widthM: 9 });
    await t.setNote("changed");
    await t.removeSelected();
    expect(await store.list()).toMatchObject([{ id: dot.id, widthM: dot.widthM, rotationDeg: 0, note: null }]);
    await store.vote(dot.id, "them", 0); // taken back: mine again
    t.absorb(await store.list());
    expect(t.editable(t.selected()!)).toBe(true);
  });
  it("takes the API's word (lockedByOthers) over the votes' ids", () => {
    const { t } = tool();
    t.absorb([theirs({ id: "mine-1", authorId: "me", votes: [{ voterId: "me", dir: 1 }], lockedByOthers: true })]);
    expect(t.fixed(t.subs.get("mine-1")!)).toBe(true);
    t.absorb([theirs({ id: "mine-1", authorId: "me", votes: [{ voterId: "me", dir: 1 }, { voterId: "x", dir: 1 }], lockedByOthers: false })]);
    expect(t.fixed(t.subs.get("mine-1")!)).toBe(false);
  });
  it("does not reshape or remove bends on a fixed line", async () => {
    const { t, store } = tool();
    const line = await myLine(t);
    await t.bendLine(line.id, at(20, 0), at(20, 15));
    await store.vote(line.id, "them", 1);
    t.absorb(await store.list());
    expect(t.beginReshape(line.id, at(10, 0), 2)).toBeNull();
    expect(t.nodeAt(line.id, 10, 0)).toBeNull();
    expect(await t.removeBend(line.id, 1)).toBeNull();
    expect((await store.list())[0]!.waypoints!.length).toBe(3);
  });
  it("drops a drag the store refuses (someone voted meanwhile): the drawing re-read, shown fixed, and said so", async () => {
    const fixedSaid: [string, number][] = [];
    const store = new MemoryStore();
    const t = new DrawingTool({ store, authorId: "me", voterId: "me", route: straight, toXYZ, toLatLon, inRegion: (x) => x < 100, onChange: () => {}, onError: (e) => { throw e; }, onFixed: (id, n) => fixedSaid.push([id, n]) });
    t.setMode("place");
    const dot = await t.placeDot(at(10, 10));
    await t.vote(1);
    expect(t.beginMove(dot.id)).toBe(true);
    t.moveTo(at(30, 30));
    await store.vote(dot.id, "them", 1); // the vote lands while the shape is in the hand
    expect(await t.endMove()).toBeNull();
    expect(t.busy()).toBe(false);
    expect(t.selected()!.coords[0]![0]).toBeCloseTo(10, 6);
    expect(t.fixed(t.selected()!)).toBe(true);
    expect(fixedSaid).toEqual([[dot.id, 2]]);
    // and a reshape the same way
    const line = await myLine(t);
    await store.vote(line.id, "them", 1);
    expect(t.beginReshape(line.id, at(20, 0), 2)).toBe("bend");
    await t.reshapeTo(at(20, 15));
    expect(await t.endReshape()).toBeNull();
    expect(t.selected()!.waypoints!.length).toBe(2);
    expect(t.fixed(t.selected()!)).toBe(true);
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
    expect(t.beginReshape(line.id, at(40, 0), 2)).toBe("extend-end");
    expect(await t.endReshape()).toBeNull();
    expect((await store.list())[0]!.waypoints!.length).toBe(2);
  });
});
