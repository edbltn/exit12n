// node check-it-works/41-find-me-on-a-phone.mjs [--url http://localhost:5173/] [--api <the votes API>] [--device "iPhone 15"] [--shots dir]
// Eric's ask of 2026-11-15, for whichever area's page --url names: the page asks for the visitor's location when it
// opens; inside the area it opens there, and declined, unavailable or outside it opens on the area's default view;
// a location button recentres on the visitor or says why it cannot; and no line on a phone is worded for a mouse.
// Headless Chromium on a phone profile with touch; the position comes from the browser context's geolocation and its
// permission (Playwright), the refusal from the permission being denied, "unavailable" from a stand-in that reports
// POSITION_UNAVAILABLE.
//   Default: with no position (permission denied) the page opens on the area's `start` view (Exit 12N: the first
//     view at the ramp's north end; an area: its file's `start`), and says nothing about location.
//   Inside: granted, with a position inside the area (the region's centre), the view opens over it, facing the way
//     the default view faces, at most 300 m out (150 until 2026-11-16).
//   Outside: granted, with a position in Times Square, the view stays on the default and the button says so.
//   Unavailable: the browser cannot find a position: the default view, and the button says it could not.
//   Denied: the button says location is off for the page, and the view stays.
//   Button: in the dock, ≥ 44 px, before Add (the microphone left the dock for the top bar, 2026-11-16); after the camera is moved away it
//     flies back to the visitor within a few seconds; moved with the context's position it follows.
//   Words (touch): the camera tip, the Add menu's hint and the line a chosen type leaves name taps and fingers, never
//     a click, hover, right-drag, scroll, Shift, Escape or mouse.
//   Words (mouse): on a desk the same places name the mouse.
//   Errors: no page error.
// Run it under the machine-wide lock: lockf -k -t 1200 /tmp/exit12n-headless.lock node check-it-works/41-find-me-on-a-phone.mjs --url … --api …
import { chromium, devices } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const shots = opt("--shots", opt("--out", "shots/41-find-me-on-a-phone.png").replace(/\.png$/, ""));
mkdirSync(shots, { recursive: true });
const base = new URL(opt("--url", "http://localhost:5173/"));
const device = opt("--device", "iPhone 15");
const api = opt("--api", null);
if (/:5112\b/.test(api ?? base.toString()) && !args.includes("--allow-shared")) { console.error("Refusing the shared API (:5112): pass --api to your own, or --allow-shared"); process.exit(2); }

const t0 = Date.now();
const log = (m) => console.log(`[${Math.round((Date.now() - t0) / 1000)} s] ${m}`);
setTimeout(() => { console.log("watchdog: 14 minutes, stopping"); process.exit(3); }, 14 * 60_000).unref();
const gl = opt("--gl", "swiftshader"); // metal: this Mac's GPU, still headless (as 74)
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];
const browser = await chromium.launch({ headless: true, args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
async function step(name, fn) { try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; } }
const MOUSE_WORDS = /\b(click|clicks|clicked|hover|right-drag|right-click|scroll|shift|escape|mouse|cursor|double-click)\b/i;
const FINGER_WORDS = /\b(tap|taps|pinch|finger|fingers|drag|twist)\b/i;
const contexts = [];

/** A page in a fresh context: `extra` is the context's options (geolocation, permissions), `init` a script run first. */
async function open(extra = {}, init = null, profile = device) {
  const context = await browser.newContext({ ...devices[profile], deviceScaleFactor: 1, ...extra });
  contexts.push(context);
  if (init) await context.addInitScript(init);
  await context.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } }); // not a first visit: the name plate (80) is 42's
  // the sign-in prompt (under the bar on every signed-out load where accounts are on; check 89 reads it) is put away as it appears
  await context.addInitScript(() => { new MutationObserver(() => document.getElementById("prompt-not-now")?.click()).observe(document, { childList: true, subtree: true }); });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !m.text().includes("ERR_CONNECTION_RESET")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  await page.goto(base.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => window.exit12n?.state?.phase === "ready" && !!window.exit12n.visits, null, { timeout: 240_000 });
  await page.waitForTimeout(4000);
  return { context, page };
}
const poseOf = (page) => page.evaluate(() => ({ ...window.exit12n.rig.target }));
const shot = (page, name) => page.screenshot({ path: `${shots}/${name}.png`, timeout: 60_000 }).catch((e) => console.log(`screenshot ${name} skipped: ${firstLine(e)}`));
const statusText = (page) => page.evaluate(() => document.getElementById("status")?.innerText ?? document.querySelector(".status-line")?.innerText ?? "");
const near = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const angleDiff = (a, b) => Math.abs((((a - b) % 360) + 540) % 360 - 180);
const tapAt = async (p, sel) => { const b = await p.locator(sel).boundingBox(); if (!b) throw new Error(`${sel} is not on screen`); await p.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); };

try {
  log("default (no position)");
  // No position: the permission is not granted, so the browser answers "denied" at once in headless Chromium.
  let start, areaKey, inside, insideLL, startHeading;
  {
    const { page } = await open({ permissions: [] });
    start = await poseOf(page);
    areaKey = await page.evaluate(() => document.body.dataset.area ?? "");
    const facts = await page.evaluate(() => {
      const e = window.exit12n, [cx, cy] = e.region.centre();
      const { lat, lon } = e.grid.local.toLatLon(cx, cy);
      return { cx, cy, contains: e.region.contains(cx, cy), lat, lon };
    });
    inside = { x: facts.cx, y: facts.cy }; insideLL = { latitude: facts.lat, longitude: facts.lon, accuracy: 15 };
    startHeading = start.headingDeg;
    let expected;
    if (areaKey) expected = JSON.parse(readFileSync(new URL(`../10-fetch-the-ground/areas/${areaKey}.json`, import.meta.url), "utf8")).views.start;
    else expected = { x: -86, y: -86, headingDeg: 34, distance: 100 }; // 20-show-the-ground/36-open-at-the-ramp.ts
    const said = await statusText(page);
    const ok = near(start, expected) < 3 && angleDiff(start.headingDeg, expected.headingDeg) < 2 && !/location|where you are/i.test(said) && facts.contains;
    say("Default", ok, `${areaKey || "Exit 12N"} opens on its start view (${start.x.toFixed(0)}, ${start.y.toFixed(0)}, ${start.headingDeg.toFixed(0)}°, ${start.distance.toFixed(0)} m), no word about location`, JSON.stringify({ start, expected, said, contains: facts.contains }));
    await shot(page, "1-default-view");
    await page.context().close();
  }

  await step("Inside", async () => {
    log("inside");
    const { page } = await open({ geolocation: insideLL, permissions: ["geolocation"] });
    await page.waitForFunction(({ x, y }) => { const t = window.exit12n.rig.target; return Math.hypot(t.x - x, t.y - y) < 3 && !window.exit12n.rig.flying; }, inside, { timeout: 60_000 });
    const p = await poseOf(page);
    const ok = near(p, inside) < 3 && angleDiff(p.headingDeg, startHeading) < 2 && p.distance <= 300.5;
    say("Inside", ok, `opened over the visitor (${near(p, inside).toFixed(1)} m off), heading ${p.headingDeg.toFixed(0)}°, ${p.distance.toFixed(0)} m out`, JSON.stringify({ p, inside }));
    await page.waitForTimeout(1500);
    await shot(page, "2-opened-on-the-visitor");

    // the button, in the dock before the microphone's slot
    const b = await page.evaluate(() => {
      const el = document.getElementById("locate"), add = document.getElementById("dock-add");
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { w: r.width, h: r.height, inDock: !!el.closest("#dock"), beforeAdd: !!add && el.compareDocumentPosition(add) === Node.DOCUMENT_POSITION_FOLLOWING, low: r.top > innerHeight / 2, label: el.getAttribute("aria-label") };
    });
    say("Button", !!b && b.w >= 44 && b.h >= 44 && b.inDock && b.beforeAdd && b.low, `#locate in the dock, ${b?.w}×${b?.h}, before Add, "${b?.label}"`, JSON.stringify(b));

    // away, then back by the button
    await page.evaluate(() => { const e = window.exit12n; e.rig.goTo({ ...e.rig.target, x: e.rig.target.x + 200, y: e.rig.target.y - 150, distance: 400 }, false); });
    await page.waitForTimeout(800);
    await tapAt(page, "#locate");
    await page.waitForFunction(({ x, y }) => { const t = window.exit12n.rig.target; return Math.hypot(t.x - x, t.y - y) < 3 && !window.exit12n.rig.flying; }, inside, { timeout: 60_000 });
    const back = await poseOf(page);
    say("Recentre", near(back, inside) < 3 && back.distance <= 300.5, `the button flew back to the visitor (${near(back, inside).toFixed(1)} m off, ${back.distance.toFixed(0)} m out)`, JSON.stringify(back));

    // the visitor walks: a new position, the button follows
    const moved = { x: inside.x + 40, y: inside.y + 25 };
    const ll = await page.evaluate(([x, y]) => window.exit12n.grid.local.toLatLon(x, y), [moved.x, moved.y]);
    await page.context().setGeolocation({ latitude: ll.lat, longitude: ll.lon, accuracy: 10 });
    await tapAt(page, "#locate");
    await page.waitForFunction(({ x, y }) => { const t = window.exit12n.rig.target; return Math.hypot(t.x - x, t.y - y) < 3 && !window.exit12n.rig.flying; }, moved, { timeout: 60_000 });
    say("Follows", true, "after the visitor's position changed the button took the view to the new spot");
    await shot(page, "3-after-the-button");
    await page.context().close();
  });

  await step("Outside", async () => {
    log("outside");
    const { page } = await open({ geolocation: { latitude: 40.758, longitude: -73.9855, accuracy: 20 }, permissions: ["geolocation"] });
    await page.waitForTimeout(3000);
    const p = await poseOf(page);
    const stayed = near(p, start) < 3;
    await tapAt(page, "#locate");
    await page.waitForTimeout(2500);
    const said = await statusText(page);
    const after = await poseOf(page);
    say("Outside", stayed && near(after, start) < 3 && /outside/i.test(said), `a visitor in Times Square: the default view stays, the button says "${said.trim().slice(0, 80)}"`, JSON.stringify({ stayed, said, p, after }));
    await shot(page, "4-outside");
    await page.context().close();
  });

  await step("Unavailable", async () => {
    log("unavailable");
    const { page } = await open({ permissions: ["geolocation"] }, () => { Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition: (_ok, fail) => setTimeout(() => fail({ code: 2, message: "position unavailable" }), 50), watchPosition: () => 0, clearWatch: () => undefined } }); });
    await page.waitForTimeout(2000);
    const p = await poseOf(page);
    await tapAt(page, "#locate");
    await page.waitForTimeout(1500);
    const said = await statusText(page);
    say("Unavailable", near(p, start) < 3 && /could not find where you are/i.test(said), `the default view, and the button says "${said.trim().slice(0, 60)}"`, JSON.stringify({ p, said }));
    await page.context().close();
  });

  await step("Denied", async () => {
    log("denied");
    const { page, context } = await open({ permissions: [] });
    const cdp = await context.newCDPSession(page);
    await cdp.send("Browser.setPermission", { permission: { name: "geolocation" }, setting: "denied" }).catch(() => undefined);
    await tapAt(page, "#locate");
    await page.waitForTimeout(2000);
    const said = await statusText(page);
    const p = await poseOf(page);
    say("Denied", near(p, start) < 3 && /location is off/i.test(said), `the button says "${said.trim().slice(0, 90)}"`, JSON.stringify({ said, p }));
    await shot(page, "5-denied");
    await page.context().close();
  });

  // ── words, on a phone ──
  await step("Words (touch)", async () => {
    log("words, touch");
    const { page } = await open({ permissions: [] });
    const seen = {};
    // the camera tip, from the More window
    await tapAt(page, "#layers-button");
    await page.waitForTimeout(400);
    await tapAt(page, "#help-button");
    await page.waitForTimeout(400);
    seen.tip = await page.evaluate(() => document.getElementById("camera-tip")?.innerText ?? "");
    await shot(page, "6-tip-on-a-phone");
    await page.evaluate(() => document.getElementById("camera-tip-close")?.click());
    // the Add menu's hint and the line a chosen type leaves
    await page.evaluate(() => window.exit12n.state && null);
    await tapAt(page, "#tool-add");
    await page.waitForTimeout(600);
    seen.addHint = await page.evaluate(() => document.querySelector("#presets .hint")?.innerText ?? "");
    await shot(page, "7-add-menu-on-a-phone");
    await page.locator("#preset-search").fill("bench");
    await page.waitForTimeout(500);
    const row = page.locator("#presets .row.type").first();
    if (await row.count()) { await row.tap(); await page.waitForTimeout(800); }
    seen.chosen = await statusText(page);
    const bad = Object.entries(seen).filter(([, t]) => MOUSE_WORDS.test(t));
    const gesturesNamed = FINGER_WORDS.test(seen.tip);
    say("Words (touch)", bad.length === 0 && gesturesNamed && seen.tip.length > 20 && /\btap\b/i.test(seen.chosen), `tip: "${seen.tip.replace(/\s+/g, " ").slice(0, 120)}"; add hint: "${seen.addHint.replace(/\s+/g, " ").slice(0, 70)}"; chosen: "${seen.chosen.replace(/\s+/g, " ").slice(0, 70)}"`, JSON.stringify({ seen, bad: bad.map(([k]) => k) }));
    await page.context().close();
  });

  // ── words, on a desk ──
  await step("Words (mouse)", async () => {
    log("words, mouse");
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: [] });
    contexts.push(context);
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    await page.goto(base.toString(), { waitUntil: "load" });
    await page.waitForFunction(() => window.exit12n?.state?.phase === "ready" && !!window.exit12n.visits, null, { timeout: 240_000 });
    await page.waitForTimeout(3000);
    await page.click("#layers-button");
    await page.click("#help-button");
    await page.waitForTimeout(400);
    const tip = await page.evaluate(() => document.getElementById("camera-tip")?.innerText ?? "");
    await shot(page, "8-tip-on-a-desk");
    say("Words (mouse)", /scroll/i.test(tip) && /right-drag|shift/i.test(tip), `on a desk the tip says "${tip.replace(/\s+/g, " ").slice(0, 120)}"`, tip);
    await context.close();
  });

  say("No page errors", errors.length === 0, "none", errors.slice(0, 3).join(" | "));
} catch (e) {
  say("Run", false, "", `stopped: ${firstLine(e)}`);
} finally {
  for (const c of contexts) await c.close().catch(() => undefined);
  await browser.close().catch(() => undefined);
}
process.exit([...verdicts.values()].every(Boolean) && verdicts.size > 0 ? 0 : 1);
