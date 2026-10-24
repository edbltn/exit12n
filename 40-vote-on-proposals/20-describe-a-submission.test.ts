import { describe, expect, it } from "vitest";
import { MemoryStore, hasSupport, netVotes, type Submission } from "./20-describe-a-submission";

const sub = (id: string): Submission => ({ id, kind: "point", typeId: "add-tree", widthM: 1.5, shape: "circle", color: "#6f9b2c", coords: [[0, 0, 3]], authorId: "a", votes: [], createdAt: 1 });

describe("MemoryStore votes", () => {
  it("keeps one vote per voter, replaces on change, removes on 0", async () => {
    const st = new MemoryStore();
    await st.add(sub("s1"));
    expect(netVotes(await st.vote("s1", "v1", 1))).toBe(1);
    expect(netVotes(await st.vote("s1", "v2", 1))).toBe(2);
    expect(netVotes(await st.vote("s1", "v1", -1))).toBe(0);
    expect(netVotes(await st.vote("s1", "v2", 0))).toBe(-1);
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
