// node check-it-works/97-keep-the-card-row.mjs --url http://localhost:<your vite>/ --api http://127.0.0.1:<your api>/api [--gl metal|swiftshader] [--out shots/card-row]
// The proposal view's line (Eric, 2026-11-21): minus, the count, plus, Share, Copy and Details stand on ONE line, all five buttons
// the same size, nothing wrapped or cut, at a phone (390 x 844, touch) and a desk (1280 x 800); on the phone the whole line is inside what the closed
// sheet shows, with no scrolling. A fountain of mine is placed and selected; the card is read and shot (<out>-phone.png, <out>-desk.png).
// Deletes what it drew in a `finally`; refuses the shared API (:5112) unless --allow-shared.
import { chromium } from "playwright";
import { standOnEditableGround } from "./07-find-editable-ground.mjs";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const out = opt("--out", "shots/card-row");
mkdirSync(dirname(out), { recursive: true });
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("tip", "0");
const api = opt("--api", null);
const verdicts = [];
const say = (name, ok, detail) => { verdicts.push(ok); console.log(`${name}: ${ok ? "PASS" : "FAIL"} (${detail})`); };
console.log(`${new Date().toISOString()} check 97 starts`);
if (!api) { console.log("--api is needed (the votes API this page talks to), to delete what the check draws"); process.exit(2); }
if ((new URL(api).port === "5112" || url.port === "5173") && !args.includes("--allow-shared")) { console.log("refusing the shared stack: pass your own --url and --api, or --allow-shared"); process.exit(2); }

const gl = opt("--gl", "swiftshader");
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];
const browser = await chromium.launch({ headless: true, args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
const made = [];
let me = null;

/** The row and its five buttons as the page lays them out. */
const READ_ROW = () => {
  const r = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; };
  const row = document.getElementById("cast"), rail = document.getElementById("rail");
  if (!row) return null;
  const ids = ["cast-down", "cast-count", "cast-up", "share", "copy", "card-details-button"];
  const kids = Object.fromEntries(ids.map((id) => { const e = document.getElementById(id); return [id, e && { ...r(e), cls: e.className, cut: [...e.children].some((c) => { const a = c.getBoundingClientRect(), b = e.getBoundingClientRect(); return a.width > 0 && (a.left < b.left - 1 || a.right > b.right + 1); }), why: `scroll ${e.scrollWidth}x${e.scrollHeight} client ${e.clientWidth}x${e.clientHeight} kids ${[...e.children].map((c) => { const a = c.getBoundingClientRect(); return `${c.tagName}:${Math.round(a.left - e.getBoundingClientRect().left)},${Math.round(a.width)}`; })}` }]; }));
  // (not scrollWidth or scrollHeight: the 44 px press area the buttons reach with on a phone is a ::before past their edge, x12-style 9ca0306, and counts there)
  const tally = document.getElementById("cast-tally");
  return { row: r(row), rail: r(rail), railScroll: { top: rail.scrollTop, scrollH: rail.scrollHeight, clientH: rail.clientHeight }, kids, tally: tally && r(tally), vw: innerWidth, vh: innerHeight,
    sheetBottom: Math.min(rail.getBoundingClientRect().bottom, innerHeight) };
};

try {
  for (const [label, viewport, touch] of [["phone", { width: 390, height: 844 }, true], ["desk", { width: 1280, height: 800 }, false]]) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, hasTouch: touch, isMobile: touch, userAgent: touch ? "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" : undefined });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => console.log(`${label} pageerror: ${e.message}`));
    await page.addInitScript(() => { try { localStorage.setItem("exit12n.name", "Card row check"); } catch { /* storage off */ } });
    await page.goto(url.toString(), { waitUntil: "load" });
    await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
    await page.waitForTimeout(8000);
    const skip = page.locator("#name-skip");
    if (await skip.isVisible().catch(() => false)) await (touch ? skip.tap() : skip.click());
    me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
    await standOnEditableGround(page, 8);
    const placed = await page.evaluate(async () => {
      const { tools, grid, rig } = window.exit12n; const at = rig.state().focus;
      tools.select(null); tools.setMode("place"); await tools.setStyle({ typeId: "drinking-fountain" });
      const s = await tools.placeDot(grid.local.toLatLon(at[0], at[1])); tools.setMode("select"); tools.select(s.id);
      rig.goTo({ x: at[0], y: at[1], headingDeg: rig.state().heading, distance: 40 }, false);
      return s.id;
    });
    made.push([placed, me]);
    await page.waitForTimeout(3000);
    const d = await page.evaluate(READ_ROW);
    await page.screenshot({ path: `${out}-${label}.png` });
    if (!d) { say(`the line on ${label}`, false, "no #cast row on the page"); await ctx.close(); continue; }
    const k = d.kids, five = ["cast-down", "cast-up", "share", "copy", "card-details-button"];
    say(`five buttons on ${label}`, five.every((id) => k[id] && k[id].w > 0), five.map((id) => `${id} ${k[id] ? `${Math.round(k[id].w)}x${Math.round(k[id].h)}` : "missing"}`).join(", "));
    const sizes = new Set(five.map((id) => k[id] && `${Math.round(k[id].w)}x${Math.round(k[id].h)}`));
    say(`one size on ${label}`, sizes.size === 1, [...sizes].join(" | "));
    const tops = five.concat("cast-count").map((id) => k[id].t + k[id].h / 2);
    say(`one line on ${label}`, Math.max(...tops) - Math.min(...tops) <= 2, `centres ${tops.map((v) => Math.round(v)).join(", ")}`);
    const inside = Object.values(k).every((e) => e && e.l >= d.row.l - 1 && e.r <= d.row.r + 1) && d.row.r <= d.vw + 1;
    say(`nothing cut or off the page on ${label}`, inside && Object.values(k).every((e) => !e.cut), `row ${Math.round(d.row.l)}..${Math.round(d.row.r)} of ${d.vw}; buttons end at ${Math.round(Math.max(...five.map((id) => k[id].r)))}; outside ${JSON.stringify(Object.entries(k).filter(([, e]) => e && (e.l < d.row.l - 1 || e.r > d.row.r + 1)).map(([i, e]) => [i, Math.round(e.l), Math.round(e.r)]))}; cut ${JSON.stringify(Object.entries(k).filter(([, e]) => e && e.cut).map(([i, e]) => [i, e.why]))}`);
    say(`one class on ${label}`, five.every((id) => /\bbtn\b/.test(k[id].cls)), five.map((id) => k[id].cls).join(" | "));
    if (touch) say(`the line is in what the sheet shows on ${label}`, d.row.b <= d.sheetBottom + 1 && d.railScroll.top === 0 && d.row.b <= d.vh, `row bottom ${Math.round(d.row.b)}, sheet shows to ${Math.round(d.sheetBottom)} of ${d.vh}, scrolled ${d.railScroll.top}`);
    if (d.tally) say(`the words give way, not the buttons on ${label}`, d.tally.l >= k["card-details-button"].r - 1 || d.tally.t >= d.row.t + k["cast-down"].h - 1, `tally ${Math.round(d.tally.l)},${Math.round(d.tally.t)} after the buttons end at ${Math.round(k["card-details-button"].r)}`);
    // Details opened: its region shows its rows, high above zero, inside the sheet (Eric, 2026-11-21: "details looks empty on mobile")
    // (on a desk Details is open already; on a phone the sheet is in peek and the tap must raise it)
    if ((await page.locator("#card-details-button").getAttribute("aria-expanded")) !== "true") await (touch ? page.locator("#card-details-button").tap({ timeout: 8000 }) : page.locator("#card-details-button").click({ timeout: 8000 }));
    await page.waitForTimeout(1000);
    const o = await page.evaluate(() => {
      const el = document.getElementById("card-details"), rail = document.getElementById("rail");
      if (!el) return null;
      const b = el.getBoundingClientRect(), rb = rail.getBoundingClientRect(), cs = getComputedStyle(el);
      return { hidden: el.hidden, display: cs.display, h: b.height, top: b.top, bottom: b.bottom, rows: el.querySelectorAll(".pane-row").length, sections: el.querySelectorAll(".pane-section").length, text: el.innerText.length,
        railTop: rb.top, railBottom: rb.bottom, railH: rb.height, vh: innerHeight, hold: rail.dataset.hold ?? null, scrollH: el.scrollHeight, clientH: el.clientHeight, expanded: document.getElementById("card-details-button").getAttribute("aria-expanded") };
    });
    await page.screenshot({ path: `${out}-${label}-details.png` });
    say(`Details opened on ${label}`, !!o && !o.hidden && o.display !== "none" && o.h > 40 && o.rows > 0 && o.text > 0 && o.top < o.railBottom - 20, JSON.stringify(o));
    await ctx.close();
  }
} catch (e) {
  say("Keep the card row", false, `stopped: ${String(e?.message ?? e).slice(0, 300)}`);
} finally {
  for (const [id, owner] of made) {
    const status = await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": owner ?? "" } }).then((r) => r.status, () => 0);
    if (status >= 300) console.log(`cleanup: DELETE ${id} answered ${status} `);
  }
  await browser.close();
}
process.exitCode = verdicts.every(Boolean) && verdicts.length ? 0 : 1;
