// node check-it-works/27-suggest-your-own.mjs [--url http://localhost:5173/] [--api <the votes API; default: the one the page calls>] [--shots dir]
// No "Create your own" preset; the Add menu's search offers what was typed (Eric, 2026-11-04), with the real pointer
// and keys:
//   Menu: the Add menu's Objects and Paths hold no "Create your own" (no row, no Other family).
//   Exact: typing "Bench" lists the bench and offers no suggestion.
//   Object: typing "Water fountain for dogs" ends the list with “Water fountain for dogs” · Add as object and · Add as
//     path; the arrows reach the object row and Enter arms Place (the toolbar says “Water fountain for dogs”); a click
//     on the ground puts down a drawing the API keeps as create-your-own, a point, named exactly that, grey, 4 m across
//     (a 2 m radius circle); its card shows the name in its name field.
//   Path: the same words, the path row clicked, a press on the ground dragged about 25 m and let go: the API keeps a
//     create-your-own line named exactly that, grey, 1.5 m wide.
//   Escape: Escape in the search closes the menu.
// Deletes its rows in a `finally`; refuses the shared API (:5112) without `--allow-shared`. Run it under the
// machine-wide lock.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const shots = opt("--shots", "shots/27-suggest-your-own");
mkdirSync(shots, { recursive: true });
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("view", "ramp");
url.searchParams.set("name", "Suggest Checker");
let api = opt("--api", null);
if (/:5112\b/.test(api ?? url.toString()) && !args.includes("--allow-shared")) { console.error("Refusing the shared API (:5112): pass --api to your own, or --allow-shared"); process.exit(2); }
const t0 = Date.now();
const NAME = "Water fountain for dogs";
const GREY = "#9e9e9e"; // the Other family: hue 0, no saturation, lightness 0.62

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
async function step(name, fn) { try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; } }

const created = new Set();
const pendingSeen = [];
let me = null, page;
try {
  page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
  page.on("response", (r) => {
    if (r.request().method() !== "POST" || !/\/submissions$/.test(new URL(r.url()).pathname) || r.status() >= 300) return;
    pendingSeen.push(r.json().then((s) => { if (s?.id) created.add(s.id); }, () => {}));
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !m.text().includes("ERR_CONNECTION_RESET")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  await page.goto(url.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
  me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
  if (/:5112\b/.test(api ?? "") && !args.includes("--allow-shared")) throw new Error(`the page calls the shared API (${api}): pass --url to your own stack`);
  // the name plate, if it asks, out of the way
  await page.evaluate(() => window.exit12n.namePlate?.close?.());

  const need = (what, fn, arg, ms = 30_000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => { throw new Error(`${what}: not within ${ms / 1000} s`); });
  async function frames(k = 2) {
    for (let i = 0; i < k; i++) {
      const n = await page.evaluate(() => { window.exit12n.requestRender(); return window.exit12n.frameStats.frames; });
      await need("a frame drawn", (n) => window.exit12n.frameStats.frames > n, n, 60_000);
    }
  }
  const screenAt = (x, y) => page.evaluate(([x, y]) => window.exit12n.screenOf(x, y), [x, y]);
  async function freeSpot(x, y) {
    for (const [dx, dy] of [[0, 0], [0, 10], [10, 15], [-10, 15], [0, 20], [15, 25], [-15, 25], [0, 30], [0, 40], [20, 0], [-20, 0]]) {
      const s = await screenAt(x + dx, y + dy);
      const tag = await page.evaluate(([sx, sy]) => document.elementFromPoint(sx, sy)?.tagName ?? null, [s.x, s.y]);
      if (tag === "CANVAS" && s.y > 120 && s.y < 680 && s.x > 300 && s.x < 1000) return { x: x + dx, y: y + dy, s };
    }
    throw new Error(`no point near (${x.toFixed(1)}, ${y.toFixed(1)}) is clear on the canvas`);
  }
  const shot = (name) => page.screenshot({ path: `${shots}/${name}.png`, timeout: 60_000 }).catch((e) => console.log(`screenshot ${name} skipped: ${firstLine(e)}`));
  const rows = () => fetch(`${api}/submissions`).then((r) => r.json());
  async function rowUntil(what, pred, ms = 15_000) {
    const deadline = Date.now() + ms;
    for (;;) {
      const r = (await rows()).find((s) => created.has(s.id) && pred(s));
      if (r) return r;
      if (Date.now() > deadline) throw new Error(`${what}: no such row in the API within ${ms / 1000} s (made: ${JSON.stringify((await rows()).filter((s) => created.has(s.id)).map((s) => ({ kind: s.kind, typeId: s.typeId, label: s.label, widthM: s.widthM, color: s.color })))})`);
      await Promise.all(pendingSeen);
      await new Promise((res) => setTimeout(res, 200));
    }
  }
  const settle = () => page.waitForFunction(() => window.exit12n.tools.writesInFlight?.() === 0, null, { timeout: 15_000 }).catch(() => {});
  const listNow = () => page.evaluate(() => [...document.querySelectorAll("#preset-list .row")].map((r) => ({ id: r.id, text: r.innerText.replace(/\s+/g, " ").trim(), type: r.dataset.type ?? null })));
  async function openMenu() {
    if (await page.evaluate(() => !document.getElementById("presets")?.hidden)) return;
    await page.click("#tool-add");
    await need("the Add menu open", () => !document.getElementById("presets").hidden && document.activeElement?.id === "preset-search");
  }
  async function typeSearch(text) {
    await openMenu();
    await page.fill("#preset-search", "");
    await page.type("#preset-search", text);
  }
  const deselect = () => page.evaluate(() => { const t = window.exit12n.tools; t.select(null); t.setMode("select"); });
  await frames(2);

  await step("Menu", async () => {
    await openMenu();
    // the neighbours (Eric, 2026-11-23), at most two levels (11/24): hover each person, read the types they hold
    const groups = await page.evaluate(() => [...document.querySelectorAll('#preset-list [data-col="1"] .row.group')].map((r) => ({ id: r.id, text: r.innerText.replace(/\s+/g, " ").trim() })));
    const loose = await page.evaluate(() => [...document.querySelectorAll('#preset-list [data-col="1"] .row.type')].map((r) => r.innerText.replace(/\s+/g, " ").trim()));
    const people = [];
    for (const g of groups) {
      await page.hover(`#${g.id}`);
      await need(`${g.text}'s types shown`, () => document.querySelectorAll('#preset-list [data-col="2"] .row').length > 0);
      people.push(...await page.evaluate(() => [...document.querySelectorAll('#preset-list [data-col="2"] .row')].map((r) => r.innerText.replace(/\s+/g, " ").trim())));
    }
    const custom = await page.evaluate(() => !!document.querySelector('#preset-list [data-type="create-your-own"]'));
    await shot("menu");
    const all = [...groups.map((g) => g.text), ...loose, ...people];
    say("Menu", groups.length >= 5 && groups.some((g) => /^Cyclist/.test(g.text)) && !custom && !all.some((t) => /create your own|^other$|unhoused/i.test(t)), `People: ${groups.map((g) => g.text).join(", ")}; on their own: ${loose.join(", ")}`, `custom row ${custom}; ${groups.length} people; ${all.join(", ")}`);
  });

  await step("Exact", async () => {
    await typeSearch("Bench");
    await need("the bench found", () => !!document.querySelector("#preset-add-bench"));
    const list = await listNow();
    say("Exact", !list.some((r) => /Add as/.test(r.text)) && list.some((r) => r.type === "add-bench"), list.map((r) => r.text).join(" | "), list.map((r) => r.text).join(" | "));
  });

  const ramp = { x: -313, y: -471 };
  await step("Object", async () => {
    await typeSearch(NAME);
    await need("the suggestions", () => !!document.querySelector("#preset-suggest-object") && !!document.querySelector("#preset-suggest-path"));
    const list = await listNow();
    const last2 = list.slice(-2).map((r) => r.text);
    await shot("suggested");
    // the arrows reach the object row (the second from the end), Enter picks it
    const steps = list.length - 1;
    for (let i = 0; i < steps; i++) await page.keyboard.press("ArrowDown");
    const cursor = await page.evaluate(() => document.querySelector("#preset-list .row.cursor")?.id ?? null);
    await page.keyboard.press("Enter");
    await need("Place armed", () => document.getElementById("tool-add")?.getAttribute("aria-pressed") === "true" && document.getElementById("presets").hidden);
    // the armed type is named in the strip ("Click the ground to place “…”"): Add is the plus and the type's icon since the two-row bar (Eric, 2026-11-21)
    const toolbar = await page.evaluate(() => document.getElementById("status")?.innerText.replace(/\s+/g, " ").trim());
    const at = await freeSpot(ramp.x, ramp.y);
    await page.mouse.click(at.s.x, at.s.y);
    const row = await rowUntil("the object", (s) => s.kind === "point" && s.label === NAME);
    await settle();
    await frames(2);
    const card = await page.evaluate(() => ({ name: document.querySelector("#draw-card:not([hidden]) #pop-name")?.value ?? null, text: document.querySelector("#draw-card:not([hidden])")?.innerText.replace(/\s+/g, " ").slice(0, 200) ?? null }));
    await shot("object-placed");
    const ok = last2[0] === `“${NAME}” Add as object` && last2[1] === `“${NAME}” Add as path` && cursor === "preset-suggest-object" && toolbar.includes(`“${NAME}”`)
      && row.typeId === "create-your-own" && row.widthM === 4 && row.shape === "circle" && row.color === GREY && card.name === NAME;
    say("Object", ok, `${last2.join(" / ")}; toolbar "${toolbar}"; API ${row.typeId} "${row.label}" ${row.widthM} m ${row.shape} ${row.color}; card name "${card.name}"`,
      JSON.stringify({ last2, cursor, toolbar, row: { typeId: row.typeId, label: row.label, widthM: row.widthM, shape: row.shape, color: row.color }, card }));
    await deselect();
  });

  await step("Path", async () => {
    await typeSearch(NAME);
    await need("the path suggestion", () => !!document.querySelector("#preset-suggest-path"));
    await page.click("#preset-suggest-path");
    await need("Draw path armed", () => document.getElementById("tool-add")?.getAttribute("aria-pressed") === "true" && document.getElementById("presets").hidden);
    // the armed type is named in the strip ("Click the ground to place “…”"): Add is the plus and the type's icon since the two-row bar (Eric, 2026-11-21)
    const toolbar = await page.evaluate(() => document.getElementById("status")?.innerText.replace(/\s+/g, " ").trim());
    const a = await freeSpot(ramp.x - 30, ramp.y + 20);
    const b = await screenAt(a.x + 25, a.y);
    await page.mouse.move(a.s.x, a.s.y);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) await page.mouse.move(a.s.x + ((b.x - a.s.x) * i) / 12, a.s.y + ((b.y - a.s.y) * i) / 12);
    await page.waitForTimeout(400);
    await page.mouse.up();
    const row = await rowUntil("the path", (s) => s.kind === "line" && s.label === NAME);
    await settle();
    await frames(2);
    const card = await page.evaluate(() => document.querySelector("#draw-card:not([hidden]) #pop-name")?.value ?? null);
    await shot("path-drawn");
    const ok = toolbar.includes(`“${NAME}”`) && row.typeId === "create-your-own" && row.widthM === 1.5 && row.color === GREY && card === NAME;
    say("Path", ok, `toolbar "${toolbar}"; API ${row.typeId} "${row.label}" ${row.widthM} m wide ${row.color}, ${row.coords.length} points; card name "${card}"`,
      JSON.stringify({ toolbar, row: { typeId: row.typeId, label: row.label, widthM: row.widthM, color: row.color }, card }));
    await deselect();
  });

  await step("Escape", async () => {
    await typeSearch("Something new");
    await page.keyboard.press("Escape");
    await need("the menu closed", () => document.getElementById("presets").hidden, null, 5_000);
    say("Escape", true, "Escape in the search closes the menu");
  });
} catch (e) {
  say("Run", false, "", firstLine(e));
} finally {
  await Promise.all(pendingSeen);
  const cleaned = { deleted: 0, of: created.size, left: [] };
  if (api && me) {
    for (const id of created) {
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
const all = ["Menu", "Exact", "Object", "Path", "Escape"];
process.exit(all.every((n) => verdicts.get(n) === true) && ![...verdicts.values()].includes(false) && errors.length === 0 ? 0 : 1);
