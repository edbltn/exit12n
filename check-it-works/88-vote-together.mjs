// node check-it-works/88-vote-together.mjs [--url http://localhost:5173/] [--api <the votes API; default: the one the page calls>] [--shots dir]
// Eric's joint proposals and top map (panel+phases round, 2026-11-19, amendment 1): voting in a joint proposal is a
// conditional "ghost" vote that stays pending until a co-member is retained as a top proposal; the map shows the top
// map at an explicitly chosen phase. Other people's proposals are seeded through the API (each author their own device id), the
// page is driven through its own tools, as the panel's buttons call them.
//   Rows: W and X overlap (W earlier, one + each), V (two +) and Z (one +) overlap, U (two +) and Y (one +) overlap, so
//     W or X, V and U hold the map; Q1 stands alone, and Q2 is its author's second proposal (turn 1, hidden while viewing turn 1).
//   Top map: at phase 1 the selected set is W or X, V, U, Q1; Q2 is hidden and the other losers are hidden.
//   Conditional tiebreak (Eric, 11/21): pending support lets X beat tied W; X displays its linked support and
//     activates the other linked votes. Equal remaining conflicts use the visitor draw.
//   Switch: a page with ?ghosts=always counts those votes at once, so X already beats W there.
//   Counts: two more people vote for Z, so Z beats V and is on the top map: my ghost votes on X (and Y) now count, X beats
//     W (inherited 1), and the map shows X and not W.
//   Show all: the map shows every proposal; switching back hides Q2 again at phase 1.
//   How my vote shows (30/64's myVotesIn on the page's own data): X alone is "not voted" with its group's line; X and Z
//     together show my vote as conditional; the four of X, Z, Y and W show none of it.
//   Undo: Undo takes the three ghost votes back (the API), Redo puts them back.
// Every row the run made is deleted in a `finally`. Refuses the shared API (:5112) unless --allow-shared.
// Run it under the machine-wide lock, on a scratch stack:
//   lockf -k -t 1200 /tmp/exit12n-headless.lock node --import ./check-it-works/03-use-the-gpu.mjs check-it-works/88-vote-together.mjs --url … --api …
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const shots = opt("--shots", "shots/88-vote-together");
mkdirSync(shots, { recursive: true });
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("view", "viaduct");
url.searchParams.set("tip", "0");
let api = opt("--api", null);
if (/:5112\b/.test(api ?? url.toString()) && !args.includes("--allow-shared")) { console.error("Refusing the shared API (:5112): pass --api to your own, or --allow-shared"); process.exit(2); }
if (!api) { console.error("pass --api: the seeding needs the votes API's address"); process.exit(2); }
const health = await fetch(`${api}/health`).then(r => r.json());
if (health.accounts !== "fake") { console.error("Use an isolated API with EXIT12N_FAKE_AUTH=1 and EXIT12N_ADMIN_EMAILS=boss@example.org"); process.exit(2); }
const ADMIN = opt("--admin", "boss@example.org");
const t0 = Date.now();
const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)} s] ${m}`);
log("started");

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
async function step(name, fn) { try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const made = new Map(); // row id -> the device that owns it
const contexts = [];
const sessions = new Map();
const headers = who => ({ "Content-Type": "application/json", "X-Voter-Id": who, ...(sessions.has(who) ? { Authorization: `Bearer ${sessions.get(who)}` } : {}) });
const run = Math.random().toString(36).slice(2, 8);

async function open(label, query = "", deviceId = null) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  contexts.push(context);
  const page = await context.newPage();
  await page.addInitScript((id) => { try { localStorage.setItem("exit12n.name.asked", "1"); if (id) localStorage.setItem("exit12n.deviceId", id); } catch { /* storage off */ } }, deviceId);
  // the Sign in view (it opens by itself on every signed-out load where accounts are on; check 89 reads it) is closed the once, as it appears
  await page.addInitScript(() => { let put = false; new MutationObserver(() => { if (!put && document.getElementById("rail")?.dataset.view === "sign-in") { put = true; document.getElementById("panel-close")?.click(); } }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-view"] }); });
  page.on("pageerror", (e) => errors.push(`${label} pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !m.text().includes("ERR_CONNECTION_RESET")) errors.push(`${label} console: ${m.text().slice(0, 300)}`); });
  const u = new URL(url); u.searchParams.set("fakeSub", `d88-admin-${run}`); u.searchParams.set("fakeEmail", ADMIN); for (const [k, v] of new URLSearchParams(query)) u.searchParams.set(k, v);
  await page.goto(u.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
  await page.waitForFunction(() => window.exit12n?.state.phase === "ready" && !!document.getElementById("panel-sign-in-button"));
  await page.evaluate(() => document.getElementById("panel-sign-in-button").click());
  await page.waitForFunction(() => !!localStorage.getItem("exit12n.session") && window.exit12n?.state.phase === "ready" && window.exit12n.tools.me()?.admin, null, { timeout: 60_000 });
  await page.evaluate(() => { window.exit12n.state.mapPhase = 1; window.exit12n.tools.recomputeTopMap(); });
  const device = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
  sessions.set(device, await page.evaluate(() => localStorage.getItem("exit12n.session")));
  log(`${label}: page up`);
  return { page, device };
}

/** A row by another person (their own device id), through the API as a page would send it. */
async function seed(who, id, x, y, z) {
  const body = { id, kind: "point", typeId: "add-bench", widthM: 1.8, shape: "square", color: "#8a8a8a", rotationDeg: 0, coords: [[x, y, z]], authorId: who, votes: [], createdAt: Date.now(), note: null };
  const r = await fetch(`${api}/submissions`, { method: "POST", headers: headers(who), body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`seeding ${id}: ${r.status} ${(await r.text()).slice(0, 120)}`);
  made.set(id, who);
  return r.json();
}
const castAs = (who, id, dir = 1) => fetch(`${api}/submissions/${id}/vote`, { method: "POST", headers: headers(who), body: JSON.stringify({ dir }) }).then((r) => { if (!r.ok) throw new Error(`vote on ${id}: ${r.status}`); });
const jointsNow = () => fetch(`${api}/joints`).then((r) => r.json());

try {
  const a = await open("desk");
  const { page } = a;
  const geometry = await page.evaluate(() => { const { rig, grids } = window.exit12n; const { x, y } = rig.pose; return { x, y, z: (dx) => grids.heightAtLocal(x + dx, y) }; }).catch(() => null);
  const where = await page.evaluate(() => { const { rig, grids } = window.exit12n; const { x, y } = rig.pose; const at = (dx, dy = 0) => [x + dx, y + dy, grids.heightAtLocal(x + dx, y + dy)]; return { W: at(-20), X: at(-19.7), V: at(-10), Z: at(-9.7), U: at(0), Y: at(0.3), Q1: at(10), Q2: at(20) }; });
  void geometry;
  const who = (n) => `d88-${run}-${n}`;
  const ids = Object.fromEntries(["W", "X", "V", "Z", "U", "Y", "Q1", "Q2"].map((k) => [k, `d88-${run}-${k.toLowerCase()}`]));
  const seeded = await step("Setup", async () => {
    await seed(who(1), ids.W, ...where.W); await sleep(5);
    await seed(who(2), ids.X, ...where.X); await sleep(5);
    await seed(who(3), ids.V, ...where.V); await castAs(who(8), ids.V); await sleep(5);
    await seed(who(4), ids.Z, ...where.Z); await sleep(5);
    await seed(who(5), ids.U, ...where.U); await castAs(who(9), ids.U); await sleep(5);
    await seed(who(6), ids.Y, ...where.Y); await sleep(5);
    await seed(who(7), ids.Q1, ...where.Q1); await sleep(5);
    await seed(who(7), ids.Q2, ...where.Q2);
    return true;
  });
  if (!seeded) throw new Error("the rows could not be seeded");
  // Only an authenticated admin may choose a viewed turn. Newcomers stay at zero;
  // this check explicitly views turn 1 without changing the admin's stored turn.
  await page.evaluate(() => { window.exit12n.state.mapPhase = 1; window.exit12n.tools.recomputeTopMap(); });
  const settle = () => page.waitForFunction(() => window.exit12n.tools.writesInFlight?.() === 0 && window.exit12n.tools.history?.busy() === false, null, { timeout: 20_000 }).catch(() => {});
  /** Re-read the room and the top map, then read it. */
  const topNow = async (p = page) => {
    await p.evaluate(async () => { await window.exit12n.tools.refresh(); window.exit12n.tools.recomputeTopMap(); });
    return p.evaluate(() => { const t = window.exit12n.tools.topMap(); return t && { selected: [...t.selected].sort(), inherited: t.inherited, phase: t.phase, maxPhase: t.maxPhase, visible: window.exit12n.tools.visible().map((s) => s.id) }; });
  };
  const names = (list) => Object.entries(ids).filter(([, id]) => list.includes(id)).map(([k]) => k).sort().join(",");
  const ownOnly = (list) => list.filter((id) => Object.values(ids).includes(id));

  let before;
  await step("Top map", async () => {
    before = await topNow();
    const sel = ownOnly(before.selected);
    const faintOrShown = ownOnly(before.visible);
    say("Top map", (names(sel) === "Q1,U,V,W" || names(sel) === "Q1,U,V,X") && !faintOrShown.includes(ids.Q2) && faintOrShown.includes(ids.Q1) && before.phase === 1,
      `the top map at phase ${before.phase} of ${before.maxPhase} holds ${names(sel)}; Q2 is hidden and eligible losers are hidden`,
      JSON.stringify({ selected: names(sel), visible: names(faintOrShown), phase: before.phase, max: before.maxPhase }));
  });

  const device = a.device;
  await step("Conditional tiebreak", async () => {
    await page.evaluate(async ([X, Z, Y]) => { await window.exit12n.tools.voteJoint([X, Z, Y], [X, Z, Y], 1); }, [ids.X, ids.Z, ids.Y]);
    await settle();
    const js = (await jointsNow()).filter((j) => j.members.includes(ids.X) && j.members.includes(ids.Z) && j.members.includes(ids.Y));
    const mine = js[0]?.votes.filter((v) => v.voterId.length > 0).length ?? 0;
    const top = await topNow();
    const sel = ownOnly(top.selected);
    await page.screenshot({ path: `${shots}/pending.png`, timeout: 60_000 }).catch(() => {});
    say("Conditional tiebreak", js.length === 1 && mine === 3 && sel.includes(ids.X) && !sel.includes(ids.W) && top.inherited[ids.X] === 1,
      `the API holds my three ghost votes on {X, Z, Y}; pending support breaks X’s cast-vote tie with W; the map holds ${names(sel)} and selected X displays ${top.inherited[ids.X] ?? 0}`, JSON.stringify({ joints: js.length, mine, selected: names(sel), inherited: top.inherited }));
  });

  await step("Switch", async () => {
    const b = await open("always", "ghosts=always", device);
    const top = await topNow(b.page);
    const sel = ownOnly(top.selected);
    await b.page.context().close().catch(() => {});
    say("Switch", sel.includes(ids.X) && !sel.includes(ids.W), `with ?ghosts=always my votes counted at once: the map holds ${names(sel)}, X ahead of W`, JSON.stringify({ selected: names(sel) }));
  });

  await step("Counts once a co-member wins", async () => {
    await castAs(who(10), ids.Z); await castAs(who(11), ids.Z);
    const top = await topNow();
    const sel = ownOnly(top.selected);
    await page.screenshot({ path: `${shots}/counted.png`, timeout: 60_000 }).catch(() => {});
    say("Counts once a co-member wins", sel.includes(ids.Z) && !sel.includes(ids.V) && sel.includes(ids.X) && !sel.includes(ids.W) && top.inherited[ids.X] === 1,
      `Z (three +) beat V and joined the map, so my ghost vote on X counted (inherited ${top.inherited[ids.X]}): the map now holds ${names(sel)}`, JSON.stringify({ selected: names(sel), inherited: top.inherited }));
  });

  await step("Show all", async () => {
    await page.evaluate(() => { window.exit12n.state.showAll = true; window.exit12n.tools.recomputeTopMap(); });
    const all = ownOnly(await page.evaluate(() => window.exit12n.tools.visible().map((s) => s.id)));
    await page.evaluate(() => { window.exit12n.state.showAll = false; window.exit12n.tools.recomputeTopMap(); });
    const top = ownOnly(await page.evaluate(() => window.exit12n.tools.visible().map((s) => s.id)));
    say("Show all", all.length === 8 && !top.includes(ids.Q2), `Show all put all ${all.length} proposals on the map; switched back to phase 1, Q2 is hidden again`, JSON.stringify({ all: names(all), top: names(top) }));
  });

  await step("How my vote shows", async () => {
    const shows = await page.evaluate(async ([X, Z, Y, W]) => {
      const m = await import("/30-draw-proposals/64-word-my-votes.ts");
      const { tools } = window.exit12n;
      const me = tools.me()?.userId, subs = tools.submissions(), joints = tools.joints(), top = tools.topMap();
      const f = (sel) => m.myVotesIn(sel, subs, joints, me, top);
      return { me, one: f([X]), pair: f([X, Z]), wide: f([X, Z, Y, W]) };
    }, [ids.X, ids.Z, ids.Y, ids.W]);
    const kind = (r, id) => r.marks[id]?.kind ?? "none";
    const ok = kind(shows.one, ids.X) === "none" && shows.one.note?.kind === "conditional-in" && shows.one.note.groupSize === 3
      && kind(shows.pair, ids.X) === "conditional" && kind(shows.pair, ids.Z) === "conditional"
      && Object.values(shows.wide.marks).every((x) => x.kind === "none") && shows.wide.note?.kind === "together-on";
    say("How my vote shows", ok, "X alone: not voted, with the line to its group of 3; X and Z: my vote conditional on the rest of the group; X, Z, Y and W: none of it, with the line about voting together on 3", JSON.stringify(shows));
  });

  await step("Joint vote undone", async () => {
    await settle();
    const title = await page.evaluate(() => document.getElementById("undo-action")?.title);
    // the history itself, not its buttons: with the one bar they are rows of the hamburger (check 28 reads them there)
    await page.evaluate(() => window.exit12n.tools.history.undo());
    await page.waitForFunction(async () => (await window.exit12n.tools.history) && true, null).catch(() => {});
    await settle();
    const after = (await jointsNow()).find((j) => j.members.includes(ids.X) && j.members.includes(ids.Z))?.votes.length ?? -1;
    await page.evaluate(() => window.exit12n.tools.history.redo());
    await settle();
    const back = (await jointsNow()).find((j) => j.members.includes(ids.X) && j.members.includes(ids.Z))?.votes.length ?? -1;
    say("Joint vote undone", /together/.test(title ?? "") && after === 0 && back === 3, `"${title}" took my three ghost votes back in the API (${after} left) and Redo put them back (${back})`, JSON.stringify({ title, after, back }));
  });
  await step("Reciprocal link", async () => {
    const mine = `d88-${run}-linked`, target = `d88-${run}-partner`;
    const [x, y, z] = where.Q2;
    await seed(device, mine, x + 20, y, z);
    await seed(who(12), target, x + 20.2, y, z);
    await page.evaluate(async ([mine, target]) => {
      const t = window.exit12n.tools;
      await t.refreshMe(); await t.refresh(); await t.linkVote(mine, target);
      t.select(mine); t.recomputeTopMap();
    }, [mine, target]);
    await settle();
    const linked = await page.evaluate(id => {
      const t = window.exit12n.tools, s = t.submissions().find(s => s.id === id);
      return { direct: s.votes.length, linked: s.conditionalVotes, visible: t.visible().some(s => s.id === id), hidden: !!document.getElementById("hidden-hint") || !!document.getElementById("card-details")?.textContent.includes("hidden (no +)"), count: document.getElementById("cast-count")?.textContent, score: t.topMap().scores[id] };
    }, mine);
    await page.screenshot({ path: `${shots}/reciprocal-link.png`, timeout: 60_000 });
    await page.evaluate(() => window.exit12n.tools.history.undo());
    const undone = await page.evaluate(id => window.exit12n.tools.submissions().find(s => s.id === id).votes.length, mine);
    await page.evaluate(() => window.exit12n.tools.history.redo());
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
    await page.evaluate(() => window.exit12n.tools.refresh());
    const reloaded = await page.evaluate(id => {
      const t = window.exit12n.tools, s = t.submissions().find(s => s.id === id);
      return { direct: s?.votes.length, linked: s?.conditionalVotes, visible: t.visible().some(s => s.id === id) };
    }, mine);
    const count = linked.score > 0 ? `+${linked.score}` : String(linked.score);
    say("Reciprocal link", linked.direct === 0 && linked.linked === 1 && linked.visible && !linked.hidden && linked.count === count && undone === 1 && reloaded.direct === 0 && reloaded.linked === 1 && reloaded.visible,
      "zero direct votes stays visible, the card agrees with the top count, Undo/Redo and reload preserve it", JSON.stringify({ linked, undone, reloaded }));
  });

} catch (e) {
  say("Run", false, "", firstLine(e));
} finally {
  const cleaned = { deleted: 0, of: made.size, left: [] };
  for (const [id, who] of made) {
    const status = await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: headers(who) }).then((r) => r.status, () => 0);
    if (status === 204 || status === 404) cleaned.deleted++; else cleaned.left.push(`${id} (${status})`);
  }
  console.log("cleaned:", JSON.stringify(cleaned));
  if (cleaned.left.length) say("Cleanup", false, "", `${cleaned.left.length} drawing(s) left: ${cleaned.left.join(", ")}`);
  if (errors.length) console.log("page errors:\n  " + errors.join("\n  "));
  await Promise.all(contexts.map((c) => c.close().catch(() => {})));
  await browser.close();
  console.log(`took ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
const all = ["Top map", "Conditional tiebreak", "Switch", "Counts once a co-member wins", "Show all", "How my vote shows", "Joint vote undone", "Reciprocal link"];
process.exit(all.every((n) => verdicts.get(n) === true) && ![...verdicts.values()].includes(false) && errors.length === 0 ? 0 : 1);
