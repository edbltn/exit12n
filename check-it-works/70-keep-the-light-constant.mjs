// node check-it-works/70-keep-the-light-constant.mjs [--url http://localhost:5173/] [--view ramp] [--api <the votes API>] [--shots dir]
//   [--tol 2] [--margin 40] [--allow-shared]
// The lighting never changes (Eric, 2026-11-03: "Remove the shadow mode once something has been placed. Basically,
// the lighting should never change."). From one fixed view (`?view=ramp&tip=0`, the easement in it; the chrome hidden), shoot the
// board four times: as it loads, with Place armed, with a bench just placed and still selected, and once it is let
// go. Every pixel farther than --margin px from the bench (beyond its own footprint on screen) must match the first
// shot within --tol per channel. Each moment is its own verdict line, with the count of pixels that moved and the
// mean brightness of both shots. The bench is saved (a placement is), so the run refuses the shared API (:5112)
// unless --allow-shared, and deletes the bench in a `finally`.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("view", opt("--view", "ramp"));
url.searchParams.set("tip", "0");
const shots = opt("--shots", "shots/light");
mkdirSync(shots, { recursive: true });
const TOL = Number(opt("--tol", 2)), MARGIN = Number(opt("--margin", 40));
let api = opt("--api", null);
const allowShared = args.includes("--allow-shared");

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const say = (name, ok, text) => { verdicts.set(name, ok); console.log(`${name}: ${ok ? "PASS" : "FAIL"} (${text})`); };
let me = null, made = null;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } }); // not a first visit: the name plate's question (20/80) is check 42's
  // the sign-in prompt (under the bar on every signed-out load where accounts are on; check 89 reads it) is put away as it appears
  await page.addInitScript(() => { new MutationObserver(() => document.getElementById("prompt-not-now")?.click()).observe(document, { childList: true, subtree: true }); });
  page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  await page.goto(url.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded && (window.exit12n.state.structuresLoaded || !!window.exit12n.state.error), null, { timeout: 180_000 });
  me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
  if (!api) api = new URL("/api", url).toString();
  if (/:5112(\/|$)/.test(api) && !allowShared) throw new Error(`refusing the shared API (${api}): this run saves a bench; pass --api for your own, or --allow-shared`);

  // the chrome off (the status line, the card, the rail and the tip are not the light)
  await page.addStyleTag({ content: "body > *:not(#scene), #scene > *:not(canvas) { visibility: hidden !important; }" });

  /** k frames drawn from now (the scene renders on demand). */
  async function frames(k = 3) {
    for (let i = 0; i < k; i++) {
      const n = await page.evaluate(() => { window.exit12n.requestRender(); return window.exit12n.frameStats.frames; });
      await page.waitForFunction((n) => window.exit12n.frameStats.frames > n, n, { timeout: 60_000 });
    }
  }
  /** A shot once the board is still: two shots a frame apart the same (the textures and the structures land late). */
  async function settledShot(name) {
    let prev = null;
    for (let i = 0; i < 20; i++) {
      await page.waitForTimeout(1500); // any eased moment (the armed pulse is 1.2 s, the refused flash 1.6 s) is over
      await frames();
      const buf = await page.screenshot({ timeout: 60_000 });
      if (prev && buf.equals(prev)) { const path = join(shots, `${name}.png`); await page.screenshot({ path, timeout: 60_000 }); return buf; }
      prev = buf;
    }
    throw new Error(`${name}: the board never stood still`);
  }

  // the bench goes in the easement (where the armed fill would show), at the point nearest the screen's centre that
  // lies 10 m or more inside its outline
  const spot = await page.evaluate(() => {
    const { region, grid, screenOf } = window.exit12n;
    const [x0, y0, x1, y1] = region.easementBounds();
    let best = null;
    for (let x = x0; x <= x1; x += 4) for (let y = y0; y <= y1; y += 4) {
      if (region.easementDistance(x, y) > -10) continue;
      const s = screenOf(x, y), d = Math.hypot(s.x - innerWidth / 2, s.y - innerHeight / 2);
      if (!best || d < best.d) best = { x, y, d };
    }
    return best && { ...grid.local.toLatLon(best.x, best.y), d: best.d };
  });
  if (!spot || spot.d > 200) throw new Error(`no point of the easement within 200 px of the screen's centre in this view (${spot?.d?.toFixed(0)} px)`);
  const before = await settledShot("1-before");
  await page.evaluate(() => window.exit12n.tools.setMode("place"));
  const armed = await settledShot("2-armed");
  made = await page.evaluate(async (p) => {
    const s = await window.exit12n.tools.placeDot(p);
    return { id: s.id, x: s.coords[0][0], y: s.coords[0][1], widthM: s.widthM };
  }, { lat: spot.lat, lon: spot.lon });
  const selectedId = await page.evaluate(() => window.exit12n.tools.selected()?.id ?? null);
  const placed = await settledShot("3-placed-selected");
  await page.evaluate(() => { window.exit12n.tools.select(null); window.exit12n.tools.setMode("select"); });
  const after = await settledShot("4-after");

  // where the bench is on screen, and how far its footprint reaches (a 6 m ring round it, at least)
  const at = await page.evaluate(({ x, y, widthM }) => {
    const c = window.exit12n.screenOf(x, y);
    const r = Math.max(...[[1, 0], [0, 1], [-1, 0], [0, -1]].map(([dx, dy]) => {
      const e = window.exit12n.screenOf(x + dx * Math.max(6, widthM), y + dy * Math.max(6, widthM));
      return Math.hypot(e.x - c.x, e.y - c.y);
    }));
    return { x: c.x, y: c.y, r };
  }, made);

  // the comparison, in a blank page of the same browser (no image library needed)
  const cmp = await browser.newPage();
  const compare = (a, b) => cmp.evaluate(async ({ a, b, at, margin, tol }) => {
    const load = async (b64) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext("2d");
      g.drawImage(bmp, 0, 0);
      return g.getImageData(0, 0, bmp.width, bmp.height);
    };
    const [A, B] = await Promise.all([load(a), load(b)]);
    const keep = at.r + margin;
    let moved = 0, counted = 0, maxD = 0, la = 0, lb = 0, darker = 0;
    for (let y = 0; y < A.height; y++) for (let x = 0; x < A.width; x++) {
      if (Math.hypot(x - at.x, y - at.y) < keep) continue;
      const i = (y * A.width + x) * 4;
      const d = Math.max(Math.abs(A.data[i] - B.data[i]), Math.abs(A.data[i + 1] - B.data[i + 1]), Math.abs(A.data[i + 2] - B.data[i + 2]));
      const ya = 0.299 * A.data[i] + 0.587 * A.data[i + 1] + 0.114 * A.data[i + 2], yb = 0.299 * B.data[i] + 0.587 * B.data[i + 1] + 0.114 * B.data[i + 2];
      counted++; la += ya; lb += yb;
      if (d > tol) { moved++; if (yb < ya) darker++; }
      maxD = Math.max(maxD, d);
    }
    return { counted, moved, darker, maxDelta: maxD, meanBefore: +(la / counted).toFixed(1), meanNow: +(lb / counted).toFixed(1) };
  }, { a: a.toString("base64"), b: b.toString("base64"), at, margin: MARGIN, tol: TOL });

  console.log(`bench ${made.id} at (${at.x.toFixed(0)}, ${at.y.toFixed(0)}) px, footprint ${at.r.toFixed(0)} px; selected after placing: ${selectedId === made.id}`);
  for (const [name, shot] of [["Armed", armed], ["Placed and selected", placed], ["After", after]]) {
    const r = await compare(before, shot);
    const text = `${r.moved} of ${r.counted} px moved more than ${TOL} (${r.darker} darker), max ${r.maxDelta}; mean brightness ${r.meanBefore} → ${r.meanNow}`;
    say(name, r.moved === 0, text);
  }
  if (selectedId !== made.id) say("Selection", false, "the placed bench was not the selection, so the selected moment was not shot");
} catch (e) {
  say("Run", false, `stopped: ${String(e?.message ?? e).split("\n")[0]}`);
} finally {
  if (made && api && me) {
    const status = await fetch(`${api}/submissions/${made.id}`, { method: "DELETE", headers: { "X-Voter-Id": me } }).then((r) => r.status, () => 0);
    console.log(`cleaned: bench ${made.id} ${status === 204 || status === 404 ? "deleted" : `left (${status})`}`);
    if (status !== 204 && status !== 404) verdicts.set("Cleanup", false);
  }
  if (errors.length) console.log("page errors:\n  " + errors.join("\n  "));
  await browser.close();
}
console.log(`shots: ${shots}`);
process.exit([...verdicts.values()].every(Boolean) && verdicts.size >= 3 && errors.length === 0 ? 0 : 1);
