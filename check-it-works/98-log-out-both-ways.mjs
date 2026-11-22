// node check-it-works/98-log-out-both-ways.mjs --url http://127.0.0.1:<page>/ --api <own votes API> [--shots dir] [--kinds desk,phone]
// Log out and Sign in with Google on the Account page, the whole round trip (Eric, 11/22: "a way to log out", a "Sign in
// with Google" button on the account page so he can sign in with his admin account, and keep the account that is just a
// name). On a local stack whose API runs with EXIT12N_FAKE_AUTH=1 and EXIT12N_ADMIN_EMAILS=boss@example.org (the page's
// own button then goes through the API's stand-in for Google, as who ?fakeEmail= names), at 1280 px and 390 px:
//   Both options: signed out, the person's view shows Sign in with Google (its whole label, at least 150 px wide) and the
//     name field, and a Log out of its own.
//   Google: the button goes out and comes back signed in, as the admin: the Admin section shows; Sign in with Google and
//     the name's Log out are gone; the account's Log out is there.
//   Log out: back to a signed-out view with Sign in with Google; no Admin section; the API refuses the old session (401).
//   Reload: still signed out.
//   (The account's Log out is not asked: the session goes with the one press.)
//   A name only: I save a name and place a bench; Log out asks first ("Log out?", Stay focused), Stay keeps everything,
//     and Log out then starts this browser as a new visitor (a new voter id, the
//     anonymous default in the field), and a reload stays that way; the bench is still on the map with its votes, under
//     the name it had (nothing deleted).
// Every row is deleted in a `finally`. Refuses an API whose health does not say "accounts": "fake". Run it under the lock:
//   lockf -k -t 1200 /tmp/exit12n-headless.lock node check-it-works/98-log-out-both-ways.mjs --url … --api …
import { chromium, devices } from "playwright";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const shots = opt("--shots", "shots/98-log-out-both-ways");
mkdirSync(shots, { recursive: true });
const base = new URL(opt("--url", "http://localhost:5173/"));
base.searchParams.set("tip", "0");
const api = opt("--api", `${base.origin}/api`);
if (/:5112\b/.test(api)) { console.error("Refusing the shared API (:5112): pass --api to your own"); process.exit(2); }
const health = await fetch(`${api}/health`).then((r) => r.json()).catch(() => ({}));
if (health.accounts !== "fake") { console.error(`This check signs in through the local stand-in: start the API with EXIT12N_FAKE_AUTH=1 (its health says accounts: ${health.accounts})`); process.exit(2); }
const ADMIN = opt("--admin", "boss@example.org");
const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, (verdicts.get(name) ?? true) && ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
async function step(name, fn) { try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; } }
const run = Math.random().toString(36).slice(2, 8);
const created = new Map(); // id -> the voter id that made it
const call = (path, voter, body, method = "POST") => fetch(`${api}${path}`, { method, headers: { "Content-Type": "application/json", "X-Voter-Id": voter }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => { if (!r.ok) throw new Error(`${method} ${path} ${r.status}`); return r.status === 204 ? null : r.json(); });
const need = (p, what, fn, arg, ms = 20_000) => p.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => { throw new Error(`${what}: not within ${ms / 1000} s`); });
const shot = (p, name) => p.screenshot({ path: `${shots}/${name}.png`, timeout: 60_000 }).catch((e) => console.log(`screenshot ${name} skipped: ${firstLine(e)}`));
const settled = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 300)))));
const READY = () => window.exit12n?.state?.phase === "ready" && !!document.getElementById("rail")?.dataset.panel;
const ready = async (p) => { await p.waitForLoadState("load").catch(() => {}); await p.waitForFunction(READY, null, { timeout: 240_000 }); await settled(p); };
const SHOWS = (id) => { const e = document.getElementById(id); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };

/** Open the person's view (Sign in or Account) from the bar, full height, and say what it holds. */
async function you(p) {
  await p.evaluate(() => { if (!["account", "sign-in"].includes(document.getElementById("rail")?.dataset.view)) document.getElementById("bar-account-button")?.click(); });
  await settled(p);
  // a phone's sheet in peek is raised as the card's Details raises it (79-hold-the-sheet.ts)
  await p.evaluate(() => { const r = document.getElementById("rail"); if (r?.dataset.detent === "peek") r.dispatchEvent(new Event("raise-the-sheet")); });
  await settled(p);
  return p.evaluate((SHOWS) => {
    const shows = new Function(`return (${SHOWS})`)();
    return {
      view: document.getElementById("rail")?.dataset.view ?? null,
      google: shows("panel-sign-in-button"), googleWords: document.getElementById("panel-sign-in-button")?.textContent ?? null,
      // the whole label shows (as the bar's square it read "wit")
      googleWhole: ((b) => !!b && b.scrollWidth <= b.clientWidth && b.getBoundingClientRect().width >= 150)(document.getElementById("panel-sign-in-button")),
      name: shows("account-name-field"), nameValue: document.getElementById("account-name-field")?.value ?? null,
      logOut: !!document.getElementById("log-out"), logOutName: !!document.getElementById("log-out-name"),
      admin: !!document.getElementById("account-admin") && !!document.getElementById("admin-toggle"),
      token: !!localStorage.getItem("exit12n.session"), voter: localStorage.getItem("exit12n.deviceId"),
    };
  }, SHOWS.toString());
}
const me = (p) => p.evaluate(async (api) => {
  const h = { "X-Voter-Id": localStorage.getItem("exit12n.deviceId") }, t = localStorage.getItem("exit12n.session");
  if (t) h.Authorization = `Bearer ${t}`;
  const r = await fetch(`${api}/me`, { headers: h });
  return r.ok ? r.json() : { status: r.status };
}, api);

async function runAt(kind) {
  const phone = kind === "phone";
  const context = () => browser.newContext(phone ? { ...devices["iPhone 13"], deviceScaleFactor: 1 } : { viewport: { width: 1280, height: 800 } });
  const tag = (s) => `${kind}-${s}`;
  const watch = (page) => {
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error" && !/favicon|ERR_CONNECTION_RESET|401|403/.test(m.text())) errors.push(`console: ${m.text().slice(0, 300)}`); });
    return page;
  };

  // ── an account: Sign in with Google, as the admin, and Log out ───────────────────────────────────────────────────
  const ctxA = await context();
  const page = watch(await ctxA.newPage());
  const start = new URL(base); start.searchParams.set("fakeSub", `${kind}-boss-${run}`);
  await page.goto(start.toString(), { waitUntil: "load" });
  await ready(page);
  await step(tag("Both options"), async () => {
    const v = await you(page);
    await shot(page, tag("1-signed-out"));
    say(tag("Both options"), v.view === "sign-in" && v.google && v.googleWords === "Sign in with Google" && v.googleWhole && v.name && v.logOutName && !v.logOut && !v.admin,
      "Sign in with Google, its whole label showing, the name field, and the name's own Log out; no account Log out, no Admin", JSON.stringify(v));
  });
  let oldToken = null;
  await step(tag("Google"), async () => {
    // the stand-in signs in as who ?fakeEmail= names when the button is pressed (an address that carries it on load signs in by itself)
    await page.evaluate((email) => { const u = new URL(location.href); u.searchParams.set("fakeEmail", email); history.replaceState(history.state, "", u); }, ADMIN);
    await page.evaluate(() => document.getElementById("panel-sign-in-button")?.click());
    await need(page, "a session after the round trip", () => !!localStorage.getItem("exit12n.session"), null, 60_000);
    await ready(page);
    await need(page, "the admin's section", () => !!document.getElementById("admin-toggle"), null, 30_000).catch(() => {});
    const v = await you(page), m = await me(page);
    oldToken = await page.evaluate(() => localStorage.getItem("exit12n.session"));
    await shot(page, tag("2-signed-in-admin"));
    say(tag("Google"), v.view === "account" && v.token && v.logOut && !v.logOutName && !v.google && v.admin && m.signedIn === true && m.admin === true && m.email === ADMIN,
      "came back signed in as the admin: Admin section, account Log out; Sign in with Google and the name's Log out gone", JSON.stringify({ v, admin: m.admin, signedIn: m.signedIn }));
  });
  await step(tag("Log out"), async () => {
    await page.evaluate(() => document.getElementById("log-out")?.click());
    await need(page, "the session forgotten", () => !localStorage.getItem("exit12n.session"), null, 30_000);
    await page.waitForURL((u) => !u.searchParams.has("fakeEmail"), { timeout: 30_000 });
    await ready(page);
    const v = await you(page), m = await me(page);
    const refused = await fetch(`${api}/me`, { headers: { "X-Voter-Id": `check98-${run}-old`, Authorization: `Bearer ${oldToken}` } }).then((r) => r.status);
    await shot(page, tag("3-logged-out"));
    say(tag("Log out"), /* no pop-up: the session went with the one press */ v.view === "sign-in" && v.google && !v.logOut && v.logOutName && !v.admin && !v.token && m.signedIn === false && m.admin === false && refused === 401,
      "signed out: Sign in with Google back, no Admin, no session; the API refuses the old session with 401", JSON.stringify({ v, m: { signedIn: m.signedIn, admin: m.admin }, refused }));
  });
  await step(tag("Reload"), async () => {
    await page.reload({ waitUntil: "load" });
    await ready(page);
    const v = await you(page), m = await me(page);
    say(tag("Reload"), v.view === "sign-in" && v.google && !v.token && !v.admin && m.signedIn === false, "a reload stays signed out", JSON.stringify({ v, signedIn: m.signedIn }));
  });
  await ctxA.close();

  // ── a name only: Log out starts a new visitor, and nothing is deleted ───────────────────────────────────────────
  const ctxB = await context();
  const named = watch(await ctxB.newPage());
  await named.goto(base.toString(), { waitUntil: "load" });
  await ready(named);
  await step(tag("A name only"), async () => {
    const who = `Noon ${kind} ${run}`;
    await you(named);
    await named.fill("#account-name-field", who);
    await named.evaluate(() => document.getElementById("account-save")?.click());
    await need(named, "the name saved", (w) => window.exit12n?.people?.myName === w || document.getElementById("account-name-field")?.value === w, who);
    const voter = await named.evaluate(() => localStorage.getItem("exit12n.deviceId"));
    const author = (await me(named)).authorId;
    await need(named, "the name on the server", async ([api, author, who]) => (await (await fetch(`${api}/people`)).json()).names[author] === who, [api, author, who]);
    const bench = { id: crypto.randomUUID(), kind: "point", typeId: "add-bench", widthM: 1.8, lengthM: 0.6, shape: "square", rotationDeg: 0, color: "#8a6d3b", coords: [[-150, -70, 0]] };
    await call("/submissions", voter, bench); created.set(bench.id, voter);
    await call(`/submissions/${bench.id}/vote`, `check98-${run}-${kind}-up`, { dir: 1 });
    const votesBefore = (await fetch(`${api}/submissions`).then((r) => r.json())).find((s) => s.id === bench.id)?.votes.length;
    const before = await you(named);
    await shot(named, tag("4-name-only"));
    // a name only's Log out asks first: Stay keeps everything as it was; Log out goes on
    await named.evaluate(() => document.getElementById("log-out-name")?.click());
    await need(named, "the are-you-sure", () => !!document.getElementById("sure"));
    const asked = await named.evaluate(() => ({ q: document.getElementById("sure-question")?.textContent, line: document.getElementById("sure-line")?.textContent, yes: document.getElementById("sure-yes")?.textContent, no: document.getElementById("sure-no")?.textContent, focus: document.activeElement?.id }));
    await shot(named, tag("4b-are-you-sure"));
    await named.evaluate(() => document.getElementById("sure-no")?.click());
    await settled(named);
    const stayed = await named.evaluate((v) => !document.getElementById("sure") && localStorage.getItem("exit12n.deviceId") === v && localStorage.getItem("exit12n.name") !== null, voter);
    await named.evaluate(() => document.getElementById("log-out-name")?.click());
    await need(named, "the are-you-sure again", () => !!document.getElementById("sure"));
    await named.evaluate(() => document.getElementById("sure-yes")?.click());
    await need(named, "a new voter id", (old) => !!localStorage.getItem("exit12n.deviceId") && localStorage.getItem("exit12n.deviceId") !== old, voter, 30_000);
    await ready(named);
    const after = await you(named);
    await shot(named, tag("5-new-visitor"));
    await named.reload({ waitUntil: "load" });
    await ready(named);
    const reloaded = await you(named);
    const feed = await fetch(`${api}/submissions`).then((r) => r.json());
    const kept = feed.find((s) => s.id === bench.id), names = (await (await fetch(`${api}/people`)).json()).names;
    const words = asked.q === "Log out?" && asked.line === "What you placed and voted stays on the map, but this browser can no longer change or undo it." && asked.yes === "Log out" && asked.no === "Stay" && asked.focus === "sure-no";
    const ok = words && stayed && before.logOutName && before.nameValue === who
      && after.voter !== voter && after.nameValue !== who && !after.token && reloaded.voter === after.voter && reloaded.nameValue === after.nameValue
      && !!kept && kept.authorId === author && kept.votes.length === votesBefore && votesBefore >= 1 && names[author] === who;
    say(tag("A name only"), ok, "Log out asked first (Log out?, Stay focused); Stay kept everything; Log out made this browser a new visitor (new id, the anonymous default), a reload kept it so; the bench, its vote and the old name stay",
      JSON.stringify({ asked, stayed, before: before.nameValue, after: after.nameValue, reloaded: reloaded.nameValue, newId: after.voter !== voter, kept: !!kept, votes: [votesBefore, kept?.votes.length], oldName: names[author] }));
  });
  await ctxB.close();
}

try {
  for (const kind of opt("--kinds", "desk,phone").split(",")) await runAt(kind).catch((e) => say(`${kind} run`, false, "", firstLine(e)));
} finally {
  let cleaned = 0;
  for (const [id, voter] of created) { const r = await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": voter } }); if (r.status === 204 || r.status === 404) cleaned++; }
  console.log(`cleaned: ${cleaned} of ${created.size}`);
  await browser.close();
}
if (errors.length) console.log(`page errors (${errors.length}): ${errors.slice(0, 5).join(" | ")}`);
const failed = [...verdicts].filter(([, ok]) => !ok).map(([n]) => n);
console.log(failed.length ? `FAILED: ${failed.join(", ")}` : "ALL PASS");
process.exit(failed.length ? 1 : 0);
