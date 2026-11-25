// node check-it-works/92-keep-two-rows.mjs --url http://127.0.0.1:<vite>/ [--shots dir] [--widths 320,360,390,768,1280]
// The bar's second row (Eric, 2026-11-21: "we're going to add a second row; enlarge City Edit, shrink the buttons to
// squares; grab and pointer; the microphone; an eye"), read in a headless page at five widths:
//   - two rows inside the 390 px cap: City Edit's mark across both rows at its aspect ratio; eleven buttons, each one
//     square of the same size (never under 32 px); row 1 menu, Back, Forward, Undo, Redo, the person (rightmost); row 2
//     grab, pointer, microphone, eye, then Add (the + and the word, two columns wide, ending flush with the person); every gap, across and down, the same 4 px; nothing blank
//     or clipped, no horizontal scroll; the bar drawn once, in its final state (never seen with a control missing);
//   - grab and the pointer: one pressed at a time, the pointer turns Select several on and grab off;
//   - the white box: a thin solid white border and a faint translucent white fill, mid-drag, not dotted;
//   - the eye: Trees, Buildings, Others' proposals, Mine in that order (no Bridges), each driving the state the menu's rows
//     drove (Buildings carries the bridges), closing by the eye, its X, Escape and a press outside;
//   - the menu no longer holds Select and move, Select several, nor On the map; the microphone is in the bar, not the cluster.
// Shots: the bar at each width, then at the widest and the narrowest the eye open, each mode pressed, the box mid-drag, the menu.
// Run it under the machine-wide lock on a scratch stack of your own:
//   lockf -k -t 1800 /tmp/exit12n-headless.lock node check-it-works/92-keep-two-rows.mjs --url http://127.0.0.1:5400/ --shots dir
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const url = arg("url", "http://localhost:5173/"), out = arg("shots", "shots/92-keep-two-rows"), widths = arg("widths", "320,360,390,768,1280").split(",").map(Number);
mkdirSync(out, { recursive: true });
const verdicts = [];
const say = (ok, what, detail = "") => { verdicts.push({ ok, what, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail ? `  (${detail})` : ""}`); };
const near = (a, b, tol = 0.6) => Math.abs(a - b) <= tol;

const ROW1 = ["layers-button", "panel-back", "panel-forward", "undo-action", "redo-action", "bar-account-button"];
const ROW2 = ["tool-select", "dock-select-several", "voice-mic", "eye-button", "tool-add"];

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const table = [];
try {
  for (const w of widths) {
    const h = w <= 900 ? 844 : 800;
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    // the bar must never be seen with a control missing: watch every mutation while it shows
    await ctx.addInitScript((ids) => {
      const state = { early: 0, frames: 0 };
      const inspect = () => {
        const bar = document.getElementById("toolbar"); if (!bar) return;
        const shown = getComputedStyle(bar).visibility !== "hidden" && getComputedStyle(bar).display !== "none";
        if (shown) { state.frames += 1; if (ids.some((id) => !document.getElementById(id))) state.early += 1; }
      };
      new MutationObserver(inspect).observe(document, { childList: true, subtree: true, attributes: true });
      requestAnimationFrame(function tick() { inspect(); requestAnimationFrame(tick); });
      window.__barLoad = state;
    }, ["city-edit", ...ROW1, ...ROW2]);
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${url}?tip=0`, { waitUntil: "load" });
    await page.waitForFunction(() => window.exit12n?.tools && window.exit12n.state.phase === "ready" && document.getElementById("toolbar")?.dataset.finalized === "true", null, { timeout: 180000 });
    await page.waitForTimeout(1200);
    const k = `${w}`;

    const read = await page.evaluate(([row1, row2]) => {
      const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }; };
      const shows = (e) => !!e && getComputedStyle(e).display !== "none" && getComputedStyle(e).visibility !== "hidden" && e.getBoundingClientRect().width > 0;
      const one = (id) => { const e = document.getElementById(id); const svg = e?.querySelector("svg"); return { id, ...(box(e) ?? {}), shows: shows(e), icon: svg ? box(svg) : null, text: (e?.textContent ?? "").trim() }; };
      const bar = document.getElementById("toolbar"), city = document.getElementById("city-edit"), logo = city?.querySelector("svg");
      // the logo's box is its eight tiles' box (the file's margin hangs outside it: Eric, 11/24 20:03)
      // (a rect's box leaves out half its stroke: put it back, the tile's outer edge)
      const half = (t) => (logo.getBoundingClientRect().height / 232) * Number(t.getAttribute("stroke-width")) / 2;
      const tiles = [...(logo?.querySelectorAll("rect") ?? [])].map((t) => { const q = t.getBoundingClientRect(), k = half(t); return { left: q.left - k, top: q.top - k, right: q.right + k, bottom: q.bottom + k }; });
      const tileBox = tiles.length ? (() => { const x = Math.min(...tiles.map((t) => t.left)), y = Math.min(...tiles.map((t) => t.top)), r = Math.max(...tiles.map((t) => t.right)), b = Math.max(...tiles.map((t) => t.bottom)); return { x, y, w: r - x, h: b - y, r, b }; })() : null;
      return { row1: row1.map(one), row2: row2.map(one), bar: box(bar), city: box(city), logo: tileBox, logoViewBox: logo?.getAttribute("viewBox"),
        vars: { w: bar.style.getPropertyValue("--bar-logo-w"), h: bar.style.getPropertyValue("--bar-logo-h"), sq: bar.style.getPropertyValue("--bar-square") },
        scroll: document.documentElement.scrollWidth, vw: innerWidth, micInBar: !!bar.querySelector("#voice-mic"), micInCluster: !!document.querySelector("#map-cluster #voice-mic"),
        add: (() => { const a = document.getElementById("tool-add"), wd = a?.querySelector(".word"), g = a?.querySelector(".glyph"); const b = (e) => { const r = e?.getBoundingClientRect(); return r ? { x: r.x, r: r.right, w: r.width } : null; };
          return { word: wd?.textContent.trim() === "Add" && getComputedStyle(wd).display !== "none", wordBox: b(wd), glyphBox: b(g), scrollW: a?.scrollWidth, clientW: a?.clientWidth, overflow: wd ? getComputedStyle(wd).textOverflow : "" }; })(),
        load: window.__barLoad };
    }, [ROW1, ROW2]);
    const all = [...read.row1, ...read.row2];
    const s = all[0].w, add = read.row2[4], squares = all.filter((c) => c.id !== "tool-add");
    say(all.every((c) => c.shows), `${k}: all eleven buttons show`, all.filter((c) => !c.shows).map((c) => c.id).join(","));
    say(squares.every((c) => near(c.w, s) && near(c.h, s)) && s >= 31.5 && near(add.h, s) && near(add.w, 2 * s + 4), `${k}: every button is one square, at least 32 px, and Add is two squares and the gap wide`, `${s.toFixed(1)} px; Add ${add.w.toFixed(1)} x ${add.h.toFixed(1)}`);
    say(read.row1.every((c) => near(c.y, read.row1[0].y)) && read.row2.every((c) => near(c.y, read.row2[0].y)), `${k}: two rows, each on one line`);
    const across = (row) => row.slice(1).map((c, i) => c.x - (row[i].x + row[i].w));
    const gaps = [...across(read.row1), ...across(read.row2), read.row2[0].y - (read.row1[0].y + read.row1[0].h)];
    say(gaps.every((g) => near(g, 4, 0.6)), `${k}: every gap, across and down, is 4 px`, gaps.map((g) => g.toFixed(1)).join(" "));
    say(read.row2.slice(0, 4).every((c, i) => near(c.x, read.row1[i].x)) && near(add.x, read.row1[4].x), `${k}: row 2 stands under row 1 from the left; Add starts in the fifth column`);
    say(near(add.r, read.row1[5].r, 1) && near(read.row1[5].r, Math.max(...all.map((c) => c.r)), 1), `${k}: Add ends flush with the person: both rows end at the same right edge (within 1 px)`, `${add.r.toFixed(2)} vs ${read.row1[5].r.toFixed(2)}`);
    const span = read.row2[0].b - read.row1[0].y;
    say(read.logo.h <= span + 0.5 && read.logo.y >= read.row1[0].y - 0.5 && read.logo.b <= read.row2[0].b + 0.5 && near(read.logo.w / read.logo.h, 442 / 214, 0.02) && read.logoViewBox === "-9 -9 460 232",
      `${k}: City Edit's tiles stand across both rows at their aspect ratio`, `${read.logo.w.toFixed(1)} x ${read.logo.h.toFixed(1)} of ${span.toFixed(1)} tall; vars ${read.vars.w} x ${read.vars.h}`);
    say(near(read.logo.w, parseFloat(read.vars.w), 1) && near(read.logo.h, parseFloat(read.vars.h), 1), `${k}: the tiles are the sizing function's box`);
    say(squares.every((c) => c.icon && c.icon.w > 4 && c.icon.h > 4 && c.text === ""), `${k}: every square shows an icon, none worded (Undo and Redo too: icons of the bar's own set, not letters)`, squares.filter((c) => !(c.icon && c.icon.w > 4 && c.icon.h > 4 && c.text === "")).map((c) => `${c.id}:${c.text}:${c.icon ? c.icon.w : "no icon"}`).join(","));
    say(read.add.word && read.add.wordBox.w > 0 && read.add.wordBox.x >= add.x + 1 && read.add.wordBox.r <= add.r - 1 && read.add.scrollW <= read.add.clientW && read.add.overflow !== "ellipsis" && Math.abs((read.add.wordBox.r + read.add.glyphBox.x) / 2 - (add.x + add.r) / 2) <= 1.5,
      `${k}: Add holds the + and the word "Add" centred together, nothing clipped, no ellipsis`, JSON.stringify(read.add));
    say(read.bar.w <= 390.5 && read.bar.x >= -0.5 && read.bar.r <= read.vw + 0.5, `${k}: the bar is inside the 390 px cap and the screen`, `${read.bar.w.toFixed(1)} px`);
    say(all.every((c) => c.x >= read.bar.x && c.r <= read.bar.r && c.y >= read.bar.y && c.b <= read.bar.b), `${k}: nothing clipped by the bar's edge`);
    say(read.scroll <= read.vw, `${k}: no horizontal scroll`, `${read.scroll} vs ${read.vw}`);
    say(read.micInBar && !read.micInCluster, `${k}: the microphone is in the bar, not the map's cluster`);
    say(read.load.early === 0 && read.load.frames > 0, `${k}: the bar was never seen with a control missing`, `${read.load.frames} frames`);
    // a first visit (nothing kept) shows everything, the trees and the buildings, and the eye's switches say so (Eric, 2026-11-22: everything on by default; it replaced 11/21's buildings off)
    await page.waitForFunction(() => window.exit12n.structures?.group?.getObjectByName("trees"), null, { timeout: 60000 }).catch(() => {});
    const first = await page.evaluate(() => ({ layers: { ...window.exit12n.state.layers }, trees: window.exit12n.structures?.group?.getObjectByName("trees")?.visible, boxes: Object.fromEntries([...document.querySelectorAll("#eye-plate input[data-layer]")].map((i) => [i.dataset.layer, i.checked])), kept: [localStorage.getItem("exit12n.layers.trees"), localStorage.getItem("exit12n.layers.buildings")] }));
    say(first.layers.trees === true && first.layers.buildings === true && first.trees === true && first.boxes.trees === true && first.boxes.buildings === true, `${k}: a first visit shows the trees and the buildings (both on by default), and the eye's switches say so`, JSON.stringify(first));
    say(errors.length === 0, `${k}: no page errors`, errors.join(" | "));
    table.push({ width: w, square: s, gap: gaps[0], logo: `${read.logo.w.toFixed(1)}x${read.logo.h.toFixed(1)}`, bar: read.bar.w });
    await page.screenshot({ path: `${out}/bar-${w}.png`, clip: { x: 0, y: 0, width: Math.min(w, 460), height: 150 } });

    // the pair, the white box, the eye and the menu: at the widest and the narrowest, and at a phone's width
    if (w === widths[0] || w === 390 || w === widths[widths.length - 1]) {
      const pressed = (id) => page.evaluate((i) => document.getElementById(i)?.getAttribute("aria-pressed"), id);
      const group = () => page.evaluate(() => window.exit12n.state.groupMode);
      const mode = () => page.evaluate(() => window.exit12n.tools.mode());
      say(await pressed("tool-select") === "true" && await pressed("dock-select-several") === "false" && !(await group()), `${k}: at the start grab is pressed and the pointer is not`);
      await page.click("#dock-select-several");
      say(await pressed("dock-select-several") === "true" && await pressed("tool-select") === "false" && await group() && (await mode()) === "select", `${k}: the pointer turns select several on and takes grab's pressed state`);
      await page.screenshot({ path: `${out}/pointer-pressed-${w}.png`, clip: { x: 0, y: 0, width: Math.min(w, 460), height: 150 } });
      if (w >= 768) {
        // the white box, mid-drag, on bare ground right of the panel
        const x0 = Math.round(w * 0.55), y0 = 330;
        await page.mouse.move(x0, y0); await page.mouse.down();
        for (let i = 1; i <= 8; i++) await page.mouse.move(x0 + i * 22, y0 + i * 14);
        const box = await page.evaluate(() => { const e = document.getElementById("select-box"); if (!e) return null; const c = getComputedStyle(e); return { style: c.borderTopStyle, width: c.borderTopWidth, color: c.borderTopColor, fill: c.backgroundColor, w: e.getBoundingClientRect().width }; });
        say(!!box && box.style === "solid" && box.width === "1px" && box.color === "rgb(255, 255, 255)" && /^rgba\(255, 255, 255, 0?\.\d+\)$/.test(box.fill) && box.w > 100, `${k}: the multi-select box is a thin solid white border with a faint white fill`, JSON.stringify(box));
        await page.screenshot({ path: `${out}/white-box-${w}.png`, clip: { x: Math.max(0, x0 - 80), y: y0 - 80, width: 360, height: 280 } });
        await page.screenshot({ path: `${out}/white-box-full-${w}.png` });
        await page.mouse.up();
      }
      await page.click("#tool-select");
      say(await pressed("tool-select") === "true" && await pressed("dock-select-several") === "false" && !(await group()), `${k}: grab leaves select several and is pressed again`);
      await page.screenshot({ path: `${out}/grab-pressed-${w}.png`, clip: { x: 0, y: 0, width: Math.min(w, 460), height: 150 } });

      // the eye
      const eyeRows = () => page.evaluate(() => [...document.querySelectorAll("#eye-plate .pane-row")].map((r) => (r.querySelector(".label")?.textContent ?? "").trim()));
      say(await page.evaluate(() => document.getElementById("eye-plate")?.hidden === true), `${k}: the eye's plate is closed at the start`);
      await page.click("#eye-button");
      await page.waitForTimeout(300);
      const labels = await eyeRows();
      say(JSON.stringify(labels) === JSON.stringify(["Trees", "Buildings", "Others' proposals", "Mine"]), `${k}: the eye lists Trees, Buildings, Others' proposals, Mine (no Bridges)`, labels.join(" | "));
      const plate = await page.evaluate(() => { const r = document.getElementById("eye-plate").getBoundingClientRect(), b = document.getElementById("toolbar").getBoundingClientRect(); return { x: r.x, y: r.y, r: r.right, b: r.bottom, barBottom: b.bottom, vw: innerWidth, vh: innerHeight, x_close: !!document.querySelector("#eye-plate #eye-close, #eye-plate .close"), classes: document.getElementById("eye-plate").className }; });
      say(plate.x >= 0 && plate.r <= plate.vw && plate.b <= plate.vh && plate.y >= plate.barBottom - 0.5 && !plate.x_close && /\bplate\b/.test(plate.classes) && /\bpopover\b/.test(plate.classes), `${k}: the menu drops under the bar as a dropdown (the plate and popover classes), inside the screen, with no X`, JSON.stringify(plate));
      await page.screenshot({ path: `${out}/eye-open-${w}.png` });
      // each switch drives the state the menu's rows drove
      const layers = () => page.evaluate(() => ({ ...window.exit12n.state.layers }));
      // a first visit has everything on (Eric, 2026-11-22), so the first press of Buildings turns them off
      await page.click('#eye-plate input[data-layer="buildings"]', { force: true });
      let st = await layers();
      say(!st.buildings && !st.bridges && !st.piers && !st.features && st.trees, `${k}: Buildings off hides the bridges (decks, piers, outlines) with them and leaves the trees`, JSON.stringify(st));
      await page.click('#eye-plate input[data-layer="buildings"]', { force: true });
      st = await layers();
      say(st.buildings && st.bridges && st.piers && st.features && st.trees, `${k}: Buildings on brings the bridges with them`, JSON.stringify(st));
      await page.click('#eye-plate input[data-layer="trees"]', { force: true });
      st = await layers();
      say(!st.trees && st.buildings && st.bridges, `${k}: Trees off hides the trees alone`);
      await page.click('#eye-plate input[data-layer="trees"]', { force: true });
      const pair = () => page.evaluate(() => window.exit12n.views.pair());
      const was = await pair();
      await page.click("#view-panel-mine"); await page.waitForTimeout(400);
      const afterMine = await pair();
      say(afterMine.mine === !was.mine && afterMine.others === was.others, `${k}: Mine drives the views' pair`, JSON.stringify(afterMine));
      await page.click("#view-panel-others"); await page.waitForTimeout(400);
      const afterOthers = await pair();
      say(afterOthers.others === !was.others && afterOthers.mine === afterMine.mine, `${k}: Others' proposals drives the views' pair`, JSON.stringify(afterOthers));
      await page.click("#view-panel-others"); await page.click("#view-panel-mine"); await page.waitForTimeout(300);
      // it closes three ways, as the Add menu does
      const open = () => page.evaluate(() => document.getElementById("eye-plate").hidden === false);
      await page.click("#eye-button"); say(!(await open()), `${k}: the eye closes it`);
      await page.click("#eye-button"); await page.keyboard.press("Escape"); say(!(await open()), `${k}: Escape closes it`);
      await page.click("#eye-button"); await page.mouse.click(Math.round(w * 0.6), Math.round(h * 0.7)); say(!(await open()), `${k}: a press outside closes it`);
      // the eye's menu and the Add menu are one dropdown: the same plate look and the same place under their buttons
      await page.click("#eye-button"); await page.waitForTimeout(250);
      const look = (id) => page.evaluate((i) => { const e = document.getElementById(i), c = getComputedStyle(e), r = e.getBoundingClientRect(); return { bg: c.backgroundColor, border: c.border, shadow: c.boxShadow, blur: c.backdropFilter, pos: c.position, top: Math.round(r.top), left: Math.round(r.left), bottom: Math.round(r.bottom), z: c.zIndex }; }, id);
      const eyeLook = await look("eye-plate");
      await page.screenshot({ path: `${out}/eye-for-compare-${w}.png` });
      await page.click("#tool-add"); await page.waitForTimeout(400);
      const addOpen = await page.evaluate(() => document.getElementById("presets")?.hidden === false && document.getElementById("eye-plate").hidden === true);
      const addLook = await look("presets");
      await page.screenshot({ path: `${out}/add-for-compare-${w}.png` });
      const same = ["bg", "border", "shadow", "blur", "pos", "top", "z"].every((key) => eyeLook[key] === addLook[key]) && (w <= 900 ? eyeLook.left === addLook.left : true);
      say(addOpen && same, `${k}: opening Add closes the eye's menu, and the two plates have one look and one place`, JSON.stringify({ eyeLook, addLook }));
      await page.keyboard.press("Escape"); await page.waitForTimeout(200);
      say(!(await page.evaluate(() => document.getElementById("presets").hidden === false)), `${k}: Escape closes the Add menu`);
      await page.waitForTimeout(200);
      await page.screenshot({ path: `${out}/eye-closed-${w}.png`, clip: { x: 0, y: 0, width: Math.min(w, 460), height: 150 } });

      // the menu
      await page.click("#layers-button");
      await page.waitForFunction(() => document.getElementById("rail")?.dataset.view === "menu", null, { timeout: 10000 });
      await page.waitForTimeout(400);
      const menu = await page.evaluate(() => { const rail = document.getElementById("rail"); const labels = [...rail.querySelectorAll(".pane-label")].map((e) => e.textContent.trim()); return { labels, hasSelect: !!rail.querySelector("#tool-select, #dock-select-several, #tool-select-slot"), text: rail.innerText, switches: rail.querySelectorAll("[data-layer], #view-panel-mine, #view-panel-others, #trees-buildings").length }; });
      say(!menu.hasSelect && !menu.labels.includes("On the map") && !/Select and move|Select several|Bridges|Show existing objects/i.test(menu.text) && menu.switches === 0 && menu.labels.includes("Colours"), `${k}: the menu holds no Select rows and no On the map, and keeps the colour key`, menu.labels.join(" | "));
      await page.screenshot({ path: `${out}/menu-${w}.png` });
    }
    await ctx.close();
  }
} finally { await browser.close(); }
console.table(table);
writeFileSync(`${out}/results.json`, JSON.stringify({ table, verdicts }, null, 2));
const failed = verdicts.filter((v) => !v.ok);
console.log(`${verdicts.length - failed.length} of ${verdicts.length} passed`);
if (failed.length) { console.error(failed.map((f) => `FAIL ${f.what} ${f.detail}`).join("\n")); process.exitCode = 1; }
