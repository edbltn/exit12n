// node check-it-works/44-keep-the-controls-still.mjs --url http://localhost:<your build>/ --api <the votes API> [--gl metal|swiftshader]
//      [--sizes 360x740,375x667,393x852,430x932,459x780] [--sheet DIR] [--only <state>,<state>]
// Eric's ask of 2026-11-16 for the whole mobile interface: "controls are misaligned and don't stay in the same place as
// you tap through states; things jump around". This walks every state a phone user can reach, by real taps, at five
// phone sizes (a 360 px Android's, three iPhones', and the 459×780 his own phone reports with Safari's page zoom at
// 85%) and at rest in landscape, records every control's rectangle in each, and holds the layout to five rules:
//   Still: every persistent control (the top bar's, the bottom bar's, the location button) has the same rectangle,
//     within half a pixel, in every state in which it shows. A state in which a sheet covers the bottom bar on purpose
//     is named in COVERS below; there the bottom bar's controls may be hidden, never somewhere else, and they are back
//     where they were when the sheet closes. The top bar's are never hidden or covered once the map is up. The microphone
//     does not move in voice mode either (Eric, 2026-11-21): the live controls come to the middle of the map.
//   No shift: through every transition the browser reports no layout shift inside the bars (Chromium's layout-shift
//     entries), so nothing in them changes size when a label or an icon changes.
//   Aligned: in each bar the controls share a height and a top edge; the quick buttons (the trees, the location
//     button, Add) are evenly spaced, and Top proposals stands clear of them; the left and right margins match each
//     other and the other bar's; the two bars' controls are one height; every margin and gap is a whole number of
//     4 px steps; the three live voice buttons are one size, side by side, centred.
//   One sheet: the menu, the Add window, a proposal's card (Details open or not), the Top proposals, the hotspots, the
//     name plate, the tip and About all come up as the same sheet: the same left, right and bottom edges, under the top
//     bar, never over it, and one at a time (the tip opened over a card puts the card away while it is up).
//   Clear: no control overlaps another; every touch target is at least 44 by 44 px; with a phone's safe-area insets set
//     (the page reads them through --safe-top, --safe-bottom, --safe-left and --safe-right) nothing a finger needs sits
//     under the notch or the home indicator; what is heard in voice mode never covers a control.
// The same check passes on the Riverside build and on the Exit 12N build (run it once for each).
// Where the one panel stands (Exit 12N, 2026-11-19): its × puts it away at rest, its Top view is the top proposals, its
// handle opens a peeking proposal before the card's Details, note and Copy, and on a desk (over 900 px) it is a side rail,
// not a sheet.
// RETIRED where the one bar stands (Exit 12N since 2026-11-20; coding-shepherd's ruling): these rules are the dock's
// (a bottom bar of Top proposals, the trees switch, the location button and Add), which is gone there. The one bar's
// layout is read by 90-keep-one-bar.mjs instead (seven widths, 360 to 1600 px), and this check says SKIP and passes
// nothing on such a page. It still runs in full on an area without the one bar (Riverside).
// --sheet DIR also writes every state's screenshot, the rectangles (rects.json) and one page of them all (index.html:
// states down, sizes across), to look at.
// The proposals it makes (through the page, as two voters of its own) are deleted at the end.
// Run it under the machine-wide lock: lockf -k -t 1200 /tmp/exit12n-headless.lock node check-it-works/44-keep-the-controls-still.mjs --url … --api …
import { chromium, devices } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const base = new URL(opt("--url", "http://localhost:5173/"));
const api = opt("--api", null);
if (/:5112\b/.test(api ?? base.toString()) && !args.includes("--allow-shared")) { console.error("Refusing the shared API (:5112): pass --api to your own, or --allow-shared"); process.exit(2); }
const gl = opt("--gl", "swiftshader"); // metal: this Mac's GPU, still headless
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];
const SIZES = opt("--sizes", "360x740,375x667,393x852,430x932,459x780").split(",").map((s) => { const [w, h] = s.split("x").map(Number); return { w, h, name: s }; });
const sheet = opt("--sheet", null); // only when asked for: a hundred and fifty screenshots are not part of a suite run
const only = opt("--only", "").split(",").filter(Boolean);
/** A phone's insets for the Clear rule: the notch and the home indicator of an iPhone 15 held upright, opened from the home screen. */
const INSETS = { top: 59, bottom: 34, left: 0, right: 0 };
const STEP = 4, HALF = 0.5, TARGET = 44;

const t0 = Date.now();
const log = (m) => console.log(`[${Math.round((Date.now() - t0) / 1000)} s] ${m}`);
log(`started ${new Date().toISOString()} (waiting here means another check holds the machine lock)`);
setTimeout(() => { console.log("watchdog: 18 minutes, stopping"); void cleanUp().finally(() => process.exit(3)); }, 18 * 60_000).unref();
const browser = await chromium.launch({ headless: true, args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL (${fail})`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 260);
const contexts = [];
const made = []; // [submission id, the voter that owns it]
/** Whether the area asks a first visit its name (its file's `askName`); Exit 12N, which has no file, does not. */
const asksName = (area) => !!area && JSON.parse(readFileSync(new URL(`../10-fetch-the-ground/areas/${area}.json`, import.meta.url), "utf8")).askName === true;
/** A site that is not on this Mac is a live one, with or without --live, and nothing this check does may stay there
 *  (the review of 2026-11-16: it left a name row for every browser it opened and a voice-log row for every line it
 *  said). Every fresh browser saves the name it goes by (PUT /api/me), and the voice log keeps each line said (POST
 *  /api/voice/log): on a live site both are answered here and never reach the API. The proposals it draws for its walk it deletes itself. */
const live = args.includes("--live") || !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(base.hostname);
const keptOff = { names: 0, lines: 0, refused: [] };
async function writeNothingOnLive(context) {
  if (!live) return;
  await context.route((url) => url.pathname.includes("/api/"), (route) => {
    const req = route.request(), method = req.method(), path = new URL(req.url()).pathname, origin = req.headers().origin;
    const answer = (body) => route.fulfill({ status: 200, contentType: "application/json", headers: origin ? { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" } : {}, body: JSON.stringify(body) });
    if (method === "PUT" && path.endsWith("/api/me")) { keptOff.names++; let name = ""; try { name = req.postDataJSON()?.name ?? ""; } catch { /* no body */ } return answer({ name, signedIn: false }); }
    if (method === "POST" && path.endsWith("/api/voice/log")) { keptOff.lines++; return answer({}); }
    return route.continue();
  });
}
const sayWhatWasKeptOff = () => { if (live) say("Nothing left on the live site", keptOff.refused.length === 0, `${keptOff.names} name save(s) and ${keptOff.lines} voice-log record(s) answered here, none sent to the API`, `tried to write: ${keptOff.refused.join(", ")}`); };
/** Delete what the walk drew (each as its own voter), and say so when one is refused. Run at the end, and by the watchdog. */
async function cleanUp() {
  if (!api) return;
  for (const [id, owner] of made.splice(0)) {
    const status = await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": owner ?? "" } }).then((r) => r.status, () => 0);
    if (status !== 204 && status !== 200 && status !== 404) console.log(`a proposal of the check's own was not deleted (${id}: ${status})`);
  }
}

/** The persistent controls: the top bar's, the bottom bar's, the location button among them. */
const PERSISTENT = ["voice-mic", "layers-button", "top-button", "trees-buildings", "locate", "tool-add"];
/** The top bar's controls among them: no sheet ever covers these. */
const TOP_BAR = new Set(["voice-mic", "layers-button"]);
/** States in which a sheet covers the bottom bar on purpose (or the map has not shown yet): there its controls may be
 *  hidden or covered. Covering is the only exception to Still, and `rest-again` shows they came back where they were. */
const COVERS = new Set(["loading", "first-visit-name", "menu", "your-name", "how-to-move", "about", "hotspots", "add-window", "add-search", "selected", "details", "details-short-note",
  "details-long-note", "another's", "voted", "top-list", "from-the-list", "tip-over-a-card", "voice-over-a-card",
  "copy"]); // Copy is tapped on a card, over the bar: the bar stays as it was, hidden, until the copy is down (check 82), so nothing appears
/** He tapped the voice circle and it went to the bottom centre: the one control that moves, in these states only. */
const VOICE = new Set(["voice-listening", "voice-three-lines", "voice-muted", "voice-over-a-card"]);
/** The sheet each covering state shows, for One sheet. */
const SHEETS = { "first-visit-name": "#name-plate", menu: "#layers", "your-name": "#name-plate", "how-to-move": "#camera-tip", about: ".about-plate", hotspots: "#rail", "add-window": "#presets",
  selected: "#rail", details: "#rail", "details-long-note": "#rail", "another's": "#rail", "top-list": "#top-list", "from-the-list": "#rail" };

// ── in the page ──────────────────────────────────────────────────────────────────────────────────────────────────
/** A recognizer that hands on words when told, and the bars' layout shifts as the browser reports them. */
const STAND_INS = () => {
  class FakeRecognition {
    constructor() { this.lang = ""; this.interimResults = false; this.maxAlternatives = 1; this.continuous = false; this.onresult = null; this.onerror = null; this.onend = null; this.results = []; }
    start() { window.__listening = this; }
    stop() { if (window.__listening === this) window.__listening = null; this.onend?.(); }
    abort() { this.stop(); }
  }
  window.SpeechRecognition = FakeRecognition;
  window.webkitSpeechRecognition = FakeRecognition;
  window.__say = (text) => {
    const r = window.__listening;
    if (!r) return false;
    r.results.push(Object.assign([{ transcript: text, confidence: 0.9 }], { isFinal: true }));
    r.onresult?.({ resultIndex: r.results.length - 1, results: r.results });
    return true;
  };
  window.__shifts = [];
  const did = []; // what the page changed lately (which element was shown, hidden or re-classed), so a shift can say what came just before it
  document.addEventListener("DOMContentLoaded", () => {
    new MutationObserver((ms) => {
      for (const m of ms) {
        const t = m.target;
        if (t.nodeType !== 1 || t.closest("#labels, #scene")) continue;
        did.push([performance.now(), `${t.id || String(t.className).split(" ")[0] || t.tagName.toLowerCase()} ${m.attributeName}=${String(t.getAttribute(m.attributeName)).slice(0, 24)}`]);
        if (did.length > 40) did.shift();
      }
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["hidden", "class", "style", "data-mode", "data-state", "data-map", "aria-busy", "aria-pressed"] });
  });
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) for (const s of e.sources ?? []) {
        const n = s.node;
        const bar = n && n.nodeType === 1 ? n.closest("#toolbar, #dock") : null;
        if (!bar) continue;
        const r = (q) => [q.x, q.y, q.width, q.height].map((v) => Math.round(v * 10) / 10);
        const before = did.filter(([t, what]) => t <= e.startTime + 50 && t >= e.startTime - 400 && !/^voice-(line|cancel|confirm|subtitles) /.test(what)).slice(-8).map(([, what]) => what);
        window.__shifts.push({ node: n.id || String(n.className).split(" ")[0] || n.tagName.toLowerCase(), bar: bar.id, from: r(s.previousRect), to: r(s.currentRect), after: before });
      }
    }).observe({ type: "layout-shift", buffered: true });
  } catch { /* a browser without layout-shift entries: No shift then rests on Still alone */ }
  window.__turnTo = (compass) => window.dispatchEvent(new DeviceOrientationEvent("deviceorientationabsolute", { alpha: (360 - compass) % 360, beta: 35, gamma: 2, absolute: true }));
};
/** Every control on screen with its rectangle, and the regions' rectangles. */
const COLLECT = () => {
  const round = (v) => Math.round(v * 10) / 10;
  const box = (el) => { const r = el.getBoundingClientRect(); return { x: round(r.left), y: round(r.top), w: round(r.width), h: round(r.height) }; };
  /** What shows of an element: its rectangle cut to every scrolling or clipping box it sits in. */
  const seen = (el) => {
    const r = el.getBoundingClientRect();
    let [l, t, rt, b] = [r.left, r.top, r.right, r.bottom];
    for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.overflowY === "visible" && s.overflowX === "visible") continue;
      const c = n.getBoundingClientRect();
      l = Math.max(l, c.left); t = Math.max(t, c.top); rt = Math.min(rt, c.right); b = Math.min(b, c.bottom);
    }
    return { vx: round(l), vy: round(t), vw: round(Math.max(0, rt - l)), vh: round(Math.max(0, b - t)) };
  };
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0 || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) return false;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) { const s = getComputedStyle(n); if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return false; }
    return true;
  };
  const REGIONS = ["#toolbar", "#dock", "#layers", "#presets", "#top-list", "#draw-card", "#hotspot-card", "#name-plate", "#camera-tip", ".about-plate", "#voice-stage", "#voice-says", "#status", "#draw-notice", "#pick-list", "#rail"];
  const regionOf = (el) => { for (const sel of REGIONS) if (el.closest(sel)) return sel; return "(map)"; };
  const controls = [];
  for (const el of document.querySelectorAll("button, a[href], input, select, textarea, summary, [role=button], label.layer, label.forever")) {
    if (!shown(el)) continue;
    if (el.matches("input[type=checkbox], input[type=radio]") && el.closest("label")) continue; // its label is the target
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2)));
    const top = !!hit && (hit === el || el.contains(hit) || hit.contains(el));
    const text = (el.getAttribute("aria-label") || el.innerText || el.getAttribute("placeholder") || "").replace(/\s+/g, " ").trim().slice(0, 28);
    controls.push({ key: el.id || `${regionOf(el)} ${el.tagName.toLowerCase()} "${text}"`, id: el.id || null, text, region: regionOf(el), top, under: top ? null : (hit ? hit.id || String(hit.className).split(" ")[0] || hit.tagName.toLowerCase() : "nothing"), ...box(el), ...seen(el) });
  }
  const regions = {};
  for (const sel of [...REGIONS, "#voice-subtitles", ".voice-live", "#voice-mute", "#voice-send", "#voice-close", "#first-hint", "#you-are-here", "#tool-here", "#toolbar .logo", ".dock-start", ".dock-end", "#voice-line", "#voice-note"]) {
    const el = document.querySelector(sel);
    if (el && shown(el)) regions[sel] = box(el);
  }
  const shifts = window.__shifts.splice(0);
  return { controls, regions, shifts, vw: innerWidth, vh: innerHeight, scale: window.visualViewport?.scale ?? 1, panel: !!document.querySelector("#rail[data-panel]") };
};

// ── the walk ─────────────────────────────────────────────────────────────────────────────────────────────────────
async function newPhone(size, { first = false, insets = false, landscape = false } = {}) {
  const context = await browser.newContext({ viewport: { width: size.w, height: size.h }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, userAgent: devices["iPhone 15"].userAgent,
    permissions: ["geolocation", "accelerometer", "gyroscope", "magnetometer"], geolocation: { latitude: 40.758, longitude: -73.9855, accuracy: 20 } }); // Times Square until the walk says otherwise
  contexts.push(context);
  await writeNothingOnLive(context);
  await context.addInitScript(STAND_INS);
  if (!first) await context.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } });
  // the sign-in prompt (under the bar on every signed-out load where accounts are on; check 89 reads it) is put away as it appears
  await context.addInitScript(() => { new MutationObserver(() => document.getElementById("prompt-not-now")?.click()).observe(document, { childList: true, subtree: true }); });
  await context.addInitScript(() => { try { localStorage.setItem("exit12n.voiceTold", "1"); } catch { /* storage off */ } });
  if (insets) await context.addInitScript((i) => {
    const set = () => { const s = document.documentElement?.style; if (!s) return; s.setProperty("--safe-top", `${i.top}px`); s.setProperty("--safe-bottom", `${i.bottom}px`); s.setProperty("--safe-left", `${i.left}px`); s.setProperty("--safe-right", `${i.right}px`); };
    set(); document.addEventListener("DOMContentLoaded", set);
  }, landscape ? { top: 0, bottom: 21, left: 59, right: 59 } : INSETS);
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !m.text().includes("ERR_CONNECTION_RESET")) errors.push(`console: ${m.text().slice(0, 200)}`); });
  return { context, page };
}
const ready = (page) => page.waitForFunction(() => window.exit12n?.state?.phase === "ready" && !!window.exit12n.visits && !!window.exit12n.voice && document.body.dataset.map !== "loading", null, { timeout: 240_000 });
const tapAt = async (p, sel) => { const b = await p.locator(sel).first().boundingBox(); if (!b) throw new Error(`${sel} is not on screen`); await p.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); };
/** On a phone the one panel (Exit 12N, 2026-11-19) shows a proposal at peek, its title and vote row only: its handle opens it
 *  to the card's Details, note and Copy. Nothing where there is no panel, or where it is open already. */
const openPanel = async (p) => {
  if (!(await p.evaluate(() => document.querySelector("#rail[data-panel]")?.dataset.detent === "peek"))) return;
  await tapAt(p, "#panel-handle");
  await p.waitForFunction(() => document.getElementById("rail")?.dataset.detent === "open", null, { timeout: 5_000 });
  await p.waitForTimeout(300);
};
const quiet = async (p, ms = 450) => { await p.waitForFunction(() => !window.exit12n?.rig || (!window.exit12n.rig.moving && !window.exit12n.rig.flying), null, { timeout: 15_000 }).catch(() => undefined); await p.waitForTimeout(ms); };
/** Put everything away: menus, plates, the card, voice mode, an armed type. */
const toRest = async (p) => {
  await p.evaluate(() => {
    const e = window.exit12n, tap = (id) => { const el = document.getElementById(id); if (el && !el.hidden && el.getBoundingClientRect().width > 0) el.click(); };
    if (e.voice?.mode?.().on) tap("voice-send");
    tap("voice-cancel"); tap("camera-tip-close"); tap("about-plate-close"); tap("name-skip"); tap("top-list-close");
    tap("panel-close"); // the one panel (Exit 12N, 2026-11-19): its × puts away whatever view it shows
    if (e.state.menu) document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    if (e.state.menu && document.getElementById("layers-button")) document.getElementById("layers-button").click();
    e.tools?.setMode("select"); e.tools?.select(null); e.tools?.selectThing?.(null);
    const hot = document.getElementById("hotspot-card"); if (hot && !hot.hidden) document.getElementById("window-minimize-hotspots")?.click();
  });
  await quiet(p, 350);
};

/** Walk the states at one size. Returns [{ state, controls, regions, shifts, error? }]. */
async function walk(size, shotDir, nth = 0) {
  const out = [];
  const { context, page } = await newPhone(size, { first: true });
  let n = 0;
  const capture = async (state, enter, { rest = true } = {}) => {
    if (only.length && !only.includes(state) && state !== "rest") { if (rest && enter) await toRest(page).catch(() => undefined); return; }
    let error = null;
    try { if (enter) await enter(); } catch (e) { error = firstLine(e); }
    await quiet(page, 350).catch(() => undefined);
    const got = await page.evaluate(COLLECT).catch((e) => ({ controls: [], regions: {}, shifts: [], vw: size.w, vh: size.h, scale: 1, failed: firstLine(e) }));
    const file = `${String(++n).padStart(2, "0")}-${state}.png`;
    if (shotDir) await page.screenshot({ path: join(shotDir, file), timeout: 60_000 }).catch(() => undefined);
    out.push({ state, file, error, ...got });
    if (error) log(`  ${size.name} ${state}: could not get there (${error})`);
    if (rest) await toRest(page).catch(() => undefined);
  };

  // the page before the map shows
  await page.goto(base.toString(), { waitUntil: "commit" });
  await page.waitForFunction(() => !!document.getElementById("toolbar") && !!document.body, null, { timeout: 30_000 }).catch(() => undefined);
  await page.waitForTimeout(500);
  await capture("loading", null, { rest: false });
  await ready(page);
  // where the one bar stands these rules are retired (the header says why): say so once and walk nothing
  if (await page.evaluate(() => document.body.hasAttribute("data-one-bar"))) throw new Error(ONE_BAR);
  await page.waitForTimeout(2500);
  // a first visit: where the area asks (its file's `askName`), the plate asks the name; where it does not, there is no such state
  if (asksName(await page.evaluate(() => document.body.dataset.area ?? ""))) {
    await capture("first-visit-name", async () => { await page.waitForSelector("#name-plate:not([hidden])", { timeout: 15_000 }); }, { rest: false });
    await page.evaluate(() => document.getElementById("name-skip")?.click());
  }
  await quiet(page);
  await page.evaluate(() => { window.__shifts.length = 0; }); // from here on: the bars are up, and every shift in them counts
  await capture("rest", null, { rest: false });

  const facts = await page.evaluate(() => { const e = window.exit12n, [cx, cy] = e.region.centre(); const ll = e.grid.local.toLatLon(cx, cy); return { cx, cy, lat: ll.lat, lon: ll.lon, me: localStorage.getItem("exit12n.deviceId") }; });

  await capture("trees-off", async () => { await tapAt(page, "#trees-buildings"); }, { rest: false });
  await tapAt(page, "#trees-buildings").catch(() => undefined);
  await quiet(page, 200);

  // the location button: found, then the compass
  await context.setGeolocation({ latitude: facts.lat, longitude: facts.lon, accuracy: 12 });
  await capture("location-found", async () => {
    await tapAt(page, "#locate");
    await page.waitForFunction(({ x, y }) => { const r = window.exit12n.rig; return Math.hypot(r.target.x - x, r.target.y - y) < 3 && !r.flying; }, { x: facts.cx, y: facts.cy }, { timeout: 30_000 });
  }, { rest: false });
  await page.waitForTimeout(600);
  await capture("compass-on", async () => {
    const b = await page.locator("#locate").boundingBox();
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); await page.waitForTimeout(110); await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await page.waitForTimeout(200);
    await page.evaluate(() => window.__turnTo(60));
    await page.waitForFunction(() => window.exit12n.rig.following, null, { timeout: 5_000 });
  }, { rest: false });
  await page.waitForTimeout(600);
  await tapAt(page, "#locate").catch(() => undefined); // one tap ends the compass
  await quiet(page, 900);

  // the menu and what it opens
  const openMenu = async () => { if (!(await page.evaluate(() => window.exit12n.state.menu === "layers"))) await tapAt(page, "#layers-button"); await page.waitForSelector("#layers:not([hidden])", { timeout: 5_000 }); await page.waitForTimeout(250); };
  await capture("menu", openMenu);
  await capture("your-name", async () => { await openMenu(); await tapAt(page, "#name-chip"); await page.waitForSelector("#name-plate:not([hidden])", { timeout: 5_000 }); });
  await capture("how-to-move", async () => { await openMenu(); await tapAt(page, "#help-button"); await page.waitForSelector("#camera-tip:not([hidden])", { timeout: 5_000 }); });
  await capture("about", async () => { await openMenu(); await tapAt(page, "#about-button"); await page.waitForSelector(".about-plate:not([hidden])", { timeout: 5_000 }); });
  await capture("hotspots", async () => { await openMenu(); await tapAt(page, "#more-hotspots"); await page.waitForSelector("#hotspot-card:not([hidden])", { timeout: 5_000 }); });

  // another voter's proposal, for the list and a vote (made through a page of its own, at desk size)
  let theirs = null;
  try {
    const other = await browser.newContext({ viewport: { width: 1000, height: 800 } });
    await writeNothingOnLive(other);
    contexts.push(other);
    await other.addInitScript(() => { try { localStorage.setItem("exit12n.name", "Another neighbour"); } catch { /* storage off */ } });
    const op = await other.newPage();
    await op.goto(base.toString(), { waitUntil: "load" });
    await op.waitForFunction(() => window.exit12n?.state?.phase === "ready" && !!window.exit12n.tools, null, { timeout: 240_000 });
    theirs = await op.evaluate(async ({ cx, cy, nth }) => {
      const { tools, grid } = window.exit12n;
      tools.select(null); tools.setMode("place"); await tools.setStyle({ typeId: "add-bench" });
      const s = await tools.placeDot(grid.local.toLatLon(cx + 14 * Math.cos(2.1 * nth + 0.5), cy + 14 * Math.sin(2.1 * nth + 0.5)));
      tools.select(null); tools.setMode("select");
      return { id: s.id, owner: localStorage.getItem("exit12n.deviceId") };
    }, { ...facts, nth });
    made.push([theirs.id, theirs.owner]);
    await other.close();
  } catch (e) { log(`  the other voter's proposal was not made (${firstLine(e)})`); }

  // Add: the window, a search, a type chosen and being placed, then placed and selected
  await capture("add-window", async () => { await tapAt(page, "#tool-add"); await page.waitForSelector("#presets:not([hidden])", { timeout: 5_000 }); }, { rest: false });
  await capture("add-search", async () => { await page.locator("#preset-search").fill("bench"); await page.waitForSelector("#presets .row.type", { timeout: 5_000 }); }, { rest: false });
  await capture("placing", async () => { await page.locator("#presets .row.type").first().tap(); await page.waitForFunction(() => window.exit12n.tools.mode() === "place", null, { timeout: 5_000 }); }, { rest: false });
  let mine = null;
  await capture("selected", async () => {
    const at = await page.evaluate(({ cx, cy, nth }) => window.exit12n.screenOf(cx + 7 * Math.cos(2.1 * nth + 3.6), cy + 7 * Math.sin(2.1 * nth + 3.6)), { ...facts, nth });
    await page.touchscreen.tap(at.x, at.y);
    await page.waitForFunction(() => !!window.exit12n.tools.selected(), null, { timeout: 15_000 });
    mine = await page.evaluate(() => window.exit12n.tools.selected().id);
    made.push([mine, facts.me]);
    await page.waitForSelector("#draw-card:not([hidden])", { timeout: 5_000 });
  }, { rest: false });
  await capture("details", async () => { await openPanel(page); if (await page.evaluate(() => document.getElementById("card-details")?.hidden)) await tapAt(page, "#card-details-button"); await page.waitForSelector("#card-details:not([hidden])", { timeout: 5_000 }); }, { rest: false });
  const note = async (text) => { await openPanel(page); const f = page.locator("#note"); await f.fill(text); await f.blur(); await page.waitForTimeout(900); if (await page.evaluate(() => document.getElementById("card-details")?.hidden)) await tapAt(page, "#card-details-button"); };
  await capture("details-short-note", () => note("A bench here, facing the river."), { rest: false });
  await capture("details-long-note", () => note("A bench here, facing the river, under the two old elms where the path bends. People stop at this spot already and sit on the wall, which is too low for anyone with a bad knee. Two benches would let a walking group rest together, and a third across the path would catch the evening sun for the people who come down after work."), { rest: false });
  await capture("copy", async () => { await openPanel(page); await page.locator("#copy").scrollIntoViewIfNeeded(); await tapAt(page, "#copy"); await page.waitForTimeout(500); });

  if (theirs) {
    await capture("another's", async () => { await page.evaluate(async (id) => { await window.exit12n.tools.refresh(); window.exit12n.tools.select(id); }, theirs.id); await page.waitForSelector("#draw-card:not([hidden])", { timeout: 5_000 }); }, { rest: false });
    await capture("voted", async () => { await tapAt(page, "#cast-up"); await page.waitForFunction(() => document.getElementById("cast-up")?.getAttribute("aria-pressed") === "true", null, { timeout: 10_000 }); });
  }
  await capture("top-list", async () => { await tapAt(page, "#top-button"); await page.waitForSelector("#top-list:not([hidden]) .top-row, #panel-top:not([hidden]) .top-row", { timeout: 8_000 }); }, { rest: false });
  await capture("from-the-list", async () => { await page.locator("#top-list .top-row:visible, #panel-top .top-row:visible").first().tap(); await page.waitForSelector("#draw-card:not([hidden])", { timeout: 15_000 }); }, { rest: false });
  // with that card up: the tip from the menu (one sheet at a time), then voice mode (the circles and the words stand clear of the card and of the top bar)
  await capture("tip-over-a-card", async () => { await openMenu(); await tapAt(page, "#help-button"); await page.waitForSelector("#camera-tip:not([hidden])", { timeout: 5_000 }); }, { rest: false });
  await page.evaluate(() => document.getElementById("camera-tip-close")?.click());
  await quiet(page, 300);
  await capture("voice-over-a-card", async () => {
    await openPanel(page);
    if (await page.evaluate(() => document.getElementById("card-details")?.hidden)) await tapAt(page, "#card-details-button");
    await tapAt(page, "#voice-mic");
    await page.waitForFunction(() => window.exit12n.voice.mode().on && !!window.__listening, null, { timeout: 5_000 });
    await page.evaluate(() => window.__say("I like this one, keep it where it is by the path"));
    await page.waitForTimeout(400); // the stage finds its place within a quarter of a second
  });

  // voice mode
  await capture("voice-listening", async () => { await tapAt(page, "#voice-mic"); await page.waitForFunction(() => window.exit12n.voice.mode().on && !!window.__listening, null, { timeout: 5_000 }); }, { rest: false });
  await capture("voice-three-lines", async () => { await page.evaluate(() => window.__say("put a bench by the 96th Street steps and turn it to face the river so people can watch the boats")); }, { rest: false });
  await capture("voice-muted", async () => { await tapAt(page, "#voice-mute"); await page.waitForFunction(() => window.exit12n.voice.mode().muted, null, { timeout: 5_000 }); });
  const sayAndSend = async (text) => {
    await tapAt(page, "#voice-mic");
    await page.waitForFunction(() => !!window.__listening, null, { timeout: 5_000 });
    await page.evaluate((t) => window.__say(t), text);
    await tapAt(page, "#voice-send");
    await page.waitForFunction(() => ["said", "confirm", "idle"].includes(window.exit12n.voice.view().state), null, { timeout: 30_000 });
  };
  await capture("voice-question", async () => { await sayAndSend("put a bench"); await page.waitForSelector("#voice-confirm:not([hidden])", { timeout: 10_000 }); });
  await capture("voice-failure", async () => { await sayAndSend("blorp the snargle"); await page.waitForFunction(() => window.exit12n.voice.view().state === "said", null, { timeout: 30_000 }); });
  await page.waitForTimeout(5200); // the line clears itself
  await capture("rest-again", null, { rest: false });
  await context.close();
  return out;
}

/** At rest only: with a phone's insets set, upright and on its side. */
async function restWith(size, opts, shotDir, name) {
  const { context, page } = await newPhone(size, opts);
  await page.goto(base.toString(), { waitUntil: "load" });
  await ready(page);
  await page.waitForTimeout(2500);
  const got = await page.evaluate(COLLECT);
  let voice = null;
  if (opts.insets && !opts.landscape) {
    await tapAt(page, "#voice-mic");
    await page.waitForFunction(() => window.exit12n.voice.mode().on, null, { timeout: 5_000 }).catch(() => undefined);
    await page.waitForTimeout(400);
    voice = await page.evaluate(COLLECT);
    if (shotDir) await page.screenshot({ path: join(shotDir, `${name}-voice.png`) }).catch(() => undefined);
    await page.evaluate(() => document.getElementById("voice-send")?.click());
    await page.waitForTimeout(400);
  }
  if (shotDir) await page.screenshot({ path: join(shotDir, `${name}.png`) }).catch(() => undefined);
  await context.close();
  return { state: name, file: `${name}.png`, ...got, voice };
}

// ── the rules ────────────────────────────────────────────────────────────────────────────────────────────────────
const near = (a, b, tol = HALF) => Math.abs(a - b) <= tol;
const sameBox = (a, b) => near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h);
const onStep = (v) => near(v / STEP, Math.round(v / STEP), HALF / STEP);
const fmt = (b) => `${b.x},${b.y} ${b.w}×${b.h}`;
const find = (snap, key) => snap.controls.find((c) => c.key === key);

function judge(size, snaps) {
  const still = [], shifts = [], aligned = [], sheets = [], clear = [];
  const rest = snaps.find((s) => s.state === "rest");
  if (!rest) return { still: ["the page never came to rest"], shifts, aligned, sheets, clear };
  // Still
  for (const key of PERSISTENT) {
    const at = find(rest, key);
    if (!at) { still.push(`${key} is not on screen at rest`); continue; }
    for (const s of snaps) {
      if (s.state === "rest" || s.error) continue;
      const c = find(s, key);
      const mayHide = s.state === "loading" || (COVERS.has(s.state) && !TOP_BAR.has(key));
      if (!c) { if (!mayHide) still.push(`${key} is gone in ${s.state}`); continue; }
      if (!sameBox(c, at)) still.push(`${key} is at ${fmt(c)} in ${s.state}, ${fmt(at)} at rest`);
      else if (!c.top && !mayHide) still.push(`${key} is under ${c.under} in ${s.state}`);
    }
  }
  // No shift
  for (const s of snaps) for (const h of s.shifts ?? []) shifts.push(`into ${s.state}: ${h.node} in #${h.bar} from ${h.from.join(",")} to ${h.to.join(",")}${h.after?.length ? ` (just after: ${h.after.join("; ")})` : ""}`);
  // Aligned
  const row = (snap, keys) => keys.map((k) => find(snap, k)).filter(Boolean).sort((a, b) => a.x - b.x);
  const bar = rest.regions["#toolbar"], top = row(rest, ["voice-mic", "layers-button"]), bottom = row(rest, ["top-button", "trees-buildings", "locate", "tool-add"]);
  const group = (name, list) => {
    if (list.length < 2) { aligned.push(`${name}: ${list.length} control(s) on screen`); return; }
    if (!list.every((c) => near(c.h, list[0].h))) aligned.push(`${name}: heights ${list.map((c) => c.h).join(", ")}`);
    if (!list.every((c) => near(c.y, list[0].y))) aligned.push(`${name}: tops ${list.map((c) => c.y).join(", ")}`);
  };
  group("the top bar's buttons", top); group("the bottom bar's buttons", bottom);
  const margins = {};
  if (bar) { margins["top bar left"] = bar.x; margins["top bar right"] = rest.vw - bar.x - bar.w; margins["top bar top"] = bar.y; }
  if (bottom.length) { const a = bottom[0], z = bottom[bottom.length - 1]; margins["bottom bar left"] = a.x; margins["bottom bar right"] = rest.vw - z.x - z.w; margins["bottom bar bottom"] = rest.vh - a.y - a.h; }
  const sides = ["top bar left", "top bar right", "bottom bar left", "bottom bar right"].map((k) => margins[k]).filter((v) => v !== undefined);
  if (sides.length && !sides.every((v) => near(v, sides[0]))) aligned.push(`side margins differ: ${Object.entries(margins).filter(([k]) => !/top$|bottom$/.test(k)).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  if (margins["top bar top"] !== undefined && margins["bottom bar bottom"] !== undefined && !near(margins["top bar top"], margins["bottom bar bottom"])) aligned.push(`the top bar is ${margins["top bar top"]} px from the top, the bottom bar ${margins["bottom bar bottom"]} px from the bottom`);
  for (const [k, v] of Object.entries(margins)) if (!onStep(v)) aligned.push(`${k} margin ${v} px is not on the ${STEP} px step`);
  const gaps = bottom.slice(1).map((c, i) => Math.round((c.x - bottom[i].x - bottom[i].w) * 10) / 10);
  // the quick buttons are evenly spaced, on the step; the gap after Top proposals takes what is left, and is never less than theirs
  const quick = row(rest, ["trees-buildings", "locate", "tool-add"]);
  const inside = quick.slice(1).map((c, i) => Math.round((c.x - quick[i].x - quick[i].w) * 10) / 10);
  if (inside.length && !inside.every((g) => near(g, inside[0]))) aligned.push(`the quick buttons' gaps differ: ${inside.join(", ")}`);
  for (const g of inside) if (!onStep(g)) { aligned.push(`a gap of ${g} px between the quick buttons is not on the ${STEP} px step`); break; }
  if (gaps.some((g) => g < 0)) aligned.push(`the bottom bar's buttons wrap or overlap (gaps ${gaps.join(", ")})`);
  else if (inside.length && gaps[0] < inside[0] - HALF) aligned.push(`Top proposals is ${gaps[0]} px from the quick buttons, nearer than they are to each other (${inside[0]})`);
  if (top.length && bottom.length && !near(top[0].h, bottom[0].h)) aligned.push(`the top bar's buttons are ${top[0].h} px high, the bottom bar's ${bottom[0].h}`);
  if (bar && top.length && !near(top[top.length - 1].x + top[top.length - 1].w, bar.x + bar.w, 1.5)) aligned.push(`the hamburger ends at ${top[top.length - 1].x + top[top.length - 1].w}, the bar at ${bar.x + bar.w}`);
  const listening = snaps.find((s) => s.state === "voice-listening" && !s.error);
  if (listening) {
    const mute = find(listening, "voice-mute"), send = find(listening, "voice-send"), close = find(listening, "voice-close"), mic = find(listening, "voice-mic");
    if (!mute || !send || !close) aligned.push("voice mode: mute, send and leave are not all on screen");
    else {
      for (const c of [mute, send, close]) if (!near(c.w, 44) || !near(c.h, 44)) aligned.push(`a live control is ${c.w}×${c.h}, not 44×44`);
      if (!near(mute.y, send.y) || !near(send.y, close.y)) aligned.push(`the live controls sit at ${mute.y}, ${send.y} and ${close.y}`);
      if (!near((mute.x + close.x + close.w) / 2, listening.vw / 2, 1)) aligned.push(`the live controls are centred on ${(mute.x + close.x + close.w) / 2}, the screen on ${listening.vw / 2}`);
      if (bottom.length && send.y + send.h > bottom[0].y) aligned.push("the live controls reach into the bottom bar");
    }
    if (mic && !sameBox(mic, find(rest, "voice-mic"))) aligned.push(`voice mode: the microphone is at ${fmt(mic)}, ${fmt(find(rest, "voice-mic"))} at rest`);
  }
  // One sheet
  const edges = [];
  for (const s of snaps) {
    // with the one panel the top proposals are its Top view: the rail is the sheet
    const sel = s.state === "top-list" && !s.regions["#top-list"] && s.regions["#rail"] ? "#rail" : SHEETS[s.state];
    if (!sel || s.error) continue;
    if (sel === "#rail" && s.vw > 900 && s.panel) continue; // a desk's side rail is not a sheet
    const b = s.regions[sel];
    if (!b) { sheets.push(`${s.state}: ${sel} is not on screen`); continue; }
    edges.push({ state: s.state, left: b.x, right: Math.round((s.vw - b.x - b.w) * 10) / 10, bottom: Math.round((s.vh - b.y - b.h) * 10) / 10, top: b.y });
    if (bar && b.y < bar.y + bar.h) sheets.push(`${s.state}: the sheet starts at ${b.y}, over the top bar (which ends at ${bar.y + bar.h})`);
  }
  const ALL_SHEETS = ["#layers", "#presets", "#top-list", "#rail", "#name-plate", "#camera-tip", ".about-plate"];
  for (const s of snaps) {
    if (s.error || s.state === "loading") continue;
    // on a desk (over 900 px) the panel is a side rail beside the map, not an overlay: the one-sheet rule leaves it out
    const up = ALL_SHEETS.filter((sel) => s.regions[sel] && !(sel === "#rail" && s.vw > 900 && s.panel));
    if (up.length > 1) sheets.push(`${s.state}: ${up.length} sheets are up at once (${up.join(", ")})`);
    for (const sel of up) if (bar && s.regions[sel].y < bar.y + bar.h && !SHEETS[s.state]) sheets.push(`${s.state}: ${sel} starts at ${s.regions[sel].y}, over the top bar`);
  }
  if (edges.length) {
    const ref = edges.find((e) => e.state === "menu") ?? edges[0];
    for (const e of edges) if (!near(e.left, ref.left, 1) || !near(e.right, ref.right, 1) || !near(e.bottom, ref.bottom, 1)) sheets.push(`${e.state}: left ${e.left}, right ${e.right}, bottom ${e.bottom}; the ${ref.state}'s sheet: ${ref.left}, ${ref.right}, ${ref.bottom}`);
  }
  // Clear
  for (const s of snaps) {
    if (s.error) continue;
    const live = s.controls.filter((c) => c.top && c.region !== "(map)");
    for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
      const a = live[i], b = live[j];
      // what shows of each (a row scrolled half under the card's foot is cut to its scrolling box)
      const ox = Math.min(a.vx + a.vw, b.vx + b.vw) - Math.max(a.vx, b.vx), oy = Math.min(a.vy + a.vh, b.vy + b.vh) - Math.max(a.vy, b.vy);
      const nested = (a.x <= b.x + HALF && a.y <= b.y + HALF && a.x + a.w >= b.x + b.w - HALF && a.y + a.h >= b.y + b.h - HALF) || (b.x <= a.x + HALF && b.y <= a.y + HALF && b.x + b.w >= a.x + a.w - HALF && b.y + b.h >= a.y + a.h - HALF);
      if (ox > 1 && oy > 1 && !nested) clear.push(`${s.state}: ${a.key} and ${b.key} overlap by ${Math.round(ox)}×${Math.round(oy)}`);
    }
    for (const c of live) if (c.w < TARGET - HALF || c.h < TARGET - HALF) clear.push(`${s.state}: ${c.key} is ${c.w}×${c.h}`);
    const words = s.regions["#voice-subtitles"];
    if (words) {
      if (words.x < 0 || words.y < 0 || words.x + words.w > s.vw || words.y + words.h > s.vh) clear.push(`${s.state}: what is heard runs off the screen (${fmt(words)})`);
      for (const c of live) if (Math.min(words.x + words.w, c.x + c.w) - Math.max(words.x, c.x) > 1 && Math.min(words.y + words.h, c.y + c.h) - Math.max(words.y, c.y) > 1) clear.push(`${s.state}: what is heard covers ${c.key}`);
    }
    if (s.scale !== 1) clear.push(`${s.state}: the page is at scale ${s.scale}`);
  }
  return { still, shifts, aligned, sheets, clear: [...new Set(clear.map((c) => c.replace(/^[^:]+: /, "")))].map((what) => { const where = clear.filter((c) => c.endsWith(what)).map((c) => c.split(":")[0]); return `${what} (${where.length > 3 ? `${where.slice(0, 3).join(", ")} and ${where.length - 3} more` : where.join(", ")})`; }) };
}
/** With a phone's insets set: nothing a finger needs sits under the notch or the home indicator. */
function judgeInsets(snap, inset, name) {
  const out = [];
  for (const s of [snap, snap.voice].filter(Boolean)) for (const c of s.controls.filter((x) => x.top && x.region !== "(map)")) {
    if (c.y < inset.top - HALF) out.push(`${name}: ${c.key} starts at ${c.y}, under the top inset of ${inset.top}`);
    if (c.y + c.h > s.vh - inset.bottom + HALF) out.push(`${name}: ${c.key} ends at ${c.y + c.h}, in the bottom inset (${s.vh - inset.bottom})`);
    if (c.x < inset.left - HALF) out.push(`${name}: ${c.key} starts at ${c.x}, in the left inset of ${inset.left}`);
    if (c.x + c.w > s.vw - inset.right + HALF) out.push(`${name}: ${c.key} ends at ${c.x + c.w}, in the right inset`);
  }
  return [...new Set(out)];
}

// ── the run ──────────────────────────────────────────────────────────────────────────────────────────────────────
const all = {};
const ONE_BAR = "this page has the one bar";
let skipped = false;
try {
  const area = { key: "", name: "" };
  for (const size of SIZES) {
    log(`walking the states at ${size.name}`);
    const dir = sheet ? join(sheet, size.name) : null;
    if (dir) mkdirSync(dir, { recursive: true });
    const snaps = await walk(size, dir, SIZES.indexOf(size));
    await cleanUp(); // each size starts on a map without the last size's proposals (their pins would take its taps)
    all[size.name] = snaps;
    const missed = snaps.filter((s) => s.error);
    const j = judge(size, snaps);
    const tell = (rule, list, pass) => say(`${rule} (${size.name})`, list.length === 0, pass, `${list.length}: ${list.slice(0, 14).join("; ")}${list.length > 14 ? `; and ${list.length - 14} more` : ""}`);
    say(`States reached (${size.name})`, missed.length === 0, `${snaps.length} states`, `${missed.length} of ${snaps.length} not reached: ${missed.map((s) => `${s.state} (${s.error})`).join("; ")}`);
    tell("Still", j.still, `${PERSISTENT.length} persistent controls keep their rectangles through ${snaps.length} states`);
    tell("No shift", j.shifts, "no layout shift in the bars through any transition");
    tell("Aligned", j.aligned, "the bars' buttons share a height and an edge, the margins match and sit on the 4 px step, the voice circles are a centred pair");
    tell("One sheet", j.sheets, "every sheet has the same edges and stays under the top bar");
    tell("Clear", j.clear, "no control overlaps another, every target is at least 44 px, what is heard covers nothing");
  }
  // a phone's insets, upright and on its side, and landscape itself
  const mid = SIZES[Math.min(1, SIZES.length - 1)];
  const dir = sheet ? join(sheet, "insets") : null;
  if (dir) mkdirSync(dir, { recursive: true });
  log("at rest with a phone's insets, and on its side");
  const upright = await restWith(mid, { insets: true }, dir, `insets-${mid.name}`);
  const side = { w: mid.h, h: mid.w, name: `${mid.h}x${mid.w}` };
  const onSide = await restWith(side, { insets: true, landscape: true }, dir, `landscape-${side.name}`);
  all.insets = [upright, onSide];
  const under = [...judgeInsets(upright, INSETS, "upright"), ...judgeInsets(onSide, { top: 0, bottom: 21, left: 59, right: 59 }, "on its side")];
  say("Clear of the insets", under.length === 0, `with ${INSETS.top} px at the top and ${INSETS.bottom} at the bottom (59 px at the sides when turned) no control sits under them, at rest or in voice mode`, `${under.length}: ${under.slice(0, 10).join("; ")}`);
  const sidePersistent = PERSISTENT.filter((k) => !onSide.controls.some((c) => c.key === k && c.top));
  say("Landscape", sidePersistent.length === 0, "on its side every persistent control is on screen and uncovered", `not on screen or covered: ${sidePersistent.join(", ")}`);
  sayWhatWasKeptOff();
  say("No page errors", errors.length === 0, "none", [...new Set(errors)].slice(0, 3).join(" | "));
  void area;
} catch (e) {
  if (String(e?.message ?? e).includes(ONE_BAR)) { skipped = true; console.log("SKIP: these are the dock's rules, retired where the one bar stands (Exit 12N): 90-keep-one-bar.mjs reads that layout"); }
  else say("Run", false, "", `stopped: ${firstLine(e)}`);
} finally {
  for (const c of contexts) await c.close().catch(() => undefined);
  await browser.close().catch(() => undefined);
  await cleanUp();
}
if (sheet) {
  writeFileSync(join(sheet, "rects.json"), JSON.stringify(all));
  const states = [...new Set(SIZES.flatMap((s) => (all[s.name] ?? []).map((x) => x.state)))];
  const cell = (size, state) => { const s = (all[size.name] ?? []).find((x) => x.state === state); return s ? `<td><img src="${size.name}/${s.file}" width="${size.w}" height="${size.h}" alt="${state} at ${size.name}" loading="lazy">${s.error ? `<p>not reached: ${s.error.replace(/</g, "&lt;")}</p>` : ""}</td>` : "<td></td>"; };
  const html = `<!doctype html><meta charset="utf-8"><title>${opt("--label", "The states")}: ${base.pathname}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;margin:24px;color:#111;background:#fff}h1{font-size:18px}th{text-align:left;font-weight:600;padding:16px 16px 4px 0}td{vertical-align:top;padding:0 16px 24px 0}img{display:block}</style>
<h1>${opt("--label", "The states")}: ${base.toString()} (${new Date().toISOString().slice(0, 16)}Z)</h1>
<p>Every state a phone user can reach, down the page; three phone sizes across. The verdicts are in the check's output; the rectangles in rects.json.</p>
<table>${states.map((st) => `<tr><th colspan="${SIZES.length}">${st}</th></tr><tr>${SIZES.map((s) => cell(s, st)).join("")}</tr>`).join("")}
<tr><th colspan="${SIZES.length}">with a phone's insets, at rest and in voice mode; and on its side</th></tr><tr>${(all.insets ?? []).flatMap((s) => [s.file, s.voice ? s.file.replace(".png", "-voice.png") : null]).filter(Boolean).map((f) => `<td><img src="insets/${f}" alt="${f}" loading="lazy"></td>`).join("")}</tr></table>`;
  writeFileSync(join(sheet, "index.html"), html);
  console.log(`sheet: ${join(sheet, "index.html")}`);
}
process.exit(skipped || ([...verdicts.values()].every(Boolean) && verdicts.size > 0) ? 0 : 1);
