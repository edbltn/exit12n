import { describe, expect, it } from "vitest";
import { heardIn, joinWords } from "./38-gather-the-words";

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
