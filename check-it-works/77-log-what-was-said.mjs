// node check-it-works/77-log-what-was-said.mjs --url http://localhost:<your build>/ --api http://127.0.0.1:<your api>/api --key <its VOICE_LOG_READ_KEY> [--expect-off] [--gl metal|swiftshader] [--out shots/m77-voice-log.png] [--allow-shared]
// The voice log (65-speak-to-the-map/35, POST /api/voice/log) on a phone profile, by touch, with a stand-in
// SpeechRecognition: the first tap on the microphone shows the one sentence about the log; three lines are said, one the
// voice index resolves, one that goes beyond it to the model, one the recognizer fails on; a fourth is said while the log's
// post is cut off, and must arrive after the page is opened again. Then the reader script
// (65-speak-to-the-map/80-read-the-voice-log.py) reads the device's records back from the API with the key, and they must
// be those four, newest first, each with what was heard, what was decided, what the map did, the builds and the device;
// without the key the API must answer 404. The page names its device for the log with ?device=, so only this run's
// records are read. Works on either area. Refuses the shared stack unless --allow-shared. With --expect-off, for a build
// and an API where the log is off (every environment that has not turned it on): the first tap shows no sentence, a line
// said posts nothing, a post by hand and a read with a key both answer 404, and /api/health says voiceLog false.
import { chromium, devices } from "playwright";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const out = opt("--out", "shots/m77-voice-log.png");
mkdirSync(dirname(out), { recursive: true });
const root = resolve(new URL("..", import.meta.url).pathname);
const label = `check-77-${Date.now().toString(36)}`;
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("tip", "0");
url.searchParams.set("device", label);
const key = opt("--key", process.env.VOICE_LOG_READ_KEY ?? "");
let api = opt("--api", null);
const gl = opt("--gl", "swiftshader"); // metal: this Mac's GPU, still headless (as 26-feel-the-load.mjs)
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];
const verdicts = [];
const say = (name, ok, detail) => { verdicts.push(ok); console.log(`${name}: ${ok ? "PASS" : "FAIL"} (${detail})`); };
console.log(`${new Date().toISOString()} check 77 starts (device label ${label})`);

/** Per area: a line the index resolves by name, and one it cannot, which goes on to the model's walk. */
const LINES = {
  exit12n: { named: ["grant's tomb", "general-grant-national-memorial"], beyond: "somewhere quiet to sit and read near the water" },
  "riverside-85-120": { named: ["the hippo playground", "hippo-playground"], beyond: "somewhere quiet to sit and read near the water" },
};

// A stand-in for the Web Speech API: a started instance waits for __speak(text, confidence) or __fail(code).
const FAKE_RECOGNITION = () => {
  class FakeRecognition {
    constructor() { this.lang = ""; this.interimResults = false; this.maxAlternatives = 1; this.continuous = false; this.onresult = null; this.onerror = null; this.onend = null; }
    start() { window.__listening = this; }
    stop() { window.__listening = null; this.onend?.(); }
    abort() { this.stop(); }
  }
  window.SpeechRecognition = FakeRecognition;
  window.webkitSpeechRecognition = FakeRecognition;
  window.__speak = (text, confidence = 0.87) => {
    const r = window.__listening;
    if (!r) return false;
    const half = text.split(" ").slice(0, 2).join(" ");
    r.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: half, confidence: 0 }], { isFinal: false })] });
    r.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text, confidence }], { isFinal: true })] });
    const arrow = document.getElementById("voice-send"); // voice mode (2026-11-16): nothing is acted on until the arrow is tapped
    if (arrow && !arrow.closest("[hidden]")) arrow.click(); else r.stop();
    return true;
  };
  window.__fail = (code) => {
    const r = window.__listening;
    if (!r) return false;
    r.onerror?.({ error: code });
    r.stop();
    return true;
  };
};

const browser = await chromium.launch({ headless: true, args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
try {
  const errors = [];
  const ctx = await browser.newContext({ ...devices["iPhone 15"], hasTouch: true, deviceScaleFactor: 1 });
  await ctx.addInitScript(FAKE_RECOGNITION);
  await ctx.addInitScript(() => { try { localStorage.setItem("exit12n.name", "Voice log check"); } catch { /* storage off */ } });
  let cut = false; // while true, the log's post never reaches the API
  await ctx.route("**/voice/log", (route) => (cut ? route.abort("internetdisconnected") : route.continue()));
  const posts = [], turns = [];
  async function open() {
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    // a cut-off post is this check's own doing; anything else on the console is an error
    page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !/ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(m.text())) errors.push(`console: ${m.text().slice(0, 300)}`); });
    page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
    // one entry a turn: a turn that asked for a tap is posted again under its id when the tap, the cancel or the lapse settles it
    page.on("response", (r) => {
      if (!r.url().endsWith("/voice/log") || r.request().method() !== "POST") return;
      const id = r.request().postDataJSON()?.id;
      if (!turns.includes(id)) { turns.push(id); posts.push(r.status()); }
    });
    await page.goto(url.toString(), { waitUntil: "load" });
    await page.waitForFunction(() => !!window.exit12n?.voice && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
    const skip = page.locator("#name-skip");
    if (await skip.waitFor({ state: "visible", timeout: 3_000 }).then(() => true, () => false)) await skip.tap();
    return page;
  }
  const posted = async (n) => { const until = Date.now() + 15_000; while (posts.length < n && Date.now() < until) await new Promise((r) => setTimeout(r, 100)); return posts.length >= n; };

  let page = await open();
  if ((!api || new URL(api).port === "5112" || url.port === "5173") && !args.includes("--allow-shared")) throw new Error(`refusing the shared stack (${url.host}, API ${api}): pass your own --url/--api, or --allow-shared`);
  if (args.includes("--expect-off")) {
    // where the voice log is off (every environment that has not turned it on): no sentence, nothing posted, nothing answers
    const health = await fetch(`${api}/health`).then((r) => r.json());
    await page.locator("#voice-mic").tap();
    await page.waitForFunction(() => !!window.__listening, null, { timeout: 5_000 });
    const sentence = await page.locator("#voice-note").isVisible();
    await page.evaluate(() => window.__speak("hide the trees", 0.9));
    // a line carried out in plain sight says nothing (2026-11-16): the trees go, the state is idle again and the line empty
    const done = await page.waitForFunction(() => { const v = window.exit12n.voice.view(); return window.exit12n.state.layers.trees === false && v.state === "idle" ? { line: v.line } : null; }, null, { timeout: 30_000 }).then((h) => h.jsonValue(), () => null);
    await page.waitForTimeout(2500);
    const kept = await page.evaluate(() => localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith("exit12n.voiceLog")) ?? "exit12n.voiceLog"));
    const sent = posts.length; // what the page itself posted, counted before this check's own post below
    const byHand = await page.evaluate((a) => fetch(`${a}/voice/log`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).then((r) => r.status, () => "blocked"), api);
    const reading = await fetch(`${api}/voice/log`, { headers: { "X-Voice-Log-Key": key || "any" } }).then((r) => r.status);
    say("Off here: no sentence, nothing posted, nothing answers", health.voiceLog === false && !sentence && done?.line === "" && sent === 0 && kept === null && byHand === 404 && reading === 404,
      `health says voiceLog ${health.voiceLog}; the sentence ${sentence ? "shown" : "not shown"}; "hide the trees" → ${done ? `the trees hidden, the line "${done.line}"` : "not carried out in 30 s"}; ${sent} record(s) posted by the page, ${kept === null ? "none" : "some"} waiting; a post by hand ${byHand}, a read with a key ${reading}`);
    await page.evaluate(() => window.exit12n.setLayer?.("trees", true));
    say("No page errors", errors.filter((e) => !/Failed to load resource.*404/.test(e)).length === 0, errors.length ? errors.slice(0, 3).join(" | ") : "none");
    throw new Error("done");
  }
  if (!key) throw new Error("--key (the API's VOICE_LOG_READ_KEY) is needed to read the log back");
  const area = (await page.evaluate(() => document.body.dataset.area)) || "exit12n";
  const lines = LINES[area];
  const build = await page.evaluate(() => document.getElementById("build-id")?.textContent ?? null);

  /** Tap the microphone and wait until it listens. */
  async function tap() {
    await page.locator("#voice-mic").tap();
    await page.waitForFunction(() => !!window.__listening, null, { timeout: 5_000 });
  }
  // a line carried out in plain sight says nothing (2026-11-16): the state is idle again and the line empty
  const decided = () => page.waitForFunction(() => { const v = window.exit12n.voice.view(); return ["said", "confirm", "idle"].includes(v.state) ? { line: v.line } : null; }, null, { timeout: 30_000 }).then((h) => h.jsonValue()).then((v) => v.line);

  // ── the first tap says what is kept, once ──
  await tap();
  const note = page.locator("#voice-note");
  const told = await note.isVisible() ? (await note.textContent())?.trim() : null;
  say("The sentence, where the microphone is first tapped", told === "What you say to the map is kept as text so we can fix what it gets wrong. No audio is kept.", `"${told}"`);
  await page.screenshot({ path: out });
  console.log(`shot: ${out}`);

  // ── one the index resolves ──
  await page.evaluate((t) => window.__speak(t, 0.93), lines.named[0]);
  const first = await decided();
  say("A line the index resolves, said without a narration", first === "" && await posted(1) && posts[0] === 204, `"${lines.named[0]}" → "${first}"; the log answered ${posts[0]}`);

  // ── one that goes beyond the index, to the model ──
  await tap();
  const noteAgain = await note.isVisible();
  await page.evaluate((t) => window.__speak(t, 0.61), lines.beyond);
  const second = await decided();
  say("A line that goes beyond the index", await posted(2) && posts[1] === 204 && !noteAgain, `"${lines.beyond}" → "${second}"; the log answered ${posts[1]}; the sentence ${noteAgain ? "shown again" : "not shown again"}`);

  // ── one the recognizer fails on ──
  // (voice mode, 2026-11-16: a silence does not end it, the microphone listens again; the arrow with nothing heard leaves it)
  await tap();
  await page.evaluate(() => window.__fail("no-speech"));
  await page.waitForTimeout(300);
  const stillIn = await page.evaluate(() => window.exit12n.voice.mode().on && !!window.__listening);
  await page.locator("#voice-send").tap();
  const third = await decided();
  say("A line that fails", stillIn && third === "" && await posted(3) && posts[2] === 204, `the recognizer said no-speech: voice mode ${stillIn ? "stayed, listening again" : "ended"}; the arrow with nothing heard left it → "${third}"; the log answered ${posts[2]}`);

  // ── the post cut off: the record waits in the browser and goes when the page is opened again ──
  cut = true;
  await tap();
  await page.evaluate(() => window.__speak("hide the trees", 0.9));
  await decided();
  const waiting = await (await page.waitForFunction(() => { try { const q = JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith("exit12n.voiceLog")) ?? "exit12n.voiceLog") ?? "[]"); return q.length ? q.length : null; } catch { return null; } }, null, { timeout: 15_000 })).jsonValue();
  cut = false;
  await page.close();
  page = await open();
  const went = await posted(4);
  const left = await page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith("exit12n.voiceLog")) ?? "exit12n.voiceLog") ?? "[]").length);
  say("A record the API did not get goes on the next load", waiting === 1 && went && posts.at(-1) === 204 && left === 0, `${waiting} waiting after the cut; sent on reopening: ${went ? posts.at(-1) : "no"}; ${left} left`);

  // ── nothing reads the log without the key ──
  const bare = await fetch(`${api}/voice/log`).then((r) => r.status);
  const wrong = await fetch(`${api}/voice/log`, { headers: { "X-Voice-Log-Key": "not-the-key" } }).then((r) => r.status);
  const fromPage = await page.evaluate((a) => fetch(`${a}/voice/log`).then((r) => r.status, () => "blocked"), api);
  say("No reading without the key", bare === 404 && wrong === 404 && fromPage !== 200, `no key ${bare}, a wrong key ${wrong}, from the page ${fromPage}`);

  // ── the reader script reads them back ──
  const py = join(root, ".venv/bin/python");
  const reader = [join(root, "65-speak-to-the-map/80-read-the-voice-log.py"), "--url", api, "--key", key, "--device", label];
  const records = execFileSync(py, [...reader, "--json"], { encoding: "utf8" }).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const [queued, failed, beyond, named] = records;
  const shape = (r) => !!r && r.label === label && r.area === (area === "exit12n" ? "" : area) && typeof r.at === "number" && typeof r.clientAt === "number"
    && /^[A-Za-z0-9_-]{12,64}$/.test(r.device) && /^[A-Za-z0-9_-]{12,64}$/.test(r.session) && typeof r.clientBuild === "string" && r.clientBuild.length > 0 && "apiBuild" in r
    && r.ua.includes("iPhone") && r.viewport.w === 393 && r.standalone === false && "locationOn" in r && !("ip" in r) && !JSON.stringify(r).includes("127.0.0.1");
  say("Four records, newest first, each whole", records.length === 4 && records.every(shape) && new Set(records.map((r) => r.device)).size === 1,
    `${records.length} records; page build ${records[0]?.clientBuild}, API build "${records[0]?.apiBuild}"; sessions ${new Set(records.map((r) => r.session)).size}, devices ${new Set(records.map((r) => r.device)).size}`);
  say("The resolved line's record", named?.heard === lines.named[0] && named.recognizer?.confidence === 0.93 && named.recognizer.interim.length === 1 && named.place?.id === lines.named[1]
    && named.place.how === "named" && named.place.score > 0 && Array.isArray(named.place.runnersUp) && named.outcome.did === "done" && named.outcome.kind === "go-place"
    && named.outcome.target === lines.named[1] && Array.isArray(named.outcome.at) && named.ms.total > 0 && named.ms.place !== null && named.failed === false && named.beyondIndex === false,
    `heard "${named?.heard}" (${named?.recognizer?.confidence}); index ${named?.place?.id} ${named?.place?.how} score ${named?.place?.score}, next ${JSON.stringify(named?.place?.runnersUp?.map((c) => c.id))}; did ${named?.outcome?.did} ${named?.outcome?.kind} at ${named?.outcome?.at}; ${JSON.stringify(named?.ms)}`);
  say("The record of the line that went to the model", beyond?.heard === lines.beyond && beyond.beyondIndex === true && beyond.place?.walked === true && beyond.ms.walk !== null
    && ["model", "cache", "fallback"].includes(beyond.place.by) && typeof beyond.decide?.ms === "number",
    `index: ${beyond?.place?.status} by ${beyond?.place?.by}, walked ${beyond?.place?.walked} in ${beyond?.ms?.walk} ms; action ${beyond?.decide?.action} by ${beyond?.decide?.by}; did ${beyond?.outcome?.did}: "${beyond?.outcome?.line}"`);
  say("The failed line's record", failed?.failed === true && failed.error === "no-speech" && failed.recognizer?.error === "no-speech" && failed.outcome.did === "error" && failed.outcome.line === "" && failed.heard === "",
    `error ${failed?.error}; did ${failed?.outcome?.did}: "${failed?.outcome?.line}"`);
  say("The queued line's record", queued?.heard === "hide the trees" && queued.outcome.did === "done" && queued.outcome.kind === "layer" && queued.session === named?.session && queued.at - queued.clientAt > 1000, // the load it was said in, kept by the next
    `heard "${queued?.heard}"; did ${queued?.outcome?.did} ${queued?.outcome?.kind} ${queued?.outcome?.target}; kept ${queued ? queued.at - queued.clientAt : "?"} ms after it was said`);
  const problems = execFileSync(py, [...reader, "--problems", "--json"], { encoding: "utf8" }).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  say("The reader's filter for what went wrong", problems.length === 2 && problems.every((r) => r.failed || r.beyondIndex) && problems[0].id === failed?.id && problems[1].id === beyond?.id, `${problems.length} of 4 failed or went beyond the index`);
  const text = execFileSync(py, [...reader, "-n", "4"], { encoding: "utf8" });
  console.log(`\nthe reader's own words (80-read-the-voice-log.py --device ${label}):\n${text}`);
  say("The reader prints plain text", text.includes(`4 record(s)`) && text.includes(`“${lines.named[0]}”`) && text.includes("recognizer error: no-speech") && text.includes("[FAILED]"), `${text.split("\n").length} lines`);
  if (build !== null) say("The build the page shows is the one in its records", build.includes(records[0]?.clientBuild), `"${build}" and ${records[0]?.clientBuild}`);
  await page.evaluate(() => window.exit12n.setLayer?.("trees", true)); // as it was
  say("No page errors", errors.length === 0, errors.length ? errors.slice(0, 4).join(" | ") : "none");
} catch (e) {
  if (String(e?.message) !== "done") say("Log what was said", false, `stopped: ${String(e?.message ?? e).slice(0, 400)}`);
} finally {
  await browser.close();
}
const ok = verdicts.length > 0 && verdicts.every(Boolean);
console.log(`Log what was said: ${ok ? "PASS" : "FAIL"}`);
process.exit(ok ? 0 : 1);
