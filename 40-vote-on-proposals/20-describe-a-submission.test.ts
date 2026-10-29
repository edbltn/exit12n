import { describe, expect, it } from "vitest";
import { MemoryStore, hasSupport, netVotes, othersVoted, submissionSchema, type Submission } from "./20-describe-a-submission";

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
    expect((await st.add(sub("s1"))).votes).toEqual([{ voterId: "a", dir: 1 }]);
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
