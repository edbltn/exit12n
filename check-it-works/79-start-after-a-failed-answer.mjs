// node check-it-works/79-start-after-a-failed-answer.mjs --url http://127.0.0.1:<port>/ [--fail 1] [--shot <file.png>]
// The page starts although the API's first answer to its proposals fails. Run under the shared browser lock:
//   lockf -k -t 1200 /tmp/exit12n-headless.lock node --import ./check-it-works/03-use-the-gpu.mjs check-it-works/79-start-after-a-failed-answer.mjs --url …
// Production answered 500 to the first call after a quiet spell (a database connection that had died, 11/8 to 11/20), and
// a phone's connection drops for a moment as easily. The page asked for the proposals once: when that one answer was lost
// the whole start was lost ("Failed to start", no tools, no proposals, until a reload), although who-am-I had just answered.
// Here the browser itself answers the first --fail (1) GET /api/submissions with a 500, as that server did (no cross-origin
// headers, so a page on another origin sees the network fail), and lets every later one through. The page must:
//   1. reach "ready", never "failed", and never say "Failed to start" or that something did not go through;
//   2. have asked for the proposals again and hold what the API holds;
//   3. have its tools (Add is in the bar, the drawing tools answer).
// Read-only: nothing is placed and nothing is voted on.
import { chromium } from "playwright";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const url = opt("--url", null), fail = Number(opt("--fail", "1")), shot = opt("--shot", null);
if (!url) { console.error("usage: 79-start-after-a-failed-answer.mjs --url <the page> [--fail 1] [--shot file.png]"); process.exit(2); }

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const verdicts = [];
const say = (ok, what) => { verdicts.push(ok); console.log(`${ok ? "ok  " : "FAIL"} ${what}`); };
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors = [], lines = [];
  let asked = 0, failed = 0;
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  await page.route(/\/api\/submissions(\?.*)?$/, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    asked++;
    if (failed < fail) { failed++; return route.fulfill({ status: 500, contentType: "text/plain", body: "Internal Server Error" }); }
    return route.continue();
  });
  // every line the status line shows, from before the app starts
  await page.addInitScript(() => {
    window.__lines = [];
    const watch = () => {
      const el = document.getElementById("status");
      if (!el) return void setTimeout(watch, 20);
      new MutationObserver(() => { const t = el.textContent.trim(); if (t && window.__lines.at(-1) !== t) window.__lines.push(t); }).observe(el, { childList: true, subtree: true, characterData: true });
    };
    watch();
  });
  const t0 = Date.now();
  await page.goto(url, { waitUntil: "load" });
  const phase = await page.waitForFunction(() => { const p = window.exit12n?.state?.phase; return p === "ready" || p === "failed" ? p : null; }, null, { timeout: 90_000 }).then((h) => h.jsonValue(), (e) => `no end of the start in 90 s (${String(e).split("\n")[0]})`);
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  lines.push(...await page.evaluate(() => window.__lines ?? []));
  const state = await page.evaluate(() => ({ error: window.exit12n?.state?.error ?? null, tools: !!window.exit12n?.tools, held: window.exit12n?.tools?.submissions?.().length ?? null, add: !!document.getElementById("tool-add"), canvas: !!document.querySelector("#scene canvas") }));
  const askedByThePage = asked; // before this check's own read below
  // what the API holds, asked by the page's own origin rules (the same address the page used)
  const holds = await page.evaluate(async (first) => {
    const entry = performance.getEntriesByType("resource").map((e) => e.name).find((n) => /\/api\/submissions(\?.*)?$/.test(n));
    if (!entry) return null;
    void first;
    try { const r = await fetch(entry); return r.ok ? (await r.json()).length : `status ${r.status}`; } catch (e) { return String(e); }
  }, 0);
  say(failed === fail, `the first ${fail} GET /api/submissions answered 500 (${failed} did)`);
  say(phase === "ready", `the page reached "ready" (it reached ${JSON.stringify(phase)} after ${secs} s)`);
  const bad = lines.filter((l) => /failed to start|didn.t go through|can.t reach the server/i.test(l));
  say(bad.length === 0, `the status line never said the start failed (${bad.length ? JSON.stringify(bad) : `lines: ${JSON.stringify(lines)}`})`);
  say(!state.error, `no error is kept in the page's state (${JSON.stringify(state.error)})`);
  say(askedByThePage > fail, `the page asked for the proposals again after the failed answer (${askedByThePage} asked by the page)`);
  say(state.tools && state.add && state.canvas, `the tools are in: the drawing tools ${state.tools}, Add in the bar ${state.add}, the map's canvas ${state.canvas}`);
  say(typeof holds === "number" && state.held === holds, `the page holds what the API holds (${state.held} of ${holds})`);
  say(errors.length === 0, `no page error (${JSON.stringify(errors)})`);
  if (shot) await page.screenshot({ path: shot });
  await context.close();
} finally { await browser.close(); }
const failedCount = verdicts.filter((v) => !v).length;
console.log(failedCount ? `${failedCount} of ${verdicts.length} FAILED` : `all ${verdicts.length} passed`);
process.exit(failedCount ? 1 : 0);
