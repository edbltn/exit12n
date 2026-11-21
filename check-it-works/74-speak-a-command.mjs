// node check-it-works/74-speak-a-command.mjs --url http://localhost:<your vite or build>/ --api http://127.0.0.1:<your api>/api [--gl metal|swiftshader] [--out shots/m74-voice.png] [--allow-shared]
// Voice (step 65) on a phone (iPhone 13 emulation), with no microphone: a stand-in SpeechRecognition is put on the page
// before it loads, so the microphone button shows and each spoken line is handed to the page as the browser would hand
// a final transcript. Each line must do its one action: trees and buildings off and on, a named place, the top
// proposals, a proposal by name, back to the first view; a vote and a new proposal only after the one tap on Confirm,
// nothing for a line it should not act on; and the line heard is shown. The vote and the new proposal run at desk size
// (1440×900): on a phone the dock, and the microphone in it, steps aside while a proposal's card is up. A browser without speech recognition: the
// button opens a line to type in instead. Whatever the check draws it deletes again. Refuses the shared stack unless --allow-shared.
import { chromium, devices } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const out = opt("--out", "shots/m74-voice.png");
mkdirSync(dirname(out), { recursive: true });
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("tip", "0");
let api = opt("--api", null);
const verdicts = [];
const say = (name, ok, detail) => { verdicts.push(ok); console.log(`${name}: ${ok ? "PASS" : "FAIL"} (${detail})`); };

// A stand-in for the Web Speech API: started instances wait for window.__speak(text) to hand them a final transcript.
const FAKE_RECOGNITION = () => {
  class FakeRecognition {
    constructor() { this.lang = ""; this.interimResults = false; this.maxAlternatives = 1; this.continuous = false; this.onresult = null; this.onerror = null; this.onend = null; }
    start() { window.__listening = this; window.__starts = (window.__starts ?? 0) + 1; }
    stop() { this.onend?.(); window.__listening = null; }
    abort() { this.stop(); }
  }
  window.SpeechRecognition = FakeRecognition;
  window.webkitSpeechRecognition = FakeRecognition;
  window.__speak = (text) => {
    const r = window.__listening;
    if (!r) return false;
    const alt = { transcript: text };
    const result = Object.assign([alt], { isFinal: true });
    r.onresult?.({ resultIndex: 0, results: [result] });
    const arrow = document.getElementById("voice-send"); // voice mode (2026-11-16): nothing is acted on until the arrow is tapped
    if (arrow && !arrow.closest("[hidden]")) arrow.click(); else r.stop();
    return true;
  };
};
const NO_RECOGNITION = () => { delete window.SpeechRecognition; delete window.webkitSpeechRecognition; Object.defineProperty(window, "webkitSpeechRecognition", { value: undefined }); };

/** Per area: a line that names one of the camera's views, the view's name, and where it looks (local metres). */
const NAMED_PLACE = { exit12n: ["show me the viaduct", "the viaduct view", [150, 170]], "riverside-85-120": ["zoom out to the whole park", "the whole map", [0, 0]] };
const gl = opt("--gl", "swiftshader"); // metal: this Mac's GPU, still headless (as 26-feel-the-load.mjs); about 45 s instead of 150
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];
const browser = await chromium.launch({ headless: true, args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
const made = []; // [id, the voter id that owns it]
let me = null;
try {
  const errors = [];
  async function open(init, device = devices["iPhone 13"]) {
    const ctx = await browser.newContext({ ...device });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errors.push(`console: ${m.text().slice(0, 300)}`); });
    page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
    await page.addInitScript(init);
    await page.addInitScript(() => { try { localStorage.setItem("exit12n.name", "Voice check"); } catch { /* storage off */ } });
    // the sign-in prompt (under the bar on every signed-out load where accounts are on; check 89 reads it) is put away as it appears
    await page.addInitScript(() => { new MutationObserver(() => document.getElementById("prompt-not-now")?.click()).observe(document, { childList: true, subtree: true }); });
    await page.goto(url.toString(), { waitUntil: "load" });
    await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
    const skip = page.locator("#name-skip");
    if (await skip.waitFor({ state: "visible", timeout: 3_000 }).then(() => true, () => false)) await skip.click();
    return { ctx, page };
  }

  // ── without speech recognition: the button opens a line to type in (2026-11-15; check 76 types a place in it) ──
  const bare = await open(NO_RECOGNITION);
  await bare.page.locator("#voice-mic").click();
  const typeShown = await bare.page.locator("#voice-input").isVisible().catch(() => false);
  say("No recognition, a line to type in", typeShown, `the field ${typeShown ? "shown" : "absent"}`);
  await bare.ctx.close();

  // ── with it ──
  let { page } = await open(FAKE_RECOGNITION);
  if ((!api || new URL(api).port === "5112" || url.port === "5173") && !args.includes("--allow-shared")) throw new Error(`refusing the shared stack (${url.host}, API ${api}): pass your own --url/--api, or --allow-shared`);
  me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
  let mic = page.locator("#voice-mic");
  await mic.waitFor({ state: "visible", timeout: 10_000 });
  const box = await mic.boundingBox();
  say("The microphone", !!box && box.width >= 44 && box.height >= 44, `visible, ${box?.width}×${box?.height} px`);
  const first = await page.evaluate(() => window.exit12n.rig.state());

  /** Tap the microphone, speak a line, and wait until the page has decided it. */
  async function speak(text) {
    await mic.click();
    await page.waitForFunction(() => !!window.__listening, null, { timeout: 5_000 });
    const decided = page.waitForResponse((r) => r.url().endsWith("/decide"), { timeout: 15_000 });
    await page.evaluate((t) => window.__speak(t), text);
    const res = await decided;
    // the view as the line was decided, read in the same poll (a "said" line fades after 5 s, sooner than a slow frame)
    // a line carried out in plain sight says nothing (2026-11-16): its state is idle again, so idle ends the wait too
    const view = await (await page.waitForFunction(() => { const v = window.exit12n.voice.view(); return ["said", "confirm", "idle"].includes(v.state) ? v : null; }, null, { timeout: 15_000 })).jsonValue();
    return { decided: await res.json(), view, line: view.line };
  }
  const layers = () => page.evaluate(() => ({ ...window.exit12n.state.layers }));
  /** Wait until the camera has stopped moving (its easing is slow in software WebGL), at most 20 s: still over three
   *  samples a second apart. With `to` (a focus [x, y]), first until it is within `near` metres of it, since under load
   *  the move's first frame can come later than one sample (seen after PR 9: two samples at the start, read as still). */
  const settle = async (to = null, near = 20) => {
    const until = Date.now() + 20_000;
    const focus = () => page.evaluate(() => window.exit12n.rig.state().focus);
    if (to) while (Date.now() < until) {
      const f = await focus();
      if (Math.hypot(f[0] - to[0], f[1] - to[1]) < near) break;
      await page.waitForTimeout(250);
    }
    let last = null, still = 0;
    while (Date.now() < until && still < 2) {
      const f = await focus();
      still = last && Math.hypot(f[0] - last[0], f[1] - last[1]) < 0.05 ? still + 1 : 0;
      last = f;
      await page.waitForTimeout(500);
    }
  };

  let r = await speak("hide the trees");
  let l = await layers();
  say("Hide the trees, saying nothing about it", l.trees === false && l.buildings === true && r.line === "", `trees ${l.trees}, buildings ${l.buildings}; by ${r.decided.by}; line "${r.line}"`);
  r = await speak("turn off the buildings");
  l = await layers();
  say("Hide the buildings", l.buildings === false, `buildings ${l.buildings}; by ${r.decided.by}`);
  r = await speak("show the trees and buildings");
  l = await layers();
  say("Both back", l.trees === true && l.buildings === true, `trees ${l.trees}, buildings ${l.buildings}; by ${r.decided.by}`);

  // a named view: Exit 12N has several; an area offers its whole map (65-speak-to-the-map/10-list-the-actions.ts)
  const area = (await page.evaluate(() => document.body.dataset.area)) || "exit12n";
  const [placeLine, placeName, at] = NAMED_PLACE[area] ?? NAMED_PLACE.exit12n;
  r = await speak(placeLine);
  await settle(at);
  let cam = await page.evaluate(() => window.exit12n.rig.state());
  say("A named place", Math.hypot(cam.focus[0] - at[0], cam.focus[1] - at[1]) < 40, `focus ${cam.focus.slice(0, 2).map(Math.round)}, ${placeName} at ${at}; by ${r.decided.by}`);

  r = await speak("show me the top proposals");
  // with the one panel (#rail[data-panel]) the top proposals are its Top view, and no menu is left open; else the dock's list
  const panelled = await page.evaluate(() => !!document.querySelector("#rail[data-panel]"));
  if (panelled) await page.waitForFunction(() => document.getElementById("rail")?.dataset.view === "top", null, { timeout: 5_000 }).catch(() => {});
  const listed = await page.evaluate(() => window.exit12n.state.menu);
  const view = await page.evaluate(() => document.getElementById("rail")?.dataset.view ?? null);
  const listShown = await page.locator(panelled ? "#panel-top" : "#top-list").isVisible().catch(() => false);
  say("Top proposals", panelled ? view === "top" && listShown && !listed : listed === "top" && listShown,
    panelled ? `the panel's view ${view}, its Top ${listShown ? "shown" : "not shown"}, menu ${listed}; by ${r.decided.by}` : `menu ${listed}, the list ${listShown ? "shown" : "not shown"}; by ${r.decided.by}`);
  // put it away again: the panel's own × (the dock's Top did it before the one bar, where Top is a row of the hamburger); the old list has its close
  if (panelled) { if (view === "top") await page.evaluate(() => { const r = document.getElementById("rail"); if (r && !r.dataset.closed) document.getElementById("panel-close")?.click(); }); }
  else await page.evaluate(() => window.exit12n.state && document.getElementById("top-list-close")?.click());

  r = await speak("go back to the first view");
  await settle(first.focus);
  cam = await page.evaluate(() => window.exit12n.rig.state());
  say("First view", Math.hypot(cam.focus[0] - first.focus[0], cam.focus[1] - first.focus[1]) < 25 && Math.abs(cam.distance - first.distance) < first.distance * 0.1,
    `focus ${cam.focus.slice(0, 2)} distance ${cam.distance}, opened at ${first.focus.slice(0, 2)} ${first.distance}; by ${r.decided.by}`);

  // a proposal to go to: a basketball court put down by the check (deleted at the end)
  const court = await page.evaluate(async () => {
    const { tools, grid, rig } = window.exit12n;
    const [x, y] = rig.state().focus;
    tools.select(null); tools.setMode("place"); await tools.setStyle({ typeId: "basketball-court" });
    const s = await tools.placeDot(grid.local.toLatLon(x + 30, y + 30));
    tools.select(null); tools.setMode("select");
    return s.id;
  });
  made.push([court, me]);
  r = await speak("show me the basketball court");
  // the flight the top list's rows take, then the card: the proposal is selected when it lands
  await page.waitForFunction((id) => window.exit12n.tools.selected()?.id === id, court, { timeout: 20_000 }).catch(() => {});
  await settle();
  const selected = await page.evaluate(() => window.exit12n.tools.selected()?.id ?? null);
  say("A proposal by name", selected === court && r.line === "", `selected ${selected}, line "${r.line}"; by ${r.decided.by}`);

  // at desk size from here (a phone hides the dock under the card): a second person, the same court
  await page.context().close();
  ({ page } = await open(FAKE_RECOGNITION, { viewport: { width: 1440, height: 900 } }));
  me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
  mic = page.locator("#voice-mic");
  await mic.waitFor({ state: "visible", timeout: 10_000 });
  await page.waitForFunction((id) => window.exit12n.tools.submissions().some((s) => s.id === id), court, { timeout: 20_000 });
  r = await speak("show me the basketball court");
  await page.waitForFunction((id) => window.exit12n.tools.selected()?.id === id, court, { timeout: 20_000 }).catch(() => {});
  await settle();
  // a vote waits for the tap: the court has its author's +; this person's "I don't like this" adds a − only on Confirm
  const net = () => page.evaluate((id) => window.exit12n.tools.submissions().find((s) => s.id === id).votes.reduce((n, v) => n + v.dir, 0), court);
  const before = await net();
  r = await speak("I don't like this");
  const waiting = await net();
  const confirmShown = await page.locator("#voice-confirm").isVisible();
  await page.locator("#voice-confirm").click();
  await page.waitForFunction(([id, n]) => window.exit12n.tools.submissions().find((s) => s.id === id).votes.reduce((a, v) => a + v.dir, 0) !== n, [court, before], { timeout: 15_000 }).catch(() => {});
  const after = await net();
  say("A vote, only on Confirm", r.view.state === "confirm" && confirmShown && waiting === before && after === before - 1,
    `"${r.line}"; net ${before} before, ${waiting} while asking, ${after} after Confirm; by ${r.decided.by}`);

  // a new proposal waits for the tap too
  const count = () => page.evaluate(() => window.exit12n.tools.submissions().length);
  const n0 = await count();
  // what the line makes is the one thing this page then has selected: nothing of its own is selected, placed or saved while it
  // asks, and after the tap the new bench is (other pages' drawings come in with the polls, and the place check, run beside this one on the same database, places benches too)
  const selectedBefore = await page.evaluate(() => window.exit12n.tools.selected()?.id ?? null);
  r = await speak("put a bench"); // no place said: the middle of the view, as the Add menu's tap would
  const selectedAsking = await page.evaluate(() => window.exit12n.tools.selected()?.id ?? null);
  await page.locator("#voice-confirm").click();
  await page.waitForFunction((was) => { const s = window.exit12n.tools.selected(); return !!s && s.id !== was; }, selectedBefore, { timeout: 15_000 }).catch(() => {});
  const bench = await page.evaluate(() => window.exit12n.tools.selected());
  if (bench) made.push([bench.id, me]);
  say("A new proposal, only on Confirm", r.view.state === "confirm" && selectedAsking === selectedBefore && !!bench && bench.id !== selectedBefore && bench.typeId === "add-bench",
    `"${r.line}"; nothing new selected while it asked, ${bench ? `then the new ${bench.typeId}` : "nothing after Confirm"}; by ${r.decided.by}`);

  // every type the area's Add list offers is added by voice by its plain name (2026-11-16: "Add a bike rack" was decided as nothing,
  // as Riverside's list had none): the decision endpoint's answer for each, then the confirm line naming it; nothing is placed
  const choices = JSON.parse(readFileSync(new URL("../65-speak-to-the-map/choices-by-area.json", import.meta.url), "utf8"));
  const types = choices[area === "exit12n" ? "exit12n" : area].types;
  const wrong = [];
  for (const t of types.slice(0, area === "exit12n" ? 8 : 99)) {
    // a report type's own name ends in "here" ("Tree wanted here"): that is where he stands, not part of the name
    const said = `add a ${t.names[0].toLowerCase().replace(/ (near )?here$/, "")}`;
    await page.waitForTimeout(4600); // each line asks the endpoint and the index: it answers 30 requests a minute to one address
    const d = await speak(said);
    await page.evaluate(() => document.getElementById("voice-cancel")?.click());
    if (d.decided.action !== `add:${t.id}` || d.view.state !== "confirm") wrong.push(`${said} → ${d.decided.action} (${d.view.state})`);
  }
  say("Each type of the Add list by voice", wrong.length === 0, `${types.length} types${area === "exit12n" ? " (the first 8)" : ""}${wrong.length ? `; wrong: ${wrong.join("; ")}` : ", each decided as its own add and asked for the tap"}`);

  // a line to leave alone (the camera first at rest)
  await settle();
  const camBefore = await page.evaluate(() => window.exit12n.rig.state());
  const layersBefore = await layers();
  r = await speak("what's the weather like");
  await settle();
  const camAfter = await page.evaluate(() => window.exit12n.rig.state());
  say("Nothing for an off-topic line", r.line.includes("not sure") && JSON.stringify(await layers()) === JSON.stringify(layersBefore)
    && Math.hypot(camAfter.focus[0] - camBefore.focus[0], camAfter.focus[1] - camBefore.focus[1]) < 1, `"${r.line}"; the endpoint: ${r.decided.action} at ${r.decided.confidence}, by ${r.decided.by}; focus ${camBefore.focus.slice(0, 2)} then ${camAfter.focus.slice(0, 2)}; layers ${JSON.stringify(layersBefore)} then ${JSON.stringify(await layers())}`);

  await page.screenshot({ path: out });
  console.log(`shot: ${out}`);
  say("No page errors", errors.length === 0, errors.length ? errors.slice(0, 3).join(" | ") : "none");
} catch (e) {
  say("Voice", false, `stopped: ${String(e?.message ?? e).slice(0, 300)}`);
} finally {
  for (const [id, owner] of made) {
    const status = await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": owner ?? "" } }).then((r) => r.status, () => 0);
    if (status >= 300) console.log(`cleanup: DELETE ${id} answered ${status}`);
  }
  await browser.close();
}
const ok = verdicts.length > 0 && verdicts.every(Boolean);
console.log(ok ? "Speak a command: PASS" : "Speak a command: FAIL");
process.exit(ok ? 0 : 1);
