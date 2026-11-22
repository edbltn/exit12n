import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GRAB, POINTER, chosenWay, modeButtonsHtml, pressWay } from "./66-choose-how-to-select";

describe("which way of selecting is chosen (Eric, 2026-11-21: grab is select and move, the pointer is select several)", () => {
  it("is grab while the Select tool is in hand and several is off", () => {
    expect(chosenWay({ mode: "select", groupMode: false })).toBe("grab");
  });
  it("is the pointer while several is on", () => {
    expect(chosenWay({ mode: "select", groupMode: true })).toBe("pointer");
  });
  it("is neither while another tool is armed: Add, or a path", () => {
    expect(chosenWay({ mode: "place", groupMode: false })).toBeNull();
    expect(chosenWay({ mode: "path", groupMode: false })).toBeNull();
  });
});

describe("pressing one of the pair", () => {
  const make = (mode: string, groupMode: boolean) => {
    const calls: string[] = [];
    return { calls, state: { mode, groupMode }, tools: { setMode: (m: string) => calls.push(`mode ${m}`), setGroupMode: (on: boolean) => calls.push(`several ${on}`) } };
  };
  it("takes the Select tool and leaves select several, for grab", () => {
    const t = make("select", true);
    pressWay("grab", t.state, t.tools);
    expect(t.calls).toEqual(["several false"]);
    const u = make("place", false);
    pressWay("grab", u.state, u.tools);
    expect(u.calls).toEqual(["mode select"]);
  });
  it("takes the Select tool first, then turns several on, for the pointer (with Add armed a tap would place)", () => {
    const t = make("place", false);
    pressWay("pointer", t.state, t.tools);
    expect(t.calls).toEqual(["mode select", "several true"]);
  });
  it("puts the pointer back to grab when it is pressed again", () => {
    const t = make("select", true);
    pressWay("pointer", t.state, t.tools);
    expect(t.calls).toEqual(["several false"]);
  });
  it("does nothing when grab is pressed while it is chosen", () => {
    const t = make("select", false);
    pressWay("grab", t.state, t.tools);
    expect(t.calls).toEqual([]);
  });
});

describe("the pair's buttons", () => {
  it("keeps the tools' own ids (tool-select, dock-select-several), says which is pressed, and carries an icon, not words", () => {
    const html = modeButtonsHtml({ mode: "select", groupMode: true });
    expect(html.grab).toContain('id="tool-select"');
    expect(html.grab).toContain('aria-pressed="false"');
    expect(html.grab).toContain(GRAB);
    expect(html.pointer).toContain('id="dock-select-several"');
    expect(html.pointer).toContain('data-select-several');
    expect(html.pointer).toContain('aria-pressed="true"');
    expect(html.pointer).toContain(POINTER);
    expect(html.grab).toContain('aria-label="Select and move"');
    expect(html.pointer).toContain('aria-label="Select several"');
    expect(html.grab.replace(/<svg[\s\S]*?<\/svg>/g, "")).not.toMatch(/>[A-Za-z]/);
  });
  it("shows neither pressed while another tool is armed", () => {
    const html = modeButtonsHtml({ mode: "place", groupMode: false });
    expect(html.grab).toContain('aria-pressed="false"');
    expect(html.pointer).toContain('aria-pressed="false"');
  });
});

describe("the pair's pressed look is the bar's, with no accent on it (Eric, 2026-11-21: an orange highlight on the button when several is on)", () => {
  const css = readFileSync(join(__dirname, "90-style-the-page.css"), "utf8");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: (m[1] ?? "").replace(/\/\*[\s\S]*?\*\//g, "").trim(), body: m[2] ?? "" }));

  it("fills grab, the pointer and the microphone alike when pressed, in one rule", () => {
    const rule = rules.find((r) => /#tool-select/.test(r.selector) && /#dock-select-several/.test(r.selector) && /#voice-mic/.test(r.selector) && /\[aria-pressed="true"\]/.test(r.selector) && !/:hover/.test(r.selector));   // (the hover rule names the pressed state only to leave it alone)
    expect(rule?.body).toContain("background: var(--ink-strong)");
    expect(rule?.body).toContain("color: var(--paper)");
  });
  it("paints the accent bar on the pointer only inside the menu's rows, never on the bar's button", () => {
    const leaks = rules
      .filter((r) => /box-shadow:\s*inset[^;]*var\(--accent\)/.test(r.body))
      .flatMap((r) => r.selector.split(",").map((s) => s.trim()))
      .filter((s) => /#dock-select-several/.test(s) && !/#more-actions/.test(s));
    expect(leaks).toEqual([]);
  });
});
