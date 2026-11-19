import { describe, expect, it } from "vitest";
import { EXISTING_KINDS, MemoryStore, changeOf, hasSupport, isChange, lengthOf, netVotes, othersVoted, submissionSchema, type Submission } from "./20-describe-a-submission";

const sub = (id: string): Submission => ({ id, kind: "point", typeId: "add-tree", widthM: 1.5, shape: "circle", color: "#6f9b2c", coords: [[0, 0, 3]], authorId: "a", votes: [], createdAt: 1 });

describe("MemoryStore votes", () => {
  it("keeps one vote per voter, replaces on change, removes on 0", async () => {
    const st = new MemoryStore();
    await st.add(sub("s1")); // with its author's +
    expect(netVotes(await st.vote("s1", "v1", 1))).toBe(2);
    expect(netVotes(await st.vote("s1", "v2", 1))).toBe(3);
    expect(netVotes(await st.vote("s1", "v1", -1))).toBe(1);
    expect(netVotes(await st.vote("s1", "v2", 0))).toBe(0);
    expect((await st.list()).length).toBe(1);
  });
});

describe("hasSupport", () => {
  it("stands a drawing on the map only while someone is for it", () => {
    expect(hasSupport({ votes: [] })).toBe(false);
    expect(hasSupport({ votes: [{ dir: -1 }] })).toBe(false);
    expect(hasSupport({ votes: [{ dir: -1 }, { dir: 1 }] })).toBe(true);
  });
});

describe("authors and others: saved with the author's +, always the author's, forked by anyone else", () => {
  it("saves a drawing with its author's + and lets the author change or delete it whoever else voted", async () => {
    const st = new MemoryStore();
    expect((await st.add(sub("s1"))).votes).toEqual([{ voterId: "a", dir: 1, phase: 1 }]);
    await st.vote("s1", "b", -1);
    const edited = await st.update({ ...sub("s1"), widthM: 9 });
    expect(edited.widthM).toBe(9);
    expect(edited.votes.length).toBe(2);
    await st.remove("s1");
    expect(await st.list()).toEqual([]);
  });
  it("takes the API's word for othersVoted, else compares the votes with the author's own counting id", () => {
    const voted = { ...sub("s1"), votes: [{ voterId: "ip-a", dir: 1 as const }] };
    expect(othersVoted(voted, "ip-a")).toBe(false);
    expect(othersVoted(voted, "ip-b")).toBe(true);
    expect(othersVoted({ ...voted, othersVoted: false }, "ip-b")).toBe(false);
    expect(othersVoted({ ...sub("s1"), othersVoted: true }, "a")).toBe(true);
  });
  it("parses othersVoted and forkedFrom from the API (absent or null stays absent)", () => {
    const api = { ...sub("s1"), shape: "circle", waypoints: null, note: null, rotationDeg: null, label: null };
    const parsed = submissionSchema.parse({ ...api, othersVoted: true, forkedFrom: "orig-1" });
    expect([parsed.othersVoted, parsed.forkedFrom]).toEqual([true, "orig-1"]);
    const bare = submissionSchema.parse({ ...api, forkedFrom: null });
    expect([bare.othersVoted, bare.forkedFrom]).toEqual([undefined, undefined]);
  });
});

describe("rectangles: a square with a length", () => {
  it("parses lengthM (null or absent stays absent) and round-trips it", () => {
    const api = { ...sub("s1"), shape: "square", waypoints: null, note: null, rotationDeg: null, label: null };
    expect(submissionSchema.parse({ ...api, lengthM: 6.5 }).lengthM).toBe(6.5);
    expect(submissionSchema.parse({ ...api, lengthM: null }).lengthM).toBeUndefined();
    expect("lengthM" in submissionSchema.parse(api) && submissionSchema.parse(api).lengthM !== undefined).toBe(false);
    const rect = submissionSchema.parse({ ...api, widthM: 4, lengthM: 8 });
    expect(submissionSchema.parse(JSON.parse(JSON.stringify(rect)))).toEqual(rect);
  });
  it("a place's length: its lengthM on a square, else its width (a circle, a square without one)", () => {
    expect(lengthOf({ ...sub("a"), shape: "square", widthM: 4, lengthM: 8 })).toBe(8);
    expect(lengthOf({ ...sub("a"), shape: "square", widthM: 4 })).toBe(4);
    expect(lengthOf({ ...sub("a"), shape: "circle", widthM: 3, lengthM: 8 })).toBe(3);
  });
});

describe("changes to what's there: a proposal about a thing already on the map", () => {
  it("parses the existing thing and a move's from (null stays absent)", () => {
    const api = { ...sub("s1"), typeId: "remove-tree", shape: "circle", waypoints: null, note: null, rotationDeg: null, label: "Remove tree",
      existing: { kind: "tree", id: "tree:1.0:2.0", footprint: { x: 1, y: 2, radiusM: 3, ring: null } }, from: null };
    const removal = submissionSchema.parse(api);
    expect(removal.existing).toEqual({ kind: "tree", id: "tree:1.0:2.0", footprint: { x: 1, y: 2, radiusM: 3 } });
    expect(removal.from).toBeUndefined();
    const move = submissionSchema.parse({ ...api, typeId: "move-court", from: [1, 2, 3],
      existing: { kind: "court", id: "area:court:0badf00d", footprint: { x: 1, y: 2, radiusM: 3, ring: [[0, 0], [2, 0], [2, 4]] } } });
    expect(move.from).toEqual([1, 2, 3]);
    expect(move.existing?.footprint.ring).toEqual([[0, 0], [2, 0], [2, 4]]);
    const plain = submissionSchema.parse({ ...api, typeId: "add-tree", label: null, existing: null });
    expect([plain.existing, plain.from]).toEqual([undefined, undefined]);
    expect(() => submissionSchema.parse({ ...api, existing: { kind: "bench", id: "x", footprint: { x: 1, y: 2, radiusM: 3 } } })).toThrow();
  });
  it("knows the change types: remove-<kind> and move-<kind> for the kinds of things on the board", () => {
    expect(EXISTING_KINDS).toEqual(["tree", "court", "playground", "plaza", "path", "road", "building"]);
    expect(changeOf("remove-building")).toEqual({ action: "remove", kind: "building" });
    expect(changeOf("move-building")).toBeNull(); // a building is removed, never moved
    expect(changeOf("remove-road")).toEqual({ action: "remove", kind: "road" });
    expect(changeOf("move-road")).toBeNull(); // a road is closed to cars, never moved
    expect(changeOf("remove-path")).toEqual({ action: "remove", kind: "path" });
    expect(changeOf("remove-tree")).toEqual({ action: "remove", kind: "tree" });
    expect(changeOf("move-court")).toEqual({ action: "move", kind: "court" });
    expect(changeOf("move-plaza")).toEqual({ action: "move", kind: "plaza" });
    expect(changeOf("add-tree")).toBeNull();
    expect(changeOf("remove-bench")).toBeNull();
    expect(isChange({ typeId: "remove-playground" })).toBe(true);
    expect(isChange(sub("s1"))).toBe(false);
  });
});
