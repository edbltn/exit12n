// node check-it-works/48-welcome-the-first-visit.mjs [--url http://localhost:5173/] [--api <the votes API>] [--shots dir] [--phone] [--gl swiftshader|metal]
// Eric's words of 2026-11-25 (verb changed 11-27): a first visit to Exit 12N reads "Welcome! Tap anywhere on the map to add a proposal." with a
// "Don't show this again" box, small and easy to dismiss, kept on the device; and a tap on the map opens Add right there.
// On a desk (1280 x 800, a mouse) or, with --phone, a phone (390 x 844, touch, dpr 1), each in a clean browser context:
//   a  a first visit shows the plate, clear of the bar, the window, the camera tip, the zoom and the scale
//   b  with the box ticked, a tap on empty ground hides the plate and opens Add at the tapped point; the choice is kept
//   c  a reload of that browser shows no plate
//   d  with the box unticked, a tap on the map hides it too, nothing is kept, and the next load shows it again
//   e  closed by its ×, the plate is gone and a tap then opens Add at the point
// It never places, votes or submits (Escape leaves Add) and wants a scratch API of its own. Run it under the lock:
//   lockf -k -t 1200 /tmp/exit12n-headless.lock node check-it-works/48-welcome-the-first-visit.mjs --url … --api …
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const phone = args.includes("--phone");
const shots = opt("--shots", "shots/48-welcome-the-first-visit");
const tag = opt("--tag", phone ? "phone" : "desk");
mkdirSync(shots, { recursive: true });
const base = new URL(opt("--url", "http://localhost:5173/"));
const api = opt("--api", null);
if (/:5112\b/.test(api ?? base.toString()) && !args.includes("--allow-shared")) { console.error("Refusing the shared API (:5112): pass --api to your own, or --allow-shared"); process.exit(2); }
const t0 = Date.now();
const log = (m) => console.log(`[${Math.round((Date.now() - t0) / 1000)} s] ${m}`);
setTimeout(() => { console.log("watchdog: 25 minutes, stopping"); process.exit(3); }, 25 * 60_000).unref();
const gl = opt("--gl", "swiftshader");
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];
log(`starting (${tag})`);
const browser = await chromium.launch({ headless: true, ...(process.env.CHECK_CHROME ? { executablePath: process.env.CHECK_CHROME } : {}), args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
async function step(name, fn) { try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; } }
const KEY = "exit12n.welcome.exit12n";

/** A clean browser context (no storage), its page loaded to the ready map. */
async function open() {
  const context = await browser.newContext(phone
    ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true }
    : { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !m.text().includes("ERR_CONNECTION_RESET")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  await load(page);
  return { context, page };
}
async function load(page, reload = false) {
  if (reload) await page.reload({ waitUntil: "load" }); else await page.goto(base.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => window.exit12n?.state?.phase === "ready" && !!window.exit12n.visits && !!window.exit12n.tools, null, { timeout: 240_000 });
  await page.evaluate(() => {
    const e = window.exit12n;
    window.__localAt = (sx, sy) => {
      let [x, y] = [e.rig.pose.x, e.rig.pose.y];
      for (let k = 0; k < 14; k++) {
        const s = e.screenOf(x, y), a = e.screenOf(x + 5, y), b = e.screenOf(x, y + 5);
        const j11 = (a.x - s.x) / 5, j21 = (a.y - s.y) / 5, j12 = (b.x - s.x) / 5, j22 = (b.y - s.y) / 5, det = j11 * j22 - j12 * j21;
        if (Math.abs(det) < 1e-9) break;
        const ex = sx - s.x, ey = sy - s.y;
        x += (j22 * ex - j12 * ey) / det; y += (-j21 * ex + j11 * ey) / det;
      }
      return [x, y];
    };
    e.app.setLayer("trees", false); // a tap on a crown selects the tree, by design
    e.rig.goTo({ ...e.rig.target, distance: 90 }, false);
  });
  await page.waitForFunction(() => !window.exit12n.rig.moving, null, { timeout: 20_000 }).catch(() => undefined);
  await page.waitForTimeout(600);
}
const welcome = (page) => page.evaluate(() => {
  const w = document.getElementById("welcome");
  if (!w) return { exists: false, shown: false, kept: localStorage.getItem("exit12n.welcome.exit12n") };
  const r = w.getBoundingClientRect(), cs = getComputedStyle(w);
  return { exists: true, shown: !w.hidden && cs.display !== "none", rect: { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) }, text: w.textContent.replace(/\s+/g, " ").trim(), kept: localStorage.getItem("exit12n.welcome.exit12n"), box: document.getElementById("welcome-forever")?.checked };
});
const addState = (page) => page.evaluate(() => {
  const e = window.exit12n, plate = document.getElementById("presets"), r = plate && !plate.hidden ? plate.getBoundingClientRect() : null;
  return { menu: e.state.menu ?? null, atPoint: !!plate?.hasAttribute("data-at-point"), spot: !!document.querySelector(".tap-spot"), plate: r ? { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) } : null, count: e.tools.submissions().length };
});
async function tapAt(page, x, y) { if (phone) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y); }
/** Screen spots over open ground in the drawable area, clear of drawings and things, in the part the menus leave open. */
const emptySpots = (page) => page.evaluate(([w, h, ph]) => {
  const e = window.exit12n, out = [];
  const subs = e.tools.visible();
  const [x0, x1, y0, y1] = ph ? [30, w - 30, 190, 640] : [260, w - 380, 260, h - 200];
  for (let sy = y0; sy <= y1; sy += 30) for (let sx = x0; sx <= x1; sx += 30) {
    const [x, y] = window.__localAt(sx, sy);
    if (!e.region.contains(x, y) || e.tools.thingAt(x, y)) continue;
    let near = false;
    for (const dx of [-3, 0, 3]) for (const dy of [-3, 0, 3]) if (e.tools.thingAt(x + dx, y + dy)) near = true;
    if (near || subs.some((s) => s.coords.some((c) => Math.hypot(c[0] - x, c[1] - y) < 8))) continue;
    out.push({ sx, sy });
  }
  return out;
}, [phone ? 390 : 1280, phone ? 844 : 800, phone]);
const clear = async (page) => {
  await page.evaluate(() => { const e = window.exit12n; e.tools.setMode("select"); e.tools.select(null); e.tools.selectThing(null); });
  await page.keyboard.press("Escape").catch(() => undefined);
  await page.waitForTimeout(250);
};
/** Tap spots until one opens Add; it comes back with the spot and what the page said. The welcome (if it is up) is
 *  hidden by the first of them; `wasShown` says whether it was up just before that tap. */
async function tapOpen(page) {
  const spots = await emptySpots(page);
  for (const s of spots.slice(0, 14)) {
    const before = await welcome(page);
    await tapAt(page, s.sx, s.sy);
    await page.waitForTimeout(800);
    const st = await addState(page);
    if (st.menu === "presets") return { ...s, st, wasShown: before.shown };
    await clear(page);
  }
  return null;
}
const overlaps = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
/** Whether the plate at `w` stays clear of every other control and plate that is up. */
const neighbours = (page, w) => page.evaluate((w) => {
  const out = [];
  for (const sel of ["#toolbar", "#notice-strip", "#rail", "#camera-tip", "#name-plate", "#about-plate", "#zoom", ".scale", "#map-cluster", "#map-line", "#dock", "#layers", "#top-list", "#presets"]) {
    for (const el of document.querySelectorAll(sel)) {
      if (el.hidden) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      if (w.l < r.right && r.left < w.r && w.t < r.bottom && r.top < w.b) out.push(sel);
    }
  }
  return out;
}, w);

try {
  // ── a, b, c: one clean browser ──
  const one = await open();
  const p1 = one.page;
  const a = await step("a: the first visit shows the plate", async () => {
    await p1.waitForFunction(() => { const w = document.getElementById("welcome"); return !!w && !w.hidden; }, null, { timeout: 15_000 });
    await p1.waitForTimeout(500);
    const w = await welcome(p1);
    await p1.screenshot({ path: `${shots}/${tag}-a-first-visit.png` });
    const vw = phone ? 390 : 1280, vh = phone ? 844 : 800;
    const inside = w.rect.l >= 0 && w.rect.t >= 0 && w.rect.r <= vw && w.rect.b <= vh;
    const said = w.text.includes("Welcome! Tap anywhere on the map to add a proposal.") && w.text.includes("Don't show this again");
    const hit = await neighbours(p1, w.rect);
    const small = w.rect.r - w.rect.l <= 340 && w.rect.b - w.rect.t <= 120;
    say("a: the first visit shows the plate", w.shown && said && inside, `the plate is up with Eric's words, at ${w.rect.l},${w.rect.t} to ${w.rect.r},${w.rect.b}`, `shown ${w.shown}, said ${said}, inside ${inside}: ${JSON.stringify(w)}`);
    say("a: the plate is small", small, `${w.rect.r - w.rect.l} x ${w.rect.b - w.rect.t}`, `${w.rect.r - w.rect.l} x ${w.rect.b - w.rect.t}`);
    say("a: it stands clear of the bar, the window, the tip and the map's buttons", hit.length === 0, "no other plate or control under it", `under it: ${hit.join(", ")}`);
    return w;
  });
  await step("b: a tap hides the plate and opens Add at the point", async () => {
    await p1.evaluate(() => { document.getElementById("welcome-forever").click(); });
    const s = await tapOpen(p1);
    if (!s) throw new Error("no tap opened the Add menu");
    const w = await welcome(p1);
    await p1.screenshot({ path: `${shots}/${tag}-b-after-a-map-tap.png` });
    const near = s.st.plate && s.st.atPoint;
    say("b: the first tap hides the plate and opens Add at the point", s.wasShown && !w.shown && s.st.menu === "presets" && near && s.st.spot, `the plate was up, then gone; Add opened at the tapped point (${s.sx},${s.sy}) as ${JSON.stringify(s.st.plate)}`,
      `wasShown ${s.wasShown}, plate shown ${w.shown}, ${JSON.stringify(s.st)}`);
    say("b: the ticked box is kept", w.kept === "1", `${KEY}=1`, `kept ${w.kept}`);
    await clear(p1);
    say("b: nothing was placed", (await addState(p1)).count === 0, "no drawing made", "a drawing was made");
  });
  await step("c: a reload shows no plate", async () => {
    await load(p1, true);
    await p1.waitForTimeout(1500);
    const w = await welcome(p1);
    await p1.screenshot({ path: `${shots}/${tag}-c-reload-ticked.png` });
    say("c: after Don't show this again a reload shows no plate", !w.shown && w.kept === "1", "no plate, the key is kept", JSON.stringify(w));
  });
  await one.context.close();

  // ── d: unticked ──
  const two = await open();
  const p2 = two.page;
  await step("d: unticked, it comes back", async () => {
    await p2.waitForFunction(() => { const w = document.getElementById("welcome"); return !!w && !w.hidden; }, null, { timeout: 15_000 });
    const s = await tapOpen(p2);
    if (!s) throw new Error("no tap opened the Add menu");
    const w = await welcome(p2);
    say("d: a tap dismisses the plate with the box unticked and keeps nothing", s.wasShown && !w.shown && w.kept === null && s.st.menu === "presets", "gone, nothing kept, Add open", `${s.wasShown} ${JSON.stringify(w)} ${s.st.menu}`);
    await clear(p2);
    await load(p2, true);
    await p2.waitForFunction(() => { const w = document.getElementById("welcome"); return !!w && !w.hidden; }, null, { timeout: 15_000 }).catch(() => undefined);
    const again = await welcome(p2);
    await p2.screenshot({ path: `${shots}/${tag}-d-reload-unticked.png` });
    say("d: after a reload with the box unticked the plate is back", again.shown && again.box === false, "the plate is up again, unticked", JSON.stringify(again));
  });
  await two.context.close();

  // ── e: the × ──
  const three = await open();
  const p3 = three.page;
  await step("e: closed by its ×, a tap opens Add at the point", async () => {
    await p3.waitForFunction(() => { const w = document.getElementById("welcome"); return !!w && !w.hidden; }, null, { timeout: 15_000 });
    const box = await p3.locator("#welcome-close").boundingBox();
    if (phone) await p3.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2); else await p3.locator("#welcome-close").click();
    await p3.waitForTimeout(500);
    const w = await welcome(p3);
    say("e: the × closes the plate", !w.shown && w.kept === null && (await addState(p3)).menu === null, "gone, nothing kept, no menu opened", JSON.stringify(w));
    const s = await tapOpen(p3);
    if (!s) throw new Error("no tap opened the Add menu after the ×");
    await p3.screenshot({ path: `${shots}/${tag}-e-close-then-tap.png` });
    say("e: after the ×, a map tap opens Add at the point", s.st.menu === "presets" && s.st.atPoint && !!s.st.plate && s.st.spot, `Add opened at (${s.sx},${s.sy}) as ${JSON.stringify(s.st.plate)}`, JSON.stringify(s.st));
    await clear(p3);
  });
  await three.context.close();
} finally {
  await browser.close().catch(() => undefined);
}
say("no page or console errors", errors.length === 0, "none", errors.slice(0, 4).join(" | "));
const failed = [...verdicts].filter(([, ok]) => !ok).map(([n]) => n);
console.log(failed.length ? `FAILED: ${failed.join("; ")}` : `ALL ${verdicts.size} VERDICTS PASS (${tag})`);
process.exit(failed.length ? 1 : 0);
