import { describe, expect, it } from "vitest";
import { PANE_ICONS, ROW_KINDS, doRow, dressRow, goRow, paneFaults, paneHeadHtml, paneOutline, proposalRow, sectionHtml, switchInputRow, switchRow, valueRow, voteHtml } from "./78-build-a-pane";

describe("the icons (Eric, 2026-11-21: consistent)", () => {
  it("are all drawn on the bar's 18 px grid at the one stroke, in the ink of what holds them, round at their ends", () => {
    for (const [name, svg] of Object.entries(PANE_ICONS)) {
      expect(svg, name).toMatch(/^<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1\.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"/);
      expect(svg, name).not.toMatch(/stroke-width="(?!1\.5")/);
    }
  });
  it("have a drawing for what was a letter: Undo and Redo, a list that opens down, the two shapes, the dot to stand on", () => {
    for (const name of ["undo", "redo", "down", "circle", "square", "here", "close", "plus", "minus", "go"] as const) expect(PANE_ICONS[name], name).toContain("<svg");
    expect(PANE_ICONS.undo).not.toBe(PANE_ICONS.redo);
  });
});

describe("a row another step made", () => {
  it("is a row of the system first: its row class leads, so the panes' check reads it as one (the live menu's Name, About and Download rows)", () => {
    const classes = new Set(["more-row", "about"]);
    const el = { classList: { add: (c: string) => classes.add(c), contains: (c: string) => classes.has(c) }, get className() { return [...classes].join(" "); }, set className(v: string) { classes.clear(); for (const c of v.split(/\s+/).filter(Boolean)) classes.add(c); }, dataset: {} as Record<string, string>, innerHTML: "" };
    dressRow(el as unknown as HTMLElement, "go", { label: "About this map" });
    expect(el.className.split(" ")[0]).toBe("pane-row");
    expect(el.className.split(" ").sort()).toEqual(["about", "more-row", "pane-row"]);
    expect(el.dataset.kind).toBe("go");
  });
});

describe("the one header", () => {
  const html = paneHeadHtml({ title: "Top proposals", place: "EXIT 12N", ids: { title: "panel-title", slot: "panel-actions", close: "panel-close" }, closeLabel: "Close the panel" });
  it("is the title, the place on the same line, a slot, then the close at the far end", () => {
    const at = (s: string) => html.indexOf(s);
    expect(at("pane-title")).toBeGreaterThan(-1);
    expect(at("pane-title")).toBeLessThan(at("pane-place"));
    expect(at("pane-place")).toBeLessThan(at("pane-slot"));
    expect(at("pane-slot")).toBeLessThan(at("pane-close"));
    expect(html).toMatch(/<h2 class="pane-title" id="panel-title">Top proposals<\/h2><span class="pane-place">EXIT 12N<\/span><\/div>/);
  });
  it("holds no Back and no Forward: they are the bar's", () => {
    expect(html).not.toMatch(/back|forward/i);
    expect(html.match(/<button/g)).toHaveLength(1);
  });
  it("closes by an X with a name, the last thing in it", () => {
    expect(html).toMatch(/<button type="button" class="icon-btn pane-close" id="panel-close" title="Close" aria-label="Close the panel">.*<\/button><\/header>$/);
  });
  it("escapes the title, and leaves the place out when there is none", () => {
    const plain = paneHeadHtml({ title: "Tennis <court>" });
    expect(plain).toContain("Tennis &lt;court&gt;");
    expect(plain).not.toContain("pane-place");
  });
});

describe("the one section", () => {
  it("is its label, then its rows, then at most one quiet line", () => {
    const html = sectionHtml({ label: "See", id: "menu-see", rows: [goRow({ label: "Top proposals" }), goRow({ label: "Mine" })], hint: "What you voted for" });
    expect(html).toMatch(/^<section class="pane-section" id="menu-see"><h3 class="pane-label">See<\/h3><button/);
    expect(html).toMatch(/<p class="pane-hint">What you voted for<\/p><\/section>$/);
    expect(html.indexOf("Top proposals")).toBeLessThan(html.indexOf("Mine"));
  });
  it("has no label where the view's title already says it", () => {
    expect(sectionHtml({ rows: [doRow({ label: "Log out" })] })).not.toContain("pane-label");
  });
  it("is not drawn with nothing in it", () => {
    expect(sectionHtml({ label: "Admin", rows: [] })).toBe("");
    expect(sectionHtml({ label: "Admin", rows: ["", ""] })).toBe("");
    expect(sectionHtml({ label: "My votes", rows: [], hint: "Nothing yet" })).toContain("Nothing yet");
  });
});

describe("the five rows", () => {
  it("are a closed set", () => {
    expect([...ROW_KINDS]).toEqual(["go", "do", "switch", "value", "proposal"]);
  });
  it("go: a button whose trail ends in a chevron, a value before it", () => {
    const html = goRow({ id: "name-chip", label: "Amber Capybara", value: "Sign in" });
    expect(html).toMatch(/^<button type="button" class="pane-row" data-kind="go" id="name-chip">/);
    expect(html).toMatch(/<span class="label" title="Amber Capybara">Amber Capybara<\/span>/);
    expect(html).toMatch(/<span class="trail"><span class="value">Sign in<\/span><svg[^>]*class="go"/);
  });
  it("do: a button with no trail", () => {
    const html = doRow({ id: "log-out", label: "Log out" });
    expect(html).toMatch(/^<button type="button" class="pane-row" data-kind="do" id="log-out">/);
    expect(html).not.toContain('class="trail"');
  });
  it("do, as a link: a download keeps its address", () => {
    expect(doRow({ id: "export-geojson", label: "Every proposal (GeoJSON)", href: "/api/export.geojson", download: "x.geojson" }))
      .toBe('<a class="pane-row" data-kind="do" id="export-geojson" href="/api/export.geojson" download="x.geojson"><span class="main"><span class="label" title="Every proposal (GeoJSON)">Every proposal (GeoJSON)</span></span></a>');
  });
  it("a cut text's full form is in its title: the label, and a proposal's name with what follows it", () => {
    expect(goRow({ label: 'Say "hi" <b>' })).toContain('<span class="label" title="Say &quot;hi&quot; &lt;b&gt;">');
    expect(proposalRow({ color: "#a00", name: "Bench", detail: "+4", by: "Maya", count: "1" })).toContain('<span class="label" title="Bench +4 by Maya">');
    expect(proposalRow({ color: "#a00", name: "Bench", count: "1" })).toContain('<span class="label" title="Bench">');
  });
  it("proposal: a quiet detail after the name", () => {
    expect(proposalRow({ color: "#a00", name: "Bench", detail: "+4", count: "3 people" })).toMatch(/<span class="name">Bench<\/span><span class="detail">\+4<\/span>/);
  });
  it("switch: a button that says pressed or not, its trail the drawn switch", () => {
    const on = switchRow({ id: "view-panel-mine", label: "Mine", hint: "My proposals and votes", on: true, value: "12" });
    expect(on).toMatch(/data-kind="switch" id="view-panel-mine" aria-pressed="true"/);
    expect(on).toMatch(/<span class="sub">My proposals and votes<\/span>/);
    expect(on).toMatch(/<span class="trail"><span class="value">12<\/span><span class="sw"><\/span><\/span>/);
    expect(switchRow({ label: "Others'", on: false })).toContain('aria-pressed="false"');
  });
  it("switch, over a checkbox: the box keeps its attributes and its tick", () => {
    const html = switchInputRow({ label: "Trees", checked: true, inputAttrs: 'data-layer="trees"', valueHtml: '<span data-count="trees">867</span>' });
    expect(html).toMatch(/^<label class="pane-row" data-kind="switch"><input type="checkbox" data-layer="trees" checked>/);
    expect(html).toMatch(/<span class="trail"><span class="value"><span data-count="trees">867<\/span><\/span><span class="sw"><\/span><\/span><\/label>$/);
    expect(switchInputRow({ label: "Buildings", checked: false })).not.toContain(" checked");
  });
  it("value: a label and what it is, nothing to press", () => {
    const html = valueRow({ key: "Email", valueHtml: "maya@example.org", id: "account-email" });
    expect(html).toBe('<div class="pane-row" data-kind="value" id="account-email"><span class="key">Email</span><span class="val" title="maya@example.org">maya@example.org</span></div>');
  });
  it("value: a plain text is also its own title, a control is not", () => {
    expect(valueRow({ key: "Email", valueHtml: "a &amp; b" })).toContain('<span class="val" title="a &amp; b">');
    expect(valueRow({ key: "Name", valueHtml: '<input class="pane-field">' })).toContain('<span class="val"><input');
  });
  it("value, with no label: the control alone (the phase stepper)", () => {
    expect(valueRow({ key: "", valueHtml: "<b>x</b>", cls: "peek-keep" })).toBe('<div class="pane-row peek-keep" data-kind="value"><span class="val"><b>x</b></span></div>');
  });
  it("proposal: a rank where the list is ranked, its swatch, its name, its count, at most one small button after it", () => {
    const html = proposalRow({ id: "top-row-1", attrs: 'data-id="a"', rank: 1, color: "#a00", name: "Tennis <court>", count: "+3", current: true });
    expect(html).toMatch(/^<button type="button" class="pane-row" data-kind="proposal" id="top-row-1" data-id="a" aria-current="true">/);
    expect(html).toMatch(/<span class="rank">1\.<\/span><span class="swatch" style="background:#a00" aria-hidden="true"><\/span>/);
    expect(html).toContain("Tennis &lt;court&gt;");
    expect(html).toMatch(/<span class="count">\+3<\/span>/);
    const withEye = proposalRow({ color: "#a00", name: "Bench", by: "Maya", count: "0", actionHtml: '<button type="button" class="icon-btn eye" id="e"></button>' });
    expect(withEye).toMatch(/^<div class="pane-row-with-action"><button type="button" class="pane-row" data-kind="proposal">/);
    expect(withEye).toMatch(/<span class="by">Maya<\/span>/);
    expect(withEye).toMatch(/<button type="button" class="icon-btn eye" id="e"><\/button><\/div>$/);
  });
  it("carry a class of their own for the checks that look for one", () => {
    expect(proposalRow({ cls: "top-row", color: "#a00", name: "Bench", count: "0" })).toMatch(/class="pane-row top-row"/);
    // a list that knows the proposal's type shows the map's pin in the swatch's place (30's 56 draws it); the rank stays before it
    const pinned = proposalRow({ rank: 2, color: "#a00", pinHtml: '<svg class="row-pin"></svg>', name: "Bench", count: "0" });
    expect(pinned).toMatch(/<span class="lead"><span class="rank">2\.<\/span><svg class="row-pin"><\/svg><\/span>/);
    expect(pinned).not.toContain('class="swatch"');
    expect(goRow({ cls: "more-row about", label: "About this map" })).toMatch(/class="pane-row more-row about"/);
  });
});

describe("a view is built only from sections and rows", () => {
  const view = sectionHtml({ rows: [proposalRow({ color: "#a00", name: "Bench", count: "0" })] }) + sectionHtml({ label: "On the map", rows: [switchRow({ label: "Show every proposal", on: false })] });
  it("outlines a view as its top-level parts and each section's parts", () => {
    expect(paneOutline(view)).toEqual([
      { tag: "section", cls: "pane-section", parts: [{ tag: "button", cls: "pane-row" }] },
      { tag: "section", cls: "pane-section", parts: [{ tag: "h3", cls: "pane-label" }, { tag: "button", cls: "pane-row" }] },
    ]);
  });
  it("finds no fault in one built from the system", () => {
    expect(paneFaults(view)).toEqual([]);
    expect(paneFaults(`<p class="pane-lead">A lane for buses only.</p><div class="pane-vote" id="cast"><button>−</button></div><div class="pane-actions"><button class="btn">Share</button></div>${view}`)).toEqual([]);
  });
  it("names what is not of the system: a stray block in the view, a stray block in a section", () => {
    expect(paneFaults(`<div class="head"><b>x</b></div>${view}`)).toEqual(["div.head in the view"]);
    expect(paneFaults(`<section class="pane-section"><h3 class="pane-label">X</h3><div class="rows list"><i>y</i></div></section>`)).toEqual(["div.rows in a section"]);
    expect(paneFaults(`<details class="view-group"><summary>Proposals</summary></details>`)).toEqual(["details.view-group in the view"]);
  });
  it("lets a part another step fills stand, by name", () => {
    expect(paneFaults(`<section class="pane-section"><div class="pane-part" id="describe-slot"><em>anything</em></div></section>`)).toEqual([]);
    expect(paneFaults(`<section class="pane-section"><div class="pane-part"><em>anything</em></div></section>`)).toEqual(["div.pane-part with no id in a section"]);
  });
});

describe("a row another step made, dressed as one of the five", () => {
  it("has the same inside as a row built here", async () => {
    const { rowInnerHtml } = await import("./78-build-a-pane");
    expect(goRow({ label: "Top proposals", hint: "The most voted" })).toContain(`>${rowInnerHtml("go", { label: "Top proposals", hint: "The most voted" })}</button>`);
    expect(doRow({ label: "Log out" })).toContain(`>${rowInnerHtml("do", { label: "Log out" })}</button>`);
    expect(switchRow({ label: "Select several", on: false })).toContain(`>${rowInnerHtml("switch", { label: "Select several" })}</button>`);
    expect(rowInnerHtml("go", { label: "Amber Capybara", value: "Sign in" })).toMatch(/<span class="trail"><span class="value">Sign in<\/span><svg/);
  });
  it("splits a label that carries its own explanation: \"Top proposals: the most voted\"", async () => {
    const { labelAndHint } = await import("./78-build-a-pane");
    expect(labelAndHint("Top proposals: the most voted")).toEqual({ label: "Top proposals", hint: "The most voted" });
    expect(labelAndHint("About this map")).toEqual({ label: "About this map" });
  });
});

describe("voteHtml", () => {
  const html = voteHtml({ id: "v", down: { id: "d", pressed: false, title: "Down", aria: "Down" }, up: { id: "u", pressed: true, title: "Up", aria: "Up" }, count: { id: "c", text: "+2" }, tally: { id: "t", html: "2 for" } });
  it("stands − on the left, the count between, + on the right, the tally last", () => {
    const at = (id: string) => html.indexOf(`id="${id}"`);
    expect([at("d"), at("c"), at("u"), at("t")]).toEqual([at("d"), at("c"), at("u"), at("t")].sort((a, b) => a - b));
    expect(html).toContain('class="btn down" id="d" aria-pressed="false"');
    expect(html).toContain('class="btn up" id="u" aria-pressed="true"');
  });
  it("leaves out a state, a count or a tally it is not given", () => {
    const bare = voteHtml({ down: { title: "D", aria: "D" }, up: { title: "U", aria: "U" } });
    expect(bare).not.toMatch(/aria-pressed|class="count"|class="tally"/);
  });
});
