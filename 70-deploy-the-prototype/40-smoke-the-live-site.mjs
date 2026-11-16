// node 70-deploy-the-prototype/40-smoke-the-live-site.mjs [--url https://sphericalharmonics.org/exit12n/] [--out shots/live.png]
// Smoke the published prototype: open it headlessly (software WebGL), wait for the terrain and the
// structures, place nothing, ask the API the page calls for its health from inside the page (so CORS
// is part of the check), and screenshot the ramp. Exits 1 on any page error or a failed check.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { chromium } from "playwright";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const url = new URL(opt("--url", "https://sphericalharmonics.org/exit12n/"));
url.searchParams.set("view", "ramp");
const out = opt("--out", "shots/live.png");
mkdirSync(dirname(out), { recursive: true });

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
let ok = true;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } }); // not a first visit: the name plate's question (20/80) is check 42's
  const errors = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  // The API's address is baked into the bundle; the page's first call to it says where it is.
  let api = null;
  page.on("request", (r) => { const m = r.url().match(/^(.*\/api)\/submissions$/); if (m && !api) api = m[1]; });

  const t0 = Date.now();
  await page.goto(url.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => window.exit12n?.state?.terrainLoaded === true || !!window.exit12n?.state?.error, null, { timeout: 180_000 });
  const groundS = ((Date.now() - t0) / 1000).toFixed(1);
  await page.waitForFunction(() => window.exit12n?.state?.structuresLoaded === true || !!window.exit12n?.state?.error, null, { timeout: 180_000 });
  const allS = ((Date.now() - t0) / 1000).toFixed(1);
  const stateError = await page.evaluate(() => window.exit12n?.state?.error ?? null);
  console.log(stateError ? `Terrain: FAIL (${stateError})` : `Terrain: PASS (ground at ${groundS} s, structures at ${allS} s, headless software WebGL)`);
  ok &&= !stateError;

  if (!api) { console.log("API: FAIL (the page never asked for its submissions)"); ok = false; }
  else {
    const health = await page.evaluate(async (a) => {
      try { const r = await fetch(`${a}/health`); return { status: r.status, body: await r.text() }; } catch (e) { return { status: 0, body: String(e) }; }
    }, api);
    const good = health.status === 200 && /"store":"postgres"/.test(health.body);
    console.log(`${good ? "API: PASS" : "API: FAIL"} (${api}/health from the page: ${health.status} ${health.body.slice(0, 120)})`);
    ok &&= good;
    // The live channel, opened from the page so the API's origin check is part of it; a second socket
    // (the page's own is the first), closed at once, so it shows as a passer-by for a moment at most.
    const live = await page.evaluate((a) => new Promise((done) => {
      const u = new URL(`${a}/live`); u.protocol = u.protocol === "https:" ? "wss:" : "ws:"; u.searchParams.set("name", "smoke");
      const ws = new WebSocket(u);
      const t = setTimeout(() => { ws.close(); done({ open: false, why: "no open in 15 s" }); }, 15_000);
      ws.onopen = () => { clearTimeout(t); ws.close(1000); done({ open: true, url: u.toString() }); };
      ws.onclose = (e) => { clearTimeout(t); done({ open: false, why: `closed ${e.code}` }); };
    }), api);
    console.log(live.open ? `Live channel: PASS (${live.url} opened)` : `Live channel: FAIL (${live.why})`);
    ok &&= live.open;
  }

  await page.waitForTimeout(1500);
  // Evidence, not a check: software WebGL on a CI runner can take over 30 s to give a frame.
  await page.screenshot({ path: out, timeout: 120_000 })
    .then(() => console.log(`screenshot: ${out}`))
    .catch((e) => console.log(`screenshot: none (${e.message.split("\n")[0]})`));
  if (errors.length) { console.log(`page errors: FAIL\n  ${errors.join("\n  ")}`); ok = false; }
  else console.log("page errors: none");
} finally {
  await browser.close();
}
console.log(ok ? "Live site: PASS" : "Live site: FAIL");
process.exit(ok ? 0 : 1);
