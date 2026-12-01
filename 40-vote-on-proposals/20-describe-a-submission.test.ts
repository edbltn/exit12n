import { describe, expect, it } from "vitest";
import { typeColor } from "./12-group-the-types";
import { EXISTING_KINDS, jointOf, jointSchema, meSchema, MemoryStore, changeOf, hasSupport, isChange, lengthOf, netVotes, othersVoted, submissionSchema, type Submission } from "./20-describe-a-submission";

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
    expect((await st.add(sub("s1"))).votes).toEqual([{ voterId: "a", dir: 1, phase: 0 }]);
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

describe("a stored proposal's colour", () => {
  it("is read as its type's colour now (the group's, 2026-11-23), whatever colour the row was saved with", () => {
    const api = { ...sub("s1"), typeId: "dog-run", color: "#00a650", shape: "circle", waypoints: null, note: null, rotationDeg: null, label: null };
    expect(submissionSchema.parse(api).color).toBe(typeColor("dog-run"));
    expect(submissionSchema.parse({ ...api, typeId: "create-your-own", color: "#abcdef" }).color).toBe(typeColor("create-your-own"));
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


const drawing = (id: string, authorId = "me", extra: Partial<Submission> = {}): Submission => ({ id, authorId, kind: "point", typeId: "bench", widthM: 2, color: "#777777", coords: [[0, 0, 0]], votes: [], createdAt: Date.now(), ...extra });

describe("phases and the client contract", () => {
  it("parses new phases, accepts old feeds and erases undated vote phases", () => {
    expect(submissionSchema.parse({ ...drawing("one"), phase: 2, votes: [{ voterId: "x", dir: 1, phase: null }] })).toMatchObject({ phase: 2, votes: [{ phase: undefined }] });
    expect(submissionSchema.parse(drawing("old")).phase).toBeUndefined();
    expect(() => submissionSchema.parse({ ...drawing("bad"), phase: 1.5 })).toThrow();
    expect(meSchema.parse({ authorId: "me", countingId: "me", userId: "me", phase: 2, placements: 1, signedIn: false, name: null }).phase).toBe(2);
    expect(jointSchema.parse({ id: "j1", members: ["a", "b"], votes: [{ voterId: "me", submissionId: "a", phase: null }] }).votes[0]?.phase).toBeUndefined();
  });
  it("serializes racing placements and never decrements the lifetime counter", async () => {
    const st = new MemoryStore("me");
    const rows = await Promise.all([st.add(drawing("a")), st.add(drawing("b"))]);
    expect(rows.map(s => s.phase)).toEqual([0, 1]);
    expect(rows.map(s => s.votes[0]?.phase)).toEqual([0, 1]);
    await st.vote("a", "me", 0);
    await st.vote("a", "me", 1);
    await st.remove("b");
    expect(await st.me()).toMatchObject({ userId: "me", phase: 2, placements: 2 });
    expect((await st.list())[0]?.votes[0]?.phase).toBe(2);
  });
  it("replays create without counting again and rejects a changed drawing", async () => {
    const st = new MemoryStore("me"), s = drawing("a");
    const saved = await st.add(s);
    expect(await st.add(s)).toEqual(saved);
    expect(await st.add({ ...s, createdAt: s.createdAt + 1 })).toEqual(saved);
    await expect(st.add({ ...s, widthM: 9 })).rejects.toMatchObject({ status: 409 });
    expect((await st.me()).placements).toBe(1);
    expect((await st.update({ ...saved, widthM: 3, phase: 99 })).phase).toBe(0);
  });
  it("does not count a removal made by voting on a here-today thing", async () => {
    const st = new MemoryStore("me");
    await st.add(drawing("removal", "me", { typeId: "remove-tree" }));
    expect((await st.me()).phase).toBe(0);
  });
});

describe("instead is one placement, reversible and idempotent", () => {
  it.each([undefined, 1, -1] as const)("restores the prior target vote (%s) and both phases", async prior => {
    const st = new MemoryStore("me");
    await st.add(drawing("mine"));
    await st.add(drawing("target", "other"));
    if (prior) await st.vote("target", "me", prior);
    const before = await st.me();
    const pair = await st.instead("mine", "target");
    expect(pair.mine.votes).toEqual([]);
    expect(pair.target.votes).toContainEqual({ voterId: "me", dir: 1, phase: 1 });
    expect(await st.instead("mine", "target")).toEqual(pair);
    // the phase and the lifetime count stand; only the votes I hold may differ (mine lost its +, the target had mine already)
    expect({ ...(await st.me()), votes: 0, placementIds: [] }).toEqual({ ...before, votes: 0, placementIds: [] });
    expect((await st.me()).placementIds).toEqual(["target"]);
    const undone = await st.undoInstead("mine", "target");
    expect(undone.mine.votes).toContainEqual({ voterId: "me", dir: 1, phase: 1 });
    expect(undone.target.votes.find(v => v.voterId === "me")?.dir).toBe(prior);
    expect(await st.undoInstead("mine", "target")).toEqual(undone);
    expect(await st.instead("mine", "target")).toEqual(pair);
  });
  it("keeps the target's original placement turn on take and undo", async () => {
    const st = new MemoryStore("me");
    await st.add(drawing("mine"));
    await st.add(drawing("other-first", "other"));
    await st.add(drawing("target", "other"));
    expect((await st.instead("mine", "target")).target.phase).toBe(1);
    expect((await st.undoInstead("mine", "target")).target.phase).toBe(1);
  });
  it.each(["others", "expired", "owned", "type", "missing"])("refuses %s without changing either row or phase", async condition => {
    const st = new MemoryStore("me");
    await st.add(drawing("mine", "me", condition === "expired" ? { createdAt: Date.now() - 600_001 } : {}));
    await st.add(drawing("target", condition === "owned" ? "me" : "other", condition === "type" ? { typeId: "tree" } : {}));
    if (condition === "others") await st.vote("mine", "other", -1);
    const before = await st.list(), me = await st.me();
    await expect(st.instead("mine", condition === "missing" ? "absent" : "target")).rejects.toMatchObject({ status: condition === "missing" ? 404 : condition === "type" ? 400 : 409 });
    expect(await st.list()).toEqual(before);
    expect(await st.me()).toEqual(me);
  });
});

describe("joints keep conditional votes separate", () => {
  it("canonicalizes the member set, stamps once and clears votes", async () => {
    const st = new MemoryStore("me");
    await st.add(drawing("a")); await st.add(drawing("b"));
    const j = await st.saveJoint(["b", "a", "a"]);
    expect(j.members).toEqual(["a", "b"]);
    expect(j.id).toMatch(/^j[0-9a-f]{16}$/);
    expect(await st.saveJoint(["a", "b"])).toEqual(j);
    const voted = await st.voteJoint(j.id, ["a"], 1);
    expect(voted.votes).toEqual([{ voterId: "me", submissionId: "a", phase: 2 }]);
    await st.add(drawing("c"));
    expect(await st.voteJoint(j.id, ["a"], 1)).toEqual(voted);
    expect(jointOf(await st.joints(), ["b", "a"])?.id).toBe(j.id);
    expect(jointOf(await st.joints(), ["a", "b", "c"])).toBeNull();
    expect((await st.voteJoint(j.id, ["a"], 0)).votes).toEqual([]);
    await expect(st.voteJoint(j.id, ["c"], 1)).rejects.toMatchObject({ status: 400 });
    await st.remove("a");
    expect((await st.joints())[0]?.members).toEqual(["a", "b"]);
  });
  it("rejects invalid joint member sets", async () => {
    const st = new MemoryStore("me"); await st.add(drawing("a"));
    for (const ids of [["a", "a"], ["a", "missing"], Array.from({ length: 51 }, (_, i) => String(i))]) await expect(st.saveJoint(ids)).rejects.toMatchObject({ status: 400 });
  });
});

// The old Riverside client strips additive fields instead of rejecting the new feed.
import { z } from "zod";
it("the old client's submission/vote schema parses the new feed", async () => {
  const old = z.object({ id: z.string(), kind: z.enum(["point", "line"]), typeId: z.string(), widthM: z.number(), color: z.string(), coords: z.array(z.tuple([z.number(), z.number(), z.number()])), authorId: z.string(), createdAt: z.number(), votes: z.array(z.object({ voterId: z.string(), dir: z.union([z.literal(1), z.literal(-1)]) })) });
  const st = new MemoryStore("me");
  const saved = await st.add(drawing("old-phone"));
  expect(old.parse(saved)).toEqual({ id: "old-phone", kind: "point", typeId: "bench", widthM: 2, color: "#777777", coords: [[0, 0, 0]], authorId: "me", createdAt: saved.createdAt, votes: [{ voterId: "me", dir: 1 }] });
});

it("only the memory-store user changes or removes their drawings", async () => {
  const st = new MemoryStore("me");
  const other = await st.add(drawing("other", "someone-else"));
  await expect(st.update({ ...other, widthM: 9 })).rejects.toMatchObject({ status: 403 });
  await expect(st.remove(other.id)).rejects.toMatchObject({ status: 403 });
});

describe("admin mode in the store (contract 2): who I am, and a removal that restore gives back whole", () => {
  it("me says admin, email and votes; an older API that says none of them reads as no admin", async () => {
    expect(meSchema.parse({ authorId: "me", countingId: "me", userId: "me", phase: 2, placements: 1, signedIn: false, name: null }))
      .toMatchObject({ admin: false, email: null, votes: 0 });
    expect(meSchema.parse({ authorId: "me", countingId: "me", userId: "me", phase: 2, placements: 1, signedIn: true, name: "Eric", admin: true, email: "boss@example.org", votes: 4 }))
      .toMatchObject({ admin: true, email: "boss@example.org", votes: 4 });
    const st = new MemoryStore("me");
    await st.add(drawing("mine")); await st.add(drawing("theirs", "someone-else"));
    await st.vote("theirs", "me", -1);
    const joint = await st.saveJoint(["mine", "theirs"]);
    await st.voteJoint(joint.id, ["mine", "theirs"], 1);   // both already hold my direct vote: still two proposals
    expect(await st.me()).toMatchObject({ admin: false, email: null, votes: 2 });
    st.admin = true;
    expect((await st.me()).admin).toBe(true);
  });
  it("refuses everyone but an admin, and leaves the proposal", async () => {
    const st = new MemoryStore("me");
    await st.add(drawing("theirs", "someone-else"));
    await expect(st.adminDelete("theirs")).rejects.toMatchObject({ status: 403 });
    await expect(st.adminRestore("theirs")).rejects.toMatchObject({ status: 403 });
    expect((await st.list()).map((s) => s.id)).toEqual(["theirs"]);
  });
  it("an admin removes anyone's proposal; restore brings back its votes, its phase and its joint votes; no phase moves", async () => {
    const st = new MemoryStore("me");
    st.admin = true;
    await st.add(drawing("theirs", "someone-else")); await st.add(drawing("mine"));
    await st.vote("theirs", "voter-b", -1); await st.vote("theirs", "me", 1);
    const joint = await st.saveJoint(["mine", "theirs"]);
    await st.voteJoint(joint.id, ["theirs"], 1);
    const before = await st.list(), joints = await st.joints(), me = await st.me();
    await st.adminDelete("theirs");
    expect((await st.list()).map((s) => s.id)).toEqual(["mine"]);
    expect((await st.joints())[0]?.votes).toEqual([]);
    await expect(st.adminDelete("theirs")).rejects.toMatchObject({ status: 404 });
    const back = await st.adminRestore("theirs");
    expect(back).toEqual(before.find((s) => s.id === "theirs"));
    expect([...(await st.list())].sort((a, b) => a.id.localeCompare(b.id))).toEqual([...before].sort((a, b) => a.id.localeCompare(b.id)));
    expect(await st.joints()).toEqual(joints);
    expect(await st.me()).toEqual(me);
    await expect(st.adminRestore("theirs")).rejects.toMatchObject({ status: 409 });   // it is there
    await expect(st.adminRestore("never-removed")).rejects.toMatchObject({ status: 404 });
    await st.adminDelete("theirs"); await st.adminRestore("theirs");                    // redo, then undo again
    expect((await st.list()).length).toBe(2);
    // a retried create of the restored drawing is still the same drawing, not a conflict
    await expect(st.add(drawing("theirs", "someone-else", { createdAt: before.find((s) => s.id === "theirs")!.createdAt }))).resolves.toMatchObject({ id: "theirs" });
  });
});

it("accepts a create retry from a feed row carrying derived linked support", async () => {
  const store = new MemoryStore("a");
  await store.add(sub("retry-linked"));
  const [row] = await store.list();
  await expect(store.add({ ...row!, conditionalVotes: 0 })).resolves.toMatchObject({ id: "retry-linked" });
});

it("R7 distinguishes undoing a placement from removing its vote", async () => {
  const st = new MemoryStore("a");
  const s = await st.add({ id: "turn-placement", kind: "point", typeId: "add-bench", coords: [[0,0,0]], widthM: 2, color: "#888888", authorId: "a", createdAt: 1, votes: [] });
  expect(s.phase).toBe(0);
  await st.vote(s.id, "a", 0);
  expect((await st.me()).phase).toBe(1);
  await st.vote(s.id, "a", 1);
  expect((await st.placement(s.id, false)).phase).toBe(0);
  expect((await st.placement(s.id, false)).phase).toBe(0);
  expect((await st.placement(s.id, true)).phase).toBe(1);
  expect((await st.placement(s.id, true)).phase).toBe(1);
});

it("Zod 4 rejects an oversized constrained array before transforming its items", () => {
  let transformed = 0;
  const schema = z.array(z.string().transform((value) => { transformed++; return value; })).max(1);
  expect(schema.safeParse(Array(1000).fill("x")).success).toBe(false);
  expect(transformed).toBe(0);
});
