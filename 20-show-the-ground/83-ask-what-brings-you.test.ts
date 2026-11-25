import { describe, expect, it } from "vitest";
import { answerKey, choicesHtml, keepAnswer, readAnswer, shouldAsk, syncWithServer, toggled } from "./83-ask-what-brings-you";

const memory = (kept: Record<string, string> = {}) => {
  const m = new Map(Object.entries(kept));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); }, raw: m };
};

describe("the answer on this device", () => {
  it("is each site's own", () => {
    expect(answerKey("")).toBe("exit12n.what-brings-you.exit12n");
    expect(answerKey("riverside-85-120")).toBe("exit12n.what-brings-you.riverside-85-120");
  });
  it("is nothing until answered; picked groups are kept; a skip is kept as no group (Didn't say)", () => {
    const s = memory();
    expect(readAnswer(s, "")).toBeNull();
    keepAnswer(s, "", ["bike", "walk"]);
    expect(readAnswer(s, "")).toEqual(["walk", "bike"]);
    keepAnswer(s, "", []);
    expect(readAnswer(s, "")).toEqual([]);
    expect(readAnswer(s, "riverside-85-120")).toBeNull();
  });
  it("reads a damaged or foreign value as not answered, and a storage that throws as not answered", () => {
    expect(readAnswer(memory({ [answerKey("")]: "{bad" }), "")).toBeNull();
    expect(readAnswer(memory({ [answerKey("")]: JSON.stringify(["walk", "x"]) }), "")).toEqual(["walk"]);
    const off = { getItem: () => { throw new Error("off"); }, setItem: () => { throw new Error("off"); }, removeItem: () => undefined };
    expect(readAnswer(off, "")).toBeNull();
    expect(() => keepAnswer(off, "", ["walk"])).not.toThrow();
  });
});

describe("shouldAsk", () => {
  const fresh = { answered: false, params: new URLSearchParams() };
  it("asks a first visit once, never again on this device", () => {
    expect(shouldAsk(fresh)).toBe(true);
    expect(shouldAsk({ ...fresh, answered: true })).toBe(false);
  });
  it("waits for the next visit on a shared link to a proposal, and keeps away on a check's address (?tip=0 or ?ask=0)", () => {
    expect(shouldAsk({ ...fresh, params: new URLSearchParams("p=s-1") })).toBe(false);
    expect(shouldAsk({ ...fresh, params: new URLSearchParams("tip=0") })).toBe(false);
    expect(shouldAsk({ ...fresh, params: new URLSearchParams("ask=0") })).toBe(false);
    expect(shouldAsk({ ...fresh, params: new URLSearchParams("ask=1&tip=0") })).toBe(true); // a check of the question itself
  });
});

describe("picking", () => {
  it("takes more than one, and a second tap takes one back", () => {
    let picked: string[] = [];
    picked = toggled(picked, "sit");
    picked = toggled(picked, "walk");
    expect(picked).toEqual(["walk", "sit"]);
    expect(toggled(picked, "sit")).toEqual(["walk"]);
  });
  it("draws nine choices as pressed-or-not buttons, Continue, and Skip for now as a quiet link", () => {
    const html = choicesHtml(["bike"], true);
    expect(html.match(/class="wby-choice"/g)?.length).toBe(9);
    expect(html).toContain('data-group="bike" aria-pressed="true"');
    expect(html).toContain('data-group="walk" aria-pressed="false"');
    expect(html).toContain('id="wby-skip"');
    expect(html).toContain("Skip for now");
    expect(html).toContain("I&#39;m here with kids, or I&#39;m a kid");
    expect(choicesHtml([], false)).not.toContain("Skip for now"); // changed later: Cancel, not skip
  });
});

describe("syncWithServer", () => {
  it("sends this device's answer when the server has none or another; takes the server's when this device has none", () => {
    expect(syncWithServer(["walk"], null)).toEqual({ send: ["walk"], take: null });
    expect(syncWithServer(["walk"], ["bike"])).toEqual({ send: ["walk"], take: null });
    expect(syncWithServer(["walk"], ["walk"])).toEqual({ send: null, take: null });
    expect(syncWithServer(null, ["bike"])).toEqual({ send: null, take: ["bike"] });
    expect(syncWithServer(null, null)).toEqual({ send: null, take: null });
    expect(syncWithServer([], null)).toEqual({ send: [], take: null }); // a skip is filed too: Didn't say
  });
});
