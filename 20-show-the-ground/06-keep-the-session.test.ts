import { describe, expect, it } from "vitest";
import { FORMAT, SESSION_KEY, Session, cameFromReload, readCamera, readOffer, readWay } from "./06-keep-the-session";

function memory(seed: Record<string, string> = {}): Storage {
  const kept = new Map<string, string>(Object.entries(seed));
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } } as Storage;
}
/** A storage that throws on every call (Safari with cookies blocked, a full quota). */
function broken(): Storage {
  const no = () => { throw new Error("SecurityError"); };
  return { getItem: no, setItem: no, removeItem: no } as unknown as Storage;
}

describe("the session a reload keeps", () => {
  it("brings each item back as it was left: camera, the way to select with the armed type, the offer", () => {
    const store = memory();
    const first = new Session(store);
    first.keep({ camera: { x: 12.5, y: -40, headingDeg: 271, distance: 180 } });
    first.keep({ way: { mode: "place", group: false, typeId: "add-bench" } });
    first.keep({ offer: { mineId: "m", targetId: "t", distanceM: 3, targetVotes: 4, savedAt: 1000 } });
    const second = new Session(store);
    expect(second.kept).toEqual({
      camera: { x: 12.5, y: -40, headingDeg: 271, distance: 180 },
      way: { mode: "place", group: false, typeId: "add-bench" },
      offer: { mineId: "m", targetId: "t", distanceM: 3, targetVotes: 4, savedAt: 1000 },
    });
  });

  it("keeps the pointer's way (select several)", () => {
    const store = memory();
    new Session(store).keep({ way: { mode: "select", group: true, typeId: null } });
    expect(new Session(store).kept).toMatchObject({ way: { mode: "select", group: true, typeId: null } });
  });

  it("forgets a field when told null, and leaves the others", () => {
    const store = memory();
    const s = new Session(store);
    s.keep({ offer: { mineId: "m", targetId: "t", distanceM: 3, targetVotes: 4, savedAt: 1 }, camera: { x: 1, y: 2, headingDeg: 3, distance: 4 } });
    s.keep({ offer: null });
    expect(new Session(store).kept).toEqual({ camera: { x: 1, y: 2, headingDeg: 3, distance: 4 } });
    expect(s.held("offer")).toBeUndefined();
  });

  it("carries the format number, and drops a value of another format without a word", () => {
    const store = memory();
    new Session(store).keep({ way: { mode: "select", group: false, typeId: null } });
    expect(JSON.parse(store.getItem(SESSION_KEY)!).v).toBe(FORMAT);
    for (const v of [FORMAT - 1, FORMAT + 1, "1", null]) {
      const other = memory({ [SESSION_KEY]: JSON.stringify({ v, way: { mode: "select", group: false, typeId: null }, camera: { x: 1, y: 1, headingDeg: 0, distance: 10 } }) });
      expect(new Session(other).kept).toEqual({});
      expect(other.getItem(SESSION_KEY)).toBeNull();
    }
    const noNumber = memory({ [SESSION_KEY]: JSON.stringify({ way: { mode: "select", group: false, typeId: null } }) });
    expect(new Session(noNumber).kept).toEqual({});
  });

  it("starts as a first load does when the value is corrupted: no throw, nothing kept", () => {
    for (const bad of ["{not json", "", "null", "42", "[]", "\u0000\u0001", "{\"v\":1,", JSON.stringify("v")]) {
      const store = memory({ [SESSION_KEY]: bad });
      let s!: Session;
      expect(() => { s = new Session(store); }).not.toThrow();
      expect(s.kept).toEqual({});
      expect(() => s.keep({ camera: { x: 1, y: 2, headingDeg: 3, distance: 4 } })).not.toThrow(); // and the page goes on keeping
      expect(new Session(store).kept).toEqual({ camera: { x: 1, y: 2, headingDeg: 3, distance: 4 } });
    }
  });

  it("drops a field that is not shaped as it should be, and keeps the rest", () => {
    const store = memory({ [SESSION_KEY]: JSON.stringify({
      v: FORMAT,
      camera: { x: "1", y: 1, headingDeg: 0, distance: 10 },
      way: { mode: "fly", group: false, typeId: null },
      offer: { mineId: "m" },
      actions: { done: [] },
      trail: { entries: [] },
    }) });
    const s = new Session(store);
    expect(s.kept).toEqual({ actions: { done: [] }, trail: { entries: [] } });
  });

  it("goes on when the browser keeps nothing: storage null, or one that throws on every call", () => {
    for (const store of [null, broken()]) {
      const s = new Session(store);
      expect(s.kept).toEqual({});
      expect(() => s.keep({ way: { mode: "select", group: false, typeId: null } })).not.toThrow();
      expect(s.held("way")).toEqual({ mode: "select", group: false, typeId: null }); // this page still remembers
    }
  });

  it("reads each field strictly", () => {
    expect(readCamera({ x: 1, y: 2, headingDeg: 3, distance: 4 })).toEqual({ x: 1, y: 2, headingDeg: 3, distance: 4 });
    expect(readCamera({ x: NaN, y: 2, headingDeg: 3, distance: 4 })).toBeUndefined();
    expect(readCamera({ x: 1, y: 2, headingDeg: 3, distance: 0 })).toBeUndefined();
    expect(readCamera(null)).toBeUndefined();
    expect(readWay({ mode: "path", group: false, typeId: "walk-path" })).toEqual({ mode: "path", group: false, typeId: "walk-path" });
    expect(readWay({ mode: "path", group: "no", typeId: null })).toBeUndefined();
    expect(readOffer({ mineId: "m", targetId: "t", distanceM: 0, targetVotes: 0, savedAt: 5 })).toBeDefined();
    expect(readOffer({ mineId: "", targetId: "t", distanceM: 0, targetVotes: 0, savedAt: 5 })).toBeUndefined();
  });

  it("puts nothing back for a visit that is not a reload, and the first write replaces what the last page left", () => {
    const store = memory();
    new Session(store).keep({ camera: { x: 1, y: 2, headingDeg: 3, distance: 4 } });
    const visit = new Session(store, true);
    expect(visit.kept).toEqual({});
    visit.keep({ way: { mode: "select", group: true, typeId: null } });
    expect(new Session(store).kept).toEqual({ way: { mode: "select", group: true, typeId: null } });
  });

  it("takes a reload, and a return with Back or Forward, for the same page; a new navigation, a prerender or no word is a new visit", () => {
    expect(cameFromReload([{ type: "reload" }])).toBe(true);
    expect(cameFromReload([{ type: "back_forward" }])).toBe(true);
    expect(cameFromReload([{ type: "navigate" }])).toBe(false);
    expect(cameFromReload([{ type: "prerender" }])).toBe(false);
    expect(cameFromReload([])).toBe(false);
    expect(cameFromReload(undefined)).toBe(false);
  });

  it("keeps who the stacks are of, and clears the last page's value when the visit is new", () => {
    const store = memory();
    new Session(store).keep({ who: "author-1" });
    expect(new Session(store).kept).toEqual({ who: "author-1" });
    new Session(store, true);
    expect(store.getItem(SESSION_KEY)).toBeNull();
  });
});
