// Vote mode on the real page (Eric, 2026-11-23; 30-draw-proposals/87-vote-on-everything.ts). On a scratch stack seeded
// with many proposals by many people (`--seed <feed.json>`: each author and voter their own device id, through the API
// as a page would send them, so every placement gets its turn), a newcomer opens the page and:
//   Before      sees nothing of anyone else's (turn 0), and What shows has "Top proposals only", on
//   Enter       the hamburger's "Vote mode" row turns the mode on: the address carries ?mode=vote, the line under the bar says so
//   Everything  every proposal the API holds is on the map
//   A tap votes a tap on one opens its card, and its + lands in the API
//   Every vote  every proposal takes this visitor's + (the page's own vote route)
//   No adding   Add is dimmed and opens nothing, Place is not armed, a placement asked for straight is refused
//   Top only    What shows' "Top proposals only" leaves exactly step 45's answer on the API's own feed, no two colliding
//   Leave       the line's Leave puts the map, the address and Add back
//   The link    the address with ?mode=vote opens in Vote mode, and a reload stays in it
// `--touch`: 390 x 844 with a finger (dpr 1); else 1280 x 800 with a mouse. `--area`: an area without turns
// (Riverside): the same row, switch, line, refusal, Leave and link (Eric, 11/24), Top proposals only off at first.
// Run it under the machine-wide lock, on a scratch stack:
//   lockf -k -t 3600 /tmp/exit12n-headless.lock node check-it-works/66-vote-on-everything.mjs --url … --api … --seed …
import { chromium } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const touch = args.includes("--touch"), area = args.includes("--area");
const shots = opt("--shots", "shots/66-vote-on-everything");
const tag = opt("--tag", touch ? "phone" : "desk");
mkdirSync(shots, { recursive: true });
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("tip", "0");
const api = opt("--api", null);
if (!api || /:5112\b/.test(api)) { console.error("pass --api: your own scratch votes API (never the shared :5112, never production's)"); process.exit(2); }
if (!/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(api)) { console.error("the API must be local: this check writes votes"); process.exit(2); }
const t0 = Date.now();
const log = (m) => console.log(`[${new Date().toTimeString().slice(0, 8)} +${((Date.now() - t0) / 1000).toFixed(0)} s] ${m}`);
log(`started (${tag}${area ? ", an area without the top map" : ""})`);

const verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
async function step(name, fn) { try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const headers = (who) => ({ "Content-Type": "application/json", "X-Voter-Id": who });
const feedNow = () => fetch(`${api}/submissions`).then((r) => r.json());
const supported = (s) => (s.conditionalVotes ?? 0) > 0 || s.votes.some((v) => v.dir === 1);

// ── the seed: many proposals by many people, each placement in its author's own turn ──
const seedFile = opt("--seed", null);
if (seedFile && !(await feedNow()).length) {
  const rows = JSON.parse(readFileSync(seedFile, "utf8")).slice().sort((a, b) => a.createdAt - b.createdAt);
  const who = (id) => `seed66-device-${id}`;
  let placed = 0, refused = 0, votes = 0;
  for (const s of rows) {
    const body = { id: s.id, kind: s.kind, typeId: s.typeId, widthM: s.widthM, shape: s.shape ?? null, color: s.color, coords: s.coords, waypoints: s.waypoints ?? null, createdAt: s.createdAt,
      note: s.note ?? null, rotationDeg: s.rotationDeg ?? null, label: s.label ?? null, lengthM: s.lengthM ?? null, existing: s.existing ?? null, ...(s.from ? { from: s.from } : {}) };
    const r = await fetch(`${api}/submissions`, { method: "POST", headers: headers(who(s.authorId)), body: JSON.stringify(body) });
    if (!r.ok) { refused++; if (refused <= 5) log(`seed: ${s.typeId} refused ${r.status} ${(await r.text()).slice(0, 140)}`); continue; }
    placed++;
    // the author's + came with the placement; the feed says how it stood, and what everyone else cast
    const authors = s.votes.find((v) => v.voterId === s.authorId)?.dir ?? 0;
    const cast = [...(authors === 1 ? [] : [{ voterId: s.authorId, dir: authors }]), ...s.votes.filter((v) => v.voterId !== s.authorId)];
    for (const v of cast) {
      const vr = await fetch(`${api}/submissions/${s.id}/vote`, { method: "POST", headers: headers(who(v.voterId)), body: JSON.stringify({ dir: v.dir }) });
      if (vr.ok) votes++; else log(`seed: vote on ${s.id} refused ${vr.status}`);
    }
  }
  log(`seeded ${placed} proposals (${refused} refused) and ${votes} more votes from ${seedFile.split("/").pop()}`);
}
const feed0 = await feedNow();
const phases = [...new Set(feed0.map((s) => s.phase ?? 0))].sort((a, b) => a - b);
log(`the API holds ${feed0.length} proposals, ${feed0.filter(supported).length} with someone for them, placed in turns ${phases[0] ?? 0} to ${phases[phases.length - 1] ?? 0}`);

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const context = await browser.newContext(touch ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 800 } });
await context.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } });

async function open(label, query = "") {
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(`${label} pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !m.text().includes("ERR_CONNECTION_RESET")) errors.push(`${label} console: ${m.text().slice(0, 300)}`); });
  const u = new URL(url); for (const [k, v] of new URLSearchParams(query)) u.searchParams.set(k, v);
  await page.goto(u.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 240_000 });
  await page.waitForFunction(() => window.exit12n?.state.phase === "ready", null, { timeout: 120_000 });
  log(`${label}: page up`);
  return page;
}
const press = (page, sel) => (touch ? page.locator(sel).tap() : page.locator(sel).click());
const shot = (page, name) => page.screenshot({ path: `${shots}/votemode-${tag}-${name}.png` });
/** What the page knows now: the mode, the switch, the address, and the ids the top map's filter lets the map draw. */
const read = (page) => page.evaluate(() => {
  const x = window.exit12n, st = x.state, line = document.getElementById("vote-mode-line"), add = document.getElementById("tool-add"), menuAdd = document.getElementById("menu-add");
  return {
    voteMode: st.voteMode, showAll: st.showAll, search: location.search, turn: st.topMap?.phase ?? null, myTurn: st.myPhase, top: st.topMap?.selected.length ?? null,
    drawn: x.tools.phaseRows().map((s) => s.id), standing: x.tools.visible().length,
    line: line && !line.hidden ? line.querySelector("#vote-mode-words").textContent : null,
    addOpacity: add ? Number(getComputedStyle(add).opacity) : null, menuAddShown: !!menuAdd && getComputedStyle(menuAdd).display !== "none",
    row: document.getElementById("menu-vote")?.getAttribute("aria-pressed") ?? null, topOnly: document.getElementById("view-top-only")?.getAttribute("aria-pressed") ?? null,
    menu: st.menu, panel: document.getElementById("rail")?.dataset.view ?? null,
  };
});
/** Wait until the top map has been chosen again for the state now (it is chosen in a microtask; a frame is plenty). */
const settle = async (page) => { await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); await sleep(150); };
const sameSet = (a, b) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

try {
  const page = await open(tag);

  if (area) {
    // an area without turns (Riverside), the same menus as Exit 12N (Eric, 11/24): the row, the switch (off at first: every
    // proposal shows, as before), the line, no adding, Top proposals only, Leave and the link
    const placed = await page.evaluate(async () => { const x = window.exit12n, [fx, fy] = x.rig.state().focus; let n = 0;
      for (const [dx, dy] of [[0, 0], [30, 0], [0, 30]]) { try { await x.tools.placeDot(x.grid.local.toLatLon(fx + dx, fy + dy)); n++; } catch { /* off the area */ } } x.tools.setMode("select"); return n; });
    await settle(page);
    const total = (await feedNow()).length;
    const b = await read(page);
    // the area's own start: with turns (Riverside's file since 11/24) Top proposals only is on, as on Exit 12N; without, off
    const home = b.showAll;
    say("Before", !b.voteMode && b.drawn.length === total && b.row === "false" && b.topOnly === String(!home) && b.line === null && b.addOpacity === 1,
      `the row and the switch are there, Top proposals only ${home ? "off" : "on"}: ${b.drawn.length} of ${total} show, this visitor's own (${placed} placed by this check)`, JSON.stringify({ ...b, drawn: b.drawn.length, total }));
    await step("Enter", async () => {
      await press(page, "#layers-button");
      await page.waitForSelector("#menu-vote", { state: "visible" });
      await shot(page, "area-2-menu");
      await press(page, "#menu-vote"); await settle(page);
      const e = await read(page);
      say("Enter", e.voteMode && /[?&]mode=vote(&|$)/.test(e.search) && e.row === "true" && !!e.line && e.line.startsWith("Vote mode") && e.drawn.length === total,
        `"${e.line}", the address ${e.search}, all ${e.drawn.length} show`, JSON.stringify({ ...e, drawn: e.drawn.length }));
      await sleep(1000); await shot(page, "area-3-vote-mode");
    });
    await step("No adding", async () => {
      await press(page, "#tool-add"); await settle(page);
      const pressed = await page.evaluate(() => ({ menu: window.exit12n.state.menu, said: (() => { const s = document.getElementById("status"); return s && !s.hidden ? s.textContent ?? "" : ""; })() }));
      const straight = await page.evaluate(async () => { const x = window.exit12n, [fx, fy] = x.rig.state().focus; try { await x.tools.placeDot(x.grid.local.toLatLon(fx, fy)); return "placed"; } catch (e) { return String(e?.message ?? e); } });
      const a = await read(page);
      say("No adding", Math.abs(a.addOpacity - 0.45) < 0.01 && pressed.menu === null && /Vote mode takes votes only/.test(pressed.said) && /Vote mode takes votes only/.test(straight) && (await feedNow()).length === total,
        `Add dimmed (${a.addOpacity}) and refused: "${pressed.said.trim().slice(0, 60)}"`, JSON.stringify({ add: a.addOpacity, pressed, straight }));
    });
    await step("Top only", async () => {
      await press(page, "#eye-button");
      await page.waitForSelector("#eye-plate:not([hidden]) #view-top-only");
      await press(page, "#view-top-only"); await settle(page);
      await shot(page, "area-6-what-shows-top-only");
      await page.keyboard.press("Escape");
      const t = await read(page);
      say("Top only", t.topOnly === "true" && t.top !== null && t.drawn.length === t.top && t.drawn.length >= 1 && t.drawn.length <= total && t.line === `Vote mode: the top ${t.top} of ${total} proposals`,
        `the judge's ${t.top} of ${total}: "${t.line}"`, JSON.stringify({ ...t, drawn: t.drawn.length }));
      await press(page, "#eye-button"); await page.waitForSelector("#eye-plate:not([hidden]) #view-top-only"); await press(page, "#view-top-only"); await settle(page); await page.keyboard.press("Escape");
    });
    await step("Leave", async () => {
      await press(page, "#vote-mode-leave"); await settle(page);
      const l = await read(page);
      say("Leave", !l.voteMode && !/mode=vote/.test(l.search) && l.line === null && l.addOpacity === 1 && l.showAll === home && l.topOnly === String(!home) && l.drawn.length === total,
        `back as before: all ${l.drawn.length} show, Add whole, the address ${l.search || "(no parameters)"}`, JSON.stringify({ ...l, drawn: l.drawn.length }));
      await shot(page, "area-9-left");
    });
    await step("The link", async () => {
      const linked = await open(`${tag} link`, "mode=vote");
      await settle(linked);
      const a = await read(linked);
      say("The link", a.voteMode && !!a.line && a.drawn.length === total, `?mode=vote opens in Vote mode: "${a.line}"`, JSON.stringify({ ...a, drawn: a.drawn.length }));
      await linked.close();
    });
  } else {
    const feed = await feedNow(), all = feed.filter(supported);

    await step("Before", async () => {
      const b = await read(page);
      // a newcomer's turn is 0: none of anyone else's shows, with Top proposals only on (the default) as before
      say("Before", !b.voteMode && b.showAll === false && b.drawn.length === 0 && b.topOnly === "true" && b.row === "false" && b.line === null && b.addOpacity === 1,
        `turn ${b.myTurn}: 0 of ${feed.length} show, Top proposals only on, Add whole`, JSON.stringify({ ...b, drawn: b.drawn.length }));
      await press(page, "#eye-button");
      await page.waitForSelector("#eye-plate:not([hidden]) #view-top-only");
      await shot(page, "1-what-shows");
      // with it off at my own turn: still none of anyone else's (the turn's rule holds)
      await press(page, "#view-top-only"); await settle(page);
      const off = await read(page);
      say("Off at my turn", off.showAll === true && off.topOnly === "false" && off.drawn.length === 0, "every proposal my turn lets me see: none of anyone else's yet", JSON.stringify({ ...off, drawn: off.drawn.length }));
      await press(page, "#view-top-only"); await settle(page);
      await page.keyboard.press("Escape");
    });

    await step("Enter", async () => {
      await press(page, "#layers-button");
      await page.waitForSelector("#menu-vote", { state: "visible" });
      await shot(page, "2-menu");
      await press(page, "#menu-vote"); await settle(page);
      const e = await read(page);
      say("Enter", e.voteMode && /[?&]mode=vote(&|$)/.test(e.search) && e.row === "true" && e.panel !== "menu" && !!e.line && e.line.startsWith("Vote mode: all "),
        `the hamburger's Vote mode: "${e.line}", the address ${e.search}, the menu closed`, JSON.stringify({ ...e, drawn: e.drawn.length }));
    });

    await step("Everything", async () => {
      const e = await read(page);
      const missing = feed.filter((s) => !e.drawn.includes(s.id));
      say("Everything", sameSet(e.drawn, feed.map((s) => s.id)) && e.line === `Vote mode: all ${all.length} proposals` && e.showAll === true && e.topOnly === "false",
        `all ${e.drawn.length} of the API's ${feed.length} proposals are on the map at the final turn (${e.turn}); ${e.standing} objects and paths stand, the rest are removals`,
        `${e.drawn.length} of ${feed.length} drawn, ${missing.length} missing; line "${e.line}"`);
      await sleep(1500);
      await shot(page, "3-vote-mode");
    });

    const tapped = await step("A tap votes", async () => {
      // a placed object someone is for, flown to and pressed where it stands
      const target = all.find((s) => s.kind === "point" && !s.existing && s.votes.filter((v) => v.dir === 1).length === 1) ?? all.find((s) => s.kind === "point" && !s.existing);
      const [x, y] = target.coords[0];
      await page.evaluate(({ x, y }) => { const r = window.exit12n.rig; r.goTo({ x, y, headingDeg: r.pose.headingDeg, distance: 60 }, false); window.exit12n.requestRender(); }, { x, y });
      await sleep(1200);
      const at = await page.evaluate(({ x, y }) => window.exit12n.screenOf(x, y), { x, y });
      if (touch) await page.touchscreen.tap(at.x, at.y); else await page.mouse.click(at.x, at.y);
      await page.waitForFunction(() => window.exit12n.state.selectedIds.length === 1, null, { timeout: 15_000 });
      const opened = await page.evaluate(() => window.exit12n.state.selectedSubmissionId);
      const before = (await feedNow()).find((s) => s.id === opened).votes.filter((v) => v.dir === 1).length;
      await shot(page, "4-card");
      // the card's + (the vote row's first button)
      const plus = page.locator("#cast-up").first();
      await plus.waitFor({ state: "visible", timeout: 15_000 });
      if (touch) await plus.tap(); else await plus.click();
      let after = before;
      for (let i = 0; i < 40 && after === before; i++) { await sleep(250); after = (await feedNow()).find((s) => s.id === opened).votes.filter((v) => v.dir === 1).length; }
      say("A tap votes", after === before + 1, `a ${touch ? "tap" : "click"} on ${opened.slice(0, 8)} (someone else's, placed in turn ${feed.find((s) => s.id === opened).phase ?? 0}) opened its card; its + took it from ${before} to ${after} for`, `for: ${before} → ${after}`);
      return opened;
    });

    await step("Every vote", async () => {
      // every proposal takes this visitor's + through the page's own vote (the card's button calls the same)
      const res = await page.evaluate(async (ids) => { const out = { ok: 0, failed: [] }; for (const id of ids) { try { await window.exit12n.tools.voteOn(id, 1); out.ok++; } catch (e) { out.failed.push(`${id.slice(0, 8)}: ${String(e?.message ?? e).slice(0, 80)}`); } } return out; }, feed.map((s) => s.id));
      const mine = await page.evaluate(() => window.exit12n.tools.me()?.countingId ?? null);
      const now = await feedNow();
      const voted = now.filter((s) => s.votes.some((v) => v.dir === 1 && (!mine || v.voterId === mine))).length;
      const turn = await page.evaluate(() => window.exit12n.state.myPhase);
      say("Every vote", res.ok === feed.length && voted === feed.length && turn === 0, `${res.ok} of ${feed.length} took a +; the API shows this visitor for all ${voted}; their turn is still ${turn}`, `${res.ok} ok, ${voted} in the API, turn ${turn}; ${res.failed.slice(0, 3).join("; ")}`);
      void tapped;
    });

    await step("No adding", async () => {
      await page.evaluate(() => window.exit12n.tools.select(null));
      await page.keyboard.press("Escape");
      const before = (await feedNow()).length;
      const a = await read(page);
      await press(page, "#tool-add"); await settle(page);
      const pressed = await page.evaluate(() => ({ menu: window.exit12n.state.menu, presets: !document.getElementById("presets")?.hidden, said: (() => { const s = document.getElementById("status"); return s && !s.hidden ? s.textContent ?? "" : ""; })() }));
      const armed = await page.evaluate(() => { const t = window.exit12n.tools; t.setMode("place"); const m1 = t.mode(); t.setMode("path"); return [m1, t.mode()]; });
      const straight = await page.evaluate(async () => { const x = window.exit12n, [fx, fy] = x.rig.state().focus; try { await x.tools.placeDot(x.grid.local.toLatLon(fx, fy)); return "placed"; } catch (e) { return String(e?.message ?? e); } });
      const after = (await feedNow()).length;
      say("No adding", Math.abs(a.addOpacity - 0.45) < 0.01 && !a.menuAddShown && pressed.menu === null && !pressed.presets && /Vote mode takes votes only/.test(pressed.said) && armed.join() === "select,select" && /Vote mode takes votes only/.test(straight) && after === before,
        `Add is dimmed (${a.addOpacity}) and opens nothing: "${pressed.said.trim().slice(0, 70)}"; Place and Draw path are not armed; a placement asked for straight is refused; the API still holds ${after}`,
        JSON.stringify({ add: a.addOpacity, menuAdd: a.menuAddShown, pressed, armed, straight, before, after }));
      await shot(page, "5-no-adding");
    });

    await step("Top only", async () => {
      await press(page, "#eye-button");
      await page.waitForSelector("#eye-plate:not([hidden]) #view-top-only");
      await press(page, "#view-top-only"); await settle(page);
      await shot(page, "6-what-shows-top-only");
      await page.keyboard.press("Escape");
      // step 45's answer on the API's own feed and joints, by the static final map's call (past every phase, pooled),
      // asked of the judge's module itself, apart from the page's state
      const answer = await page.evaluate(async (apiBase) => {
        const root = location.pathname.replace(/[^/]*$/, "");   // the app's base path (/ or /map/)
        const judge = await import(`${root}45-choose-the-top-map/00-choose-the-top-map.ts`), collide = await import(`${root}45-choose-the-top-map/40-find-the-collisions.ts`);
        const [subs, joints] = await Promise.all([fetch(`${apiBase}/submissions`).then((r) => r.json()), fetch(`${apiBase}/joints`).then((r) => (r.ok ? r.json() : []))]);
        const { proposals, votes, ghosts } = judge.topInputOf(subs, joints);
        const top = judge.chooseTopMap(proposals, votes, ghosts, { phase: Number.MAX_SAFE_INTEGER, phaseVotes: "upto", ghosts: "after", phases: "pool", overlaps: new judge.OverlapTable() });
        const x = window.exit12n; x.tools.recomputeTopMap();
        const drawn = x.tools.phaseRows().map((s) => s.id);
        return { selected: top.selected, approximate: top.approximate, drawn, collisions: collide.collisionsAmongSubmissions(subs, drawn).length, feed: subs.length, finalTurn: judge.finalTurnOf(proposals, votes, ghosts), turn: x.state.topMap.phase };
      }, api);
      const t = await read(page);
      const extra = answer.drawn.filter((id) => !answer.selected.includes(id)), lacking = answer.selected.filter((id) => !answer.drawn.includes(id));
      say("Top only", sameSet(answer.drawn, answer.selected) && answer.collisions === 0 && answer.turn === answer.finalTurn && t.topOnly === "true" && t.line === `Vote mode: the top ${answer.selected.length} of ${(await feedNow()).filter(supported).length} proposals`,
        `the map draws exactly step 45's ${answer.selected.length} of ${answer.feed} (ids equal, none colliding) at the final turn ${answer.turn}: "${t.line}"`,
        `drawn ${answer.drawn.length}, 45 chose ${answer.selected.length}; ${extra.length} extra, ${lacking.length} lacking; ${answer.collisions} collisions; turn ${answer.turn} of ${answer.finalTurn}; line "${t.line}"`);
      await page.evaluate(() => { const x = window.exit12n; x.rig.goTo({ ...x.rig.pose, distance: 420 }, false); x.requestRender(); });
      await sleep(1500);
      await shot(page, "7-top-only");
      // and off again: all of them
      await press(page, "#eye-button"); await page.waitForSelector("#eye-plate:not([hidden]) #view-top-only"); await press(page, "#view-top-only"); await settle(page); await page.keyboard.press("Escape");
      const back = await read(page);
      say("All again", back.drawn.length === answer.feed && back.topOnly === "false", `off again: all ${back.drawn.length}`, `${back.drawn.length} of ${answer.feed}`);
      await sleep(1200);
      await shot(page, "8-all-from-above");
    });

    await step("Leave", async () => {
      await press(page, "#vote-mode-leave"); await settle(page);
      const l = await read(page);
      const armed = await page.evaluate(() => { const t = window.exit12n.tools; t.setMode("place"); const m = t.mode(); t.setMode("select"); return m; });
      say("Leave", !l.voteMode && !/mode=vote/.test(l.search) && l.line === null && l.addOpacity === 1 && l.menuAddShown !== null && l.showAll === false && l.topOnly === "true" && l.row === "false" && l.drawn.length === 0 && armed === "place",
        `Leave: my own turn again (${l.myTurn}: ${l.drawn.length} of anyone else's show), the address ${l.search || "(no parameters)"}, Add whole, Place arms`, JSON.stringify({ ...l, drawn: l.drawn.length, armed }));
      await sleep(800);
      await shot(page, "9-left");
    });

    await step("The link", async () => {
      const linked = await open(`${tag} link`, "mode=vote");
      await settle(linked);
      const a = await read(linked);
      await linked.reload({ waitUntil: "load" });
      await linked.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.phase === "ready", null, { timeout: 240_000 });
      await settle(linked);
      const b = await read(linked);
      const total = (await feedNow()).length;
      say("The link", a.voteMode && a.drawn.length === total && b.voteMode && b.drawn.length === total && /mode=vote/.test(b.search) && !!b.line,
        `?mode=vote opens in Vote mode with all ${a.drawn.length}; after a reload still: "${b.line}"`, JSON.stringify({ a: { ...a, drawn: a.drawn.length }, b: { ...b, drawn: b.drawn.length } }));
      await linked.close();
    });
  }

  say("No page errors", errors.length === 0, "none", errors.slice(0, 4).join(" | "));
} finally {
  await browser.close();
}
const failed = [...verdicts].filter(([, ok]) => !ok).map(([n]) => n);
log(failed.length ? `FAILED: ${failed.join(", ")}` : `all ${verdicts.size} passed`);
process.exit(failed.length ? 1 : 0);
