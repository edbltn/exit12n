// node check-it-works/81-redraw-after-a-lost-context.mjs --url http://127.0.0.1:<port>/ [--shots <folder>]
// The map draws again, by itself, after the browser takes its graphics context away and gives it back. Run under the
// shared browser lock:
//   lockf -k -t 1200 /tmp/exit12n-headless.lock node --import ./check-it-works/03-use-the-gpu.mjs check-it-works/81-redraw-after-a-lost-context.mjs --url …
// A phone takes the context from a page left in the background. three.js builds its state again when the context
// comes back, but the map draws only when a frame is asked for, and nothing asked: it stayed blank until it was touched.
// Here the context is lost and restored through WEBGL_lose_context, and nothing is touched. The page must:
//   1. draw at least one frame after the context is back (the page's own frame count goes up);
//   2. show the map again: the picture of the middle of the screen is no longer the blank one of the lost context;
//   3. raise no page error.
// Read-only: nothing is placed and nothing is voted on.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const url = opt("--url", null), shots = opt("--shots", null);
if (!url) { console.error("usage: 81-redraw-after-a-lost-context.mjs --url <the page> [--shots folder]"); process.exit(2); }
if (shots) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const verdicts = [];
const say = (ok, what) => { verdicts.push(ok); console.log(`${ok ? "ok  " : "FAIL"} ${what}`); };
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  await page.goto(url, { waitUntil: "load" });
  await page.waitForFunction(() => window.exit12n?.state?.phase === "ready", null, { timeout: 90_000 });
  await page.waitForTimeout(2500); // the camera has come to rest and the last frames are drawn
  const middle = { x: 440, y: 250, width: 400, height: 300 }; // the map, clear of the bar and the window
  const frames = () => page.evaluate(() => window.exit12n?.frameStats?.frames ?? null);
  const picture = async (name) => (await page.screenshot({ clip: middle, ...(shots ? { path: join(shots, `81-${name}.png`) } : {}) })).length;
  const before = { frames: await frames(), bytes: await picture("before") };
  const lost = await page.evaluate(() => {
    const canvas = document.querySelector("#scene canvas");
    const gl = canvas?.getContext("webgl2") ?? canvas?.getContext("webgl");
    const ext = gl?.getExtension("WEBGL_lose_context");
    if (!ext) return false;
    window.__loseContext = ext;
    ext.loseContext();
    return true;
  });
  say(lost, "the browser can take the context away here (WEBGL_lose_context)");
  await page.waitForTimeout(700);
  const gone = { frames: await frames(), bytes: await picture("lost") };
  await page.evaluate(() => window.__loseContext.restoreContext());
  await page.waitForTimeout(2500); // nothing is touched
  const back = { frames: await frames(), bytes: await picture("back") };
  console.log(`     frames drawn: ${before.frames} before, ${gone.frames} while lost, ${back.frames} after it came back; picture of the middle: ${before.bytes} bytes before, ${gone.bytes} lost, ${back.bytes} back`);
  say(gone.bytes < before.bytes * 0.5, `while the context is lost the middle of the screen is blank (${gone.bytes} bytes against ${before.bytes})`);
  say(back.frames !== null && back.frames > gone.frames, `a frame was drawn after the context came back, with nothing touched (${gone.frames} to ${back.frames})`);
  say(back.bytes > before.bytes * 0.7, `the map shows again (${back.bytes} bytes against ${before.bytes} before)`);
  say(errors.length === 0, `no page error (${JSON.stringify(errors)})`);
  await context.close();
} finally { await browser.close(); }
const failed = verdicts.filter((v) => !v).length;
console.log(failed ? `${failed} of ${verdicts.length} FAILED` : `all ${verdicts.length} passed`);
process.exit(failed ? 1 : 0);
