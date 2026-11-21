import { describe, expect, it } from "vitest";
import { MemoryStore, type Me, type Submission } from "@vote-on-proposals/20-describe-a-submission";
import { History } from "./45-remember-the-actions";
import { ADMIN_KEY, adminKept, adminShows, debugHtml, debugLines, deleteAction, deletedWords, keepAdmin, toggleHtml, trashHtml } from "./85-clear-up-as-admin";

const me = (over: Partial<Me> = {}): Me => ({ authorId: "a", countingId: "c", userId: "u-123", phase: 3, placements: 2, signedIn: true, name: "Eric", admin: true, email: "boss@example.org", votes: 5, ...over });
const kept = (init: Record<string, string> = {}) => { const m = new Map(Object.entries(init)); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; };
const bench = (over: Partial<Submission> = {}): Submission => ({ id: "b1", kind: "point", typeId: "add-bench", widthM: 1.8, shape: "square", color: "#888888", coords: [[1, 2, 0]], authorId: "them", votes: [], createdAt: 1, ...over });

describe("admin mode (Eric, 2026-11-20): on by default for the admin, kept per browser, nothing of it for anyone else", () => {
  it("is on until this browser turns it off, and remembers either way", () => {
    expect(adminKept(kept())).toBe(true);
    expect(adminKept(null)).toBe(true);
    const s = kept();
    keepAdmin(s, false);
    expect(s.getItem(ADMIN_KEY)).toBe("0");
    expect(adminKept(s)).toBe(false);
    keepAdmin(s, true);
    expect(adminKept(s)).toBe(true);
  });
  it("shows only to an admin, and only while it is on", () => {
    expect(adminShows(me(), true)).toBe(true);
    expect(adminShows(me(), false)).toBe(false);
    expect(adminShows(me({ admin: false }), true)).toBe(false);
    expect(adminShows(null, true)).toBe(false);
  });
  it("its toggle says whether it is on", () => {
    expect(toggleHtml(true)).toContain(`id="admin-toggle"`);
    expect(toggleHtml(true)).toContain(`aria-pressed="true"`);
    expect(toggleHtml(false)).toContain(`aria-pressed="false"`);
    expect(toggleHtml(true)).toContain(">Admin<");
  });
});

describe("the debug panel", () => {
  const lines = debugLines({ me: me(), myPhase: 4, mapPhase: 1, maxPhase: 2, pageBuild: "abc123, release 7", apiBuild: "def456" });
  it("says my phase (the live one), what I placed and voted for, who I am, both builds and the map's phase of how many", () => {
    expect(lines).toEqual([
      ["Turn", "4"], ["Objects placed", "2"], ["Votes cast", "5"], ["User id", "u-123"], ["Email", "boss@example.org"],
      ["Page build", "abc123, release 7"], ["API build", "def456"], ["Map turn", "1 of 2"],
    ]);
  });
  it("says so where something is not known", () => {
    const l = debugLines({ me: me({ email: null }), myPhase: 1, mapPhase: null, maxPhase: null, pageBuild: "dev", apiBuild: null });
    expect(l.find(([k]: [string, string]) => k === "Email")![1]).toBe("none");
    expect(l.find(([k]: [string, string]) => k === "API build")![1]).toBe("not known");
    expect(l.find(([k]: [string, string]) => k === "Map turn")![1]).toBe("not chosen yet");
  });
  it("is a list at its id, its words escaped", () => {
    const html = debugHtml([["User id", "<u>"], ["Turn", "4"]]);
    expect(html).toMatch(/^<dl id="admin-debug"/);
    expect(html).toContain("<dt>User id</dt><dd>&lt;u&gt;</dd>");
    expect(html).toContain("<dt>Turn</dt><dd>4</dd>");
  });
});

describe("the trash beside a proposal", () => {
  it("is a button named for what it deletes, carrying the proposal's id", () => {
    const html = trashHtml("b<1", "Bench");
    expect(html).toContain(`class="icon-btn admin-trash"`);
    expect(html).toContain(`data-id="b&lt;1"`);
    expect(html).toContain(`aria-label="Delete Bench"`);
    expect(html).toContain("<svg");
  });
  it("says what was deleted", () => {
    expect(deletedWords("Bench")).toBe("Deleted the bench.");
    expect(deletedWords("Add bench")).toBe("Deleted the bench.");
    expect(deletedWords("Add a tree")).toBe("Deleted the tree.");
    expect(deletedWords("BBQ pit")).toBe("Deleted the BBQ pit.");
    expect(deletedWords("Remove tree")).toBe("Deleted the proposal to remove tree.");
    expect(deletedWords("")).toBe("Deleted the proposal.");
  });
});

describe("deleting as an admin, with undo and redo", () => {
  const setUp = async () => {
    const store = new MemoryStore("boss");
    store.admin = true;
    const theirs = bench({ votes: [] });
    const saved = await store.add(theirs);
    const voted = await store.vote(saved.id, "someone", -1);
    let reads = 0;
    const reread = async () => { reads++; };
    return { store, voted, reread, reads: () => reads };
  };
  it("deletes the proposal, and its history entry restores it with its votes, deletes it again, restores it again", async () => {
    const { store, voted, reread, reads } = await setUp();
    const history = new History();
    const action = deleteAction(store, voted, "Bench", reread);
    expect(action).toMatchObject({ label: "delete Bench", ids: ["b1"], fade: { id: "b1", undo: "in", redo: "out" } });
    await store.adminDelete(voted.id);
    history.record(action);
    expect(await store.list()).toEqual([]);
    expect(await history.undo()).toMatchObject({ did: "done", label: "delete Bench" });
    expect((await store.list())[0]).toEqual(voted);
    expect(await history.redo()).toMatchObject({ did: "done" });
    expect(await store.list()).toEqual([]);
    expect(await history.undo()).toMatchObject({ did: "done" });
    expect((await store.list())[0]).toEqual(voted);
    expect(reads()).toBe(3); // the page reads the store again after each
  });
  it("says the drawing is gone when the server no longer has the copy, or someone put it back already", async () => {
    const { store, voted, reread } = await setUp();
    const action = deleteAction(store, voted, "Bench", reread);
    await store.adminDelete(voted.id);
    await store.adminRestore(voted.id); // someone else restored it: there is one with that id (409)
    expect(await action.undo()).toBe("gone");
    await store.adminDelete(voted.id);
    await store.adminRestore(voted.id);
    await store.adminDelete(voted.id);
    expect(await action.redo()).toBe("gone"); // already deleted (404)
  });
  it("passes on a refusal that is not about the drawing (not an admin any more)", async () => {
    const { store, voted, reread } = await setUp();
    const action = deleteAction(store, voted, "Bench", reread);
    await store.adminDelete(voted.id);
    store.admin = false;
    await expect(action.undo()).rejects.toMatchObject({ status: 403 });
  });
});

describe("the Admin section of the account view, in the panes' one system (Eric, 2026-11-21: \"it's just my account panel if it's me\")", () => {
  const o = { on: true, lines: [["User id", "<u>"], ["Phase", "4"]] as [string, string][], phases: true, phase: 3, maxPhase: 5, showAll: false };
  it("is one Admin section: the mode's switch, the turn stepper, Show every proposal; then Debug, each line a value row", async () => {
    const { adminViewHtml } = await import("./85-clear-up-as-admin");
    const { paneFaults } = await import("@show-the-ground/78-build-a-pane");
    const html = adminViewHtml(o);
    expect(paneFaults(html)).toEqual([]);
    expect(html).toMatch(/^<section class="pane-section" id="admin-mode"><h3 class="pane-label">Admin<\/h3><button type="button" class="pane-row" data-kind="switch" id="admin-toggle" aria-pressed="true"/);
    expect(html).toContain("Admin mode");
    expect(html).toContain("Turn 3 of 5");
    expect(html).toMatch(/id="phase-prev"(?![^>]*disabled)/);
    expect(html).toMatch(/data-kind="switch" id="top-show-all" aria-pressed="false"/);
    expect(html).toContain("Show every proposal");
    expect(html).toMatch(/<section class="pane-section" id="admin-debug"><h3 class="pane-label">Debug<\/h3><div class="pane-row" data-kind="value"><span class="key">User id<\/span><span class="val" title="&lt;u&gt;">&lt;u&gt;<\/span><\/div>/);
  });
  it("shows the stepper and Show every proposal whether the mode is on or off (always, for the admin): off drops the debug lines only", async () => {
    const { adminViewHtml } = await import("./85-clear-up-as-admin");
    const off = adminViewHtml({ ...o, on: false, showAll: true });
    expect(off).toMatch(/id="admin-toggle" aria-pressed="false"/);
    expect(off).toMatch(/id="top-show-all" aria-pressed="true"/);
    expect(off).toContain("phase-next");
    expect(off).not.toContain("admin-debug");
  });
  it("has no stepper with one turn or turns off", async () => {
    const { adminViewHtml } = await import("./85-clear-up-as-admin");
    expect(adminViewHtml({ ...o, maxPhase: 0 })).not.toContain("phase-prev");
    expect(adminViewHtml({ ...o, phases: false })).not.toContain("phase-prev");
  });
});
