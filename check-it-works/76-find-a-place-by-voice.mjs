// node check-it-works/76-find-a-place-by-voice.mjs --url http://localhost:<your vite or build>/ --api http://127.0.0.1:<your api>/api [--device "iPhone 15"] [--gl metal|swiftshader] [--out shots/m76-place.png] [--allow-shared]
// The voice index (65-speak-to-the-map/50, POST /api/decide/place) on a phone, by touch: Playwright cannot speak, so a
// stand-in SpeechRecognition hands the page each scripted transcript as the browser would. Works on either area (the
// page says which in body[data-area]). Each place line must fly the camera to the tile of the place the endpoint found,
// and that place must be the one meant; the microphone must stay visible and tappable while a proposal's card is up
// (the dock steps aside there); a new proposal said with a place waits for Confirm and lands at that place; where the
// browser has no speech recognition the same button opens a line to type in, which goes the same way. Whatever the
// check draws it deletes again. Refuses the shared stack unless --allow-shared.
import { chromium, devices } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const out = opt("--out", "shots/m76-place.png");
mkdirSync(dirname(out), { recursive: true });
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("tip", "0");
const device = devices[opt("--device", "iPhone 15")];
let api = opt("--api", null);
const verdicts = [];
const say = (name, ok, detail) => { verdicts.push(ok); console.log(`${name}: ${ok ? "PASS" : "FAIL"} (${detail})`); };

/** Per area: lines and the place each must reach (by the index's id), and a new proposal said with a place. */
const LINES = {
  exit12n: [["St. Clair entrance", "saint-clair-place"], ["north end of the ramp", "north-end-of-the-ramp"], ["grant's tomb", "general-grant-national-memorial"],
    ["the bottom of the off-ramp", "south-end-of-the-ramp"], ["the skate park", "skate-park-and-basketball-courts"]],
  "riverside-85-120": [["the bench by the 96th Street steps", "stairs-at-w-96th-st"], ["near the Soldiers' and Sailors' Monument", "soldiers-and-sailors-monument"],
    ["the hippo playground", "hippo-playground"], ["where kids ride skateboards up near the hundred and tenth", "skate-park-and-basketball-courts"]],
};
const ADD = { exit12n: ["put a bench at the north end of the ramp", "north-end-of-the-ramp"], "riverside-85-120": ["put a bench by the 96th street steps", "stairs-at-w-96th-st"] };
const TYPED = { exit12n: ["the saint clair stairs", "saint-clair-stairs"], "riverside-85-120": ["the dinosaur playground", "dinosaur-playground"] };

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
    r.stop();
    return true;
  };
};
const NO_RECOGNITION = () => { delete window.SpeechRecognition; delete window.webkitSpeechRecognition; Object.defineProperty(window, "webkitSpeechRecognition", { value: undefined }); Object.defineProperty(window, "SpeechRecognition", { value: undefined }); };

const gl = opt("--gl", "swiftshader"); // metal: this Mac's GPU, still headless (as 26-feel-the-load.mjs); about 45 s instead of 150
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];
const browser = await chromium.launch({ headless: true, args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
const made = [];
let me = null;
try {
  const errors = [];
  async function open(init) {
    const ctx = await browser.newContext({ ...device, hasTouch: true });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errors.push(`console: ${m.text().slice(0, 300)}`); });
    page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
    await page.addInitScript(init);
    await page.addInitScript(() => { try { localStorage.setItem("exit12n.name", "Place check"); } catch { /* storage off */ } });
    await page.goto(url.toString(), { waitUntil: "load" });
    await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
    await page.waitForTimeout(12_000); // the page polls for presence: load plus a quiet spell, never networkidle
    const skip = page.locator("#name-skip");
    if (await skip.isVisible().catch(() => false)) await skip.tap();
    return { ctx, page };
  }
  const settle = async (page, to, near = 25) => {
    const until = Date.now() + 25_000;
    const focus = () => page.evaluate(() => window.exit12n.rig.state().focus);
    while (Date.now() < until) {
      const f = await focus();
      if (Math.hypot(f[0] - to[0], f[1] - to[1]) < near) break;
      await page.waitForTimeout(250);
    }
    let last = null, still = 0;
    while (Date.now() < until && still < 2) {
      const f = await focus();
      still = last && Math.hypot(f[0] - last[0], f[1] - last[1]) < 0.05 ? still + 1 : 0;
      last = f;
      await page.waitForTimeout(400);
    }
    return page.evaluate(() => window.exit12n.rig.state());
  };
  /** Tap the microphone (a touch), speak a line, and wait for both answers and the line said back. */
  async function speak(page, text) {
    await page.locator("#voice-mic").tap();
    await page.waitForFunction(() => !!window.__listening, null, { timeout: 5_000 });
    const found = page.waitForResponse((r) => r.url().endsWith("/decide/place"), { timeout: 20_000 });
    await page.evaluate((t) => window.__speak(t), text);
    const placed = await (await found).json();
    const view = await (await page.waitForFunction(() => { const v = window.exit12n.voice.view(); return ["said", "confirm"].includes(v.state) ? v : null; }, null, { timeout: 20_000 })).jsonValue();
    return { placed, line: view.line };
  }
  /** Is the microphone on screen and the topmost thing where a finger would tap it? */
  const tappable = (page) => page.evaluate(() => {
    const m = document.getElementById("voice-mic");
    const r = m?.getBoundingClientRect();
    if (!r || r.width === 0) return { ok: false, why: "not shown" };
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { ok: !!hit && (hit === m || m.contains(hit)), why: `${Math.round(r.width)}×${Math.round(r.height)} at ${Math.round(r.left)},${Math.round(r.top)}; topmost ${hit?.id || hit?.className || hit?.tagName}` };
  });

  let { ctx, page } = await open(FAKE_RECOGNITION);
  if ((!api || new URL(api).port === "5112" || url.port === "5173") && !args.includes("--allow-shared")) throw new Error(`refusing the shared stack (${url.host}, API ${api}): pass your own --url/--api, or --allow-shared`);
  const area = (await page.evaluate(() => document.body.dataset.area)) || "exit12n";
  console.log(`area ${area}, device ${opt("--device", "iPhone 15")}`);
  me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
  let t = await tappable(page);
  say("The microphone, on a phone", t.ok, t.why);

  for (const [line, want] of LINES[area]) {
    const r = await speak(page, line);
    const centre = r.placed.place?.centre;
    const cam = centre ? await settle(page, centre) : await page.evaluate(() => window.exit12n.rig.state());
    const off = centre ? Math.hypot(cam.focus[0] - centre[0], cam.focus[1] - centre[1]) : Infinity;
    say(`"${line}"`, r.placed.place?.id === want && off < 25 && r.line.startsWith("Going to"),
      `found ${r.placed.place?.id ?? r.placed.status} by ${r.placed.by} (want ${want}); camera ${off.toFixed(1)} m from tile ${r.placed.place?.tile}; "${r.line}"`);
  }

  // a proposal's card up: the dock steps aside, the microphone must not
  const pin = await page.evaluate(async () => {
    const { tools, grid, rig } = window.exit12n;
    const [x, y] = rig.state().focus;
    tools.select(null); tools.setMode("place"); await tools.setStyle({ typeId: "add-bench" });
    const s = await tools.placeDot(grid.local.toLatLon(x + 8, y + 8));
    tools.setMode("select"); tools.select(s.id);
    return s.id;
  });
  made.push([pin, me]);
  await page.waitForFunction(() => [...document.querySelectorAll("#rail > .card")].some((c) => !c.hidden), null, { timeout: 10_000 }).catch(() => {});
  t = await tappable(page);
  const dockHidden = await page.evaluate(() => getComputedStyle(document.getElementById("dock")).display === "none");
  say("Tappable with a card up", t.ok, `${t.why}; the dock ${dockHidden ? "stepped aside" : "still shown"}`);
  const [line0, want0] = LINES[area][0];
  const r0 = await speak(page, line0);
  say("A place with a card up", r0.placed.place?.id === want0 && r0.line.startsWith("Going to"), `"${r0.line}"`);
  await page.evaluate(() => window.exit12n.tools.select(null));

  // a new proposal at a named place: the camera shows it, Confirm puts it there
  const [addLine, addWant] = ADD[area];
  const n0 = await page.evaluate(() => window.exit12n.tools.submissions().length);
  const ra = await speak(page, addLine);
  const asking = await page.evaluate(() => window.exit12n.tools.submissions().length);
  const confirm = page.locator("#voice-confirm");
  const confirmShown = await confirm.isVisible();
  if (confirmShown) await confirm.tap();
  await page.waitForFunction((n) => window.exit12n.tools.submissions().length > n, n0, { timeout: 15_000 }).catch(() => {});
  const bench = await page.evaluate(() => {
    const s = window.exit12n.tools.selected();
    if (!s) return null;
    const [x, y] = s.coords[0]; // local metres
    return { id: s.id, typeId: s.typeId, x, y };
  });
  if (bench) made.push([bench.id, me]);
  const c = ra.placed.place?.centre;
  const dist = bench && c && Number.isFinite(bench.x) ? Math.hypot(bench.x - c[0], bench.y - c[1]) : null;
  say("A new proposal at the place said, on Confirm", ra.placed.place?.id === addWant && confirmShown && asking === n0 && bench?.typeId === "add-bench" && (dist === null || dist < 30),
    `"${ra.line}"; ${n0} drawings, ${asking} while asking; new ${bench?.typeId} ${dist === null ? "(position not read)" : `${dist.toFixed(1)} m from the tile's centre`}`);
  await page.screenshot({ path: out });
  console.log(`shot: ${out}`);
  await ctx.close();

  // no speech recognition: the same button opens a line to type in
  ({ ctx, page } = await open(NO_RECOGNITION));
  await page.locator("#voice-mic").tap();
  const input = page.locator("#voice-input");
  const shown = await input.isVisible().catch(() => false);
  const [typed, wantTyped] = TYPED[area];
  let typedPlace = null, typedOff = Infinity;
  if (shown) {
    await input.fill(typed);
    const found = page.waitForResponse((r) => r.url().endsWith("/decide/place"), { timeout: 20_000 });
    await input.press("Enter");
    typedPlace = (await (await found).json()).place;
    if (typedPlace?.centre) {
      const cam = await settle(page, typedPlace.centre);
      typedOff = Math.hypot(cam.focus[0] - typedPlace.centre[0], cam.focus[1] - typedPlace.centre[1]);
    }
  }
  say("Typing where there is no speech", shown && typedPlace?.id === wantTyped && typedOff < 25, `field ${shown ? "shown" : "absent"}; "${typed}" → ${typedPlace?.id} (want ${wantTyped}), camera ${typedOff.toFixed(1)} m off`);
  await ctx.close();
  say("No page errors", errors.length === 0, errors.length ? errors.slice(0, 3).join(" | ") : "none");
} catch (e) {
  say("Find a place by voice", false, `stopped: ${String(e?.message ?? e).slice(0, 300)}`);
  for (const c of browser.contexts()) for (const p of c.pages()) await p.screenshot({ path: out.replace(/\.png$/, "-stopped.png") }).catch(() => {});
} finally {
  for (const [id, owner] of made) {
    const status = await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": owner ?? "" } }).then((r) => r.status, () => 0);
    if (status >= 300) console.log(`cleanup: DELETE ${id} answered ${status}`);
  }
  await browser.close();
}
const ok = verdicts.length > 0 && verdicts.every(Boolean);
console.log(ok ? "Find a place by voice: PASS" : "Find a place by voice: FAIL");
process.exit(ok ? 0 : 1);
