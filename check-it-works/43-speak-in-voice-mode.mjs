// node check-it-works/43-speak-in-voice-mode.mjs --url http://localhost:<your build>/ --api <the votes API> [--device "iPhone 15"] [--gl metal|swiftshader] [--shots dir]
// Voice mode as Eric set it out on 2026-11-16, for whichever area's page --url names. Headless Chromium on a phone
// profile with real taps; the recognizer is a stand-in that hands on words when the check says so, ends when the check
// says so (a pause) and counts its starts.
//   Enter: a tap on the voice circle in the top bar starts the microphone and takes the circle to the bottom centre,
//     in one glide of about a fifth of a second; a second circle of the same size, with an arrow, stands beside it; both
//     sit above the bottom bar; the bar's hamburger and the bottom bar's buttons are where they were.
//   Subtitles: two phrases, with the recognizer ending by itself between them, both show in full over the map (no box:
//     a clear background, letters with a dark edge), inside the screen and above the circles; the microphone listened
//     again after the end; nothing has been acted on (no decision asked, the trees still there).
//   Mute: a tap on the voice circle mutes it (shown on the circle), the recognizer stops, voice mode and the words
//     stay, and no more words are added; another tap unmutes it and it listens again.
//   Send: a tap on the arrow takes the circle back to its place in the top bar (one glide), the stage goes, and the
//     whole line, both phrases, is acted on once (one decision asked; what the page asks about, the thing and the
//     place, are all words of that one line, from its first to its last); one record keeps the whole of it.
//   One thing done: "hide", a pause, "the trees", the arrow: the trees are hidden by one action for the whole line.
//   Nothing heard: the arrow with no words just leaves voice mode: nothing is asked, nothing done.
//   Will not stop: a recognizer that takes stop() and never ends (the review of 2026-11-16: it was dropped, and went
//     on listening after voice mode had closed): muted, it is aborted when its time is up and the words stay; after
//     the arrow it is aborted too, voice mode closes with nothing left listening, and the line is acted on.
//   Scale: the page is at scale 1 throughout.
//   Reduced motion: no glide, just the change.
//   Errors: no page error.
// Run it under the machine-wide lock: lockf -k -t 1200 /tmp/exit12n-headless.lock node check-it-works/43-speak-in-voice-mode.mjs --url … --api …
import { chromium, devices } from "playwright";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const shots = opt("--shots", opt("--out", "shots/43-speak-in-voice-mode.png").replace(/\.png$/, ""));
mkdirSync(shots, { recursive: true });
const base = new URL(opt("--url", "http://localhost:5173/"));
const device = opt("--device", "iPhone 15");
const api = opt("--api", null);
if (/:5112\b/.test(api ?? base.toString()) && !args.includes("--allow-shared")) { console.error("Refusing the shared API (:5112): pass --api to your own, or --allow-shared"); process.exit(2); }
const gl = opt("--gl", "swiftshader"); // metal: this Mac's GPU, still headless
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];

const t0 = Date.now();
const log = (m) => console.log(`[${Math.round((Date.now() - t0) / 1000)} s] ${m}`);
log(`started ${new Date().toISOString()} (waiting here means another check holds the machine lock)`);
setTimeout(() => { console.log("watchdog: 10 minutes, stopping"); process.exit(3); }, 10 * 60_000).unref();
const browser = await chromium.launch({ headless: true, args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
async function step(name, fn) { try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; } }
const contexts = [];
let apiBase = null; // the API the page calls, read from its own requests (for the live site, where --api is not given)
/** A site that is not on this Mac is a live one, with or without --live, and nothing this check does may stay there
 *  (the review of 2026-11-16: it left a name row for every browser it opened and a voice-log row for every line it
 *  said). Every fresh browser saves the name it goes by (PUT /api/me), and the voice log keeps each line said (POST
 *  /api/voice/log): on a live site both are answered here and never reach the API. A write to the proposals is refused, and said. */
const live = args.includes("--live") || !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(base.hostname);
const keptOff = { names: 0, lines: 0, refused: [] };
async function writeNothingOnLive(context) {
  if (!live) return;
  await context.route((url) => url.pathname.includes("/api/"), (route) => {
    const req = route.request(), method = req.method(), path = new URL(req.url()).pathname, origin = req.headers().origin;
    const answer = (body) => route.fulfill({ status: 200, contentType: "application/json", headers: origin ? { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" } : {}, body: JSON.stringify(body) });
    if (method === "PUT" && path.endsWith("/api/me")) { keptOff.names++; let name = ""; try { name = req.postDataJSON()?.name ?? ""; } catch { /* no body */ } return answer({ name, signedIn: false }); }
    if (method === "POST" && path.endsWith("/api/voice/log")) { keptOff.lines++; return answer({}); }
    if (!["GET", "HEAD", "OPTIONS"].includes(method) && /\/api\/submissions(\/|$)/.test(path)) { keptOff.refused.push(`${method} ${path}`); return route.abort("blockedbyclient"); }
    return route.continue();
  });
}
const sayWhatWasKeptOff = () => { if (live) say("Nothing left on the live site", keptOff.refused.length === 0, `${keptOff.names} name save(s) and ${keptOff.lines} voice-log record(s) answered here, none sent to the API`, `tried to write: ${keptOff.refused.join(", ")}`); };

/** A recognizer that keeps listening until it is stopped or the check ends it, and every glide the page draws. */
const STAND_INS = () => {
  window.__starts = 0;
  class FakeRecognition {
    constructor() { this.lang = ""; this.interimResults = false; this.maxAlternatives = 1; this.continuous = false; this.onresult = null; this.onerror = null; this.onend = null; this.results = []; }
    start() { window.__listening = this; window.__starts++; }
    stop() { if (window.__stubborn) return; if (window.__listening === this) window.__listening = null; this.onend?.(); } // (stubborn: it takes stop() and never ends)
    abort() { window.__aborts = (window.__aborts ?? 0) + 1; if (window.__listening === this) window.__listening = null; this.onend?.(); }
  }
  window.SpeechRecognition = FakeRecognition;
  window.webkitSpeechRecognition = FakeRecognition;
  /** Words reach the microphone: `settled` false while the recognizer may still change them. */
  window.__say = (text, settled = true) => {
    const r = window.__listening;
    if (!r) return false;
    const result = Object.assign([{ transcript: text, confidence: settled ? 0.9 : 0 }], { isFinal: settled });
    if (r.results.length && !r.results[r.results.length - 1].isFinal) r.results[r.results.length - 1] = result; else r.results.push(result);
    r.onresult?.({ resultIndex: r.results.length - 1, results: r.results });
    return true;
  };
  /** The recognizer ends by itself, as it does at a pause. */
  window.__pause = () => { const r = window.__listening; if (!r) return false; r.stop(); return true; };
  window.__glides = [];
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (frames, o) { if (this.id === "voice-mic") window.__glides.push(typeof o === "number" ? o : o?.duration ?? 0); return animate.call(this, frames, o); };
};

async function open(extra = {}) {
  const context = await browser.newContext({ ...devices[device], deviceScaleFactor: 1, permissions: [], ...extra });
  contexts.push(context);
  await writeNothingOnLive(context);
  await context.addInitScript(STAND_INS);
  await context.addInitScript(() => { try { localStorage.setItem("exit12n.name", "Voice mode check"); } catch { /* storage off */ } });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !m.text().includes("ERR_CONNECTION_RESET")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  const asked = [], kept = [];
  page.on("request", (r) => {
    if (!apiBase) { const m = /^(.*\/api)\/(submissions|me|people|decide)/.exec(r.url()); if (m) apiBase = m[1]; }
    if (r.method() !== "POST") return;
    if (/\/decide(\/place)?$/.test(r.url())) { try { asked.push({ url: r.url().replace(/^.*\/api/, ""), question: r.postDataJSON()?.question ?? "" }); } catch { asked.push({ url: r.url(), question: "" }); } }
    if (r.url().endsWith("/voice/log")) { try { kept.push(r.postDataJSON()); } catch { kept.push(null); } }
  });
  await page.goto(base.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => window.exit12n?.state?.phase === "ready" && !!window.exit12n.visits && !!window.exit12n.voice, null, { timeout: 240_000 });
  await page.waitForTimeout(3000);
  return { context, page, asked, kept };
}
const shot = (page, name) => page.screenshot({ path: `${shots}/${name}.png`, timeout: 60_000 }).then(() => log(`shot ${shots}/${name}.png`), (e) => console.log(`screenshot ${name} skipped: ${firstLine(e)}`));
const tapAt = async (p, sel) => { const b = await p.locator(sel).boundingBox(); if (!b) throw new Error(`${sel} is not on screen`); await p.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); };
const scale = (p) => p.evaluate(() => window.visualViewport?.scale ?? 1);
const mode = (p) => p.evaluate(() => ({ ...window.exit12n.voice.mode(), state: window.exit12n.voice.view().state, listening: !!window.__listening, starts: window.__starts }));
/** Where things are: the two circles, the stage, the subtitles, the bar's hamburger, the bottom bar's buttons. */
const layout = (p) => p.evaluate(() => {
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.left * 10) / 10, y: Math.round(r.top * 10) / 10, w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 }; };
  const id = (i) => document.getElementById(i);
  const subs = id("voice-subtitles"), css = subs ? getComputedStyle(subs) : null;
  const dock = [...document.querySelectorAll("#dock button")].filter((b) => b.getBoundingClientRect().width > 0);
  return { mic: box(id("voice-mic")), arrow: id("voice-stage")?.hidden ? null : box(id("voice-send")), micInBar: !!id("voice-mic")?.closest("#toolbar"), stageHidden: !!id("voice-stage")?.hidden,
    more: box(id("layers-button")), dock: dock.map((b) => ({ id: b.id, ...box(b) })), dockTop: Math.min(...dock.map((b) => b.getBoundingClientRect().top)),
    subs: subs && !id("voice-stage").hidden ? { ...box(subs), text: subs.innerText, background: css.backgroundColor, border: css.borderTopWidth, shadow: css.textShadow !== "none", lines: Math.round(subs.getBoundingClientRect().height / parseFloat(css.lineHeight)) } : null,
    muted: id("voice-mic")?.dataset.muted, pressed: id("voice-mic")?.getAttribute("aria-pressed"), vw: innerWidth, vh: innerHeight };
});
const same = (a, b) => !!a && !!b && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.w - b.w) < 1 && Math.abs(a.h - b.h) < 1;

const ONE = "put a bench by the 96th Street steps";
const TWO = "and turn it to face the river so that people can sit and watch the boats go by in the evening";

try {
  const { page, asked, kept } = await open();
  const scales = [await scale(page)];
  const rest = await layout(page);
  const trees0 = await page.evaluate(() => window.exit12n.state.layers.trees);

  await step("Enter", async () => {
    await tapAt(page, "#voice-mic");
    await page.waitForFunction(() => window.exit12n.voice.mode().on && !!window.__listening, null, { timeout: 5_000 });
    const glides = await page.evaluate(() => window.__glides.slice());
    await page.waitForTimeout(400);
    const m = await mode(page), at = await layout(page);
    scales.push(await scale(page));
    await shot(page, "1-voice-mode-listening");
    const mid = (at.mic.x + at.arrow.x + at.arrow.w) / 2;
    const ok = m.on && !m.muted && m.state === "listening" && m.starts === 1 && !at.micInBar && !!at.arrow && Math.abs(at.mic.w - at.arrow.w) < 1 && Math.abs(at.mic.h - at.arrow.h) < 1 && Math.abs(at.mic.w - at.mic.h) < 1
      && Math.abs(at.mic.y - at.arrow.y) < 1 && at.arrow.x > at.mic.x + at.mic.w && Math.abs(mid - at.vw / 2) < 2 && at.mic.y > at.vh / 2 && at.mic.y + at.mic.h <= at.dockTop
      && same(at.more, rest.more) && at.dock.length === rest.dock.length && at.dock.every((b, i) => same(b, rest.dock[i])) && glides.length === 1 && glides[0] >= 150 && glides[0] <= 250 && at.pressed === "true";
    say("Enter", ok, `the circle went from the bar (${rest.mic.x}, ${rest.mic.y}) to the bottom centre in one glide of ${glides[0]} ms and listens; the arrow's circle beside it, both ${at.mic.w}×${at.mic.h} px, ${Math.round(at.dockTop - at.mic.y - at.mic.h)} px above the bottom bar; the hamburger and the ${at.dock.length} bottom buttons did not move`, JSON.stringify({ m, at, rest, glides }));
  });

  await step("Subtitles", async () => {
    await page.evaluate((t) => { window.__say(t.split(" ").slice(0, 3).join(" "), false); window.__say(t, true); }, ONE);
    await page.waitForTimeout(200);
    const first = await layout(page);
    await page.evaluate(() => window.__pause()); // the recognizer ends by itself
    await page.waitForFunction(() => !!window.__listening, null, { timeout: 5_000 });
    const afterPause = await mode(page);
    await page.evaluate((t) => window.__say(t, true), TWO);
    await page.waitForTimeout(300);
    const at = await layout(page), m = await mode(page);
    scales.push(await scale(page));
    await shot(page, "2-subtitles");
    const whole = `${ONE} ${TWO}`;
    const s = at.subs;
    const trees = await page.evaluate(() => window.exit12n.state.layers.trees);
    const ok = first.subs?.text === ONE && afterPause.on && afterPause.listening && afterPause.starts === 2 && s?.text === whole && m.words === whole && s.x >= 0 && s.x + s.w <= at.vw && s.y >= 0 && s.y + s.h <= at.mic.y
      && s.lines >= 3 && /rgba\(0, 0, 0, 0\)|transparent/.test(s.background) && s.border === "0px" && s.shadow && asked.length === 0 && m.state === "listening" && trees === trees0;
    say("Subtitles", ok, `"${ONE}", the recognizer ended, the microphone listened again (start ${afterPause.starts}), then the second phrase: all ${whole.length} characters show on ${s?.lines} lines, no box, inside the screen and above the circles; nothing asked or done yet`, JSON.stringify({ first: first.subs, afterPause, s, m, asked, trees }));
  });

  await step("Mute", async () => {
    await tapAt(page, "#voice-mic");
    await page.waitForTimeout(300);
    const m1 = await mode(page), at1 = await layout(page);
    const fed = await page.evaluate(() => window.__say("and paint it green", true)); // no recognizer is listening: nothing takes it
    await page.waitForTimeout(200);
    const m2 = await mode(page);
    await shot(page, "3-muted");
    await tapAt(page, "#voice-mic");
    await page.waitForFunction(() => !!window.__listening, null, { timeout: 5_000 }).catch(() => undefined);
    const m3 = await mode(page), at3 = await layout(page);
    scales.push(await scale(page));
    const whole = `${ONE} ${TWO}`;
    const ok = m1.on && m1.muted && !m1.listening && at1.muted === "true" && at1.pressed === "false" && !fed && m2.words === whole && at1.subs?.text === whole
      && m3.on && !m3.muted && m3.listening && m3.starts === 3 && at3.muted === "false" && m3.words === whole && asked.length === 0;
    say("Mute", ok, `a tap on the circle muted it (struck through, the recognizer stopped), voice mode and the ${whole.length} characters stayed, and words said meanwhile were not added; another tap unmuted it and it listens again`, JSON.stringify({ m1, at1: { muted: at1.muted, pressed: at1.pressed }, fed, m2, m3 }));
  });

  await step("Send", async () => {
    await page.evaluate(() => { window.__glides.length = 0; });
    await tapAt(page, "#voice-send");
    await page.waitForFunction(() => !window.exit12n.voice.mode().on, null, { timeout: 5_000 });
    await page.waitForFunction(() => ["said", "confirm", "idle"].includes(window.exit12n.voice.view().state), null, { timeout: 30_000 });
    await page.waitForTimeout(500);
    const at = await layout(page), m = await mode(page);
    const glides = await page.evaluate(() => window.__glides.slice());
    const view = await page.evaluate(() => window.exit12n.voice.view());
    scales.push(await scale(page));
    await shot(page, "4-sent");
    const whole = `${ONE} ${TWO}`;
    const decisions = asked.filter((a) => a.url === "/decide");
    const record = kept.filter(Boolean).at(-1);
    // a record of the line is kept only where the build keeps a voice log (Riverside and staging; the API's health says so)
    const logged = await fetch(`${apiBase ?? api}/health`).then((r) => r.json()).then((h) => h.voiceLog !== false, () => true);
    const ok = !m.on && at.micInBar && at.stageHidden && same(at.mic, rest.mic) && same(at.more, rest.more) && glides.length === 1 && decisions.length === 1 && asked.length >= 1 && asked.every((a) => whole.includes(a.question))
      && whole.startsWith(asked[0].question.split(" ")[0]) && asked.some((a) => a.question.endsWith("in the evening"))
      && (logged ? kept.length >= 1 && record?.heard === whole && record.recognizer?.interim?.length >= 1 && record.input === "speech" : kept.length === 0);
    say("Send", ok, `the arrow took the circle back to its place in the bar in one glide; one decision was asked, and the ${asked.length} question(s) the page sent (${asked.map((a) => `${a.url} "${a.question.slice(0, 28)}…"`).join(", ")}) are the one line from its first word to its last; ${logged ? `one record kept it with ${record?.recognizer?.interim?.length} interim` : "no record, as this build keeps no voice log"}; the map answered "${view.line}"`, JSON.stringify({ m, at, glides, asked, record: record && { heard: record.heard, interim: record.recognizer?.interim, did: record.outcome?.did }, view }));
    await page.evaluate(() => { const c = document.getElementById("voice-cancel"); if (c && !c.hidden) c.click(); });
  });

  await step("One thing done", async () => {
    await page.waitForFunction(() => ["idle", "said"].includes(window.exit12n.voice.view().state), null, { timeout: 15_000 });
    const n0 = asked.length;
    await tapAt(page, "#voice-mic");
    await page.waitForFunction(() => !!window.__listening, null, { timeout: 5_000 });
    await page.evaluate(() => window.__say("hide", true));
    await page.evaluate(() => window.__pause());
    await page.waitForFunction(() => !!window.__listening, null, { timeout: 5_000 });
    await page.evaluate(() => window.__say("the trees", true));
    const before = await page.evaluate(() => window.exit12n.state.layers.trees);
    await tapAt(page, "#voice-send");
    await page.waitForFunction(() => window.exit12n.state.layers.trees === false, null, { timeout: 20_000 }).catch(() => undefined);
    const after = await page.evaluate(() => window.exit12n.state.layers.trees);
    const mine = asked.slice(n0);
    scales.push(await scale(page));
    say("One thing done", before === true && after === false && mine.filter((a) => a.url === "/decide").length === 1 && mine.find((a) => a.url === "/decide").question === "hide the trees", `"hide", a pause, "the trees", the arrow: the trees were still there until the arrow, then hidden by one decision for "hide the trees"`, JSON.stringify({ before, after, mine }));
    await page.evaluate(() => window.exit12n.voice.hear("show the trees")).catch(() => undefined);
    await page.waitForTimeout(800);
  });

  await step("Nothing heard", async () => {
    await page.waitForFunction(() => ["idle", "said"].includes(window.exit12n.voice.view().state), null, { timeout: 15_000 });
    const n0 = asked.length;
    await tapAt(page, "#voice-mic");
    await page.waitForFunction(() => window.exit12n.voice.mode().on, null, { timeout: 5_000 });
    await page.waitForTimeout(300);
    await tapAt(page, "#voice-send");
    await page.waitForTimeout(600);
    const m = await mode(page), at = await layout(page);
    say("Nothing heard", !m.on && m.state === "idle" && at.micInBar && at.stageHidden && asked.length === n0, "the arrow with no words left voice mode: the circle is back in the bar, nothing was asked", JSON.stringify({ m, asked: asked.slice(n0) }));
  });

  say("Scale", scales.every((s) => s === 1), `the page stayed at scale ${[...new Set(scales)].join(", ")} through ${scales.length} readings`, JSON.stringify(scales));
  await page.context().close();

  await step("Reduced motion", async () => {
    const still = await open({ reducedMotion: "reduce" });
    await tapAt(still.page, "#voice-mic");
    await still.page.waitForFunction(() => window.exit12n.voice.mode().on, null, { timeout: 5_000 });
    await still.page.waitForTimeout(200);
    const at = await layout(still.page);
    await tapAt(still.page, "#voice-send");
    await still.page.waitForTimeout(400);
    const back = await layout(still.page);
    const glides = await still.page.evaluate(() => window.__glides.slice());
    say("Reduced motion", glides.length === 0 && !at.micInBar && at.mic.y > at.vh / 2 && back.micInBar, "no glide either way: the circle is at the bottom, then back in the bar", JSON.stringify({ glides, at: at.mic, back: back.mic }));
    await still.page.context().close();
  });

  await step("Will not stop", async () => {
    const s = await open();
    const p = s.page;
    await tapAt(p, "#voice-mic");
    await p.waitForFunction(() => !!window.__listening, null, { timeout: 5_000 });
    await p.waitForTimeout(500); // the circle has landed at the bottom, where the next tap finds it
    await p.evaluate(() => { window.__say("hide the trees", true); window.__stubborn = true; });
    // muted: stop() is taken and ignored; the circle is muted at once, and the recognizer is aborted when its time is up
    await tapAt(p, "#voice-mic");
    await p.waitForTimeout(300);
    const early = await p.evaluate(() => ({ listening: !!window.__listening, aborts: window.__aborts ?? 0, muted: window.exit12n.voice.mode().muted }));
    await p.waitForFunction(() => !window.__listening, null, { timeout: 4_000 }).catch(() => undefined);
    const muted = await p.evaluate(() => ({ listening: !!window.__listening, aborts: window.__aborts ?? 0, mode: window.exit12n.voice.mode() }));
    // unmuted, then the arrow: stop() is ignored again; the recognizer is aborted, not left listening, and the line goes
    await tapAt(p, "#voice-mic");
    await p.waitForFunction(() => !!window.__listening, null, { timeout: 5_000 });
    const t = Date.now();
    await tapAt(p, "#voice-send");
    await p.waitForFunction(() => !window.exit12n.voice.mode().on, null, { timeout: 6_000 });
    const took = Date.now() - t;
    await p.waitForFunction(() => window.exit12n.state.layers.trees === false, null, { timeout: 20_000 }).catch(() => undefined);
    const end = await p.evaluate(() => ({ listening: !!window.__listening, aborts: window.__aborts ?? 0, trees: window.exit12n.state.layers.trees, mode: window.exit12n.voice.mode() }));
    await p.evaluate(() => window.exit12n.setLayer?.("trees", true)); // as it was
    const ok = early.listening && early.aborts === 0 && early.muted && !muted.listening && muted.aborts === 1 && muted.mode.on && muted.mode.muted && muted.mode.words === "hide the trees"
      && !end.listening && end.aborts === 2 && !end.mode.on && end.trees === false && took >= 1000 && took < 4000;
    say("Will not stop", ok, `a recognizer that takes stop() and never ends: muted, it was aborted when its time was up and the words stayed; after the arrow it was aborted ${(took / 1000).toFixed(1)} s on, voice mode closed with nothing left listening, and the line was acted on`, JSON.stringify({ early, muted, end, took }));
    await p.context().close();
  });

  sayWhatWasKeptOff();
  say("No page errors", errors.length === 0, "none", errors.slice(0, 3).join(" | "));
} catch (e) {
  say("Run", false, "", `stopped: ${firstLine(e)}`);
} finally {
  for (const c of contexts) await c.close().catch(() => undefined);
  await browser.close().catch(() => undefined);
}
process.exit([...verdicts.values()].every(Boolean) && verdicts.size > 0 ? 0 : 1);
