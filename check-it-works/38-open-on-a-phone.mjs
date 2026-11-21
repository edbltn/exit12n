// node check-it-works/38-open-on-a-phone.mjs [--url http://localhost:5173/] [--api <the votes API; default: the one the page calls>] [--shots dir]
// Eric's ask of 2026-11-10: someone scans the poster at the north end of the ramp and opens the page on a phone; it is
// a map with almost nothing on it, looking down the ramp, where a tap on a proposal shows a big − and +. Driven
// headlessly on an emulated iPhone 13 (Chromium, touch) and a Pixel 7, with real taps:
//   First view: no proposal in the address, the camera opens looking down the off-ramp from its north end (heading
//     34° ± 4, pitch 20° to 35°, the focus within 10 m of the first view); no camera tip; the name plate asks once (2026-11-16) and Skip puts it away.
//   Detail: on the first view the terrain keeps under 200 k vertices and no tree original draws; once the camera moves
//     away the full detail is back.
//   Tips: a finger's tap on the trees-and-buildings switch leaves no tip on screen, and nothing over the hint line.
//   Roadbed: on the first view with the trees on, the off-ramp's centreline, projected and sampled every 10 m, shows
//     the same colour as with the trees off on most samples (the crowns in the way are left out until the first move).
//   Bar: the top bar holds the name and at most three controls and never says "Live"; every control in it and in the
//     dock is at least 44 px both ways; the dock sits in the lower half; nothing covers the middle of the map. With the
//     one bar (Exit 12N since 2026-11-20) the three are the hamburger, Add and the microphone, the dock is gone and the
//     map's cluster (Home, Show where I am) is what sits low; Top proposals and Show existing objects are rows of the
//     hamburger, which every tap below opens to reach them.
//   Tap: a tap on a proposal (seeded by this check) opens its card with − and + and the count between them.
//   Vote: + raises the count by one and shows pressed; pressed again takes it back.
//   Address: the address carries the proposal (?p=<short id>-<slug>); reloading it reopens the card.
//   List: Top proposals opens the ranked list without covering the map before; a row flies there (planned under
//     2.5 s, landed, the focus on the proposal, looking along the path) and opens its card; Next steps on; Back and
//     Forward move between them. With the panel (2026-11-19, Exit 12N) the list is the panel's Top view (#panel-top),
//     closed before the tap, and the card's ‹ › are gone: a swipe across the card (to the right: back a proposal)
//     steps instead. Without it (an area that keeps the windows: Riverside) the popover list and ‹ › as before.
//     Each seeded proposal has its own author, so both are a first placement (phase 1) that a fresh visitor sees.
//   Share: the card's Share hands the phone's share sheet the proposal's address.
//   Trees: the map's switch hides the trees and the buildings, a reload keeps them hidden, and it shows them again.
//   Gone: an address naming a proposal that no longer exists opens the first view with one quiet line saying so.
//   Pixel: the same bar on a Pixel 7.  Reduced motion: under prefers-reduced-motion the flight takes no time.
// The proposals it seeds go to the page's own API (or --api) under a voter of its own, and are deleted in a `finally`.
// Refuses the shared API (:5112) unless --allow-shared. Run it under the machine-wide lock:
//   lockf -k -t 1200 /tmp/exit12n-headless.lock node check-it-works/38-open-on-a-phone.mjs --url … --api …
import { chromium, devices } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const shots = opt("--shots", opt("--out", "shots/38-open-on-a-phone.png").replace(/\.png$/, ""));
mkdirSync(shots, { recursive: true });
const base = new URL(opt("--url", "http://localhost:5173/"));
let api = opt("--api", null);
if (/:5112\b/.test(api ?? base.toString()) && !args.includes("--allow-shared")) { console.error("Refusing the shared API (:5112): pass --api to your own, or --allow-shared"); process.exit(2); }
const FIRST = { x: -86, y: -86, heading: 34 }; // 20-show-the-ground/36-open-at-the-ramp.ts
const GONE = "That proposal is no longer on the map";
const t0 = Date.now();

const gl = opt("--gl", "swiftshader"); // metal: this Mac's GPU, still headless (as 74)
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];
const browser = await chromium.launch({ headless: true, args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
async function step(name, fn) { try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; } }
const angleDiff = (a, b) => Math.abs((((a - b) % 360) + 540) % 360 - 180);

const author = `check38-${Math.random().toString(36).slice(2)}-author`;
const seeded = [];
let page;

/** A phone context: the device, its touch, the share sheet stubbed so the check can read what it was handed. */
async function phone(device, extra = {}, asked = true) {
  const context = await browser.newContext({ ...devices[device], ...extra });
  await context.addInitScript(() => { navigator.share = (d) => { window.__shared = d; return Promise.resolve(); }; });
  // a first visit is asked its name (80); only the first page here is one, the others have answered
  if (asked) await context.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } });
  // the sign-in prompt (under the bar on every signed-out load where accounts are on; check 89 reads it) is put away as it appears
  await context.addInitScript(() => { new MutationObserver(() => document.getElementById("prompt-not-now")?.click()).observe(document, { childList: true, subtree: true }); });
  const p = await context.newPage();
  p.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
  p.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  p.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !m.text().includes("ERR_CONNECTION_RESET")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  return p;
}
const ready = (p) => p.waitForFunction(() => window.exit12n?.state?.phase === "ready" && !!window.exit12n.visits, null, { timeout: 240_000 });
const open = async (p, query = "") => { await p.goto(new URL(query, base).toString(), { waitUntil: "load" }); await ready(p); };
const need = (p, what, fn, arg, ms = 15_000) => p.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => { throw new Error(`${what}: not within ${ms / 1000} s`); });
const shot = (p, name) => p.screenshot({ path: `${shots}/${name}.png`, timeout: 60_000 }).catch((e) => console.log(`screenshot ${name} skipped: ${firstLine(e)}`));
let panel = false; // the one panel (2026-11-19) rather than the windows: set by the List step
/** A finger's horizontal swipe from the middle of `sel` by `dx` px (CDP touch, so the page sees touch pointers). */
const swipe = async (p, sel, dx) => {
  const b = await p.locator(sel).first().boundingBox(); if (!b) throw new Error(`${sel} is not on screen`);
  const cdp = await p.context().newCDPSession(p), x = b.x + b.width / 2, y = b.y + b.height / 2;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let i = 1; i <= 8; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + (dx * i) / 8, y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
};
// A tap on a control wherever the page keeps it. With the one bar (Exit 12N since 2026-11-20) only the name, the hamburger,
// Add and the microphone are on screen; Top proposals, Show existing objects and the rest are worded rows of the hamburger
// (#layers, opened by #layers-button): a control that is not on screen is reached by opening the hamburger, and the
// hamburger is put away after the tap.
const tapOn = async (p, sel) => { const l = p.locator(sel).first(); await l.scrollIntoViewIfNeeded().catch(() => {}); const b = await l.boundingBox(); if (!b) throw new Error(`${sel} is not on screen`); await p.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); };
const onScreen = (p, sel) => p.evaluate((sel) => { const e = document.querySelector(sel); if (!e) return false; const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && !e.closest("[hidden]"); }, sel);
const menuOpen = (p) => p.evaluate(() => { const m = document.getElementById("layers"); return !!m && !m.hidden; });
const tapAt = async (p, sel) => {
  let viaMenu = false;
  if (sel !== "#layers-button" && !(await onScreen(p, sel)) && await p.evaluate((sel) => !!document.querySelector(sel)?.closest("#layers"), sel)) {
    if (!(await menuOpen(p))) { await tapOn(p, "#layers-button"); await p.waitForTimeout(250); }
    viaMenu = true;
  }
  await tapOn(p, sel);
  if (viaMenu) { await p.waitForTimeout(250); if (await menuOpen(p)) { await tapOn(p, "#layers-button"); await p.waitForTimeout(250); } }
};
// The trees and the buildings together: the dock's one switch (Riverside), or, with the one bar, the eye's two (the bar's second
// row since 2026-11-21): open it, tap Trees and Buildings, put it away.
const tapBoth = async (p) => {
  if (await p.evaluate(() => !!document.getElementById("trees-buildings"))) return tapAt(p, "#trees-buildings");
  await tapOn(p, "#eye-button"); await p.waitForTimeout(250);
  await tapOn(p, '#eye-plate label:has(input[data-layer="trees"])');
  await tapOn(p, '#eye-plate label:has(input[data-layer="buildings"])');
  await tapOn(p, "#eye-button"); await p.waitForTimeout(250);
};

/** The bar, the dock and the middle of the map, as a visitor's thumb meets them. */
async function barFacts(p) {
  return p.evaluate(() => {
    const shown = (el) => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
    const controls = (root) => [...(root?.querySelectorAll("button, a, input") ?? [])].filter(shown);
    // what sits low on the map: the dock, or with the one bar the map's cluster (Home, Show where I am)
    const bar = document.getElementById("toolbar"), dock = document.getElementById("dock") ?? document.getElementById("map-cluster");
    const small = [...controls(bar), ...controls(dock)].map((c) => ({ id: c.id || c.textContent.trim().slice(0, 20), r: c.getBoundingClientRect() })).filter((c) => c.r.width < 44 || c.r.height < 44).map((c) => `${c.id} ${Math.round(c.r.width)}×${Math.round(c.r.height)}`);
    const dockControls = controls(dock), mid = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    return { barText: bar.innerText.replace(/\s+/g, " ").trim(), barControls: controls(bar).length, small,
      dockLow: dockControls.length > 0 && dockControls.every((c) => c.getBoundingClientRect().top > innerHeight / 2),
      middle: mid?.tagName === "CANVAS" || !!mid?.closest("#labels"), midWas: mid ? `${mid.tagName}#${mid.id}` : "nothing" };
  });
}

try {
  // ── first view, the bar ──
  page = await phone("iPhone 13", {}, false);
  await open(page, "?");
  if (/:5112\b/.test(api ?? "") && !args.includes("--allow-shared")) throw new Error(`the page calls the shared API (${api}): pass --url to your own stack`);
  await page.waitForTimeout(1500);
  await shot(page, "1-first-view");
  await step("First view", async () => {
    const f = await page.evaluate(() => ({ cam: window.exit12n.state.camera, plate: !document.getElementById("name-plate")?.hidden, tip: !!document.getElementById("camera-tip") && !document.getElementById("camera-tip").hidden }));
    const off = Math.hypot(f.cam.focus[0] - FIRST.x, f.cam.focus[1] - FIRST.y);
    // where the area asks (its file's `askName`: Riverside), a first visit is asked its name once and Skip puts the plate
    // away for good; where it does not (Exit 12N), nobody is asked
    const area = await page.evaluate(() => document.body.dataset.area ?? "");
    const asks = !!area && JSON.parse(readFileSync(new URL(`../10-fetch-the-ground/areas/${area}.json`, import.meta.url), "utf8")).askName === true;
    if (f.plate) await tapAt(page, "#name-skip");
    await page.waitForTimeout(400);
    const gone = await page.evaluate(() => !!document.getElementById("name-plate")?.hidden);
    const ok = angleDiff(f.cam.heading, FIRST.heading) <= 4 && f.cam.pitch >= 20 && f.cam.pitch <= 35 && off <= 10 && f.plate === asks && gone && !f.tip;
    say("First view", ok, `heading ${f.cam.heading}°, pitch ${f.cam.pitch}°, focus ${off.toFixed(1)} m from the first view, ${asks ? "the name plate asked once and Skip put it away" : "no name question (this area does not ask)"}, no tip`, JSON.stringify({ ...f, asks, gone }));
  });
  await step("Bar", async () => {
    const b = await barFacts(page);
    const ok = !/\bLive\b/.test(b.barText) && b.barControls <= 3 && !b.small.length && b.dockLow && b.middle;
    say("Bar", ok, `"${b.barText}", ${b.barControls} controls, all ≥ 44 px, the dock in the lower half, the middle clear`, JSON.stringify(b));
  });

  await step("Tips", async () => {
    const facts = () => page.evaluate(() => {
      const tip = document.getElementById("instant-tip"), hint = document.getElementById("first-hint");
      const tipShown = !!tip && !tip.hidden && tip.getBoundingClientRect().width > 0;
      const h = hint?.getBoundingClientRect();
      // anything drawn over the hint line: a plate, the tip, a popover (the dock's own row sits below it)
      const over = h && h.width ? [...document.querySelectorAll(".plate, #instant-tip, .popover")].filter((el) => {
        const r = el.getBoundingClientRect(), s = getComputedStyle(el);
        return !el.hidden && s.display !== "none" && s.visibility !== "hidden" && r.width > 0 && r.left < h.right && r.right > h.left && r.top < h.bottom && r.bottom > h.top;
      }).map((el) => el.id || el.className) : [];
      return { tipShown, hint: !!h?.width, over };
    });
    await tapBoth(page);
    await page.waitForTimeout(700);
    const afterOff = await facts();
    await tapBoth(page);
    await page.waitForTimeout(700);
    const afterOn = await facts();
    await shot(page, "1b-after-taps");
    const ok = !afterOff.tipShown && !afterOn.tipShown && afterOff.hint && !afterOff.over.length && !afterOn.over.length;
    say("Tips", ok, "two taps on the trees switch: no tip, nothing over the hint line", JSON.stringify({ afterOff, afterOn }));
  });

  // ── two proposals of the check's own: a court in view of the first view, and a path down the ramp ──
  await page.evaluate(async ({ author }) => {
    const r = (v) => Math.round(v * 100) / 100;
    const z = async (x, y) => { const { lat, lon } = window.exit12n.grid.local.toLatLon(x, y); return r(await window.exit12n.sampleHeight(lat, lon)); };
    window.__seed = { court: { id: crypto.randomUUID(), kind: "point", typeId: "tennis-court", widthM: 11, lengthM: 24, shape: "square", rotationDeg: 34, color: "#447eaf", coords: [[-98, -104, await z(-98, -104)]] } };
    const a = [-150, -175], b = [-190, -238], mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    window.__seed.path = { id: crypto.randomUUID(), kind: "line", typeId: "add-bike-lane", widthM: 2.3, color: "#2e9e5b",
      coords: [[...a, await z(...a)], [...mid, await z(...mid)], [...b, await z(...b)]], waypoints: [[...a, await z(...a)], [...b, await z(...b)]] };
    void author;
  }, { author });
  const seed = await page.evaluate(() => window.__seed);
  const post = (path, voter, body) => fetch(`${api}${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Voter-Id": voter }, body: JSON.stringify(body) }).then((r) => { if (!r.ok) throw new Error(`POST ${path} ${r.status}`); return r.json(); });
  for (const [k, s] of Object.entries(seed)) { await post("/submissions", `${author}-${k}`, s); seeded.push({ id: s.id, by: `${author}-${k}` }); for (let i = 0; i < (k === "court" ? 9 : 8); i++) await post(`/submissions/${s.id}/vote`, `${author}-up-${k}-${i}`, { dir: 1 }); }
  await page.evaluate(() => window.exit12n.tools.refresh());
  await need(page, "the seeded proposals on the map", (ids) => ids.every((id) => window.exit12n.tools.visible().some((s) => s.id === id)), seeded.map((x) => x.id));
  await page.evaluate(() => window.exit12n.tools.modelsSettled());

  // ── tap, vote, the address ──
  const countOf = () => page.evaluate(() => document.getElementById("cast-count")?.textContent ?? null);
  await step("Tap", async () => {
    const at = await page.evaluate(({ x, y }) => window.exit12n.screenOf(x, y), { x: seed.court.coords[0][0], y: seed.court.coords[0][1] });
    await page.touchscreen.tap(at.x, at.y);
    await need(page, "the court's card", (id) => window.exit12n.state.selectedSubmissionId === id && !document.getElementById("draw-card").hidden, seed.court.id);
    await page.waitForTimeout(800);
    await shot(page, "2-card");
    const c = await page.evaluate(() => ({ down: !!document.querySelector("#draw-card #cast-down"), up: !!document.querySelector("#draw-card #cast-up"), count: document.getElementById("cast-count")?.textContent, name: document.querySelector("#draw-card .name")?.textContent }));
    say("Tap", c.down && c.up && c.count === "+10", `"${c.name}": − ${c.count} +`, JSON.stringify(c));
  });
  await step("Vote", async () => {
    await tapAt(page, "#cast-up");
    await need(page, "the count to rise", () => document.getElementById("cast-count")?.textContent === "+11" && document.getElementById("cast-up")?.getAttribute("aria-pressed") === "true");
    const up = await countOf();
    await tapAt(page, "#cast-up");
    await need(page, "my vote taken back", () => document.getElementById("cast-count")?.textContent === "+10" && document.getElementById("cast-up")?.getAttribute("aria-pressed") === "false");
    say("Vote", true, `+10 → ${up} (pressed) → ${await countOf()}`);
  });
  await step("Address", async () => {
    const href = page.url(), p = new URL(href).searchParams.get("p") ?? "";
    const short = seed.court.id.replace(/-/g, "").slice(0, 8);
    if (!p.startsWith(short) || !p.includes("tennis-court")) throw new Error(`the address says p=${p}`);
    await page.reload({ waitUntil: "load" }); await ready(page);
    await need(page, "the card to reopen after the reload", (id) => window.exit12n.state.selectedSubmissionId === id && !document.getElementById("draw-card").hidden, seed.court.id, 30_000);
    say("Address", true, `?p=${p}, reopened after a reload`);
  });
  await page.evaluate(() => window.exit12n.tools.select(null));

  // ── the top proposals, the flight, the steps, Back and Forward ──
  await step("List", async () => {
    panel = await page.evaluate(() => !!document.querySelector("#rail[data-panel]"));
    const list = panel ? "#panel-top" : "#top-list";
    const shown = (sel) => { const b = document.querySelector(sel); return !!b && !b.hidden && !b.closest("[hidden]") && b.getBoundingClientRect().height > 0; };
    const closedCovers = await page.evaluate(shown, list);
    await tapAt(page, "#top-button");
    await need(page, "the list", (sel) => { const b = document.querySelector(sel); return !!b && !b.hidden && !b.closest("[hidden]") && b.getBoundingClientRect().height > 0 && document.querySelectorAll(`${sel} .top-row`).length >= 2; }, list);
    await shot(page, "3-list");
    const rows = await page.evaluate((sel) => [...document.querySelectorAll(`${sel} .top-row`)].map((b) => ({ id: b.dataset.id, count: b.querySelector(".count")?.textContent })), list);
    if (rows[0]?.id !== seed.court.id || rows[1]?.id !== seed.path.id) throw new Error(`the list starts ${JSON.stringify(rows.slice(0, 3))}`);
    await tapAt(page, "#top-row-2");
    await need(page, "the flight to land and the card to open", (id) => window.exit12n.state.selectedSubmissionId === id && !!window.exit12n.visits.lastFlight, seed.path.id, 30_000);
    await page.waitForTimeout(600);
    await shot(page, "4-flown");
    const f = await page.evaluate((mid) => {
      // with the panel the flight frames inside what the panel leaves of the map (contract 9): the path's middle on screen,
      // under the bar and above the bottom panel, rather than under the camera's focus
      const bar = document.getElementById("toolbar")?.getBoundingClientRect(), rail = document.getElementById("rail")?.getBoundingClientRect();
      const at = window.exit12n.screenOf(mid[0], mid[1]);
      return { flight: window.exit12n.visits.lastFlight, cam: window.exit12n.state.camera, url: location.href, at, barBottom: bar?.bottom ?? 0, railTop: rail && rail.height > 0 ? rail.top : innerHeight, w: innerWidth };
    }, seed.path.coords[1]);
    const [a, b] = [seed.path.waypoints[0], seed.path.waypoints[1]], mid = seed.path.coords[1];
    const along = (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI;
    const onIt = Math.hypot(f.cam.focus[0] - mid[0], f.cam.focus[1] - mid[1]);
    const looks = Math.min(angleDiff(f.cam.heading, along), angleDiff(f.cam.heading, along + 180));
    const inView = !!f.at && f.at.x > 0 && f.at.x < f.w && f.at.y > f.barBottom && f.at.y < f.railTop;
    const framed = panel ? inView : onIt < 3;
    const ok = !closedCovers && f.flight.landed && f.flight.plannedMs > 0 && f.flight.plannedMs <= 2500 && framed && looks < 15;
    const where = panel ? `framed it in the map the panel leaves (its middle at ${f.at ? `${Math.round(f.at.x)},${Math.round(f.at.y)}` : "nowhere"}, between ${Math.round(f.barBottom)} and ${Math.round(f.railTop)} px)` : `landed on it (${onIt.toFixed(1)} m)`;
    say("List", ok, `closed it covered nothing; row 2 flew ${f.flight.plannedMs} ms planned (${f.flight.ms} ms headless), ${where}, looking along it (${looks.toFixed(0)}° off)`, JSON.stringify({ closedCovers, ...f, onIt, looks }));
  });
  await step("Steps", async () => {
    if (panel) await swipe(page, "#draw-card .name", 140); // the card's ‹ went with the panel: a swipe to the right steps back
    else await tapAt(page, "#card-prev");
    await need(page, "Previous to reach the court", (id) => window.exit12n.state.selectedSubmissionId === id, seed.court.id, 30_000);
    await page.goBack();
    await need(page, "Back to the path", (id) => window.exit12n.state.selectedSubmissionId === id, seed.path.id, 30_000);
    await page.goForward();
    await need(page, "Forward to the court", (id) => window.exit12n.state.selectedSubmissionId === id, seed.court.id, 30_000);
    say("Steps", true, `${panel ? "a swipe" : "‹"} to the court, Back to the path, Forward to the court`);
  });
  await step("Share", async () => {
    // with the panel on a phone a proposal opens at peek (the title and the vote row): Share is a drag of the handle away
    if (panel && await page.evaluate(() => document.getElementById("rail")?.dataset.detent === "peek")) {
      await tapAt(page, "#panel-handle");
      await need(page, "the panel open", () => document.getElementById("rail")?.dataset.detent === "open");
    }
    await tapAt(page, "#share");
    await need(page, "the share sheet", () => !!window.__shared?.url);
    const shared = await page.evaluate(() => window.__shared);
    const p = new URL(shared.url).searchParams.get("p") ?? "";
    say("Share", p.startsWith(seed.court.id.replace(/-/g, "").slice(0, 8)), `handed ${shared.url.replace(/^https?:\/\/[^/]+/, "")}`, JSON.stringify(shared));
  });
  await page.evaluate(() => window.exit12n.tools.select(null));

  // ── trees and buildings ──
  await step("Trees", async () => {
    const layers = () => page.evaluate(() => { const s = window.exit12n.structures?.group; return { state: { ...window.exit12n.state.layers }, trees: s?.getObjectByName("trees")?.visible, buildings: s?.getObjectByName("buildings")?.visible }; });
    await tapBoth(page);
    await need(page, "both hidden", () => !window.exit12n.state.layers.trees && !window.exit12n.state.layers.buildings);
    const off = await layers();
    await shot(page, "5-no-trees");
    await page.goto(new URL("?", base).toString(), { waitUntil: "load" }); await ready(page);
    const kept = await layers();
    await tapBoth(page);
    await need(page, "both shown again", () => window.exit12n.state.layers.trees && window.exit12n.state.layers.buildings);
    const ok = off.trees === false && off.buildings === false && kept.state.trees === false && kept.state.buildings === false;
    say("Trees", ok, "one tap hid the trees and the buildings, a reload kept them hidden, a tap brought them back", JSON.stringify({ off, kept }));
  });

  // ── a link to a proposal that is gone ──
  await step("Gone", async () => {
    await open(page, "?p=deadbeef-a-gone-proposal");
    await need(page, "the quiet line", (w) => document.getElementById("status")?.textContent?.includes(w), GONE, 20_000);
    const f = await page.evaluate(() => ({ sel: window.exit12n.state.selectedSubmissionId, cam: window.exit12n.state.camera, url: location.search }));
    await shot(page, "6-gone");
    const ok = f.sel === null && Math.hypot(f.cam.focus[0] - FIRST.x, f.cam.focus[1] - FIRST.y) <= 10 && !f.url.includes("p=");
    say("Gone", ok, `"${GONE}", the first view, the address cleaned`, JSON.stringify(f));
  });

  await step("Roadbed", async () => {
    await page.evaluate(() => window.exit12n.tools.modelsSettled());
    await page.waitForTimeout(1500);
    // the off-ramp's centreline (the region's ramp that passes the poster), from the poster down it every 10 m, on screen
    const pts = await page.evaluate(() => {
      const d = window.exit12n, poster = [-60, -47];
      const ramp = d.region.ramp.find((l) => l.some(([x, y]) => Math.hypot(x - poster[0], y - poster[1]) < 30));
      const line = ramp[0][1] > ramp[ramp.length - 1][1] ? ramp : [...ramp].reverse();
      let i0 = 0; line.forEach((p, i) => { if (Math.hypot(p[0] - poster[0], p[1] - poster[1]) < Math.hypot(line[i0][0] - poster[0], line[i0][1] - poster[1])) i0 = i; });
      const out = []; let walked = 0, next = 0;
      for (let i = i0; i < line.length - 1; i++) {
        const [ax, ay] = line[i], [bx, by] = line[i + 1], len = Math.hypot(bx - ax, by - ay);
        while (next <= walked + len) { const k = next - walked; out.push([ax + ((bx - ax) * k) / len, ay + ((by - ay) * k) / len]); next += 10; }
        walked += len;
      }
      const top = document.getElementById("toolbar").getBoundingClientRect().bottom + 6;
      const dock = Math.min(...[...document.querySelectorAll("#dock button, #map-cluster button, #first-hint")].map((e) => e.getBoundingClientRect().top).filter((v) => v > 0)) - 6;
      return out.map(([x, y]) => d.screenOf(x, y)).filter((p) => p.x > 4 && p.x < innerWidth - 4 && p.y > top && p.y < dock).map((p) => [Math.round(p.x), Math.round(p.y)]);
    });
    /** The colours at the points, from a screenshot decoded in the page (CSS pixels). */
    const colours = async () => {
      const png = (await page.screenshot({ scale: "css" })).toString("base64");
      return page.evaluate(async ({ png, pts }) => {
        const img = new Image(); img.src = `data:image/png;base64,${png}`; await img.decode();
        const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
        const g = c.getContext("2d"); g.drawImage(img, 0, 0);
        return pts.map(([x, y]) => [...g.getImageData(x, y, 1, 1).data.slice(0, 3)]);
      }, { png, pts });
    };
    const render = () => page.evaluate(async () => { const d = window.exit12n; for (let i = 0; i < 3; i++) { d.requestRender(); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); } });
    await render();
    const withTrees = await colours();
    await shot(page, "6b-roadbed");
    await page.evaluate(() => { window.exit12n.structures.group.getObjectByName("trees").visible = false; });
    await render();
    const bare = await colours();
    await page.evaluate(() => { window.exit12n.structures.group.getObjectByName("trees").visible = window.exit12n.state.layers.trees; });
    await render();
    const same = withTrees.filter((c, i) => Math.hypot(c[0] - bare[i][0], c[1] - bare[i][1], c[2] - bare[i][2]) < 40).length;
    const share = pts.length ? same / pts.length : 0;
    const out = await page.evaluate(() => window.exit12n.structures.stats.treesLeftOut ?? 0);
    say("Roadbed", pts.length >= 12 && share >= 0.6, `${same} of ${pts.length} samples along the ramp show the roadbed with the trees on (${Math.round(share * 100)} %), ${out} crowns left out`, JSON.stringify({ share, n: pts.length, out }));
  });
  await step("Detail", async () => {
    // (on the page the Gone step opened, on a fresh first view) on the first view the terrain keeps under the first view's budget and no tree original draws; once the camera
    // moves away, the full detail is back (follow-up of 2026-11-10: the first view's cost)
    const look = () => page.evaluate(async () => {
      const d = window.exit12n;
      for (let i = 0; i < 3; i++) { d.requestRender(); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); }
      let originals = 0;
      d.structures.group.traverseVisible((o) => { if (o.isMesh && o.name === "tree-full") originals++; });
      return { verts: d.frameStats.verticesInView, tris: d.frameStats.triangles, originals };
    });
    const at = await look();
    await page.evaluate(() => window.exit12n.rig.panBy(40, 0));
    await need(page, "the camera to settle after the move", () => !window.exit12n.state.moving, null, 30_000);
    const away = await look();
    const ok = at.verts <= 200_000 && at.originals === 0 && away.verts > at.verts && away.originals > 0;
    say("Detail", ok, `first view ${Math.round(at.verts / 1000)} k terrain vertices, ${(at.tris / 1e6).toFixed(2)} M triangles, no tree originals; moved away ${Math.round(away.verts / 1000)} k, ${away.originals} tree originals`, JSON.stringify({ at, away }));
  });
  // ── a Pixel 7, and reduced motion ──
  await step("Pixel", async () => {
    const p2 = await phone("Pixel 7");
    try {
      await open(p2, "?");
      const b = await barFacts(p2);
      await shot(p2, "7-pixel");
      say("Pixel", !/\bLive\b/.test(b.barText) && b.barControls <= 3 && !b.small.length && b.dockLow && b.middle, `"${b.barText}", ${b.barControls} controls, all ≥ 44 px`, JSON.stringify(b));
    } finally { await p2.context().close(); }
  });
  await step("Reduced motion", async () => {
    const p3 = await phone("iPhone 13", { reducedMotion: "reduce" });
    try {
      await open(p3, "?");
      await p3.evaluate((id) => window.exit12n.visits.visit(id), seed.path.id);
      const f = await p3.evaluate(() => window.exit12n.visits.lastFlight);
      say("Reduced motion", f?.plannedMs === 0 && f.landed, "the flight took no time", JSON.stringify(f));
    } finally { await p3.context().close(); }
  });
} catch (e) {
  say("Run", false, "", firstLine(e));
} finally {
  for (const { id, by } of seeded) {
    const status = await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": by } }).then((r) => r.status, () => 0);
    if (status !== 204) console.log(`cleanup: DELETE ${id} answered ${status}`);
  }
  await browser.close();
}
const real = errors.filter((e) => !/WebGL|GPU stall|swiftshader/i.test(e));
if (real.length) console.log(`page errors:\n  ${real.join("\n  ")}`);
const ok = [...verdicts.values()].every(Boolean) && verdicts.size >= 15 && !real.length;
console.log(`took ${((Date.now() - t0) / 1000).toFixed(0)} s`);
console.log(ok ? "Open on a phone: PASS" : "Open on a phone: FAIL");
process.exit(ok ? 0 : 1);
