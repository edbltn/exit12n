import { describe, expect, it } from "vitest";
import { LockedByVotes, MemoryStore, hasSupport, lockedByOthers, lockedVotes, netVotes, submissionSchema, type Submission } from "./20-describe-a-submission";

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

describe("the lock: a drawing is fixed once anyone but its author votes", () => {
  it("lets the author change it after their own +, and refuses once someone else votes (either way)", async () => {
    const st = new MemoryStore();
    await st.add(sub("s1"));
    await st.vote("s1", "a", 1);
    expect(lockedByOthers(await st.update({ ...sub("s1"), widthM: 3 }), "a")).toBe(false);
    await st.vote("s1", "b", -1);
    const refused = await st.update({ ...sub("s1"), widthM: 9 }).catch((e: unknown) => e);
    expect(lockedVotes(refused)).toBe(2);
    expect(lockedVotes(await st.remove("s1").catch((e: unknown) => e))).toBe(2);
    expect((await st.list())[0]!.widthM).toBe(3);
    await st.vote("s1", "b", 0);
    await st.remove("s1");
    expect(await st.list()).toEqual([]);
  });
  it("takes the API's word for it, else compares the votes with the author's own counting id", () => {
    const voted = { ...sub("s1"), votes: [{ voterId: "ip-a", dir: 1 as const }] };
    expect(lockedByOthers(voted, "ip-a")).toBe(false);
    expect(lockedByOthers(voted, "ip-b")).toBe(true);
    expect(lockedByOthers({ ...voted, lockedByOthers: false }, "ip-b")).toBe(false);
    expect(lockedByOthers({ ...sub("s1"), lockedByOthers: true }, "a")).toBe(true);
  });
  it("reads the API's refusal: 409 {error: locked, votes: N}", () => {
    expect(lockedVotes(new Error('PUT /submissions/x: 409 {"error":"locked","votes":3}'))).toBe(3);
    expect(lockedVotes(new Error('POST /submissions: 409 {"detail":"id exists"}'))).toBeNull();
    expect(lockedVotes(new Error("PUT /submissions/x: 500 boom"))).toBeNull();
    expect(lockedVotes(new LockedByVotes(4))).toBe(4);
    expect(lockedVotes("nope")).toBeNull();
  });
  it("parses the field from the API (absent stays absent)", () => {
    const api = { ...sub("s1"), shape: "circle", waypoints: null, note: null, rotationDeg: null, label: null };
    expect(submissionSchema.parse({ ...api, lockedByOthers: true }).lockedByOthers).toBe(true);
    expect(submissionSchema.parse(api).lockedByOthers).toBeUndefined();
  });
});
