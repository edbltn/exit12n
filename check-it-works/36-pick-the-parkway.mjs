// node check-it-works/36-pick-the-parkway.mjs [--url http://localhost:5173/] [--api <the votes API; default: the one the page calls>] [--shots dir]
// The Henry Hudson Parkway and Exit 12N selectable segment by segment (Eric, 2026-11-04: "selectable in the same way walk
// paths and roads currently are – but segment by segment so you can vote targeted"), with the real pointer:
//   Parkway: a press on the parkway's roadbed beside the easement selects a here-today road piece named for the parkway,
//     at most 200 m long, its card "Here today", "Parkway · Henry Hudson Parkway", "Piece k of n · m m", + "Keep it open"
//     and − "Close it to cars".
//   Ramp: a press on the Exit 12N off-ramp selects a ramp piece named "Exit 12N".
//   Apart: two presses 250 m apart along the parkway select two different pieces.
//   Vote: − on the selected parkway piece is saved by the API (its id way:<id>:<k>) as a remove-road along that piece only.
// The camera is recentred on each point before the press, so the pixel is clear of the rail and the toolbar; a press a
// crown in front takes instead is tried again a little along the line (said in the verdict). Shoots the selected piece.
// Every row the run made is deleted in a `finally`. Refuses the shared API (:5112) unless --allow-shared: it votes.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const shots = opt("--shots", "shots/36-pick-the-parkway");
mkdirSync(shots, { recursive: true });
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("view", "ramp");
url.searchParams.set("tip", "0");
url.searchParams.set("name", "Parkway Checker");
let api = opt("--api", null);
if (/:5112\b/.test(api ?? url.toString()) && !args.includes("--allow-shared")) { console.error("Refusing the shared API (:5112): pass --api to your own, or --allow-shared"); process.exit(2); }
const t0 = Date.now();

const PARKWAY = /^way:(968394732|22941409|1499616919|8608691)(:\d+)?$/; // the Henry Hudson Parkway's ways beside the site
const EXIT_12N = /^way:5669370(:\d+)?$/; // the closed off-ramp, the editable area
const NEAR = [-313, -471]; // the easement's centre

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
async function step(name, fn) { try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; } }

const created = new Set();
let me = null, page;
try {
  page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } }); // not a first visit: the name plate's question (20/80) is check 42's
  // the sign-in prompt (under the bar on every signed-out load where accounts are on; check 89 reads it) is put away as it appears
  await page.addInitScript(() => { new MutationObserver(() => document.getElementById("prompt-not-now")?.click()).observe(document, { childList: true, subtree: true }); });
  page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !m.text().includes("ERR_CONNECTION_RESET")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  await page.goto(url.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded && window.exit12n.state.phase === "ready", null, { timeout: 240_000 });
  me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
  if (/:5112\b/.test(api ?? "") && !args.includes("--allow-shared")) throw new Error(`the page calls the shared API (${api}): pass --url to your own stack`);
  await page.evaluate(() => window.exit12n.tools.whatIsThere());

  const need = (what, fn, arg, ms = 30_000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => { throw new Error(`${what}: not within ${ms / 1000} s`); });
  async function frames(k = 2) {
    for (let i = 0; i < k; i++) {
      const n = await page.evaluate(() => { window.exit12n.requestRender(); return window.exit12n.frameStats.frames; });
      await need("a frame drawn", (n) => window.exit12n.frameStats.frames > n, n, 60_000);
    }
  }
  const shot = (name) => page.screenshot({ path: `${shots}/${name}.png`, timeout: 60_000 }).catch((e) => console.log(`screenshot ${name} skipped: ${firstLine(e)}`));
  /** The road pieces whose ids match, as plain data: id, label, name, part, path, and their length. */
  const pieces = (re) => page.evaluate(async (src) => {
    const re = new RegExp(src), there = await window.exit12n.tools.whatIsThere();
    return there.things.filter((t) => t.kind === "road" && re.test(t.id)).map((t) => ({ id: t.id, label: t.label, name: t.name ?? null, part: t.part ?? null, path: t.path,
      lengthM: t.path.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - t.path[i][0], q[1] - t.path[i][1]), 0) }));
  }, re.source);
  const along = (pts) => { const a = [0]; for (let i = 1; i < pts.length; i++) a.push(a[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); return a; };
  const pointAt = (pts, s) => { const a = along(pts); let i = 0; while (i + 2 < a.length && a[i + 1] < s) i++; const t = (s - a[i]) / (a[i + 1] - a[i] || 1); return [pts[i][0] + t * (pts[i + 1][0] - pts[i][0]), pts[i][1] + t * (pts[i + 1][1] - pts[i][1])]; };
  /** How far along a line its nearest point to `p` lies (m). */
  function nearestAlong(pts, p) {
    const a = along(pts); let best = { d: Infinity, s: 0 };
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], dx = x1 - x0, dy = y1 - y0, L = dx * dx + dy * dy;
      const t = L ? Math.max(0, Math.min(1, ((p[0] - x0) * dx + (p[1] - y0) * dy) / L)) : 0;
      const d = Math.hypot(p[0] - x0 - t * dx, p[1] - y0 - t * dy);
      if (d < best.d) best = { d, s: a[i - 1] + t * Math.sqrt(L) };
    }
    return best.s;
  }
  /** Recentre the camera on a local point, then press there with the real pointer in Select; the thing selected. */
  async function pressAt(x, y) {
    await page.evaluate(([x, y]) => { const { tools, rig } = window.exit12n; tools.select(null); tools.selectThing(null); tools.setMode("select"); rig.recentre(x, y); }, [x, y]);
    await page.waitForTimeout(1500); // the rig eases to its target
    await frames(3);
    const s = await page.evaluate(([x, y]) => window.exit12n.screenOf(x, y), [x, y]);
    const tag = await page.evaluate(([sx, sy]) => document.elementFromPoint(sx, sy)?.tagName ?? null, [s.x, s.y]);
    if (tag !== "CANVAS") throw new Error(`(${x.toFixed(1)}, ${y.toFixed(1)}) is under ${tag} at ${s.x.toFixed(0)},${s.y.toFixed(0)}`);
    await page.mouse.move(s.x - 4, s.y); await page.mouse.move(s.x, s.y);
    await frames(1);
    await page.mouse.click(s.x, s.y);
    await frames(2);
    return page.evaluate(() => { const t = window.exit12n.tools.selectedThing(); return t ? { id: t.id, label: t.label, name: t.name ?? null, part: t.part ?? null } : null; });
  }
  /** Press on a line at `s` metres along it, then a little to either side along it if something else (a crown) took the press. */
  async function pressAlong(pts, s, want) {
    const tries = [];
    for (const ds of [0, 8, -8, 16, -16, 24, -24]) {
      const [x, y] = pointAt(pts, s + ds);
      const got = await pressAt(x, y);
      tries.push(`${ds} m: ${got?.id ?? "nothing"}`);
      if (got && want.test(got.id)) return { got, x, y, tries };
    }
    throw new Error(`no press along the line took it: ${tries.join("; ")}`);
  }
  const card = () => page.evaluate(() => {
    const c = document.querySelector("#draw-card:not([hidden])");
    return c ? { eyebrow: c.querySelector(".eyebrow")?.textContent?.trim(), name: c.querySelector(".name")?.textContent?.trim(), meta: c.querySelector(".meta")?.textContent?.trim() ?? null,
      down: c.querySelector("#cast-down")?.getAttribute("title"), up: c.querySelector("#cast-up")?.getAttribute("title") } : null;
  });

  const parkway = await pieces(PARKWAY), ramp = await pieces(EXIT_12N);
  console.log(`pieces: parkway ${parkway.length} (longest ${Math.max(...parkway.map((p) => p.lengthM)).toFixed(0)} m), Exit 12N ${ramp.length}`);
  // the parkway way that runs beside the easement, as one line: its pieces in order
  const nearest = (list) => list.reduce((b, p) => { const s = nearestAlong(p.path, NEAR), q = pointAt(p.path, s), d = Math.hypot(q[0] - NEAR[0], q[1] - NEAR[1]); return d < b.d ? { p, d } : b; }, { p: null, d: Infinity });
  const besideP = nearest(parkway).p, wayOf = (id) => id.split(":").slice(0, 2).join(":");
  const line = parkway.filter((p) => wayOf(p.id) === wayOf(besideP.id)).sort((a, b) => (a.part?.k ?? 0) - (b.part?.k ?? 0)).flatMap((p, i) => (i ? p.path.slice(1) : p.path));

  // ── Parkway: a press on the roadbed beside the easement ──
  let first = null;
  await step("Parkway", async () => {
    const s = nearestAlong(line, NEAR);
    first = { s, ...(await pressAlong(line, s, PARKWAY)) };
    const piece = parkway.find((p) => p.id === first.got.id);
    await need("the here-today card", () => !!document.querySelector("#draw-card:not([hidden]) .eyebrow"), null);
    const c = await card();
    await shot("parkway-piece");
    await page.locator("#draw-card").screenshot({ path: `${shots}/parkway-card.png`, timeout: 60_000 }).catch((e) => console.log(`card shot skipped: ${firstLine(e)}`));
    const ok = first.got.label === "parkway" && first.got.name === "Henry Hudson Parkway" && !!piece && piece.lengthM <= 200 + 1e-6
      && c?.eyebrow === "Here today" && c.name === "Parkway · Henry Hudson Parkway" && /^Piece \d+ of \d+ · \d+ m$/.test(c.meta ?? "") && c.down === "Close it to cars" && c.up === "Keep it open";
    say("Parkway", ok, `${first.got.id}, ${piece?.lengthM.toFixed(0)} m; card "${c?.eyebrow}" / "${c?.name}" / "${c?.meta}" / + "${c?.up}" − "${c?.down}"; ${first.tries.length} press(es)`,
      JSON.stringify({ got: first.got, lengthM: piece?.lengthM, card: c, tries: first.tries }));
  });

  // ── Vote: − on that piece is saved along that piece only ──
  await step("Vote", async () => {
    if (!first) throw new Error("no parkway piece selected");
    const before = await page.evaluate(() => window.exit12n.tools.submissions().map((s) => s.id));
    await page.click("#draw-card #cast-down");
    await need("the removal saved", (before) => window.exit12n.tools.submissions().some((s) => !before.includes(s.id) && s.typeId === "remove-road"), before, 15_000);
    const sub = await page.evaluate((before) => window.exit12n.tools.submissions().find((s) => !before.includes(s.id) && s.typeId === "remove-road"), before);
    created.add(sub.id);
    const row = await fetch(`${api}/submissions`).then((r) => r.json()).then((b) => (Array.isArray(b) ? b : b.submissions ?? []).find((s) => s.id === sub.id));
    const piece = parkway.find((p) => p.id === first.got.id);
    const end = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.5;
    const ok = !!row && row.existing?.id === first.got.id && row.votes?.length === 1 && row.votes[0].dir === 1
      && end(row.coords[0], piece.path[0]) && end(row.coords[row.coords.length - 1], piece.path[piece.path.length - 1]);
    say("Vote", ok, `${sub.id} in the API: existing ${row?.existing?.id}, its line ${row?.coords.length} points from piece end to piece end, one + for closing`, JSON.stringify({ row, piece: piece?.path }));
    await shot("parkway-piece-voted");
  });

  // ── Apart: a second press 250 m along the parkway takes another piece ──
  await step("Apart", async () => {
    if (!first) throw new Error("no first press");
    const total = along(line).at(-1), s2 = first.s + 250 <= total - 10 ? first.s + 250 : first.s - 250;
    const second = await pressAlong(line, s2, PARKWAY);
    const gap = Math.hypot(second.x - first.x, second.y - first.y);
    const ok = second.got.id !== first.got.id && second.got.name === "Henry Hudson Parkway" && gap > 200;
    say("Apart", ok, `${first.got.id} at ${first.s.toFixed(0)} m and ${second.got.id} at ${s2.toFixed(0)} m along the way, the presses ${gap.toFixed(0)} m apart`, JSON.stringify({ first: first.got, second: second.got, gap }));
  });

  // ── Ramp: a press on the Exit 12N off-ramp ──
  await step("Ramp", async () => {
    const r = nearest(ramp).p, s = nearestAlong(r.path, NEAR);
    const hit = await pressAlong(r.path, s, EXIT_12N);
    const piece = ramp.find((p) => p.id === hit.got.id);
    await need("the here-today card", () => !!document.querySelector("#draw-card:not([hidden]) .eyebrow"), null);
    const c = await card();
    await shot("exit-12n-piece");
    const ok = hit.got.label === "ramp" && hit.got.name === "Exit 12N" && piece.lengthM <= 200 + 1e-6 && c?.eyebrow === "Here today" && c.name === "Ramp · Exit 12N" && c.down === "Close it to cars";
    say("Ramp", ok, `${hit.got.id}, ${piece.lengthM.toFixed(0)} m; card "${c?.name}" / "${c?.meta}"; ${hit.tries.length} press(es)`, JSON.stringify({ got: hit.got, card: c, tries: hit.tries }));
  });
} catch (e) {
  say("Run", false, "", firstLine(e));
} finally {
  const cleaned = { deleted: 0, of: created.size, left: [] };
  if (api && me) for (const id of created) {
    const status = await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": me } }).then((r) => r.status, () => 0);
    if (status === 204 || status === 404) cleaned.deleted++; else cleaned.left.push(`${id} (${status})`);
  }
  console.log("cleaned:", JSON.stringify(cleaned));
  if (cleaned.left.length) say("Cleanup", false, "", `${cleaned.left.length} drawing(s) left: ${cleaned.left.join(", ")}`);
  if (errors.length) console.log("page errors:\n  " + errors.join("\n  "));
  await browser.close();
  console.log(`took ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
const all = ["Parkway", "Vote", "Apart", "Ramp"];
process.exit(all.every((n) => verdicts.get(n) === true) && ![...verdicts.values()].includes(false) && errors.length === 0 ? 0 : 1);
