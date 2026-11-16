import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LAST_WORDS_MS, endTheListening, heardIn, joinWords } from "./38-gather-the-words";

const result = (transcript: string, isFinal = true, confidence?: number) => Object.assign([{ transcript, confidence }], { isFinal });

describe("the words one listening has heard so far", () => {
  it("are every result in order, the settled ones and the one still changing", () => {
    expect(heardIn([result("put a bench", true, 0.9), result(" by the steps", false)])).toEqual({ text: "put a bench by the steps", confidence: 0.9 });
  });
  it("are nothing before anything is heard", () => {
    expect(heardIn([])).toEqual({ text: "", confidence: null });
    expect(heardIn([result("  ", false)])).toEqual({ text: "", confidence: null });
  });
  it("take a result that repeats the one before with more words as the same words grown (Safari hands them on so)", () => {
    expect(heardIn([result("go to", true), result("Go to the hippo playground", true, 0.8)]).text).toBe("Go to the hippo playground");
    expect(heardIn([result("hide the trees"), result("hide the trees"), result("and the buildings")]).text).toBe("hide the trees and the buildings");
  });
  it("keep the confidence of the last settled result that gave one", () => {
    expect(heardIn([result("one", true, 0.4), result("two", true, 0.7), result("three", false, 0.1)]).confidence).toBe(0.7);
  });
});

describe("the words of a whole voice mode", () => {
  it("are what each listening heard, one after the other, as one line", () => {
    expect(joinWords("put a bench", "by the 96th Street steps")).toBe("put a bench by the 96th Street steps");
    expect(joinWords("", " hide the trees ")).toBe("hide the trees");
    expect(joinWords("hide the trees", "")).toBe("hide the trees");
    expect(joinWords("", "")).toBe("");
  });
});

// The review of 2026-11-16: after the arrow, a recognizer that had not ended in 1.5 s was dropped, not ended. A
// continuous one goes on listening then: the microphone stays open after voice mode has closed.
describe("a recognizer that is told to stop is made to end", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  /** A recognizer that takes stop() and never fires onend. */
  const deaf = () => ({ stop: vi.fn(), abort: vi.fn() });

  it("one that never ends is aborted when its time is up, and then treated as ended", () => {
    const r = deaf();
    let over = false;
    const treatAsEnded = vi.fn(() => { over = true; });
    endTheListening(r, () => over, treatAsEnded);
    expect(r.stop).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(LAST_WORDS_MS - 1);
    expect(r.abort).not.toHaveBeenCalled();
    expect(treatAsEnded).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(r.abort).toHaveBeenCalledTimes(1);
    expect(treatAsEnded).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10 * LAST_WORDS_MS);
    expect(r.abort).toHaveBeenCalledTimes(1);
  });
  it("one that ends by itself in time is left alone", () => {
    const r = deaf();
    let over = false;
    const treatAsEnded = vi.fn();
    endTheListening(r, () => over, treatAsEnded);
    vi.advanceTimersByTime(300);
    over = true; // its own onend came
    vi.advanceTimersByTime(LAST_WORDS_MS);
    expect(r.abort).not.toHaveBeenCalled();
    expect(treatAsEnded).not.toHaveBeenCalled();
  });
  it("one whose abort() ends it at once is not ended twice", () => {
    let over = false;
    const r = { stop: vi.fn(), abort: vi.fn(() => { over = true; }) };
    const treatAsEnded = vi.fn();
    endTheListening(r, () => over, treatAsEnded);
    vi.advanceTimersByTime(LAST_WORDS_MS);
    expect(r.abort).toHaveBeenCalledTimes(1);
    expect(treatAsEnded).not.toHaveBeenCalled();
  });
  it("a stop() or an abort() that throws (already ending, already gone) still ends it", () => {
    const r = { stop: vi.fn(() => { throw new Error("already ending"); }), abort: vi.fn(() => { throw new Error("gone"); }) };
    const treatAsEnded = vi.fn();
    expect(() => endTheListening(r, () => false, treatAsEnded)).not.toThrow();
    vi.advanceTimersByTime(LAST_WORDS_MS);
    expect(treatAsEnded).toHaveBeenCalledTimes(1);
  });
});
