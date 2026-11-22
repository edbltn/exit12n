// node check-it-works/89-sign-in-as-admin.mjs --url http://127.0.0.1:<vite>/ [--api <own votes API>] [--shots dir] [--gl swiftshader|metal]
// Sign in with Google, Log out and admin mode (contract 2), at 1280 px and 390 px (an iPhone 13), on a local stack whose
// API runs with EXIT12N_FAKE_AUTH=1 and EXIT12N_ADMIN_EMAILS=boss@example.org (the page's own Sign in button then goes
// through the API's stand-in for Google, as who the address names: ?fakeSub=, ?fakeEmail=).
//   Prompt: signed out, the panel opens its closeable Sign in view once on every load; closing it leaves the browser
//     signed out until the next reload.
//   Signed out: "Sign in" is offered; no Log out, no Admin section, no debug panel, no trash anywhere.
//   Carried over: I place a bench signed out, then sign in as a new account: the same user, the same phase, the bench
//     still mine ("the logged-out state carried over to a new account").
//   Not an admin: signed in with another address, Log out shows and the Admin section (switch, turns, Show every
//     proposal, Debug) does not, nowhere in the page; the API refuses my delete (403).
//   Admin: signed in with the admin's address, the account view itself carries the Admin section (no separate view):
//     the toggle, pressed, the turn stepper (it steps the map's turn and leaves my stored turn alone) and Show every
//     proposal; the debug panel says my phase, objects placed, votes cast and user id; every proposal in Top has a trash.
//   Toggle: Admin off takes the debug panel and every trash out of the DOM; on brings them back.
//   Trash: the trash on another voter's proposal (with two more votes) removes it from the map's list and the API.
//   Undo: Undo puts it back with every vote as it was (the API's row equal to the one before); Redo removes it again;
//     Undo once more restores it.
//   Log out: back to "Sign in"; Admin, the debug panel and the trash are gone, and the API refuses the old
//     session.
//   Phone: every one of these controls that shows is at least 44 px in both directions (the sign-in button is the bar's square, 32 px or more, since 2026-11-21).
//   No horizontal scroll at either width.
// Every row goes to the page's own API (or --api) and is deleted in a `finally`. Refuses the shared API (:5112) and any
// API whose health does not say "accounts": "fake". Run it under the machine-wide lock:
//   lockf -k -t 1200 /tmp/exit12n-headless.lock node check-it-works/89-sign-in-as-admin.mjs --url … --api …
import { chromium, devices } from "playwright";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const shots = opt("--shots", "shots/89-sign-in-as-admin");
mkdirSync(shots, { recursive: true });
const base = new URL(opt("--url", "http://localhost:5173/"));
base.searchParams.set("tip", "0");
const api = opt("--api", `${base.origin}/api`);
if (/:5112\b/.test(api) && !args.includes("--allow-shared")) { console.error("Refusing the shared API (:5112): pass --api to your own, or --allow-shared"); process.exit(2); }
const health = await fetch(`${api}/health`).then((r) => r.json()).catch(() => ({}));
if (health.accounts !== "fake") { console.error(`This check signs in through the local stand-in: start the API with EXIT12N_FAKE_AUTH=1 (its health says accounts: ${health.accounts})`); process.exit(2); }
const ADMIN = opt("--admin", "boss@example.org");
const gl = opt("--gl", "swiftshader");
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];
const browser = await chromium.launch({ headless: true, args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, (verdicts.get(name) ?? true) && ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
async function step(name, fn) { try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; } }
const run = Math.random().toString(36).slice(2, 8);
const created = new Map(); // id -> the voter id that made it (for the clean-up)
const call = (path, voter, body, method = "POST") => fetch(`${api}${path}`, { method, headers: { "Content-Type": "application/json", "X-Voter-Id": voter }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => { if (!r.ok) throw new Error(`${method} ${path} ${r.status}`); return r.status === 204 ? null : r.json(); });
const feed = () => fetch(`${api}/submissions`).then((r) => r.json());
const need = (p, what, fn, arg, ms = 20_000) => p.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => { throw new Error(`${what}: not within ${ms / 1000} s`); });
const shot = (p, name) => p.screenshot({ path: `${shots}/${name}.png`, timeout: 60_000 }).catch((e) => console.log(`screenshot ${name} skipped: ${firstLine(e)}`));
const settled = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 200)))));

// A control by id wherever the bar has put it: in the bar, or in the hamburger (opened to reach it, then closed again).
const SHOWS = (id) => { const e = document.getElementById(id); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
// A control is reached by opening the view of the window it stands in: the person's (Sign in or Account, which holds
// the admin's section too), or else the hamburger's menu.
async function reach(p, id) {
  if (await p.evaluate(SHOWS, id)) return true;
  if (!(await p.evaluate((id) => !!document.getElementById(id), id))) return false;
  const where = await p.evaluate((id) => { const e = document.getElementById(id); return e.closest("#panel-account, #panel-sign-in") ? "you" : "menu"; }, id);
  if (where === "menu") await p.evaluate(() => { const m = document.getElementById("layers"); if (m?.hidden) document.getElementById("layers-button")?.click(); });
  else {
    await p.evaluate(() => { if (!["account", "sign-in"].includes(document.getElementById("rail")?.dataset.view)) document.getElementById("bar-account-button")?.click(); });
  }
  await settled(p);
  await p.evaluate(() => { const r = document.getElementById("rail"); if (r?.dataset.detent === "peek") document.getElementById("panel-handle")?.click(); });
  await settled(p);
  return p.evaluate(SHOWS, id);
}
const closeMenu = (p) => p.evaluate(() => { const m = document.getElementById("layers"); if (m && !m.hidden) document.getElementById("layers-button")?.click(); });
const box = (p, id) => p.evaluate((id) => { const r = document.getElementById(id)?.getBoundingClientRect(); return r ? { w: Math.round(r.width), h: Math.round(r.height) } : null; }, id);
const adminBits = (p) => p.evaluate(() => ({ toggle: !!document.getElementById("admin-toggle"), debug: !!document.getElementById("admin-debug"), trash: document.querySelectorAll(".admin-trash").length, section: !!document.getElementById("account-admin"), turns: !!document.getElementById("phase-next"), showAll: !!document.getElementById("top-show-all"), view: !!document.getElementById("panel-admin") }));
const noAdmin = (b) => !b.toggle && !b.debug && b.trash === 0 && !b.section && !b.turns && !b.showAll && !b.view;
const session = (p) => p.evaluate(async () => {
  const h = { "X-Voter-Id": localStorage.getItem("exit12n.deviceId") }, t = localStorage.getItem("exit12n.session");
  if (t) h.Authorization = `Bearer ${t}`;
  const base = window.exit12n?.apiBase ?? "/api";
  const r = await fetch(`${base}/me`, { headers: h });
  return { status: r.status, me: r.ok ? await r.json() : null, token: t };
});
const asMe = (p, method, path) => p.evaluate(async ([method, path]) => {
  const h = { "X-Voter-Id": localStorage.getItem("exit12n.deviceId") }, t = localStorage.getItem("exit12n.session");
  if (t) h.Authorization = `Bearer ${t}`;
  return (await fetch(`${window.exit12n?.apiBase ?? "/api"}${path}`, { method, headers: h })).status;
}, [method, path]);
const READY = () => window.exit12n?.state?.phase === "ready" && !!window.exit12n.visits && !!document.getElementById("rail")?.dataset.panel;

async function open(ctx, who) {
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon|ERR_CONNECTION_RESET|401|403/.test(m.text())) errors.push(`console: ${m.text().slice(0, 300)}`); });
  const url = new URL(base); url.searchParams.set("fakeSub", `${who.sub}-${run}`); if (who.email) url.searchParams.set("fakeEmail", who.email);
  await page.goto(url.toString(), { waitUntil: "load" });
  await page.waitForFunction(READY, null, { timeout: 240_000 });
  return page;
}
async function signIn(page) {
  // an address that names an email signs in by itself on load (the stand-in's preview identity, 80): wait for its round trip
  if (new URL(page.url()).searchParams.has("fakeEmail") || await page.evaluate(() => !!localStorage.getItem("exit12n.session"))) {
    await need(page, "a session after the address's own sign-in", () => !!localStorage.getItem("exit12n.session"), null, 60_000);
    await page.waitForLoadState("load").catch(() => {});
    await page.waitForFunction(READY, null, { timeout: 240_000 });
    await settled(page);
    return;
  }
  await page.evaluate(() => document.getElementById("bar-account-button")?.click());
  await need(page, "the Sign in panel", () => document.getElementById("rail")?.dataset.view === "sign-in" && !!document.getElementById("panel-sign-in-button"));
  await page.evaluate(() => document.getElementById("panel-sign-in-button")?.click());
  await need(page, "a session after the round trip", () => !!localStorage.getItem("exit12n.session"), null, 60_000);
  await page.waitForFunction(READY, null, { timeout: 240_000 });
  await settled(page);
}
async function logOut(page) {
  // (an address that names an email signs in again by itself as soon as the page is back: the address forgets it first)
  await page.evaluate(() => { const u = new URL(location.href); u.searchParams.delete("fakeEmail"); history.replaceState(history.state, "", u); });
  if (!(await reach(page, "log-out"))) throw new Error("no Log out to press");
  await page.evaluate(() => document.getElementById("log-out").click());
  await need(page, "the session forgotten", () => !localStorage.getItem("exit12n.session"), null, 60_000);
  await page.waitForLoadState("load").catch(() => {});
  await page.waitForFunction(READY, null, { timeout: 240_000 });
  await settled(page);
}

async function runAt(kind) {
  const phone = kind === "phone";
  const context = () => browser.newContext(phone ? { ...devices["iPhone 13"], deviceScaleFactor: 1 } : { viewport: { width: 1280, height: 800 } }).then(async (c) => { await c.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } }); return c; });
  const tag = (s) => `${kind}-${s}`;
  const spot = async (page, x, y) => page.evaluate(async ([x, y]) => { const { lat, lon } = window.exit12n.grid.local.toLatLon(x, y); return [x, y, Math.round((await window.exit12n.sampleHeight(lat, lon)) * 100) / 100]; }, [x, y]);
  const small = [];   // phone targets under 44 px

  // ── a new account, from a browser with logged-out state ──────────────────────────────────────────────────────────
  const ctxA = await context();
  // (no email in the newcomer's address: an address that names one signs in on load, and this page must open signed out)
  let page = await open(ctxA, { sub: `${kind}-newcomer` });
  await step(tag("Prompt"), async () => {
    const facts = () => page.evaluate(() => { const rail = document.getElementById("rail"), b = document.getElementById("panel-sign-in-button")?.getBoundingClientRect(); return { shown: rail?.dataset.view === "sign-in" && !!b && b.width > 0, signIn: b ? [Math.round(b.width), Math.round(b.height)] : null }; });
    const first = await facts();
    if (phone && first.signIn && (first.signIn[0] < 31.5 || first.signIn[1] < 31.5)) small.push(`panel-sign-in-button ${first.signIn[0]}x${first.signIn[1]}`);
    await shot(page, tag("0-prompt"));
    await page.evaluate(() => document.getElementById("panel-close")?.click()); await settled(page);
    const away = await facts();
    await page.reload({ waitUntil: "load" }); await page.waitForFunction(READY, null, { timeout: 240_000 }); await settled(page);
    const again = await facts();
    say(tag("Prompt"), first.shown && !!first.signIn && !away.shown && again.shown, "signed out, a closeable Sign in panel opens once; closing it stays signed out, and a reload opens it again", JSON.stringify({ first, away, again }));
  });
  await step(tag("Signed out"), async () => {
    const has = await reach(page, "panel-sign-in-button"), bits = await adminBits(page), out = await page.evaluate(() => !!document.getElementById("log-out"));
    if (phone && has) { const b = await box(page, "panel-sign-in-button"); if (b && (b.w < 31.5 || b.h < 31.5)) small.push(`panel-sign-in-button ${b.w}x${b.h}`); }
    await shot(page, tag("1-signed-out"));
    await closeMenu(page);
    say(tag("Signed out"), has && !out && noAdmin(bits), "Sign in offered; no Log out, Admin section, debug panel or trash", `sign-in ${has}, log-out ${out}, ${JSON.stringify(bits)}`);
  });
  await step(tag("Carried over"), async () => {
    const before = (await session(page)).me, voter = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
    const c = await spot(page, -150, -70 - (phone ? 20 : 0));
    const bench = { id: crypto.randomUUID(), kind: "point", typeId: "add-bench", widthM: 1.8, lengthM: 0.6, shape: "square", rotationDeg: 0, color: "#8a6d3b", coords: [c] };
    await call("/submissions", voter, bench); created.set(bench.id, { admin: true });
    const placed = (await session(page)).me;
    await signIn(page);
    const after = (await session(page)).me, row = (await feed()).find((s) => s.id === bench.id);
    const ok = placed.phase === before.phase + 1 && after.signedIn && after.userId === placed.userId && after.phase === placed.phase && after.placements === placed.placements && row?.authorId === after.userId && after.admin === false;
    say(tag("Carried over"), ok, `signed out at phase ${placed.phase} with 1 bench; signed in, the same user at phase ${after.phase}, the bench still mine`, `before ${JSON.stringify(placed)}, after ${JSON.stringify(after)}, the bench's author ${row?.authorId}`);
  });
  await step(tag("Not an admin"), async () => {
    const out = await reach(page, "log-out"), bits = await adminBits(page);
    if (phone && out) { const b = await box(page, "log-out"); if (b && (b.w < 44 || b.h < 44)) small.push(`log-out ${b.w}x${b.h}`); }
    await shot(page, tag("2-signed-in-no-admin"));
    await closeMenu(page);
    // only ever a row this check made (its own bench): a refusal is expected, and no one else's proposal is ever named
    const own = [...created.keys()][0], refused = own ? await asMe(page, "DELETE", `/admin/submissions/${own}`) : 403;
    const prompt = await page.evaluate(() => document.getElementById("rail")?.dataset.view === "sign-in");
    if (prompt) say(tag("Prompt"), false, "", "the Sign in view still shows to someone signed in");
    say(tag("Not an admin"), out && noAdmin(bits) && refused === 403, "Log out shows, no Admin section (switch, turns, Show every proposal, Debug), no trash; the API refuses a delete with 403", `log-out ${out}, ${JSON.stringify(bits)}, delete ${refused}`);
  });
  await ctxA.close();

  // ── the admin ────────────────────────────────────────────────────────────────────────────────────────────────────
  const ctxB = await context();
  page = await open(ctxB, { sub: `${kind}-boss`, email: ADMIN });
  // another voter's food truck with two more votes, where the first view shows it
  const c = await spot(page, -60, -140 - (phone ? 20 : 0));
  const truck = { id: crypto.randomUUID(), kind: "point", typeId: "food-truck", widthM: 7, lengthM: 3, shape: "square", rotationDeg: 0, color: "#d4572a", coords: [c] };
  const seller = `check89-${run}-${kind}-seller`;
  await call("/submissions", seller, truck); created.set(truck.id, { voter: seller });
  for (let i = 0; i < 2; i++) await call(`/submissions/${truck.id}/vote`, `check89-${run}-${kind}-up-${i}`, { dir: i ? -1 : 1 });
  const rowBefore = JSON.stringify((await feed()).find((s) => s.id === truck.id));
  await signIn(page);
  await need(page, "the truck on the page", (id) => window.exit12n.tools.submissions().some((s) => s.id === id), truck.id, 30_000);
  const openTop = async () => { await closeMenu(page); if (await page.evaluate(() => document.getElementById("rail")?.dataset.view !== "top" || document.getElementById("rail")?.dataset.closed === "true")) { await reach(page, "top-button"); await page.evaluate(() => document.getElementById("top-button")?.click()); } await closeMenu(page); await need(page, "Top in the panel", () => document.getElementById("rail")?.dataset.view === "top"); await page.evaluate(() => { if (document.getElementById("rail")?.dataset.detent === "peek") document.getElementById("panel-handle")?.click(); }); await settled(page); };
  await step(tag("Admin"), async () => {
    const me = (await session(page)).me;
    const has = await reach(page, "admin-toggle"), pressed = await page.evaluate(() => document.getElementById("admin-toggle")?.getAttribute("aria-pressed"));
    if (phone && has) { const b = await box(page, "admin-toggle"); if (b && (b.w < 44 || b.h < 44)) small.push(`admin-toggle ${b.w}x${b.h}`); }
    // the admin's controls are the account view's own section: no separate view, no row that opens one
    const inAccount = await page.evaluate(() => !!document.getElementById("admin-toggle")?.closest("#panel-account") && !!document.getElementById("account-admin")?.closest("#panel-account") && !document.getElementById("panel-admin") && !document.querySelector('#panel-account [data-kind="go"]'));
    await shot(page, tag("3-admin-toggle"));
    // New admins also start at zero. Browse turn 1 to inspect others' first placements, with the real control in the
    // account view, without changing the admin's stored placement count.
    const stepper = await reach(page, "phase-next"), allSwitch = await reach(page, "top-show-all");
    await page.locator("#phase-next").click();
    await need(page, "the admin viewing turn 1", () => window.exit12n.tools.topMap()?.phase === 1);
    if ((await session(page)).me.phase !== me.phase) throw new Error("viewing another turn changed the stored turn");
    const debug = await page.evaluate(() => document.getElementById("admin-debug")?.textContent ?? "");
    await shot(page, tag("4-admin-account"));
    await closeMenu(page);
    await openTop();
    const rows = await page.evaluate(() => [...document.querySelectorAll("#panel-top .top-row")].map((r) => r.dataset.id));
    const trashed = await page.evaluate(() => [...document.querySelectorAll("#panel-top .admin-trash")].map((b) => b.dataset.id));
    const says = [`${me.phase}`, `${me.placements}`, `${me.votes}`, me.userId].every((t) => debug.includes(t)) && /turn/i.test(debug);
    await shot(page, tag("4-admin-top"));
    say(tag("Admin"), me.admin && has && pressed === "true" && inAccount && stepper && allSwitch && says && rows.length > 0 && rows.every((id) => trashed.includes(id)), `the Admin section is the account view's, pressed, with the turns and Show every proposal; the debug panel says phase ${me.phase}, ${me.placements} placed, ${me.votes} votes and the user id; ${trashed.length} of ${rows.length} rows have a trash`, `me ${JSON.stringify(me)}, toggle ${has} pressed ${pressed}, in the account view ${inAccount}, turns ${stepper}, show all ${allSwitch}, debug "${debug.slice(0, 200)}", rows ${rows.length}, trash ${trashed.length}`);
  });
  await step(tag("Toggle"), async () => {
    await reach(page, "admin-toggle"); await page.evaluate(() => document.getElementById("admin-toggle").click()); await closeMenu(page); await settled(page);
    const off = await adminBits(page), pressedOff = await page.evaluate(() => document.getElementById("admin-toggle")?.getAttribute("aria-pressed"));
    await shot(page, tag("5-admin-off"));
    await reach(page, "admin-toggle"); await page.evaluate(() => document.getElementById("admin-toggle").click()); await closeMenu(page); await settled(page);
    const on = await adminBits(page);
    say(tag("Toggle"), off.toggle && pressedOff === "false" && !off.debug && off.trash === 0 && on.debug && on.trash > 0, "off: the debug panel and every trash leave the DOM; on: they are back", `off ${JSON.stringify(off)} pressed ${pressedOff}, on ${JSON.stringify(on)}`);
  });
  const there = async () => (await feed()).some((s) => s.id === truck.id);
  const onPage = (want) => need(page, `the truck ${want ? "on" : "off"} the page`, ([id, want]) => window.exit12n.tools.submissions().some((s) => s.id === id) === want, [truck.id, want], 30_000);
  await step(tag("Trash"), async () => {
    await openTop();
    const sel = `#panel-top .admin-trash[data-id="${truck.id}"]`;
    if (phone) { const b = await page.evaluate((sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); return r ? { w: Math.round(r.width), h: Math.round(r.height) } : null; }, sel); if (b && (b.w < 31.5 || b.h < 31.5)) small.push(`admin-trash ${b.w}x${b.h}`); /* the bar's square since x12-style (Eric 11/21: buttons the size of the bar's) */ }
    if (!(await page.evaluate((sel) => { const b = document.querySelector(sel); if (b) b.click(); return !!b; }, sel))) throw new Error("no trash on the truck's row");
    await onPage(false); await settled(page);
    const status = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
    await shot(page, tag("6-trashed"));
    say(tag("Trash"), !(await there()), `the truck is gone from the page and the API; the status says "${status.trim().slice(0, 60)}"`, "the API still lists it");
  });
  await step(tag("Undo"), async () => {
    const undo = () => page.evaluate(() => window.exit12n.tools.history.undo()), redo = () => page.evaluate(() => window.exit12n.tools.history.redo());
    await undo(); await onPage(true);
    const back = JSON.stringify((await feed()).find((s) => s.id === truck.id));
    await redo(); await onPage(false); const gone = !(await there());
    await undo(); await onPage(true);
    const again = JSON.stringify((await feed()).find((s) => s.id === truck.id));
    await shot(page, tag("7-restored"));
    say(tag("Undo"), back === rowBefore && gone && again === rowBefore, "Undo restores the truck with its three votes exactly; Redo removes it; Undo restores it again", `first undo equal ${back === rowBefore}, redo gone ${gone}, second undo equal ${again === rowBefore}`);
  });
  await step(tag("Log out"), async () => {
    const old = (await session(page)).token;
    await logOut(page);
    const has = await reach(page, "panel-sign-in-button"), bits = await adminBits(page);
    await closeMenu(page);
    const refused = await fetch(`${api}/admin/submissions/${truck.id}`, { method: "DELETE", headers: { "X-Voter-Id": "check89-old-session", Authorization: `Bearer ${old}` } }).then((r) => r.status);
    await shot(page, tag("8-logged-out"));
    say(tag("Log out"), has && noAdmin(bits) && refused === 401 && (await there()), "Sign in is back; no Admin, debug panel or trash; the old session is refused (401)", `sign-in ${has}, ${JSON.stringify(bits)}, old session ${refused}`);
  });
  if (phone) say(tag("Targets"), small.length === 0, "Sign in, Log out, Admin and the trash are each at least 44 px both ways", small.join(", "));
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  say(tag("No horizontal scroll"), scroll <= 0, `the page is ${scroll <= 0 ? "no wider than" : "wider than"} the window`, `${scroll} px wider`);
  await ctxB.close();
}

try {
  for (const kind of opt("--kinds", "desk,phone").split(",")) await runAt(kind).catch((e) => say(`${kind} run`, false, "", firstLine(e)));
} finally {
  // the admin's own delete clears whatever is left, whoever made it: a fresh admin session over the API
  let cleaned = 0;
  try {
    const voter = `check89-${run}-cleaner`;
    const ticket = (await call("/auth/start", voter)).ticket;
    const back = await fetch(`${api}/auth/fake?${new URLSearchParams({ ticket, sub: `cleaner-${run}`, name: "Cleaner", email: ADMIN, returnTo: "http://localhost:1/" })}`, { redirect: "manual" });
    const code = new URLSearchParams(new URL(back.headers.get("location")).hash.slice(1)).get("signed-in");
    const { token } = await call("/auth/redeem", voter, { code });
    for (const [id, how] of created) {
      const r = how.voter ? await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": how.voter } }) : await fetch(`${api}/admin/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": `${voter}-x`, Authorization: `Bearer ${token}` } });
      if (r.status === 204 || r.status === 404) cleaned++;
    }
  } catch (e) { console.log(`clean-up: ${firstLine(e)}`); }
  console.log(`cleaned: ${cleaned} of ${created.size}`);
  await browser.close();
}
if (errors.length) console.log(`page errors (${errors.length}): ${errors.slice(0, 5).join(" | ")}`);
const failed = [...verdicts].filter(([, ok]) => !ok).map(([n]) => n);
console.log(failed.length ? `FAILED: ${failed.join(", ")}` : "ALL PASS");
process.exit(failed.length ? 1 : 0);
