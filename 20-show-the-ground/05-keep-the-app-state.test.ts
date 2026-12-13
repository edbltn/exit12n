import { afterEach, describe, expect, it, vi } from "vitest";
import { App, SUGGESTION_MS, isNetworkFailure, retryDelayMs } from "./05-keep-the-app-state";
import { HttpError } from "@vote-on-proposals/40-store-through-the-api";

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
    expect(s).toMatchObject({ groupMode: false, myPhase: 0, mapPhase: null, showAll: false, topMap: null, suggestion: null });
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

describe("the Buildings switch carries the bridges (Eric, 2026-11-21: \"include bridges as buildings\")", () => {
  it("hides and shows the decks, the piers and the site's outlines with the buildings, however the switch was reached", () => {
    const app = new App();
    app.setLayer("buildings", false);
    expect(app.state.layers).toMatchObject({ buildings: false, bridges: false, piers: false, features: false, trees: true });
    app.setLayer("buildings", true);
    expect(app.state.layers).toMatchObject({ buildings: true, bridges: true, piers: true, features: true });
  });
  it("tells each layer that moved, once, so the structures redraw", () => {
    const app = new App();
    const heard: string[] = [];
    app.on("layer", ({ layer, on }) => heard.push(`${layer} ${on}`));
    app.setLayer("buildings", false);
    expect(heard).toEqual(["buildings false", "bridges false", "piers false", "features false"]);
  });
  it("leaves the trees alone, and the bridges' own switch (the URL's ?bridges=0) as it was", () => {
    const app = new App();
    app.setLayer("trees", false);
    expect(app.state.layers).toMatchObject({ trees: false, buildings: true, bridges: true });
    app.setLayer("bridges", false);
    expect(app.state.layers).toMatchObject({ buildings: true, bridges: false });
  });
});

describe("a request that fails", () => {
  const seen = (app: App) => { const lines: string[] = []; app.on("status", (s) => lines.push(s.text)); return lines; };
  const refused = () => new TypeError("Failed to fetch");
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it("is recognised whatever the browser calls it", () => {
    for (const m of ["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource.", "GET /me: no answer in 8 s"]) expect(isNetworkFailure(new TypeError(m))).toBe(true);
    expect(isNetworkFailure(new Error("GET /submissions: 500 boom"))).toBe(false);
    expect(isNetworkFailure("Failed to fetch")).toBe(false);
  });

  it("says nothing about work nobody asked for, however long the server stays away", () => {
    vi.useFakeTimers(); vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {});
    const app = new App(); const lines = seen(app);
    for (let t = 0; t < 120_000; t += 3_000) {
      for (const what of ["Refreshing the proposals", "The live channel", "Photos", "What is there", "Connecting to the votes API"]) app.report(refused(), what);
      vi.advanceTimersByTime(3_000);
    }
    expect(lines).toEqual([]);
  });

  it("tells what the visitor did that could not be sent, goes by itself when the server answers, and never says Offline", () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {});
    const app = new App(); const lines = seen(app);
    app.report(refused(), "Saving the proposal");
    app.report(refused(), "Refreshing the proposals");
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toMatch(/offline|fetch/i);
    app.requestAnswered();
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe("");
  });

  it("leaves another line alone when the server comes back", () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {});
    const app = new App(); const lines = seen(app);
    app.report(refused(), "Voting together");
    app.status("Saved with your +");
    app.requestAnswered();
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe("Saved with your +");
  });

  it("is worded for people when it was something they just did", () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {});
    const app = new App(); const lines = seen(app);
    app.report(refused(), "Saving the proposal");
    app.report(refused(), "Voting together");
    app.report(refused(), "Signing in");
    expect(lines[0]).toMatch(/proposal.*kept.*saved when the server is back/i);
    expect(lines[1]).toMatch(/vote.*try again/i);
    expect(lines[2]).toMatch(/sign.*try again/i);
    expect(lines.join(" ")).not.toMatch(/fetch/i);
  });

  it("says what happened to an Undo or a Redo that could not be sent, never the browser's words (Eric, 11/21: \"redo, failed to fetch\")", () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {});
    const app = new App(); const lines = seen(app);
    app.report(refused(), "Undoing");
    app.report(refused(), "Redoing");
    expect(lines[0]).toMatch(/undo.*not.*try again/i);
    expect(lines[1]).toMatch(/redo.*not.*try again/i);
    expect(lines.join(" ")).not.toMatch(/fetch|Redoing:|Undoing:/);
  });

  it("says nothing when the server answers work nobody asked for with an error (Eric, 11/22: \"on coupe l'affichage des erreurs\"); the console and the state keep it", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {});
    const app = new App(); const lines = seen(app);
    app.report(new HttpError("GET /submissions", 500, "Internal Server Error"), "Refreshing the proposals");
    app.report(new HttpError("GET /submissions", 429, "too many requests"), "Refreshing the proposals");
    app.report(new HttpError("GET /me", 503, "busy"), "Connecting to the votes API");
    app.report(new Error("GET /submissions does not match its schema: 3.shape: Invalid enum value"), "Refreshing the proposals");
    expect(lines).toEqual([]);
    expect(app.state.error).toBe("Refreshing the proposals: GET /submissions does not match its schema: 3.shape: Invalid enum value");
    expect(warn).toHaveBeenCalledTimes(4);
  });

  it("still says the server's error to something the visitor did", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const app = new App(); const lines = seen(app);
    app.report(new HttpError("POST /submissions/p1/vote", 500, "boom"), "Voting");
    expect(lines).toEqual(["Voting: POST /submissions/p1/vote: 500 boom"]);
  });

  it("still reports an error of the page's own in the background, as before", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const app = new App(); const lines = seen(app);
    app.report(new Error("the top map cannot be chosen"), "Choosing the top map");
    expect(lines).toEqual(["Choosing the top map: the top map cannot be chosen"]);
  });

  it("is tried again after 3, 6, 12 then every 15 s", () => {
    expect([0, 1, 2, 3, 4, 9].map((n) => retryDelayMs(n))).toEqual([3_000, 3_000, 6_000, 12_000, 15_000, 15_000]);
  });
});
