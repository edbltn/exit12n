// node check-it-works/90-keep-one-bar.mjs --url http://127.0.0.1:<vite>/ [--shots dir] [--widths 360,390,...] [--query "..."]
// The one bar (Exit 12N since 2026-11-20; Track C's probe, kept here as a check), read at seven widths from 360 to
// 1280 px in five states: two rows of squares (2026-11-21: row 1 menu, Back, Forward, Undo, Redo, Add, the person; row 2
// grab, pointer, microphone, eye; City Edit across both; 92-keep-two-rows.mjs reads the second row's own rules), nothing
// overlapping among the bar, the map's cluster, the line and the panel; every other control is a worded row of the hamburger,
// which is a view of the panel; a phone's
// targets at least 44 px; Top, Undo, Redo and the switches working from where they are. It places two proposals per
// width (deleted at the end of each) and reads Top after them, so it refuses anything but an empty scratch stack.
// An area without the one bar (Riverside) is not what this reads: it says so and passes nothing.
// Run it under the machine-wide lock, on a scratch stack:
//   lockf -k -t 1800 /tmp/exit12n-headless.lock node --import ./check-it-works/03-use-the-gpu.mjs check-it-works/90-keep-one-bar.mjs --url …
import { chromium, devices } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const url = arg("url", "http://localhost:5173/"), out = arg("shots", arg("out", "shots/90-keep-one-bar")), widths = arg("widths", "320,360,390,768,1280").split(",").map(Number);
const query = arg("query", "name=Probe&tip=0");
mkdirSync(out, { recursive: true });
// It places two proposals per width and reads Top after them, so it wants a map of its own: an empty scratch stack on
// this machine. Anything else (the shared API, staging, a map with proposals on it) is refused.
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url) || /:5112\b|:5173\b/.test(url)) { console.error("90-keep-one-bar places proposals and wants an empty scratch stack on this machine (not :5173 or :5112, not a deployed site)"); process.exit(2); }
{ const have = await fetch(`${new URL(url).origin}/api/submissions`).then((r) => r.json()).catch(() => null); if (!Array.isArray(have) || have.length) { console.error(`90-keep-one-bar wants an empty map: this one ${Array.isArray(have) ? `holds ${have.length} proposals` : "did not answer"}`); process.exit(2); } }
const verdicts = [];
const say = (ok, what, detail = "") => { verdicts.push({ ok, what, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail ? `  (${detail})` : ""}`); };

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
for (const w of widths) {
  const phone = w <= 900, h = phone ? 844 : w >= 1600 ? 1000 : 800;
  const ctx = await browser.newContext(phone
    ? { viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, userAgent: devices["iPhone 15"].userAgent }
    : { viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${url}?${query}`);
  await page.waitForFunction(() => window.exit12n?.tools && window.exit12n.state.phase === "ready" && document.getElementById("voice-mic") && document.getElementById("top-button"), null, { timeout: 180000 });
  await page.waitForTimeout(1000);
  const k = `${w}`;

  /** Everything a finger or a pointer can press that shows, with where it is. */
  const read = () => page.evaluate(() => {
    const shows = (e) => { const r = e.getBoundingClientRect(); if (r.width <= 0 || r.height <= 0) return false; for (let p = e; p; p = p.parentElement) { const s = getComputedStyle(p); if (s.display === "none" || s.visibility === "hidden") return false; } return true; };
    const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
    const where = (e) => (e.closest("#toolbar") ? "bar" : e.closest("#map-cluster") ? "cluster" : e.closest("#map-line") ? "line" : e.closest("#layers") ? "menu" : e.closest("#rail") ? "panel" : e.closest("#presets") ? "add" : "other");
    const controls = [...document.querySelectorAll("button, input, select, a[href], [role=button]")].filter(shows).map((e) => {
      const b = box(e), s = getComputedStyle(e), svg = e.querySelector("svg"), sb = svg ? svg.getBoundingClientRect() : null;
      const at = document.elementFromPoint(b.x + b.w / 2, b.y + b.h / 2);
      // its words: cut short anywhere inside it, and how far they stand from its own edges
      const cut = [e, ...e.querySelectorAll("*")].some((n) => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflowX !== "visible" && n.clientWidth > 0);
      const range = document.createRange(); range.selectNodeContents(e); const t = range.getBoundingClientRect();
      const words = (e.textContent || "").trim() ? Math.min(t.left - b.x, b.x + b.w - t.right) : null;
      const bordered = parseFloat(s.borderLeftWidth) > 0 && parseFloat(s.borderRightWidth) > 0;
      const glyph = e.querySelector(".glyph")?.getBoundingClientRect();
      return { id: e.id || e.className || e.tagName, tag: e.tagName, type: e.getAttribute("type"), in: where(e), ...b, radius: s.borderRadius, icon: sb ? [sb.width, sb.height] : null, glyph: glyph ? [glyph.width, glyph.height] : null, textBox: [t.width, t.height], reach: !!at && (at === e || e.contains(at) || at.contains(e)), cut, words, bordered, text: (e.textContent || "").trim().replace(/\s+/g, " ").slice(0, 30) };
    });
    const tb = document.getElementById("toolbar"), rail = document.getElementById("rail");
    const name = tb.querySelector(".logo"), nameText = name?.querySelector("b");
    const nameRange = document.createRange(); if (nameText?.firstChild) nameRange.selectNode(nameText.firstChild);
    const nameStyle = name ? getComputedStyle(name) : null, nameRect = nameRange.getBoundingClientRect();
    const nameContent = name && nameStyle ? name.clientWidth - parseFloat(nameStyle.paddingLeft) - parseFloat(nameStyle.paddingRight) : 0;
    return { controls, toolbar: { ...box(tb), scroll: tb.scrollWidth, client: tb.clientWidth, name: name ? { text: nameText?.textContent ?? "", range: nameRect.width, content: nameContent } : null }, rail: shows(rail) ? box(rail) : null, cluster: document.getElementById("map-cluster") ? box(document.getElementById("map-cluster")) : null,
      barOrder: [...tb.children].filter(shows).map((e) => e.id || e.className),
      rows: [...document.querySelectorAll("#more-actions button")].filter(shows).map((e) => ({ id: e.id, y: e.getBoundingClientRect().top, text: (e.textContent || "").trim().replace(/\s+/g, " ") })).sort((a, b) => a.y - b.y),
      dotted: [...document.querySelectorAll("svg [stroke-dasharray]")].filter((e) => shows(e.closest("svg"))).length, headSeveral: !!document.getElementById("select-several"),
      title: document.getElementById("panel-title")?.textContent ?? "", menuInPanel: !!document.getElementById("layers")?.closest("#panel-menu"), entries: history.length,
      groupLine: (() => { const l = document.getElementById("group-mode-line"); return l && shows(l) ? l.textContent.trim() : null; })(), groupMode: window.exit12n.state.groupMode, dock: !!document.getElementById("dock"), zoom: !!document.getElementById("zoom"), view: rail.dataset.view, vw: innerWidth, vh: innerHeight, pageScroll: document.documentElement.scrollWidth };
  });
  const overlap = (a, b) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
  const inside = (a, b) => a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.w <= b.x + b.w + 0.5 && a.y + a.h <= b.y + b.h + 0.5;
  const judge = (state, s) => {
    const bar = s.controls.filter((c) => c.in === "bar"), cl = s.controls.filter((c) => c.in === "cluster"), line = s.controls.filter((c) => c.in === "line");
    const one = [...bar, ...cl, ...line];
    // the bar's buttons are one square each (32 px or more); the cluster's and the line's are the same square (x12-style: Eric asked for the map's buttons the size of the bar's)
    const squares = bar.filter((c) => c.id !== "city-edit" && c.id !== "tool-add"), side = squares[0]?.w ?? 0, add = bar.find((c) => c.id === "tool-add");
    // Add is a rectangle of the same height, two squares and the gap wide (Eric, 2026-11-21: "expand to a rectangle with Add")
    const tall = [...squares.filter((c) => Math.abs(c.w - c.h) > 0.6 || Math.abs(c.w - side) > 0.6 || c.w < 31.5), ...(add && (Math.abs(add.h - side) > 0.6 || Math.abs(add.w - (2 * side + 4)) > 1) ? [add] : []), ...[...cl, ...line].filter((c) => Math.abs(c.h - side) > 0.6 && Math.abs(c.h - 44) > 0.5)];
    say(!tall.length, `${k} ${state}: every button of the bar is the same square (32 px or more), Add two squares and the gap wide; the cluster's and the line's are the bar's square high (Eric 11/21: "make the buttons the same size as the menu bar buttons"; 44 under a finger on an iPad)`, tall.map((c) => `${c.id} ${Math.round(c.w)}x${Math.round(c.h)}`).join(", "));
    const round = one.filter((c) => c.id !== "city-edit" && c.radius !== "0px");
    say(!round.length, `${k} ${state}: each has square corners (Eric 11/22)`, round.map((c) => `${c.id} ${c.radius}`).join(", "));
    const icons = one.filter((c) => c.id !== "city-edit" && c.icon && (Math.abs(c.icon[0] - 18) > 0.5 || Math.abs(c.icon[1] - 18) > 0.5));
    say(!icons.length, `${k} ${state}: every standard icon is 18 px (City Edit's letter mark is deliberately larger)`, icons.map((c) => `${c.id} ${c.icon}`).join(", "));
    const rows = new Set(bar.map((c) => Math.round(c.y)));
    say(rows.size === 2 && s.toolbar.h <= 2 * side + 4 + 2 * (8 + 1) + 0.5 /* two rows, the gap, the bar's 8 px padding and 1 px border (71-keep-one-bar.ts PADDING) */ && s.toolbar.w <= 390.5 && s.toolbar.scroll <= s.toolbar.client, `${k} ${state}: the bar is two rows, capped at 390 px, and nothing runs out of it`, `tops ${[...rows]} width ${s.toolbar.w} height ${s.toolbar.h} scroll ${s.toolbar.scroll}/${s.toolbar.client}`);
    const rowOne = bar.filter((c) => Math.round(c.y) === Math.min(...rows)).sort((a, b) => a.x - b.x), rowTwo = bar.filter((c) => Math.round(c.y) !== Math.min(...rows)).sort((a, b) => a.x - b.x);
    const gaps = [...rowOne.slice(1).map((c, i) => c.x - (rowOne[i].x + rowOne[i].w)), ...rowTwo.slice(1).map((c, i) => c.x - (rowTwo[i].x + rowTwo[i].w))];
    say(rowOne.map((c) => c.id).join(",") === "city-edit,layers-button,panel-back,panel-forward,undo-action,redo-action,bar-account-button" && rowTwo.map((c) => c.id).join(",") === "tool-select,dock-select-several,voice-mic,eye-button,tool-add" && gaps.every((n) => n >= 3.5 && Math.abs(n - gaps[0]) < 1), `${k} ${state}: row 1 is City Edit and six buttons, row 2 four squares and Add; every gap, across the rows, is equal`, `${[...rowOne, ...rowTwo].map((c) => `${c.id}:${Math.round(c.w)}`).join(",")} gaps ${gaps.map((n) => n.toFixed(1)).join(",")}`);
    const blank = bar.filter((c) => c.textBox[0] < 0.5 && !c.icon && !(c.glyph?.[0] > 0 && c.glyph?.[1] > 0));
    say(!blank.length, `${k} ${state}: every bar control has visible words or a non-zero icon`, blank.map((c) => c.id).join(", "));
    const shown = s.controls.filter((c) => c.in !== "other" || true);
    const hits = [];
    const groups = [...bar, ...cl, ...line, ...s.controls.filter((c) => c.in === "panel" && c.tag === "BUTTON" && c.reach)];
    for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) if (overlap(groups[i], groups[j]) && !inside(groups[i], groups[j]) && !inside(groups[j], groups[i])) hits.push(`${groups[i].id} x ${groups[j].id}`);
    say(!hits.length, `${k} ${state}: nothing overlaps (bar, cluster, line, panel)`, hits.slice(0, 6).join("; "));
    const off = one.filter((c) => c.x < -0.5 || c.y < -0.5 || c.x + c.w > s.vw + 0.5 || c.y + c.h > s.vh + 0.5);
    say(!off.length && s.pageScroll <= s.vw, `${k} ${state}: every control is on the screen and the page does not scroll sideways`, off.map((c) => c.id).join(", "));
    if (s.rail && s.cluster) say(!overlap(s.cluster, s.rail), `${k} ${state}: the cluster is clear of the panel`, `cluster ${JSON.stringify(s.cluster)} panel ${JSON.stringify(s.rail)}`);
    const covered = one.filter((c) => !c.reach);
    say(!covered.length, `${k} ${state}: every control of the bar and the cluster can be pressed (nothing lies over it)`, covered.map((c) => c.id).join(", "));
    // a sheet or a popover (the hamburger, Add's list): nothing of it past the screen, no words cut, and words clear of their border
    const sheet = s.controls.filter((c) => (c.in === "menu" || c.in === "add") && c.tag === "BUTTON");
    if (sheet.length) {
      const past = sheet.filter((c) => c.x < -0.5 || c.x + c.w > s.vw + 0.5);
      say(!past.length, `${k} ${state}: no control of the sheet runs past the screen`, past.map((c) => `${c.id} ${Math.round(c.x)}..${Math.round(c.x + c.w)}`).join(", "));
      // (a row of the Proposals list is data, not a control's own words: a long name and its author end in an ellipsis,
      // as in any list, once the map holds real proposals)
      const cut = sheet.filter((c) => c.cut && !/^proposal-open-/.test(c.id));
      say(!cut.length, `${k} ${state}: no control of the sheet has its words cut short`, cut.map((c) => `${c.id} "${c.text}"`).join(", "));
      const tight = sheet.filter((c) => c.bordered && c.words !== null && c.words < 7.5);
      say(!tight.length, `${k} ${state}: a bordered control of the sheet keeps 8 px between its words and its border`, tight.map((c) => `${c.id} ${c.words.toFixed(1)}`).join(", "));
    }
    if (phone) {
      // (the bar's buttons are squares of at least 32 px, Eric 2026-11-21, judged above; a pin is the map's mark, whose target is the canvas's own hit test, a finger's 8 px wider)
      const small = shown.filter((c) => c.reach && c.tag === "BUTTON" && !String(c.id).includes("object-pin") && !(c.in === "bar" && c.h >= 31.5 && c.w >= 31.5) && !(c.h >= 31.5 && c.w >= 31.5 && Math.abs(c.h - side) < 0.6 /* the bar's height, the square's width or a worded button's: Place here, Done */) /* the bar's square, wherever it is used: the bar, the proposal view's row, the sign-in button (Eric, 2026-11-21: every button the bar's square) */ && (c.w < 43.5 || c.h < 43.5));
      say(!small.length, `${k} ${state}: every button a finger can reach is at least 44 px`, small.slice(0, 8).map((c) => `${c.id} ${Math.round(c.w)}x${Math.round(c.h)}`).join(", "));
    }
  };
  const press = async (sel) => { await page.evaluate((s) => document.querySelector(s)?.click(), sel); await page.waitForTimeout(450); };
  // a shot that cannot be taken in time (a loaded machine) is said and skipped: the verdicts do not depend on it
  const shot = (state) => page.screenshot({ path: `${out}/w${w}-${state}.png`, timeout: 90_000 }).catch((e) => console.log(`NOTE  ${k}: shot ${state} skipped (${String(e.message).split("\n")[0]})`));

  // ── the first view ──
  let s = await read();
  say(!s.dock && !s.zoom, `${k}: the dock and the old zoom cluster are gone`);
  const inBar = s.controls.filter((c) => c.in === "bar").map((c) => c.id);
  say(JSON.stringify(inBar) === JSON.stringify(["city-edit", "layers-button", "panel-back", "panel-forward", "undo-action", "redo-action", "bar-account-button", "tool-select", "dock-select-several", "voice-mic", "eye-button", "tool-add"]), `${k}: all twelve controls show in the bar, in the keyboard's order (row 1, then row 2)`, inBar.join(" "));
  const city = await page.evaluate(() => { const el = document.getElementById("city-edit"), svg = el?.querySelector("svg"), r = el?.getBoundingClientRect(), s = svg?.getBoundingClientRect(), t = [...(svg?.querySelectorAll("rect") ?? [])].map((q) => { const b = q.getBoundingClientRect(), k = ((s?.height ?? 0) / 232) * Number(q.getAttribute("stroke-width")) / 2; return { left: b.left - k, top: b.top - k, right: b.right + k, bottom: b.bottom + k }; }); return { href: el?.getAttribute("href"), target: el?.getAttribute("target"), rel: el?.getAttribute("rel"), label: el?.getAttribute("aria-label"), viewBox: svg?.getAttribute("viewBox"), border: getComputedStyle(el).borderWidth, w: r?.width, h: r?.height, sw: s?.width, sh: s?.height, tw: t.length ? Math.max(...t.map((q) => q.right)) - Math.min(...t.map((q) => q.left)) : 0, th: t.length ? Math.max(...t.map((q) => q.bottom)) - Math.min(...t.map((q) => q.top)) : 0 }; });
  say(city.href === "https://cityedit.org" && city.target === "_blank" && city.rel === "noopener" && city.label === "City Edit" && city.viewBox === "-9 -9 460 232" && city.border === "0px" && city.h >= 66 && city.th <= city.h + 0.5 && Math.abs(city.tw / city.th - 442 / 214) < 0.02 && Math.abs(city.sw / city.sh - 460 / 232) < 0.02, `${k}: City Edit uses the inline mark, borderless, across both rows at its aspect ratio`, JSON.stringify(city));
  say(s.dotted === 0 && !s.headSeveral, `${k}: the dotted Select several box is nowhere on screen, the panel's head included`, `dotted ${s.dotted} head ${s.headSeveral}`);
  const clusterIds = s.controls.filter((c) => c.in === "cluster").map((c) => c.id);
  say(JSON.stringify(clusterIds) === JSON.stringify(phone ? ["zoom-home", "locate"] : ["zoom-in", "zoom-out", "zoom-home", "locate"]), `${k}: the cluster holds navigation and Show where I am (the microphone is in the bar)`, clusterIds.join(" "));
  say(!!s.cluster && s.cluster.x + s.cluster.w > s.vw - 24 && s.cluster.y + s.cluster.h > (phone && s.rail ? s.rail.y : s.vh) - 24, `${k}: the cluster is at the bottom right of the map`, JSON.stringify(s.cluster));
  judge("first view", s); await shot("1-first");
  const ids = await page.evaluate(() => ["top-button", "locate", "layers-button", "voice-mic", "undo-action", "redo-action", "tool-add", "tool-select", "map-cluster"].filter((id) => !document.getElementById(id)));
  say(!ids.length, `${k}: every id is still there (in the bar, the cluster or the hamburger)`, ids.join(" "));

  // ── the hamburger ──
  await press("#layers-button");
  s = await read();
  say(s.view === "menu" && s.menuInPanel && s.title === "Menu" && s.rail !== null, `${k}: the hamburger opens the menu as a view of the side panel, titled Menu`, `view ${s.view} in panel ${s.menuInPanel} title "${s.title}"`);
  // the menu's named sections (2026-11-21): You (who I am, one row), then Add a proposal and Top proposals together under no label (Eric: "remove Make and See"), Colours, Help and about (what shows is the eye's)
  const want = ["name-chip", "menu-add", "top-button", "about-button", "more-export"];
  const rows = s.rows.map((r) => r.id).filter((id) => want.includes(id));
  say(JSON.stringify(rows) === JSON.stringify(want), `${k}: every control that is not in the bar is a row of the hamburger, in its sections' order (you, add and top together, help and about)`, rows.join(" "));
  const sections = await page.evaluate(() => [...document.querySelectorAll("#more-actions .pane-label")].filter((e) => e.getBoundingClientRect().height > 0).map((e) => e.textContent.trim()));
  say(JSON.stringify(sections) === JSON.stringify(["You", "Colours", "Help and about"]), `${k}: the menu's sections are named (no Make, no See), in the order a newcomer scans`, sections.join(" | "));
  const worded = s.rows.filter((r) => want.includes(r.id) && r.text.replace(/[^A-Za-z]/g, "").length < 4);
  say(!worded.length, `${k}: every row has its words`, worded.map((r) => `${r.id} "${r.text}"`).join(", "));
  const yOf = (id) => s.rows.find((r) => r.id === id)?.y ?? 0, rowH = yOf("more-export") - yOf("about-button");
  say(rowH > 0 && yOf("menu-add") - yOf("name-chip") > rowH + 4 && yOf("top-button") - yOf("menu-add") <= rowH + 8, `${k}: a gap stands between You and the pair, and none inside the pair (Add a proposal, Top proposals)`, `row ${rowH} you→add ${yOf("menu-add") - yOf("name-chip")} add→top ${yOf("top-button") - yOf("menu-add")}`);
  // a phone's menu sheet is no taller than 40 % of the screen (68's MENU_SHEET_VH); what does not fit scrolls inside it
  if (w <= 900) {
    const sheet = await page.evaluate(() => { const r = document.getElementById("rail").getBoundingClientRect(); return { h: r.height, screen: window.innerHeight }; });
    say(sheet.h <= sheet.screen * 0.4 + 1, `${k}: the menu's sheet takes at most 40% of the screen's height`, `${Math.round(sheet.h)} of ${sheet.screen}`);
  }
  judge("the hamburger", s); await shot("2-more");
  if (await page.evaluate(() => !document.getElementById("layers").hidden)) await press("#layers-button");

  // ── Top proposals, from wherever it is ──
  await page.evaluate(() => document.getElementById("panel-close")?.click()); await page.waitForTimeout(300);
  await press("#layers-button");
  await press("#top-button"); await page.waitForTimeout(500);
  s = await read();
  say(s.view === "top" && !s.controls.some((c) => c.in === "menu"), `${k}: the hamburger's Top proposals opens the panel's Top view and closes the hamburger`, s.view);
  judge("Top open", s); await shot("3-top");
  if (phone) { await page.evaluate(() => document.getElementById("panel-close")?.click()); await page.waitForTimeout(300); }

  // ── Add armed, then a proposal placed, undone and redone from where Undo and Redo are ──
  const placed = await page.evaluate(async () => {
    const x = window.exit12n, [fx, fy] = x.rig.state().focus;
    x.tools.select(null); x.tools.setMode("place"); await x.tools.setStyle({ typeId: "add-bench" });
    return true;
  });
  await page.waitForTimeout(400);
  s = await read();
  say(s.controls.some((c) => c.id === "tool-here" && c.in === "line"), `${k}: "Place here" is on the map's line while placing`, s.controls.filter((c) => c.in === "line").map((c) => c.id).join(" "));
  judge("placing", s); await shot("4-placing");
  const id = await page.evaluate(async (dx) => { const x = window.exit12n, [fx, fy] = x.rig.state().focus; const sub = await x.tools.placeDot(x.grid.local.toLatLon(fx + dx, fy + dx / 2)); x.tools.setMode("select"); return sub.id; }, (widths.indexOf(w) - 3) * 14 + Number(arg("shift", "0")));
  await page.waitForTimeout(900);
  s = await read();
  judge("a proposal open", s); await shot("5-proposal");
  const inMenu = true;
  await press("#layers-button");
  const undo = await page.evaluate(async (id) => {
    const x = window.exit12n, u = document.getElementById("undo-action"), r = document.getElementById("redo-action");
    const on = () => x.tools.visible().some((p) => p.id === id);
    const h = x.tools.history;
    const before = [on(), u.disabled];
    const labels = [h.undoLabel()];
    // the change is applied at the press; the camera then flies there and the placement fades, so wait for the map
    const until = async (want) => { for (let i = 0; i < 80 && on() !== want; i++) await new Promise((res) => setTimeout(res, 100)); };
    u.click(); await until(false);
    const mid = [on(), r.disabled];
    labels.push(h.redoLabel(), document.getElementById("status")?.textContent ?? "");
    r.click(); await until(true);
    return { before, mid, after: on(), labels };
  }, id);
  say(undo.before[0] && !undo.before[1] && !undo.mid[0] && !undo.mid[1] && undo.after, `${k}: Undo takes the placement off the map and Redo puts it back${inMenu ? " (from the hamburger)" : ""}`, JSON.stringify(undo));
  // after the undo and the redo the bench is on the top map again: Top lists it at the phase shown (ce5fcdb)
  await press("#top-button"); await page.waitForTimeout(600);
  const listed = await page.evaluate((id) => ({ row: !!document.querySelector(`#top-view .top-row[data-id="${id}"]`), view: document.getElementById("rail").dataset.view }), id);
  say(listed.view === "top" && listed.row, `${k}: after Undo and Redo, Top lists the bench again`, `row ${listed.row}`);
  // ── Select several: the pointer of the bar's second row turns it on, a line under the bar says so, and Done ends it ──
  if (await page.evaluate(() => !document.getElementById("layers").hidden)) await press("#layers-button");
  await page.evaluate(() => window.exit12n.tools.select(null)); await page.waitForTimeout(300);
  await press("#dock-select-several");
  s = await read();
  say(s.groupMode === true && !!s.groupLine && /^Selecting several: (tap|click) proposals, or drag a box\. ?Done$/.test(s.groupLine), `${k}: the pointer turns the mode on and a line under the bar says so with Done`, `${s.groupMode} "${s.groupLine}" view ${s.view}`)
  say(s.dotted === 0, `${k}: no dotted box shows while selecting several`, `${s.dotted}`);
  judge("selecting several", s); await shot("6-several");
  await press("#group-mode-done");
  s = await read();
  say(s.groupMode === false && s.groupLine === null, `${k}: Done ends the mode and the line goes`, `${s.groupMode} "${s.groupLine}"`);
  // ── the menu is a view of the panel: one view at a time, × shows the bare map whatever was open, and the closed map is a state of the history ──
  const view = () => page.evaluate(() => document.getElementById("rail").dataset.view);
  const blank = async () => { for (let i = 0; i < 12 && (await view()) !== "closed"; i++) { await page.evaluate(() => document.getElementById("panel-close").click()); await page.waitForTimeout(350); } return view(); };
  const settle = () => page.waitForTimeout(450);
  // (a bench of its own for the chain: after the undo and redo above, Top at the phase shown lists nothing)
  const chainId = await page.evaluate(async (dx) => { const x = window.exit12n, [fx, fy] = x.rig.state().focus; x.tools.select(null); x.tools.setMode("place"); await x.tools.setStyle({ typeId: "add-tree" }); 
    // (the editable area is a strip along the parkway since 2026-11-21: the nearest ground in it to the spot wanted)
    const want = [fx - 25 - dx, fy + 20]; let at = null;
    for (let r = 0; r <= 400 && !at; r += 3) for (let a = 0; a < 360 && !at; a += 15) { const p = [want[0] + r * Math.sin(a * Math.PI / 180), want[1] + r * Math.cos(a * Math.PI / 180)]; if (x.region.contains(p[0], p[1])) at = p; }
    if (!at) throw new Error("no editable ground within 400 m of the first view's focus");
    const sub = await x.tools.placeDot(x.grid.local.toLatLon(at[0], at[1])); x.tools.setMode("select"); return sub.id; }, widths.indexOf(w) * 9);
  await page.waitForTimeout(900);
  await page.evaluate(() => window.exit12n.tools.select(null)); await settle();
  await blank();
  const seen = [await view()];
  const note = async (name) => { seen.push(await view()); if (name) await shot(name); };
  await press("#layers-button"); await note("7-menu");
  await press("#top-button"); await settle(); await note("8-top-from-menu");
  const hadRow = await page.evaluate((id) => { const r = document.querySelector(`#top-view .top-row[data-id="${id}"]`); r?.click(); return !!r; }, chainId);
  if (!hadRow) console.log(`NOTE  ${k}: Top has no row for the chain's tree`);
  await page.waitForFunction(() => document.getElementById("rail").dataset.view === "proposal", null, { timeout: 30000 }).catch(() => {});
  await settle(); await note(null);
  const before = await page.evaluate(() => history.length);
  await page.evaluate(() => document.getElementById("panel-close").click()); await settle(); await note("9-x-shows-the-map");
  const grew = (await page.evaluate(() => history.length)) - before;
  say(JSON.stringify(seen) === JSON.stringify(["closed", "menu", "top", "proposal", "closed"]) && grew === 1, `${k}: × shows the bare map from the proposal opened over Top over the menu, as one entry of its own`, `${seen.join(" > ")} (+${grew} entries)`);
  s = await read();
  say(s.rail === null && s.view === "closed", `${k}: the blank map is a state: no panel shows`, `rail ${JSON.stringify(s.rail)}`);
  // Back after the × brings back what was closed, then each view before it; Forward goes the other way (the browser's own buttons: the bar's are the same history)
  const walkBy = async (go, n) => { const out = []; for (let i = 0; i < n; i++) { await page.evaluate(go); await settle(); out.push(await view()); } return out; };
  const backs = await walkBy(() => history.back(), 4);
  say(JSON.stringify(backs) === JSON.stringify(["proposal", "top", "menu", "closed"]), `${k}: Back after × reopens the proposal, then Top, then the menu, then the bare map`, backs.join(" > "));
  const forwards = await walkBy(() => history.forward(), 4);
  say(JSON.stringify(forwards) === JSON.stringify(["menu", "top", "proposal", "closed"]), `${k}: Forward goes the same way, ending on the bare map the × made`, forwards.join(" > "));
  // the hamburger pressed while the menu is open is the same as its ×; a switch of the eye (the bar's) leaves the menu open
  await press("#layers-button");
  const kept = await page.evaluate(async () => { document.getElementById("eye-button").click(); await new Promise((r) => setTimeout(r, 300)); const t = document.querySelector('#eye-plate input[data-layer="trees"]'); t.click(); await new Promise((r) => setTimeout(r, 300)); const v = document.getElementById("rail").dataset.view; t.click(); document.getElementById("eye-button").click(); await new Promise((r) => setTimeout(r, 300)); return v; });
  await press("#layers-button"); await settle();
  say(kept === "menu" && (await view()) === "closed", `${k}: a switch of the eye leaves the menu open, and the hamburger pressed again closes it as × does`, `after the switch ${kept}, after the hamburger ${await view()}`);
  if (errors.length) say(false, `${k}: no page errors`, errors.slice(0, 3).join(" | "));
  // the two proposals this width placed (as this page's own voter) are deleted again
  const left = await page.evaluate(async (ids) => {
    const voter = localStorage.getItem("exit12n.deviceId"), out = [];
    for (const id of ids) { const r = await fetch(`/api/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": voter } }).catch(() => null); if (!r || (r.status !== 204 && r.status !== 404)) out.push(`${id} ${r?.status ?? "no answer"}`); }
    return out;
  }, [id, chainId].filter(Boolean)).catch((e) => [String(e).slice(0, 80)]);
  if (left.length) console.log(`NOTE  ${k}: not deleted: ${left.join(", ")}`);
  await ctx.close();
}
await browser.close();
writeFileSync(`${out}/verdicts.json`, JSON.stringify({ verdicts }, null, 1));
const failed = verdicts.filter((v) => !v.ok).length;
console.log(`\n${verdicts.length - failed} of ${verdicts.length} pass`);
process.exit(failed ? 1 : 0);
