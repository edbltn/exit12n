// node check-it-works/72-keep-the-objects-solid.mjs [--url http://localhost:5173/] [--api <the votes API>] [--shots dir] [--allow-shared]
// Nothing of the map shows through a placed object, and nothing of its colour lies on the ground under it (Eric,
// 2026-11-04: "remove the object boundary colors entirely"; "When I select the pickleball court, it foregrounds the
// object ... Whatever is happening here should ALWAYS be toggled. objects should never bleed into their texture").
// Two verdicts:
//   No ring: from `?view=ramp`, a bench placed on bare ground in the easement (as check 70 places it), let go, with the
//     Others' off and the objects hidden: every ground pixel within the bench's footprint and
//     20 px round it matches the shot before the bench, within 2 per channel. The footprint paint used to tint it.
//   Solid body: two bandshells (performance-stage, 10 m and 14 m; the wider one over the narrower fades in the view, the
//     case that stood as a translucent ghost on a slab of its type's colour until it was selected) on the slope by the
//     drive at local (-296, -468), seen from the downhill side at the rig's nearest (25 m, its lowest pitch), the
//     scanned structures and the ground's lettering hidden: on the objects' own pixels (where they draw over an empty
//     scene, 2 px in from their edge) the shot with the terrain and the streets matches the shot without them; a pixel
//     there that changes is the map showing through an object. At most 0.5 % may differ by more than 12. The pads' walls
//     (their skirts, down to the lowest ground under a plinth) are hidden in all three shots: where the ground rises
//     they stand under it, which is no map showing through a body (2026-11-21: the plinth's wall reads 1.5 % otherwise).
// The drawings are saved (a placement is), so the run refuses the shared API (:5112) unless --allow-shared, and
// deletes them in a `finally`.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("view", "ramp");
url.searchParams.set("tip", "0");
const shots = opt("--shots", "shots/solid");
mkdirSync(shots, { recursive: true });
let api = opt("--api", null);
const allowShared = args.includes("--allow-shared");
const STAGE_AT = [-296, -468];

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const say = (name, ok, text) => { verdicts.set(name, ok); console.log(`${name}: ${ok ? "PASS" : "FAIL"} (${text})`); };
let me = null;
const made = [];
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } }); // not a first visit: the name plate's question (20/80) is check 42's
  // the sign-in prompt (under the bar on every signed-out load where accounts are on; check 89 reads it) is put away as it appears
  await page.addInitScript(() => { new MutationObserver(() => document.getElementById("prompt-not-now")?.click()).observe(document, { childList: true, subtree: true }); });
  page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  await page.goto(url.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => !!window.exit12n?.tools && !!window.exit12n.views && window.exit12n.state.terrainLoaded && (window.exit12n.state.structuresLoaded || !!window.exit12n.state.error), null, { timeout: 180_000 });
  me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
  if (!api) api = new URL("/api", url).toString();
  if (/:5112(\/|$)/.test(api) && !allowShared) throw new Error(`refusing the shared API (${api}): this run saves two drawings; pass --api for your own, or --allow-shared`);
  await page.addStyleTag({ content: "body > *:not(#scene), #scene > *:not(canvas) { visibility: hidden !important; }" });
  await page.evaluate(() => window.exit12n.views.setPair({ mine: true, others: false }));

  async function frames(k = 3) {
    for (let i = 0; i < k; i++) {
      const n = await page.evaluate(() => { window.exit12n.requestRender(); return window.exit12n.frameStats.frames; });
      await page.waitForFunction((n) => window.exit12n.frameStats.frames > n, n, { timeout: 60_000 });
    }
  }
  /** A shot once the board is still (two shots a frame apart the same). */
  async function settledShot(name) {
    let prev = null;
    for (let i = 0; i < 20; i++) {
      await page.waitForTimeout(1200);
      await frames();
      const buf = await page.screenshot({ timeout: 60_000 });
      if (prev && buf.equals(prev)) { await page.screenshot({ path: join(shots, `${name}.png`), timeout: 60_000 }); return buf; }
      prev = buf;
    }
    throw new Error(`${name}: the board never stood still`);
  }
  /** Show only the scene's top-level children not named in `hide` (the rest as they were); "pad-skirts" hides the walls
   *  under the pads (a pad stands on a plinth, its wall down to the lowest ground, so where the ground rises the wall
   *  is under it: terrain over a wall is no map showing through a body). */
  const hideOnly = (hide) => page.evaluate((hide) => {
    for (const c of window.exit12n.scene.children) c.visible = !hide.includes(c.name);
    window.exit12n.scene.getObjectByName("proposals")?.traverse((o) => { if (o.name === "skirt") o.visible = !hide.includes("pad-skirts"); });
  }, hide);
  const place = async (style, at) => {
    const s = await page.evaluate(async ({ style, at }) => {
      const { tools, grid } = window.exit12n;
      tools.setMode("place");
      await tools.setStyle(style, true);
      const s = await tools.placeDot(grid.local.toLatLon(at[0], at[1]));
      tools.select(null); tools.setMode("select");
      await tools.modelsSettled();
      return { id: s.id, x: s.coords[0][0], y: s.coords[0][1], widthM: s.widthM, typeId: s.typeId };
    }, { style, at });
    made.push(s.id);
    return s;
  };
  console.log(`scene: ${(await page.evaluate(() => window.exit12n.scene.children.map((c) => c.name || c.type))).join(", ")}`);

  // the comparisons, in a blank page of the same browser
  const cmp = await browser.newPage();
  const pixels = (bufs, fn, extra) => cmp.evaluate(async ({ b64s, fn, extra }) => {
    const load = async (b64) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext("2d");
      g.drawImage(bmp, 0, 0);
      return g.getImageData(0, 0, bmp.width, bmp.height);
    };
    const imgs = await Promise.all(b64s.map(load));
    return new Function("imgs", "extra", fn)(imgs, extra);
  }, { b64s: bufs.map((b) => b.toString("base64")), fn, extra });

  // ── No ring ──
  const spot = await page.evaluate(() => {
    const { region, screenOf } = window.exit12n;
    const [x0, y0, x1, y1] = region.easementBounds();
    let best = null;
    for (let x = x0; x <= x1; x += 4) for (let y = y0; y <= y1; y += 4) {
      if (region.easementDistance(x, y) > -10) continue;
      const s = screenOf(x, y), d = Math.hypot(s.x - innerWidth / 2, s.y - innerHeight / 2);
      if (!best || d < best.d) best = { x, y, d };
    }
    return best;
  });
  if (!spot || spot.d > 200) throw new Error(`no point of the easement near the screen's centre (${spot?.d?.toFixed(0)} px)`);
  await hideOnly(["proposals"]);
  const bare = await settledShot("1-bare");
  const bench = await place({ typeId: "add-bench", widthM: 1.8, shape: "square" }, [spot.x, spot.y]);
  await hideOnly(["proposals"]);
  const benchHidden = await settledShot("2-bench-placed-objects-hidden");
  await hideOnly([]);
  await settledShot("3-bench-placed");
  const at = await page.evaluate(({ x, y, widthM }) => {
    const c = window.exit12n.screenOf(x, y), h = (widthM / 2) * Math.SQRT2;
    const r = Math.max(...[[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([dx, dy]) => { const e = window.exit12n.screenOf(x + dx * h, y + dy * h); return Math.hypot(e.x - c.x, e.y - c.y); }));
    return { x: c.x, y: c.y, r: r + 20 };
  }, bench);
  const ring = await pixels([bare, benchHidden], `
    const [A, B] = imgs; let n = 0, moved = 0, maxD = 0;
    for (let y = 0; y < A.height; y++) for (let x = 0; x < A.width; x++) {
      if (Math.hypot(x - extra.x, y - extra.y) > extra.r) continue;
      const i = (y * A.width + x) * 4; n++;
      const d = Math.max(Math.abs(A.data[i] - B.data[i]), Math.abs(A.data[i + 1] - B.data[i + 1]), Math.abs(A.data[i + 2] - B.data[i + 2]));
      if (d > 2) moved++; maxD = Math.max(maxD, d);
    }
    return { n, moved, maxD };`, at);
  say("No ring", ring.n > 0 && ring.moved === 0, `bench ${bench.id} at (${at.x.toFixed(0)}, ${at.y.toFixed(0)}) px: ${ring.moved} of ${ring.n} px within ${at.r.toFixed(0)} px moved more than 2, max ${ring.maxD}`);

  // ── Solid body ──
  const stage = await place({ typeId: "performance-stage", widthM: 10, shape: "square" }, STAGE_AT);
  const wider = await place({ typeId: "performance-stage", widthM: 14, shape: "square" }, STAGE_AT);
  const heading = await page.evaluate(async ([x, y]) => {
    const { grid, sampleHeight } = window.exit12n;
    const h = async (px, py) => { const ll = grid.local.toLatLon(px, py); return sampleHeight(ll.lat, ll.lon); };
    const gx = ((await h(x + 8, y)) - (await h(x - 8, y))) / 16, gy = ((await h(x, y + 8)) - (await h(x, y - 8))) / 16;
    // the camera stands downhill of the focus, looking up the slope at the bandshell
    return { deg: (Math.atan2(-gx, -gy) * 180) / Math.PI, slope: Math.hypot(gx, gy) };
  }, STAGE_AT);
  await page.evaluate(({ x, y, deg }) => window.exit12n.rig.goTo({ x, y, headingDeg: deg, distance: 25 }, false), { x: STAGE_AT[0], y: STAGE_AT[1], deg: heading.deg });
  const HIDE = ["structures", "ground-text", "pad-skirts"];
  await hideOnly(HIDE);
  const withGround = await settledShot("4-stage-with-ground");
  await hideOnly([...HIDE, "terrain", "streets", "skirt"]);
  const alone = await settledShot("5-stage-alone");
  await hideOnly([...HIDE, "terrain", "streets", "skirt", "proposals"]);
  const empty = await settledShot("6-empty");
  await hideOnly([]);
  const cut = await pixels([withGround, alone, empty], `
    const [A, C, E] = imgs, W = A.width, H = A.height;
    const d3 = (P, Q, i) => Math.max(Math.abs(P.data[i] - Q.data[i]), Math.abs(P.data[i + 1] - Q.data[i + 1]), Math.abs(P.data[i + 2] - Q.data[i + 2]));
    const mask = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) mask[i] = d3(C, E, i * 4) > 10 ? 1 : 0;
    let n = 0, bad = 0, maxD = 0;
    for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
      let inside = true;
      for (let dy = -2; dy <= 2 && inside; dy++) for (let dx = -2; dx <= 2; dx++) if (!mask[(y + dy) * W + x + dx]) { inside = false; break; }
      if (!inside) continue;
      const i = (y * W + x) * 4, d = d3(A, C, i); n++;
      if (d > 12) bad++; maxD = Math.max(maxD, d);
    }
    return { n, bad, maxD };`, null);
  const share = cut.n ? cut.bad / cut.n : 1;
  say("Solid body", cut.n > 500 && share <= 0.005, `bandshells ${stage.id} and ${wider.id} (wider) on a ${(heading.slope * 100).toFixed(0)} % slope, seen from ${heading.deg.toFixed(0)}°: ${cut.bad} of their ${cut.n} px (${(share * 100).toFixed(2)} %) show the map through them (differ by more than 12), max ${cut.maxD}`);
} catch (e) {
  say("Run", false, `stopped: ${String(e?.message ?? e).split("\n")[0]}`);
} finally {
  if (api && me) for (const id of made) {
    const status = await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": me } }).then((r) => r.status, () => 0);
    console.log(`cleaned: ${id} ${status === 204 || status === 404 ? "deleted" : `left (${status})`}`);
    if (status !== 204 && status !== 404) verdicts.set("Cleanup", false);
  }
  if (errors.length) console.log("page errors:\n  " + errors.join("\n  "));
  await browser.close();
}
console.log(`shots: ${shots}`);
process.exit([...verdicts.values()].every(Boolean) && verdicts.size >= 2 && errors.length === 0 ? 0 : 1);
