import { describe, expect, it } from "vitest";
import { TIP_KEY, cameraTipLines, keepTipDismissed, tipDismissed, tipOnLoad, tipStorage } from "./75-explain-the-camera";

/** A Map-backed Storage, and one that throws on every call (a private window, blocked site data). */
function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return { get length() { return m.size; }, clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) };
}
const throwing = new Proxy({} as Storage, { get() { throw new DOMException("denied", "SecurityError"); } });

describe("the camera's tip", () => {
  it("names the mouse's gestures, the double-click held among them", () => {
    const { gestures, selection } = cameraTipLines(false, false);
    expect(gestures).toBe("Drag to pan · Right-drag to rotate · Scroll to zoom · Double-click and hold to rotate");
    expect(selection).toBeNull();
  });
  it("adds how to turn the selection when there is one", () => {
    expect(cameraTipLines(false, true).selection).toBe("The box's knob turns it");
  });
  it("gives fingers their own gestures", () => {
    expect(cameraTipLines(true, false).gestures).toContain("Two fingers twist to rotate");
    expect(cameraTipLines(true, false).gestures).not.toContain("Right-drag");
  });
  it("opens on every load on a desk until dismissed for good, never under ?tip=0, never by itself on a phone", () => {
    expect(tipOnLoad(false, false)).toBe(true);
    expect(tipOnLoad(false, true)).toBe(false);
    expect(tipOnLoad(true, false)).toBe(false);
    expect(tipOnLoad(false, false, true)).toBe(false);
  });
  it("keeps the box's state: ticked stays dismissed across loads, unticked clears it", () => {
    const s = memoryStorage();
    expect(tipDismissed(s)).toBe(false);
    keepTipDismissed(s, true);
    expect(s.getItem(TIP_KEY)).toBe("1");
    expect(tipDismissed(s)).toBe(true);
    keepTipDismissed(s, false);
    expect(tipDismissed(s)).toBe(false);
  });
  it("survives a storage that throws: not dismissed, writes dropped", () => {
    expect(tipStorage(() => { throw new DOMException("denied", "SecurityError"); })).toBeNull();
    expect(tipDismissed(null)).toBe(false);
    expect(tipDismissed(throwing)).toBe(false);
    expect(() => keepTipDismissed(throwing, true)).not.toThrow();
    expect(() => keepTipDismissed(null, true)).not.toThrow();
  });
});

describe("the tip names Shift where Shift turns the view", () => {
  it("says Right-drag or Shift-drag where Shift is free (Riverside), and Right-drag alone where a Shift-drag draws a box (Exit 12N)", () => {
    expect(cameraTipLines(false, false, true).gestures).toContain("Right-drag or Shift-drag to rotate");
    expect(cameraTipLines(false, false, false).gestures).toContain("Right-drag to rotate");
    expect(cameraTipLines(false, false, false).gestures).not.toContain("Shift");
    expect(cameraTipLines(false, false).gestures).not.toContain("Shift");   // unsaid, Shift is not free
    expect(cameraTipLines(true, false, true).gestures).not.toContain("Shift");  // fingers have no Shift
  });
});

describe("How to move the view as a view of the window, in the panes' one system (Eric, 2026-11-21)", () => {
  it("lists each gesture as a value row (what it does, then how), then the switch that keeps the tip away", async () => {
    const { cameraTipViewHtml, cameraTipLines } = await import("./75-explain-the-camera");
    const { paneFaults } = await import("./78-build-a-pane");
    const html = cameraTipViewHtml(cameraTipLines(false, true), true);
    expect(paneFaults(html)).toEqual([]);
    expect([...html.matchAll(/<span class="key">([^<]*)<\/span><span class="val"[^>]*>([^<]*)<\/span>/g)].map((m) => `${m[1]}: ${m[2]}`)).toEqual(["Pan: Drag", "Rotate: Right-drag", "Zoom: Scroll", "Rotate: Double-click and hold"]);
    expect(html).toMatch(/<p class="pane-hint" id="camera-tip-selection">The box&#39;s knob turns it<\/p>/);
    expect(html).toMatch(/<label class="pane-row" data-kind="switch"><input type="checkbox" id="camera-tip-forever" checked>/);
    expect(html).toContain("Don&#39;t show this again");
    const touch = cameraTipViewHtml(cameraTipLines(true, false), false);
    expect([...touch.matchAll(/<span class="key">([^<]*)<\/span><span class="val"[^>]*>([^<]*)<\/span>/g)].map((m) => `${m[1]}: ${m[2]}`)).toEqual(["Pan: Drag", "Rotate: Two fingers twist", "Zoom: Pinch"]);
    expect(touch).not.toContain("camera-tip-selection");
    expect(touch).not.toMatch(/id="camera-tip-forever" checked/);
    expect(html).not.toMatch(/<h2|class="close"/);
  });
});
