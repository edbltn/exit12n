// Check 64: the bar's CITY EDIT mark is sphericalharmonics.org's (Eric, 2026-11-24: "use the correct CITY EDIT logo, the one shown
// on sphericalharmonics.org ... keep its letters centred in their boxes"). On the real page it reads the mark in the bar:
//   The file     the inline SVG is the site's (its viewBox, eight tiles, eight letter outlines, no text, no picture)
//   Centred      each letter's middle, as drawn on screen, is within half a pixel of its tile's middle, across and down
//   In the bar   the mark is drawn whole at its 460 by 232, and its tiles span the bar's two rows
//   Lined up     (Eric, 11/24 20:03) each row of tiles has its row of buttons' top and bottom edges, within half a pixel, where
//                the mark has its full height (a desk, a 390 px phone), and the gap from the tiles to the menu is the bar's gap
// and takes a zoomed picture of the bar's left end (three device pixels a CSS pixel). `--phone`: 390 × 844 with touch.
//   lockf -k -t 3600 /tmp/exit12n-headless.lock node check-it-works/64-show-the-city-edit-mark.mjs --url … [--phone] [--tag exit12n]
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const phone = args.includes("--phone");
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("tip", "0");
const shotDir = opt("--shots", "shots/64");
const name = `cityedit-logo-${opt("--tag", "exit12n")}-${phone ? "phone" : "desk"}`;
mkdirSync(shotDir, { recursive: true });
const verdicts = [];
const say = (what, ok, detail) => { verdicts.push(ok); console.log(`${what}: ${ok ? "PASS" : "FAIL"} (${detail})`); };

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
try {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, deviceScaleFactor: 3, hasTouch: phone, isMobile: phone });
  await context.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url.toString(), { waitUntil: "load" });
  await page.waitForSelector("#city-edit svg", { state: "visible", timeout: 240_000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById("toolbar")).visibility !== "hidden", null, { timeout: 120_000 });
  await page.waitForTimeout(800);
  const m = await page.evaluate(() => {
    const a = document.getElementById("city-edit"), svg = a.querySelector("svg"), box = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
    const rows = [...document.querySelectorAll("#toolbar #layers-button, #toolbar #tool-select")].map(box);
    const menu = box(document.getElementById("layers-button")), back = box(document.getElementById("panel-back"));
    return { viewBox: svg.getAttribute("viewBox"), text: svg.querySelectorAll("text, image").length, tiles: [...svg.querySelectorAll("rect")].map((t) => { const b = box(t), k = (svg.getBoundingClientRect().height / 232) * Number(t.getAttribute("stroke-width")) / 2; return { x: b.x - k, y: b.y - k, w: b.w + 2 * k, h: b.h + 2 * k }; }), /* a rect's box leaves out half its stroke: put it back, the tile's outer edge */ letters: [...svg.querySelectorAll("path")].map(box), svg: box(svg), rows, menu, back, colour: getComputedStyle(svg).color };
  });
  say("The file", m.viewBox === "-9 -9 460 232" && m.tiles.length === 8 && m.letters.length === 8 && m.text === 0, `viewBox ${m.viewBox}, ${m.tiles.length} tiles, ${m.letters.length} letters, ${m.text} text or images, ink ${m.colour}`);
  const off = m.tiles.map((t, i) => { const l = m.letters[i]; return { dx: (l.x + l.w / 2) - (t.x + t.w / 2), dy: (l.y + l.h / 2) - (t.y + t.h / 2), inside: l.x > t.x && l.y > t.y && l.x + l.w < t.x + t.w && l.y + l.h < t.y + t.h }; });
  const worst = Math.max(...off.map((o) => Math.max(Math.abs(o.dx), Math.abs(o.dy))));
  say("Centred", worst <= 0.5 && off.every((o) => o.inside), `tiles ${m.tiles[0].w.toFixed(1)} px; the furthest letter is ${worst.toFixed(2)} px off its tile's middle (CITY: ${off.slice(0, 4).map((o) => `${o.dx.toFixed(2)},${o.dy.toFixed(2)}`).join(" ")}; EDIT: ${off.slice(4).map((o) => `${o.dx.toFixed(2)},${o.dy.toFixed(2)}`).join(" ")})`);
  const top = Math.min(...m.rows.map((r) => r.y)), bottom = Math.max(...m.rows.map((r) => r.y + r.h));
  const T = { x: Math.min(...m.tiles.map((t) => t.x)), y: Math.min(...m.tiles.map((t) => t.y)), r: Math.max(...m.tiles.map((t) => t.x + t.w)), b: Math.max(...m.tiles.map((t) => t.y + t.h)) };
  say("In the bar", Math.abs(m.svg.w / m.svg.h - 460 / 232) < 0.02 && T.y >= top - 0.5 && T.b <= bottom + 0.5 && T.b - T.y >= (bottom - top) - 4,
    `mark drawn ${m.svg.w.toFixed(1)} × ${m.svg.h.toFixed(1)} px, its tiles ${T.y.toFixed(1)} to ${T.b.toFixed(1)}, the two rows ${top.toFixed(1)} to ${bottom.toFixed(1)}`);
  const full = Math.abs((T.b - T.y) - (bottom - top)) < 1;
  const r1 = m.tiles.slice(0, 4), r2 = m.tiles.slice(4), [b1, b2] = m.rows;
  const edges = [r1[0].y - b1.y, (r1[0].y + r1[0].h) - (b1.y + b1.h), r2[0].y - b2.y, (r2[0].y + r2[0].h) - (b2.y + b2.h)];
  const gapAfter = m.menu.x - T.r, barGap = m.back.x - (m.menu.x + m.menu.w);
  say("Lined up", (!full || edges.every((e) => Math.abs(e) <= 0.5)) && Math.abs(gapAfter - barGap) <= 0.5,
    `${full ? "full height" : "the mark gives way on this width, centred"}; tile rows' top and bottom edges vs the buttons' ${edges.map((e) => e.toFixed(2)).join(" ")} px; gap after the tiles ${gapAfter.toFixed(2)} px, the bar's ${barGap.toFixed(2)} px`);
  const clip = { x: Math.max(0, Math.min(m.svg.x, T.x) - 12), y: Math.max(0, top - 12), width: Math.min(phone ? 390 : 520, m.svg.w + 24 + (phone ? 240 : 360)), height: bottom - top + 24 };
  await page.screenshot({ path: join(shotDir, `${name}.png`), clip });
  await page.screenshot({ path: join(shotDir, `${name}-mark.png`), clip: { x: m.svg.x - 4, y: m.svg.y - 4, width: m.svg.w + 8, height: m.svg.h + 8 } });
  console.log(`screenshots: ${name}.png, ${name}-mark.png (3 device px a CSS px)`);
} catch (e) {
  say("City Edit mark", false, `stopped: ${String(e?.message ?? e).split("\n")[0]}`);
} finally {
  say("No page errors", !errors.length, errors.slice(0, 3).join(" || ") || "none");
  await browser.close();
}
const failed = verdicts.filter((v) => !v).length;
console.log(failed ? `${failed} of ${verdicts.length} failed` : `all ${verdicts.length} passed`);
process.exit(failed ? 1 : 0);
