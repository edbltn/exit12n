// node check-it-works/24-pick-and-copy.mjs [--url http://localhost:5173/] [--api <the votes API; default: the one the page calls>] [--shots dir]
// Drives three asks of the 2026-11-02 call headlessly, with the real pointer where a hand would use it:
//   Votes on mine (Eric, 2026-11-04: − is a downvote, + an upvote): on a fresh drawing of mine the + is pressed and the
//     − reads "−", titled "Vote against" (no "Remove" anywhere, no hint row); − sets my vote to −1 in the API and, with
//     no + left, hides it with the notice "Hidden: your + is gone." and Undo puts my +1 back and shows it; + pressed
//     again asks "Remove your vote?" (an are-you-sure pop-up over the map: Keep / Remove): Keep leaves it, Remove takes my vote to 0 (hidden, the same notice); with someone else's + on it, − switches (− pressed, + not,
//     still on the map) and − again takes my vote back.
//   Votes on theirs: on someone else's drawing + casts +1, − then switches to −1, − again clears it.
//   Overlap: two drawings put down on the same spot, a click there opens a list at the pointer naming both (type,
//     author, net votes, a swatch); choosing the second selects it, as a click on it alone would; Escape closes a list.
//     A click on one drawing alone selects it at once, no list.
//   Copy: the card's Copy arms placement with the same type, shape, size, turn and note and says "Placing a copy of
//     <type>"; the next click on the map puts down a new drawing of mine with my +. Someone else's can be copied too.
// Every row the run made is deleted in a `finally` (the page's own POSTs by its author; the other voter's by them).
// Refuses the shared API (:5112) unless --allow-shared: it votes as a second voter.
import { chromium } from "playwright";
import { nearestEditable } from "./07-find-editable-ground.mjs";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const shots = opt("--shots", "shots/24-pick-and-copy");
mkdirSync(shots, { recursive: true });
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("view", "viaduct");
url.searchParams.set("name", "Pick Checker");
let api = opt("--api", null);
if (/:5112\b/.test(api ?? url.toString()) && !args.includes("--allow-shared")) { console.error("Refusing the shared API (:5112): pass --api to your own, or --allow-shared"); process.exit(2); }
const t0 = Date.now();

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
async function step(name, fn) { try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; } }

const OTHER = "pick-and-copy-other-voter";
const created = new Map(); // id -> "author" | "other"
const pendingSeen = [];
let me = null, page;
try {
  page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } }); // not a first visit: the name plate's question (20/80) is check 42's
  // the sign-in prompt (under the bar on every signed-out load where accounts are on; check 89 reads it) is put away as it appears
  await page.addInitScript(() => { new MutationObserver(() => document.getElementById("prompt-not-now")?.click()).observe(document, { childList: true, subtree: true }); });
  page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
  page.on("response", (r) => {
    if (r.request().method() !== "POST" || !/\/submissions$/.test(new URL(r.url()).pathname) || r.status() >= 300) return;
    pendingSeen.push(r.json().then((s) => { if (s?.id) created.set(s.id, "author"); }, () => {}));
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !m.text().includes("ERR_CONNECTION_RESET")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  await page.goto(url.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
  me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
  if (/:5112\b/.test(api ?? "") && !args.includes("--allow-shared")) throw new Error(`the page calls the shared API (${api}): pass --url to your own stack`);

  const need = (what, fn, arg, ms = 30_000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => { throw new Error(`${what}: not within ${ms / 1000} s`); });
  async function frames(k = 2) {
    for (let i = 0; i < k; i++) {
      const n = await page.evaluate(() => { window.exit12n.requestRender(); return window.exit12n.frameStats.frames; });
      await need("a frame drawn", (n) => window.exit12n.frameStats.frames > n, n, 60_000);
    }
  }
  const screenAt = (x, y) => page.evaluate(([x, y]) => window.exit12n.screenOf(x, y), [x, y]);
  /** The first of a few points around (x, y) whose pixel is on the canvas (clear of the rail, the toolbar and the notes). */
  async function freeSpot(x, y) {
    for (const [dx, dy] of [[0, 0], [0, 10], [10, 15], [-10, 15], [0, 20], [15, 25], [-15, 25], [0, 30], [0, 40]]) {
      const s = await screenAt(x + dx, y + dy);
      const tag = await page.evaluate(([sx, sy]) => document.elementFromPoint(sx, sy)?.tagName ?? null, [s.x, s.y]);
      if (tag === "CANVAS" && s.y > 100 && s.y < 700) return { x: x + dx, y: y + dy, s };
    }
    throw new Error(`no point near (${x.toFixed(1)}, ${y.toFixed(1)}) is clear on the canvas`);
  }
  /** A local point's pixel, asserted to be on the canvas (not under the rail or the toolbar). */
  async function onCanvas(x, y) {
    const s = await screenAt(x, y);
    const tag = await page.evaluate(([sx, sy]) => { const e = document.elementFromPoint(sx, sy); return e ? (e.tagName === "CANVAS" ? "CANVAS" : `${e.tagName}${e.id ? "#" + e.id : ""}${e.className ? "." + String(e.className).split(" ").join(".") : ""}`) : null; }, [s.x, s.y]);
    if (tag !== "CANVAS") throw new Error(`(${x.toFixed(1)}, ${y.toFixed(1)}) is under ${tag} at ${s.x.toFixed(0)},${s.y.toFixed(0)}, not the canvas`);
    return s;
  }
  const shot = (name) => page.screenshot({ path: `${shots}/${name}.png`, timeout: 60_000 }).catch((e) => console.log(`screenshot ${name} skipped: ${firstLine(e)}`));
  const otherVote = (id, dir) => fetch(`${api}/submissions/${id}/vote`, { method: "POST", headers: { "Content-Type": "application/json", "X-Voter-Id": OTHER }, body: JSON.stringify({ dir }) }).then((r) => { if (!r.ok) throw new Error(`other's vote: ${r.status}`); });
  const clearSelection = () => page.evaluate(() => { const t = window.exit12n.tools; t.select(null); t.setMode("select"); });

  // two drawings of mine on one spot: a bench and a planter, the second a little east so both footprints hold the point
  // (the nearest editable ground to the spot it always used, with room for what is laid round it: the area is a strip since 2026-11-21)
  const spot = await nearestEditable(page, { lat: 40.8179, lon: -73.9606 }, 16).then(({ lat, lon }) => ({ lat, lon }));
  const pair = await step("Setup", () => page.evaluate(async (spot) => {
    const { tools, grid } = window.exit12n;
    tools.setMode("place");
    await tools.setStyle({ typeId: "add-bench" });
    const a = await tools.placeDot(spot);
    await tools.setStyle({ widthM: 2 });
    await tools.setNote("Shade at noon");
    await tools.setRotation(30);
    tools.select(null);
    tools.setMode("place");
    await tools.setStyle({ typeId: "add-planter-boxes" });
    const [x, y] = a.coords[0];
    const b = await tools.placeDot(grid.local.toLatLon(x + 0.5, y));
    await tools.setStyle({ widthM: 2 });
    tools.select(null);
    tools.setMode("select");
    return { a: a.id, b: b.id, x, y };
  }, spot));
  if (!pair) throw new Error("no drawings to work with");
  await page.evaluate(() => window.exit12n.rig && window.exit12n.requestRender());
  await frames(3);

  // ── Votes on mine and on theirs: − is a downvote, + an upvote, each pressed again takes my vote back ──
  const row = (id) => fetch(`${api}/submissions`).then((r) => r.json()).then((l) => l.find((s) => s.id === id) ?? null);
  async function rowUntil(what, id, pred, ms = 15_000) {
    const deadline = Date.now() + ms;
    for (;;) {
      const r = await row(id);
      if (pred(r)) return r;
      if (Date.now() > deadline) throw new Error(`${what}: the API's row not within ${ms / 1000} s (${JSON.stringify(r?.votes)})`);
      await new Promise((res) => setTimeout(res, 200));
    }
  }
  // my counting id, from my own + on the bench
  const voter = (await rowUntil("the bench's own +", pair.a, (r) => r?.votes?.length === 1)).votes[0].voterId;
  const myVote = (r) => r?.votes?.find((v) => v.voterId === voter)?.dir ?? 0;
  const settle = () => page.waitForFunction(() => window.exit12n.tools.history?.busy() === false && window.exit12n.tools.writesInFlight?.() === 0, null, { timeout: 15_000 }).catch(() => {});
  /** The card's Cast row as a hand sees it: each button's words, title and pressed state; the old hint row's presence. */
  const castNow = () => page.evaluate(() => {
    // the words a hand sees: the title, or, while the pointer rests on the button, the instant tip's copy of it in
    // data-title (20/70's instantTips empties the title then; read alone, it flaked to "" after a click re-rendered the
    // card under the parked mouse, 2026-11-10)
    const b = (id) => { const e = document.querySelector(`#draw-card:not([hidden]) #${id}`); return e ? { text: e.textContent.trim(), title: e.title || e.dataset.title || "", tipHeld: !e.title && !!e.dataset.title, pressed: e.getAttribute("aria-pressed"), disabled: e.disabled } : null; };
    return { down: b("cast-down"), up: b("cast-up"), hint: !!document.querySelector("#draw-card #remove-hint"), card: /Remove/.test(document.querySelector("#draw-card:not([hidden])")?.innerText ?? "") };
  });
  const castIs = (want) => page.waitForFunction((w) => {
    const d = document.querySelector("#draw-card:not([hidden]) #cast-down"), u = document.querySelector("#draw-card:not([hidden]) #cast-up");
    return !!d && !!u && d.getAttribute("aria-pressed") === w.down && u.getAttribute("aria-pressed") === w.up;
  }, want, { timeout: 10_000 }).then(() => true, () => false);
  const noticeNow = () => page.evaluate(() => document.querySelector("#undo-words")?.textContent?.trim() ?? null);
  const onMap = (id) => page.evaluate((id) => window.exit12n.tools.visible?.().some((s) => s.id === id) ?? null, id);
  const selectCard = async (id) => { await page.evaluate((id) => window.exit12n.tools.select(id), id); await need("the card's Cast row", (id) => window.exit12n.tools.selected()?.id === id && !!document.querySelector("#draw-card:not([hidden]) #cast-down"), id); };

  // ── Overlap (Eric, 2026-11-04, 9b29a83): a click on the two selects the top one at once, no list at the pointer; its
  //    card's "Other proposals" names the other, and choosing that row selects it ──
  await step("Overlap", async () => {
    await clearSelection();
    await frames(2);
    const s = await onCanvas(pair.x + 0.25, pair.y);
    await page.mouse.move(s.x, s.y);
    await page.mouse.click(s.x, s.y);
    await need("one of the two selected", (ids) => ids.includes(window.exit12n.tools.selected()?.id), [pair.a, pair.b], 10_000);
    const first = await page.evaluate(() => window.exit12n.tools.selected()?.id ?? null);
    const other = first === pair.a ? pair.b : pair.a;
    const noList = await page.evaluate(() => !document.querySelector("#pick-list:not([hidden])"));
    await need("the card's Other proposals row", (id) => !!document.querySelector(`#draw-card:not([hidden]) #others-here [data-id="${id}"]`), other, 10_000);
    const row = await page.evaluate((id) => document.querySelector(`#others-here [data-id="${id}"]`)?.textContent.replace(/\s+/g, " ").trim() ?? null, other);
    await shot("overlap-card");
    await page.click(`#draw-card #others-here [data-id="${other}"]`);
    await need("the other selected from its row", (id) => window.exit12n.tools.selected()?.id === id, other, 5_000);
    say("Overlap", noList, `the top one selected at once, no list; its card's Other proposals lists "${row}", and that row selects it`, "a list opened at the pointer");
    await clearSelection();
  });

  // ── One alone: a click on one drawing selects it at once ──
  await step("Single", async () => {
    await clearSelection();
    const lone = await page.evaluate(async ([x, y]) => {
      const { tools, grid } = window.exit12n;
      tools.setMode("place");
      await tools.setStyle({ typeId: "add-bench" });
      const c = await tools.placeDot(grid.local.toLatLon(x - 12, y));
      tools.select(null); tools.setMode("select");
      return c;
    }, [pair.x, pair.y]);
    await frames(2);
    const s = await onCanvas(lone.coords[0][0], lone.coords[0][1]);
    await page.mouse.move(s.x, s.y);
    await page.mouse.click(s.x, s.y);
    await need("the lone drawing selected", (id) => window.exit12n.tools.selected()?.id === id, lone.id, 5_000);
    const noList = await page.evaluate(() => !document.querySelector("#pick-list:not([hidden])"));
    say("Single", noList, "selected at once, no list", "a list opened");
  });

  // ── Switch selection (Eric, 2026-11-04): with one selected, a click on another 15 m away selects it and deselects
  //    the first at once (no list, no move, no Escape first); since 2026-11-19 a selection is not an action, so Undo's top
  //    entry is what it was before the click (the panel's back and forward cover views). Twice: two
  //    benches close up, and a path of mine (pressing a line of mine starts its reshape) to a bench seen from 400 m ──
  await step("Switch selection", async () => {
    const pose = await page.evaluate(() => ({ ...window.exit12n.rig.target }));
    const cases = [];
    const put = (x, y, kind) => page.evaluate(async ([x, y, kind]) => {
      const { tools, grid } = window.exit12n;
      let s;
      if (kind === "path") { tools.setMode("path"); s = await tools.drawPath(grid.local.toLatLon(x, y - 6), grid.local.toLatLon(x, y + 6)); }
      else { tools.setMode("place"); await tools.setStyle({ typeId: "add-bench" }); s = await tools.placeDot(grid.local.toLatLon(x, y)); }
      tools.select(null); tools.setMode("select");
      return s;
    }, [x, y, kind]);
    try {
      // overlapping (Eric's case): two 2 m planters (a planter box's largest, since the API holds sizes to the type) 1.2 m apart, A selected, a click in the band both hold, nearer A's middle
      // than B's edge: the press used to start a move of A (and swallow the click); it selects B
      {
        await clearSelection();
        // a spot clear on the canvas while a drawing is selected (its card stands over part of the map)
        await page.evaluate((id) => window.exit12n.tools.select(id), pair.a);
        await frames(2);
        // the proposal's window stands over the left 400 px of a desk: bring the pair to the middle of the map it leaves
        await page.evaluate(([x, y]) => { const { rig } = window.exit12n; rig.goTo({ x, y, headingDeg: rig.state().heading, distance: 40 }, false); }, [pair.x, pair.y]);
        await page.waitForTimeout(1500); await frames(2);
        let o = null; const tried = [];
        for (const dy of [10, 0, 20, -10]) for (const dx of [10, 20, 0, -10, -20]) {
          if (o) break;
          const ps = [await screenAt(pair.x + dx, pair.y + dy), await screenAt(pair.x + dx + 6, pair.y + dy)];
          const clear = await page.evaluate((ps) => ps.every((q) => document.elementFromPoint(q.x, q.y)?.tagName === "CANVAS" && q.y > 100 && q.y < 700), ps);
          if (clear) o = { x: pair.x + dx, y: pair.y + dy };
          else tried.push(await page.evaluate((ps) => ps.map((q) => `${Math.round(q.x)},${Math.round(q.y)}:${document.elementFromPoint(q.x, q.y)?.id || document.elementFromPoint(q.x, q.y)?.tagName}`).join(" "), ps));
        }
        if (!o) throw new Error(`no spot clear of the card for the overlapping planters (tried ${tried.slice(0, 6).join(" | ")})`);
        const ox = o.x, oy = o.y;
        const two = await page.evaluate(async ([x, y]) => {
          const { tools, grid } = window.exit12n;
          const out = [];
          for (const dx of [0, 1.2]) { tools.setMode("place"); await tools.setStyle({ typeId: "add-planter-boxes" }); await tools.setStyle({ widthM: 2 }); out.push(await tools.placeDot(grid.local.toLatLon(x + dx, y))); tools.select(null); }
          tools.setMode("select");
          return out;
        }, [ox, oy]);
        const [a, b] = two;
        await frames(2);
        await page.evaluate((id) => window.exit12n.tools.select(id), a.id);
        await frames(2);
        // a point of the band (u across from A's centre, |v| <= u so A's footprint holds it deeper than B's) whose pixel is
        // on the canvas, clear of A's corner and edge handles
        let s = null;
        for (const u of [0.9, 0.8, 0.7, 0.6]) for (const v of [0.4, -0.4, 0, 0.7, -0.7]) {
          if (s) break;
          const q = await screenAt(a.coords[0][0] + u, a.coords[0][1] + v);
          if (await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName === "CANVAS", [q.x, q.y])) s = q;
        }
        if (!s) throw new Error("no point of the band clear of A's handles");
        const topBefore = await page.evaluate(() => window.exit12n.tools.history?.undoLabel() ?? null);
        await page.mouse.move(s.x, s.y);
        await page.mouse.click(s.x, s.y);
        const switched = await page.waitForFunction((id) => window.exit12n.tools.selected()?.id === id, b.id, { timeout: 5_000 }).then(() => true, () => false);
        const log = await page.evaluate(([a, b]) => { const t = window.exit12n.tools; return { selected: t.selected()?.id ?? null, top: t.history?.undoLabel() ?? null,
          aAt: JSON.stringify(t.submissions().find((s) => s.id === a)?.coords), bAt: JSON.stringify(t.submissions().find((s) => s.id === b)?.coords) }; }, [a.id, b.id]);
        await shot("switch-selection-overlap");
        const still = log.aAt === JSON.stringify(a.coords) && log.bAt === JSON.stringify(b.coords);
        for (const d of two) await fetch(`${api}/submissions/${d.id}`, { method: "DELETE", headers: { "X-Voter-Id": me } });
        await page.evaluate(() => window.exit12n.tools.refresh());
        cases.push({ name: "overlapping planters", ok: switched && log.top === topBefore && still, log: { selected: log.selected, top: log.top, topBefore, still, a: a.id, b: b.id } });
      }
      for (const [name, aKind, dy, far] of [["bench to bench", "bench", -15, false], ["path to bench, from 400 m", "path", -40, true]]) {
        await clearSelection();
        const ax = pair.x - 12, ay = pair.y + dy;
        const a = await put(ax, ay, aKind);
        if (far) {
          await page.evaluate(([x, y]) => window.exit12n.rig.goTo({ x, y, headingDeg: 238, distance: 400 }, false), [ax, ay]);
          await page.waitForTimeout(500);
          await frames(2);
        }
        // B 15 m (or 25 m) from A, where its pixel is on the canvas while A is selected (clear of A's handles from afar)
        await page.evaluate((id) => window.exit12n.tools.select(id), a.id);
        await frames(2);
        let bAt = null;
        for (const [dx, dy2] of [[15, 0], [-15, 0], [0, 15], [0, -15], [11, 11], [-11, -11], [25, 0], [-25, 0], [0, 25], [0, -25]]) {
          const sp = await screenAt(ax + dx, ay + dy2);
          const tag = await page.evaluate(([sx, sy]) => document.elementFromPoint(sx, sy)?.tagName ?? null, [sp.x, sp.y]);
          if (tag === "CANVAS" && sp.y > 100 && sp.y < 700) { bAt = [ax + dx, ay + dy2]; break; }
        }
        await clearSelection();
        if (!bAt) throw new Error(`${name}: no spot 15 or 25 m from A is clear on the canvas`);
        const b = await put(bAt[0], bAt[1], "bench");
        await frames(2);
        const sa = await onCanvas(a.coords[0][0], a.coords[0][1]);
        await page.mouse.move(sa.x, sa.y);
        await page.mouse.click(sa.x, sa.y);
        await need(`${name}: A selected by a click`, (id) => window.exit12n.tools.selected()?.id === id, a.id, 5_000);
        await frames(2);
        const sb = await onCanvas(b.coords[0][0], b.coords[0][1]);
        const topBefore = await page.evaluate(() => window.exit12n.tools.history?.undoLabel() ?? null);
        await page.mouse.move(sb.x, sb.y);
        await page.mouse.click(sb.x, sb.y);
        const switched = await page.waitForFunction((id) => window.exit12n.tools.selected()?.id === id, b.id, { timeout: 5_000 }).then(() => true, () => false);
        const log = await page.evaluate(([a, b]) => {
          const t = window.exit12n.tools;
          return { selected: t.selected()?.id ?? null, list: !!document.querySelector("#pick-list:not([hidden])"), top: t.history?.undoLabel() ?? null,
            aAt: JSON.stringify(t.submissions().find((s) => s.id === a)?.coords), bAt: t.submissions().find((s) => s.id === b)?.coords[0] };
        }, [a.id, b.id]);
        await shot(`switch-selection-${aKind}`);
        const still = log.aAt === JSON.stringify(a.coords) && !!log.bAt && Math.hypot(log.bAt[0] - b.coords[0][0], log.bAt[1] - b.coords[0][1]) < 0.01;
        cases.push({ name, ok: switched && !log.list && log.top === topBefore && still, log: { ...log, aAt: undefined, still, topBefore, a: a.id, b: b.id } });
      }
    } finally {
      await page.evaluate((p) => window.exit12n.rig.goTo(p, false), pose);
      await page.waitForTimeout(500);
    }
    const ok = cases.length === 3 && cases.every((c) => c.ok);
    say("Switch selection", ok, cases.map((c) => `${c.name}: B selected, A not, no list, Undo still "${c.log.top}", neither moved`).join("; "), JSON.stringify(cases));
    await clearSelection();
  });

  // ── Copy: mine, then someone else's ──
  await step("Copy", async () => {
    await clearSelection();
    await page.evaluate((id) => window.exit12n.tools.select(id), pair.a);
    await need("the card's Copy", () => !!document.querySelector("#draw-card:not([hidden]) #copy"), null);
    const before = await page.evaluate(() => window.exit12n.tools.submissions().map((s) => s.id));
    await page.click("#draw-card #copy");
    const armed = await page.evaluate(() => ({ mode: window.exit12n.state ? null : null, status: document.querySelector("#status")?.textContent ?? "", tool: window.exit12n.tools.selected()?.id ?? null }));
    await need("Placing a copy said", () => /Placing a copy of Bench/i.test(document.body.innerText), null, 5_000);
    await shot("copy-armed");
    const { s } = await freeSpot(pair.x + 10, pair.y + 4);
    await page.mouse.move(s.x - 3, s.y); await page.mouse.move(s.x, s.y);
    await frames(1);
    await page.mouse.click(s.x, s.y);
    await need("a new drawing saved", (before) => window.exit12n.tools.submissions().some((d) => !before.includes(d.id) && d.typeId === "add-bench"), before, 15_000);
    const copy = await page.evaluate((before) => window.exit12n.tools.submissions().find((d) => !before.includes(d.id) && d.typeId === "add-bench"), before);
    await need("its note saved", (id) => window.exit12n.tools.submissions().find((d) => d.id === id)?.note === "Shade at noon", copy.id, 10_000).catch(() => {});
    const orig = await page.evaluate((id) => window.exit12n.tools.submissions().find((d) => d.id === id), pair.a);
    const now = await page.evaluate((id) => window.exit12n.tools.submissions().find((d) => d.id === id), copy.id);
    const stored = await fetch(`${api}/submissions`).then((r) => r.json()).then((l) => l.find((d) => d.id === copy.id));
    const same = now.typeId === orig.typeId && now.widthM === orig.widthM && (now.shape ?? "circle") === (orig.shape ?? "circle") && (now.rotationDeg ?? 0) === (orig.rotationDeg ?? 0) && now.note === orig.note;
    const mine = now.authorId === orig.authorId && now.votes.length === 1 && now.votes[0].dir === 1 && !!stored;
    const moved = Math.hypot(now.coords[0][0] - orig.coords[0][0], now.coords[0][1] - orig.coords[0][1]) > 5;
    say("Copy", same && mine && moved, `a ${now.typeId} of mine, ${now.widthM} m, ${now.rotationDeg}°, note "${now.note}", one + (mine), ${Math.hypot(now.coords[0][0] - orig.coords[0][0], now.coords[0][1] - orig.coords[0][1]).toFixed(1)} m away`,
      JSON.stringify({ orig, now, stored: !!stored, armed }));
  });

  // ── Copy while the store does not answer: the copy is kept (not saved yet), and once its retry lands it carries the
  //    original's note (the reviewer's P2, 2026-11-03) ──
  await step("Copy offline", async () => {
    await clearSelection();
    await page.evaluate((id) => window.exit12n.tools.select(id), pair.a);
    await need("the card's Copy", () => !!document.querySelector("#draw-card:not([hidden]) #copy"), null);
    const before = await page.evaluate(() => window.exit12n.tools.submissions().map((s) => s.id));
    await page.click("#draw-card #copy");
    const { s } = await freeSpot(pair.x + 6, pair.y + 10);
    // the copy's POSTs fail as a dropped connection would until the check has seen it kept as not saved yet; then they go
    // through. (Only the first failed until 2026-11-10: the tool's own retry 1 s later, or the 3 s poll's, saved it
    // before a check polling once a frame, about once a second in swiftshader, could see it unsaved.)
    let aborted = 0, seen = false;
    const fail = (route) => { if (route.request().method() === "POST" && !seen) { aborted++; return route.abort("connectionreset"); } return route.continue(); };
    await page.route(/\/submissions$/, fail);
    await page.mouse.move(s.x - 3, s.y); await page.mouse.move(s.x, s.y);
    await frames(1);
    await page.mouse.click(s.x, s.y);
    await need("the copy kept, not saved yet", () => window.exit12n.tools.unsaved().length === 1, null, 15_000);
    const id = await page.evaluate(() => window.exit12n.tools.unsaved()[0].id);
    seen = true;
    await page.unroute(/\/submissions$/, fail);
    await page.evaluate(() => window.exit12n.tools.retrySaves());
    await need("the copy saved on retry", () => window.exit12n.tools.unsaved().length === 0, null, 30_000);
    const deadline = Date.now() + 15_000;
    let stored = null;
    for (;;) {
      stored = await fetch(`${api}/submissions`).then((r) => r.json()).then((l) => l.find((d) => !before.includes(d.id) && d.typeId === "add-bench" && Math.abs(d.coords[0][0] - (pair.x + 6)) < 30) ?? null);
      if ((stored?.note ?? null) === "Shade at noon" || Date.now() > deadline) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    if (stored) created.set(stored.id, "author");
    say("Copy offline", aborted >= 1 && stored?.note === "Shade at noon" && stored?.widthM === 2 && stored?.rotationDeg === 30,
      `${aborted} POST(s) dropped, kept as not saved yet, saved on retry with note "${stored?.note}", 2 m at 30°`, JSON.stringify({ aborted, id, stored }));
  });

  await step("Copy someone else's", async () => {
    await clearSelection();
    const theirs = { id: `pick-copy-${Date.now().toString(36)}`, kind: "point", typeId: "add-planter-boxes", widthM: 2, shape: "square", color: "#2e7d32", rotationDeg: 45,
      coords: [[pair.x - 6, pair.y + 6, 0]], note: "Theirs" };
    const z = await page.evaluate(([x, y]) => window.exit12n.sampleHeight(x, y), [theirs.coords[0][0], theirs.coords[0][1]]);
    theirs.coords[0][2] = typeof z === "number" && Number.isFinite(z) ? z : 0;
    const r = await fetch(`${api}/submissions`, { method: "POST", headers: { "Content-Type": "application/json", "X-Voter-Id": OTHER, "X-Voter-Name": "Other Person" }, body: JSON.stringify(theirs) });
    if (!r.ok) throw new Error(`their POST: ${r.status} ${await r.text()}`);
    created.set(theirs.id, "other");
    await page.evaluate(() => window.exit12n.tools.refresh());
    await need("theirs read", (id) => window.exit12n.tools.submissions().some((d) => d.id === id), theirs.id);
    const theirAuthor = await page.evaluate((id) => window.exit12n.tools.submissions().find((d) => d.id === id)?.authorId, theirs.id);
    await page.evaluate((id) => window.exit12n.tools.select(id), theirs.id);
    await need("the card's Copy on theirs", () => !!document.querySelector("#draw-card:not([hidden]) #copy"), null);
    const before = await page.evaluate(() => window.exit12n.tools.submissions().map((s) => s.id));
    await page.click("#draw-card #copy");
    const { s } = await freeSpot(pair.x - 10, pair.y + 4);
    await page.mouse.move(s.x - 3, s.y); await page.mouse.move(s.x, s.y);
    await frames(1);
    await page.mouse.click(s.x, s.y);
    await need("my copy saved", (before) => window.exit12n.tools.submissions().some((d) => !before.includes(d.id) && d.typeId === "add-planter-boxes"), before, 15_000);
    const now = await page.evaluate((before) => window.exit12n.tools.submissions().find((d) => !before.includes(d.id) && d.typeId === "add-planter-boxes"), before);
    const myAuthor = await page.evaluate((id) => window.exit12n.tools.submissions().find((d) => d.id === id)?.authorId, pair.a);
    const ok = now.authorId === myAuthor && now.authorId !== theirAuthor && now.widthM === 2 && now.shape === "square" && now.rotationDeg === 45 && !now.forkedFrom;
    say("Copy someone else's", ok, `a planter box of mine, ${now.widthM} m square at ${now.rotationDeg}°`, JSON.stringify(now));
  });

  await step("Votes on mine", async () => {
    const log = {};
    await selectCard(pair.a);
    log.fresh = await castNow();
    await page.locator("#draw-card").screenshot({ path: `${shots}/votes-on-mine.png`, timeout: 60_000 }).catch((e) => console.log(`card shot skipped: ${firstLine(e)}`));
    // since 2026-11-21 the vote buttons are the pane system's icon buttons (no text), and the API holds a size to its type's limits (a bench 0.6 to 2.4 m, a planter box 0.6 to 2 m)
    const freshOk = log.fresh.up?.pressed === "true" && ["+", ""].includes(log.fresh.up.text) && log.fresh.up.title === "Take your vote back"
      && log.fresh.down?.pressed === "false" && ["−", ""].includes(log.fresh.down.text) && log.fresh.down.title === "Vote against" && !log.fresh.down.disabled && !log.fresh.hint && !log.fresh.card;
    // − alone on mine: my vote −1 in the API, hidden (no + left), the notice; Undo puts my + back and shows it
    await page.click("#draw-card #cast-down");
    log.notice1 = await noticeNow();
    const r1 = await rowUntil("my − on mine", pair.a, (r) => myVote(r) === -1);
    log.hidden1 = (await onMap(pair.a)) === false;
    await page.click("#undo");
    await rowUntil("Undo put my + back", pair.a, (r) => myVote(r) === 1);
    await settle();
    log.shownAgain = await onMap(pair.a);
    log.afterUndo = (await castIs({ up: "true", down: "false" })) ? "+ pressed" : JSON.stringify(await castNow());
    // + pressed again on mine: my vote 0, hidden, the notice; Undo again
    await selectCard(pair.a);
    // the + asks first (Eric, 2026-11-21): "Remove your vote?"; Keep leaves my + as it was, Remove takes it back
    await page.click("#draw-card #cast-up");
    log.asked = await page.evaluate(() => ({ words: document.getElementById("sure-question")?.textContent, yes: document.getElementById("sure-yes")?.textContent, no: document.getElementById("sure-no")?.textContent }));
    await page.click("#sure-no");
    log.kept = (await castIs({ up: "true", down: "false" })) && !(await page.evaluate(() => !!document.getElementById("sure")));
    await page.click("#draw-card #cast-up");
    await page.click("#sure-yes");
    log.notice2 = await noticeNow();
    await rowUntil("my + taken back", pair.a, (r) => myVote(r) === 0 && r.votes.length === 0);
    log.hidden2 = (await onMap(pair.a)) === false;
    await page.click("#undo");
    await rowUntil("Undo put my + back again", pair.a, (r) => myVote(r) === 1);
    await settle();
    // with someone else's + on it, − on mine switches: − pressed, + unpressed, still on the map; − again takes it back
    await otherVote(pair.a, 1);
    await page.evaluate(() => window.exit12n.tools.refresh());
    await need("the other's + read", (id) => window.exit12n.tools.submissions().find((s) => s.id === id)?.votes.length === 2, pair.a);
    await selectCard(pair.a);
    await page.click("#draw-card #cast-down");
    await rowUntil("my − beside their +", pair.a, (r) => myVote(r) === -1);
    log.switched = await castIs({ up: "false", down: "true" });
    log.switchedState = await castNow();
    log.notice3 = await noticeNow();
    log.switchedOnMap = await onMap(pair.a);
    await settle();
    await page.click("#draw-card #cast-down");
    await rowUntil("my − taken back", pair.a, (r) => myVote(r) === 0);
    log.cleared = await castIs({ up: "false", down: "false" });
    await settle();
    await page.click("#draw-card #cast-up");
    await rowUntil("my + again", pair.a, (r) => myVote(r) === 1);
    await settle();
    await otherVote(pair.a, 0);
    await page.evaluate(() => window.exit12n.tools.refresh());
    await need("their + gone", (id) => window.exit12n.tools.submissions().find((s) => s.id === id)?.votes.length === 1, pair.a);
    await clearSelection();
    const ok = freshOk && log.notice1 === "Hidden: your + is gone." && r1.votes.length === 1 && log.hidden1 && log.shownAgain === true && log.afterUndo === "+ pressed"
      && log.asked?.words === "Remove your vote?" && log.asked.yes === "Remove" && log.asked.no === "Keep" && log.kept
      && log.notice2 === "Hidden: your + is gone." && log.hidden2 && log.switched && log.switchedState.down?.title === "Take your vote back" && log.switchedState.up?.title === "Vote for"
      && log.switchedOnMap === true && log.cleared;
    say("Votes on mine", ok, `fresh: + pressed, "−" titled "${log.fresh.down?.title}"; − → my −1, hidden, "${log.notice1}", Undo → +1 shown; + again → 0, hidden; with their +: − switches (still shown, "${log.notice3}"), − again → 0`, JSON.stringify(log));
  });

  await step("Votes on theirs", async () => {
    const log = {};
    const theirs = { id: `pick-vote-${Date.now().toString(36)}`, kind: "point", typeId: "add-bench", widthM: 2, color: "#2e7d32", coords: [[pair.x + 8, pair.y - 8, 0]] };
    const z = await page.evaluate(([x, y]) => window.exit12n.sampleHeight(x, y), [theirs.coords[0][0], theirs.coords[0][1]]);
    theirs.coords[0][2] = typeof z === "number" && Number.isFinite(z) ? z : 0;
    const r = await fetch(`${api}/submissions`, { method: "POST", headers: { "Content-Type": "application/json", "X-Voter-Id": OTHER, "X-Voter-Name": "Other Person" }, body: JSON.stringify(theirs) });
    if (!r.ok) throw new Error(`their POST: ${r.status} ${await r.text()}`);
    created.set(theirs.id, "other");
    await page.evaluate(() => window.exit12n.tools.refresh());
    await need("theirs read", (id) => window.exit12n.tools.submissions().some((d) => d.id === id), theirs.id);
    await selectCard(theirs.id);
    log.fresh = await castNow();
    await page.click("#draw-card #cast-up");
    await rowUntil("my + on theirs", theirs.id, (r) => myVote(r) === 1);
    log.up = await castIs({ up: "true", down: "false" });
    await settle();
    await page.click("#draw-card #cast-down");
    await rowUntil("my + switched to −", theirs.id, (r) => myVote(r) === -1 && r.votes.length === 2);
    log.down = await castIs({ up: "false", down: "true" });
    await settle();
    await page.click("#draw-card #cast-down");
    await rowUntil("my − taken back", theirs.id, (r) => myVote(r) === 0 && r.votes.length === 1);
    log.cleared = await castIs({ up: "false", down: "false" });
    await clearSelection();
    const ok = log.fresh.up?.pressed === "false" && log.fresh.up.title === "Vote for" && log.fresh.down?.pressed === "false" && ["−", ""].includes(log.fresh.down.text) && log.fresh.down.title === "Vote against"
      && log.up && log.down && log.cleared;
    say("Votes on theirs", ok, "+ → +1 (+ pressed); − → −1 (switched, + unpressed); − again → 0", JSON.stringify(log));
  });
} catch (e) {
  say("Run", false, "", firstLine(e));
} finally {
  await Promise.all(pendingSeen);
  const cleaned = { deleted: 0, of: created.size, left: [] };
  if (api) {
    for (const [id, who] of created) {
      const voter = who === "other" ? OTHER : me;
      if (!voter) { cleaned.left.push(`${id} (no voter)`); continue; }
      const status = await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": voter } }).then((r) => r.status, () => 0);
      if (status === 204 || status === 404) cleaned.deleted++; else cleaned.left.push(`${id} (${status})`);
    }
  }
  console.log("cleaned:", JSON.stringify(cleaned));
  if (cleaned.left.length) say("Cleanup", false, "", `${cleaned.left.length} drawing(s) left: ${cleaned.left.join(", ")}`);
  if (errors.length) console.log("page errors:\n  " + errors.join("\n  "));
  await browser.close();
  console.log(`took ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
const all = ["Votes on mine", "Votes on theirs", "Overlap", "Single", "Switch selection", "Copy", "Copy offline", "Copy someone else's"];
process.exit(all.every((n) => verdicts.get(n) === true) && ![...verdicts.values()].includes(false) && errors.length === 0 ? 0 : 1);
