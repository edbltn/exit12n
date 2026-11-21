// node check-it-works/45-open-while-the-api-sleeps.mjs --url http://localhost:<your build>/ [--device "iPhone 15"] [--gl metal|swiftshader] [--shots dir]
// The votes API scales to zero: the first visitor after a quiet spell waits several seconds for its first answer. The
// map must not wait with them (the review of 2026-11-16: the reveal was held for the controls, the controls wait for
// the API, so a cold start left the page blank up to the 10 s cap and then said "Part of the map is still loading…"
// over a finished map). Headless Chromium on a phone profile, for whichever area's page --url names. The page is opened
// twice: once as it is, then with every request to the votes API held back until 2.5 s after the map has shown (an API
// that is waking up). It draws nothing and votes for nothing. A fresh browser saves the name it goes by (PUT /api/me): on a
// site that is not this Mac's that save is answered here and never reaches the API, as in 42, so nothing is left there.
//   Map first: with the API asleep the map shows about when it does with the API awake (within 2 s of it), not at the cap.
//   The line: while the API sleeps the line under the bar says "Connecting to the votes API…", and never that part of
//     the map is still loading or did not load.
//   Controls join: once the API answers, the tools, Add and the microphone come in, and the line goes.
//   Nothing moves: what was on screen before they joined (the top bar's and the bottom bar's own) is where it was.
//   Errors: no page error.
// Run it under the machine-wide lock: lockf -k -t 1200 /tmp/exit12n-headless.lock node check-it-works/45-open-while-the-api-sleeps.mjs --url …
import { chromium, devices } from "playwright";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const shots = opt("--shots", opt("--out", "shots/45-open-while-the-api-sleeps.png").replace(/\.png$/, ""));
mkdirSync(shots, { recursive: true });
const base = new URL(opt("--url", "http://localhost:5173/"));
const device = opt("--device", "iPhone 15");
const gl = opt("--gl", "swiftshader"); // metal: this Mac's GPU, still headless
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];
/** How long the API goes on sleeping after the map has shown: 2.5 s, or 0.3 s on a machine where the map itself takes over 5 s
 *  (the page gives up on the API's first answer after 8 s and goes on without it, which is another path than this check's). */
const asleepAfter = (mapShowsAt) => (mapShowsAt < 5000 ? 2500 : 300);
/** Past this the map shows too late on this machine for the API to be held until after it within those 8 s: the check cannot judge. */
const TOO_SLOW_MS = 7200;
/** How much later than with the API awake the map may show (the two loads are never the same to the millisecond). */
const SLACK_MS = 2000;
const CONNECTING = "Connecting to the votes API…";

const t0 = Date.now();
const log = (m) => console.log(`[${Math.round((Date.now() - t0) / 1000)} s] ${m}`);
log(`started ${new Date().toISOString()} (waiting here means another check holds the machine lock)`);
setTimeout(() => { console.log("watchdog: 6 minutes, stopping"); process.exit(3); }, 6 * 60_000).unref();
const browser = await chromium.launch({ headless: true, args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
let failed = 0;
const say = (name, ok, detail) => { if (!ok) failed++; console.log(`${name}: ${ok ? "PASS" : "FAIL"} (${detail})`); };
const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;
const isApi = (url) => new URL(url).pathname.startsWith("/api/");
/** A site that is not on this Mac is a live one: nothing may stay there (see 42). */
const live = !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(base.hostname);
let namesKeptOff = 0;

/** What the page shows over time, written down by the page itself every 50 ms: when the map showed, each line under the bar. */
const WATCH = () => {
  const seen = window.__seen = { shownAt: null, toolsAt: null, lines: [] };
  setInterval(() => {
    const now = Math.round(performance.now());
    if (seen.shownAt === null && document.body?.dataset.map === "shown") seen.shownAt = now;
    if (seen.toolsAt === null && window.exit12n?.tools) seen.toolsAt = now;
    const el = document.getElementById("status");
    const text = el && !el.hidden && getComputedStyle(el).display !== "none" ? (el.textContent ?? "").trim() : "";
    if (!seen.lines.length || seen.lines.at(-1).text !== text) seen.lines.push({ at: now, text });
  }, 50);
};
/** Where every control now on screen is (the top bar's and the bottom bar's buttons, the bars themselves). */
const RECTS = () => {
  const out = {};
  for (const el of document.querySelectorAll("#toolbar, #toolbar button, #toolbar .logo, #dock, #dock button, #zoom button")) {
    const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    if (!r.width || !r.height || s.visibility === "hidden" || s.display === "none" || el.closest("[hidden]")) continue;
    const key = el.id || `${el.parentElement?.id ?? ""}>${el.className || el.tagName}:${el.textContent?.trim().slice(0, 12) ?? ""}`;
    out[key] = [r.left, r.top, r.width, r.height].map((v) => Math.round(v)).join(",");
  }
  return out;
};

async function open(asleep) {
  const context = await browser.newContext({ ...devices[device], deviceScaleFactor: 1 });
  let wake = () => {}, held = 0;
  const awake = new Promise((r) => { wake = r; });
  if (asleep || live) await context.route(isApi, async (route) => {
    const req = route.request(), origin = req.headers().origin;
    if (asleep) { held++; await awake; }
    if (live && req.method() === "PUT" && new URL(req.url()).pathname.endsWith("/api/me")) {
      namesKeptOff++;
      let name = ""; try { name = req.postDataJSON()?.name ?? ""; } catch { /* no body */ }
      await route.fulfill({ status: 200, contentType: "application/json", headers: origin ? { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" } : {}, body: JSON.stringify({ name, signedIn: false }) }).catch(() => {});
      return;
    }
    await route.continue().catch(() => {});
  });
  // not a first visit, so the name question (asked once the map has loaded, where the area asks) is not part of this
  await context.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); localStorage.setItem("exit12n.camera-tip.dismissed", "1"); } catch { /* storage off */ } });
  // the sign-in prompt (under the bar on every signed-out load where accounts are on; check 89 reads it) is put away as it appears
  await context.addInitScript(() => { new MutationObserver(() => document.getElementById("prompt-not-now")?.click()).observe(document, { childList: true, subtree: true }); });
  await context.addInitScript(WATCH);
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(`${asleep ? "asleep" : "awake"}: ${e.message}`));
  await page.goto(base.toString(), { waitUntil: "load" });
  return { context, page, wake: () => wake(), held: () => held };
}

try {
  // 1. the API awake: when the map shows
  const a = await open(false);
  await a.page.waitForFunction(() => window.__seen?.shownAt !== null && window.__seen?.toolsAt !== null, null, { timeout: 120_000 });
  const awake = await a.page.evaluate(() => window.__seen);
  log(`API awake: the map shows at ${secs(awake.shownAt)}, the tools are in at ${secs(awake.toolsAt)}`);
  await a.context.close();
  if (awake.shownAt > TOO_SLOW_MS) {
    console.log(`NOT JUDGED: on this machine the map itself takes ${secs(awake.shownAt)} to show (software rendering, or a busy Mac); run with --gl metal`);
    await browser.close();
    process.exit(0);
  }
  const ASLEEP_AFTER_MS = asleepAfter(awake.shownAt);

  // 2. the API asleep until 2.5 s after the map has shown
  const b = await open(true);
  await b.page.waitForFunction(() => window.__seen?.shownAt !== null, null, { timeout: 120_000 });
  await b.page.waitForTimeout(ASLEEP_AFTER_MS);
  const during = await b.page.evaluate((rects) => ({ seen: JSON.parse(JSON.stringify(window.__seen)), tools: !!window.exit12n?.tools, now: Math.round(performance.now()), rects: (0, eval)(`(${rects})`)() }), RECTS.toString());
  await b.page.screenshot({ path: `${shots}/1-the-api-asleep.png` });
  log(`API asleep: the map shows at ${secs(during.seen.shownAt)} with ${b.held()} request(s) to the API held; it wakes at ${secs(during.now)}`);
  b.wake();
  const joined = await b.page.waitForFunction(() => !!window.exit12n?.tools && !!document.getElementById("tool-add") && !!document.getElementById("voice-mic"), null, { timeout: 60_000 }).then(() => true, () => false);
  // the line goes once the API has answered (a line the page has reason to leave, such as an API that never answered, is said in the verdict)
  await b.page.waitForFunction((c) => { const el = document.getElementById("status"); return !el || el.hidden || (el.textContent ?? "").trim() !== c; }, CONNECTING, { timeout: 20_000 }).catch(() => {});
  await b.page.waitForTimeout(1500);
  const after = await b.page.evaluate((rects) => ({ seen: JSON.parse(JSON.stringify(window.__seen)), now: Math.round(performance.now()), rects: (0, eval)(`(${rects})`)(), dock: [...document.querySelectorAll("#dock button")].filter((e) => e.getBoundingClientRect().width > 0).map((e) => e.id || e.textContent.trim()) }), RECTS.toString());
  await b.page.screenshot({ path: `${shots}/2-the-api-awake.png` });

  say("Map first", during.seen.shownAt <= awake.shownAt + SLACK_MS && b.held() > 0 && !during.tools,
    `with the API asleep the map shows at ${secs(during.seen.shownAt)}; awake, at ${secs(awake.shownAt)}; ${b.held()} request(s) held, the tools ${during.tools ? "already in" : "not in yet"}`);
  // the line as it stands when the API wakes, 2.5 s after the map showed (it was first said 1.5 s after the page opened, which may be before the map)
  const asleepLine = during.seen.lines.at(-1)?.text ?? "";
  const every = after.seen.lines.map((l) => l.text);
  const wrong = every.filter((t) => /Part of the map|did not load/.test(t));
  say("The line", asleepLine === CONNECTING && wrong.length === 0,
    `with the map shown and the API still asleep the line says ${JSON.stringify(asleepLine)}${wrong.length ? `; it also said ${JSON.stringify(wrong)}` : "; it never said that part of the map is missing"}`);
  const last = every.at(-1);
  say("Controls join", joined && last !== CONNECTING && !/Part of the map|did not load|not reachable|Can't reach the server/.test(last),
    `${joined ? `the tools are in ${secs(after.seen.toolsAt - during.now)} after the API wakes` : "the tools, Add or the microphone did not come in"}; the bottom bar holds ${JSON.stringify(after.dock)}; the line ends as ${JSON.stringify(last)}`);
  const moved = Object.keys(during.rects).filter((k) => after.rects[k] !== during.rects[k]).map((k) => `${k}: ${during.rects[k]} → ${after.rects[k] ?? "gone"}`);
  say("Nothing moves", moved.length === 0, moved.length ? moved.join("; ") : `${Object.keys(during.rects).length} control(s) on screen before the API woke, each where it was after (${Object.keys(during.rects).join(", ")})`);
  await b.context.close();
  if (live) say("Nothing left on the live site", true, `${namesKeptOff} name save(s) answered here, none sent to the API; nothing else is written`);
  say("No page errors", errors.length === 0, errors.length ? errors.slice(0, 3).join(" | ") : "none");
} catch (e) {
  say("Open while the API sleeps", false, `stopped: ${String(e?.message ?? e).split("\n")[0].slice(0, 300)}`);
} finally {
  await browser.close();
}
console.log(failed ? `\nOpen while the API sleeps: FAIL (${failed})` : "\nOpen while the API sleeps: PASS");
process.exit(failed ? 1 : 0);
