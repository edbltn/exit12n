// node check-it-works/42-hold-it-in-the-hand.mjs --url http://localhost:<your build>/ [--api <the votes API>] [--device "iPhone 15"] [--gl metal|swiftshader] [--shots dir] [--live]
// Eric's test on his iPhone of 2026-11-16, for whichever area's page --url names. Headless Chromium on a phone profile
// with touch and real taps; the phone's compass is played with synthetic orientation events (no phone is reachable from
// a desk), its position with the browser context's geolocation.
//   Name plate: where the area asks (its file's `askName`: Riverside), a first visit (nothing kept) is asked "What
//     should we call you?" once the map has loaded: the field, Continue and Skip (and "Sign in with City Edit" when
//     the API has sign-in configured); Skip closes it and is remembered under the site's own name: a reload does not
//     ask again. A first visit that opens on a proposal's address is not asked over it. Where the area does not ask
//     (Exit 12N) nobody is asked and nothing is remembered: the visitor goes by the anonymous default, as before.
//   Bar: the top bar holds the place's name, the microphone and a small hamburger named "More" for a screen reader, the
//     two the same size, at least 44 px; no word "More"; the menu opens behind the hamburger; nothing floats under the bar.
//   Dock: the quick buttons stay: the trees-and-buildings switch, the location button and Add, in the lower half.
//   No zoom: every bar and control refuses the browser's double-tap zoom and its pinch (touch-action), the map's canvas
//     keeps its own gestures, the viewport caps the scale at 1, no field's text is under 16 px (Safari zooms into one that
//     is), and after a double tap on the location button, the top bar and Add `visualViewport.scale` is still 1.
//   Microphone in use: tapped, the circle leaves the bar for the bottom of the screen (voice mode, check 43) and what
//     it says (Listening…, the first-use sentence) reads over the map above it; the bar's hamburger is not covered, and
//     the page stays at scale 1 through the whole turn; the line said is acted on when the arrow is tapped.
//   Compass refused: in a browser that refuses the sensors, a double tap leaves one plain line and the button unpressed.
//   No compass: allowed, but no heading ever comes (a desk): one plain line after 3 s, and the button unpressed.
//   Found: one tap on the location button says nothing once it has found the visitor (never "Showing where you are"),
//     flies to them 300 m out (or the area's own first view when that is nearer), and stands a small figure on the spot,
//     which pulses once; the figure follows the phone when its position changes and the view does not move; a line the
//     button left earlier ("You are outside …") goes when a later tap finds the visitor.
//   Compass: a double tap presses the button and the map turns, smoothly, so that what is ahead of the phone is up
//     (the phone's magnetic heading, corrected to true north), and turns again when the phone does; the first tap's
//     flight to the visitor still lands; a new position and a move that keeps the heading do not end it; a two-finger
//     twist ends it; so does a second double tap; so does one tap.
//   Compass (iPhone): where the browser asks first (`DeviceOrientationEvent.requestPermission`), the double tap asks
//     once, and the heading is `webkitCompassHeading`; while that has no north yet (accuracy below zero) the page says
//     so once and keeps waiting; refused, one plain line says so and nothing else changes.
//   Errors: no page error.
// Against the published site (--live, or any --url that is not this Mac's): the same steps on the real API, and nothing
// left there: the name each fresh browser saves and the voice log's record of the line said are answered by the check
// and never reach the API, and a write to the proposals is refused (the last verdict says how many of each).
// Run it under the machine-wide lock: lockf -k -t 1200 /tmp/exit12n-headless.lock node check-it-works/42-hold-it-in-the-hand.mjs --url … --api …
import { chromium, devices } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const shots = opt("--shots", opt("--out", "shots/42-hold-it-in-the-hand.png").replace(/\.png$/, ""));
mkdirSync(shots, { recursive: true });
const base = new URL(opt("--url", "http://localhost:5173/"));
const device = opt("--device", "iPhone 15");
const api = opt("--api", null);
if (/:5112\b/.test(api ?? base.toString()) && !args.includes("--allow-shared")) { console.error("Refusing the shared API (:5112): pass --api to your own, or --allow-shared"); process.exit(2); }
const gl = opt("--gl", "swiftshader"); // metal: this Mac's GPU, still headless
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];

const t0 = Date.now();
const log = (m) => console.log(`[${Math.round((Date.now() - t0) / 1000)} s] ${m}`);
log(`started ${new Date().toISOString()} (waiting here means another check holds the machine lock)`);
setTimeout(() => { console.log("watchdog: 14 minutes, stopping"); process.exit(3); }, 14 * 60_000).unref();
const browser = await chromium.launch({ headless: true, args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
async function step(name, fn) { try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; } }
const contexts = [];
/** Whether the area asks a first visit its name (its file's `askName`); Exit 12N, which has no file, does not. */
const asksName = (area) => !!area && JSON.parse(readFileSync(new URL(`../10-fetch-the-ground/areas/${area}.json`, import.meta.url), "utf8")).askName === true;
/** A site that is not on this Mac is a live one, with or without --live, and nothing this check does may stay there
 *  (the review of 2026-11-16: it left a name row for every browser it opened and a voice-log row for every line it
 *  said). Every fresh browser saves the name it goes by (PUT /api/me), and the voice log keeps each line said (POST
 *  /api/voice/log): on a live site both are answered here and never reach the API. A write to the proposals is refused, and said. */
const live = args.includes("--live") || !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(base.hostname);
const keptOff = { names: 0, lines: 0, refused: [] };
async function writeNothingOnLive(context) {
  if (!live) return;
  await context.route((url) => url.pathname.includes("/api/"), (route) => {
    const req = route.request(), method = req.method(), path = new URL(req.url()).pathname, origin = req.headers().origin;
    const answer = (body) => route.fulfill({ status: 200, contentType: "application/json", headers: origin ? { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" } : {}, body: JSON.stringify(body) });
    if (method === "PUT" && path.endsWith("/api/me")) { keptOff.names++; let name = ""; try { name = req.postDataJSON()?.name ?? ""; } catch { /* no body */ } return answer({ name, signedIn: false }); }
    if (method === "POST" && path.endsWith("/api/voice/log")) { keptOff.lines++; return answer({}); }
    if (!["GET", "HEAD", "OPTIONS"].includes(method) && /\/api\/submissions(\/|$)/.test(path)) { keptOff.refused.push(`${method} ${path}`); return route.abort("blockedbyclient"); }
    return route.continue();
  });
}
const sayWhatWasKeptOff = () => { if (live) say("Nothing left on the live site", keptOff.refused.length === 0, `${keptOff.names} name save(s) and ${keptOff.lines} voice-log record(s) answered here, none sent to the API`, `tried to write: ${keptOff.refused.join(", ")}`); };
const DECLINATION = -12.5; // 20-show-the-ground/39-find-where-you-stand.ts
const mapHeadingFor = (compass) => (((compass + DECLINATION + 180) % 360) + 360) % 360;
const angleDiff = (a, b) => Math.abs((((a - b) % 360) + 540) % 360 - 180);
const near = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// A stand-in for the Web Speech API (as in 74): started instances wait for window.__speak(text).
const FAKE_RECOGNITION = () => {
  class FakeRecognition {
    constructor() { this.lang = ""; this.interimResults = false; this.maxAlternatives = 1; this.continuous = false; this.onresult = null; this.onerror = null; this.onend = null; }
    start() { window.__listening = this; }
    stop() { this.onend?.(); window.__listening = null; }
    abort() { this.stop(); }
  }
  window.SpeechRecognition = FakeRecognition;
  window.webkitSpeechRecognition = FakeRecognition;
  window.__speak = (text) => {
    const r = window.__listening;
    if (!r) return false;
    r.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] });
    const arrow = document.getElementById("voice-send"); // voice mode: nothing is acted on until the arrow is tapped
    if (arrow && !arrow.closest("[hidden]")) arrow.click(); else r.stop();
    return true;
  };
};
/** In the page: play the phone's compass, and keep every line the status bar shows. */
const HELPERS = () => {
  window.__turnTo = (compass, iphone = false, accuracy = 10) => {
    const e = new DeviceOrientationEvent(iphone ? "deviceorientation" : "deviceorientationabsolute", { alpha: iphone ? 123 : (360 - compass) % 360, beta: 35, gamma: 2, absolute: !iphone });
    if (iphone) { Object.defineProperty(e, "webkitCompassHeading", { value: compass }); Object.defineProperty(e, "webkitCompassAccuracy", { value: accuracy }); }
    window.dispatchEvent(e);
  };
  window.__said = [];
  const watch = () => {
    const el = document.getElementById("status");
    if (!el) { setTimeout(watch, 100); return; }
    const note = () => { const t = el.hidden ? "" : el.innerText.trim(); if (t && window.__said[window.__said.length - 1] !== t) window.__said.push(t); };
    new MutationObserver(note).observe(el, { subtree: true, childList: true, characterData: true, attributes: true });
    note();
  };
  watch();
};

/** A page in a fresh context: `extra` the context's options, `inits` scripts run first (the last may take `arg`). */
async function open(extra = {}, inits = [], kept = {}) {
  const context = await browser.newContext({ ...devices[device], deviceScaleFactor: 1, ...extra });
  contexts.push(context);
  await writeNothingOnLive(context);
  await context.addInitScript(HELPERS);
  for (const init of inits) await context.addInitScript(init);
  await context.addInitScript((k) => { try { for (const [key, v] of Object.entries(k)) if (localStorage.getItem(key) === null) localStorage.setItem(key, v); } catch { /* storage off */ } }, kept);
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !m.text().includes("ERR_CONNECTION_RESET")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  await load(page);
  return { context, page };
}
async function load(page, reload = false) {
  if (reload) await page.reload({ waitUntil: "load" }); else await page.goto(base.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => window.exit12n?.state?.phase === "ready" && !!window.exit12n.visits && !!window.exit12n.voice, null, { timeout: 240_000 });
  await page.waitForTimeout(3000);
}
const shot = (page, name) => page.screenshot({ path: `${shots}/${name}.png`, timeout: 60_000 }).then(() => log(`shot ${shots}/${name}.png`), (e) => console.log(`screenshot ${name} skipped: ${firstLine(e)}`));
const centre = async (p, sel) => { const b = await p.locator(sel).boundingBox(); if (!b) throw new Error(`${sel} is not on screen`); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
const tapAt = async (p, sel) => { const c = await centre(p, sel); await p.touchscreen.tap(c.x, c.y); };
const doubleTap = async (p, sel) => { const c = await centre(p, sel); await p.touchscreen.tap(c.x, c.y); await p.waitForTimeout(110); await p.touchscreen.tap(c.x, c.y); };
const scale = (p) => p.evaluate(() => window.visualViewport?.scale ?? 1);
const lastSaid = (p) => p.evaluate(() => { const el = document.getElementById("status"); return el && !el.hidden ? el.innerText.trim() : ""; });
const compassOn = (p) => p.evaluate(() => ({ pressed: document.getElementById("locate")?.getAttribute("aria-pressed") === "true", following: window.exit12n.rig.following }));
const heading = (p) => p.evaluate(() => window.exit12n.rig.pose.headingDeg);
const turned = (p, to, ms = 15_000) => p.waitForFunction((h) => Math.abs((((window.exit12n.rig.pose.headingDeg - h) % 360) + 540) % 360 - 180) < 1.5, to, { timeout: ms }).then(() => true, () => false);
const landed = (p, at, ms = 60_000) => p.waitForFunction(({ x, y }) => { const r = window.exit12n.rig; return Math.hypot(r.target.x - x, r.target.y - y) < 3 && !r.flying; }, at, { timeout: ms });
/** The figure on the map: shown, and how far (px) its feet stand from where the page draws a local point. */
const figure = (p, at) => p.evaluate(({ x, y }) => {
  const el = document.getElementById("you-are-here");
  if (!el || !el.isConnected) return null;
  const r = el.getBoundingClientRect(), s = window.exit12n.screenOf(x, y), css = getComputedStyle(el);
  return { w: r.width, h: r.height, off: Math.hypot(r.left + r.width / 2 - s.x, r.bottom - s.y), inView: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, shown: css.display !== "none" && css.visibility !== "hidden" && r.width > 0, pulsing: el.classList.contains("pulse") };
}, at);

try {
  // ── a first visit: the name plate, the bar, the page that does not zoom, the microphone, a device with no compass ──
  let inside, insideLL, start, areaName;
  let askedKey = "exit12n.name.asked.exit12n"; // where this site keeps that its question was answered (set below, once the page says which area it is)
  {
    log("a first visit");
    const { page } = await open({ permissions: [] }, [FAKE_RECOGNITION]);
    const facts = await page.evaluate(() => {
      const e = window.exit12n, [cx, cy] = e.region.centre();
      const { lat, lon } = e.grid.local.toLatLon(cx, cy);
      return { cx, cy, lat, lon, start: { ...e.rig.target }, name: document.querySelector("#toolbar .logo")?.innerText.trim() ?? "", area: document.body.dataset.area ?? "" };
    });
    inside = { x: facts.cx, y: facts.cy }; insideLL = { latitude: facts.lat, longitude: facts.lon, accuracy: 12 }; start = facts.start; areaName = facts.name;
    askedKey = `exit12n.name.asked.${facts.area || "exit12n"}`;
    const asks = asksName(facts.area);
    const keptAsked = (p) => p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("exit12n.name.asked")).map((k) => `${k}=${localStorage.getItem(k)}`));

    if (!asks) await step("Name plate", async () => {
      // an area that does not ask: no question, nothing remembered, the anonymous default kept quietly; the More window's row still opens the plate
      await page.waitForTimeout(2000);
      const quiet = await page.evaluate(() => ({ plate: !document.getElementById("name-plate")?.hidden, name: localStorage.getItem("exit12n.name"), chip: document.getElementById("name-chip")?.innerText.trim() ?? "" }));
      const kept = await keptAsked(page);
      say("Name plate", !quiet.plate && kept.length === 0 && !!quiet.name && quiet.chip.includes(quiet.name), `this area does not ask: no question on a first visit, nothing remembered, the visitor goes by "${quiet.name}" and the More window's row says so`, JSON.stringify({ quiet, kept }));
    });
    else await step("Name plate", async () => {
      await page.waitForSelector("#name-plate:not([hidden])", { timeout: 15_000 });
      const p = await page.evaluate(() => {
        const plate = document.getElementById("name-plate"), r = plate.getBoundingClientRect();
        const has = (id) => { const el = plate.querySelector(id); return !!el && el.getBoundingClientRect().width > 0; };
        return { title: plate.querySelector("h2")?.innerText ?? "", field: has("#name-field"), go: has("#name-continue"), skip: plate.querySelector("#name-skip")?.innerText ?? "", signIn: has("#name-signin"),
          inView: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, focused: document.activeElement?.id ?? "" };
      });
      p.asked = await keptAsked(page);
      await shot(page, "1-name-plate-on-a-first-visit");
      console.log(`  sign-in offered on the plate: ${p.signIn ? "yes" : "no"}`);
      await tapAt(page, "#name-skip");
      await page.waitForTimeout(600);
      const after = await page.evaluate(() => ({ hidden: document.getElementById("name-plate").hidden, name: localStorage.getItem("exit12n.name") }));
      after.asked = await keptAsked(page);
      await load(page, true);
      const again = await page.evaluate(() => !document.getElementById("name-plate")?.hidden);
      // another first visit, by a shared link to a proposal (one that is gone will do): not asked over it
      const shared = await browser.newContext({ ...devices[device], deviceScaleFactor: 1, permissions: [] });
      contexts.push(shared);
      await writeNothingOnLive(shared);
      const sp = await shared.newPage();
      await sp.goto(new URL("?p=00000000-gone", base).toString(), { waitUntil: "load" });
      await sp.waitForFunction(() => window.exit12n?.state?.phase === "ready" && !!window.exit12n.voice, null, { timeout: 240_000 });
      await sp.waitForTimeout(2500);
      const overLink = { plate: await sp.evaluate(() => !document.getElementById("name-plate")?.hidden), asked: await keptAsked(sp) };
      await shared.close();
      const ok = /call you/i.test(p.title) && p.field && p.go && p.skip === "Skip" && p.inView && p.focused !== "name-field" && p.asked.length === 0 && after.hidden && after.asked.join() === `${askedKey}=1` && !!after.name && !again && !overLink.plate && overLink.asked.length === 0;
      say("Name plate", ok, `asked "${p.title}" with the field, Continue and Skip${p.signIn ? " and Sign in with City Edit" : ""}; Skip closed it, kept "${after.name}" and was remembered under ${askedKey}; a reload did not ask again; a first visit by a proposal's link was not asked over it`, JSON.stringify({ p, after, again, overLink }));
    });

    await step("Bar", async () => {
      const b = await page.evaluate(() => {
        const bar = document.getElementById("toolbar"), mic = document.getElementById("voice-mic"), more = document.getElementById("layers-button");
        const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, r: r.right, b: r.bottom }; };
        const shown = (el) => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
        const controls = [...bar.querySelectorAll("button, a, input")].filter(shown).map((c) => c.id);
        const floating = [...document.querySelectorAll(".voice.floating")].filter(shown).length;
        const barBox = box(bar);
        // anything of the chrome showing under the bar, other than the status line and what the microphone says
        const under = [...document.querySelectorAll("#chrome > *")].filter((el) => el !== bar && shown(el)).map((el) => el.id || el.className);
        return { text: bar.innerText.replace(/\s+/g, " ").trim(), controls, mic: mic && bar.contains(mic) ? box(mic) : null, more: box(more), moreLabel: more.getAttribute("aria-label"), moreSvg: !!more.querySelector("svg"), floating, under, barBox };
      });
      await shot(page, "2-top-bar-at-rest");
      await tapAt(page, "#layers-button");
      await page.waitForTimeout(500);
      const menu = await page.evaluate(() => ({ open: !document.getElementById("layers").hidden, rows: [...document.querySelectorAll("#more-actions .more-row")].map((r) => r.innerText.trim().slice(0, 24)) }));
      await tapAt(page, "#layers-button");
      await page.waitForTimeout(400);
      const same = b.mic && Math.abs(b.mic.w - b.more.w) <= 1 && Math.abs(b.mic.h - b.more.h) <= 1 && Math.abs(b.mic.y - b.more.y) <= 1;
      const ok = !!b.mic && same && b.mic.w >= 44 && b.mic.h >= 44 && b.mic.r <= b.more.x + 1 && b.more.r <= b.barBox.r + 1 && !/\bMore\b/.test(b.text) && b.text === areaName && b.moreLabel === "More" && b.moreSvg
        && b.controls.join() === "voice-mic,layers-button" && b.floating === 0 && b.under.length === 0 && menu.open && menu.rows.length >= 3;
      say("Bar", ok, `"${b.text}", then the microphone and the hamburger, both ${Math.round(b.more.w)}×${Math.round(b.more.h)} px; nothing under the bar; the menu behind it has ${menu.rows.length} rows`, JSON.stringify({ b, menu }));
    });

    await step("Dock", async () => {
      const d = await page.evaluate(() => {
        const ids = ["trees-buildings", "locate", "tool-add"];
        return ids.map((id) => { const el = document.getElementById(id), r = el?.getBoundingClientRect(); return { id, ok: !!el && !!el.closest("#dock") && r.width >= 44 && r.height >= 44 && r.top > innerHeight / 2 }; });
      });
      say("Dock", d.every((x) => x.ok), "the trees-and-buildings switch, the location button and Add are in the dock, each at least 44 px", JSON.stringify(d));
    });

    await step("No zoom", async () => {
      const css = await page.evaluate(() => {
        const refuses = (el) => { const t = getComputedStyle(el).touchAction; return t !== "auto" && !/pinch-zoom|manipulation/.test(t) ? null : `${el.id || el.tagName.toLowerCase()}: ${t}`; };
        const shown = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
        const controls = [...document.querySelectorAll("#toolbar, #dock, #chrome, #toolbar button, #dock button, #voice-says, #status")];
        const bad = controls.map(refuses).filter(Boolean);
        const canvas = getComputedStyle(document.querySelector("#scene canvas")).touchAction;
        const viewport = document.querySelector('meta[name="viewport"]')?.content ?? "";
        const small = [...document.querySelectorAll("input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, select")].map((f) => ({ id: f.id || f.name || f.tagName, px: parseFloat(getComputedStyle(f).fontSize) })).filter((f) => f.px < 16);
        return { bad, checked: controls.filter(shown).length, canvas, viewport, small, root: getComputedStyle(document.documentElement).touchAction, coarse: matchMedia("(pointer: coarse)").matches };
      });
      const scales = {};
      for (const [name, sel] of [["the location button", "#locate"], ["the top bar", "#toolbar .logo"], ["Add", "#tool-add"]]) {
        await doubleTap(page, sel);
        await page.waitForTimeout(700);
        scales[name] = await scale(page);
      }
      // the Add menu was opened and closed by its two taps; whatever is open, close it
      await page.evaluate(() => { const s = window.exit12n.state; if (s.menu) document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      await page.waitForTimeout(3600); // the double tap on the location button asked a compass that never answers: its line comes at 3 s
      const ok = css.bad.length === 0 && css.canvas === "none" && /maximum-scale=1/.test(css.viewport) && css.small.length === 0 && css.root !== "auto" && Object.values(scales).every((s) => s === 1);
      say("No zoom", ok, `${css.checked} bars and controls refuse the double-tap zoom and the pinch (the page: ${css.root}; the map's canvas: ${css.canvas}); viewport "${css.viewport}"; no field under 16 px; scale after a double tap on ${Object.entries(scales).map(([k, v]) => `${k} ${v}`).join(", ")}`, JSON.stringify({ css, scales }));
    });

    await step("Compass refused", async () => {
      // the double tap above: this context grants no sensor, so the browser's own answer is "denied"
      const said = await page.evaluate(() => window.__said.slice());
      const c = await compassOn(page);
      const line = said.find((t) => /compass/i.test(t)) ?? "";
      const ok = /not allowed/i.test(line) && said.filter((t) => /compass/i.test(t)).length === 1 && !c.pressed && !c.following;
      say("Compass refused", ok, `"${line}", once; the button is not pressed`, JSON.stringify({ said, c }));
    });

    await step("Microphone in use", async () => {
      // the double tap on Add opened its menu and then tapped the map behind it: put away whatever that selected or armed
      await page.evaluate(() => { const e = window.exit12n; if (e.state.menu) document.getElementById("layers-button").click(); e.tools.setMode("select"); e.tools.select(null); });
      await page.waitForTimeout(400);
      const before = await page.evaluate(() => ({ ...window.exit12n.state.layers }));
      const scales = [await scale(page)];
      await tapAt(page, "#voice-mic");
      await page.waitForFunction(() => !!window.__listening, null, { timeout: 5_000 });
      await page.waitForTimeout(400);
      const use = await page.evaluate(() => {
        const bar = document.getElementById("toolbar").getBoundingClientRect(), stage = document.getElementById("voice-stage");
        const shown = (el) => !!el && !el.hidden && el.getBoundingClientRect().width > 0;
        const parts = ["voice-subtitles", "voice-note"].map((id) => { const el = document.getElementById(id), r = el?.getBoundingClientRect(); return { id, shown: shown(el), inSays: !!el && stage.contains(el), top: r?.top, bottom: r?.bottom, text: el?.innerText.trim().slice(0, 90) }; });
        const top = (id) => { const el = document.getElementById(id), r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!hit && (hit === el || el.contains(hit)); };
        return { barBottom: bar.bottom, parts, micOnTop: top("voice-mic"), moreOnTop: top("layers-button"), pressed: document.getElementById("voice-mic").getAttribute("aria-pressed"), focused: document.activeElement?.id || document.activeElement?.tagName,
          liveTop: document.getElementById("voice-send").getBoundingClientRect().top };
      });
      scales.push(await scale(page));
      await shot(page, "3-microphone-in-use");
      const decided = page.waitForResponse((r) => r.url().endsWith("/decide"), { timeout: 20_000 }).catch(() => null);
      await page.evaluate(() => window.__speak("hide the trees"));
      await decided;
      // a line carried out in plain sight says nothing (2026-11-16): the state is idle again, so idle ends the wait too
      const view = await (await page.waitForFunction(() => { const v = window.exit12n.voice.view(); return ["said", "confirm", "idle"].includes(v.state) ? v : null; }, null, { timeout: 20_000 })).jsonValue();
      await page.waitForFunction(() => window.exit12n.state.layers.trees === false, null, { timeout: 10_000 }).catch(() => undefined);
      scales.push(await scale(page));
      const after = await page.evaluate(() => ({ ...window.exit12n.state.layers }));
      const shownParts = use.parts.filter((x) => x.shown);
      // the first-use sentence is there only where the build keeps a voice log (Riverside and staging; not Exit 12N)
      const ok = use.pressed === "true" && shownParts.some((x) => x.id === "voice-subtitles") && shownParts.every((x) => x.inSays && x.top >= use.barBottom - 1 && x.bottom <= use.liveTop + 1) && use.micOnTop && use.moreOnTop && scales.every((s) => s === 1) && before.trees && !after.trees;
      say("Microphone in use", ok, `${shownParts.map((x) => `"${x.text}"`).join(" and ")} over the map, above the live controls (which are ${Math.round(use.liveTop)} px down) and under the bar, the hamburger uncovered, nothing focused but ${use.focused}; scale ${scales.join(", ")} through the turn; "hide the trees" hid them${view.line ? ` ("${view.line}")` : ", with no narration"}`, JSON.stringify({ use, scales, view, before, after }));
      await page.evaluate(() => window.exit12n.voice.hear("show the trees")).catch(() => undefined);
    });
    await page.context().close();
  }

  // ── a visitor inside the area: found, the figure, the compass ──
  await step("Found", async () => {
    log("found, and the compass");
    const { page, context } = await open({ geolocation: insideLL, permissions: ["geolocation", "accelerometer", "gyroscope", "magnetometer"] }, [], { [askedKey]: "1" });
    const cdp = await context.newCDPSession(page);
    await landed(page, inside);
    // the opening found the visitor: the figure stands there without a tap, and did not pulse
    const atOpen = await figure(page, inside);
    // away, then one tap
    await page.evaluate(() => { const e = window.exit12n; e.rig.goTo({ ...e.rig.target, x: e.rig.target.x + 220, y: e.rig.target.y - 160, distance: 500 }, false); window.__said.length = 0; });
    await page.waitForTimeout(600);
    await tapAt(page, "#locate");
    const pulsing = await page.waitForFunction(() => document.getElementById("you-are-here")?.classList.contains("pulse"), null, { timeout: 15_000 }).then(() => true, () => false);
    await landed(page, inside);
    await page.waitForFunction(() => !window.exit12n.rig.moving, null, { timeout: 20_000 }).catch(() => undefined);
    await page.waitForTimeout(500);
    const pose = await page.evaluate(() => ({ ...window.exit12n.rig.target }));
    const said = await page.evaluate(() => window.__said.slice());
    const now = await lastSaid(page);
    const fig = await figure(page, inside);
    await shot(page, "4-found-with-the-figure");
    const want = Math.min(start.distance, 300);
    const ok = near(pose, inside) < 3 && Math.abs(pose.distance - want) < 1 && !said.some((t) => /showing where you are/i.test(t)) && now === "" && !!atOpen?.shown && !atOpen.pulsing
      && !!fig && fig.shown && fig.inView && fig.off < 6 && fig.w >= 20 && fig.h >= 30 && pulsing;
    say("Found", ok, `the view is over the visitor ${pose.distance.toFixed(0)} m out; the status line said ${said.length ? said.map((t) => `"${t}"`).join(", ") : "nothing"} and is empty now; a ${Math.round(fig?.w)}×${Math.round(fig?.h)} px figure stands on the spot (${fig?.off.toFixed(1)} px off), and pulsed on the tap`, JSON.stringify({ pose, want, said, now, atOpen, fig, pulsing }));

    await step("Figure follows", async () => {
      const moved = { x: inside.x + 45, y: inside.y + 30 };
      const ll = await page.evaluate(([x, y]) => window.exit12n.grid.local.toLatLon(x, y), [moved.x, moved.y]);
      const before = await page.evaluate(() => ({ ...window.exit12n.rig.target }));
      await context.setGeolocation({ latitude: ll.lat, longitude: ll.lon, accuracy: 10 });
      const followed = await page.waitForFunction(({ x, y }) => { const el = document.getElementById("you-are-here"); if (!el) return false; const r = el.getBoundingClientRect(), s = window.exit12n.screenOf(x, y); return Math.hypot(r.left + r.width / 2 - s.x, r.bottom - s.y) < 6; }, moved, { timeout: 20_000 }).then(() => true, () => false);
      const after = await page.evaluate(() => ({ ...window.exit12n.rig.target }));
      const f = await figure(page, moved);
      say("Figure follows", followed && near(before, after) < 0.5, `the phone moved 54 m: the figure followed (${f?.off.toFixed(1)} px off the new spot) and the view stayed`, JSON.stringify({ followed, before, after, f }));
      // out of the area and back: the "outside" line the button leaves goes when a later tap finds the visitor
      await context.setGeolocation({ latitude: 40.758, longitude: -73.9855, accuracy: 20 });
      await page.waitForFunction(() => !document.getElementById("you-are-here")?.isConnected, null, { timeout: 15_000 }).catch(() => undefined);
      await tapAt(page, "#locate");
      await page.waitForTimeout(900);
      const outside = await lastSaid(page);
      await context.setGeolocation(insideLL);
      await page.waitForFunction(() => !!document.getElementById("you-are-here")?.isConnected, null, { timeout: 15_000 }).catch(() => undefined);
      await page.waitForTimeout(600);
      await tapAt(page, "#locate");
      await landed(page, inside);
      await page.waitForTimeout(600);
      const back = await lastSaid(page);
      say("Line goes", /outside/i.test(outside) && back === "", `outside the area the button said "${outside.slice(0, 60)}…"; back inside, the next tap found the visitor and the line went`, JSON.stringify({ outside, back }));
      await page.waitForTimeout(600);
    });

    await step("No compass", async () => {
      // the sensors are allowed here, but a desk has none: no heading ever comes
      await page.evaluate(() => { window.__said.length = 0; });
      await doubleTap(page, "#locate");
      await page.waitForTimeout(200);
      const meanwhile = await compassOn(page);
      await page.waitForTimeout(3600);
      const said = await page.evaluate(() => window.__said.slice());
      const c = await compassOn(page);
      const line = said.find((t) => /compass/i.test(t)) ?? "";
      say("No compass", meanwhile.pressed && /no compass/i.test(line) && !c.pressed && !c.following, `the button was pressed while it waited for a heading; none came in 3 s: "${line}", and the button is not pressed`, JSON.stringify({ meanwhile, said, c }));
      await page.waitForTimeout(500);
    });

    await step("Compass", async () => {
      // away again, so the double tap's first tap has a flight to make
      await page.evaluate(() => { const e = window.exit12n; e.rig.goTo({ ...e.rig.target, x: e.rig.target.x - 180, y: e.rig.target.y + 140, distance: 450 }, false); });
      await page.waitForTimeout(500);
      const h0 = await heading(page);
      await doubleTap(page, "#locate");
      await page.waitForTimeout(150);
      const pressed = (await compassOn(page)).pressed;
      // the phone faces 60° (magnetic): the map's heading puts that up
      const first = mapHeadingFor(60);
      await page.evaluate(() => window.__turnTo(60));
      const atOnce = await heading(page);
      const samples = [];
      for (let i = 0; i < 16; i++) { await page.waitForTimeout(60); samples.push(await heading(page)); }
      const firstTurn = await turned(page, first);
      await landed(page, inside);
      const afterFlight = await page.evaluate(() => ({ ...window.exit12n.rig.target, pose: window.exit12n.rig.pose.headingDeg }));
      const c1 = await compassOn(page);
      await shot(page, "5-compass-on");
      // it keeps turning with the phone
      const second = mapHeadingFor(140);
      await page.evaluate(() => window.__turnTo(140));
      const secondTurn = await turned(page, second);
      // a new position (the figure moves), and a move that keeps the heading (a place found by voice): both leave it on
      const ll = await page.evaluate(([x, y]) => window.exit12n.grid.local.toLatLon(x, y), [inside.x + 20, inside.y - 20]);
      await context.setGeolocation({ latitude: ll.lat, longitude: ll.lon, accuracy: 10 });
      await page.waitForTimeout(2500);
      await page.evaluate(() => { const r = window.exit12n.rig; r.goTo({ x: r.target.x + 60, y: r.target.y + 40, headingDeg: r.state().heading, distance: 200 }, true); });
      await page.waitForTimeout(1500);
      const c2 = await compassOn(page);
      const kept = await turned(page, second, 5000);
      // a pinch that only zooms leaves it on; a two-finger twist is a hand turning the view: it ends it
      const vp = page.viewportSize(), mid = { x: vp.width / 2, y: vp.height * 0.45 };
      const send = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map((q, i) => ({ x: q.x, y: q.y, id: i, radiusX: 9, radiusY: 9, force: 1 })) });
      const pair = (sep, ang) => [{ x: mid.x - (sep / 2) * Math.cos(ang), y: mid.y - (sep / 2) * Math.sin(ang) }, { x: mid.x + (sep / 2) * Math.cos(ang), y: mid.y + (sep / 2) * Math.sin(ang) }];
      const gesture = async (frames) => { await send("touchStart", frames[0]); for (const f of frames.slice(1)) { await page.waitForTimeout(16); await send("touchMove", f); } await page.waitForTimeout(16); await send("touchEnd", []); };
      const d0 = await page.evaluate(() => window.exit12n.rig.target.distance);
      await gesture(Array.from({ length: 11 }, (_, i) => pair(120 + 8 * i, 0)));
      await page.waitForTimeout(600);
      const d1 = await page.evaluate(() => window.exit12n.rig.target.distance);
      const c3 = await compassOn(page);
      const pinchScale = await scale(page);
      await gesture(Array.from({ length: 13 }, (_, i) => pair(160, (i / 12) * 0.9)));
      await page.waitForTimeout(600);
      const c4 = await compassOn(page);
      // on again by a double tap, a new heading, then off by a second double tap
      await doubleTap(page, "#locate");
      await page.waitForTimeout(200);
      await page.evaluate(() => window.__turnTo(250));
      const third = await turned(page, mapHeadingFor(250));
      const c5 = await compassOn(page);
      await page.waitForTimeout(700);
      await doubleTap(page, "#locate");
      await page.waitForTimeout(400);
      const c6 = await compassOn(page);
      await page.evaluate(() => window.__turnTo(20));
      await page.waitForTimeout(800);
      const stays = angleDiff(await page.evaluate(() => window.exit12n.rig.target.headingDeg), mapHeadingFor(20)) > 5;
      // on once more, then off by one tap
      await page.waitForTimeout(700);
      await doubleTap(page, "#locate");
      await page.waitForTimeout(200);
      await page.evaluate(() => window.__turnTo(300));
      await turned(page, mapHeadingFor(300));
      const c7 = await compassOn(page);
      await page.waitForTimeout(700);
      await tapAt(page, "#locate");
      await page.waitForTimeout(500);
      const c8 = await compassOn(page);
      const smooth = angleDiff(atOnce, h0) < 2 && samples.every((s, i) => angleDiff(s, i ? samples[i - 1] : atOnce) < 45) && angleDiff(samples[2], first) > 1;
      const ok = pressed && firstTurn && smooth && near(afterFlight, inside) < 3 && angleDiff(afterFlight.pose, first) < 2 && c1.pressed && c1.following && secondTurn && c2.pressed && c2.following && kept
        && d1 < d0 * 0.95 && c3.pressed && pinchScale === 1 && !c4.pressed && !c4.following && third && c5.pressed && !c6.pressed && !c6.following && stays && c7.pressed && !c8.pressed && !c8.following;
      say("Compass", ok, `a double tap pressed the button; facing 60° the map turned from ${h0.toFixed(0)}° to ${first.toFixed(1)}° over ${samples.findIndex((s) => angleDiff(s, first) < 1.5) * 60 || ">960"} ms, not at once; the flight to the visitor landed on that heading; facing 140° it followed to ${second.toFixed(1)}°; a new position and a move that keeps the heading left it on; a pinch zoomed the map (${d0.toFixed(0)} to ${d1.toFixed(0)} m, page scale ${pinchScale}) and left it on; a two-finger twist ended it; a second double tap ended it; one tap ended it`,
        JSON.stringify({ pressed, h0, atOnce, first, samples: samples.map((s) => +s.toFixed(1)), firstTurn, afterFlight, c1, secondTurn, c2, kept, d0, d1, c3, pinchScale, c4, third, c5, c6, stays, c7, c8 }));
    });
    await page.context().close();
  });

  // ── an iPhone's way: the browser asks first, and the heading is webkitCompassHeading ──
  await step("Compass (iPhone)", async () => {
    log("the compass, an iPhone's way");
    const ASKS = () => {
      window.__asked = 0; window.__answer = "granted";
      const install = () => { if (window.DeviceOrientationEvent) window.DeviceOrientationEvent.requestPermission = () => { window.__asked++; return Promise.resolve(window.__answer); }; };
      install();
    };
    const { page } = await open({ geolocation: insideLL, permissions: ["geolocation"] }, [ASKS], { [askedKey]: "1" });
    await landed(page, inside);
    await doubleTap(page, "#locate");
    await page.waitForTimeout(300);
    const asked = await page.evaluate(() => window.__asked);
    // a compass that answers with no north in it yet (it needs calibrating): said once, and waited for past the 3 s
    await page.evaluate(() => { window.__said.length = 0; window.__unsure = setInterval(() => window.__turnTo(0, true, -1), 200); });
    await page.waitForTimeout(3700);
    const unsure = { said: await page.evaluate(() => window.__said.slice()), ...(await compassOn(page)) };
    await page.evaluate(() => clearInterval(window.__unsure));
    // an absolute reading is not Safari's: only webkitCompassHeading turns the map here
    await page.evaluate(() => window.__turnTo(75, true));
    const want = mapHeadingFor(75);
    const followed = await turned(page, want);
    const c1 = await compassOn(page);
    await page.waitForTimeout(700);
    await tapAt(page, "#locate"); // off
    await page.waitForTimeout(700);
    // refused: one plain line, nothing else changes
    await page.evaluate(() => { window.__answer = "denied"; window.__said.length = 0; });
    await page.waitForFunction(() => !window.exit12n.rig.flying && !document.getElementById("locate").hasAttribute("aria-busy"), null, { timeout: 30_000 });
    await page.waitForTimeout(600);
    const before = await page.evaluate(() => ({ ...window.exit12n.rig.target }));
    await doubleTap(page, "#locate");
    await page.waitForFunction(() => window.__said.some((t) => /compass/i.test(t)), null, { timeout: 10_000 }).catch(() => undefined);
    await page.waitForFunction(() => !window.exit12n.rig.flying, null, { timeout: 30_000 });
    const said = await page.evaluate(() => window.__said.slice());
    const c2 = await compassOn(page);
    await page.evaluate(() => window.__turnTo(200, true));
    await page.waitForTimeout(800);
    const after = await page.evaluate(() => ({ ...window.exit12n.rig.target, asked: window.__asked }));
    const line = said.find((t) => /compass/i.test(t)) ?? "";
    const waited = unsure.pressed && !unsure.following && unsure.said.filter((t) => /compass/i.test(t)).length === 1 && /no reading yet/i.test(unsure.said.find((t) => /compass/i.test(t)) ?? "");
    const ok = asked === 1 && waited && followed && c1.pressed && c1.following && /not allowed/i.test(line) && !c2.pressed && !c2.following && angleDiff(after.headingDeg, before.headingDeg) < 1 && angleDiff(after.headingDeg, mapHeadingFor(200)) > 5;
    say("Compass (iPhone)", ok, `the double tap asked the phone once; with no north yet the page said "${unsure.said.find((t) => /compass/i.test(t))}" and kept waiting; facing 75° by webkitCompassHeading the map turned to ${want.toFixed(1)}°; refused, the page said "${line}" and the map kept its heading`, JSON.stringify({ asked, unsure, followed, c1, said, c2, before, after }));
    await page.context().close();
  });

  sayWhatWasKeptOff();
  say("No page errors", errors.length === 0, "none", errors.slice(0, 3).join(" | "));
} catch (e) {
  say("Run", false, "", `stopped: ${firstLine(e)}`);
} finally {
  for (const c of contexts) await c.close().catch(() => undefined);
  await browser.close().catch(() => undefined);
}
process.exit([...verdicts.values()].every(Boolean) && verdicts.size > 0 ? 0 : 1);
