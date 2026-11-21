// node check-it-works/32-list-the-proposals.mjs --url http://localhost:<port>/ --api http://127.0.0.1:<port>/api [--out shots/proposal-list.png] [--allow-shared]
// The list of every proposal and the switches of what the map shows. Since 2026-11-21 (the panes' one system) the list
// is the section "All proposals" of the window's Top proposals view, and Mine, Others' and the layers are switch rows of
// the hamburger's menu, under On the map; before, all of it was one "View" window. The list holds every proposal my turn
// lets me see by net votes, each with an eye that hides it for this viewer. Seeds
// three places of its own (each saved with its author's +), lifts one to +2 and brings one to 0 as another voter through
// the API, reloads, and checks, through the page itself (both switches on, so the hotspots show; one + is enough for a
// hotspot, and the drawing at 0, my + and one −, is contested, so never in the heat):
//   Window:    Top proposals holds the list (All proposals, with its count); the menu's sections are named, in order.
//   Order:     the three rows come in net order (+2, +1, 0) in the list.
//   Hide:      the +1's eye hides it: its object leaves the scene, it leaves the heat (no cluster holds it), its row
//              stays, greyed, and its id is kept under `exit12n.hidden`.
//   Reload:    after a reload it is still hidden (object, heat, greyed row).
//   Show all:  the list's row "Show the 1 hidden" brings it back (object, heat, row) and empties the kept set.
//   Switches:  the menu's Mine row, pressed with the menu open, turns Mine off (the pair says so, the status line says
//              nothing is shown, my objects go, the menu stays open) and on again (they come back).
//   Eyes:      (the name is from before) each of the two is a switch row: "on" is the drawn switch, in step with
//              aria-pressed, flipping with the press; no eye glyph says it a second way.
//   Mine back on: a place put down while Mine is off turns Mine back on and the status line says so.
//   Trees:     the menu's Trees row still turns the trees' layer off and on.
// Its rows go in a `finally` (the other voter's votes first). Refuses the shared API (:5112) unless --allow-shared.
import { chromium } from "playwright";
import { nearestEditable, spotsApart } from "./07-find-editable-ground.mjs";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const out = opt("--out", "shots/proposal-list.png");
mkdirSync(dirname(out), { recursive: true });
const api = opt("--api", "http://127.0.0.1:5112/api");
if (/:5112\b/.test(api) && !args.includes("--allow-shared")) { console.log("Refusing the shared API (:5112): pass --api to your own, or --allow-shared"); process.exit(2); }
const url = new URL(opt("--url", "http://localhost:5173/")); url.searchParams.set("view", "top");
const t0 = Date.now();

const other = "voter-list-check-01";
const vote = (id, who, dir) => fetch(`${api}/submissions/${id}/vote`, { method: "POST", headers: { "Content-Type": "application/json", "X-Voter-Id": who }, body: JSON.stringify({ dir }) });
const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const created = new Set(), pendingSeen = [];
const verdicts = [];
const verdict = (name, pass, detail) => { verdicts.push(pass); console.log(`${name}: ${pass ? "PASS" : "FAIL"} (${detail})`); };
let me = null;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } }); // not a first visit: the name plate's question (20/80) is check 42's
  // the Sign in view (it opens by itself on every signed-out load where accounts are on; check 89 reads it) is closed the once, as it appears
  await page.addInitScript(() => { let put = false; new MutationObserver(() => { if (!put && document.getElementById("rail")?.dataset.view === "sign-in") { put = true; document.getElementById("panel-close")?.click(); } }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-view"] }); });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  page.on("response", (r) => {
    if (r.request().method() !== "POST" || !/\/submissions$/.test(new URL(r.url()).pathname) || r.status() >= 300) return;
    pendingSeen.push(r.json().then((s) => { if (s?.id) created.add(s.id); }, () => {}));
  });
  const ready = () => page.waitForFunction(() => !!window.exit12n?.tools && !!window.exit12n?.hotspots && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
  await page.goto(url.toString(), { waitUntil: "load", timeout: 180_000 });
  await ready();
  me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));

  // three places of mine, far enough apart to be three clusters; both switches on (the hotspots show only with Others' on)
  // (three spots of editable ground far apart: the area is a strip along the parkway since 2026-11-21)
  const spots = (await spotsApart(page, 3, 110, 4)).map(({ lat, lon }) => ({ lat, lon }));
  const ids = await page.evaluate(async (spots) => {
    const { tools, hotspots } = window.exit12n;
    hotspots.setPair({ mine: true, others: true });
    const place = async (typeId, p) => { tools.select(null); tools.setMode("place"); await tools.setStyle({ typeId }); return (await tools.placeDot(p)).id; };
    const top = await place("add-tree", spots[0]);
    const mid = await place("add-bench", spots[1]);
    const low = await place("add-bus-shelter", spots[2]);
    tools.select(null);
    return { top, mid, low };
  }, spots);
  await Promise.all(pendingSeen);
  await vote(ids.top, other, 1); // +2
  await vote(ids.low, other, -1); // 0
  console.log(`seeded ${Object.keys(ids).length} places; ${JSON.stringify(ids)}`);

  /** What the page says about the seeded drawings: the Proposals rows (order, greyed), objects standing there, heat. */
  const look = () => page.evaluate((ids) => {
    const { tools, hotspots, scene } = window.exit12n;
    const subs = new Map(tools.submissions().map((s) => [s.id, s]));
    const group = scene.getObjectByName("proposals");
    const objectAt = (id) => { const s = subs.get(id); if (!s || !group) return false; const [x, y] = s.coords[0]; return group.children.some((o) => Math.hypot(o.position.x - x, o.position.z + y) < 0.5); };
    const inHeat = (id) => (hotspots.result?.hotspots ?? []).some((h) => h.memberIds.includes(id) || h.allocatedIds.includes(id));
    const rows = [...document.querySelectorAll("#all-proposals .proposal-open[data-id]")].map((r) => ({ id: r.dataset.id, hidden: r.classList.contains("hidden-for-me"), eye: document.getElementById(`proposal-eye-${r.dataset.id}`)?.getAttribute("aria-pressed") }));
    const seeded = Object.values(ids);
    let kept = null; try { kept = JSON.parse(localStorage.getItem("exit12n.hidden") ?? "null"); } catch { kept = "unreadable"; }
    return {
      order: rows.filter((r) => seeded.includes(r.id)).map((r) => Object.keys(ids).find((k) => ids[k] === r.id)),
      rows: Object.fromEntries(Object.entries(ids).map(([k, id]) => [k, rows.find((r) => r.id === id) ?? null])),
      objects: Object.fromEntries(Object.entries(ids).map(([k, id]) => [k, objectAt(id)])),
      heat: Object.fromEntries(Object.entries(ids).map(([k, id]) => [k, inHeat(id)])),
      kept, showAll: !!document.querySelector("#all-proposals #show-all-proposals"),
    };
  }, ids);
  /** The hotspots and the objects have caught up with the seeded drawings (each standing and in the heat, or hidden). */
  const settle = (hiddenKey) => page.waitForFunction(({ ids, hiddenKey }) => {
    const { tools, hotspots } = window.exit12n;
    const subs = tools.submissions();
    if (!Object.values(ids).every((id) => subs.some((s) => s.id === id))) return false;
    const inHeat = (id) => (hotspots.result?.hotspots ?? []).some((h) => h.memberIds.includes(id) || h.allocatedIds.includes(id));
    // the 0 (my + and one −) is contested: never in the heat
    return Object.entries(ids).every(([k, id]) => (k === hiddenKey || k === "low" ? !inHeat(id) : inHeat(id)));
  }, { ids, hiddenKey }, { timeout: 60_000 }).then(() => page.evaluate(() => window.exit12n.tools.modelsSettled())).then(() => page.waitForTimeout(300));
  /** The objects have caught up: each seeded drawing's object stands (true) or is gone (false) as `want` says. They
   *  follow the state on a later frame and a re-raised model loads asynchronously, so this polls up to 15 s. */
  const untilObjects = (want) => page.waitForFunction(({ ids, want }) => {
    const { tools, scene } = window.exit12n;
    const subs = new Map(tools.submissions().map((s) => [s.id, s]));
    const group = scene.getObjectByName("proposals");
    const objectAt = (id) => { const s = subs.get(id); if (!s || !group) return false; const [x, y] = s.coords[0]; return group.children.some((o) => Math.hypot(o.position.x - x, o.position.z + y) < 0.5); };
    return Object.entries(want).every(([k, v]) => objectAt(ids[k]) === v);
  }, { ids, want }, { timeout: 15_000 }).catch(() => {});
  /** Click a selector; when it cannot, say what is there instead (the menu, what covers the target). */
  const click = (sel) => page.click(sel, { timeout: 10_000 }).catch(async (e) => {
    const why = await page.evaluate((sel) => { const b = document.querySelector(sel); const r = b?.getBoundingClientRect(); const at = r ? document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) : null;
      return { menu: document.getElementById("rail")?.dataset.view ?? null, found: !!b, rect: r && [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], covered: at && at !== b ? `${at.tagName}#${at.id}.${at.className}` : null }; }, sel).catch(() => null);
    throw new Error(`cannot click ${sel}: ${JSON.stringify(why)} (${String(e.message).split("\n")[0]})`);
  });
  const shot = (path) => page.screenshot({ path, timeout: 60_000 }).then(() => console.log(`screenshot: ${path}`), (e) => console.log(`screenshot ${path} skipped: ${String(e.message).split("\n")[0]}`));

  await page.reload({ waitUntil: "load", timeout: 180_000 });
  await ready();
  await settle(null);
  // the list, in the window's Top proposals view; and the menu, through the bar's own button
  const viewNow = () => page.evaluate(() => { const r = document.getElementById("rail"); return r?.dataset.closed ? "closed" : r?.dataset.view ?? null; });
  // the Mine, Others', Trees and Buildings switches are the eye's since 2026-11-21 (the bar's second row; they were the menu's "On the map")
  const openEye = async () => { if (await page.evaluate(() => document.getElementById("eye-plate")?.hidden !== false)) await click("#eye-button"); await page.waitForFunction(() => document.getElementById("eye-plate")?.hidden === false, null, { timeout: 10_000 }); };
  const openMenu = async () => { if ((await viewNow()) !== "menu") await click("#layers-button"); await page.waitForFunction(() => document.getElementById("rail")?.dataset.view === "menu", null, { timeout: 10_000 }); };
  const openView = async () => {
    if ((await viewNow()) !== "top") { await openMenu(); await click("#top-button"); }
    await page.waitForFunction(() => document.getElementById("rail")?.dataset.view === "top" && !!document.querySelector("#all-proposals .proposal-open"), null, { timeout: 10_000 });
  };
  await openView();
  const listHead = await page.evaluate(() => document.querySelector("#all-proposals .pane-label")?.textContent ?? "");
  await openMenu();
  const groups = await page.evaluate(() => [...document.querySelectorAll("#more-actions .pane-label")].filter((e) => e.getBoundingClientRect().height > 0).map((e) => e.textContent.trim()));
  await openView();
  verdict("Window", /^All proposals · \d+$/.test(listHead) && JSON.stringify(groups) === JSON.stringify(["You", "Make", "See", "On the map", "Colours", "Help and about"]),
    `the list's head "${listHead}"; the menu's sections ${JSON.stringify(groups)}`);
  // frame the three places
  await page.evaluate(() => window.exit12n.rig.goTo({ x: 0, y: 10, headingDeg: 0, distance: 420 }, false));
  const before = await look();
  await shot(out.replace(/\.png$/, "-before.png"));
  verdict("Order", JSON.stringify(before.order) === JSON.stringify(["top", "mid", "low"]) && Object.values(before.objects).every(Boolean),
    `rows ${JSON.stringify(before.order)}, want ["top","mid","low"]; objects ${JSON.stringify(before.objects)}`);

  // hide the +1 with its eye
  await click(`#proposal-eye-${ids.mid}`);
  await settle("mid");
  const hidden = await look();
  await shot(out.replace(/\.png$/, "-hidden.png"));
  const hideOk = !hidden.objects.mid && hidden.objects.top && hidden.objects.low && !hidden.heat.mid && hidden.heat.top && !hidden.heat.low
    && hidden.rows.mid?.hidden === true && hidden.rows.mid?.eye === "true" && Array.isArray(hidden.kept) && hidden.kept.includes(ids.mid) && hidden.showAll;
  verdict("Hide", hideOk, `object ${hidden.objects.mid}, in heat ${hidden.heat.mid}, row ${JSON.stringify(hidden.rows.mid)}, kept ${JSON.stringify(hidden.kept)}, Show all ${hidden.showAll}; the others: objects ${hidden.objects.top}/${hidden.objects.low}, heat ${hidden.heat.top}/${hidden.heat.low}`);

  await page.reload({ waitUntil: "load", timeout: 180_000 });
  await ready();
  await settle("mid");
  await openView();
  const reloaded = await look();
  verdict("Reload", !reloaded.objects.mid && !reloaded.heat.mid && reloaded.rows.mid?.hidden === true && reloaded.objects.top,
    `object ${reloaded.objects.mid}, in heat ${reloaded.heat.mid}, row ${JSON.stringify(reloaded.rows.mid)}`);

  await click("#all-proposals #show-all-proposals");
  await settle(null);
  await untilObjects({ top: true, mid: true, low: true });
  const back = await look();
  await shot(out);
  verdict("Show all", back.objects.mid && back.heat.mid && back.rows.mid?.hidden === false && (back.kept === null || (Array.isArray(back.kept) && back.kept.length === 0)) && !back.showAll,
    `object ${back.objects.mid}, in heat ${back.heat.mid}, row ${JSON.stringify(back.rows.mid)}, kept ${JSON.stringify(back.kept)}`);

  // the Mine switch at the More window's head (the toolbar's copy went on 2026-11-10), pressed with the window open (it
  // stays open: the switches are part of it); from only Mine, so one press shows nothing
  await page.evaluate(() => window.exit12n.hotspots.setPair({ mine: true, others: false }));
  await openEye();
  await click("#view-panel-mine");
  await page.waitForFunction(() => { const p = window.exit12n.hotspots.pair(); return !p.mine && !p.others; }, null, { timeout: 10_000 });
  await page.waitForTimeout(500);
  await untilObjects({ top: false, mid: false, low: false });
  const off = await look();
  // both switches: [pressed, is a switch row with the drawn switch, an eye glyph still says it a second way]
  const eyes = () => page.evaluate(() => Object.fromEntries(["view-panel-mine", "view-panel-others"].map((id) => {
    const b = document.getElementById(id);
    return [id, [b?.getAttribute("aria-pressed") ?? null, b?.dataset.kind === "switch" && !!b.querySelector(".sw"), !!b?.querySelector(".eye")]];
  })));
  const offEyes = await eyes();
  const offState = await page.evaluate(() => ({ pair: window.exit12n.hotspots.pair(), pressed: document.querySelector("#view-panel-mine").getAttribute("aria-pressed"), status: document.querySelector("#status")?.innerText ?? "", eye: document.getElementById("eye-plate")?.hidden === false, menu: document.getElementById("rail")?.dataset.view ?? null }));
  await shot(out.replace(/\.png$/, "-mine-off.png"));
  await openEye();
  await click("#view-panel-mine");
  await page.waitForFunction(() => window.exit12n.hotspots.pair().mine, null, { timeout: 10_000 }); // only Mine: no hotspots, my objects back
  await untilObjects({ top: true, mid: true, low: true });
  const on = await look();
  const onEyes = await eyes();
  const eyesFollow = (e) => Object.values(e).every(([pressed, isSwitch, eye]) => (pressed === "true" || pressed === "false") && isSwitch && !eye);
  verdict("Eyes", eyesFollow(offEyes) && eyesFollow(onEyes) && offEyes["view-panel-mine"][0] === "false" && onEyes["view-panel-mine"][0] === "true",
    `Mine off: ${JSON.stringify(offEyes)}; on again: ${JSON.stringify(onEyes)}`);
  verdict("Switches", Object.values(off.objects).every((v) => !v) && offState.pressed === "false" && /Nothing shown/.test(offState.status) && Object.values(on.objects).every(Boolean)
    && offState.eye && (await page.evaluate(() => window.exit12n.hotspots.pair().mine)),
    `Mine off: pair ${JSON.stringify(offState.pair)}, pressed ${offState.pressed}, status "${offState.status}", the eye's plate ${offState.eye ? "open" : "closed"}, objects ${JSON.stringify(off.objects)}; on again: objects ${JSON.stringify(on.objects)}`);

  // a placement of mine that lands while Mine is off turns Mine back on and says so
  await openEye();
  await click("#view-panel-mine");
  await page.waitForFunction(() => !window.exit12n.hotspots.pair().mine, null, { timeout: 10_000 });
  const fourth = await nearestEditable(page, { lat: 40.8178, lon: -73.9615 }, 2).then(({ lat, lon }) => ({ lat, lon }));
  await page.evaluate(async (spot) => { const { tools } = window.exit12n; tools.select(null); tools.setMode("place"); await tools.setStyle({ typeId: "add-bench" }); await tools.placeDot(spot); tools.select(null); }, fourth);
  const back2 = await page.waitForFunction(() => window.exit12n.hotspots.pair().mine && /Mine switched on/.test(document.querySelector("#status")?.innerText ?? ""), null, { timeout: 20_000 }).then(() => true, () => false);
  const landed = await page.evaluate(() => ({ pair: window.exit12n.hotspots.pair(), status: document.querySelector("#status")?.innerText ?? "", pressed: document.querySelector("#view-panel-mine").getAttribute("aria-pressed") }));
  verdict("Mine back on", back2 && landed.pressed === "true", `pair ${JSON.stringify(landed.pair)}, pressed ${landed.pressed}, status "${landed.status}"`);

  // What's there: the Trees box
  await openEye();
  const trees = page.locator('#eye-plate label:has(input[data-layer="trees"])');
  const was = await page.evaluate(() => window.exit12n.state.layers.trees);
  await trees.click();
  await page.waitForFunction((was) => window.exit12n.state.layers.trees === !was, was, { timeout: 30_000 });
  await trees.click();
  await page.waitForFunction((was) => window.exit12n.state.layers.trees === was, was, { timeout: 30_000 });
  verdict("Trees", true, `the trees' layer went ${was ? "off and on" : "on and off"} from the eye's switch`);
} catch (e) {
  verdict("Run", false, `stopped: ${String(e?.message ?? e).split("\n")[0]}`);
} finally {
  await Promise.all(pendingSeen);
  for (const id of created) await vote(id, other, 0).catch(() => {});
  let removed = 0; const left = [];
  for (const id of created) {
    const status = me ? await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": me } }).then((r) => r.status, () => 0) : 0;
    if (status === 204 || status === 404) removed++; else left.push(`${id} (${status})`);
  }
  console.log(`removed ${removed} of ${created.size} seeded submissions${left.length ? `; left: ${left.join(", ")}` : ""}`);
  if (left.length) verdict("Cleanup", false, `${left.length} left`);
  if (errors.length) console.log("page errors:\n  " + errors.join("\n  "));
  await browser.close();
  console.log(`took ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
const ok = verdicts.length > 0 && verdicts.every(Boolean) && errors.length === 0;
console.log(ok ? "Proposal list: PASS" : "Proposal list: FAIL");
process.exit(ok ? 0 : 1);
