// node check-it-works/84-keep-one-panel.mjs --url http://127.0.0.1:<vite>/ [--api <own votes API>] [--shots dir] [--gl swiftshader|metal]
// The panel+phases round's one panel (Track C), at 1280 px and at 390 px (an iPhone 13), driven headlessly:
//   One panel: exactly one panel element (#rail[data-panel]), no window buttons, no top-list popover, no horizontal scroll;
//     closed at the first load on a desk and on a phone (Eric, 2026-11-22: nothing open by default); Top proposals opens it, on a desk
//     as a 390 px floating panel at the left below the two-row bar, on a phone as a bottom panel.
//   Views: a proposal (the card, in the panel's proposal view), Top (rows, the stepper where there is more than one
//     phase), Mine ("N objects placed · turn N"), and, where the
//     selection of several is there (Track D), the joint ("N selected", Vote for all together).
//   History: ‹ and › are the browser's Back and Forward: opened Top, then A, then B, ‹ shows A, the browser's Back shows
//     Top, › and the browser's Forward come back; the address carries ?p= and ?panel=.
//   History of states (2026-11-21): one view at a time; × shows the bare map from every view; Back brings back what was closed,
//     then the one before it, Forward goes the other way, and › is dimmed with nothing forward: Menu, Top from it, ×, ‹, ‹, ›, ×.
//   Detents (phone): a proposal peeks (its title and vote row inside the panel, the map above it usable), the handle opens
//     it to its content (at most 60 % of the height, since 2026-11-21) and back; Top opens; a drag of the handle moves it.
//   Select several: on a desk only the panel's own button shows; on a phone with the panel closed the dock's (44 px or
//     more, clear of its neighbours) turns group mode on and off, aria-pressed in step with the head's.
//   Swipe on the card (phone): the card keeps horizontal drags (touch-action pan-y), so a swipe right goes back, left forward.
// Every view at both widths is shot into --shots (default: ../artifacts-c beside the plan). Its two proposals go to the
// page's own API (or --api) under voters of their own and are deleted in a `finally`. Refuses the shared API (:5112).
// Run it under the machine-wide lock: lockf -k -t 1200 /tmp/exit12n-headless.lock node check-it-works/84-keep-one-panel.mjs --url … --api …
import { chromium, devices } from "playwright";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const shots = opt("--shots", "shots/84-keep-one-panel");
mkdirSync(shots, { recursive: true });
const base = new URL(opt("--url", "http://localhost:5173/"));
base.searchParams.set("name", "Panel Checker");
base.searchParams.set("tip", "0");
// This panel-flow check starts from its ordinary Top/closed state. Account prompting has
// its own full acceptance check (89), so use the local fake identity when one is available.
base.searchParams.set("fakeSub", "check84-panel");
base.searchParams.set("fakeEmail", "check84@example.org");
let api = opt("--api", null);
if (/:5112\b/.test(api ?? base.toString()) && !args.includes("--allow-shared")) { console.error("Refusing the shared API (:5112): pass --api to your own, or --allow-shared"); process.exit(2); }
const gl = opt("--gl", "swiftshader");
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];
const browser = await chromium.launch({ headless: true, args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const skip = (name, why) => console.log(`${name}: SKIP (${why})`);
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
async function step(name, fn) { try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; } }

const author = `check84-${Math.random().toString(36).slice(2)}`;
const seeded = [];
const placements = new Map();
const post = (path, voter, body, method = "POST") => fetch(`${api}${path}`, { method, headers: { "Content-Type": "application/json", "X-Voter-Id": voter }, body: body ? JSON.stringify(body) : undefined }).then((r) => { if (!r.ok) throw new Error(`${method} ${path} ${r.status}`); return r.status === 204 ? null : r.json(); });

async function context(kind) {
  const ctx = await browser.newContext(kind === "phone" ? { ...devices["iPhone 13"], deviceScaleFactor: 1 } : { viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } });
  const p = await ctx.newPage();
  p.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
  p.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  p.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !m.text().includes("ERR_CONNECTION_RESET")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  return p;
}
const ready = (p) => p.waitForFunction(() => window.exit12n?.state?.phase === "ready" && !!window.exit12n.visits && !!document.getElementById("rail")?.dataset.panel, null, { timeout: 240_000 });
const need = (p, what, fn, arg, ms = 15_000) => p.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => { throw new Error(`${what}: not within ${ms / 1000} s`); });
const shot = (p, name) => p.screenshot({ path: `${shots}/${name}.png`, timeout: 60_000 }).catch((e) => console.log(`screenshot ${name} skipped: ${firstLine(e)}`));
const settled = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 120)))));
// A control wherever the page keeps it. With the one bar (Exit 12N since 2026-11-20) only the name, the hamburger, Add and
// the microphone are on screen: everything else is a worded row of the hamburger (#layers, opened by #layers-button), so a
// control that is not on screen is reached by opening the hamburger first, and the hamburger is put away after the press.
const onScreen = (p, sel) => p.evaluate((sel) => { const e = document.querySelector(sel); if (!e) return false; const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && !e.closest("[hidden]"); }, sel);
const menuOpen = (p) => p.evaluate(() => { const m = document.getElementById("layers"); return !!m && !m.hidden; });
const pressAt = async (p, sel, touch) => { const l = p.locator(sel).first(); await l.scrollIntoViewIfNeeded().catch(() => {}); const b = await l.boundingBox(); if (!b) throw new Error(`${sel} is not on screen`); const x = b.x + b.width / 2, y = b.y + b.height / 2; if (touch) await p.touchscreen.tap(x, y); else await p.mouse.click(x, y); };
const reach = async (p, sel, touch) => {
  if (await onScreen(p, sel)) return false;
  if (!(await menuOpen(p))) { await pressAt(p, "#layers-button", touch); await settled(p); }
  if (!(await onScreen(p, sel))) throw new Error(`${sel} is neither on screen nor a row of the hamburger`);
  return true;
};
const press = async (p, sel, touch) => {
  const viaMenu = sel !== "#layers-button" && await reach(p, sel, touch);
  await pressAt(p, sel, touch);
  if (viaMenu) { await settled(p); if (await menuOpen(p)) { await pressAt(p, "#layers-button", touch); await settled(p); } }
};

/** What the verdicts read of the panel. */
const look = (p) => p.evaluate(() => {
  const box = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height }; };
  const shown = (el) => !!el && !el.closest("[hidden]") && el.getBoundingClientRect().width > 0 && getComputedStyle(el).display !== "none" && getComputedStyle(el).visibility !== "hidden";
  const rail = document.getElementById("rail");
  const view = [...document.querySelectorAll(".panel-view")].find((v) => shown(v));
  return { w: innerWidth, h: innerHeight, scrollW: document.documentElement.scrollWidth, panels: document.querySelectorAll("[data-panel]").length,
    windowButtons: document.querySelectorAll(".window-button").length, topList: shown(document.getElementById("top-list")),
    rail: { shown: shown(rail), box: box(rail), detent: rail?.dataset.detent, view: rail?.dataset.view, closed: !!rail?.dataset.closed },
    toolbar: box(document.getElementById("toolbar")), title: document.getElementById("panel-title")?.textContent ?? "", viewShown: view?.dataset.view ?? null,
    back: { shown: shown(document.getElementById("panel-back")), disabled: document.getElementById("panel-back")?.disabled }, forward: { disabled: document.getElementById("panel-forward")?.disabled },
    cast: box(document.getElementById("cast")), search: location.search, histLen: history.length, state: history.state };
});

async function seed() {
  const page = await context("desk");
  await page.goto(base.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => !!window.exit12n?.grid && !!window.exit12n.sampleHeight, null, { timeout: 240_000 });
  const spots = await page.evaluate(async () => {
    const r = (v) => Math.round(v * 100) / 100;
    const z = async (x, y) => { const { lat, lon } = window.exit12n.grid.local.toLatLon(x, y); return r(await window.exit12n.sampleHeight(lat, lon)); };
    const bench = (x, y) => ({ id: crypto.randomUUID(), kind: "point", typeId: "bench", widthM: 1.8, lengthM: 0.6, shape: "square", rotationDeg: 0, color: "#8a6d3b", coords: [[x, y, 0]] });
    const a = bench(-98, -104), b = bench(-122, -96);
    a.coords[0][2] = await z(-98, -104); b.coords[0][2] = await z(-122, -96);
    return { a, b };
  });
  await page.context().close();
  for (const [k, s] of Object.entries(spots)) { await post("/submissions", `${author}-${k}`, s); seeded.push(s.id); for (let i = 0; i < (k === "a" ? 3 : 2); i++) await post(`/submissions/${s.id}/vote`, `${author}-up-${k}-${i}`, { dir: 1 }); }
  return spots;
}

async function run(kind, spots) {
  const phone = kind === "phone", touch = phone, W = phone ? "390" : "1280";
  const page = await context(kind);
  await page.goto(base.toString(), { waitUntil: "load" });
  await ready(page);
  // R1–R3: a newcomer sees nobody else's proposals until making a placement.
  // (the page is signed in through the stand-in, so the placement is the account's: the page's own identity sends it)
  const placementId = `panel-turn-${kind}-${Date.now()}`;
  const asMe = (method, path, body) => page.evaluate(async ([method, path, body]) => {
    const h = { "Content-Type": "application/json", "X-Voter-Id": localStorage.getItem("exit12n.deviceId") }, t = localStorage.getItem("exit12n.session");
    if (t) h.Authorization = `Bearer ${t}`;
    const r = await fetch(`${window.exit12n?.apiBase ?? "/api"}${path}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
    return r.status;
  }, [method, path, body]);
  const placed = await asMe("POST", "/submissions", { id: placementId, kind: "point", typeId: "add-bench", widthM: 1.8, shape: "square", color: "#777777", coords: [[-360, -560, 0]], createdAt: Date.now(), votes: [] });
  if (placed >= 300) throw new Error(`the visitor's placement was refused (${placed})`);
  await page.evaluate(() => window.exit12n.tools.refreshMe?.());
  await page.evaluate(() => window.exit12n.tools.refresh());
  await need(page, "the seeded proposals", (ids) => ids.every((id) => window.exit12n.tools.submissions().some((s) => s.id === id)), seeded, 30_000);
  await settled(page);
  const tag = (s) => `${kind}-${s}`;

  await step(`${kind}: One panel`, async () => {
    // nothing opens by itself (Eric, 2026-11-22): the first load is the bar and the map, on a desk as on a phone
    const f = await look(page);
    const ok = f.panels === 1 && f.windowButtons === 0 && !f.topList && f.scrollW <= f.w && f.rail.closed && !f.rail.shown;
    say(`${kind}: One panel`, ok, "one panel element, closed at the first load (the bar and the map only), no window buttons, no popover, no horizontal scroll", JSON.stringify(f));
    await shot(page, tag("0-closed"));
    if (!phone) {
      // a desk's Top proposals is one press away: a 390 px floating panel at the left below the two-row bar
      await press(page, "#top-button", false);
      await need(page, "the Top view", () => document.getElementById("rail").dataset.view === "top" && !document.getElementById("rail").dataset.closed, null, 10_000);
      await settled(page);
      const g = await look(page), rb = g.rail.box;
      say(`${kind}: Top from its row`, g.rail.shown && g.viewShown === "top" && g.title === "Top proposals" && rb.left >= -0.5 && rb.top >= g.toolbar.bottom - 0.5 && Math.abs(rb.width - 390) <= 2, `${Math.round(rb.width)} px at the left below the bar, on Top proposals`, JSON.stringify(g));
      await shot(page, tag("1-top"));
    }
  });

  // Top: its control on a phone (a row of the hamburger with the one bar, the dock's button before); already there on a desk
  await step(`${kind}: Top view`, async () => {
    if (phone) { await press(page, "#top-button", touch); await need(page, "Top in the panel", () => document.getElementById("rail").dataset.view === "top"); }
    await settled(page);
    const f = await look(page);
    const rows = await page.evaluate(() => [...document.querySelectorAll("#top-view .top-row")].map((b) => b.dataset.id));
    const ok = f.viewShown === "top" && f.title === "Top proposals" && rows.length >= 2 && rows[0] === spots.a.id && f.scrollW <= f.w && (!phone || f.rail.detent === "open");
    say(`${kind}: Top view`, ok, `${rows.length} rows, the better-voted first${phone ? ", open" : ""}`, JSON.stringify({ rows, f }));
    // a phone's list is five rows tall (84's PHONE_TOP_ROWS; the rest scrolls inside it): the window shows no more, and it is no taller than they are
    if (phone) {
      const win = await page.evaluate(() => { const w = document.querySelector("#top-view .top-scroll"), r = document.querySelector("#top-view .top-row"); return w && r ? { h: w.getBoundingClientRect().height, row: r.getBoundingClientRect().height, rows: w.querySelectorAll(".top-row").length, scrolls: w.scrollHeight > w.clientHeight + 1 } : null; });
      say(`${kind}: Top view, five rows`, !!win && win.h <= 5 * win.row + 1 && (win.rows <= 5 || win.scrolls), JSON.stringify(win));
    }
    await shot(page, tag("2-top"));
  });

  // the Top header reads in full: the title is not cut, nothing in the row overlaps, every button in it is a touch target
  await step(`${kind}: Top header`, async () => {
    const widths = phone ? [360, 390, 430] : [null];
    const rows = [];
    for (const w of widths) {
      if (w) { await page.setViewportSize({ width: w, height: 844 }); await settled(page); }
      rows.push({ w, ...(await page.evaluate((isPhone) => {
        const title = document.getElementById("panel-title"), head = document.getElementById("panel-head");
        const kids = [...head.querySelectorAll("button")].filter((b) => b.getBoundingClientRect().width > 0);
        const boxes = kids.map((b) => ({ id: b.id, r: b.getBoundingClientRect() })), t = title.getBoundingClientRect();
        const clash = [];
        for (let i = 0; i < boxes.length; i++) {
          const a = boxes[i].r;
          if (a.left < t.right - 0.5 && a.right > t.left + 0.5 && a.top < t.bottom - 0.5 && a.bottom > t.top + 0.5) clash.push(boxes[i].id + "/title");
          for (let j = i + 1; j < boxes.length; j++) { const b = boxes[j].r; if (a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5) clash.push(boxes[i].id + "/" + boxes[j].id); }
        }
        const small = isPhone ? boxes.filter((b) => b.r.width < 31.5 || b.r.height < 31.5).map((b) => b.id + ":" + Math.round(b.r.width) + "x" + Math.round(b.r.height)) : [];
        const headBox = head.getBoundingClientRect();
        return { text: title.textContent, cut: title.scrollWidth > title.clientWidth + 0.5, clash, small, within: boxes.every((b) => b.r.right <= window.innerWidth + 0.5 && b.r.left >= -0.5) && t.right <= headBox.right + 0.5, buttons: boxes.map((b) => b.id) };
      }, phone)) });
    }
    if (phone) { await page.setViewportSize({ width: 390, height: 844 }); await settled(page); }
    const ok = rows.every((r) => r.text === "Top proposals" && !r.cut && !r.clash.length && !r.small.length && r.within);
    say(`${kind}: Top header`, ok, phone ? "at 360, 390 and 430 px the title reads Top proposals in full, nothing in the row overlaps, every button is the bar's square, 32 px or more (a finger's 44 px of press reaches past it: x12-style 'every button the size of the bar's', Eric 11/21)" : "on a desk the title reads in full with nothing overlapping", JSON.stringify(rows));
  });

  // a row opens its proposal (a flight, then the card in the panel)
  await step(`${kind}: Proposal view`, async () => {
    await press(page, `#top-view .top-row[data-id="${spots.a.id}"]`, touch);
    await need(page, "the proposal view", (id) => window.exit12n.state.selectedSubmissionId === id && document.getElementById("rail").dataset.view === "proposal", spots.a.id, 40_000);
    await settled(page);
    const f = await look(page);
    const inside = await page.evaluate(() => !!document.querySelector("#panel-proposal #draw-card"));
    const short = spots.a.id.replace(/-/g, "").slice(0, 8);
    const ok = f.viewShown === "proposal" && /^bench$/i.test(f.title) && inside && f.search.includes(`p=${short}`) && f.back.disabled === false && f.scrollW <= f.w
      && (!phone || (f.rail.detent === "peek" && f.cast && f.cast.bottom <= f.rail.box.bottom + 1 && f.rail.box.height < 0.4 * f.h));
    say(`${kind}: Proposal view`, ok, phone ? `the card in the panel, peeking (${Math.round(f.rail.box.height)} px of ${f.h}) with its vote row inside, address ?p=${short}` : `the card in the panel, titled by the proposal, address ?p=${short}, ‹ enabled`, JSON.stringify(f));
    await shot(page, tag("3-proposal"));
  });

  if (phone) await step("phone: Detents", async () => {
    const h = (await look(page)).h;
    await press(page, "#panel-handle", true);
    await settled(page);
    const open = await look(page);
    // since 2026-11-21 (panel-fit) a sheet is as tall as its content, up to 60 % of the height: open is taller than peek and no taller than the cap
    const openOk = open.rail.detent === "open" && open.rail.box.height <= 0.6 * h + 2;
    await shot(page, tag("3b-proposal-open"));
    await press(page, "#panel-handle", true);
    await settled(page);
    const peek = await look(page);
    // a drag of the handle up opens it, a drag down peeks it
    const hb = await page.locator("#panel-handle").boundingBox();
    const cdp = await page.context().newCDPSession(page);
    const touchTo = async (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    const x = hb.x + hb.width / 2, y = hb.y + hb.height / 2;
    await touchTo("touchStart", x, y); for (let i = 1; i <= 6; i++) await touchTo("touchMove", x, y - i * 30); await touchTo("touchEnd", x, y - 180);
    await settled(page);
    const dragged = await look(page);
    const hb2 = await page.locator("#panel-handle").boundingBox();
    const x2 = hb2.x + hb2.width / 2, y2 = hb2.y + hb2.height / 2;
    await touchTo("touchStart", x2, y2); for (let i = 1; i <= 6; i++) await touchTo("touchMove", x2, y2 + i * 30); await touchTo("touchEnd", x2, y2 + 180);
    await settled(page);
    const down = await look(page);
    const ok = openOk && open.rail.box.height >= peek.rail.box.height - 1 /* a proposal whose whole line fits the peek (the card row, 2026-11-21) opens to the same height */ && peek.rail.detent === "peek" && dragged.rail.detent === "open" && down.rail.detent === "peek";
    const handleBox = await page.locator("#panel-handle").boundingBox();
    const handleOk = !!handleBox && handleBox.height >= 44 && handleBox.width >= 44;
    say("phone: Handle target", handleOk, "the handle is at least 44 × 44 px (a touch target)", JSON.stringify(handleBox));
    say("phone: Detents", ok, `the handle opens the proposal to ${Math.round(open.rail.box.height)} px (its content, at most 60 % of ${h}) and back to peek; a drag up opens it and a drag down peeks it`, JSON.stringify({ open: open.rail, peek: peek.rail, dragged: dragged.rail, down: down.rail }));
    await cdp.detach();
  });

  // a second proposal, then ‹ › and the browser's Back and Forward
  await step(`${kind}: History`, async () => {
    await page.evaluate((id) => window.exit12n.tools.select(id), spots.b.id);
    await need(page, "the second proposal", (id) => document.getElementById("rail").dataset.view === "proposal" && window.exit12n.state.selectedSubmissionId === id, spots.b.id);
    const at = async () => (await look(page)).search + "|" + (await look(page)).viewShown;
    const sh = (id) => id.replace(/-/g, "").slice(0, 8);
    const sel = () => page.evaluate(() => window.exit12n.state.selectedSubmissionId);
    const trail = [];
    trail.push(["on B", await sel() === spots.b.id]);
    await press(page, "#panel-back", touch);
    await need(page, "‹ to reach A", (id) => window.exit12n.state.selectedSubmissionId === id, spots.a.id, 40_000);
    trail.push(["‹ shows A", (await look(page)).search.includes(`p=${sh(spots.a.id)}`)]);
    await page.goBack();
    await need(page, "the browser's Back to reach Top", () => document.getElementById("rail").dataset.view === "top" || document.getElementById("rail").dataset.closed === "1");
    const afterBack = await look(page);
    trail.push(["Back shows Top (or closed on a phone)", phone ? afterBack.rail.closed || afterBack.viewShown === "top" : afterBack.viewShown === "top"]);
    trail.push(["no proposal selected", (await sel()) === null]);
    trail.push(["› is enabled", afterBack.forward.disabled === false]);
    if (!afterBack.rail.closed) await press(page, "#panel-forward", touch); else await page.goForward();
    await need(page, "› to reach A", (id) => window.exit12n.state.selectedSubmissionId === id, spots.a.id, 40_000);
    await page.goForward();
    await need(page, "the browser's Forward to reach B", (id) => window.exit12n.state.selectedSubmissionId === id, spots.b.id, 40_000);
    const end = await look(page);
    trail.push(["Forward shows B and › is disabled", end.search.includes(`p=${sh(spots.b.id)}`) && end.forward.disabled === true]);
    void at;
    say(`${kind}: History`, trail.every(([, ok]) => ok), "‹ ›, the browser's Back and Forward walked Top, A, B and back as one stack", JSON.stringify(trail));
    await settled(page);
  });

  // one view at a time, × shows the bare map from every view, and the closed map is a state of the history (Eric, 2026-11-21)
  await step(`${kind}: History of states`, async () => {
    const now = () => page.evaluate(() => { const r = document.getElementById("rail"); return r.dataset.closed ? "closed" : r.dataset.view; });
    const fwd = () => page.evaluate(() => document.getElementById("panel-forward").disabled);
    const bck = () => page.evaluate(() => document.getElementById("panel-back").disabled);
    const trail = [];
    const is = async (name, want, extra = true) => { await need(page, name, (w) => { const r = document.getElementById("rail"); return (r.dataset.closed ? "closed" : r.dataset.view) === w; }, want, 10_000); await settled(page); trail.push([name, (await now()) === want && extra]); };
    await page.evaluate(() => window.exit12n.tools.select(null));
    await is("a bare map to start from", "closed");
    await press(page, "#layers-button", touch); await is("Menu opens", "menu");
    await press(page, "#top-button", touch); await is("Top opens from it, in its place", "top", (await page.evaluate(() => document.querySelectorAll("#rail .panel-view:not([hidden])").length)) === 1);
    await press(page, "#panel-close", touch); await is("× shows the bare map", "closed", (await fwd()) === true && (await bck()) === false);
    await press(page, "#panel-back", touch); await is("Back reopens Top", "top");
    await press(page, "#panel-back", touch); await is("Back again shows the Menu", "menu");
    await press(page, "#panel-forward", touch); await is("Forward shows Top", "top", (await fwd()) === false);
    await press(page, "#panel-close", touch); await is("× from there shows the bare map", "closed", (await fwd()) === true);
    await page.keyboard.press("Escape"); await settled(page);
    trail.push(["Escape on a bare map changes nothing", (await now()) === "closed"]);
    await press(page, "#layers-button", touch); await is("Menu again", "menu");
    await press(page, "#top-button", touch); await is("Top again", "top");
    if (!touch) { await page.keyboard.press("Escape"); await is("Escape does what × does", "closed"); }
    say(`${kind}: History of states`, trail.every(([, ok]) => ok), "Menu, Top from it in its place, × the bare map with › dimmed, ‹ Top, ‹ Menu, › Top, × the bare map again; Escape does what × does", JSON.stringify(trail));
  });

  // Mine is part of who I am (2026-11-21): the bar's person opens the one view, signed in here, with my placements and my votes
  await step(`${kind}: Mine view`, async () => {
    await page.evaluate(() => document.getElementById("bar-account-button").click());
    await need(page, "the view of who I am", () => document.getElementById("rail").dataset.view === "account");
    await settled(page);
    const f = await look(page);
    const text = await page.evaluate(() => document.getElementById("panel-account")?.innerText ?? "");
    const line = await page.evaluate(() => document.getElementById("mine-line")?.textContent ?? "");
    const ok = f.viewShown === "account" && f.title === "Account" && (/\d+ objects? placed|No objects placed/.test(line)) && /turn \d+/.test(line) && /my votes/i.test(text) && f.search.includes("panel=account") && f.scrollW <= f.w;
    say(`${kind}: Mine view`, ok, `the person's view (Account) says "${line}" and lists my votes, address ?panel=account`, JSON.stringify({ text: text.slice(0, 200), f }));
    await shot(page, tag("4-mine"));
  });

  // the joint, where Track D's selection of several is there
  await step(`${kind}: Joint view`, async () => {
    const has = await page.evaluate(() => typeof window.exit12n.tools.selectIds === "function");
    if (!has) { skip(`${kind}: Joint view`, "the selection of several (Track D) is not in this build yet"); return; }
    await page.evaluate(([a, b]) => window.exit12n.tools.selectIds([a, b]), [spots.a.id, spots.b.id]);
    await need(page, "the joint view", () => document.getElementById("rail").dataset.view === "joint");
    await settled(page);
    const f = await look(page);
    const rows = await page.evaluate(() => document.querySelectorAll("#joint-view [data-member]").length);
    const all = await page.evaluate(() => document.getElementById("joint-all")?.textContent ?? "");
    say(`${kind}: Joint view`, f.title === "2 selected" && rows === 2 && all === "Vote for all together" && f.search.includes("j=") && f.scrollW <= f.w, "two selected, Vote for all together, address ?j=", JSON.stringify({ f, rows, all }));
    await shot(page, tag("6-joint"));
  });

  // Select several, where a visitor meets it. With the one bar it is a worded row of the hamburger and nothing else: the
  // dotted box is on no screen, panel head included (Eric, 2026-11-20), and while the mode is on a line under the bar says
  // so, with Done to leave it. Before the one bar: the panel's head on a desk, the dock on a phone.
  await step(`${kind}: Select several`, async () => {
    if (!(await page.evaluate(() => !!document.querySelector("[data-select-several]")))) { skip(`${kind}: Select several`, "the selection of several is off in this build"); return; }
    await page.evaluate(() => { window.exit12n.tools.select(null); });
    await settled(page);
    const oneBar = await page.evaluate(() => document.body.hasAttribute("data-one-bar"));
    const facts = () => page.evaluate(() => {
      const shown = (el) => { if (!el) return false; const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && !el.closest("[hidden]"); };
      const box = (el) => { const r = el?.getBoundingClientRect(); return r ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } : null; };
      const head = document.getElementById("select-several"), dock = document.getElementById("dock-select-several"), line = document.getElementById("group-mode-line"), done = document.getElementById("group-mode-done");
      return { head: shown(head), dock: shown(dock), dockBox: box(dock), pressedHead: head?.getAttribute("aria-pressed"), pressedDock: dock?.getAttribute("aria-pressed"), group: !!window.exit12n.state.groupMode,
        line: shown(line), lineText: (line?.textContent ?? "").trim().slice(0, 80), doneBox: shown(done) ? box(done) : null, glyphs: [...document.querySelectorAll(".ss-glyph")].filter(shown).length,
        all: [...document.querySelectorAll("[data-select-several]")].length, w: innerWidth };
    });
    const f0 = await facts();
    if (oneBar) {
      // the pointer of the bar's second row (Eric, 2026-11-21): an icon in the bar, one of its squares, not a row of the menu
      const row = await facts();
      const inBar = await page.evaluate(() => !!document.querySelector("#toolbar #dock-select-several") && !document.querySelector("#more-actions #dock-select-several, #layers #dock-select-several") && (document.getElementById("dock-select-several").textContent ?? "").trim() === "");
      await shot(page, tag("0b-select-several-pointer"));
      await pressAt(page, "#dock-select-several", touch); await settled(page);
      const on = await facts();
      await shot(page, tag("0c-selecting-several"));
      if (on.doneBox) { await pressAt(page, "#group-mode-done", touch); await settled(page); }
      const off = await facts();
      const big = row.dockBox && row.dockBox.w >= 32 && row.dockBox.h >= 32 && Math.abs(row.dockBox.w - row.dockBox.h) <= 1 && (!on.doneBox || (on.doneBox.w >= 31.5 && on.doneBox.h >= 31.5) || !phone);
      say(`${kind}: Select several`, !f0.head && f0.dock && f0.glyphs === 0 && !f0.line && inBar && big
        && on.group && on.line && /selecting several/i.test(on.lineText) && !!on.doneBox && on.glyphs === 0 && on.pressedDock === "true" && !off.group && !off.line && off.pressedDock === "false",
        `the dotted box is nowhere on screen; Select several is the pointer in the bar's second row (a 32 px square or more, an icon alone, no menu row); on, a line under the bar reads "${on.lineText.slice(0, 40)}…" with Done, and Done turns it off`, JSON.stringify({ f0, row, on, off }));
      return;
    }
    if (!phone) { say(`${kind}: Select several`, f0.head && !f0.dock, "on a desk the panel's own button is the one on show (the dock's stays away)", JSON.stringify(f0)); return; }
    const tapDock = async () => { const b = await page.locator("#dock-select-several").boundingBox(); await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); };
    await shot(page, "phone-0b-dock");
    await tapDock(); await settled(page);
    const on = await facts();
    await tapDock(); await settled(page);
    const off = await facts();
    const big = f0.dockBox && f0.dockBox.w >= 44 && f0.dockBox.h >= 44 && f0.dockBox.x >= 0 && f0.dockBox.x + f0.dockBox.w <= f0.w;
    const overlap = await page.evaluate(() => { const a = document.getElementById("dock-select-several").getBoundingClientRect(); return [...document.querySelectorAll("#dock button, #dock .tool")].filter((e) => e.id !== "dock-select-several" && e.getBoundingClientRect().width > 0).filter((e) => { const b = e.getBoundingClientRect(); return a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1; }).map((e) => e.id || e.className); });
    say(`${kind}: Select several`, f0.dock && !f0.head && big && !overlap.length && f0.all === 2 && on.group && on.pressedDock === "true" && on.pressedHead === "true" && !off.group && off.pressedDock === "false" && off.pressedHead === "false",
      "with the panel closed the dock's Select several is on screen (44 px or more, clear of its neighbours); a tap turns group mode on and a second tap off, aria-pressed in step on both buttons", JSON.stringify({ f0, on, off, overlap }));
  });

  if (phone) await step("phone: Swipe on the card", async () => {
    await page.evaluate(([a, b]) => { window.exit12n.tools.select(a); window.exit12n.tools.select(b); }, [spots.a.id, spots.b.id]);
    await need(page, "the proposal view", (id) => document.getElementById("rail").dataset.view === "proposal" && window.exit12n.state.selectedSubmissionId === id, spots.b.id);
    await settled(page);
    // --break-pan-y: put back the browser's own horizontal pan on the card, to see this verdict fail as it did before the fix
    if (args.includes("--break-pan-y")) await page.addStyleTag({ content: "#draw-card { touch-action: pan-x pan-y !important; }" });
    const touchAction = await page.evaluate(() => getComputedStyle(document.getElementById("draw-card")).touchAction);
    const cdp = await page.context().newCDPSession(page);
    const swipe = async (dx) => {
      // (the proposal's name is the window's title since 2026-11-21: the card's own first line is what it is, or its family and author)
      // (those ids are gone: take the first line of words in the card that is not a button or in one)
      const b = await page.evaluate(() => { const e = [...document.querySelectorAll("#draw-card *")].find((n) => !n.closest("button, input, select, textarea, a") && n.children.length === 0 && (n.textContent ?? "").trim().length > 3 && n.getBoundingClientRect().width > 20); const r = e?.getBoundingClientRect(); return r && { x: r.x, y: r.y, width: r.width, height: r.height }; });
      const x = b.x + b.width / 2, y = b.y + b.height / 2, send = (type, px) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: px, y }] });
      await send("touchStart", x); for (let i = 1; i <= 8; i++) await send("touchMove", x + (dx * i) / 8); await send("touchEnd", x);
    };
    const sel = () => page.evaluate(() => window.exit12n.state.selectedSubmissionId);
    await swipe(140);
    const back = await page.waitForFunction((id) => window.exit12n.state.selectedSubmissionId === id, spots.a.id, { timeout: 8000 }).then(() => true, () => false);
    await settled(page);
    await swipe(-140);
    const forward = await page.waitForFunction((id) => window.exit12n.state.selectedSubmissionId === id, spots.b.id, { timeout: 8000 }).then(() => true, () => false);
    await cdp.detach();
    say("phone: Swipe on the card", back && forward && touchAction === "pan-y", "the card keeps horizontal drags (touch-action pan-y): a swipe to the right went back to A, a swipe to the left forward to B", JSON.stringify({ touchAction, back, forward, now: await sel() }));
  });

  // What is on screen stays where it is when the panel closes or opens: the bar's controls keep their rectangles, and the
  // map's cluster keeps clear of the panel (with the dock of before: its buttons, centred once beside the open panel)
  if (!phone) await step("desk: Dock stays still", async () => {
    // tapping the empty map deselects, and that closes the proposal's view to the bare map (2026-11-21); the Top view is opened by its own row
    await page.evaluate(() => window.exit12n.tools.select(null));
    await need(page, "the panel closed by the deselection", () => !!document.getElementById("rail").dataset.closed, null, 10_000);
    await press(page, "#top-button", false);
    await need(page, "the Top view", () => document.getElementById("rail").dataset.view === "top" && !document.getElementById("rail").dataset.closed, null, 10_000);
    await settled(page);
    const oneBar = await page.evaluate(() => document.body.hasAttribute("data-one-bar"));
    const ids = oneBar ? ["layers-button", "tool-add", "voice-mic"] : ["top-button", "trees-buildings", "tool-add"];
    const rect = () => page.evaluate((ids) => ids.map((id) => { const r = document.getElementById(id)?.getBoundingClientRect(); return r ? [id, Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] : [id]; }), ids);
    const clear = () => page.evaluate(() => { const c = document.getElementById("map-cluster")?.getBoundingClientRect(), r = document.getElementById("rail"), p = r.getBoundingClientRect(); return !c || !!r.dataset.closed || c.right <= p.left + 1 || c.left >= p.right - 1 || c.bottom <= p.top + 1 || c.top >= p.bottom - 1; });
    const open = await rect(), clearOpen = await clear();
    // × shows the bare map from whatever view is open, in one press (2026-11-21)
    await page.click("#panel-close"); await settled(page);
    if (!(await page.evaluate(() => !!document.getElementById("rail").dataset.closed))) throw new Error("× did not close the panel in one press");
    await need(page, "the panel closed", () => !!document.getElementById("rail").dataset.closed, null, 10_000);
    await settled(page);
    const closed = await rect();
    await press(page, "#top-button", false);
    await need(page, "the panel open again", () => !document.getElementById("rail").dataset.closed, null, 10_000);
    await settled(page);
    const again = await rect(), clearAgain = await clear();
    const still = JSON.stringify(open) === JSON.stringify(closed) && JSON.stringify(open) === JSON.stringify(again);
    say("desk: Dock stays still", still && open.every((r) => r.length === 5) && clearOpen && clearAgain, oneBar ? "the bar's controls kept their rectangles with the panel open, closed and open again, and the map's cluster stands clear of the panel" : "the dock's buttons kept their rectangles with the panel open, closed and open again", JSON.stringify({ open, closed, again, clearOpen, clearAgain }));
  });

  // one sheet at a time: the camera tip over a proposal puts the panel away while it is up (a phone), and the panel comes back as it was; the tip's × is a 44 px target
  await step(`${kind}: Tip over the panel`, async () => {
    // this run's address says tip=0 (no camera tip is built): load the page the way a visitor meets it
    const open = new URL(base); open.searchParams.delete("tip");
    await page.goto(open.toString(), { waitUntil: "load" });
    await ready(page);
    await need(page, "the seeded proposals", (ids) => ids.every((id) => window.exit12n.tools.submissions().some((s) => s.id === id)), seeded, 30_000);
    await page.evaluate(() => document.getElementById("camera-tip-close")?.click());   // the tip a phone opens on load
    await page.evaluate((id) => window.exit12n.tools.select(id), spots.a.id);
    await need(page, "the proposal view", (id) => document.getElementById("rail").dataset.view === "proposal" && window.exit12n.state.selectedSubmissionId === id, spots.a.id);
    await settled(page);
    const before = await look(page);
    // How to move the view is a view of the window (2026-11-21), not a plate over it: it opens in place of the proposal, its × shows the bare map, and Back brings back the help and then the proposal
    await page.evaluate(() => document.getElementById("help-button").click());
    await need(page, "How to move the view", () => document.getElementById("rail").dataset.view === "help", null, 10_000);
    await settled(page);
    const during = await look(page);
    const x = await page.locator("#panel-close").boundingBox();
    await page.evaluate(() => document.getElementById("panel-close").click());
    await need(page, "the bare map", () => !!document.getElementById("rail").dataset.closed && window.exit12n.state.selectedSubmissionId === null, null, 10_000);
    const bare = await look(page);
    await press(page, "#panel-back", touch);
    await need(page, "How to move the view again", () => document.getElementById("rail").dataset.view === "help", null, 10_000);
    await press(page, "#panel-back", touch);
    await need(page, "the proposal again", (v) => document.getElementById("rail").dataset.view === v, before.rail.view, 10_000);
    await settled(page);
    const after = await look(page);
    const target = !!x && (!phone || (x.width >= 31.5 && x.height >= 31.5));
    const cameBack = bare.rail.closed && after.rail.shown && after.rail.view === before.rail.view && after.rail.detent === before.rail.detent && after.title === before.title;
    say(`${kind}: Tip over the panel`, target && cameBack && during.rail.shown && during.title === "How to move the view" && !(await page.evaluate(() => !!document.getElementById("camera-tip") && !document.getElementById("camera-tip").hidden && document.getElementById("camera-tip").classList.contains("plate"))),
      `How to move the view opened in the window in place of the proposal, its close${phone ? " (the bar's square, 32 px or more)" : ""} showed the bare map, and Back twice (the help, then the proposal) brought the proposal back as it was (same view, detent, title)`, JSON.stringify({ x, before: before.rail, during: { ...during.rail, title: during.title }, after: after.rail }));
  });

  await step(`${kind}: No horizontal scroll`, async () => {
    const f = await look(page);
    say(`${kind}: No horizontal scroll`, f.scrollW <= f.w, `${f.scrollW} px wide in ${f.w}`);
  });
  await asMe("DELETE", `/submissions/${placementId}`).catch((e) => console.log(`could not delete ${placementId}: ${firstLine(e)}`));
  await page.context().close();
}

try {
  if (/:5112\b/.test(api ?? "")) throw new Error(`the page calls the shared API (${api}): pass --api to your own stack`);
  const spots = await seed();
  await run("desk", spots);
  await run("phone", spots);
} catch (e) { say("Run", false, "", firstLine(e)); }
finally {
  for (const [id, voter] of placements) await post(`/submissions/${id}`, voter, null, "DELETE").catch((e) => console.log(`could not delete ${id}: ${firstLine(e)}`));
  for (const id of seeded) await post(`/submissions/${id}`, `${author}-${seeded.indexOf(id) ? "b" : "a"}`, null, "DELETE").catch((e) => console.log(`could not delete ${id}: ${firstLine(e)}`));
  await browser.close();
}
say("Console", errors.length === 0, "no page errors", errors.slice(0, 3).join(" | "));
const failed = [...verdicts].filter(([, ok]) => !ok).map(([n]) => n);
console.log(failed.length ? `FAILED: ${failed.join(", ")}` : "ALL PASS");
process.exit(failed.length ? 1 : 0);
