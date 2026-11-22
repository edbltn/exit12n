// node check-it-works/94-keep-the-session.mjs --url http://127.0.0.1:<vite>/ [--api <own votes API>] [--shots dir] [--gl swiftshader|metal]
// A reload takes nothing (Eric, 2026-11-21: "I placed the performance stage just now and the app refreshed due to
// changes. And now I can't undo, and I also lost the modal that said vote on the nearby proposal instead"), at 1280 px:
//   Offer + Undo: another voter's bench, with two votes behind it, stands on the map. I place a bench touching it, the
//     strip says "Link your vote to the nearby proposal", and the page is reloaded (Playwright's reload: the same tab, the
//     same session storage, as Vite's reload on a file change and the page's own for a new build are). After it the strip
//     says the same, for the same two proposals, the Undo button is on ("Undo: place Bench"), the camera is where it was,
//     and pressing Undo takes my + off the new bench and my turn back by one.
//   Redo: after another reload Redo is on ("Redo: place Bench"); pressing it puts the placement back, my turn forward.
//   The way: select several on and the armed Add type (a food truck) are as they were; a placement after the reload is a
//     food truck. The panel: a view opened, one more, Back once, a reload: Forward is still on and goes to the second.
//   A damaged session: the value is spoilt in the tab's storage and the page reloaded: it starts as a first load does,
//     with no error on the page and the map up.
// The benches go to the page's own API (or --api) under voters of their own and are deleted in a `finally`. Refuses the
// shared API (:5112). Run it under the machine-wide lock:
//   lockf -k -t 3600 /tmp/exit12n-headless.lock node check-it-works/94-keep-the-session.mjs --url … --api …
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const shots = opt("--shots", "shots/94-keep-the-session");
mkdirSync(shots, { recursive: true });
const base = new URL(opt("--url", "http://localhost:5173/"));
base.searchParams.set("name", "Session Checker");
base.searchParams.set("tip", "0");
const api = opt("--api", null);
if (!api) { console.error("Pass --api <your own votes API>"); process.exit(2); }
if (/:5112\b/.test(api) && !args.includes("--allow-shared")) { console.error("Refusing the shared API (:5112): pass --api to your own, or --allow-shared"); process.exit(2); }
const gl = opt("--gl", "swiftshader");
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];
const browser = await chromium.launch({ headless: true, args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
async function step(name, fn) { try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; } }

const owner = `check94-${Math.random().toString(36).slice(2)}`;
const created = new Map(); // id -> the voter id that made it (for the clean-up)
const call = (path, voter, body, method = "POST") => fetch(`${api}${path}`, { method, headers: { "Content-Type": "application/json", "X-Voter-Id": voter }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => { if (!r.ok) throw new Error(`${method} ${path}: ${r.status}`); return r.status === 204 ? null : r.json(); });
const need = (p, what, fn, arg, ms = 20_000) => p.waitForFunction(fn, arg, { timeout: ms, polling: 100 }).then(() => true, () => { throw new Error(`${what}: not within ${ms / 1000} s`); });
const shot = (p, name) => p.screenshot({ path: `${shots}/${name}.png`, timeout: 60_000 }).catch((e) => console.log(`screenshot ${name} skipped: ${firstLine(e)}`));
const ready = (p) => p.waitForFunction(() => window.exit12n?.state?.phase === "ready" && !!window.exit12n.visits && !!document.getElementById("rail")?.dataset.panel, null, { timeout: 240_000 });
const settled = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 150)))));

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } });
  // the Sign in view (it opens by itself on every signed-out load where accounts are on) is closed the once, as it appears
  await ctx.addInitScript(() => { let put = false; new MutationObserver(() => { if (!put && document.getElementById("rail")?.dataset.view === "sign-in") { put = true; document.getElementById("panel-close")?.click(); } }).observe(document, { childList: true, subtree: true, attributes: true }); });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !m.text().includes("ERR_CONNECTION_RESET")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  await page.goto(base.toString(), { waitUntil: "load" });
  await ready(page);
  const me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
  const myPhase = async () => (await call("/me", me, null, "GET")).phase;
  const rowOf = async (id) => (await call("/submissions", me, null, "GET")).find((s) => s.id === id);
  const iAmFor = (row) => !!row && row.votes.some((v) => v.dir === 1 && (v.voterId === me || v.voterId === row.authorId));

  // another voter's bench with two votes behind it, in the first view's reach
  const target = await page.evaluate(async () => {
    const r = (v) => Math.round(v * 100) / 100;
    const { lat, lon } = window.exit12n.grid.local.toLatLon(-98, -104);
    const h = r(await window.exit12n.sampleHeight(lat, lon));
    return { id: crypto.randomUUID(), kind: "point", typeId: "add-bench", widthM: 1.8, lengthM: 0.6, shape: "square", rotationDeg: 0, color: "#8a6d3b", coords: [[-98, -104, h]] };
  });
  const seller = `${owner}-seller`;
  await call("/submissions", seller, target); created.set(target.id, seller);
  for (let i = 0; i < 2; i++) await call(`/submissions/${target.id}/vote`, `${owner}-up-${i}`, { dir: 1 });
  await page.waitForFunction((id) => window.exit12n.tools.submissions().some((s) => s.id === id), target.id, { timeout: 30_000 });

  const p0 = await myPhase();
  const slot = () => page.evaluate(() => {
    const el = document.getElementById("suggestions"), s = window.exit12n.state.suggestion;
    return { shown: !!el && !el.hidden && el.getBoundingClientRect().width > 0, text: el?.innerText ?? "", suggestion: s ? { mine: s.mineId, target: s.targetId } : null };
  });
  const buttons = () => page.evaluate(() => { const u = document.getElementById("undo-action"), r = document.getElementById("redo-action"); return { undo: u && !u.disabled, undoTitle: u?.title, redo: r && !r.disabled, redoTitle: r?.title }; });
  const pose = () => page.evaluate(() => { const p = window.exit12n.rig.pose; return { x: p.x, y: p.y, headingDeg: p.headingDeg, distance: p.distance }; });
  const reload = async () => { await page.reload({ waitUntil: "load" }); };
  let mineId = null, before = null;

  await step("Offer + Undo", async () => {
    mineId = await page.evaluate(async () => {
      const { tools, grid } = window.exit12n;
      tools.select(null); tools.setMode("place"); await tools.setStyle({ typeId: "add-bench" });
      const { lat, lon } = grid.local.toLatLon(-98 + 0.9, -104);
      return (await tools.placeDot({ lat, lon })).id;
    });
    created.set(mineId, me);
    await need(page, "the offer before the reload", () => !!window.exit12n.state.suggestion && !!document.getElementById("suggestions") && !document.getElementById("suggestions").hidden, null, 20_000);
    const first = await slot();
    // the camera flies to frame both: wait until it has landed (two equal readings), and for the page to have written it down
    // (a moving camera is written every 400 ms). No screenshot here: under software GL it can outlast the offer's 12 s.
    let prev = await pose(), still = 0;
    for (let i = 0; i < 20 && still < 3; i++) { await page.waitForTimeout(300); const now = await pose(); still = Math.hypot(now.x - prev.x, now.y - prev.y) < 0.05 && Math.abs(now.distance - prev.distance) < 0.05 ? still + 1 : 0; prev = now; }
    before = prev;
    const p1 = await myPhase();
    await page.waitForTimeout(600);
    // reloaded while the 12 s of the offer are not over: in a real page this is Vite's reload on a file change
    await reload();
    await need(page, "the offer after the reload", () => !!window.exit12n?.state?.suggestion && !!document.getElementById("suggestions") && !document.getElementById("suggestions").hidden, null, 120_000);
    const after = await slot();
    await need(page, "the page up", () => window.exit12n.state.phase === "ready" && !!window.exit12n.visits, null, 240_000);
    const [b, now] = [await buttons(), await pose()];
    const near = Math.hypot(now.x - before.x, now.y - before.y) < 3 && Math.abs(now.distance - before.distance) / before.distance < 0.05;
    const same = after.suggestion?.mine === mineId && after.suggestion?.target === target.id && /Link your vote to the nearby proposal/.test(after.text) && /Someone proposed an? .*, with 3 votes for it\./.test(after.text);
    say("Offer after the reload", same && first.suggestion?.mine === mineId, `the strip says "${after.text.split("\n").find((l) => /nearby|Someone/.test(l)) ?? after.text.split("\n")[0]}" for the same two benches`, JSON.stringify({ first, after }));
    say("Camera after the reload", near, `the camera is back within 3 m of (${before.x.toFixed(1)}, ${before.y.toFixed(1)}), distance ${before.distance.toFixed(0)} m`, JSON.stringify({ before, now }));
    say("Undo after the reload", !!b.undo && /^Undo: place Bench$/.test(b.undoTitle ?? ""), `the Undo button is on: "${b.undoTitle}"`, JSON.stringify(b));
    await shot(page, "2-after-the-reload");
    // Undo: my + comes off the new bench, my turn goes back by one
    await page.evaluate(() => document.getElementById("undo-action").click());
    for (let i = 0; i < 40 && iAmFor(await rowOf(mineId)); i++) await page.waitForTimeout(500);
    const [row, p2, visible] = [await rowOf(mineId), await myPhase(), await page.evaluate((id) => window.exit12n.tools.visible().some((s) => s.id === id), mineId)];
    say("Undo does it", !iAmFor(row) && p2 === p1 - 1 && p2 === p0 && !visible, `Undo took my + off the placement and the map no longer shows it; my turn ${p1} to ${p2}`, JSON.stringify({ iAmFor: iAmFor(row), p1, p2, p0, visible }));
  });

  await step("Redo", async () => {
    await reload(); await ready(page);
    const b = await buttons();
    say("Redo after the reload", !!b.redo && /^Redo: place Bench$/.test(b.redoTitle ?? ""), `the Redo button is on: "${b.redoTitle}"`, JSON.stringify(b));
    await page.evaluate(() => document.getElementById("redo-action").click());
    for (let i = 0; i < 40 && !iAmFor(await rowOf(mineId)); i++) await page.waitForTimeout(500);
    const [row, p3] = [await rowOf(mineId), await myPhase()];
    say("Redo does it", iAmFor(row) && p3 === p0 + 1, `Redo put my + back, my turn ${p0} to ${p3}`, JSON.stringify({ iAmFor: iAmFor(row), p3, p0 }));
  });

  await step("The way", async () => {
    await page.evaluate(async () => { const { tools, app } = window.exit12n; tools.select(null); tools.setMode("place"); await tools.setStyle({ typeId: "food-truck" }); void app; });
    await page.waitForTimeout(300);
    await reload(); await ready(page);
    const armed = await page.evaluate(() => ({ mode: window.exit12n.tools.mode() }));
    const placed = await page.evaluate(async () => {
      const { tools, grid } = window.exit12n;
      const { lat, lon } = grid.local.toLatLon(-60, -80);
      const s = await tools.placeDot({ lat, lon });
      return { typeId: s.typeId, id: s.id };
    });
    created.set(placed.id, me);
    say("Armed type after the reload", armed.mode === "place" && placed.typeId === "food-truck", `Add was armed and a food truck was the type: the next placement is a ${placed.typeId}`, JSON.stringify({ armed, placed }));
    await page.evaluate(() => { window.exit12n.tools.select(null); window.exit12n.app.setGroupMode(true); });
    await page.waitForTimeout(300);
    await reload(); await ready(page);
    const group = await page.evaluate(() => window.exit12n.state.groupMode);
    say("Select several after the reload", group === true, "the pointer (select several) is still on", JSON.stringify({ group }));
    await page.evaluate(() => window.exit12n.app.setGroupMode(false));
  });

  await step("The panel's trail", async () => {
    const ids = await page.evaluate(() => window.exit12n.tools.submissions().map((s) => s.id).slice(0, 3));
    await page.evaluate((id) => window.exit12n.tools.select(id), ids[0]); await page.waitForTimeout(600);
    await page.evaluate((id) => window.exit12n.tools.select(id), ids[1]); await page.waitForTimeout(600);
    await page.goBack(); await page.waitForTimeout(800);
    const shownBefore = await page.evaluate(() => ({ view: document.getElementById("rail").dataset.view, fwd: !document.getElementById("panel-forward")?.disabled, sel: window.exit12n.state.selectedSubmissionId }));
    await reload(); await ready(page);
    const shownAfter = await page.evaluate(() => ({ view: document.getElementById("rail").dataset.view, fwd: !document.getElementById("panel-forward")?.disabled, back: !document.getElementById("panel-back")?.disabled, sel: window.exit12n.state.selectedSubmissionId }));
    await page.evaluate(() => document.getElementById("panel-forward").click()); await page.waitForTimeout(1200);
    const forward = await page.evaluate(() => window.exit12n.state.selectedSubmissionId);
    say("Panel after the reload", shownBefore.sel === ids[0] && shownAfter.sel === ids[0] && shownAfter.fwd && shownAfter.back && forward === ids[1], "the open view is the same, Back and Forward are both on, and Forward opens the second view", JSON.stringify({ ids, shownBefore, shownAfter, forward }));
  });

  await step("A damaged session", async () => {
    for (const bad of ["{not json", JSON.stringify({ v: 99, camera: { x: 1 } }), JSON.stringify({ v: 1, actions: { done: [{ label: "x", recipe: { t: "teleport" } }] }, trail: { entries: "no", at: 0 }, camera: { x: "a" }, way: 7, offer: [] })]) {
      await page.evaluate((v) => sessionStorage.setItem("exit12n.session", v), bad);
      errors.length = 0;
      await reload(); await ready(page);
      const up = await page.evaluate(() => ({ phase: window.exit12n.state.phase, error: window.exit12n.state.error ?? null }));
      say(`A damaged session (${bad.slice(0, 18)}…)`, up.phase === "ready" && !up.error && errors.length === 0, "the map is up, no error on the page", JSON.stringify({ up, errors }));
    }
  });
  await ctx.close();
} finally {
  for (const [id, voter] of created) await call(`/submissions/${id}`, voter, null, "DELETE").catch(() => { /* locked by a vote, or already gone */ });
  await browser.close();
}
const failed = [...verdicts].filter(([, ok]) => !ok).map(([n]) => n);
if (errors.length) console.log(`page errors: ${errors.length}\n  ${errors.slice(0, 5).join("\n  ")}`);
console.log(failed.length ? `FAILED: ${failed.join("; ")}` : `ALL ${verdicts.size} PASS`);
process.exit(failed.length ? 1 : 0);
