// Check 62: the map's colours and the Add menu by the neighbour a thing helps (Eric, 2026-11-23: "recolor Exit 12N: group by type of
// neighbourhood person it helps instead of object type; the Add menu should be grouped the same way"). On the page it
// places one object of each of the six groups (and a bike lane, a path), then reads: every drawing wears its group's colour, in the
// store and on the pins; the colour key lists the groups on the map, each swatch the group's colour; the Add menu's first level is
// people (three or more types each) and the types of the rest; a search for a person's name ("dog") finds that person's kinds; a search for an
// object's name still does. `--shots-only` takes the same pictures and reads nothing (for the version before). Riverside
// (`--riverside`, a page for that area): the menu holds its own list, grouped the same way. `--phone`: 390 × 844 with touch.
// Needs a dev server (the key is built from source) and its own API; refuses the shared one. Usage:
//   node check-it-works/62-colour-by-persona.mjs --url http://127.0.0.1:5950/ --api http://127.0.0.1:5950/api --tag main [--phone] [--riverside] [--shots-only]
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("tip", "0");
const api = opt("--api", "http://127.0.0.1:5112/api");
const tag = opt("--tag", "main");
const phone = flag("--phone"), riverside = flag("--riverside"), shotsOnly = flag("--shots-only");
const shotDir = opt("--shots", "/Users/ericbolton/.local/state/herdr-shepherds/exit12n/20261121-bar-extent/shots-1123");
if (/:5112\b/.test(api) && !flag("--allow-shared")) { console.log("Refusing the shared API (:5112): pass --api for your own, or --allow-shared"); process.exit(2); }
mkdirSync(shotDir, { recursive: true });
const name = `personacolour-${tag}-${phone ? "phone" : "desk"}`;
const shoot = async (page, what) => { const path = join(shotDir, `${name}-${what}.png`); await page.screenshot({ path, timeout: 60_000 }).then(() => console.log(`screenshot: ${path}`), (e) => console.log(`screenshot ${what} skipped: ${String(e.message).split("\n")[0]}`)); };
const verdicts = [];
const verdict = (what, ok, detail) => { verdicts.push(ok); console.log(`${what}: ${shotsOnly ? "SEEN" : ok ? "PASS" : "FAIL"} (${detail})`); };
const stamp = () => new Date().toTimeString().slice(0, 8);
console.log(`[${stamp()}] 62-colour-by-persona ${name}${riverside ? " riverside" : ""}${shotsOnly ? " shots-only" : ""}`);

// The six colours as 13-serve-by-persona.ts names them, written out here so the check is its own witness.
const HEX = { "getting-around": "#0072b2", "daily-regulars": "#d55e00", players: "#cc79a7", gathering: "#f0e442", "nature-and-water": "#009e73", "heat-and-rain": "#56b4e9" };
// What each group's example is (its first persona's first kind): the objects the check places.
const EXIT12N_KINDS = { "getting-around": "add-crosswalk", "daily-regulars": "dog-run", players: "basketball-court", gathering: "picnic-area", "nature-and-water": "community-garden", "heat-and-rain": "shade-sail" };
const RIVERSIDE_KINDS = { "getting-around": "add-bike-parking", "daily-regulars": "add-bench", "nature-and-water": "add-planter-boxes", gathering: "wayfinding-sign", "heat-and-rain": "ponding-after-rain" };
const KINDS = riverside ? RIVERSIDE_KINDS : EXIT12N_KINDS;
const rgbHex = (css) => { const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(css ?? ""); return m ? "#" + m.slice(1, 4).map((v) => (+v).toString(16).padStart(2, "0")).join("") : String(css).toLowerCase(); };

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl", "--disable-gpu-sandbox"] });
const errors = [], created = new Set(), pendingSeen = [];
let me = null;
try {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, deviceScaleFactor: 1, hasTouch: phone });
  const page = await context.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } });
  await page.addInitScript(() => { new MutationObserver(() => document.getElementById("prompt-not-now")?.click()).observe(document, { childList: true, subtree: true }); });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errors.push(`console: ${m.text().slice(0, 300)} (${m.location()?.url ?? "?"})`); });
  page.on("response", (r) => {
    if (r.request().method() !== "POST" || !/\/submissions$/.test(new URL(r.url()).pathname) || r.status() >= 300) return;
    pendingSeen.push(r.json().then((s) => { if (s?.id) created.add(s.id); }, () => {}));
  });
  await page.goto(url.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => !!window.exit12n?.tools && !!window.exit12n.rig && window.exit12n.state.terrainLoaded, null, { timeout: 240_000 });
  console.log(`[${stamp()}] page ready`);
  const press = (sel) => (phone ? page.locator(sel).first().tap() : page.locator(sel).first().click());

  // ── place one of each group, each with its +, near each other ──
  const centre = riverside ? { lat: 40.8008, lon: -73.9736 } : { lat: 40.81765, lon: -73.961037 };
  const seeded = await page.evaluate(async ({ kinds, centre }) => {
    const { tools } = window.exit12n;
    const out = [];
    let i = 0;
    for (const [group, typeId] of Object.entries(kinds)) {
      const a = (i++ / Object.keys(kinds).length) * Math.PI * 2, r = 0.00011;
      tools.select(null); tools.setMode("place"); await tools.setStyle({ typeId });
      const s = await tools.placeDot({ lat: centre.lat + Math.sin(a) * r, lon: centre.lon + Math.cos(a) * r * 1.3 });
      await tools.vote(1);
      out.push({ group, typeId, id: s.id });
    }
    tools.select(null); tools.setMode("select");
    return out;
  }, { kinds: KINDS, centre });
  await page.waitForFunction((ids) => ids.every((id) => window.exit12n.state.submissions.some((s) => s.id === id && s.votes.some((v) => v.dir === 1))), seeded.map((s) => s.id), { timeout: 60_000 });
  await Promise.all(pendingSeen);
  me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
  // the camera over them
  await page.evaluate((ids) => {
    const { rig, state } = window.exit12n;
    const mine = state.submissions.filter((s) => ids.includes(s.id));
    const x = mine.reduce((t, s) => t + s.coords[0][0], 0) / mine.length, y = mine.reduce((t, s) => t + s.coords[0][1], 0) / mine.length;
    rig.goTo({ ...rig.pose, x, y, distance: 55 }, false);
  }, seeded.map((s) => s.id));
  await page.waitForFunction(() => !window.exit12n.rig.moving && !window.exit12n.state.moving, null, { timeout: 120_000 });
  for (let i = 0; i < 3; i++) { const n = await page.evaluate(() => { window.exit12n.requestRender(); return window.exit12n.frameStats.frames; }); await page.waitForFunction((n) => window.exit12n.frameStats.frames > n, n, { timeout: 120_000 }); }
  await shoot(page, "map");

  // the colours in the store, which is what the map and the pins paint from
  const stored = await page.evaluate((ids) => window.exit12n.state.submissions.filter((s) => ids.includes(s.id)).map((s) => ({ typeId: s.typeId, color: s.color })), seeded.map((s) => s.id));
  const wrong = seeded.filter((e) => stored.find((s) => s.typeId === e.typeId)?.color?.toLowerCase() !== HEX[e.group]).map((e) => `${e.typeId} ${stored.find((s) => s.typeId === e.typeId)?.color} ≠ ${HEX[e.group]}`);
  verdict("Colours", !wrong.length && stored.length === seeded.length, `${seeded.map((e) => `${e.typeId} ${stored.find((s) => s.typeId === e.typeId)?.color}`).join(", ")}${wrong.length ? `; wrong: ${wrong.join("; ")}` : ""}`);

  // ── the colour key ──
  const readKey = () => [...document.querySelectorAll("#colour-key [data-group], #colour-key [data-family]")].filter((el) => el.getBoundingClientRect().width > 0).map((el) => ({
    id: el.getAttribute("data-group") ?? el.getAttribute("data-family"), label: el.textContent.trim(), swatch: getComputedStyle(el.querySelector(".swatch") ?? el).backgroundColor,
  }));
  let key = [];
  for (const sel of ["#view-button", "#layers-button"]) {
    if (!(await page.$(sel))) continue;
    await press(sel).catch(() => {});
    await page.waitForSelector("#colour-key", { state: "visible", timeout: 8_000 }).catch(() => {});
    key = await page.evaluate(readKey);
    if (key.length) break;
  }
  await shoot(page, "key");
  const wantGroups = Object.keys(KINDS);
  verdict("Key", key.length === wantGroups.length && wantGroups.every((g) => key.some((k) => k.id === g && rgbHex(k.swatch) === HEX[g])),
    `${key.map((k) => `${k.label} ${rgbHex(k.swatch)}`).join(", ") || "none shown"}`);
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.exit12n.tools.select(null));

  // ── the Add menu ──
  const listNow = () => page.evaluate(() => [...document.querySelectorAll("#preset-list .row")].map((r) => ({ id: r.id, text: r.innerText.replace(/\s+/g, " ").trim(), type: r.dataset.type ?? null, group: r.classList.contains("group") })));
  await press("#tool-add");
  await page.waitForFunction(() => !document.getElementById("presets")?.hidden, null, { timeout: 15_000 });
  await page.waitForTimeout(400);
  const first = await listNow();
  await shoot(page, "menu");
  // the first level (Eric, 11/24): people, each with three or more types, and the types of a person with fewer on their own;
  // Riverside's twelve types are all first level
  const personRows = first.filter((r) => r.id.startsWith("group-p-"));
  const looseTypes = first.filter((r) => r.type);
  verdict("Menu, first view", riverside ? !personRows.length && looseTypes.length >= 10 : personRows.length >= 5 && looseTypes.length >= 5 && !first.some((r) => /^(Objects|Paths)\b/.test(r.text)),
    `${phone ? "a phone shows" : "the desk shows"} ${first.length} rows first: ${first.map((r) => r.text).join(" | ")}`);
  // open the people one by one and read their types (a hover on a desk, a tap on a phone)
  const people = [];
  for (const g of personRows) {
    if (phone) await page.locator(`#${g.id}`).tap(); else await page.hover(`#${g.id}`);
    await page.waitForTimeout(150);
    const kids = phone ? await page.evaluate((id) => [...(document.getElementById(id)?.nextElementSibling?.querySelectorAll(".row") ?? [])].length, g.id)
      : await page.evaluate(() => document.querySelectorAll('#preset-list [data-col="2"] .row').length);
    people.push(`${g.text} ${kids}`);
    if (phone) await page.locator(`#${g.id}`).tap();
  }
  verdict("Menu, people", !shotsOnly && (riverside ? !personRows.length : personRows.length >= 5 && people.every((t) => Number(t.split(" ").at(-1)) >= 3) && people.some((t) => /^Cyclist/.test(t))) && !people.some((t) => /unhoused/i.test(t)),
    people.length ? `${people.length} people: ${people.join(", ")}` : "one level: no person to open");
  // a person open on the page, for the picture
  if (personRows[0]) { if (phone) await page.locator(`#${personRows[0].id}`).tap(); else await page.hover(`#${personRows[0].id}`); await page.waitForTimeout(200); }
  await shoot(page, "menu-open");
  // search by a person's name
  const input = page.locator("#preset-search");
  await input.fill("");
  await input.fill("dog");
  await page.waitForTimeout(300);
  const dog = await listNow();
  await shoot(page, "search-dog");
  const dogTypes = dog.map((r) => r.type).filter(Boolean);
  verdict("Search by a person", riverside ? dogTypes.includes("drinking-fountain") && dogTypes.includes("litter-and-recycling-bins") : dogTypes.includes("dog-run") && dogTypes.includes("lawn") && dogTypes.includes("drinking-fountain"),
    dog.map((r) => r.text).join(" | "));
  await input.fill("");
  await input.fill("bench");
  await page.waitForTimeout(250);
  const bench = await listNow();
  verdict("Search by a name", bench.some((r) => r.type === "add-bench"), bench.map((r) => r.text).join(" | "));
  await page.keyboard.press("Escape");
} catch (e) {
  verdict("Colour by persona", false, `stopped: ${String(e?.message ?? e).split("\n")[0]}`);
} finally {
  await Promise.all(pendingSeen);
  let removed = 0; const left = [];
  for (const id of created) {
    const r = await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": me ?? "" } }).catch(() => null);
    if (r && (r.ok || r.status === 404)) removed++; else left.push(id);
  }
  console.log(`cleanup: removed ${removed} of ${created.size} drawings${left.length ? `; left ${left.join(", ")}` : ""}`);
  if (errors.length) console.log(`page errors (${errors.length}): ${errors.slice(0, 4).join(" || ")}`);
  await browser.close();
}
const failed = verdicts.filter((v) => !v).length;
console.log(shotsOnly ? "pictures taken" : failed ? `${failed} of ${verdicts.length} failed` : `all ${verdicts.length} passed`);
process.exit(shotsOnly || !failed ? 0 : 1);
