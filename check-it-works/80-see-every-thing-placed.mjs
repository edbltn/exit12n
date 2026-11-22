// node check-it-works/80-see-every-thing-placed.mjs --url http://localhost:<your vite or build>/ --api http://127.0.0.1:<your api>/api [--gl metal|swiftshader] [--out shots/m80-placed.png] [--allow-shared]
// Everything the Add menu can place shows (Eric, 2026-11-16: a drinking fountain he placed "is not visible on the map"). On a
// phone profile (iPhone 15), one of every type the area's Add list offers (the area's own list; for Exit 12N the first --max,
// 12 by default) is placed in a row by the tools' handle; each must stand on the map as an object (a mesh with vertices, a box
// of a plausible size at the type's own width) and wear a pin at every zoom (Eric, 2026-11-21: the circles "disappear when I
// zoom in, shouldn't"): the large pin (32 px) from the 140 m the app comes in to after placing and from the first view, the
// small one (23 px) standing over the object close up (6 m), with no step in between; from far enough that pins crowd, they
// stand in one with a count, and a tap on it selects the proposal it shows. A fountain, a bench, a bike rack are placed at
// their own size, not the 40 m of Eric's. A pin is the map's to the touch: a tap on it selects its drawing, a drag that starts
// on it moves the map, and a pinch with a finger on it zooms the map, never the page (the review of 2026-11-16). Where the area has
// fixed sizes (its file's `fixedSizes`: Riverside) a selected fountain has no resize squares; where it has none (Exit 12N) it is
// sized by hand as before. Deletes what it drew in a `finally`; refuses the shared API (:5112) unless --allow-shared.
import { chromium, devices } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const out = opt("--out", "shots/m80-placed.png");
mkdirSync(dirname(out), { recursive: true });
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("tip", "0");
const api = opt("--api", null);
const max = Number(opt("--max", "12"));
const verdicts = [];
const say = (name, ok, detail) => { verdicts.push(ok); console.log(`${name}: ${ok ? "PASS" : "FAIL"} (${detail})`); };
console.log(`${new Date().toISOString()} check 80 starts`);
if (!api) { console.log("--api is needed (the votes API this page talks to), to delete what the check draws"); process.exit(2); }
if ((new URL(api).port === "5112" || url.port === "5173") && !args.includes("--allow-shared")) { console.log("refusing the shared stack: pass your own --url and --api, or --allow-shared"); process.exit(2); }

const gl = opt("--gl", "swiftshader");
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];
const browser = await chromium.launch({ headless: true, args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
const made = [];
let me = null;
try {
  const ctx = await browser.newContext({ ...devices["iPhone 15"], deviceScaleFactor: 1, hasTouch: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.name", "Placed check"); } catch { /* storage off */ } });
  await page.goto(url.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
  await page.waitForTimeout(12_000);
  const skip = page.locator("#name-skip");
  if (await skip.isVisible().catch(() => false)) await skip.tap();
  const area = (await page.evaluate(() => document.body.dataset.area)) || "exit12n";
  me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
  const fixture = JSON.parse(readFileSync(new URL("../65-speak-to-the-map/choices-by-area.json", import.meta.url), "utf8"));
  const wanted = fixture[area === "exit12n" ? "exit12n" : area].types.map((t) => t.id).slice(0, area === "exit12n" ? max : 99);
  const at = await page.evaluate(() => window.exit12n.rig.state().focus);
  // the row's spots, 40 m apart: east to west through the focus where the editable area holds them all; where it does not
  // (Exit 12N's is a strip along the parkway since 2026-11-21), along whichever line through the focus holds the most
  const lay = await page.evaluate(([n, at]) => {
    const { region } = window.exit12n;
    const spotsOf = (deg, first) => Array.from({ length: n + 4 }, (_, i) => [at[0] + (first + i) * 40 * Math.sin(deg * Math.PI / 180), at[1] + (first + i) * 40 * Math.cos(deg * Math.PI / 180)]);
    const run = (spots) => { let k = 0; while (k < spots.length && region.contains(spots[k][0], spots[k][1])) k++; return k; };
    let best = { deg: 90, spots: spotsOf(90, -n / 2), k: 0 };
    best.k = run(best.spots);
    for (let deg = 0; deg < 180 && best.k < n + 1; deg += 5) for (let first = -n - 4; first <= 0; first++) { const spots = spotsOf(deg, first), k = run(spots); if (k > best.k) best = { deg, spots, k }; }
    return { deg: best.deg, spots: best.spots.slice(0, best.k) };
  }, [wanted.length, at]);
  if (lay.spots.length < wanted.length) console.log(`the editable area holds ${lay.spots.length} of the ${wanted.length} spots in a row: placing that many`);
  if (!lay.spots.length) throw new Error("no spot in the editable area on any line through the first view's focus: nothing can be placed");
  const screen = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  const placing = wanted.slice(0, lay.spots.length);
  // a spot more, past the row's end, for the object sized by hand further down (else 120 m north of the focus, as before)
  const spare = lay.spots.length > placing.length ? lay.spots[placing.length] : [at[0], at[1] + 120];
  const rows = await page.evaluate(async ([ids, spots]) => {
    const { tools, grid } = window.exit12n;
    const out = [];
    for (let i = 0; i < ids.length; i++) {
      tools.select(null); tools.setMode("place"); await tools.setStyle({ typeId: ids[i] });
      const s = await tools.placeDot(grid.local.toLatLon(spots[i][0], spots[i][1]));
      out.push({ id: s.id, typeId: s.typeId, widthM: s.widthM, x: s.coords[0][0], y: s.coords[0][1] });
    }
    tools.setMode("select"); tools.select(null);
    await tools.modelsSettled();
    return out;
  }, [placing, lay.spots]);
  for (const r of rows) made.push(r.id);
  await page.waitForTimeout(1500);

  const look = async (distance, focusOf) => {
    await page.evaluate(([f, d]) => window.exit12n.rig.goTo({ x: f[0], y: f[1], headingDeg: window.exit12n.rig.state().heading, distance: d }, false), [focusOf, distance]);
    await page.waitForTimeout(2500);
  };
  // drawn: an object stands for each, at the type's own width
  const drawn = await page.evaluate((ids) => ids.map((id) => window.exit12n.tools.drawn(id)), rows.map((r) => r.id));
  const bad = rows.map((r, i) => ({ r, d: drawn[i] })).filter(({ r, d }) => !d || d.meshes < 1 || d.vertices < 12 || Math.max(...d.sizeM) < 0.25 || Math.max(d.sizeM[0], d.sizeM[2]) > Math.max(r.widthM * 3.5, 6));
  say("Each type stands on the map as an object", bad.length === 0, `${rows.length} types placed${bad.length ? `; nothing or the wrong size: ${bad.map(({ r, d }) => `${r.typeId} ${d ? d.sizeM.map((v) => v.toFixed(1)).join("×") : "none"}`).join(", ")}` : ", each with meshes and a box of its own size"}`);
  const small = rows.filter((r) => ["drinking-fountain", "add-bench", "add-bike-parking", "litter-and-recycling-bins", "wayfinding-sign"].includes(r.typeId));
  say("The small things are placed at their own size", small.every((r) => r.widthM <= 2.5), small.map((r) => `${r.typeId} ${r.widthM} m`).join(", "));
  // pinned from the 140 m the app comes in to after placing, and from the first view. The pins are drawn on one canvas
  // over the map (30-draw-proposals/57): `tools.pinned()` says where each stands, in client pixels, and which proposals are in it.
  const pinned = () => page.evaluate(() => window.exit12n.tools.pinned());
  const pinOf = (pins, id) => pins.find((p) => p.ids.includes(id)) ?? null;
  const mid = rows[Math.floor(rows.length / 2)];
  // each small thing looked at in turn (the pins off the screen are not drawn, so not listed)
  const smallIds = small.map((r) => r.id), seen140 = [];
  for (const r of small) {
    await look(140, [r.x, r.y]);
    if ((await pinned()).some((p) => p.id === r.id && p.headPx >= 28 && p.headX > 0 && p.headY > 0 && p.headX < screen.w && p.headY < screen.h)) seen140.push(r.id);
  }
  await look(140, [mid.x, mid.y]);
  const near140 = await pinned();
  const onScreen = near140.filter((p) => p.headX > 0 && p.headY > 0 && p.headX < screen.w && p.headY < screen.h).length;
  await page.screenshot({ path: out });
  console.log(`shot: ${out}`);
  say("A pin over each small thing from 140 m", seen140.length === smallIds.length && onScreen >= 1, `${seen140.length} of ${smallIds.length} small things pinned, ${onScreen} pins in view, each at least 28 px`);
  await look(650, [mid.x, mid.y]);
  const first = await pinned();
  say("Still findable from the first view", rows.every((r) => pinOf(first, r.id)), `${rows.filter((r) => pinOf(first, r.id)).length} of ${rows.length} pinned at 650 m, in ${first.length} pins`);
  // one size rule, no step: from 650 m down to 6 m the fountain's pin goes from the large head to the small one, only ever shrinking
  const fountain = rows.find((r) => r.typeId === "drinking-fountain") ?? rows[0];
  const sizes = [];
  for (let d = 650; d >= 6; d *= 0.8) {
    await page.evaluate(([f, d]) => window.exit12n.rig.goTo({ x: f[0], y: f[1], headingDeg: window.exit12n.rig.state().heading, distance: d }, false), [[fountain.x, fountain.y], d]);
    await page.waitForTimeout(350);
    const p = (await pinned()).find((q) => q.id === fountain.id);
    if (p) sizes.push({ d: Math.round(d), head: p.headPx });
  }
  const steps = sizes.slice(1).map((v, i) => sizes[i].head - v.head);
  say("A pin at every zoom, by one size rule with no step", sizes.length >= 15 && sizes[0].head === 32 && steps.every((k) => k >= -1e-6 && k <= 3),
    `${fountain.typeId} from 650 m to ${sizes.at(-1)?.d} m: head ${sizes[0]?.head} px to ${sizes.at(-1)?.head?.toFixed(1)} px over ${sizes.length} looks, largest step ${Math.max(0, ...steps).toFixed(1)} px`);
  await look(6, [fountain.x, fountain.y]);
  const close = (await pinned()).find((p) => p.id === fountain.id) ?? null;
  const foot = await page.evaluate(([x, y]) => window.exit12n.screenOf(x, y), [fountain.x, fountain.y]);
  const closeAt = await page.evaluate(() => Math.round(window.exit12n.rig.state().distance));
  say("Close up the object is plain and its pin stands over it, small", !!close && close.headPx <= 23.5 && close.y < foot.y - 15,
    close ? `${fountain.typeId} as close as the camera goes (${closeAt} m): a ${close.headPx.toFixed(1)} px pin, its point ${Math.round(foot.y - close.y)} px above the object's foot` : `${fountain.typeId} close up: no pin`);
  // pins that crowd each other stand in one, with a count; a tap on it selects the proposal it shows
  await look(2600, [mid.x, mid.y]);
  await page.evaluate(() => window.exit12n.tools.select(null));
  await page.waitForTimeout(600);
  const far = await pinned();
  const mineFar = far.filter((p) => p.ids.some((id) => rows.some((r) => r.id === id)));
  const stack = mineFar.find((p) => p.ids.length > 1 && p.headY > 150 && p.headY < screen.h - 100 && p.headX > 20 && p.headX < screen.w - 20) ?? null;
  say("Pins that crowd stand in one, with a count", !!stack && rows.every((r) => pinOf(far, r.id)) && mineFar.length < rows.length,
    `${rows.length} proposals 40 m apart from 2600 m: ${mineFar.length} pins, the largest holding ${Math.max(0, ...mineFar.map((p) => p.ids.length))}`);
  if (stack) await page.touchscreen.tap(stack.headX, stack.headY);
  await page.waitForTimeout(800);
  const stackPick = await page.evaluate(() => window.exit12n.tools.selected()?.id ?? null);
  say("A tap on a stack selects the proposal it shows", !!stack && stackPick === stack.id, stack ? `a pin of ${stack.ids.length}: selected ${stackPick === stack.id ? "the one shown" : stackPick ?? "nothing"}` : "no stack within reach");
  // a tap on a pin selects its drawing
  await look(140, [fountain.x, fountain.y]);
  await page.evaluate(() => window.exit12n.tools.select(null));
  await page.waitForTimeout(600);
  // a pin a finger can reach: one of this check's, its head on the screen with nothing but the map under it
  const reachablePin = async () => {
    for (const p of (await pinned()).sort((a, b) => Math.hypot(a.headX - screen.w / 2, a.headY - screen.h / 2) - Math.hypot(b.headX - screen.w / 2, b.headY - screen.h / 2))) {
      if (!rows.some((r) => r.id === p.id) || p.headX < 20 || p.headX > screen.w - 20 || p.headY < 110 || p.headY > screen.h - 100) continue;
      const clear = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e?.matches("#scene > canvas") ? getComputedStyle(e).touchAction : null; }, [p.headX, p.headY]);
      if (clear !== null) return { x: p.headX, y: p.headY, id: p.id, touchAction: clear };
    }
    return null;
  };
  const spot = await reachablePin();
  const shownPins = (await pinned()).length;
  if (spot) await page.touchscreen.tap(spot.x, spot.y);
  await page.waitForTimeout(800);
  const picked = await page.evaluate(() => window.exit12n.tools.selected()?.id ?? null);
  say("A tap on a pin selects its drawing", !!spot && picked === spot.id, `${shownPins} pins shown; tapped ${rows.find((r) => r.id === spot?.id)?.typeId ?? "none"}, selected ${picked ? rows.find((r) => r.id === picked)?.typeId ?? "another" : "nothing"}`);
  // what I placed carries my + (its author's vote): its pin wears the solid disc
  const mineWorn = (await pinned()).filter((p) => rows.some((r) => r.id === p.id));
  say("My vote shows on the pins of what I placed", mineWorn.length >= 1 && mineWorn.every((p) => p.vote === "for"), `${mineWorn.filter((p) => p.vote === "for").length} of ${mineWorn.length} pins of mine wear my +`);
  // the selection's pin is larger and its name rides over it
  const worn = await page.evaluate((id) => { const p = window.exit12n.tools.pinned().find((q) => q.id === id), l = document.querySelector(".object-label")?.getBoundingClientRect(); return p && l ? { head: p.headPx, labelBottom: l.bottom, pinTop: p.headY - p.headPx / 2, labelMid: l.left + l.width / 2, x: p.x } : null; }, picked);
  say("The selected pin is larger and its name stands over it", !!worn && worn.head >= 39 && worn.labelBottom <= worn.pinTop + 2 && Math.abs(worn.labelMid - worn.x) < 6,
    worn ? `head ${worn.head} px; the name's foot ${Math.round(worn.pinTop - worn.labelBottom)} px over the pin's top, ${Math.round(Math.abs(worn.labelMid - worn.x))} px off its middle` : "no pin or no name");
  // each proposal has a button for the keyboard and a screen reader (out of sight): it says the name, and Enter selects
  await page.evaluate(() => window.exit12n.tools.select(null));
  const keyed = await page.evaluate(async (id) => {
    const b = document.querySelector(`#scene .pin-keys button[data-pin="${id}"]`);
    if (!b) return null;
    b.focus();
    const said = b.textContent, focused = document.activeElement === b;
    b.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); b.click();
    await new Promise((r) => setTimeout(r, 300));
    const all = [...document.querySelectorAll("#scene .pin-keys button")];
    const out = { said, focused, selected: window.exit12n.tools.selected()?.id === id, n: all.length, stops: all.filter((x) => x.tabIndex === 0).length };
    b.blur();
    return out;
  }, fountain.id);
  say("Each proposal has a named button for the keyboard, one stop for Tab, and Enter selects it", !!keyed && keyed.focused && keyed.selected && keyed.said.length > 3 && keyed.n >= rows.length && keyed.stops === 1,
    keyed ? `${keyed.n} buttons, ${keyed.stops} in the Tab order; the one asked says "${keyed.said}", took the focus ${keyed.focused ? "" : "not "}and selected ${keyed.selected ? "it" : "nothing"}` : "no button for the proposal");
  await page.evaluate(() => window.exit12n.tools.select(null));
  // a pin is the map's to the touch (real touch events, as in 39): a drag that starts on one pans, a pinch with a finger on one zooms
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map((q, i) => ({ x: q.x, y: q.y, id: i, radiusX: 9, radiusY: 9, force: 1 })) });
  const play = async (frames) => { await touch("touchStart", frames[0]); for (const f of frames.slice(1)) { await page.waitForTimeout(16); await touch("touchMove", f); } await page.waitForTimeout(16); await touch("touchEnd", []); };
  const view = () => page.evaluate(() => { const s = window.exit12n.rig.state(); return { x: s.focus[0], y: s.focus[1], d: s.distance, sel: window.exit12n.tools.selected()?.id ?? null, scale: window.visualViewport?.scale ?? 1 }; });
  await page.evaluate(() => window.exit12n.tools.select(null));
  await page.waitForTimeout(1200);
  const from = await reachablePin();
  const v0 = await view();
  const spots = () => page.evaluate(() => Object.fromEntries(window.exit12n.tools.submissions().map((s) => [s.id, [s.coords[0][0], s.coords[0][1]]])));
  const spots0 = await spots();
  if (from) await play(Array.from({ length: 11 }, (_, i) => [{ x: from.x, y: from.y - 12 * i }])); // 120 px up, from the pin
  await page.waitForTimeout(900);
  const v1 = await view();
  const panned = Math.hypot(v1.x - v0.x, v1.y - v0.y);
  const spots1 = await spots();
  const carried = v1.sel && spots0[v1.sel] && spots1[v1.sel] ? Math.hypot(spots1[v1.sel][0] - spots0[v1.sel][0], spots1[v1.sel][1] - spots0[v1.sel][1]) : 0;
  // since 2026-11-21 (Eric: "click and drag on the pin icon for an object should also move it", mouse and finger alike) a drag that starts on the pin of an object of mine
  // moves that object and not the map (a drag from someone else's pin pans: 39 reads that)
  say("A drag that starts on a pin of mine moves its object, not the map", !!from && panned < 1 && !!v1.sel && carried > 1 && from.touchAction === "none",
    from ? `120 px from a pin: the view moved ${panned.toFixed(1)} m, its object ${v1.sel ? `selected and moved ${carried.toFixed(1)} m` : "not selected"}; the map's touch-action under the pin is ${from.touchAction}` : "no pin within reach");
  await look(140, [fountain.x, fountain.y]); // back over the row: the drag left it at the screen's edge
  const v1b = await view();
  const held = await reachablePin();
  const side = held && held.x < 200 ? 1 : -1;
  if (held) await play(Array.from({ length: 13 }, (_, i) => [{ x: held.x, y: held.y }, { x: held.x + side * (50 + 10 * i), y: held.y }])); // one finger on the pin, the other going away from it
  await page.waitForTimeout(900);
  const v2 = await view();
  say("A pinch with a finger on a pin zooms the map, not the page", !!held && v2.d < v1b.d * 0.8 && v2.scale === 1 && v2.sel === null,
    held ? `the fingers went from 50 to 170 px apart: the camera from ${Math.round(v1b.d)} m to ${Math.round(v2.d)} m, the page at scale ${v2.scale}, ${v2.sel ? "the pin's drawing selected" : "nothing selected"}` : "no pin within reach");
  // resize squares (Eric, 2026-11-16: far too big): none on a fixed-size object, a fingertip's on one that is sized by hand
  const squares = () => page.evaluate(() => [...document.querySelectorAll(".handle")].map((e) => ({ kind: [...e.classList].find((c) => c.startsWith("handle-")), px: Math.round(e.getBoundingClientRect().width), face: Math.round((e.firstElementChild ?? e).getBoundingClientRect().width) })));
  const fixedRow = fountain;
  await look(40, [fixedRow.x, fixedRow.y]);
  await page.evaluate((id) => window.exit12n.tools.select(id), fixedRow.id);
  await page.waitForTimeout(1200);
  const onFixed = await squares();
  // fixed sizes are the area's own rule (its file's `fixedSizes`): where there is none, the same object is sized by hand
  const fixedHere = area !== "exit12n" && JSON.parse(readFileSync(new URL(`../10-fetch-the-ground/areas/${area}.json`, import.meta.url), "utf8")).fixedSizes === true;
  const resizers = onFixed.filter((h) => /corner|edge|rotate/.test(h.kind)).length;
  if (fixedHere) say("No resize squares on a fixed-size object", resizers === 0, `${fixedRow.typeId} selected: ${onFixed.length} handles`);
  else say("No fixed sizes here: the same object is sized by hand, as before", resizers >= 1, `${fixedRow.typeId} selected: ${resizers} resize handle(s) of ${onFixed.length}`);
  const sized = await page.evaluate(async (at) => {
    const { tools, grid } = window.exit12n;
    tools.select(null); tools.setMode("place"); await tools.setStyle({ typeId: "playground" });
    const s = await tools.placeDot(grid.local.toLatLon(at[0], at[1]));
    tools.setMode("select"); tools.select(s.id); await tools.modelsSettled();
    return { id: s.id, x: s.coords[0][0], y: s.coords[0][1], w: s.widthM };
  }, spare);
  made.push(sized.id);
  await look(60, [sized.x, sized.y]);
  await page.waitForTimeout(1200);
  const onSized = (await squares()).filter((h) => /corner|edge|rotate/.test(h.kind));
  say("Small squares on one sized by hand (one corner on a box that is small on the screen, four and a stem on a big one)", onSized.length >= 1 && onSized.length <= 5 && onSized.every((h) => h.kind !== "handle-edge" && h.px <= 40 && h.px >= 20), `playground ${sized.w} m selected: ${onSized.map((h) => `${h.kind.replace("handle-", "")} ${h.px} px`).join(", ")}`);
  await page.screenshot({ path: out.replace(/\.png$/, "-squares.png") });
  // going to a small object (a link, a row of Top proposals, a voice line) stands back to show where it is (2026-11-16, note 3: the view
  // fitted to 1.6 m stood inside the crowns): the camera is at least 130 m out, the pin is on the screen, the card is open
  await page.evaluate(() => window.exit12n.tools.select(null));
  await page.evaluate(() => window.exit12n.rig.goTo({ ...window.exit12n.rig.state(), x: window.exit12n.rig.state().focus[0] + 300, y: window.exit12n.rig.state().focus[1], distance: 400 }, false));
  await page.waitForTimeout(1500);
  await page.evaluate((id) => window.exit12n.visits.visit(id), fixedRow.id);
  await page.waitForFunction((id) => window.exit12n.tools.selected()?.id === id, fixedRow.id, { timeout: 30_000 }).catch(() => {});
  await page.waitForTimeout(4000);
  const visit = await page.evaluate((id) => ({ d: window.exit12n.rig.state().distance, sel: window.exit12n.tools.selected()?.typeId ?? null, pins: window.exit12n.tools.pinned().filter((p) => p.id === id && p.headPx >= 28 && p.headX >= 0 && p.headX <= innerWidth && p.headY >= 0 && p.headY <= innerHeight).length }), fixedRow.id);
  await page.screenshot({ path: out.replace(/\.png$/, "-visit.png") });
  say("Going to a small object stands back and the pin marks it", visit.d >= 130 && visit.sel === fixedRow.typeId && visit.pins >= 1, `the camera ${Math.round(visit.d)} m out, ${visit.sel} selected, ${visit.pins} pin(s) on the screen`);
  say("No page errors", errors.length === 0, errors.length ? errors.slice(0, 3).join(" | ") : "none");
} catch (e) {
  say("See every thing placed", false, `stopped: ${String(e?.message ?? e).slice(0, 300)}`);
} finally {
  for (const id of made) {
    const status = await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": me ?? "" } }).then((r) => r.status, () => 0);
    if (status >= 300) console.log(`cleanup: DELETE ${id} answered ${status}`);
  }
  await browser.close();
}
process.exitCode = verdicts.every(Boolean) && verdicts.length ? 0 : 1;
