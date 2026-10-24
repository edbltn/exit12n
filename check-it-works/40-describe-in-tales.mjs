// node check-it-works/40-describe-in-tales.mjs [--out shots/m6-tales-room.png]
// Needs the app (:5173), the API (:5112) and the fake Tales room (:5151).
// Selects the top hotspot, opens its Tales link, checks the room shows the
// stats lines, types a description, finishes, and checks it came back.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const out = opt("--out", "shots/m6-tales-room.png");
mkdirSync(dirname(out), { recursive: true });
const url = new URL(opt("--url", "http://localhost:5173/")); url.searchParams.set("view", "viaduct"); url.searchParams.set("nowindow", "1");

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errors.push(`console: ${m.text().slice(0, 300)}`); });
await page.goto(url.toString(), { waitUntil: "load" });
await page.waitForFunction(() => !!window.exit12n?.describer && !!window.exit12n?.hotspots?.result && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });

const opened = await page.evaluate(async () => {
  const { hotspots, describer } = window.exit12n;
  const top = hotspots.result.hotspots[0];
  hotspots.select(top.id);
  const row = await describer.open(top, hotspots.selected.summary);
  return { hotspotId: top.id, turn: row.turn, name: row.name, url: row.room_url, prompt: row.prompt };
});
console.log(`room link for ${opened.hotspotId} (turn ${opened.turn}): ${opened.url.slice(0, 80)}…`);
if (!opened.url.startsWith("http://localhost:5151/")) { console.log("FAIL: link is not local"); process.exit(1); }

const room = await browser.newPage({ viewport: { width: 900, height: 700 } });
await room.goto(opened.url, { waitUntil: "load" });
const promptShown = await room.locator("#prompt").innerText();
const nameShown = await room.locator("h1").innerText();
await room.screenshot({ path: out });
console.log(`screenshot (room, before finishing): ${out}`);
await room.fill("textarea[name=description]", "Benches and trees where the ramp meets Riverside Drive: a shaded place to sit above the parkway, with the bike lane from 12th Avenue passing it.");
await room.click("button");
await room.waitForSelector(".done");
const roomAfter = out.replace(/\.png$/, "-finished.png");
await room.screenshot({ path: roomAfter });
console.log(`screenshot (room, finished): ${roomAfter}`);

// Back in the app: re-select the hotspot and read the description from the API.
const back = await page.evaluate(async (id) => {
  const { hotspots, describer } = window.exit12n;
  hotspots.select(null); hotspots.select(id);
  const row = await describer.current(id);
  await new Promise((r) => setTimeout(r, 500));
  return { description: row?.description, panel: document.querySelector("#describe-slot")?.innerText.slice(0, 300) };
}, opened.hotspotId);
await page.waitForTimeout(800);
const appShot = out.replace(/\.png$/, "-app.png");
await page.screenshot({ path: appShot });
console.log(`screenshot (app with description): ${appShot}`);
console.log(JSON.stringify({ name: nameShown, promptShown, description: back.description, panel: back.panel }, null, 1));
const ok = nameShown === opened.name && promptShown.includes("voted on this") && promptShown.includes("drawings in this area") && (back.description ?? "").startsWith("Benches and trees") && (back.panel ?? "").includes("Benches and trees");
console.log(ok ? "M6 checks: PASS" : "M6 checks: FAIL");
if (errors.length) console.log("page errors:\n  " + errors.join("\n  "));
await browser.close();
process.exit(ok && errors.length === 0 ? 0 : 1);
