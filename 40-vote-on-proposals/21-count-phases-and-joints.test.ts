import { describe, expect, it } from "vitest";
import { jointOf, jointSchema, meSchema, MemoryStore, submissionSchema, type Submission } from "./20-describe-a-submission";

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
    expect(rows.map(s => s.phase)).toEqual([1, 2]);
    expect(rows.map(s => s.votes[0]?.phase)).toEqual([1, 2]);
    await st.vote("a", "me", 0);
    await st.vote("a", "me", 1);
    await st.remove("b");
    expect(await st.me()).toMatchObject({ userId: "me", phase: 3, placements: 2 });
    expect((await st.list())[0]?.votes[0]?.phase).toBe(3);
  });
  it("replays create without counting again and rejects a changed drawing", async () => {
    const st = new MemoryStore("me"), s = drawing("a");
    const saved = await st.add(s);
    expect(await st.add(s)).toEqual(saved);
    await expect(st.add({ ...s, widthM: 9 })).rejects.toMatchObject({ status: 409 });
    expect((await st.me()).placements).toBe(1);
    expect((await st.update({ ...saved, widthM: 3, phase: 99 })).phase).toBe(1);
  });
  it("does not count a removal made by voting on a here-today thing", async () => {
    const st = new MemoryStore("me");
    await st.add(drawing("removal", "me", { typeId: "remove-tree" }));
    expect((await st.me()).phase).toBe(1);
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
    expect(await st.me()).toEqual(before);
    const undone = await st.undoInstead("mine", "target");
    expect(undone.mine.votes).toContainEqual({ voterId: "me", dir: 1, phase: 1 });
    expect(undone.target.votes.find(v => v.voterId === "me")?.dir).toBe(prior);
    expect(await st.undoInstead("mine", "target")).toEqual(undone);
    expect(await st.instead("mine", "target")).toEqual(pair);
  });
  it("lowers a later target's phase and recomputes it on undo", async () => {
    const st = new MemoryStore("me");
    await st.add(drawing("mine"));
    await st.add(drawing("other-first", "other"));
    await st.add(drawing("target", "other"));
    expect((await st.instead("mine", "target")).target.phase).toBe(1);
    expect((await st.undoInstead("mine", "target")).target.phase).toBe(2);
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
    expect(voted.votes).toEqual([{ voterId: "me", submissionId: "a", phase: 3 }]);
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
