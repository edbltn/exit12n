import { describe, expect, it } from "vitest";
import { PanelStack, addressOf, readTrail, writeTrail, backIn, canGoIn, closeIn, forwardIn, openIn, replaceIn, startTrail, type Trail, detentAfterDrag, insetOf, panelUp, panelTitle, sameView, viewOfAddress, defaultDetent, detentAfterLayoutChange, scrollToCarry, sheetSizes, type HistoryLike, type PanelView } from "./61-keep-the-panel";

/** A browser's session history in a few lines: entries with a state and a url, a position, popstate on back/forward. */
class FakeHistory implements HistoryLike {
  entries: { state: unknown; url: string }[];
  at = 0;
  onpop: (() => void) | null = null;
  constructor(url = "https://x.test/exit12n/") { this.entries = [{ state: null, url }]; }
  get state() { return this.entries[this.at]!.state; }
  get href() { return this.entries[this.at]!.url; }
  pushState(state: unknown, _t: string, url?: string) { this.entries.splice(this.at + 1); this.entries.push({ state, url: url ?? this.href }); this.at++; }
  replaceState(state: unknown, _t: string, url?: string) { this.entries[this.at] = { state, url: url ?? this.href }; }
  back() { if (this.at > 0) { this.at--; this.onpop?.(); } }
  forward() { if (this.at < this.entries.length - 1) { this.at++; this.onpop?.(); } }
  go(n: number) { const to = this.at + n; if (to < 0 || to > this.entries.length - 1 || n === 0) return; this.at = to; this.onpop?.(); }
}

const linkOf = (id: string) => (id.startsWith("thing:") ? null : `${id}-name`);
const idOf = (link: string) => link.replace(/-name$/, "");
const make = (url?: string) => {
  const h = new FakeHistory(url);
  const stack = new PanelStack(h, { href: () => h.href, linkOf, idOf });
  h.onpop = () => stack.pop();
  return { h, stack };
};
const P = (id: string): PanelView => ({ kind: "proposal", id });

describe("the address of each view", () => {
  const base = "https://x.test/exit12n/?view=viaduct&name=Ann";
  it("a proposal is ?p=, a joint ?j= with dots, the others ?panel=", () => {
    expect(addressOf(P("a1"), base, linkOf)).toBe("https://x.test/exit12n/?view=viaduct&name=Ann&p=a1-name");
    expect(addressOf({ kind: "joint", ids: ["a1", "b2"] }, base, linkOf)).toBe("https://x.test/exit12n/?view=viaduct&name=Ann&j=a1-name.b2-name");
    expect(addressOf({ kind: "top", phase: null }, base, linkOf)).toBe("https://x.test/exit12n/?view=viaduct&name=Ann&panel=top");
    expect(addressOf({ kind: "top", phase: 3 }, base, linkOf)).toBe("https://x.test/exit12n/?view=viaduct&name=Ann&panel=top&phase=3");
    expect(addressOf({ kind: "mine" }, base, linkOf)).toContain("panel=mine");
    expect(addressOf({ kind: "sign-in" }, base, linkOf)).toContain("panel=sign-in");
    expect(addressOf({ kind: "account" }, base, linkOf)).toContain("panel=account");
  });
  it("closed has no panel parameter, and the camera's ?view= is never touched", () => {
    expect(addressOf(null, `${base}&p=a1-name`, linkOf)).toBe(base);
    expect(addressOf({ kind: "mine" }, `${base}&p=a1-name&phase=2`, linkOf)).not.toMatch(/[?&]p=|phase=/);
    expect(addressOf({ kind: "mine" }, base, linkOf)).toContain("view=viaduct");
  });
  it("a here-today thing has no link of its own: the address is closed", () => {
    expect(addressOf(P("thing:tree-9"), `${base}&p=a1-name`, linkOf)).toBe(base);
  });
  it("reads each address back", () => {
    expect(viewOfAddress("?p=a1-name", idOf)).toEqual(P("a1"));
    expect(viewOfAddress("?j=a1-name.b2-name.c3-name", idOf)).toEqual({ kind: "joint", ids: ["a1", "b2", "c3"] });
    expect(viewOfAddress("?panel=top", idOf)).toEqual({ kind: "top", phase: null });
    expect(viewOfAddress("?panel=top&phase=4", idOf)).toEqual({ kind: "top", phase: 4 });
    expect(viewOfAddress("?panel=mine", idOf)).toEqual({ kind: "mine" });
    expect(viewOfAddress("?panel=hotspots&view=ramp", idOf)).toBeNull(); // an old link to the view that is gone lands on the map
    expect(viewOfAddress("?panel=sign-in", idOf)).toEqual({ kind: "sign-in" });
    expect(viewOfAddress("?panel=account", idOf)).toEqual({ kind: "account" });
    expect(viewOfAddress("?view=ramp", idOf)).toBeNull();
    expect(viewOfAddress("?panel=nonsense", idOf)).toBeNull();
    expect(viewOfAddress("?j=only-one", idOf)).toBeNull(); // a joint has two or more
  });
});

describe("views are the same when they show the same thing", () => {
  it("compares kind and content", () => {
    expect(sameView(P("a"), P("a"))).toBe(true);
    expect(sameView(P("a"), P("b"))).toBe(false);
    expect(sameView({ kind: "joint", ids: ["a", "b"] }, { kind: "joint", ids: ["a", "b"] })).toBe(true);
    expect(sameView({ kind: "joint", ids: ["a", "b"] }, { kind: "joint", ids: ["b", "a"] })).toBe(false);
    expect(sameView({ kind: "top", phase: null }, { kind: "top", phase: 2 })).toBe(false);
    expect(sameView(null, null)).toBe(true);
    expect(sameView(null, P("a"))).toBe(false);
    expect(sameView({ kind: "mine" }, { kind: "mine" })).toBe(true);
  });
});

describe("the panel's history is the browser's: one stack", () => {
  it("starts closed at index 0 with nothing to go back or forward to", () => {
    const { stack } = make();
    expect(stack.current()).toBeNull();
    expect(stack.canBack()).toBe(false);
    expect(stack.canForward()).toBe(false);
  });

  it("opening a view pushes an entry carrying its index and the view", () => {
    const { h, stack } = make();
    stack.open(P("a1"));
    expect(h.entries).toHaveLength(2);
    expect(h.state).toEqual({ x12: { idx: 1, view: P("a1") } });
    expect(h.href).toContain("p=a1-name");
    expect(stack.canBack()).toBe(true);
    expect(stack.canForward()).toBe(false);
  });

  it("‹ and › are history.back() and history.forward(): the browser's Back lands in the same place", () => {
    const { h, stack } = make();
    stack.open({ kind: "top", phase: null });
    stack.open(P("a1"));
    stack.open(P("b2"));
    stack.back();
    expect(stack.current()).toEqual(P("a1"));
    expect(h.at).toBe(2);
    expect(stack.canForward()).toBe(true);
    h.back(); // the browser's own Back button
    expect(stack.current()).toEqual({ kind: "top", phase: null });
    expect(stack.canBack()).toBe(true);
    h.back();
    expect(stack.current()).toBeNull();
    expect(stack.canBack()).toBe(false);
    stack.forward();
    expect(stack.current()).toEqual({ kind: "top", phase: null });
    h.forward();
    h.forward();
    expect(stack.current()).toEqual(P("b2"));
    expect(stack.canForward()).toBe(false);
  });

  it("opening after going back drops the forward entries", () => {
    const { stack } = make();
    stack.open(P("a1")); stack.open(P("b2")); stack.back();
    stack.open(P("c3"));
    expect(stack.canForward()).toBe(false);
    expect(stack.current()).toEqual(P("c3"));
  });

  it("opening the view already shown changes nothing", () => {
    const { h, stack } = make();
    stack.open(P("a1"));
    stack.open(P("a1"));
    expect(h.entries).toHaveLength(2);
  });

  it("push: false replaces the entry (a run of Shift-clicks is one step back)", () => {
    const { h, stack } = make();
    stack.open({ kind: "joint", ids: ["a", "b"] });
    stack.open({ kind: "joint", ids: ["a", "b", "c"] }, { push: false });
    expect(h.entries).toHaveLength(2);
    expect(stack.current()).toEqual({ kind: "joint", ids: ["a", "b", "c"] });
    expect(h.href).toContain("j=a-name.b-name.c-name");
    stack.back();
    expect(stack.current()).toBeNull();
  });

  it("null closes the panel as a step of its own", () => {
    const { stack } = make();
    stack.open(P("a1"));
    stack.open(null);
    expect(stack.current()).toBeNull();
    expect(stack.canBack()).toBe(true);
    stack.back();
    expect(stack.current()).toEqual(P("a1"));
  });

  it("tells its listeners about every change, however it came", () => {
    const { h, stack } = make();
    const seen: (PanelView | null)[] = [];
    stack.on((v) => seen.push(v));
    stack.open(P("a1")); stack.open(P("b2")); h.back(); stack.forward(); stack.open(null);
    expect(seen).toEqual([P("a1"), P("b2"), P("a1"), P("b2"), null]);
  });

  it("a page loaded on an address that names a view starts there at index 0, in place", () => {
    const { h, stack } = make("https://x.test/exit12n/?panel=mine");
    expect(stack.start()).toEqual({ kind: "mine" });
    expect(h.entries).toHaveLength(1);
    expect(h.state).toEqual({ x12: { idx: 0, view: { kind: "mine" } } });
    expect(stack.canBack()).toBe(false);
  });

  it("a reload on a later entry keeps its index, so ‹ still works and › does not pretend", () => {
    const { h, stack } = make();
    stack.open(P("a1")); stack.open(P("b2"));
    const again = new PanelStack(h, { href: () => h.href, linkOf, idOf });
    expect(again.start()).toEqual(P("b2"));
    expect(again.canBack()).toBe(true);
    expect(again.canForward()).toBe(false);
  });

  it("a thing's view (no address) still moves through the stack by its state", () => {
    const { stack } = make();
    stack.open(P("a1")); stack.open(P("thing:oak"));
    stack.back();
    expect(stack.current()).toEqual(P("a1"));
    stack.forward();
    expect(stack.current()).toEqual(P("thing:oak"));
  });
});

describe("a rename changes the slug", () => {
  it("resync rewrites the address in place, no new entry", () => {
    let slug = "name";
    const h = new FakeHistory();
    const stack = new PanelStack(h, { href: () => h.href, linkOf: (id) => `${id}-${slug}`, idOf });
    stack.open(P("a1"));
    slug = "renamed";
    stack.resync();
    expect(h.entries).toHaveLength(2);
    expect(h.href).toContain("p=a1-renamed");
    expect(h.state).toEqual({ x12: { idx: 1, view: P("a1") } });
  });
});

describe("the phone's detents", () => {
  it("a proposal or a joint peeks; the lists open", () => {
    expect(defaultDetent(P("a"), true)).toBe("peek");
    expect(defaultDetent({ kind: "joint", ids: ["a", "b"] }, true)).toBe("peek");
    expect(defaultDetent({ kind: "top", phase: null }, true)).toBe("open");
    expect(defaultDetent({ kind: "mine" }, true)).toBe("open");
    expect(defaultDetent(P("a"), false)).toBe("open");
  });
  it("a drag of the handle goes to the nearer detent; a flick decides; a tap toggles", () => {
    expect(detentAfterDrag("peek", -120, 600, 0)).toBe("open");
    expect(detentAfterDrag("peek", -10, 600, 0)).toBe("peek");
    expect(detentAfterDrag("open", 150, 600, 0)).toBe("peek");
    expect(detentAfterDrag("open", 20, 600, 0)).toBe("open");
    expect(detentAfterDrag("peek", -20, 600, -1.2)).toBe("open");
    expect(detentAfterDrag("open", 20, 600, 1.2)).toBe("peek");
    expect(detentAfterDrag("peek", 0, 600, 0, true)).toBe("open");
    expect(detentAfterDrag("open", 0, 600, 0, true)).toBe("peek");
  });
});

describe("what the panel covers of the map", () => {
  it("a desk: its width at the right; nothing below", () => {
    expect(insetOf({ phone: false, shown: true, detent: "open", panelWidth: 380, panelHeight: 700, viewHeight: 800, peekHeight: 150 })).toEqual({ left: 0, right: 380, bottom: 0 });
    // Exit 12N's window stands at the left, under its bar (Eric, 2026-11-21): what it covers is at the left
    expect(insetOf({ phone: false, shown: true, side: "left", detent: "open", panelWidth: 390, panelHeight: 700, viewHeight: 800, peekHeight: 150 })).toEqual({ left: 390, right: 0, bottom: 0 });
  });
  it("a phone: its height at the bottom, by detent", () => {
    expect(insetOf({ phone: true, shown: true, detent: "peek", panelWidth: 390, panelHeight: 150, viewHeight: 800, peekHeight: 150 })).toEqual({ left: 0, right: 0, bottom: 150 });
    expect(insetOf({ phone: true, shown: true, detent: "open", panelWidth: 390, panelHeight: 480, viewHeight: 800, peekHeight: 150 })).toEqual({ left: 0, right: 0, bottom: 480 });
  });
  it("closed covers nothing", () => {
    expect(insetOf({ phone: false, shown: false, detent: "open", panelWidth: 380, panelHeight: 0, viewHeight: 800, peekHeight: 150 })).toEqual({ left: 0, right: 0, bottom: 0 });
  });
});

describe("the title", () => {
  it("names each view", () => {
    expect(panelTitle({ kind: "top", phase: null }, null)).toBe("Top proposals");
    expect(panelTitle({ kind: "mine" }, null)).toBe("Mine");
    expect(panelTitle({ kind: "sign-in" }, null)).toBe("Sign in");
    expect(panelTitle({ kind: "account" }, null)).toBe("Account");
    expect(panelTitle({ kind: "joint", ids: ["a", "b", "c"] }, null)).toBe("3 selected");
    expect(panelTitle(P("a"), "Bench")).toBe("Bench");
    expect(panelTitle(P("a"), null)).toBe("Proposal");
    expect(panelTitle(null, null)).toBe("");
  });
});

describe("the menu is a view of the panel (Eric, 2026-11-20: \"More is itself a side panel\")", () => {
  const link = (id: string) => id, idOf = (l: string) => l;
  it("has its address, its title, and opens whole on a phone", () => {
    const menu: PanelView = { kind: "menu" };
    expect(new URL(addressOf(menu, "https://x.test/exit12n/?view=1", link)).search).toBe("?view=1&panel=menu");
    expect(viewOfAddress("?panel=menu", idOf)).toEqual(menu);
    expect(panelTitle(menu, null)).toBe("Menu");
    expect(defaultDetent(menu, true)).toBe("open");
    expect(sameView(menu, { kind: "menu" })).toBe(true);
  });
});

describe("× closes the window to the bare map, from every view (Eric, 2026-11-21: \"closing always reveals the map, not what was there before\")", () => {
  const start = (exists?: (v: PanelView) => boolean) => {
    const hist = new FakeHistory();
    const stack = new PanelStack(hist, { href: () => hist.href, linkOf: (id) => id, idOf: (l) => l, exists });
    hist.onpop = () => stack.pop();
    stack.start();
    return { hist, stack };
  };
  const menu: PanelView = { kind: "menu" }, top: PanelView = { kind: "top", phase: null };
  it("shows the bare map, whatever was open before, and Back brings the closed view back, then the one before it", () => {
    const { stack } = start();
    stack.open(menu); stack.open(top);
    stack.dismiss();
    expect(stack.current()).toBeNull();
    expect(stack.canForward()).toBe(false);
    stack.back();
    expect(stack.current()).toEqual(top);
    stack.back();
    expect(stack.current()).toEqual(menu);
    stack.forward();
    expect(stack.current()).toEqual(top);
    stack.forward();
    expect(stack.current()).toBeNull(); // the closed map is a state of the history too
    expect(stack.canForward()).toBe(false);
  });
  it("closing again from a bare map does nothing, and no view reopens by itself after the ×", () => {
    const { hist, stack } = start();
    stack.open(P("a1"));
    stack.dismiss();
    const at = hist.entries.length;
    stack.dismiss();
    expect(hist.entries).toHaveLength(at);
    expect(stack.current()).toBeNull();
  });
  it("a desk's first view, opened in the page's own entry, closes to the bare map too, and Back shows it again", () => {
    const { hist, stack } = start();
    stack.open(top, { push: false });
    stack.dismiss();
    expect(stack.current()).toBeNull();
    expect(hist.at).toBe(1);
    stack.back();
    expect(stack.current()).toEqual(top);
  });
  it("a × from a past state drops what was forward, as opening a view does", () => {
    const { stack } = start();
    stack.open(menu); stack.open(top); stack.back();
    stack.dismiss();
    expect(stack.current()).toBeNull();
    expect(stack.canForward()).toBe(false);
    stack.back();
    expect(stack.current()).toEqual(menu);
  });
  it("says what happened to whoever listens: an open, or a close", () => {
    const { stack } = start();
    const heard: string[] = [];
    stack.on((v, cause) => heard.push(`${v?.kind ?? "blank"}:${cause}`));
    stack.open(menu);
    stack.dismiss();
    stack.back();
    expect(heard).toEqual(["menu:open", "blank:open", "menu:pop"]);
  });
  it("the sign-in view that opens by itself on load is one entry; its × shows the map and Back brings it back", () => {
    const { hist, stack } = start();
    stack.open({ kind: "sign-in" }, { push: false });
    expect(stack.canBack()).toBe(false);
    stack.dismiss();
    expect(stack.current()).toBeNull();
    expect(hist.entries).toHaveLength(2);
    stack.back();
    expect(stack.current()).toEqual({ kind: "sign-in" });
  });
  it("Back and Forward skip a proposal that is gone, in the stack's own steps and in the browser's", () => {
    let gone = false;
    const { hist, stack } = start((v) => !(gone && v.kind === "proposal" && v.id === "b2"));
    stack.open(P("a1")); stack.open(P("b2")); stack.open(menu);
    gone = true;
    stack.back();
    expect(stack.current()).toEqual(P("a1"));
    stack.forward();
    expect(stack.current()).toEqual(menu);
    hist.back(); // the browser's own Back lands on the gone entry and goes on to the one before it
    expect(stack.current()).toEqual(P("a1"));
    expect(stack.index()).toBe(1);
  });
  it("the browser's Back with nothing but gone entries before it stays where it was", () => {
    let gone = false;
    const { hist, stack } = start((v) => !(gone && v.kind === "proposal"));
    stack.open(P("a1"), { push: false }); stack.open(menu);
    gone = true;
    hist.back();
    expect(stack.current()).toEqual(menu);
    expect(hist.at).toBe(1);
    expect(stack.canBack()).toBe(false);
  });
});

describe("the history as a list of visited states (Eric, 2026-11-21: \"closed\" is a state too)", () => {
  const A = P("a"), B = P("b"), C = P("c"), M: PanelView = { kind: "menu" };
  const all = () => true;
  const trail = (...views: (PanelView | null)[]): Trail => views.slice(1).reduce((t, v) => openIn(t, v), startTrail(views[0] ?? null));
  const shown = (t: Trail) => t.entries[t.at];

  it("starts with one state, nothing to go to either way", () => {
    const t = startTrail(null);
    expect(t).toEqual({ entries: [null], at: 0 });
    expect(canGoIn(t, -1, all)).toBe(false);
    expect(canGoIn(t, 1, all)).toBe(false);
  });
  it("opening a view replaces what is shown: one state shown at a time, none underneath", () => {
    const t = trail(null, M, A);
    expect(shown(t)).toEqual(A);
    expect(t.entries).toEqual([null, M, A]);
  });
  it("opening the view already shown changes nothing (two visits in a row are one)", () => {
    const t = trail(null, A);
    expect(openIn(t, A)).toBe(t);
    expect(openIn(t, P("a"))).toBe(t);
  });
  it("a × is the state closed, pushed; a × on the bare map is nothing", () => {
    const t = closeIn(trail(null, M, A));
    expect(t.entries).toEqual([null, M, A, null]);
    expect(shown(t)).toBeNull();
    expect(closeIn(t)).toBe(t);
  });
  it("Back goes to the state before, Forward the other way", () => {
    let t = closeIn(trail(null, M, A));
    t = backIn(t, all)!; expect(shown(t)).toEqual(A);
    t = backIn(t, all)!; expect(shown(t)).toEqual(M);
    t = forwardIn(t, all)!; expect(shown(t)).toEqual(A);
    t = forwardIn(t, all)!; expect(shown(t)).toBeNull();
    expect(forwardIn(t, all)).toBeNull();
    expect(canGoIn(t, 1, all)).toBe(false);
  });
  it("the first state has no Back", () => {
    const t = trail(null, M);
    expect(backIn(backIn(t, all)!, all)).toBeNull();
  });
  it("opening from a past state drops the forward part, as a browser does", () => {
    let t = trail(null, M, A, B);
    t = backIn(backIn(t, all)!, all)!;
    expect(shown(t)).toEqual(M);
    t = openIn(t, C);
    expect(t.entries).toEqual([null, M, C]);
    expect(canGoIn(t, 1, all)).toBe(false);
  });
  it("a × from a past state also drops the forward part", () => {
    let t = backIn(trail(null, M, A), all)!;
    t = closeIn(t);
    expect(t.entries).toEqual([null, M, null]);
  });
  it("replacing keeps the place and the forward part", () => {
    let t = backIn(trail(null, M, A), all)!;
    t = replaceIn(t, B);
    expect(t.entries).toEqual([null, B, A]);
    expect(t.at).toBe(1);
  });
  it("a state whose proposal no longer exists is skipped, both ways", () => {
    const exists = (v: PanelView) => !(v.kind === "proposal" && v.id === "b");
    let t = trail(null, A, B, M);
    t = backIn(t, exists)!;
    expect(shown(t)).toEqual(A);
    t = forwardIn(t, exists)!;
    expect(shown(t)).toEqual(M);
    expect(canGoIn(t, -1, exists)).toBe(true);
  });
  it("Back is dimmed when only gone states lie that way", () => {
    const exists = (v: PanelView) => !(v.kind === "proposal");
    const t = trail(A, B, M);
    expect(canGoIn(t, -1, exists)).toBe(false);
    expect(backIn(t, exists)).toBeNull();
  });
  it("a step never lands on the view already shown (a skipped entry between two visits)", () => {
    const exists = (v: PanelView) => !(v.kind === "proposal" && v.id === "b");
    const t = trail(null, A, B, A);
    expect(backIn(t, exists)!.entries[backIn(t, exists)!.at]).toBeNull();
  });
  it("the bare map always exists, however many proposals went", () => {
    const none = (v: PanelView) => v.kind !== "proposal" && v.kind !== "joint";
    const t = trail(null, A, B);
    expect(shown(backIn(t, none)!)).toBeNull();
  });
});

describe("the window's one header (Eric, 2026-11-21: every pane the same; Back and Forward are the bar's)", () => {
  it("is, after the arrows the bar takes away: the title, the place's name on its line, a slot, the close", async () => {
    const { panelHeadHtml } = await import("./61-keep-the-panel");
    const html = panelHeadHtml("EXIT 12N");
    const at = (s: string) => { const i = html.indexOf(s); expect(i, s).toBeGreaterThan(-1); return i; };
    expect(html).not.toContain("panel-grabber");
    expect(html).toMatch(/<header class="pane-head" id="panel-handle">/);   // the header line is the drag area (a sheet has no bar over it)
    expect(at('id="panel-back"')).toBeLessThan(at('id="panel-forward"'));
    expect(at('id="panel-forward"')).toBeLessThan(at('id="panel-title"'));
    expect(at('id="panel-title"')).toBeLessThan(at('id="panel-place"'));
    expect(at('id="panel-place"')).toBeLessThan(at('id="panel-actions"'));
    expect(at('id="panel-actions"')).toBeLessThan(at('id="panel-close"'));
    expect(html).toMatch(/<h2 class="pane-title" id="panel-title"><\/h2><span class="pane-place" id="panel-place">EXIT 12N<\/span>/);
    expect(html).toMatch(/<button type="button" class="icon-btn pane-close" id="panel-close" title="Close" aria-label="Close the panel">/);
    expect(html.endsWith("</header>")).toBe(true);
  });
  it("has no place's name where the page gives none", async () => {
    const { panelHeadHtml } = await import("./61-keep-the-panel");
    expect(panelHeadHtml(null)).not.toContain("panel-place");
  });
});

describe("About this map and How to move the view are views of the window too (Eric, 2026-11-21)", () => {
  const idOf = () => null, linkOf = () => null;
  it("each has its address and comes back from it", () => {
    for (const kind of ["about", "help"] as const) {
      const url = addressOf({ kind }, "https://x.test/?view=1", linkOf);
      expect(new URL(url).searchParams.get("panel")).toBe(kind);
      expect(viewOfAddress(new URL(url).search, idOf)).toEqual({ kind });
    }
  });
  it("each has its title, and opens whole on a phone", () => {
    expect(panelTitle({ kind: "about" }, null)).toBe("About this map");
    expect(panelTitle({ kind: "help" }, null)).toBe("How to move the view");
    for (const kind of ["about", "help"] as const) expect(defaultDetent({ kind }, true)).toBe("open");
  });
  it("there is no Admin view: an old link to it lands on the account view, which holds the admin's controls", () => {
    expect(viewOfAddress("?panel=admin", idOf)).toEqual({ kind: "account" });
    expect(panelTitle({ kind: "account" }, null)).toBe("Account");
  });
  it("the account view is where my votes are: its title when signed in is Account, and Mine's address still names a view", () => {
    expect(panelTitle({ kind: "account" }, null)).toBe("Account");
    expect(viewOfAddress("?panel=mine", idOf)).toEqual({ kind: "mine" });
  });
});

describe("the sign-in view on a phone (Eric, 2026-11-21: it opens by itself on a signed-out load)", () => {
  it("lands in peek, its title and its one button, so the map it opened over stays in sight", () => {
    expect(defaultDetent({ kind: "sign-in" }, true)).toBe("peek");
    expect(defaultDetent({ kind: "account" }, true)).toBe("open");
    expect(defaultDetent({ kind: "sign-in" }, false)).toBe("open");
  });
});

it("keeps an admin's turn-zero address", () => {
  expect(viewOfAddress("?panel=top&phase=0", () => null)).toEqual({ kind: "top", phase: 0 });
});

describe("Back and Forward are icons, never blank squares (Eric, 2026-11-21: 'the back and forward buttons don't have the < > arrows anymore')", () => {
  it("each holds an SVG chevron, since the bar's square sets font-size: 0 and would hide a text glyph", async () => {
    const { panelHeadHtml } = await import("./61-keep-the-panel");
    const html = panelHeadHtml(null);
    for (const id of ["panel-back", "panel-forward"]) {
      const m = html.match(new RegExp(`<button[^>]*id="${id}"[^>]*>(.*?)</button>`));
      expect(m, id).not.toBeNull();
      expect(m![1], id).toMatch(/^<svg [^>]*><path d="[^"]+"[^>]*\/><\/svg>$/);
    }
  });
});

describe("the panel's trail through a reload (Eric, 2026-11-21: keep the session's state)", () => {
  /** A tab's session storage for the trail: one value, written by the stack, read by the next page. */
  const keeping = () => { let value: unknown = null; return { read: () => value, write: (v: unknown) => { value = v; }, peek: () => value }; };
  const stackOn = (h: FakeHistory, k: ReturnType<typeof keeping>) => new PanelStack(h, { href: () => h.href, linkOf, idOf, kept: k });

  it("brings back the views before the current one and the ones ahead: after a reload › still goes forward", () => {
    const h = new FakeHistory(), k = keeping();
    const first = stackOn(h, k); h.onpop = () => first.pop();
    first.start(); first.open(P("a1")); first.open(P("b2")); first.open(P("c3"));
    first.back(); first.back();                       // on a1, with b2 and c3 ahead
    expect(first.current()).toEqual(P("a1"));
    const again = stackOn(h, k); h.onpop = () => again.pop();   // the reload: a new page on the same history entry
    expect(again.start()).toEqual(P("a1"));
    expect(again.index()).toBe(1);
    expect(again.canBack()).toBe(true);
    expect(again.canForward()).toBe(true);
    again.forward();
    expect(again.current()).toEqual(P("b2"));
    again.forward();
    expect(again.current()).toEqual(P("c3"));
    expect(again.canForward()).toBe(false);
  });

  it("skips, after a reload, a state whose proposal is gone: the views before are known, not guessed", () => {
    const h = new FakeHistory(), k = keeping();
    const gone = new Set<string>();
    const make2 = () => new PanelStack(h, { href: () => h.href, linkOf, idOf, kept: k, exists: (v) => v.kind !== "proposal" || !gone.has(v.id) });
    const first = make2(); h.onpop = () => first.pop();
    first.start(); first.open(P("a1")); first.open(P("b2")); first.open(P("c3"));
    gone.add("b2");
    const again = make2(); h.onpop = () => again.pop();
    again.start();                                      // on c3
    expect(again.canBack()).toBe(true);
    again.back();
    expect(again.current()).toEqual(P("a1"));           // b2 is passed over
  });

  it("keeps the bare map (a × pushed) as a state of the trail, so Back from it reopens the view", () => {
    const h = new FakeHistory(), k = keeping();
    const first = stackOn(h, k); h.onpop = () => first.pop();
    first.start(); first.open(P("a1")); first.dismiss();
    const again = stackOn(h, k); h.onpop = () => again.pop();
    expect(again.start()).toBeNull();
    again.back();
    expect(again.current()).toEqual(P("a1"));
  });

  it("starts as before when what was kept does not fit the entry the page is on", () => {
    const h = new FakeHistory(), k = keeping();
    const first = stackOn(h, k); h.onpop = () => first.pop();
    first.start(); first.open(P("a1")); first.open(P("b2"));
    k.write({ ...(k.peek() as object), at: 1 });        // says the page is on another entry than the browser's
    const again = stackOn(h, k);
    expect(again.start()).toEqual(P("b2"));
    expect(again.canBack()).toBe(true);                 // the old reading: what is before is taken as there
    expect(again.canForward()).toBe(false);
  });

  it("reads nothing, and does not throw, from a value that is not a trail", () => {
    const view = P("a1");
    for (const bad of [undefined, null, 5, "x", [], {}, { entries: "no", at: 0 }, { entries: [], at: 0 }, { entries: [{ kind: "teleport" }], at: 0 },
      { entries: [{ kind: "proposal" }], at: 0 }, { entries: [{ kind: "joint", ids: [1] }], at: 0 }, { entries: [view], at: -1 }, { entries: [view], at: 3 }, { entries: [view], at: 0.5 },
      { entries: Array.from({ length: 500 }, () => view), at: 0 }]) {
      expect(() => readTrail(bad, 0, view)).not.toThrow();
      expect(readTrail(bad, 0, view)).toBeNull();
    }
    const h = new FakeHistory(), k = keeping();
    k.write({ entries: [{ kind: "teleport" }], at: 0 });
    h.replaceState({ x12: { idx: 0, view: null } }, "");
    expect(() => stackOn(h, k).start()).not.toThrow();
  });

  it("round-trips a trail with unknown states (taken as there until reached)", () => {
    const written = writeTrail({ entries: [undefined, undefined, P("a1"), null, { kind: "top", phase: 2 }, { kind: "joint", ids: ["x", "y"] }], at: 2 });
    expect(readTrail(JSON.parse(JSON.stringify(written)), 2, P("a1"))).toEqual({ entries: [undefined, undefined, P("a1"), null, { kind: "top", phase: 2 }, { kind: "joint", ids: ["x", "y"] }], at: 2 });
  });
});

describe("whether a sheet stands under the map's buttons (--panel-up)", () => {
  it("is 1 while a sheet covers the foot of the map and 0 with none, so the control gap above it exists only then (Eric: the gap above the sheet, and no lift with no sheet)", () => {
    expect(panelUp({ left: 0, right: 0, bottom: 0 })).toBe(0);
    expect(panelUp({ left: 0, right: 0, bottom: 332 })).toBe(1);
    expect(panelUp({ left: 390, right: 0, bottom: 0 })).toBe(0);
  });
});

describe("the phone's sheet sizes (Eric, 11/21: fewer top proposals, a smaller menu)", () => {
  it("are published once, from the two constants the views own", () => {
    expect(sheetSizes()).toEqual({ "--top-rows": "5", "--menu-sheet-max": "40vh" });
  });
});

describe("a view while the layout changes under it (a window dragged across the breakpoint, an iPad split)", () => {
  it("lands where its kind lands in the new layout", () => {
    expect(detentAfterLayoutChange({ kind: "proposal", id: "a" }, true, false)).toBe("peek");
    expect(detentAfterLayoutChange({ kind: "top", phase: null }, true, false)).toBe("open");
    expect(detentAfterLayoutChange({ kind: "proposal", id: "a" }, false, false)).toBe("open");
  });
  it("stays open while a field in it is typed in: a phone's peek would hide the field and take the focus", () => {
    expect(detentAfterLayoutChange({ kind: "proposal", id: "a" }, true, true)).toBe("open");
    expect(detentAfterLayoutChange({ kind: "sign-in" }, true, true)).toBe("open");
    expect(detentAfterLayoutChange({ kind: "proposal", id: "a" }, false, true)).toBe("open");
  });
  it("takes its scroll with it", () => {
    expect(scrollToCarry(null, "top", 120)).toBe(120);
  });
  it("gets back the scroll a peek could not show, when the window comes back and nothing scrolled meanwhile", () => {
    // the desk's window stood at 120; the phone's peek took 0 of it; back on the desk it is 120 again
    expect(scrollToCarry({ view: "p", want: 120, got: 0 }, "p", 0)).toBe(120);
    // the visitor scrolled the sheet meanwhile: that is where the view is now
    expect(scrollToCarry({ view: "p", want: 120, got: 0 }, "p", 40)).toBe(40);
    // another view opened meanwhile: nothing of the old one is put on it
    expect(scrollToCarry({ view: "p", want: 120, got: 0 }, "top", 0)).toBe(0);
  });
});
