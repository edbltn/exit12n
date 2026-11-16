// node check-it-works/76-find-a-place-by-voice.mjs --url http://localhost:<your vite or build>/ --api http://127.0.0.1:<your api>/api [--device "iPhone 15"] [--gl metal|swiftshader] [--out shots/m76-place.png] [--allow-shared]
// The voice index (65-speak-to-the-map/50, POST /api/decide/place) on a phone, by touch: Playwright cannot speak, so a
// stand-in SpeechRecognition hands the page each scripted transcript as the browser would. Works on either area (the
// page says which in body[data-area]). Each place line must fly the camera to the tile of the place the endpoint found,
// and that place must be the one meant; the microphone must stay visible and tappable while a proposal's card is up
// (the dock steps aside there); a new proposal said with a place waits for Confirm and lands at that place; where the
// browser has no speech recognition the same button opens a line to type in, which goes the same way. Whatever the
// check draws it deletes again. Refuses the shared stack unless --allow-shared.
import { chromium, devices } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const out = opt("--out", "shots/m76-place.png");
mkdirSync(dirname(out), { recursive: true });
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("tip", "0");
const device = devices[opt("--device", "iPhone 15")];
let api = opt("--api", null);
const verdicts = [];
const say = (name, ok, detail) => { verdicts.push(ok); console.log(`${name}: ${ok ? "PASS" : "FAIL"} (${detail})`); };

/** Per area: lines and the place each must reach (by the index's id), and a new proposal said with a place. */
const LINES = {
  exit12n: [["St. Clair entrance", "saint-clair-place"], ["north end of the ramp", "north-end-of-the-ramp"], ["grant's tomb", "general-grant-national-memorial"],
    ["the bottom of the off-ramp", "south-end-of-the-ramp"], ["the skate park", "skate-park-and-basketball-courts"]],
  "riverside-85-120": [["the bench by the 96th Street steps", "stairs-at-w-96th-st"], ["near the Soldiers' and Sailors' Monument", "soldiers-and-sailors-monument"],
    ["the hippo playground", "hippo-playground"], ["where kids ride skateboards up near the hundred and tenth", "skate-park-and-basketball-courts"]],
};
const ADD = { exit12n: ["put a bench at the north end of the ramp", "north-end-of-the-ramp"], "riverside-85-120": ["put a bench by the 96th street steps", "stairs-at-w-96th-st"] };
const TYPED = { exit12n: ["the saint clair stairs", "saint-clair-stairs"], "riverside-85-120": ["the dinosaur playground", "dinosaur-playground"] };

const FAKE_RECOGNITION = () => {
  class FakeRecognition {
    constructor() { this.lang = ""; this.interimResults = false; this.maxAlternatives = 1; this.continuous = false; this.onresult = null; this.onerror = null; this.onend = null; }
    start() { window.__listening = this; }
    stop() { this.onend?.(); window.__listening = null; }
    abort() { this.stop(); }
  }
  window.SpeechRecognition = FakeRecognition;
  window.webkitSpeechRecognition = FakeRecognition;
  window.__speak = (text) => {
    const r = window.__listening;
    if (!r) return false;
    r.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] });
    const arrow = document.getElementById("voice-send"); // voice mode (2026-11-16): nothing is acted on until the arrow is tapped
    if (arrow && !arrow.closest("[hidden]")) arrow.click(); else r.stop();
    return true;
  };
};
const NO_RECOGNITION = () => { delete window.SpeechRecognition; delete window.webkitSpeechRecognition; Object.defineProperty(window, "webkitSpeechRecognition", { value: undefined }); Object.defineProperty(window, "SpeechRecognition", { value: undefined }); };

const gl = opt("--gl", "swiftshader"); // metal: this Mac's GPU, still headless (as 26-feel-the-load.mjs); about 45 s instead of 150
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];
const browser = await chromium.launch({ headless: true, args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
const made = [];
let me = null;
try {
  const errors = [];
  async function open(init, geo = null) {
    const ctx = await browser.newContext({ ...device, hasTouch: true, ...(geo ? { geolocation: geo, permissions: ["geolocation"] } : {}) });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errors.push(`console: ${m.text().slice(0, 300)}`); });
    page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
    await page.addInitScript(init);
    await page.addInitScript(() => { try { localStorage.setItem("exit12n.name", "Place check"); } catch { /* storage off */ } });
    await page.goto(url.toString(), { waitUntil: "load" });
    await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
    await page.waitForTimeout(12_000); // the page polls for presence: load plus a quiet spell, never networkidle
    const skip = page.locator("#name-skip");
    if (await skip.isVisible().catch(() => false)) await skip.tap();
    return { ctx, page };
  }
  const settle = async (page, to, near = 25) => {
    const until = Date.now() + 25_000;
    const focus = () => page.evaluate(() => window.exit12n.rig.state().focus);
    while (Date.now() < until) {
      const f = await focus();
      if (Math.hypot(f[0] - to[0], f[1] - to[1]) < near) break;
      await page.waitForTimeout(250);
    }
    let last = null, still = 0;
    while (Date.now() < until && still < 2) {
      const f = await focus();
      still = last && Math.hypot(f[0] - last[0], f[1] - last[1]) < 0.05 ? still + 1 : 0;
      last = f;
      await page.waitForTimeout(400);
    }
    return page.evaluate(() => window.exit12n.rig.state());
  };
  /** Tap the microphone (a touch), speak a line, and wait for both answers and the line said back. */
  async function speak(page, text) {
    await page.locator("#voice-mic").tap();
    await page.waitForFunction(() => !!window.__listening, null, { timeout: 5_000 });
    const found = page.waitForResponse((r) => r.url().endsWith("/decide/place"), { timeout: 20_000 });
    await page.evaluate((t) => window.__speak(t), text);
    const placed = await (await found).json();
    // a line carried out in plain sight says nothing (2026-11-16), so idle ends the wait too
    const view = await (await page.waitForFunction(() => { const v = window.exit12n.voice.view(); return ["said", "confirm", "idle"].includes(v.state) ? v : null; }, null, { timeout: 20_000 })).jsonValue();
    return { placed, line: view.line };
  }
  /** Is the microphone on screen and the topmost thing where a finger would tap it? */
  const tappable = (page) => page.evaluate(() => {
    const m = document.getElementById("voice-mic");
    const r = m?.getBoundingClientRect();
    if (!r || r.width === 0) return { ok: false, why: "not shown" };
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { ok: !!hit && (hit === m || m.contains(hit)), why: `${Math.round(r.width)}×${Math.round(r.height)} at ${Math.round(r.left)},${Math.round(r.top)}; topmost ${hit?.id || hit?.className || hit?.tagName}` };
  });

  let { ctx, page } = await open(FAKE_RECOGNITION);
  if ((!api || new URL(api).port === "5112" || url.port === "5173") && !args.includes("--allow-shared")) throw new Error(`refusing the shared stack (${url.host}, API ${api}): pass your own --url/--api, or --allow-shared`);
  const area = (await page.evaluate(() => document.body.dataset.area)) || "exit12n";
  console.log(`area ${area}, device ${opt("--device", "iPhone 15")}`);
  me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
  let t = await tappable(page);
  say("The microphone, on a phone", t.ok, t.why);

  for (const [line, want] of LINES[area]) {
    const r = await speak(page, line);
    const centre = r.placed.place?.centre;
    const cam = centre ? await settle(page, centre) : await page.evaluate(() => window.exit12n.rig.state());
    const off = centre ? Math.hypot(cam.focus[0] - centre[0], cam.focus[1] - centre[1]) : Infinity;
    say(`"${line}"`, r.placed.place?.id === want && off < 25 && r.line === "",
      `found ${r.placed.place?.id ?? r.placed.status} by ${r.placed.by} (want ${want}); camera ${off.toFixed(1)} m from tile ${r.placed.place?.tile}; "${r.line}"`);
  }

  // a proposal's card up: the dock steps aside, the microphone must not
  const pin = await page.evaluate(async () => {
    const { tools, grid, rig } = window.exit12n;
    const [x, y] = rig.state().focus;
    tools.select(null); tools.setMode("place"); await tools.setStyle({ typeId: "add-bench" });
    const s = await tools.placeDot(grid.local.toLatLon(x + 8, y + 8));
    tools.setMode("select"); tools.select(s.id);
    return s.id;
  });
  made.push([pin, me]);
  await page.waitForFunction(() => [...document.querySelectorAll("#rail > .card")].some((c) => !c.hidden), null, { timeout: 10_000 }).catch(() => {});
  t = await tappable(page);
  const dockHidden = await page.evaluate(() => { const c = getComputedStyle(document.getElementById("dock")); return c.display === "none" || c.visibility === "hidden"; }); // hidden where it stands since the layout pass
  say("Tappable with a card up", t.ok, `${t.why}; the dock ${dockHidden ? "stepped aside" : "still shown"}`);
  const [line0, want0] = LINES[area][0];
  const r0 = await speak(page, line0);
  say("A place with a card up", r0.placed.place?.id === want0 && r0.line === "", `"${r0.line}"`);
  await page.evaluate(() => window.exit12n.tools.select(null));

  // a new proposal at a named place: the camera shows it, Confirm puts it there
  const [addLine, addWant] = ADD[area];
  const n0 = await page.evaluate(() => window.exit12n.tools.submissions().length);
  const ra = await speak(page, addLine);
  const asking = await page.evaluate(() => window.exit12n.tools.submissions().length);
  const confirm = page.locator("#voice-confirm");
  const confirmShown = await confirm.isVisible();
  if (confirmShown) await confirm.tap();
  await page.waitForFunction((n) => window.exit12n.tools.submissions().length > n, n0, { timeout: 15_000 }).catch(() => {});
  const bench = await page.evaluate(() => {
    const s = window.exit12n.tools.selected();
    if (!s) return null;
    const [x, y] = s.coords[0]; // local metres
    return { id: s.id, typeId: s.typeId, x, y };
  });
  if (bench) made.push([bench.id, me]);
  const c = ra.placed.place?.centre;
  const dist = bench && c && Number.isFinite(bench.x) ? Math.hypot(bench.x - c[0], bench.y - c[1]) : null;
  say("A new proposal at the place said, on Confirm", ra.placed.place?.id === addWant && confirmShown && asking === n0 && bench?.typeId === "add-bench" && (dist === null || dist < 30),
    `"${ra.line}"; ${n0} drawings, ${asking} while asking; new ${bench?.typeId} ${dist === null ? "(position not read)" : `${dist.toFixed(1)} m from the tile's centre`}`);
  // ── Eric's lines of 2026-11-16, word for word (Riverside): a thing and a place in one line, "here", the note ──
  if (area === "riverside-85-120") {
    const state = () => page.evaluate(() => ({ n: window.exit12n.tools.submissions().length, focus: window.exit12n.rig.state().focus }));
    /** Say a line and wait for its answer (a line with "here" asks no index), then the line shown. */
    async function say1(text) {
      await page.locator("#voice-mic").tap();
      await page.waitForFunction(() => !!window.__listening, null, { timeout: 5_000 });
      await page.evaluate((t) => window.__speak(t), text);
      return (await page.waitForFunction(() => { const v = window.exit12n.voice.view(); return ["said", "confirm", "idle"].includes(v.state) ? v : null; }, null, { timeout: 30_000 })).jsonValue();
    }
    const confirmAndRead = async (n0) => {
      await page.locator("#voice-confirm").tap();
      await page.waitForFunction((n) => window.exit12n.tools.submissions().length > n, n0, { timeout: 15_000 });
      return page.evaluate(() => { const s = window.exit12n.tools.selected(); return s && { id: s.id, typeId: s.typeId, widthM: s.widthM, note: s.note, at: [s.coords[0][0], s.coords[0][1]] }; });
    };
    const there = await page.evaluate(async () => { const t = await window.exit12n.tools.whatIsThere(); return t.things.filter((x) => x.kind === "court" && x.sport === "tennis" && x.y > 1100).map((x) => ({ x: x.x, y: x.y, ring: x.ring })); });
    const inRing = (p, ring) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, yi] = ring[i], [xj, yj] = ring[j]; if ((yi > p[1]) !== (yj > p[1]) && p[0] < xi + ((p[1] - yi) * (xj - xi)) / (yj - yi)) c = !c; } return c; };
    for (const line of ["Add a bike rack near the tennis courts on the north end", "Add a bike rack to the tennis courts on the north end"]) {
      const s0 = await state();
      const v = await say1(line);
      const asked = v.state === "confirm" && /bike (rack|parking)/i.test(v.line) && /beside/.test(v.line) && /120th/.test(v.line);
      const rack = asked ? await confirmAndRead(s0.n) : null;
      if (rack) made.push([rack.id, me]);
      const cam = rack ? await settle(page, rack.at, 40) : null;
      const onTop = rack && there.some((c) => c.ring && inRing(rack.at, c.ring));
      const near = rack && Math.min(...there.map((c) => Math.hypot(c.x - rack.at[0], c.y - rack.at[1])));
      say(`"${line}"`, !!rack && rack.typeId === "add-bike-parking" && !onTop && near < 90 && Math.hypot(cam.focus[0] - rack.at[0], cam.focus[1] - rack.at[1]) < 60 && rack.note === null,
        `asked "${v.line}"; placed ${rack?.typeId} ${rack ? rack.at.map(Math.round) : ""}, ${near ? near.toFixed(0) : "?"} m from the nearest of the W 120th St courts' centres, ${onTop ? "ON a court" : "beside them"}; view ${cam ? cam.focus.slice(0, 2).map(Math.round) : "?"}; note ${rack?.note}`);
    }
    const s1 = await state();
    const vb = await say1("add a bench by the hippo playground");
    const bench = vb.state === "confirm" ? await confirmAndRead(s1.n) : null;
    if (bench) made.push([bench.id, me]);
    // the index is the API's own file, not a page's: read from the tree this check runs in
    const hippo = JSON.parse(readFileSync(new URL("../65-speak-to-the-map/data/riverside-85-120/voice-index.json", import.meta.url), "utf8")).root.children.flatMap((b) => b.children).flatMap((s) => s.places).find((p) => p.id === "hippo-playground");
    const hd = bench && hippo ? Math.hypot(bench.at[0] - hippo.x, bench.at[1] - hippo.y) : null;
    say("\"add a bench by the hippo playground\"", bench?.typeId === "add-bench" && hd !== null && hd > 3 && hd < 80, `asked "${vb.line}"; the bench ${hd === null ? "not placed" : `${hd.toFixed(0)} m from the playground's centre`}`);

    // "here": inside the map, just outside it, far outside it, and with location off (a context of its own for each)
    const region = JSON.parse(readFileSync(new URL("../10-fetch-the-ground/data/riverside-85-120/region.json", import.meta.url), "utf8")).neighbourhood.outlines[0];
    const tip = region.reduce((a, p) => (p[1] > a[1] ? p : a));
    const out = (d) => { const m = Math.hypot(tip[0], tip[1]); return [tip[0] + (tip[0] / m) * d, tip[1] + (tip[1] / m) * d]; };
    const inside = [tennisCentre(there)[0], tennisCentre(there)[1]];
    function tennisCentre(list) { return [list[0].x, list[0].y]; }
    const toGeo = (xy) => page.evaluate((p) => { const ll = window.exit12n.grid.local.toLatLon(p[0], p[1]); return { latitude: ll.lat, longitude: ll.lon, accuracy: 10 }; }, xy);
    const geos = { inside: await toGeo(inside), edge: await toGeo(out(60)), far: await toGeo(out(1500)) };
    await ctx.close();
    for (const [name, g] of Object.entries(geos)) {
      for (const line of ["Add a water fountain where I'm at", "Place a water fountain here"]) {
        ({ ctx, page } = await open(FAKE_RECOGNITION, g));
        me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
        const s = await state();
        const v = await say1(line);
        let made1 = null;
        if (v.state === "confirm") made1 = await confirmAndRead(s.n);
        if (made1) made.push([made1.id, me]);
        const d = made1 ? Math.hypot(made1.at[0] - (name === "inside" ? inside[0] : out(60)[0]), made1.at[1] - (name === "inside" ? inside[1] : out(60)[1])) : null;
        const after = await page.evaluate(() => window.exit12n.voice.view().line);
        const want = name === "far" ? v.state === "said" && /too far/.test(v.line) && !made1
          : name === "inside" ? !!made1 && made1.typeId === "drinking-fountain" && made1.widthM < 3 && d < 6 && made1.note === null && after === ""
          : !!made1 && made1.typeId === "drinking-fountain" && /just outside the map/.test(v.line) && /placed at its edge/.test(after) && d < 80;
        say(`"${line}", ${name === "inside" ? "inside the map" : name === "edge" ? "just outside it" : "far outside it"}`, want,
          `asked "${v.line}"; ${made1 ? `placed ${made1.typeId} ${made1.widthM} m wide ${d.toFixed(0)} m from where expected, shown after: "${after}"` : "nothing placed"}`);
        await ctx.close();
      }
    }
    ({ ctx, page } = await open(FAKE_RECOGNITION));
    me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
    await page.waitForTimeout(3000); // the drawings read in
    const nOff = (await state()).n;
    const off = await say1("Place a water fountain here");
    say("\"here\" with location off", off.state === "said" && /Location is off|Could not find/.test(off.line) && (await state()).n === nOff && !(await page.locator("#voice-confirm").isVisible()), `"${off.line}"; nothing placed, no tap offered`);
    // the spoken description is the note, only a plain name leaves it empty
    ({ ctx, page } = await open(FAKE_RECOGNITION, geos.inside));
    me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
    const s2 = await state();
    const vn = await say1("Place a drinking fountain with a bottle filler here");
    const nf = vn.state === "confirm" ? await confirmAndRead(s2.n) : null;
    if (nf) made.push([nf.id, me]);
    // the note is a second save after the placement: on a slow API it lands a moment later
    const noted = nf ? await page.waitForFunction((id) => { const s = window.exit12n.tools.submissions().find((x) => x.id === id); return s?.note ? s.note : null; }, nf.id, { timeout: 15_000 }).then((h) => h.jsonValue()).catch(() => null) : null;
    say("The description becomes the note", noted === "A drinking fountain with a bottle filler", `note ${JSON.stringify(noted)}`);
  }

  await page.screenshot({ path: out });
  console.log(`shot: ${out}`);
  await ctx.close();

  // no speech recognition: the same button opens a line to type in
  ({ ctx, page } = await open(NO_RECOGNITION));
  await page.locator("#voice-mic").tap();
  const input = page.locator("#voice-input");
  const shown = await input.isVisible().catch(() => false);
  const [typed, wantTyped] = TYPED[area];
  let typedPlace = null, typedOff = Infinity;
  if (shown) {
    await input.fill(typed);
    const found = page.waitForResponse((r) => r.url().endsWith("/decide/place"), { timeout: 20_000 });
    await input.press("Enter");
    typedPlace = (await (await found).json()).place;
    if (typedPlace?.centre) {
      const cam = await settle(page, typedPlace.centre);
      typedOff = Math.hypot(cam.focus[0] - typedPlace.centre[0], cam.focus[1] - typedPlace.centre[1]);
    }
  }
  say("Typing where there is no speech", shown && typedPlace?.id === wantTyped && typedOff < 25, `field ${shown ? "shown" : "absent"}; "${typed}" → ${typedPlace?.id} (want ${wantTyped}), camera ${typedOff.toFixed(1)} m off`);
  await ctx.close();
  say("No page errors", errors.length === 0, errors.length ? errors.slice(0, 3).join(" | ") : "none");
} catch (e) {
  say("Find a place by voice", false, `stopped: ${String(e?.message ?? e).slice(0, 300)}`);
  for (const c of browser.contexts()) for (const p of c.pages()) await p.screenshot({ path: out.replace(/\.png$/, "-stopped.png") }).catch(() => {});
} finally {
  for (const [id, owner] of made) {
    const status = await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": owner ?? "" } }).then((r) => r.status, () => 0);
    if (status >= 300) console.log(`cleanup: DELETE ${id} answered ${status}`);
  }
  await browser.close();
}
const ok = verdicts.length > 0 && verdicts.every(Boolean);
console.log(ok ? "Find a place by voice: PASS" : "Find a place by voice: FAIL");
process.exit(ok ? 0 : 1);
