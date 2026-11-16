// node check-it-works/80-see-every-thing-placed.mjs --url http://localhost:<your vite or build>/ --api http://127.0.0.1:<your api>/api [--gl metal|swiftshader] [--out shots/m80-placed.png] [--allow-shared]
// Everything the Add menu can place shows (Eric, 2026-11-16: a drinking fountain he placed "is not visible on the map"). On a
// phone profile (iPhone 15), one of every type the area's Add list offers (the area's own list; for Exit 12N the first --max,
// 12 by default) is placed in a row by the tools' handle; each must stand on the map as an object (a mesh with vertices, a box
// of a plausible size at the type's own width) and, seen from the 140 m the app comes in to after placing and from the first
// view, carry a pin; close up (6 m) the object is plain and the pin gone. A fountain, a bench, a bike rack are placed at their
// own size, not the 40 m of Eric's. Deletes what it drew in a `finally`; refuses the shared API (:5112) unless --allow-shared.
import { chromium, devices } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const out = opt("--out", "shots/m80-placed.png");
mkdirSync(dirname(out), { recursive: true });
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("tip", "0");
const api = opt("--api", null);
const max = Number(opt("--max", "12"));
const verdicts = [];
const say = (name, ok, detail) => { verdicts.push(ok); console.log(`${name}: ${ok ? "PASS" : "FAIL"} (${detail})`); };
console.log(`${new Date().toISOString()} check 80 starts`);
if (!api) { console.log("--api is needed (the votes API this page talks to), to delete what the check draws"); process.exit(2); }
if ((new URL(api).port === "5112" || url.port === "5173") && !args.includes("--allow-shared")) { console.log("refusing the shared stack: pass your own --url and --api, or --allow-shared"); process.exit(2); }

const gl = opt("--gl", "swiftshader");
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];
const browser = await chromium.launch({ headless: true, args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
const made = [];
let me = null;
try {
  const ctx = await browser.newContext({ ...devices["iPhone 15"], deviceScaleFactor: 1, hasTouch: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.name", "Placed check"); } catch { /* storage off */ } });
  await page.goto(url.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
  await page.waitForTimeout(12_000);
  const skip = page.locator("#name-skip");
  if (await skip.isVisible().catch(() => false)) await skip.tap();
  const area = (await page.evaluate(() => document.body.dataset.area)) || "exit12n";
  me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
  const fixture = JSON.parse(readFileSync(new URL("../65-speak-to-the-map/choices-by-area.json", import.meta.url), "utf8"));
  const wanted = fixture[area === "exit12n" ? "exit12n" : area].types.map((t) => t.id).slice(0, area === "exit12n" ? max : 99);
  const at = await page.evaluate(() => window.exit12n.rig.state().focus);
  const rows = await page.evaluate(async ([ids, at]) => {
    const { tools, grid } = window.exit12n;
    const out = [];
    for (let i = 0; i < ids.length; i++) {
      tools.select(null); tools.setMode("place"); await tools.setStyle({ typeId: ids[i] });
      const s = await tools.placeDot(grid.local.toLatLon(at[0] + (i - ids.length / 2) * 40, at[1]));
      out.push({ id: s.id, typeId: s.typeId, widthM: s.widthM, x: s.coords[0][0], y: s.coords[0][1] });
    }
    tools.setMode("select"); tools.select(null);
    await tools.modelsSettled();
    return out;
  }, [wanted, at]);
  for (const r of rows) made.push(r.id);
  await page.waitForTimeout(1500);

  const look = async (distance, focusOf) => {
    await page.evaluate(([f, d]) => window.exit12n.rig.goTo({ x: f[0], y: f[1], headingDeg: window.exit12n.rig.state().heading, distance: d }, false), [focusOf, distance]);
    await page.waitForTimeout(2500);
  };
  // drawn: an object stands for each, at the type's own width
  const drawn = await page.evaluate((ids) => ids.map((id) => window.exit12n.tools.drawn(id)), rows.map((r) => r.id));
  const bad = rows.map((r, i) => ({ r, d: drawn[i] })).filter(({ r, d }) => !d || d.meshes < 1 || d.vertices < 12 || Math.max(...d.sizeM) < 0.25 || Math.max(d.sizeM[0], d.sizeM[2]) > Math.max(r.widthM * 3.5, 6));
  say("Each type stands on the map as an object", bad.length === 0, `${rows.length} types placed${bad.length ? `; nothing or the wrong size: ${bad.map(({ r, d }) => `${r.typeId} ${d ? d.sizeM.map((v) => v.toFixed(1)).join("×") : "none"}`).join(", ")}` : ", each with meshes and a box of its own size"}`);
  const small = rows.filter((r) => ["drinking-fountain", "add-bench", "add-bike-parking", "litter-and-recycling-bins", "wayfinding-sign"].includes(r.typeId));
  say("The small things are placed at their own size", small.every((r) => r.widthM <= 2.5), small.map((r) => `${r.typeId} ${r.widthM} m`).join(", "));
  // pinned from the 140 m the app comes in to after placing, and from the first view
  const mid = rows[Math.floor(rows.length / 2)];
  await look(140, [mid.x, mid.y]);
  const near140 = await page.evaluate(() => window.exit12n.tools.pinned().map((p) => p.id));
  const smallIds = small.map((r) => r.id);
  const seen140 = smallIds.filter((id) => near140.includes(id));
  const onScreen = await page.evaluate(() => [...document.querySelectorAll(".object-pin")].filter((e) => { const b = e.getBoundingClientRect(); return getComputedStyle(e).display !== "none" && b.width >= 28 && b.right > 0 && b.bottom > 0 && b.left < innerWidth && b.top < innerHeight; }).length);
  await page.screenshot({ path: out });
  console.log(`shot: ${out}`);
  say("A pin over each small thing from 140 m", seen140.length === smallIds.length && onScreen >= 1, `${seen140.length} of ${smallIds.length} small things pinned, ${onScreen} pins in view, each at least 28 px`);
  await look(650, [mid.x, mid.y]);
  const first = await page.evaluate(() => window.exit12n.tools.pinned().map((p) => p.id));
  say("Still findable from the first view", rows.every((r) => first.includes(r.id)), `${first.filter((id) => rows.some((r) => r.id === id)).length} of ${rows.length} pinned at 650 m`);
  const fountain = rows.find((r) => r.typeId === "drinking-fountain") ?? rows[0];
  await look(6, [fountain.x, fountain.y]);
  const close = await page.evaluate(() => window.exit12n.tools.pinned().map((p) => p.id));
  say("Close up the object is plain and its pin gone", !close.includes(fountain.id), `${fountain.typeId} at 6 m: ${close.includes(fountain.id) ? "still pinned" : "no pin"}`);
  // a tap on a pin selects its drawing
  await look(140, [fountain.x, fountain.y]);
  await page.evaluate(() => window.exit12n.tools.select(null));
  // a pin a finger can reach: on the screen, with nothing over it
  const spot = await page.evaluate(() => {
    for (const e of document.querySelectorAll(".object-pin")) {
      const b = e.getBoundingClientRect();
      if (getComputedStyle(e).display === "none" || b.width < 28 || b.left < 0 || b.right > innerWidth || b.top < 90 || b.bottom > innerHeight - 90) continue;
      const x = b.left + b.width / 2, y = b.top + b.height / 2;
      if (document.elementFromPoint(x, y) === e || e.contains(document.elementFromPoint(x, y))) return { x, y };
    }
    return null;
  });
  const shownPins = await page.locator(".object-pin:visible").count();
  if (spot) await page.touchscreen.tap(spot.x, spot.y);
  await page.waitForTimeout(800);
  const picked = await page.evaluate(() => window.exit12n.tools.selected()?.id ?? null);
  say("A tap on a pin selects its drawing", !!spot && picked !== null && rows.some((r) => r.id === picked), `${shownPins} pins shown; selected ${picked ? rows.find((r) => r.id === picked)?.typeId : "nothing"}`);
  // resize squares (Eric, 2026-11-16: far too big): none on a fixed-size object, a fingertip's on one that is sized by hand
  const squares = () => page.evaluate(() => [...document.querySelectorAll(".handle")].map((e) => ({ kind: [...e.classList].find((c) => c.startsWith("handle-")), px: Math.round(e.getBoundingClientRect().width), face: Math.round((e.firstElementChild ?? e).getBoundingClientRect().width) })));
  const fixedRow = rows.find((r) => r.typeId === "drinking-fountain") ?? rows[0];
  await look(40, [fixedRow.x, fixedRow.y]);
  await page.evaluate((id) => window.exit12n.tools.select(id), fixedRow.id);
  await page.waitForTimeout(1200);
  const onFixed = await squares();
  say("No resize squares on a fixed-size object", onFixed.filter((h) => /corner|edge|rotate/.test(h.kind)).length === 0, `${fixedRow.typeId} selected: ${onFixed.length} handles`);
  const sized = await page.evaluate(async (at) => {
    const { tools, grid } = window.exit12n;
    tools.select(null); tools.setMode("place"); await tools.setStyle({ typeId: "playground" });
    const s = await tools.placeDot(grid.local.toLatLon(at[0], at[1] + 120));
    tools.setMode("select"); tools.select(s.id); await tools.modelsSettled();
    return { id: s.id, x: s.coords[0][0], y: s.coords[0][1], w: s.widthM };
  }, at);
  made.push(sized.id);
  await look(60, [sized.x, sized.y]);
  await page.waitForTimeout(1200);
  const onSized = (await squares()).filter((h) => /corner|edge|rotate/.test(h.kind));
  say("Small squares on one sized by hand (one corner on a box that is small on the screen, four and a stem on a big one)", onSized.length >= 1 && onSized.length <= 5 && onSized.every((h) => h.kind !== "handle-edge" && h.px <= 40 && h.px >= 20), `playground ${sized.w} m selected: ${onSized.map((h) => `${h.kind.replace("handle-", "")} ${h.px} px`).join(", ")}`);
  await page.screenshot({ path: out.replace(/\.png$/, "-squares.png") });
  // going to a small object (a link, a row of Top proposals, a voice line) stands back to show where it is (2026-11-16, note 3: the view
  // fitted to 1.6 m stood inside the crowns): the camera is at least 130 m out, the pin is on the screen, the card is open
  await page.evaluate(() => window.exit12n.tools.select(null));
  await page.evaluate(() => window.exit12n.rig.goTo({ ...window.exit12n.rig.state(), x: window.exit12n.rig.state().focus[0] + 300, y: window.exit12n.rig.state().focus[1], distance: 400 }, false));
  await page.waitForTimeout(1500);
  await page.evaluate((id) => window.exit12n.visits.visit(id), fixedRow.id);
  await page.waitForFunction((id) => window.exit12n.tools.selected()?.id === id, fixedRow.id, { timeout: 30_000 }).catch(() => {});
  await page.waitForTimeout(4000);
  const visit = await page.evaluate(() => ({ d: window.exit12n.rig.state().distance, sel: window.exit12n.tools.selected()?.typeId ?? null, pins: [...document.querySelectorAll(".object-pin")].filter((e) => { const b = e.getBoundingClientRect(); return getComputedStyle(e).display !== "none" && b.width >= 28 && b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight; }).length }));
  await page.screenshot({ path: out.replace(/\.png$/, "-visit.png") });
  say("Going to a small object stands back and the pin marks it", visit.d >= 130 && visit.sel === fixedRow.typeId && visit.pins >= 1, `the camera ${Math.round(visit.d)} m out, ${visit.sel} selected, ${visit.pins} pin(s) on the screen`);
  say("No page errors", errors.length === 0, errors.length ? errors.slice(0, 3).join(" | ") : "none");
} catch (e) {
  say("See every thing placed", false, `stopped: ${String(e?.message ?? e).slice(0, 300)}`);
} finally {
  for (const id of made) {
    const status = await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": me ?? "" } }).then((r) => r.status, () => 0);
    if (status >= 300) console.log(`cleanup: DELETE ${id} answered ${status}`);
  }
  await browser.close();
}
process.exitCode = verdicts.every(Boolean) && verdicts.length ? 0 : 1;
