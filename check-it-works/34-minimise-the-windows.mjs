// node check-it-works/34-minimise-the-windows.mjs [--url http://localhost:5173/] [--api <the votes API; default: the one the page calls>] [--shots dir]
// Eric's ask of 2026-11-04: the hotspots pane is a window the top bar minimises and maximises, like a taskbar, the
// windows pinned to the right edge below the bar, never over it. Driven headlessly with the real pointer:
//   Below: at 1280 px the Hotspots window's box lies below the toolbar's box and touches the right edge (within the 10 px
//     gutter); its toolbar button (#window-button-hotspots) is pressed while it is maximised. At 900 and 640 px (a phone's
//     tier since 2026-11-10) it is the bottom sheet on the bottom edge, below the bar, its button gone from the bar and
//     the More window's Hotspots row (#more-hotspots) there to open it.
//   Toggle: the button minimises it (hidden, unpressed) and maximises it again; its own ▁ in its head minimises it too.
//   Menus: the View window and the Add menu opening leave it maximised (the one-menu rule no longer touches it).
//   Card: a bench of mine put down (selected, as a placement leaves it) minimises it and opens the drawing's card below
//     the toolbar at the right edge, with a button named for the drawing on the toolbar.
//   Close: the card's × closes the card, its button goes, and the Hotspots window is maximised again.
//   Reload: minimised by its button, a reload keeps it minimised (exit12n.hotspots.folded "1").
// Since 2026-11-19 (panel+phases) Exit 12N has one panel instead of windows (check 84 covers it): against a page with
// the panel this check says SKIP and passes. The windows stay where an area's file leaves `features.panel` off
// (Riverside): run it there, where it also says "No panel": nothing of the panel mounts (no #rail[data-panel], no #panel-*).
// The bench is deleted in a `finally`. Refuses the shared API (:5112) unless --allow-shared.
// Run it under the machine-wide lock: lockf -k -t 1200 /tmp/exit12n-headless.lock node check-it-works/34-minimise-the-windows.mjs --url … --api …
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const shots = opt("--shots", "shots/34-minimise-the-windows");
mkdirSync(shots, { recursive: true });
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("view", "viaduct");
url.searchParams.set("name", "Window Checker");
url.searchParams.set("tip", "0");
let api = opt("--api", null);
if (/:5112\b/.test(api ?? url.toString()) && !args.includes("--allow-shared")) { console.error("Refusing the shared API (:5112): pass --api to your own, or --allow-shared"); process.exit(2); }
const t0 = Date.now();

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
async function step(name, fn) { try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; } }

const created = new Set();
let skipped = false;
const pendingSeen = [];
let me = null, page;
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  page = await context.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } }); // not a first visit: the name plate's question (20/80) is check 42's
  page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
  page.on("response", (r) => {
    if (r.request().method() !== "POST" || !/\/submissions$/.test(new URL(r.url()).pathname) || r.status() >= 300) return;
    pendingSeen.push(r.json().then((s) => { if (s?.id) created.add(s.id); }, () => {}));
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !m.text().includes("ERR_CONNECTION_RESET")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  const load = async () => {
    await page.goto(url.toString(), { waitUntil: "load" });
    await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded && !!document.getElementById("hotspot-card"), null, { timeout: 180_000 });
  };
  await load();
  me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
  const mounted = await page.evaluate(() => ({ panel: !!document.querySelector("#rail[data-panel]"), parts: document.querySelectorAll("[id^='panel-']").length }));
  if (mounted.panel) { skipped = true; throw Object.assign(new Error("the one panel"), { skip: true }); }
  say("No panel", mounted.parts === 0, "nothing of the panel mounted: the windows are this area's", JSON.stringify(mounted));
  if (/:5112\b/.test(api ?? "") && !args.includes("--allow-shared")) throw new Error(`the page calls the shared API (${api}): pass --url to your own stack`);

  const need = (what, fn, arg, ms = 10_000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => { throw new Error(`${what}: not within ${ms / 1000} s`); });
  const shot = (name) => page.screenshot({ path: `${shots}/${name}.png`, timeout: 60_000 }).catch((e) => console.log(`screenshot ${name} skipped: ${firstLine(e)}`));
  /** Two animation frames, so a resize's layout (and the observers that follow it) has settled, and the windows' own
   *  pop-in done (2026-11-19: the Hotspots window may still be playing it just after load; a box mid-animation is scaled). */
  const settled = async () => {
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 50)))));
    await page.waitForFunction(() => ["hotspot-card", "draw-card"].every((id) => (document.getElementById(id)?.getAnimations() ?? []).every((a) => a.playState !== "running")), null, { timeout: 5_000 }).catch(() => {});
  };
  /** The boxes and states the verdicts read: the toolbar, each window, each window's toolbar button. */
  const look = () => page.evaluate(() => {
    const box = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height }; };
    const shown = (el) => !!el && !el.closest("[hidden]") && el.getBoundingClientRect().width > 0 && getComputedStyle(el).display !== "none";
    const button = (id) => { const b = document.getElementById(`window-button-${id}`); return b ? { shown: shown(b), pressed: b.getAttribute("aria-pressed"), text: b.textContent.trim(), inToolbar: !!b.closest("#toolbar") } : null; };
    const hot = document.getElementById("hotspot-card"), card = document.getElementById("draw-card");
    return { width: innerWidth, toolbar: box(document.getElementById("toolbar")), hot: { shown: shown(hot), box: box(hot) }, card: { shown: shown(card), box: box(card) },
      buttons: { hotspots: button("hotspots"), drawing: button("drawing") } };
  });
  /** A window's box lies below the toolbar's and its right edge is within the 10 px gutter of the screen's. */
  const placed = (w, l) => !!w.box && !!l.toolbar && w.box.top >= l.toolbar.bottom - 0.5 && Math.abs(l.width - w.box.right) <= 12;

  await step("Below", async () => {
    const seen = [];
    let ok = true;
    for (const width of [1280, 900, 640]) {
      await page.setViewportSize({ width, height: 800 });
      await settled();
      const l = await look();
      const phone = width <= 900, row = await page.evaluate(() => !!document.getElementById("more-hotspots"));
      const good = phone
        ? l.hot.shown && l.hot.box.top >= l.toolbar.bottom - 0.5 && Math.abs(800 - l.hot.box.bottom) <= 40 && l.buttons.hotspots?.shown === false && row
        : l.hot.shown && placed(l.hot, l) && l.buttons.hotspots?.shown && l.buttons.hotspots.inToolbar && l.buttons.hotspots.pressed === "true";
      ok &&= good;
      seen.push(`${width}: top ${l.hot.box?.top.toFixed(0)} ≥ toolbar ${l.toolbar?.bottom.toFixed(0)}, right ${l.hot.box?.right.toFixed(0)}/${width}${good ? "" : ` ${JSON.stringify(l)}`}`);
      await shot(`below-${width}`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await settled();
    say("Below", ok, seen.join("; "), seen.join("; "));
  });

  await step("Toggle", async () => {
    await page.click("#window-button-hotspots");
    await need("the Hotspots window minimised by its button", () => document.getElementById("hotspot-card")?.hidden === true && document.getElementById("window-button-hotspots")?.getAttribute("aria-pressed") === "false");
    await shot("minimised");
    await page.click("#window-button-hotspots");
    await need("the Hotspots window maximised by its button", () => document.getElementById("hotspot-card")?.hidden === false && document.getElementById("window-button-hotspots")?.getAttribute("aria-pressed") === "true");
    await page.click("#hotspot-card .window-minimize");
    await need("the Hotspots window minimised by its ▁", () => document.getElementById("hotspot-card")?.hidden === true && document.getElementById("window-button-hotspots")?.getAttribute("aria-pressed") === "false");
    await page.click("#window-button-hotspots");
    await need("the Hotspots window back", () => document.getElementById("hotspot-card")?.hidden === false);
    say("Toggle", true, "its button minimised and maximised it, and its ▁ minimised it");
  });

  await step("Menus", async () => {
    await page.click("#layers-button");
    await need("the View window open", () => document.getElementById("layers")?.hidden === false);
    await settled();
    const view = await look();
    await shot("with-view");
    await page.click("#layers-button");
    await need("the View window closed", () => document.getElementById("layers")?.hidden === true);
    await page.click("#tool-add");
    await need("the Add menu open", () => document.getElementById("presets")?.hidden === false);
    await settled();
    const add = await look();
    await page.keyboard.press("Escape");
    await need("the Add menu closed", () => document.getElementById("presets")?.hidden === true);
    const ok = view.hot.shown && view.buttons.hotspots?.pressed === "true" && add.hot.shown && add.buttons.hotspots?.pressed === "true";
    say("Menus", ok, "the View window and the Add menu each left it maximised", JSON.stringify({ view: view.hot, add: add.hot }));
  });

  const bench = await step("Card", async () => {
    const id = await page.evaluate(async () => {
      const { tools, grid, rig } = window.exit12n;
      const { x, y } = rig.pose;
      tools.setMode("place");
      await tools.setStyle({ typeId: "add-bench" });
      const b = await tools.placeDot(grid.local.toLatLon(x, y));
      return b.id;
    });
    await need("the bench selected", (id) => window.exit12n.tools.selected()?.id === id, id);
    await need("the card open and the Hotspots window minimised", () => document.getElementById("draw-card")?.hidden === false && document.getElementById("hotspot-card")?.hidden === true);
    await settled();
    const l = await look();
    await shot("card");
    const ok = placed(l.card, l) && !l.hot.shown && l.buttons.hotspots?.pressed === "false" && !!l.buttons.drawing?.shown && l.buttons.drawing.inToolbar
      && l.buttons.drawing.pressed === "true" && /bench/i.test(l.buttons.drawing.text);
    say("Card", ok, `the card at top ${l.card.box?.top.toFixed(0)} below the toolbar's ${l.toolbar?.bottom.toFixed(0)}, right ${l.card.box?.right.toFixed(0)}; Hotspots minimised; a "${l.buttons.drawing?.text}" button`, JSON.stringify(l));
    return id;
  });

  await step("Close", async () => {
    if (!bench) throw new Error("no card to close");
    await page.click("#draw-card #close");
    await need("the card closed and the Hotspots window back", () => document.getElementById("draw-card")?.hidden === true && document.getElementById("hotspot-card")?.hidden === false);
    await settled();
    // the window slides back into place over a few frames: read it once it stands under the toolbar (up to 5 s)
    let l = await look();
    for (let i = 0; i < 10 && !(l.hot.shown && placed(l.hot, l)); i++) { await new Promise((r) => setTimeout(r, 500)); l = await look(); }
    say("Close", l.hot.shown && placed(l.hot, l) && l.buttons.hotspots?.pressed === "true" && !l.buttons.drawing?.shown,
      "× closed the card, its button went, and the Hotspots window is maximised again", JSON.stringify(l));
  });

  await step("Reload", async () => {
    await page.click("#window-button-hotspots");
    await need("minimised", () => document.getElementById("hotspot-card")?.hidden === true);
    await load();
    await settled();
    const l = await look();
    const kept = await page.evaluate(() => localStorage.getItem("exit12n.hotspots.folded"));
    await shot("reloaded");
    say("Reload", !l.hot.shown && l.buttons.hotspots?.pressed === "false" && kept === "1", `still minimised after a reload (kept "${kept}")`, JSON.stringify({ l, kept }));
    await page.click("#window-button-hotspots");
  });
} catch (e) {
  if (e?.skip) console.log("Windows: SKIP (this page has the one panel instead of windows; check 84 covers it, run this against an area that keeps the windows)");
  else say("Run", false, "", firstLine(e));
} finally {
  await Promise.all(pendingSeen);
  const cleaned = { deleted: 0, of: created.size, left: [] };
  if (api) {
    for (const id of created) {
      if (!me) { cleaned.left.push(`${id} (no voter)`); continue; }
      const status = await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": me } }).then((r) => r.status, () => 0);
      if (status === 204 || status === 404) cleaned.deleted++; else cleaned.left.push(`${id} (${status})`);
    }
  }
  console.log("cleaned:", JSON.stringify(cleaned));
  if (cleaned.left.length) say("Cleanup", false, "", `${cleaned.left.length} drawing(s) left: ${cleaned.left.join(", ")}`);
  if (errors.length) console.log("page errors:\n  " + errors.join("\n  "));
  await browser.close();
  console.log(`took ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
const all = ["No panel", "Below", "Toggle", "Menus", "Card", "Close", "Reload"];
if (skipped) process.exit(errors.length === 0 ? 0 : 1);
process.exit(all.every((n) => verdicts.get(n) === true) && ![...verdicts.values()].includes(false) && errors.length === 0 ? 0 : 1);
