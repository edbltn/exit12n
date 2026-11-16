import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./05-keep-the-app-state";
import { LOADING_LINE, MAP_WAIT_MS, holdTheMapBack, sayWhatIsMissing } from "./46-reveal-the-map";

const never = () => new Promise<void>(() => {});
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("holdTheMapBack", () => {
  it("waits for every part, not for a timer", async () => {
    const curtain = holdTheMapBack(new App(), null);
    let doneA!: () => void, doneB!: () => void;
    const a = new Promise<void>((r) => { doneA = r; }), b = new Promise<void>((r) => { doneB = r; });
    let result: unknown = null;
    void curtain.waitFor({ a, b }).then((m) => { result = m; });
    doneA();
    await vi.advanceTimersByTimeAsync(MAP_WAIT_MS - 1000); // nine seconds on, one part still out
    expect(result).toBeNull();
    doneB();
    await vi.advanceTimersByTimeAsync(0);
    expect(result).toEqual({ failed: [], late: [] });
  });

  it("shows the map with what it has after the cap, naming what was late", async () => {
    const curtain = holdTheMapBack(new App(), null);
    let result: { failed: string[]; late: string[] } | null = null;
    void curtain.waitFor({ textures: never(), streets: Promise.resolve() }).then((m) => { result = m; });
    await vi.advanceTimersByTimeAsync(MAP_WAIT_MS);
    expect(result).toEqual({ failed: [], late: ["textures"] });
  });

  it("a part that fails does not hold the map and is named", async () => {
    const curtain = holdTheMapBack(new App(), null);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const m = await curtain.waitFor({ textures: Promise.reject(new Error("404")), streets: Promise.resolve() });
    expect(m).toEqual({ failed: ["textures"], late: [] });
  });

  // The review of 2026-11-16: a step could hold the reveal, and the one that did held it for the controls, which wait
  // for the votes API. A sleeping API left the page blank until the cap, then "Part of the map is still loading…".
  it("waits for the parts of the map and for nothing else: no step can hold the reveal", async () => {
    const curtain = holdTheMapBack(new App(), null);
    expect(Object.keys(curtain).sort()).toEqual(["show", "shown", "waitFor"]);
    let result: unknown = null;
    void curtain.waitFor({ ground: Promise.resolve() }).then((m) => { result = m; });
    await vi.advanceTimersByTimeAsync(0);
    expect(result).toEqual({ failed: [], late: [] }); // the map's parts are in: nothing else is waited for, and nothing is called late
  });

  it("says Loading the map… again when a step clears the status before the map shows", async () => {
    const app = new App();
    const seen: string[] = [];
    const curtain = holdTheMapBack(app, null);
    app.on("status", (s) => seen.push(s.text));
    app.status("Connecting to the votes API…", "busy");
    app.clearStatus();
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.at(-1)).toBe(LOADING_LINE);
    curtain.show();
    app.clearStatus();
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.at(-1)).toBe("");
  });
});

describe("sayWhatIsMissing", () => {
  it("says nothing when all of it is in, and one line otherwise", () => {
    expect(sayWhatIsMissing({ failed: [], late: [] })).toBeNull();
    expect(sayWhatIsMissing({ failed: [], late: ["a"] })).toBe("Part of the map is still loading…");
    expect(sayWhatIsMissing({ failed: ["a"], late: ["b"] })).toBe("Part of the map did not load.");
  });
});
