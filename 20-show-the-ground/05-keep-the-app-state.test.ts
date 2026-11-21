import { afterEach, describe, expect, it, vi } from "vitest";
import { App, followInitialLatestPhase, SUGGESTION_MS } from "./05-keep-the-app-state";

describe("a new visitor's automatic latest phase", () => {
  it("follows their own phase once they reach the opening phase, so redo stays visible", () => {
    const app = new App();
    followInitialLatestPhase(app, 1);
    app.setMyPhase(2);
    expect(app.state.mapPhase ?? app.state.myPhase).toBe(2);
  });
  it("keeps the latest opening phase until their placements catch up", () => {
    const app = new App();
    followInitialLatestPhase(app, 3);
    app.setMyPhase(2);
    expect(app.state.mapPhase).toBe(3);
    app.setMyPhase(3);
    expect(app.state.mapPhase).toBeNull();
    app.setMyPhase(4);
    expect(app.state.mapPhase ?? app.state.myPhase).toBe(4);
  });
  it("preserves a phase the visitor explicitly chooses", () => {
    const app = new App();
    followInitialLatestPhase(app, 3);
    app.setMapPhase(1);
    app.setMyPhase(4);
    expect(app.state.mapPhase).toBe(1);
  });
});

describe("the selection set", () => {
  it("starts empty and keeps the order the proposals were chosen in", () => {
    const app = new App();
    expect(app.state.selectedIds).toEqual([]);
    app.select(["b", "a", "c"]);
    expect(app.state.selectedIds).toEqual(["b", "a", "c"]);
  });

  it("says selection, and submission-selected only for exactly one id", () => {
    const app = new App();
    const sets = vi.fn(), ones = vi.fn();
    app.on("selection", sets);
    app.on("submission-selected", ones);
    app.select(["a"]);
    app.select(["a", "b"]);
    app.select([]);
    expect(sets.mock.calls.map((c) => c[0])).toEqual([["a"], ["a", "b"], []]);
    // today's listeners keep hearing a single id, and null when it is not exactly one
    expect(ones.mock.calls.map((c) => c[0])).toEqual(["a", null, null]);
    expect(app.state.selectedSubmissionId).toBeNull();
  });

  it("sets selectedSubmissionId to the one id when exactly one is selected", () => {
    const app = new App();
    app.select(["a"]);
    expect(app.state.selectedSubmissionId).toBe("a");
    app.select(["a", "b"]);
    expect(app.state.selectedSubmissionId).toBeNull();
  });

  it("emits only on change, comparing the lists element by element", () => {
    const app = new App();
    const sets = vi.fn();
    app.on("selection", sets);
    app.select(["a", "b"]);
    app.select(["a", "b"]);
    app.select(["b", "a"]);
    app.select(["a"]);
    expect(sets).toHaveBeenCalledTimes(3);
  });

  it("selectSubmission stays: select([id]) or select([])", () => {
    const app = new App();
    app.selectSubmission("x");
    expect(app.state.selectedIds).toEqual(["x"]);
    app.selectSubmission(null);
    expect(app.state.selectedIds).toEqual([]);
    expect(app.state.selectedSubmissionId).toBeNull();
  });

  it("does not let a caller change the stored list afterwards", () => {
    const app = new App();
    const ids = ["a", "b"];
    app.select(ids);
    ids.push("c");
    expect(app.state.selectedIds).toEqual(["a", "b"]);
  });
});

describe("the new state and its setters", () => {
  it("starts with the contract's defaults", () => {
    const s = new App().state;
    expect(s).toMatchObject({ groupMode: false, myPhase: 1, mapPhase: null, showAll: false, topMap: null, suggestion: null });
  });

  it("emits group-mode, my-phase, map-phase, show-all, top-map and suggestion only on change", () => {
    const app = new App();
    const seen: Record<string, unknown[]> = {};
    for (const e of ["group-mode", "my-phase", "map-phase", "show-all", "top-map", "suggestion"] as const) {
      seen[e] = [];
      app.on(e, (v) => seen[e]!.push(v));
    }
    app.setGroupMode(true); app.setGroupMode(true);
    app.setMyPhase(3); app.setMyPhase(3);
    app.setMapPhase(2); app.setMapPhase(2); app.setMapPhase(null);
    app.setShowAll(true); app.setShowAll(true);
    const top = { selected: ["a"], scores: { a: 1 }, inherited: {}, approximate: false, branchPoints: 0, phase: 1, maxPhase: 1 };
    app.setTopMap(top); app.setTopMap(top);
    const s = { mineId: "m", targetId: "t", distanceM: 1, targetVotes: 2, expiresAt: 10 };
    vi.useFakeTimers(); vi.setSystemTime(1000);
    app.setSuggestion(s); app.setSuggestion(s); app.setSuggestion(null);
    vi.useRealTimers();
    expect(seen["group-mode"]).toEqual([true]);
    expect(seen["my-phase"]).toEqual([3]);
    expect(seen["map-phase"]).toEqual([2, null]);
    expect(seen["show-all"]).toEqual([true]);
    expect(seen["top-map"]).toEqual([top]);
    expect(seen["suggestion"]).toEqual([{ ...s, expiresAt: 1000 + SUGGESTION_MS }, null]);
    expect(app.state).toMatchObject({ groupMode: true, myPhase: 3, mapPhase: null, showAll: true, topMap: top, suggestion: null });
  });
});

describe("the suggestion's clock", () => {
  const sg = (expiresAt: number) => ({ mineId: "m", targetId: "t", distanceM: 1, targetVotes: 2, expiresAt });
  afterEach(() => { vi.useRealTimers(); });

  it("runs 12 s from when the app is given it, whenever it was worked out", () => {
    vi.useFakeTimers(); vi.setSystemTime(50_000);
    const app = new App();
    app.setSuggestion(sg(10));              // worked out long ago (a late save): its own stamp is already behind us
    expect(app.state.suggestion?.expiresAt).toBe(50_000 + SUGGESTION_MS);
    expect(SUGGESTION_MS).toBe(12_000);
  });

  it("does not start the clock again for the same pair", () => {
    vi.useFakeTimers(); vi.setSystemTime(1000);
    const app = new App();
    const heard: unknown[] = [];
    app.on("suggestion", (v) => heard.push(v));
    app.setSuggestion(sg(0));
    vi.setSystemTime(5000);
    app.setSuggestion(sg(0));
    expect(heard).toHaveLength(1);
    expect(app.state.suggestion?.expiresAt).toBe(1000 + SUGGESTION_MS);
  });
});

describe("who I am, and admin mode (contract 2, 2026-11-20)", () => {
  it("holds the API's last answer about me and says when it changes", async () => {
    const { App } = await import("./05-keep-the-app-state");
    const app = new App(), heard: unknown[] = [];
    expect(app.state.me).toBeNull();
    app.on("me", (m) => heard.push(m?.admin));
    const me = { authorId: "a", countingId: "c", userId: "u", phase: 1, placements: 0, signedIn: true, name: "Eric", admin: true, email: "e@example.org", votes: 0 };
    app.setMe(me);
    expect(app.state.me).toEqual(me);
    expect(heard).toEqual([true]);
  });
  it("holds whether admin mode is on, and says a change once", async () => {
    const { App } = await import("./05-keep-the-app-state");
    const app = new App(), heard: boolean[] = [];
    app.on("admin", (on) => heard.push(on));
    expect(app.state.adminOn).toBe(false);
    app.setAdminOn(true); app.setAdminOn(true); app.setAdminOn(false);
    expect(heard).toEqual([true, false]);
  });
  it("a status line can carry one action (Undo after a delete)", async () => {
    const { App } = await import("./05-keep-the-app-state");
    const app = new App(), heard: { text: string; label?: string }[] = [];
    app.on("status", (s) => heard.push({ text: s.text, label: s.action?.label }));
    app.status("Deleted the bench.", "info", { label: "Undo", run: () => {} });
    app.status("Signed in");
    expect(heard).toEqual([{ text: "Deleted the bench.", label: "Undo" }, { text: "Signed in", label: undefined }]);
  });
});
