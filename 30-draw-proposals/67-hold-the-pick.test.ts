import { describe, expect, it } from "vitest";
import { holdThePick } from "./67-hold-the-pick";

const store = (): Storage => { const m = new Map<string, string>(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k), clear: () => m.clear(), key: () => null, get length() { return m.size; } }; };

describe("holdThePick", () => {
  it("keeps the proposal drawn, also for a page that reads the same session storage after a reload", () => {
    const s = store(), a = holdThePick(s);
    expect(a.get()).toBeNull();
    a.set("tree");
    expect(a.get()).toBe("tree");
    expect(holdThePick(s).get()).toBe("tree");
    a.set(null);
    expect(holdThePick(s).get()).toBeNull();
  });
  it("keeps it in memory where there is no storage, and ignores a value that is not a proposal id", () => {
    const a = holdThePick(null); a.set("bench"); expect(a.get()).toBe("bench");
    const s = store(); s.setItem("exit12n-held-vote-pick", "{\"x\":1}");
    expect(holdThePick(s).get()).toBeNull();
  });
});
