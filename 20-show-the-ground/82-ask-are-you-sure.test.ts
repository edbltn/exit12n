// The are-you-sure pop-up (Eric, 2026-11-21: "it should have shown it on an are you sure pop-up where the buttons were
// wide enough to show the text"). The node test environment has no DOM, so the page's document is a small fake that
// keeps what the pop-up sets on it: attributes, listeners, focus, who is mounted.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { askAreYouSure, type SureDoc, type SureEl } from "./82-ask-are-you-sure";

type Handler = (ev: Record<string, unknown>) => void;
class FakeEl implements SureEl {
  id = ""; className = ""; textContent = ""; type = ""; connected = false;
  attrs = new Map<string, string>(); kids: FakeEl[] = []; handlers = new Map<string, Handler[]>(); styles = new Map<string, string>();
  constructor(readonly tag: string, private readonly doc: FakeDoc) {}
  get isConnected(): boolean { return this.connected; }
  setAttribute(k: string, v: string): void { this.attrs.set(k, v); }
  append(...k: FakeEl[]): void { for (const c of k) { this.kids.push(c); if (this.connected) c.mount(); } }
  appendChild(c: FakeEl): FakeEl { this.append(c); return c; }
  mount(): void { this.connected = true; for (const c of this.kids) c.mount(); }
  remove(): void { this.connected = false; this.doc.body.kids = this.doc.body.kids.filter((k) => k !== this); for (const c of this.kids) c.connected = false; }
  addEventListener(t: string, h: Handler): void { this.handlers.set(t, [...(this.handlers.get(t) ?? []), h]); }
  removeEventListener(t: string, h: Handler): void { this.handlers.set(t, (this.handlers.get(t) ?? []).filter((x) => x !== h)); }
  focus(): void { this.doc.activeElement = this; }
  style = { setProperty: (k: string, v: string) => void this.styles.set(k, v) };
  fire(t: string, ev: Record<string, unknown> = {}): { defaultPrevented: boolean } {
    const e = { target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...ev };
    for (const h of [...(this.handlers.get(t) ?? [])]) h(e);
    return e;
  }
  find(id: string): FakeEl | undefined { return this.id === id ? this : this.kids.map((k) => k.find(id)).find(Boolean); }
}
class FakeDoc implements SureDoc {
  body = new FakeEl("body", this); activeElement: FakeEl | null = null; handlers = new Map<string, Handler[]>();
  constructor() { this.body.connected = true; }
  createElement(tag: string): FakeEl { return new FakeEl(tag, this); }
  querySelector(): null { return null; }
  addEventListener(t: string, h: Handler): void { this.handlers.set(t, [...(this.handlers.get(t) ?? []), h]); }
  removeEventListener(t: string, h: Handler): void { this.handlers.set(t, (this.handlers.get(t) ?? []).filter((x) => x !== h)); }
  key(key: string, extra: Record<string, unknown> = {}): { defaultPrevented: boolean } {
    const e = { key, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...extra };
    for (const h of [...(this.handlers.get("keydown") ?? [])]) h(e);
    return e;
  }
  get open(): FakeEl | undefined { return this.body.find("sure-backdrop"); }
}
const WORDS = { question: "Remove your vote?", line: "The object you placed is hidden with it. Undo brings it back for 5 seconds.", yes: "Remove", no: "Keep" };
const ask = (doc: FakeDoc, w = WORDS) => askAreYouSure(w, doc);
const el = (doc: FakeDoc, id: string): FakeEl => { const e = doc.body.find(id); expect(e, id).toBeTruthy(); return e as FakeEl; };

describe("the pop-up's markup and roles", () => {
  it("is the page's own dialog (no window.confirm): an alertdialog labelled by its question and described by its line, over a backdrop on the body", () => {
    const doc = new FakeDoc(); void ask(doc);
    const dlg = el(doc, "sure");
    expect(dlg.attrs.get("role")).toBe("alertdialog");
    expect(dlg.attrs.get("aria-modal")).toBe("true");
    expect(dlg.attrs.get("aria-labelledby")).toBe("sure-question");
    expect(dlg.attrs.get("aria-describedby")).toBe("sure-line");
    expect(el(doc, "sure-question").textContent).toBe("Remove your vote?");
    expect(el(doc, "sure-line").textContent).toBe(WORDS.line);
    expect(doc.body.kids).toContain(doc.open);
    expect(readFileSync(new URL("./82-ask-are-you-sure.ts", import.meta.url), "utf8").replace(/\/\/.*|\/\*[\s\S]*?\*\//g, "")).not.toMatch(/\bconfirm\(|\balert\(/);
  });
  it("has two worded buttons: Keep, then Remove (the action, in the accent); both plain buttons that submit nothing", () => {
    const doc = new FakeDoc(); void ask(doc);
    const no = el(doc, "sure-no"), yes = el(doc, "sure-yes");
    expect([no.textContent, yes.textContent]).toEqual(["Keep", "Remove"]);
    expect([no.type, yes.type]).toEqual(["button", "button"]);
    expect(yes.className).toContain("primary");
    expect(no.className).not.toContain("primary");
    const row = el(doc, "sure-actions");
    expect(row.kids).toEqual([no, yes]);
  });
  it("takes the words it is given (any other are-you-sure moment)", () => {
    const doc = new FakeDoc(); void ask(doc, { question: "Delete it?", line: "It cannot come back.", yes: "Delete", no: "Cancel" });
    expect(el(doc, "sure-question").textContent).toBe("Delete it?");
    expect([el(doc, "sure-no").textContent, el(doc, "sure-yes").textContent]).toEqual(["Cancel", "Delete"]);
  });
});

describe("the buttons are not the square icon buttons", () => {
  const panes = readFileSync(new URL("./79-style-the-panes.css", import.meta.url), "utf8");
  const page = readFileSync(new URL("./90-style-the-page.css", import.meta.url), "utf8");
  const rules = (css: string, sel: string): string => [...css.matchAll(/^(\s*)([^{}\n]+?) \{([^}]*)\}/gm)].filter((m) => m[2]?.trim() === sel).map((m) => m[3] ?? "").join(" ");
  it("sit in no .pane-vote or .pane-actions (whose .btn the proposal view makes the bar's square), and are not .btn", () => {
    const doc = new FakeDoc(); void ask(doc);
    for (const id of ["sure-no", "sure-yes"]) expect(el(doc, id).className, id).not.toMatch(/\bbtn\b|icon-btn|pane-/);
    expect(el(doc, "sure-actions").className).not.toMatch(/pane-actions|pane-vote/);
  });
  it("are as high as the bar's button and as wide as their word and padding, in a row that shares the dialog at 320 px", () => {
    const b = rules(page, ".sure-actions .textbtn");
    expect(b).toMatch(/height:\s*var\(--bar-square/);
    expect(b).toMatch(/min-width:\s*max-content/);
    expect(b).toMatch(/padding:\s*0 var\(--space-[34]\)/);
    expect(b).not.toMatch(/(^|[;\s])width:\s*var\(--bar-square\)/);
    expect(rules(page, ".sure-actions")).toMatch(/display:\s*flex/);
    expect(rules(page, ".sure")).toMatch(/width:\s*min\(\d+px,\s*100%/);
    expect(panes).not.toContain("sure");
  });
  it("shows above the sheet and the toolbar, centred over the map, dimmed behind", () => {
    const back = rules(page, ".sure-backdrop");
    expect(back).toContain("position: fixed");
    expect(back).toMatch(/inset:\s*0/);
    expect(back).toMatch(/z-index:\s*calc\(var\(--z-modal\)/);
    expect(back).toMatch(/align-items:\s*center/);
    expect(back).toMatch(/justify-content:\s*center/);
    expect(back).toMatch(/background:\s*color-mix/);
  });
});

describe("the answers", () => {
  it("Remove resolves true and takes the pop-up away", async () => {
    const doc = new FakeDoc(); const p = ask(doc);
    el(doc, "sure-yes").fire("click");
    expect(await p).toBe(true);
    expect(doc.open).toBeUndefined();
  });
  it("Keep resolves false", async () => {
    const doc = new FakeDoc(); const p = ask(doc);
    el(doc, "sure-no").fire("click");
    expect(await p).toBe(false);
    expect(doc.open).toBeUndefined();
  });
  it("Escape means Keep, and is taken from the page (not passed on to it)", async () => {
    const doc = new FakeDoc(); const p = ask(doc);
    const e = doc.key("Escape");
    expect(await p).toBe(false);
    expect(e.defaultPrevented).toBe(true);
    expect(doc.open).toBeUndefined();
  });
  it("a tap on the backdrop means Keep; a tap inside the dialog does not", async () => {
    const doc = new FakeDoc(); const p = ask(doc);
    const back = doc.open as FakeEl;
    el(doc, "sure").fire("click");                 // the dialog's own: it bubbles to the backdrop with target = the dialog
    back.fire("click", { target: el(doc, "sure") });
    expect(doc.open).toBeTruthy();
    back.fire("click", { target: back });
    expect(await p).toBe(false);
    expect(doc.open).toBeUndefined();
  });
  it("answers once, and stops listening to the page's keys", async () => {
    const doc = new FakeDoc(); const p = ask(doc);
    el(doc, "sure-yes").fire("click"); await p;
    expect(doc.handlers.get("keydown") ?? []).toEqual([]);
    expect(doc.key("Escape").defaultPrevented).toBe(false);
  });
  it("a second question while one is open gets that one's answer, and a second pop-up is not mounted", async () => {
    const doc = new FakeDoc(); const a = ask(doc); const b = ask(doc);
    expect(doc.body.kids.filter((k) => k.id === "sure-backdrop")).toHaveLength(1);
    el(doc, "sure-yes").fire("click");
    expect([await a, await b]).toEqual([true, true]);
  });
});

describe("focus", () => {
  it("moves to Keep, the safe answer, and returns to where it was after either answer", async () => {
    for (const answer of ["sure-no", "sure-yes"]) {
      const doc = new FakeDoc(); const plus = doc.createElement("button"); doc.body.appendChild(plus); plus.focus();
      const p = ask(doc);
      expect(doc.activeElement).toBe(el(doc, "sure-no"));
      el(doc, answer).fire("click"); await p;
      expect(doc.activeElement, answer).toBe(plus);
    }
  });
  it("returns after Escape and after a tap on the backdrop too", async () => {
    const doc = new FakeDoc(); const plus = doc.createElement("button"); doc.body.appendChild(plus); plus.focus();
    const p = ask(doc); doc.key("Escape"); await p;
    expect(doc.activeElement).toBe(plus);
    plus.focus(); const q = ask(doc); (doc.open as FakeEl).fire("click", { target: doc.open }); await q;
    expect(doc.activeElement).toBe(plus);
  });
  it("does not focus an element the page has since taken away", async () => {
    const doc = new FakeDoc(); const plus = doc.createElement("button"); doc.body.appendChild(plus); plus.focus();
    const p = ask(doc); plus.remove(); el(doc, "sure-no").fire("click"); await p;
    expect(doc.activeElement).not.toBe(plus);
  });
  it("keeps Tab between its two buttons", () => {
    const doc = new FakeDoc(); void ask(doc);
    const no = el(doc, "sure-no"), yes = el(doc, "sure-yes");
    const t = doc.key("Tab"); expect(t.defaultPrevented).toBe(true); expect(doc.activeElement).toBe(yes);
    doc.key("Tab"); expect(doc.activeElement).toBe(no);
    doc.key("Tab", { shiftKey: true }); expect(doc.activeElement).toBe(yes);
  });
});
