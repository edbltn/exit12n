// Check 64: the bar's CITY EDIT mark is sphericalharmonics.org's (Eric, 2026-11-24: "use the correct CITY EDIT logo, the one shown
// on sphericalharmonics.org ... keep its letters centred in their boxes"). On the real page it reads the mark in the bar:
//   The file     the inline SVG is the site's (its viewBox, eight tiles, eight letter outlines, no text, no picture)
//   Centred      each letter's middle, as drawn on screen, is within half a pixel of its tile's middle, across and down
//   In the bar   the mark spans the bar's two rows at its own 460 by 232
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
    return { viewBox: svg.getAttribute("viewBox"), text: svg.querySelectorAll("text, image").length, tiles: [...svg.querySelectorAll("rect")].map(box), letters: [...svg.querySelectorAll("path")].map(box), svg: box(svg), rows, colour: getComputedStyle(svg).color };
  });
  say("The file", m.viewBox === "-9 -9 460 232" && m.tiles.length === 8 && m.letters.length === 8 && m.text === 0, `viewBox ${m.viewBox}, ${m.tiles.length} tiles, ${m.letters.length} letters, ${m.text} text or images, ink ${m.colour}`);
  const off = m.tiles.map((t, i) => { const l = m.letters[i]; return { dx: (l.x + l.w / 2) - (t.x + t.w / 2), dy: (l.y + l.h / 2) - (t.y + t.h / 2), inside: l.x > t.x && l.y > t.y && l.x + l.w < t.x + t.w && l.y + l.h < t.y + t.h }; });
  const worst = Math.max(...off.map((o) => Math.max(Math.abs(o.dx), Math.abs(o.dy))));
  say("Centred", worst <= 0.5 && off.every((o) => o.inside), `tiles ${m.tiles[0].w.toFixed(1)} px; the furthest letter is ${worst.toFixed(2)} px off its tile's middle (CITY: ${off.slice(0, 4).map((o) => `${o.dx.toFixed(2)},${o.dy.toFixed(2)}`).join(" ")}; EDIT: ${off.slice(4).map((o) => `${o.dx.toFixed(2)},${o.dy.toFixed(2)}`).join(" ")})`);
  const top = Math.min(...m.rows.map((r) => r.y)), bottom = Math.max(...m.rows.map((r) => r.y + r.h));
  say("In the bar", Math.abs(m.svg.w / m.svg.h - 460 / 232) < 0.02 && m.svg.y >= top - 0.5 && m.svg.y + m.svg.h <= bottom + 0.5 && m.svg.h >= (bottom - top) - 2,
    `mark ${m.svg.w.toFixed(1)} × ${m.svg.h.toFixed(1)} px, the two rows ${top.toFixed(1)} to ${bottom.toFixed(1)}`);
  const clip = { x: Math.max(0, m.svg.x - 12), y: Math.max(0, top - 12), width: Math.min(phone ? 390 : 520, m.svg.w + 24 + (phone ? 240 : 360)), height: bottom - top + 24 };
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
