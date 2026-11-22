// node check-it-works/99-fit-every-size.mjs --url http://127.0.0.1:<vite>/ [--sizes check|named|sweep|820x1180,…]
//      [--pointer both|fine|coarse] [--states all|bare,menu,…] [--passes fresh,live,cross] [--shots dir] [--out faults.json]
//      [--mine N] [--part i/n]
// Everything looks right at iPad sizes and while a window is resized (Eric, 2026-11-21: "make sure that resizing to
// ipad would look good for everything"). The fault finder: it opens every view and state of the chrome, at every size
// asked for, with a mouse (a resized desktop window) and with touch (an iPad), and writes down what is wrong:
//   off screen      a box of the chrome (the bar, the strip, the window or sheet, the map's buttons, the ruler, a pop-up)
//                   that leaves the screen, or a page that scrolls
//   overlap, merged two separate boxes that cross, or stand with no gap between them
//   cut             text or a control cut off by its box (an ellipsis counts)
//   small           a control under 44 px on a coarse pointer
//   layout          the script and the stylesheet disagree on phone or desk (20-show-the-ground/63-choose-the-layout)
//   rule            one of the rules Eric set on 11/21: the ruler level with the map's buttons; 8 px between those buttons
//                   and a sheet; a sheet leaves the map visible; Top proposals five rows on a phone; the menu's sheet at
//                   most 40% of the height; Details scrolls inside the sheet; a proposal flown to lands in the centre of
//                   what is visible
//   pane            78's paneFaults on the open view's markup
//   half state      resized live to a size, the page is not what it is when opened at that size; or a view, its scroll or
//                   the focus is lost when the size crosses the breakpoint
//   touch           a finger on an iPad cannot do what a mouse does: a held press shows a control's words (and presses
//                   nothing), a tap turns a switch, a finger drags a slider, and drags my proposal by its pin
//   error           a console error or a page error
// Four passes: "fresh" opens the page at each size and walks the states (the shots come from it); "live" opens a state
// once and drags the window through the sizes; "cross" takes each state across the breakpoint and back; "touch" drives
// the chrome with real touch events at the iPad sizes (the map's own gestures are 39-steer-on-a-phone.mjs --device "iPad Pro 11").
// --sizes check (the default) is 820 x 1180 and 1180 x 820 (an iPad, both ways) and the two widths either side of the
// breakpoint; named is every iPad, the split-screen widths and a resized desktop window; sweep is every width from 360 to
// 1440 in steps of 20 at heights 700 and 1000. It seeds its own proposals (others' and its visitor's own) on a scratch
// stack and refuses anything else. Run it under the machine-wide lock, on the GPU (a sweep in software takes hours):
//   lockf -k -t 3600 /tmp/exit12n-headless.lock node --import ./check-it-works/03-use-the-gpu.mjs check-it-works/99-fit-every-size.mjs --url …
import { chromium, devices, webkit } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const url = arg("url", "http://localhost:5173/"), shots = arg("shots", "shots/99-fit-every-size"), outFile = arg("out", `${shots}/faults.json`);
const wantSizes = arg("sizes", "check"), wantPointer = arg("pointer", "both"), wantStates = arg("states", "all"), wantPasses = arg("passes", "fresh,live,cross,touch").split(",");
const mineCount = Number(arg("mine", "2")), [partI, partN] = arg("part", "1/1").split("/").map(Number);
const merge = arg("merge", "");
const engine = arg("engine", "chromium");   // --engine webkit: Safari's engine, as an iPad has it (one launch; no touch pass, which drives Chromium's CDP)   // --merge a.json,b.json: no browser; the records of earlier runs (a long sweep runs in parts), compared and listed as one
mkdirSync(shots, { recursive: true });
if (!merge && (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url) || /:5112\b|:5173\b|:530\d\b/.test(url))) { console.error("99-fit-every-size places proposals and wants a scratch stack on this machine (not the shared :5173/:5112 or the preview)"); process.exit(2); }
const origin = new URL(url).origin;
const t0 = Date.now();
const log = (m) => console.log(`[${Math.round((Date.now() - t0) / 1000)} s] ${m}`);
log(`99-fit-every-size started ${new Date().toISOString()}`);
// a run holds the machine's lock for five minutes at most: past `--minutes` (4.5) it measures nothing more and says what it left
const deadline = t0 + Number(arg("minutes", "4.5")) * 60_000, late = () => Date.now() > deadline;
const left = [];
setTimeout(() => { console.log("watchdog: 7 minutes, stopping"); process.exit(3); }, 7 * 60_000).unref();
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 240);

// ── the sizes ────────────────────────────────────────────────────────────────────────────────────
/** The width the desk layout starts at, as the page says it (63-choose-the-layout publishes it; before that step existed, 901). */
let deskFrom = 901;
const IPADS = [[744, 1133], [820, 1180], [834, 1194], [1024, 1366], [1133, 744], [1180, 820], [1194, 834], [1366, 1024]];
const SPLITS = [[320, 1180], [507, 1194], [639, 1366], [678, 1024], [694, 834]];
const WINDOWS = [[390, 844], [507, 800], [694, 800], [700, 800], [744, 800], [820, 800], [900, 800], [901, 800], [1024, 800], [1280, 800], [1440, 900]];
const sweep = () => { const out = []; for (let w = 1440; w >= 360; w -= 20) out.push([w, 1000]); for (let w = 360; w <= 1440; w += 20) out.push([w, 700]); return out; };
/** The sizes each pointer is measured at: an iPad is touch, a resized desktop window is a mouse. */
function sizesFor(pointer) {
  if (/^\d+x\d+/.test(wantSizes)) return wantSizes.split(",").map((s) => s.split("x").map(Number));
  if (wantSizes === "named") return pointer === "coarse" ? [...IPADS, ...SPLITS] : WINDOWS;
  if (wantSizes === "sweep") return pointer === "coarse" ? [] : sweep();
  // check: an iPad both ways, and the two widths either side of the breakpoint (the widths between the layouts)
  return pointer === "coarse" ? [[820, 1180], [1180, 820], [deskFrom, 1000], [deskFrom - 1, 1000]] : [[deskFrom, 800], [deskFrom - 1, 800]];
}

// ── the browser, the people ─────────────────────────────────────────────────────────────────────
const browser = merge ? null : engine === "webkit" ? await webkit.launch({ headless: true }) : await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const call = (path, voter, body, method = "POST") => fetch(`${origin}/api${path}`, { method, headers: { "Content-Type": "application/json", "X-Voter-Id": voter }, body: body ? JSON.stringify(body) : undefined })
  .then(async (r) => { if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${(await r.text()).slice(0, 160)}`); return r.status === 204 ? null : r.json(); });
/** Who looks: a visitor with placements of their own (so others' proposals show), a newcomer at turn 0, the admin. */
const PEOPLE = { visitor: { device: "fit-every-size-visitor", query: "" }, newcomer: { device: "fit-every-size-newcomer", query: "" }, admin: { device: null, query: "&fakeSub=fit-every-size-admin&fakeEmail=boss@example.org" } };   // (the admin's browser is a new one each time: a device an account has claimed is refused without its session)
/** A recognizer that listens until it is stopped (43's stand-in), so voice mode opens without a microphone. */
const STAND_INS = () => {
  class FakeRecognition {
    constructor() { this.lang = ""; this.interimResults = false; this.continuous = false; this.onresult = null; this.onerror = null; this.onend = null; this.results = []; }
    start() { window.__listening = this; }
    stop() { if (window.__listening === this) window.__listening = null; this.onend?.(); }
    abort() { if (window.__listening === this) window.__listening = null; this.onend?.(); }
  }
  window.SpeechRecognition = FakeRecognition; window.webkitSpeechRecognition = FakeRecognition;
  window.__say = (text, settled = true) => {
    const r = window.__listening; if (!r) return false;
    const result = Object.assign([{ transcript: text, confidence: settled ? 0.9 : 0 }], { isFinal: settled });
    if (r.results.length && !r.results[r.results.length - 1].isFinal) r.results[r.results.length - 1] = result; else r.results.push(result);
    r.onresult?.({ resultIndex: r.results.length - 1, results: r.results }); return true;
  };
};
/** The on-screen keyboard, stood in for: the visual viewport loses `px` at its foot, as it does on an iPad or a phone. */
const KEYBOARD = () => {
  window.__keyboard = (px) => {
    const v = window.visualViewport; if (!v) return;
    if (px) Object.defineProperty(v, "height", { configurable: true, get: () => window.innerHeight - px }); else delete v.height;
    v.dispatchEvent(new Event("resize"));
  };
};
const errorsOf = new WeakMap();
async function openPage(who, pointer, [w, h], extra = "") {
  const touch = pointer === "coarse";
  const ctx = await browser.newContext(touch
    ? { viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, userAgent: devices["iPad Pro 11"].userAgent }
    : { viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await ctx.addInitScript(STAND_INS);
  await ctx.addInitScript(KEYBOARD);
  await ctx.addInitScript((device) => { try { if (device && !localStorage.getItem("exit12n.deviceId")) localStorage.setItem("exit12n.deviceId", device); localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } }, PEOPLE[who].device);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon|ERR_CONNECTION_RESET|net::ERR_ABORTED/.test(m.text())) errors.push(m.text().slice(0, 200)); });
  errorsOf.set(page, errors);
  await load(page, who, extra);
  return page;
}
async function load(page, who, extra = "") {
  await page.evaluate(() => { try { sessionStorage.clear(); } catch { /* not yet a page */ } }).catch(() => {});
  await page.goto(`${url}${url.includes("?") ? "&" : "?"}name=Fit${extra.includes("tip=") ? "" : "&tip=0"}${PEOPLE[who].query}${extra}`, { waitUntil: "load" });
  await page.waitForFunction(() => window.exit12n?.state?.phase === "ready" && !!window.exit12n.visits && !!document.getElementById("rail")?.dataset.panel, null, { timeout: 240_000 });
  if (who === "admin") await page.waitForFunction(() => window.exit12n.state.me?.signedIn, null, { timeout: 30_000 });
  await settled(page, 300);
}
const settled = (page, ms = 140) => page.evaluate((ms) => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, ms)))), ms);
const until = (page, what, fn, a, ms = 15_000) => page.waitForFunction(fn, a, { timeout: ms }).then(() => true, () => { throw new Error(`${what}: not within ${ms / 1000} s`); });
/** Press as the pointer would: a tap on touch, a click with a mouse; a control off screen is pressed by its own click. */
async function press(page, selector) {
  const l = page.locator(selector).first();
  if (!(await l.count())) throw new Error(`${selector} is not in the page`);
  const touch = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
  if (!(await l.evaluate((e) => e.checkVisibility({ checkVisibilityCSS: true })))) throw new Error(`${selector} is not shown`);
  try { await l.scrollIntoViewIfNeeded({ timeout: 2000 }); if (touch) await l.tap({ timeout: 3000 }); else await l.click({ timeout: 3000 }); }
  catch { await l.evaluate((e) => e.click()); }   // (shown, but under another box or in a scroller the pointer could not reach in time)
  await settled(page);
}

// ── the proposals it looks at: others' (a bench with a note, a court, a path, two benches side by side) and the visitor's own ──
const FIX = "fit-every-size";
const fixtures = { bench: `${FIX}-bench-0001`, court: `${FIX}-court-0001`, path: `${FIX}-path-00001`, pairA: `${FIX}-pair-a-0001`, pairB: `${FIX}-pair-b-0001`, mine: [] };
async function seed() {
  const page = await openPage("visitor", "fine", [1280, 800]);
  try {
    const have = await call("/submissions", PEOPLE.visitor.device, null, "GET");
    const has = (id) => have.some((s) => s.id === id);
    const geo = await page.evaluate(async (n) => {
      const { grid, rig, sampleHeight } = window.exit12n, [fx, fy] = rig.state().focus, r = (v) => Math.round(v * 100) / 100;
      const at = async (dx, dy) => { const x = r(fx + dx), y = r(fy + dy), { lat, lon } = grid.local.toLatLon(x, y); return [x, y, r(await sampleHeight(lat, lon))]; };
      const mine = []; for (let i = 0; i < n; i++) mine.push(await at(-34 + 4 * (i % 9), 30 + 4 * Math.floor(i / 9)));
      const path = []; for (let i = 0; i <= 6; i++) path.push(await at(-30 + 10 * i, -22 + (i % 2)));
      return { bench: await at(-6, 6), court: await at(16, -4), path, pairA: await at(-14, -8), pairB: await at(-12.4, -8), mine };
    }, mineCount);
    const others = [
      { id: fixtures.bench, kind: "point", typeId: "add-bench", widthM: 1.8, lengthM: 0.6, shape: "square", rotationDeg: 20, color: "#8a6d3b", coords: [geo.bench], label: "A bench facing the river, by the gate",
        note: "A long note, so that Details has something to scroll: benches here would face the water and the evening sun; people already sit on the wall, which is too high for most and has no back. Two or three in a row, set back from the path so wheelchairs and strollers pass, with a tree behind for shade in July." },
      { id: fixtures.court, kind: "point", typeId: "tennis-court", widthM: 11, lengthM: 24, shape: "square", rotationDeg: 35, color: "#3f7d4f", coords: [geo.court] },
      { id: fixtures.path, kind: "line", typeId: "boardwalk", widthM: 3, color: "#a07a4a", coords: geo.path, label: "Boardwalk along the fence" },
      { id: fixtures.pairA, kind: "point", typeId: "add-bench", widthM: 1.8, lengthM: 0.6, shape: "square", rotationDeg: 0, color: "#8a6d3b", coords: [geo.pairA] },
      { id: fixtures.pairB, kind: "point", typeId: "add-bench", widthM: 1.8, lengthM: 0.6, shape: "square", rotationDeg: 0, color: "#8a6d3b", coords: [geo.pairB] },
    ];
    for (const [i, s] of others.entries()) {
      if (has(s.id)) continue;
      await call("/submissions", `${FIX}-other-${i}`, s);
      for (let u = 0; u < 4 - i; u++) await call(`/submissions/${s.id}/vote`, `${FIX}-up-${i}-${u}`, { dir: 1 });
      if (i === 0) await call(`/submissions/${s.id}/vote`, `${FIX}-down-0`, { dir: -1 });
    }
    for (let i = 0; i < mineCount; i++) {
      const id = `${FIX}-mine-${String(i).padStart(4, "0")}`; fixtures.mine.push(id);
      if (!has(id)) await call("/submissions", PEOPLE.visitor.device, { id, kind: "point", typeId: "add-bench", widthM: 1.8, lengthM: 0.6, shape: "square", rotationDeg: 0, color: "#8a6d3b", coords: [geo.mine[i]] });
    }
    const me = await call("/me", PEOPLE.visitor.device, null, "GET");
    deskFrom = await page.evaluate(() => Number(getComputedStyle(document.documentElement).getPropertyValue("--desk-from")) || 901);
    log(`seeded: the visitor is at turn ${me.phase} with ${fixtures.mine.length} placements; the desk layout starts at ${deskFrom} px`);
  } finally { await page.context().close(); }
}

// ── the states ───────────────────────────────────────────────────────────────────────────────────
/** Back to the bare map: nothing selected, no tool armed, no window, no plate, no pop-up, no keyboard. */
async function bare(page) {
  await page.evaluate(() => {
    const x = window.exit12n;
    document.getElementById("sure-no")?.click();
    window.__keyboard?.(0);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    x.app.setGroupMode?.(false);
    const d = document.getElementById("card-details-button"); if (d?.getAttribute("aria-expanded") === "true" && !d.closest("[hidden]")) d.click();
    x.tools.select(null); x.tools.selectIds?.([]); x.tools.setMode("select"); x.tools.dismissSuggestion?.();
    const stage = document.getElementById("voice-stage"); if (stage && !stage.hidden) document.getElementById("voice-close")?.click();
    const plate = document.getElementById("eye-plate"); if (plate && !plate.hidden) document.getElementById("eye-button")?.click();
    const presets = document.getElementById("presets"); if (presets && !presets.hidden) document.getElementById("tool-add")?.click();
    x.app.clearStatus?.();
    const rail = document.getElementById("rail"); if (rail && !("closed" in rail.dataset)) document.getElementById("panel-close")?.click();
  });
  await settled(page);
}
/** Details as asked: a desk opens it by itself, a phone leaves it closed (and in a peek its button is not shown: then it is closed). */
const details = async (page, open) => { if (await page.evaluate((open) => { const b = document.getElementById("card-details-button"); return !!b && b.checkVisibility({ checkVisibilityCSS: true }) && (b.getAttribute("aria-expanded") === "true") !== open; }, open)) await press(page, "#card-details-button"); };
const select = async (page, id, open = false) => {
  await page.evaluate((id) => window.exit12n.tools.select(id), id);
  await until(page, "the proposal's view", () => document.getElementById("rail")?.dataset.view === "proposal" && !!document.getElementById("draw-card"));
  await settled(page);
  if (open && await page.evaluate(() => document.getElementById("rail")?.dataset.detent === "peek")) { await press(page, "#panel-title"); await until(page, "the open sheet", () => document.getElementById("rail")?.dataset.detent === "open"); }
  await details(page, false);
  if (open) { const before = await page.evaluate(() => Math.round(document.getElementById("rail").getBoundingClientRect().height)); await details(page, true); await page.evaluate((h) => { window.__before = { railHeight: h }; }, before); }
};
const STATES = [
  { key: "bare", who: "visitor", title: "the bare map", enter: async () => {} },
  { key: "menu", who: "visitor", title: "the menu", enter: async (p) => { await press(p, "#layers-button"); await until(p, "the menu", () => document.getElementById("rail")?.dataset.view === "menu"); } },
  { key: "sign-in", who: "visitor", title: "Sign in", enter: async (p) => { await press(p, "#bar-account-button"); await until(p, "the sign-in view", () => document.getElementById("rail")?.dataset.view === "sign-in"); } },
  { key: "top", who: "visitor", title: "Top proposals", enter: async (p) => { await press(p, "#layers-button"); await press(p, "#top-button"); await until(p, "Top proposals", () => document.getElementById("rail")?.dataset.view === "top"); } },
  { key: "point", who: "visitor", title: "a proposal: a point of someone else's", enter: (p) => select(p, fixtures.bench) },
  { key: "details", who: "visitor", title: "a proposal with Details open", enter: (p) => select(p, fixtures.bench, true) },
  { key: "rectangle", who: "visitor", title: "a proposal: a rectangle", enter: (p) => select(p, fixtures.court) },
  { key: "path", who: "visitor", title: "a proposal: a path", enter: (p) => select(p, fixtures.path) },
  { key: "mine", who: "visitor", title: "a proposal of mine, Details open", enter: (p) => select(p, fixtures.mine[0], true) },
  { key: "linked", who: "visitor", title: "the linked view", enter: async (p) => { await p.evaluate((ids) => window.exit12n.tools.selectIds(ids), [fixtures.pairA, fixtures.pairB]); await until(p, "the linked view", () => document.getElementById("rail")?.dataset.view === "joint"); } },
  { key: "several", who: "visitor", title: "selecting several", enter: async (p) => { await p.evaluate(() => window.exit12n.app.setGroupMode?.(true)); await p.evaluate((ids) => window.exit12n.tools.selectIds(ids), [fixtures.pairA]); } },
  { key: "add", who: "visitor", title: "Add a proposal, searching", enter: async (p) => { await press(p, "#tool-add"); await until(p, "Add's list", () => { const e = document.getElementById("presets"); return !!e && !e.hidden; }); await p.locator("#preset-search").fill("be").catch(() => {}); } },
  { key: "placing", who: "visitor", title: "a placement in progress", enter: async (p) => { await p.evaluate(async () => { const { tools } = window.exit12n; tools.select(null); tools.setMode("place"); await tools.setStyle({ typeId: "add-bench" }); }); } },
  { key: "suggestion", who: "visitor", title: "a suggestion under the bar, a notice over it", enter: async (p) => {
    await p.evaluate(() => { try { sessionStorage.removeItem("exit12n.suggest.closed"); } catch { /* storage off */ } });
    await p.evaluate(() => window.exit12n.app.status("Placed, with your +. A notice long enough that it has to wrap onto a second line at phone width.", "info"));
    await p.waitForFunction(() => !!document.querySelector("#suggestions:not([hidden]) #suggest-words"), null, { timeout: 6000 }).catch(() => {});
  } },
  { key: "error", who: "visitor", title: "an error notice, a window open", enter: async (p) => { await press(p, "#layers-button"); await p.evaluate(() => window.exit12n.app.report(new Error("Failed to fetch"), "Saving your vote")); } },
  { key: "sure", who: "visitor", title: "the Remove your vote? pop-up", enter: async (p) => { await select(p, fixtures.mine[0]); await press(p, "#cast-up"); await until(p, "the pop-up", () => !!document.getElementById("sure")); } },
  { key: "voice", who: "visitor", title: "voice mode", enter: async (p) => { await press(p, "#voice-mic"); await until(p, "voice mode", () => { const s = document.getElementById("voice-stage"); return !!s && !s.hidden; }); await p.evaluate(() => window.__say?.("put a bench by the gate facing the river", false)); } },
  { key: "voice-window", who: "visitor", title: "voice mode with Top proposals open", enter: async (p) => {
    await press(p, "#layers-button"); await press(p, "#top-button"); await until(p, "Top proposals", () => document.getElementById("rail")?.dataset.view === "top");
    await press(p, "#voice-mic"); await until(p, "voice mode", () => { const s = document.getElementById("voice-stage"); return !!s && !s.hidden; });
    await p.evaluate(() => window.__say?.("put a bench by the gate facing the river", false));
  } },
  { key: "eye", who: "visitor", title: "What shows", enter: async (p) => { await press(p, "#eye-button"); await until(p, "What shows", () => { const e = document.getElementById("eye-plate"); return !!e && !e.hidden; }); } },
  { key: "keyboard-add", who: "visitor", title: "the keyboard up, searching in Add", touchOnly: true, keyboard: true, enter: async (p) => {
    await press(p, "#tool-add"); await until(p, "Add's list", () => { const e = document.getElementById("presets"); return !!e && !e.hidden; });
    await p.locator("#preset-search").focus();
    await p.evaluate(() => window.__keyboard(window.innerWidth > window.innerHeight ? 420 : 360));
  } },
  { key: "newcomer", who: "newcomer", title: "a first visit: Sign in opened by itself, nothing placed", enter: async () => {}, keep: true },
  { key: "empty", who: "newcomer", title: "Top proposals with nothing to show", enter: async (p) => { await press(p, "#layers-button"); await press(p, "#top-button"); } },
  { key: "tip", who: "newcomer", title: "the first visit's tip", reload: "&tip=1", enter: async () => {}, keep: true },
  { key: "account", who: "admin", title: "Account, with the Admin section", enter: async (p) => { await press(p, "#bar-account-button"); await until(p, "the account view", () => document.getElementById("rail")?.dataset.view === "account"); } },
  { key: "keyboard-name", who: "admin", title: "the keyboard up, typing my name in the window", touchOnly: true, keyboard: true, enter: async (p) => {
    await press(p, "#bar-account-button"); await until(p, "the account view", () => document.getElementById("rail")?.dataset.view === "account");
    await p.locator("#account-name-field").focus();
    await p.evaluate(() => window.__keyboard(window.innerWidth > window.innerHeight ? 420 : 360));
  } },
  { key: "keyboard-note", who: "visitor", title: "the keyboard up, typing a note on my proposal", touchOnly: true, keyboard: true, enter: async (p) => {
    await select(p, fixtures.mine[0], true);
    const note = p.locator("#draw-card textarea, #draw-card input.name").last();
    await note.scrollIntoViewIfNeeded().catch(() => {}); await note.focus();
    await p.evaluate(() => window.__keyboard(window.innerWidth > window.innerHeight ? 420 : 360));
  } },
  { key: "admin-proposal", who: "admin", title: "a proposal in admin mode", enter: async (p) => {
    await press(p, "#bar-account-button");
    if (await p.evaluate(() => document.getElementById("admin-toggle")?.getAttribute("aria-checked") !== "true" && document.getElementById("admin-toggle")?.getAttribute("aria-pressed") !== "true")) await press(p, "#admin-toggle");
    for (let i = 0; i < 40 && await p.evaluate(() => { const n = document.getElementById("phase-next"); return !!n && !n.disabled; }); i++) await p.evaluate(() => document.getElementById("phase-next").click());
    await settled(p, 300);
    await select(p, fixtures.bench);
  } },
];
const states = STATES.filter((s) => wantStates === "all" || wantStates.split(",").includes(s.key));
const part = (list) => list.filter((_, i) => i % partN === partI - 1);

// ── what is measured, in the page ────────────────────────────────────────────────────────────────
const MEASURE = async (o) => {
  const W = innerWidth, H = innerHeight, faults = [];
  const fault = (kind, what, detail = "") => faults.push({ kind, what, detail });
  const R = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
  const seen = (e) => { if (!e || !e.isConnected || !e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false; const r = e.getBoundingClientRect(); return r.width >= 1 && r.height >= 1; };
  const px = (n) => Math.round(n * 10) / 10;
  const nameOf = (e) => {
    if (e.id) return `#${e.id}`;
    const own = `${e.tagName.toLowerCase()}${e.classList.length ? "." + [...e.classList].slice(0, 2).join(".") : ""}`;
    const anchor = e.parentElement?.closest("[id]");
    return `${anchor ? `#${anchor.id} ` : ""}${own}`;
  };
  // the chrome's separate boxes
  const ROOTS = { bar: "#toolbar", strip: "#notice-strip", window: "#rail", buttons: "#map-cluster", line: "#map-line .tool, #map-line .first-hint, #dock .first-hint", ruler: "#scale", add: "#presets", eye: "#eye-plate", sure: "#sure",
    voice: "#voice-live", subtitles: "#voice-subtitles", says: "#voice-says > *", tip: "#camera-tip", name: "#name-plate", about: "#about-plate", picks: ".pick-list", several: "#group-mode-line", status: "#chrome > .status" };
  const roots = {};
  for (const [key, sel] of Object.entries(ROOTS)) {
    const els = [...document.querySelectorAll(sel)].filter(seen);
    if (!els.length) continue;
    const rs = els.map(R);
    roots[key] = { l: Math.min(...rs.map((r) => r.l)), t: Math.min(...rs.map((r) => r.t)), r: Math.max(...rs.map((r) => r.r)), b: Math.max(...rs.map((r) => r.b)), els };
    roots[key].w = roots[key].r - roots[key].l; roots[key].h = roots[key].b - roots[key].t;
  }
  const box = (k) => roots[k] ? [px(roots[k].l), px(roots[k].t), px(roots[k].w), px(roots[k].h)] : null;

  // phone or desk: what the script says and what the stylesheet did
  const rail = document.getElementById("rail"), root = getComputedStyle(document.documentElement);
  const said = document.documentElement.dataset.layout || null;
  const insetLeft = parseFloat(root.getPropertyValue("--panel-inset-left")) || 0, insetBottom = parseFloat(root.getPropertyValue("--panel-inset-bottom")) || 0;
  const script = said ?? (roots.window ? (insetBottom > 0 ? "phone" : insetLeft > 0 ? "desk" : null) : null);
  const css = roots.window ? (roots.window.w >= W - 40 ? "phone" : "desk") : null;   // a sheet spans the screen (its foot may stand on the keyboard); a window does not
  const cluster = document.getElementById("map-cluster"), clusterRow = cluster && seen(cluster) ? getComputedStyle(cluster).flexDirection === "row" : null;
  const cssByButtons = clusterRow === null ? null : clusterRow ? "phone" : "desk";
  if (script && css && script !== css) fault("layout", "the script and the stylesheet disagree", `script ${script}, the window is laid out as ${css}`);
  if (css && cssByButtons && css !== cssByButtons) fault("layout", "the window and the map's buttons disagree", `window ${css}, buttons ${cssByButtons}`);
  const layout = css ?? cssByButtons ?? script ?? (W < (o.deskFrom ?? 901) ? "phone" : "desk");
  const coarse = matchMedia("(pointer: coarse)").matches;

  // off screen; a page that scrolls
  for (const [k, r] of Object.entries(roots)) {
    const out = [r.l < -0.5 ? `left by ${px(-r.l)}` : "", r.t < -0.5 ? `top by ${px(-r.t)}` : "", r.r > W + 0.5 ? `right by ${px(r.r - W)}` : "", r.b > H + 0.5 ? `bottom by ${px(r.b - H)}` : ""].filter(Boolean);
    if (out.length) fault("off screen", k, out.join(", "));
  }
  const se = document.scrollingElement;
  if (se && (se.scrollWidth > W + 1 || se.scrollHeight > H + 1)) fault("off screen", "the page scrolls", `${se.scrollWidth} x ${se.scrollHeight} in ${W} x ${H}`);

  // overlap, and boxes with no gap
  const keys = Object.keys(roots);
  const LAYERED = new Set(["sure", "picks"]);   // a pop-up and the pick list stand over the rest by design
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
    const a = roots[keys[i]], b = roots[keys[j]];
    if (LAYERED.has(keys[i]) || LAYERED.has(keys[j])) continue;
    if (a.els.some((x) => b.els.some((y) => x.contains(y) || y.contains(x)))) continue;
    const ox = Math.min(a.r, b.r) - Math.max(a.l, b.l), oy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
    if (ox > 1 && oy > 1) fault("overlap", `${keys[i]} and ${keys[j]}`, `${px(ox)} x ${px(oy)} px`);
    else if ((ox > 8 && oy <= 1 && oy > -3.5) || (oy > 8 && ox <= 1 && ox > -3.5)) fault("merged", `${keys[i]} and ${keys[j]}`, `${px(-Math.min(ox, oy))} px apart`);
  }

  // cut text and cut controls; small controls
  const CONTROL = "button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=switch], [role=tab], [role=menuitem], [role=slider]";
  const cuts = new Map(), smalls = new Map();
  const clipOf = (e, stop) => {  // the first box that cuts what `e` holds (its padding aside) and cannot be scrolled, per axis
    const full = R(e), es = getComputedStyle(e), pad = (k) => parseFloat(es[k]) || 0;
    const r = { l: full.l + pad("paddingLeft"), r: full.r - pad("paddingRight"), t: full.t + pad("paddingTop"), b: full.b - pad("paddingBottom") };
    let x = true, y = true;
    for (let p = e.parentElement; p && (x || y); p = p.parentElement) {
      const s = getComputedStyle(p), pr = R(p);
      if (x) { if (/auto|scroll/.test(s.overflowX)) x = false; else if (/hidden|clip/.test(s.overflowX) && (r.l < pr.l - 1 || r.r > pr.r + 1)) return `cut at the side by ${nameOf(p)} (${px(Math.max(pr.l - r.l, r.r - pr.r))} px)`; }
      if (y) { if (/auto|scroll/.test(s.overflowY)) y = false; else if (/hidden|clip/.test(s.overflowY) && (r.t < pr.t - 1 || r.b > pr.b + 1)) return `cut at the top or foot by ${nameOf(p)} (${px(Math.max(pr.t - r.t, r.b - pr.b))} px)`; }
      if (p === stop) break;
    }
    return null;
  };
  const hitBox = (e) => {  // the element's box with a ::before or ::after that widens what a finger hits
    const r = R(e); let { l, t, r: rr, b } = r;
    for (const pseudo of ["::before", "::after"]) {
      const s = getComputedStyle(e, pseudo);
      if (s.content === "none" || s.position !== "absolute") continue;
      const n = (v) => (v.endsWith("px") ? parseFloat(v) : NaN), [pt, pl, pr2, pb] = [n(s.top), n(s.left), n(s.right), n(s.bottom)];
      if (pl < 0) l = Math.min(l, r.l + pl); if (pt < 0) t = Math.min(t, r.t + pt); if (pr2 < 0) rr = Math.max(rr, r.r - pr2); if (pb < 0) b = Math.max(b, r.b - pb);
    }
    return { w: rr - l, h: b - t };
  };
  for (const [k, r] of Object.entries(roots)) for (const top of r.els) {
    for (const e of [top, ...top.querySelectorAll("*")]) {
      if (e.closest("svg") && e.tagName.toLowerCase() !== "svg") continue;
      if (!seen(e)) continue;
      const s = getComputedStyle(e), er = e.getBoundingClientRect();
      const drawn = parseFloat(s.fontSize) > 0 && er.width > 2 && er.height > 2 && s.clip === "auto";   // not a heading kept for readers only, nor a word drawn at no size
      const text = drawn ? [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(" ").trim() : "";
      const field = e.matches("input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]), textarea");
      if (text || field) {
        const words = (text || e.value || e.placeholder || "").slice(0, 40);
        if (e.scrollWidth > e.clientWidth + 1 && s.overflowX !== "visible" && !/auto|scroll/.test(s.overflowX)) cuts.set(nameOf(e), `"${words}" is ${e.scrollWidth} px wide in ${e.clientWidth}${s.textOverflow === "ellipsis" ? " (ellipsis)" : ""}`);
        else if (!field && e.scrollHeight > e.clientHeight + 2 && /hidden|clip/.test(s.overflowY)) cuts.set(nameOf(e), `"${words}" is ${e.scrollHeight} px tall in ${e.clientHeight}`);
        else { const c = clipOf(e, top); if (c) cuts.set(nameOf(e), `"${words}" ${c}`); }
      }
      if (e.matches(CONTROL) || (s.cursor === "pointer" && e.parentElement && getComputedStyle(e.parentElement).cursor !== "pointer")) {
        const c = text || field ? null : clipOf(e, top);
        if (c) cuts.set(nameOf(e), c);
        if (coarse && !e.disabled) {
          const inRow = e.parentElement?.closest(CONTROL + ", label");   // a control inside a larger one (a row, a label) is hit through it
          const hb = hitBox(e), big = inRow && seen(inRow) ? R(inRow) : null;
          const w = Math.max(hb.w, big?.w ?? 0), h = Math.max(hb.h, big?.h ?? 0);
          if (Math.min(w, h) < 43.5) smalls.set(nameOf(e), `${px(w)} x ${px(h)} px in the ${k}`);
        }
      }
    }
  }
  for (const [what, detail] of cuts) fault("cut", what, detail);
  for (const [what, detail] of smalls) fault("small", what, detail);

  // Eric's rules of 11/21
  const up = roots.window && layout === "phone";
  if (roots.ruler && roots.buttons && Math.abs(roots.ruler.b - roots.buttons.b) > 1.5) fault("rule", "the ruler is not level with the map's buttons", `ruler's foot ${px(roots.ruler.b)}, buttons' ${px(roots.buttons.b)}`);
  if (up && roots.buttons) { const gap = roots.window.t - roots.buttons.b; if (Math.abs(gap - 8) > 1) fault("rule", "not 8 px between the map's buttons and the sheet", `${px(gap)} px`); }
  const cover = ["bar", "strip", "window"].filter((k) => roots[k]).reduce((n, k) => n + roots[k].w * roots[k].h, 0) / (W * H);
  if (up) {
    const over = roots.window.t - Math.max(roots.bar?.b ?? 0, roots.strip?.b ?? 0);
    if (!o.keyboard && (roots.window.h > 0.6 * H + 2 || over < 0.25 * H)) fault("rule", "the sheet leaves too little of the map", `the sheet is ${px(roots.window.h)} px of ${H}, ${px(over)} px of map between it and the bar`);
    if (o.state === "menu" && roots.window.h > 0.4 * H + 2) fault("rule", "the menu's sheet is over 40% of the height", `${px(roots.window.h)} px of ${H}`);
    if (o.state === "top") { const sc = document.querySelector("#rail .top-scroll"), row = sc?.querySelector(".pane-row"); if (sc && row) { const rows = sc.clientHeight / row.getBoundingClientRect().height; if (rows > 5.2) fault("rule", "Top proposals shows more than five rows on a phone", `${px(rows)} rows`); } }
    if (o.state === "details" && window.__before) {
      const d = document.querySelector("#draw-card .card-details"), grew = roots.window.h - Math.max(window.__before.railHeight, Math.round(0.45 * H));
      if (grew > 2) fault("rule", "Details made the sheet taller", `${px(roots.window.h)} px, closed it was ${window.__before.railHeight} (it may hold 45% of the height, ${Math.round(0.45 * H)})`);
      if (d && d.scrollHeight > d.clientHeight + 1 && !/auto|scroll/.test(getComputedStyle(d).overflowY)) fault("rule", "Details does not scroll inside the sheet", `${d.scrollHeight} px in ${d.clientHeight}`);
    }
  } else if (roots.window && layout === "desk") {
    if (W - roots.window.r < 240) fault("rule", "the window leaves too little of the map", `${px(W - roots.window.r)} px beside it, of ${W}`);
  }
  if (o.keyboard && roots.window) {
    const foot = H - o.keyboard, f = document.activeElement;
    if (roots.window.b > foot + 1 && layout === "phone") fault("rule", "the sheet stands under the keyboard", `its foot ${px(roots.window.b)}, the keyboard's top ${foot}`);
    if (!f || f === document.body) fault("error", "the keyboard state has no field being typed in", "");
    if (f && f !== document.body) { const fr = R(f); if (fr.b > foot + 1 || fr.t < 0) fault("rule", "the field being typed in is under the keyboard", `${nameOf(f)} at ${px(fr.t)} to ${px(fr.b)}, the keyboard's top ${foot}`); }
  }
  // a proposal flown to lands in the centre of what the chrome leaves
  let centre = null;
  if (o.flyTo) {
    const x = window.exit12n, s = x.tools.submissions().find((q) => q.id === o.flyTo);
    if (s && s.kind === "point" && x.visits?.flyTo && x.screenOf) {
      await x.visits.flyTo([s.id]);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 250))));
      const at = x.screenOf(s.coords[0][0], s.coords[0][1]), wr = document.getElementById("rail").getBoundingClientRect();
      const phone = wr.width >= W - 40;
      // Eric, 11/21: "move to the *center* of screen": the screen's centre, unless the window or the sheet covers it (or
      // comes within 6% of the size of it), and then the middle of what is left (80-frame-a-proposal's standAt)
      const stand = (size, low, high) => { const c = size / 2, m = 0.06 * size; return c >= low + m && c <= size - high - m ? c : (low + size - high) / 2; };
      const cx = stand(W, phone ? 0 : wr.right, 0), cy = stand(H, 0, phone ? H - wr.top : 0), dx = (at.x - cx) / W, dy = (at.y - cy) / H;
      const under = !phone && at.x < wr.right + 8 ? "under the window" : phone && at.y > wr.top - 8 ? "under the sheet" : "";
      centre = { at: [px(at.x), px(at.y)], want: [px(cx), px(cy)], off: [px(dx), px(dy)] };
      if (Math.abs(dx) > 0.08 || Math.abs(dy) > 0.08 || under) fault("rule", "a proposal flown to does not land in the centre of the screen, or of the map the chrome leaves", `at ${px(at.x)}, ${px(at.y)}; wanted ${px(cx)}, ${px(cy)}${under ? `; it is ${under}` : ""}`);
    }
  }
  // the open view's markup against the panes' system (78)
  if (o.pane && roots.window) {
    let view = rail.querySelector(".panel-view:not([hidden])");
    const shownKids = (e) => [...e.children].filter((c) => !c.hidden && getComputedStyle(c).display !== "none");
    while (view && shownKids(view).length === 1 && !/^pane-/.test(shownKids(view)[0].classList[0] ?? "")) view = shownKids(view)[0];
    const html = view ? shownKids(view).map((c) => c.outerHTML).join("") : "";
    try { const m = await import("/20-show-the-ground/78-build-a-pane.ts"); for (const f of m.paneFaults(html)) fault("pane", f, `in the ${rail.dataset.view} view`); } catch { /* a built page has no module to ask */ }
  }
  const active = document.activeElement && document.activeElement !== document.body ? nameOf(document.activeElement) : null;
  const body = document.getElementById("panel-body");
  return { w: W, h: H, layout, script, css, coarse, view: rail?.dataset.closed ? "closed" : rail?.dataset.view ?? null, detent: rail?.dataset.detent ?? null, active, scroll: body ? Math.round(body.scrollTop) : 0, cover: px(cover), centre,
    boxes: Object.fromEntries(keys.map((k) => [k, box(k)])), faults };
};
const measure = async (page, o = {}) => {
  const m = await page.evaluate(MEASURE, o);
  const errors = errorsOf.get(page) ?? [];
  for (const e of errors.splice(0)) m.faults.push({ kind: "error", what: e, detail: "" });
  return m;
};

// ── the passes ──────────────────────────────────────────────────────────────────────────────────
const records = [];   // { pass, pointer, state, w, h, layout, view, boxes, faults }
const keep = (pass, pointer, state, m, extra = {}) => { records.push({ pass, pointer, state, w: m.w, h: m.h, layout: m.layout, view: m.view, detent: m.detent, cover: m.cover, centre: m.centre, boxes: m.boxes, faults: m.faults, ...extra }); return m; };
const shot = (page, name) => page.screenshot({ path: `${shots}/${name}.jpg`, type: "jpeg", quality: 72, timeout: 30_000 }).catch((e) => log(`shot ${name} skipped: ${firstLine(e)}`));
const pointers = wantPointer === "both" ? ["coarse", "fine"] : [wantPointer];
const optsFor = (s, size) => ({ state: s.key, pane: true, deskFrom, keyboard: s.keyboard ? (size[0] > size[1] ? 420 : 360) : 0, flyTo: s.key === "point" ? fixtures.bench : null });
async function enter(page, s, who) {
  if (s.reload) await load(page, who, s.reload);
  if (!s.keep) await bare(page);
  await s.enter(page);
  await settled(page, 200);
}

try {
  if (merge) for (const f of merge.split(",")) { const run = JSON.parse(readFileSync(f, "utf8")); deskFrom = run.deskFrom ?? deskFrom; records.push(...run.records.map((r) => ({ ...r, faults: r.faults.filter((x) => !(x.kind === "half state" && /^resized to this size/.test(x.what))) }))); }
  else await seed();
  for (const pointer of merge ? [] : pointers) {
    const sizes = sizesFor(pointer);
    if (!sizes.length) continue;
    const mine = states.filter((s) => !(s.touchOnly && pointer !== "coarse"));
    const byWho = (who) => mine.filter((s) => s.who === who);

    // fresh: the page opened at each size, the states walked
    if (wantPasses.includes("fresh") && wantSizes !== "sweep") for (const size of part(sizes)) for (const who of Object.keys(PEOPLE)) {
      const todo = byWho(who); if (!todo.length) continue;
      if (late()) { left.push(`fresh ${pointer} ${size[0]}x${size[1]} ${who}`); continue; }
      const page = await openPage(who, pointer, size).catch((e) => { records.push({ pass: "fresh", pointer, state: `(${who})`, w: size[0], h: size[1], faults: [{ kind: "error", what: `the page did not open for the ${who}: ${firstLine(e)}`, detail: "" }] }); return null; });
      if (!page) continue;
      try {
        for (const s of todo) {
          try {
            await enter(page, s, who);
            keep("fresh", pointer, s.key, await measure(page, optsFor(s, size)));
            await shot(page, `${pointer}-${size[0]}x${size[1]}-${s.key}`);
          } catch (e) { records.push({ pass: "fresh", pointer, state: s.key, w: size[0], h: size[1], faults: [{ kind: "error", what: `the state could not be opened: ${firstLine(e)}`, detail: "" }] }); await shot(page, `${pointer}-${size[0]}x${size[1]}-${s.key}-FAILED`); }
          if (s.reload) await load(page, who);
        }
      } finally { await page.context().close(); }
      log(`fresh ${pointer} ${size[0]}x${size[1]} ${who}: ${todo.length} states`);
    }

    // live: each state opened once at the first size, the window dragged through the rest
    if (wantPasses.includes("live")) for (const who of Object.keys(PEOPLE)) {
      const todo = part(mine.filter((s) => !s.reload)).filter((s) => s.who === who); if (!todo.length) continue;
      if (late()) { left.push(`live ${pointer} ${who}`); continue; }
      const page = await openPage(who, pointer, sizes[0]);
      try {
        for (const s of todo) {
          if (late()) { left.push(`live ${pointer} ${s.key}`); continue; }
          try {
            await page.setViewportSize({ width: sizes[0][0], height: sizes[0][1] });
            await enter(page, s, who);
            for (const size of sizes) {
              await page.setViewportSize({ width: size[0], height: size[1] });
              if (s.keyboard) await page.evaluate((k) => window.__keyboard(k), size[0] > size[1] ? 420 : 360);
              await settled(page, 120);
              keep("live", pointer, s.key, await measure(page, { ...optsFor(s, size), pane: false, flyTo: null }));
            }
          } catch (e) { records.push({ pass: "live", pointer, state: s.key, w: 0, h: 0, faults: [{ kind: "error", what: `the state could not be opened: ${firstLine(e)}`, detail: "" }] }); }
        }
      } finally { await page.context().close(); }
      log(`live ${pointer} ${who}: ${todo.length} states through ${sizes.length} sizes`);
    }

    // cross: each state taken across the breakpoint and back; what was open, its scroll and the focus stay
    if (wantPasses.includes("cross")) for (const who of Object.keys(PEOPLE)) {
      const todo = part(mine.filter((s) => !s.reload)).filter((s) => s.who === who); if (!todo.length) continue;
      if (late()) { left.push(`cross ${pointer} ${who}`); continue; }
      const tall = pointer === "coarse" ? 1180 : 800, wide = [deskFrom + 120, tall], narrow = [deskFrom - 120, tall];
      const page = await openPage(who, pointer, wide);
      try {
        for (const s of todo) {
          try {
            await page.setViewportSize({ width: wide[0], height: wide[1] });
            await enter(page, s, who);
            // something to lose: scroll the view's body a little, and remember what holds the focus
            await page.evaluate(() => { const b = document.getElementById("panel-body"); if (b && b.scrollHeight > b.clientHeight + 40) b.scrollTop = 30; });
            const before = await measure(page, { state: s.key, deskFrom });
            await page.setViewportSize({ width: narrow[0], height: narrow[1] }); await settled(page, 200);
            const across = await measure(page, { state: s.key, deskFrom });
            await page.setViewportSize({ width: wide[0], height: wide[1] }); await settled(page, 200);
            const back = await measure(page, { state: s.key, deskFrom });
            const faults = [];
            const same = (a, b) => a.view === b.view && a.active === b.active;
            if (!same(before, across)) faults.push({ kind: "half state", what: "the view or the focus changed when the window narrowed across the breakpoint", detail: `${before.view}/${before.active} became ${across.view}/${across.active}` });
            if (!same(before, back)) faults.push({ kind: "half state", what: "the view or the focus changed when the window came back across the breakpoint", detail: `${before.view}/${before.active} became ${back.view}/${back.active}` });
            if (before.scroll && Math.abs(back.scroll - before.scroll) > 2) faults.push({ kind: "half state", what: "the view's scroll was lost across the breakpoint and back", detail: `${before.scroll} px became ${back.scroll}` });
            const moved = Object.keys(before.boxes).filter((k) => !back.boxes[k] || before.boxes[k].some((v, i) => Math.abs(v - back.boxes[k][i]) > 1.5));
            if (moved.length) faults.push({ kind: "half state", what: `not where it was after the window went narrow and came back: ${moved.join(", ")}`, detail: moved.map((k) => `${k} ${JSON.stringify(before.boxes[k])} to ${JSON.stringify(back.boxes[k] ?? null)}`).join("; ").slice(0, 300) });
            if (before.layout === across.layout && before.boxes.window) faults.push({ kind: "half state", what: "the layout did not change across the breakpoint", detail: `${before.layout} at ${wide[0]} and at ${narrow[0]}` });
            records.push({ pass: "cross", pointer, state: s.key, w: wide[0], h: wide[1], layout: `${before.layout} > ${across.layout} > ${back.layout}`, view: before.view, faults: [...faults, ...across.faults.filter((f) => f.kind === "layout" || f.kind === "error")] });
          } catch (e) { records.push({ pass: "cross", pointer, state: s.key, w: 0, h: 0, faults: [{ kind: "error", what: `the state could not be opened: ${firstLine(e)}`, detail: "" }] }); }
        }
      } finally { await page.context().close(); }
      log(`cross ${pointer} ${who}: ${todo.length} states`);
    }

    // touch: real touch events on the chrome at an iPad's sizes (one page, the visitor's)
    if (wantPasses.includes("touch") && pointer === "coarse" && engine === "chromium") for (const size of sizes.filter(([w]) => w >= deskFrom).slice(0, 2)) {
      if (late()) { left.push(`touch ${size[0]}x${size[1]}`); continue; }
      const page = await openPage("visitor", pointer, size);
      const faults = [], bad = (what, detail = "") => faults.push({ kind: "touch", what, detail });
      const mineId = `${FIX}-touch-${Math.random().toString(36).slice(2, 8)}`;
      try {
        const cdp = await page.context().newCDPSession(page);
        const touch = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i, radiusX: 8, radiusY: 8, force: 1 })) });
        const hold = async ([x, y], ms) => { await touch("touchStart", [[x, y]]); await page.waitForTimeout(ms); };
        const lift = () => touch("touchEnd", []);
        const drag = async (from, to, steps = 10) => { await touch("touchStart", [from]); for (let i = 1; i <= steps; i++) { await touch("touchMove", [[from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps]]); await page.waitForTimeout(24); } await lift(); await settled(page, 250); };
        const mid = (sel) => page.evaluate((sel) => { const e = document.querySelector(sel); if (!e) return null; e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect(); return r.width ? [r.left + r.width / 2, r.top + r.height / 2] : null; }, sel);
        await bare(page);
        // a held press shows the control's words, and presses nothing
        const eye = await mid("#eye-button");
        if (!eye) bad("the eye button is not on screen");
        else {
          await hold(eye, 700);
          const tip = await page.evaluate(() => { const t = document.getElementById("instant-tip"), b = document.getElementById("eye-button"); return { shown: !!t && !t.hidden, words: t?.textContent ?? "", title: b?.dataset.title || b?.title || "" }; });
          await lift(); await settled(page, 200);
          const opened = await page.evaluate(() => { const e = document.getElementById("eye-plate"); return !!e && !e.hidden; });
          if (!tip.shown || !tip.words || tip.words !== tip.title) bad("a finger held on a bar button does not show its words", JSON.stringify(tip));
          if (opened) bad("the held press that showed the words also pressed the button");
          await page.touchscreen.tap(size[0] - 60, Math.round(size[1] / 2)); await settled(page, 200);
          if (await page.evaluate(() => { const t = document.getElementById("instant-tip"); return !!t && !t.hidden; })) bad("the words stay up after the next touch");
        }
        // a tap presses: What shows opens, and a tap turns a switch
        await bare(page);
        await press(page, "#eye-button");
        const sw = await page.evaluate(() => { const row = document.querySelector("#eye-plate [role=switch], #eye-plate button[aria-pressed], #eye-plate input[type=checkbox]"); if (!row) return null; row.id ||= "fit-switch"; return { id: row.id, on: row.getAttribute("aria-checked") ?? row.getAttribute("aria-pressed") ?? String(row.checked) }; });
        if (!sw) bad("What shows has no switch to tap");
        else {
          const at = await mid(`#${sw.id}`); await page.touchscreen.tap(at[0], at[1]); await settled(page, 300);
          const now = await page.evaluate((id) => { const row = document.getElementById(id); return row ? row.getAttribute("aria-checked") ?? row.getAttribute("aria-pressed") ?? String(row.checked) : null; }, sw.id);
          if (now === sw.on) bad("a tap on a switch of What shows does not turn it", JSON.stringify({ before: sw.on, after: now }));
          else { await page.touchscreen.tap(at[0], at[1]); await settled(page, 300); }
        }
        await bare(page);
        // a bench of the visitor's own for the finger to size and move (taken away afterwards)
        const made = await page.evaluate(async () => { const { grid, rig, sampleHeight } = window.exit12n, [fx, fy] = rig.state().focus, r = (v) => Math.round(v * 100) / 100, x = r(fx + 8), y = r(fy + 12), ll = grid.local.toLatLon(x, y); return [x, y, r(await sampleHeight(ll.lat, ll.lon))]; });
        await call("/submissions", PEOPLE.visitor.device, { id: mineId, kind: "point", typeId: "add-bench", widthM: 1.8, lengthM: 0.6, shape: "square", rotationDeg: 0, color: "#8a6d3b", coords: [made] });
        await until(page, "the bench", (id) => window.exit12n.tools.submissions().some((q) => q.id === id), mineId, 20_000);
        await select(page, mineId, true);
        // a finger drags a slider
        const slider = await page.evaluate(() => { const e = document.querySelector("#pop-w, #pop-wn"); if (!e) return null; e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect(), t = (Number(e.value) - Number(e.min)) / (Number(e.max) - Number(e.min)); return { id: e.id, value: e.value, y: r.top + r.height / 2, from: r.left + 22 + t * (r.width - 44), to: r.left + r.width - 30, h: r.height }; });
        if (!slider) bad("my bench's view has no width slider");
        else {
          await drag([slider.from, slider.y], [slider.to, slider.y]);
          const value = await page.evaluate((id) => document.getElementById(id)?.value ?? null, slider.id);
          if (value === null || Number(value) <= Number(slider.value)) bad("a finger dragging the width slider does not change the width", JSON.stringify({ before: slider.value, after: value, slider }));
        }
        // a finger drags my bench by its pin
        await page.evaluate(() => window.exit12n.tools.select(null)); await settled(page, 300);
        const pin = await page.evaluate((id) => { const x = window.exit12n, p = x.tools.pinned?.().find((q) => q.id === id || q.ids?.includes(id)), s = x.tools.submissions().find((q) => q.id === id); return p && s ? { x: p.headX, y: p.headY, at: s.coords[0] } : null; }, mineId);
        if (!pin) bad("my bench shows no pin to drag");
        else {
          await drag([pin.x, pin.y], [pin.x + 70, pin.y + 40], 12);
          await page.waitForFunction(() => window.exit12n.tools.writesInFlight?.() === 0, null, { timeout: 8000 }).catch(() => {});
          const after = await page.evaluate((id) => { const x = window.exit12n, q = x.tools.submissions().find((s) => s.id === id); return { at: q?.coords[0] ?? null, selected: x.tools.selected()?.id ?? null }; }, mineId);
          const moved = after.at ? Math.hypot(after.at[0] - pin.at[0], after.at[1] - pin.at[1]) : 0;
          if (moved < 0.3) bad("a finger dragging my bench by its pin does not move it", JSON.stringify({ moved, selected: after.selected, pin }));
        }
        await shot(page, `touch-${size[0]}x${size[1]}`);
      } catch (e) { bad(`the touch path stopped: ${firstLine(e)}`); }
      finally { await call(`/submissions/${mineId}`, PEOPLE.visitor.device, null, "DELETE").catch(() => {}); await page.context().close(); }
      records.push({ pass: "touch", pointer, state: "touch", w: size[0], h: size[1], layout: "desk", faults });
      log(`touch ${size[0]}x${size[1]}: ${faults.length} faults`);
    }
  }

  // half states: live at a size against fresh at the same size
  const at = (r) => `${r.pointer}/${r.state}/${r.w}x${r.h}`;
  const fresh = new Map(records.filter((r) => r.pass === "fresh" && r.boxes).map((r) => [at(r), r]));
  for (const r of records.filter((r) => r.pass === "live" && r.boxes)) {
    const f = fresh.get(at(r)); if (!f) continue;
    // (the ruler's length is the camera's zoom and the strip's height is which suggestion came up: neither is the layout's; their place is)
    // (what hangs under the strip moves with it: where the strip is another height, its top follows and is not compared)
    const stripMoved = Math.abs((f.boxes.strip?.[3] ?? 0) - (r.boxes.strip?.[3] ?? 0)) > 1.5 || !f.boxes.strip !== !r.boxes.strip;
    const hung = new Set(["window", "add", "eye", "several", "says", "status"]);   // (their top, and a window's height with it, follow the strip)
    const same = (k, a, b) => (stripMoved && hung.has(k) ? [0, 2].every((i) => Math.abs(a[i] - b[i]) <= 1.5) : k === "ruler" ? Math.abs(a[0] - b[0]) <= 1.5 && Math.abs(a[1] + a[3] - b[1] - b[3]) <= 1.5 : k === "strip" ? [0, 1, 2].every((i) => Math.abs(a[i] - b[i]) <= 1.5) : a.every((v, i) => Math.abs(v - b[i]) <= 1.5));
    const differ = Object.keys({ ...f.boxes, ...r.boxes }).filter((k) => !f.boxes[k] || !r.boxes[k] || !same(k, f.boxes[k], r.boxes[k]));
    if (differ.length || f.view !== r.view) r.faults.push({ kind: "half state", what: `resized to this size, not as when opened at it: ${[...(f.view !== r.view ? ["the view"] : []), ...differ].join(", ")}`, detail: differ.map((k) => `${k} opened ${JSON.stringify(f.boxes[k] ?? null)} resized ${JSON.stringify(r.boxes[k] ?? null)}`).join("; ").slice(0, 300) });
  }
  if (left.length) records.push({ pass: "run", pointer: "", state: "", w: 0, h: 0, faults: [{ kind: "error", what: `out of time, not measured: ${left.join("; ")}`, detail: "run it in parts (--part i/n)" }] });
} catch (e) { log(`stopped: ${firstLine(e)}`); records.push({ pass: "run", pointer: "", state: "", w: 0, h: 0, faults: [{ kind: "error", what: `the run stopped: ${firstLine(e)}`, detail: "" }] }); }
finally { await browser?.close(); }

// ── the fault list: one line per fault, with the sizes it shows at ──────────────────────────────
const lines = new Map();
for (const r of records) for (const f of r.faults) {
  const key = `${f.kind} | ${f.what}`;
  const l = lines.get(key) ?? { kind: f.kind, what: f.what, detail: f.detail, at: new Map() };
  const where = `${r.pointer} ${r.layout ?? "?"}`;
  (l.at.get(where) ?? l.at.set(where, { states: new Set(), sizes: new Set() }).get(where)).states.add(r.state);
  l.at.get(where).sizes.add(`${r.w}x${r.h}`);
  lines.set(key, l);
}
/** Widths as ranges: "360 to 680, 720" (heights dropped when a whole run of widths shares them). */
const ranges = (sizes) => { const ws = [...new Set([...sizes].map((s) => Number(s.split("x")[0])))].sort((a, b) => a - b); const out = []; let a = ws[0], b = ws[0]; for (const w of ws.slice(1)) { if (w - b <= 20) b = w; else { out.push(a === b ? `${a}` : `${a} to ${b}`); a = b = w; } } if (ws.length) out.push(a === b ? `${a}` : `${a} to ${b}`); return out.join(", "); };
const list = [...lines.values()].sort((x, y) => x.kind.localeCompare(y.kind) || x.what.localeCompare(y.what)).map((l) => ({ kind: l.kind, what: l.what, example: l.detail,
  at: [...l.at].map(([where, v]) => ({ where, states: [...v.states], widths: ranges(v.sizes), sizes: v.sizes.size })) }));
writeFileSync(outFile, JSON.stringify({ url, sizes: wantSizes, pointer: wantPointer, deskFrom, measured: records.length, faults: list, records: records.map(({ boxes, ...r }) => ({ ...r, boxes })) }, null, 1));
const byKind = {};
for (const l of list) byKind[l.kind] = (byKind[l.kind] ?? 0) + 1;
console.log(`\n${records.length} measurements; ${list.length} distinct faults: ${Object.entries(byKind).map(([k, n]) => `${k} ${n}`).join(", ") || "none"}`);
for (const l of list) console.log(`${l.kind.toUpperCase()}  ${l.what}${l.example ? `  (${l.example})` : ""}\n    ${l.at.map((a) => `${a.where}: ${a.states.slice(0, 8).join(", ")}${a.states.length > 8 ? `, +${a.states.length - 8}` : ""} at ${a.widths}`).join("\n    ")}`);
console.log(`\nwritten: ${outFile}`);
process.exit(list.length ? 1 : 0);
