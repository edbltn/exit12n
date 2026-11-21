// node check-it-works/10-shoot-the-ground.mjs [--view default|overview|top|ramp|viaduct|park|campus] [--out file.png] [--url http://localhost:5173/]
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const url = new URL(opt("--url", "http://localhost:5173/"));
const view = opt("--view", "default");
url.searchParams.set("view", view);
// `--google` is a no-op: Google's 3D tiles were removed from the viewer (2026-10-24); the flag is still accepted.
if (flag("--google")) console.log("--google: no Google layer any more; shooting the board");
const out = opt("--out", `shots/${view}.png`);
mkdirSync(dirname(out), { recursive: true });

// Known spots: name, lat, lon (bare-earth DEM; the viaduct deck is not in it).
// USGS EPQS (independent point query, 2026-10-19): 3.73, 3.44, 9.08, 2.85 m for the first four.
const SPOTS = [
  ["exit 12N ramp (origin)", 40.81765, -73.961037],
  ["12th Ave under the Riverside Dr viaduct, W 125th", 40.81915, -73.95935],
  ["Broadway & W 125th", 40.81580, -73.95840],
  ["Riverside Dr & W 129th (bare earth, under the viaduct)", 40.82040, -73.95920],
  ["Riverside Dr bluff above the ramp", 40.81600, -73.96220],
  ["Tiemann Pl & Claremont Ave", 40.81590, -73.96020],
];

const browser = await chromium.launch({
  headless: true,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl", "--disable-gpu-sandbox"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
await page.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } }); // not a first visit: the name plate's question (20/80) is check 42's
// the sign-in prompt (under the bar on every signed-out load where accounts are on; check 89 reads it) is put away as it appears
await page.addInitScript(() => { new MutationObserver(() => document.getElementById("prompt-not-now")?.click()).observe(document, { childList: true, subtree: true }); });
const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => { if (m.type() === "error") errors.push(`console: ${m.text().slice(0, 300)}`); });
await page.goto(url.toString(), { waitUntil: "load" });
// The structures load after the ground (lazily); the evidence shot waits for both.
await page.waitForFunction(() => window.exit12n?.state?.terrainLoaded === true && (window.exit12n.state.structuresLoaded || !!window.exit12n.state.error), null, { timeout: 120_000 });
const err = await page.evaluate(() => window.exit12n?.state?.error);
if (err) errors.push(`state: ${err}`);
await page.waitForTimeout(1500);
await page.screenshot({ path: out });

const rows = await page.evaluate(async (spots) => {
  const g = window.exit12n;
  const rows = [];
  for (const [name, lat, lon] of spots) {
    let viewer = "n/a"; // a tile request can fail mid-load; the grid value is still reported
    try { viewer = +(await g.sampleHeight(lat, lon)).toFixed(2); } catch (e) { viewer = `n/a (${String(e?.message ?? e).slice(0, 40)})`; }
    rows.push({ name, lat, lon, grid: +g.grid.heightAt(lat, lon).toFixed(2), viewer });
  }
  return rows;
}, SPOTS);
console.log(`screenshot: ${out}`);
console.table(rows);
// The viewer samples the same grid the fetch step wrote: every spot within 1 cm of it.
const heightsOk = rows.every((r) => typeof r.viewer === "number" && Math.abs(r.viewer - r.grid) <= 0.01);
console.log(heightsOk ? `Heights table: PASS (${rows.length} spots, viewer = grid within 1 cm)` : "Heights table: FAIL");
if (errors.length) console.log("page errors:\n  " + errors.join("\n  "));
await browser.close();
process.exit(!heightsOk || errors.some((e) => !e.includes("favicon")) ? 1 : 0);
