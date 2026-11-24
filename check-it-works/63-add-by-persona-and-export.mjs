// Check 63: the Add menu by persona at most two levels deep, and the menu's Export CSV (Eric, 2026-11-24: "Export to CSV",
// "Add types for sinkholes and rain corps", "Replace the fixed persona hierarchy with a dynamic one. At most two levels:
// personas > objects/paths, with icons showing whether an item is an object or a path. If a persona has fewer than 3 items,
// show them directly in the first-level menu. Riverside's simple mode (only 12 input modes) should end up with a single level").
// On the page it places two things of its own (Riverside: a Sinkhole and a Rain Corps report), then reads:
//   First view   what Add shows first: every type row has its object or path icon; Exit 12N's first level holds people and types
//                on their own; Riverside's is its twelve types and no person, the Sinkhole and the Rain Corps one among them
//   People       each person opens to three or more types and nothing deeper (Riverside: none to open)
//   Search       a search still finds by a type's name and a person's
//   Choose       a type row arms Place and closes the menu
//   Card         the selection's Type list is the same tree, its own person open
//   Photo        (Riverside) the placed Sinkhole's card offers a photo
//   CSV          the hamburger's Export CSV downloads one row a proposal on the map: the header, this check's things with
//                their persona, place, votes and link
// `--phone`: 390 × 844 with touch (dpr 1); else 1280 × 800. `--riverside`: a page for that area. Needs its own API.
//   lockf -k -t 3600 /tmp/exit12n-headless.lock node check-it-works/63-add-by-persona-and-export.mjs --url … --api … [--phone] [--riverside]
import { chromium } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const phone = flag("--phone"), riverside = flag("--riverside");
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("tip", "0");
const api = opt("--api", null);
if (!api || /:5112\b/.test(api) || !/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(api)) { console.error("pass --api: your own local scratch API"); process.exit(2); }
const shotDir = opt("--shots", "shots/63");
mkdirSync(shotDir, { recursive: true });
const name = `riverside3-${riverside ? "riverside" : "exit12n"}-${phone ? "phone" : "desk"}`;
const t0 = Date.now();
const log = (m) => console.log(`[${new Date().toTimeString().slice(0, 8)} +${((Date.now() - t0) / 1000).toFixed(0)} s] ${m}`);
const shoot = (page, what) => page.screenshot({ path: join(shotDir, `${name}-${what}.png`), timeout: 60_000 }).then(() => log(`screenshot ${name}-${what}.png`), (e) => log(`screenshot ${what} skipped: ${String(e.message).split("\n")[0]}`));
const verdicts = [];
const say = (what, ok, detail) => { verdicts.push(ok); console.log(`${what}: ${ok ? "PASS" : "FAIL"} (${detail})`); };
async function step(what, fn) { try { await fn(); } catch (e) { say(what, false, `stopped: ${String(e?.message ?? e).split("\n")[0].slice(0, 300)}`); } }
const COLUMNS = ["id", "type", "type_id", "persona", "kind", "name", "note", "lat", "lon", "end_lat", "end_lon", "votes_for", "votes_against", "net", "author", "created", "link"];
const MINE = riverside ? ["sinkhole", "ponding-after-rain"] : ["add-bench", "dog-run"];

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl", "--disable-gpu-sandbox"] });
const errors = [], created = new Set(), pendingSeen = [];
let me = null;
try {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, deviceScaleFactor: 1, hasTouch: phone, isMobile: phone, acceptDownloads: true });
  const page = await context.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); localStorage.removeItem("exit12n.add-menu.open"); } catch { /* storage off */ } });
  await page.addInitScript(() => { new MutationObserver(() => document.getElementById("prompt-not-now")?.click()).observe(document, { childList: true, subtree: true }); });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  page.on("response", (r) => {
    if (r.request().method() !== "POST" || !/\/submissions$/.test(new URL(r.url()).pathname) || r.status() >= 300) return;
    pendingSeen.push(r.json().then((s) => { if (s?.id) created.add(s.id); }, () => {}));
  });
  await page.goto(url.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 240_000 });
  await page.waitForFunction(() => window.exit12n?.state.phase === "ready", null, { timeout: 120_000 }).catch(() => {});
  log("page ready");
  const press = (sel) => (phone ? page.locator(sel).first().tap() : page.locator(sel).first().click());

  // ── two things of this check's own, at the view's focus, each with its + ──
  const mine = await page.evaluate(async (kinds) => {
    const x = window.exit12n, [fx, fy] = x.rig.state().focus, out = [];
    let i = 0;
    for (const typeId of kinds) {
      x.tools.select(null); x.tools.setMode("place"); await x.tools.setStyle({ typeId });
      const s = await x.tools.placeDot(x.grid.local.toLatLon(fx + 12 * i++, fy));
      await x.tools.vote(1);
      out.push({ id: s.id, typeId });
    }
    x.tools.select(null); x.tools.setMode("select");
    return out;
  }, MINE);
  await page.waitForFunction((ids) => ids.every((id) => window.exit12n.state.submissions.some((s) => s.id === id && s.votes.some((v) => v.dir === 1))), mine.map((m) => m.id), { timeout: 60_000 });
  await Promise.all(pendingSeen);
  me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
  log(`placed ${mine.map((m) => m.typeId).join(", ")}`);

  // ── the Add menu ──
  const rows = () => page.evaluate(() => [...document.querySelectorAll("#preset-list .row")].map((r) => ({
    id: r.id, text: (r.querySelector(".name")?.innerText ?? r.innerText).replace(/\s+/g, " ").trim(), type: r.dataset.type ?? null, person: r.classList.contains("group"),
    kind: r.querySelector(".kind-icon")?.dataset.kind ?? null, level: Number(r.getAttribute("aria-level")), col: r.closest(".col")?.dataset.col ?? null, nested: !!r.closest(".kids"),
  })));
  await press("#tool-add");
  await page.waitForFunction(() => !document.getElementById("presets")?.hidden, null, { timeout: 15_000 });
  await page.waitForTimeout(400);
  const listClass = await page.evaluate(() => document.getElementById("preset-list")?.className ?? "");
  const first = (await rows()).filter((r) => r.level === 1 && !r.nested && (r.col === null || r.col === "1"));
  await shoot(page, "menu");
  const people = first.filter((r) => r.person), types = first.filter((r) => r.type);
  const iconsOk = types.every((r) => r.kind === "point" || r.kind === "line");
  if (riverside) {
    const labels = types.map((r) => r.text);
    say("First view", iconsOk && !people.length && types.length === 12 && labels.includes("Sinkhole") && labels.includes("Flooding or ponding (Rain Corps)") && types.every((r) => r.kind === "point"),
      `${phone ? "a phone" : "the desk"} shows one level (${listClass}): ${types.length} types, ${people.length} people, each an object: ${labels.join(" | ")}`);
  } else {
    say("First view", iconsOk && people.length >= 5 && types.length >= 5,
      `${phone ? "a phone" : "the desk"} shows ${first.length} rows first (${listClass}): ${people.length} people and ${types.length} types on their own, every type with its icon (${types.filter((r) => r.kind === "line").length} paths): ${first.map((r) => r.person ? `[${r.text}]` : r.text).join(" | ")}`);
  }

  await step("People", async () => {
    const counts = [];
    for (const p of people) {
      if (phone) await page.locator(`#${p.id}`).tap(); else await page.hover(`#${p.id}`);
      await page.waitForTimeout(150);
      const now = await rows();
      const kids = phone ? now.filter((r) => r.nested) : now.filter((r) => r.col === "2");
      counts.push({ who: p.text, n: kids.filter((r) => r.type).length, deeper: kids.filter((r) => r.person).length, icons: kids.every((r) => !r.type || !!r.kind), level2: kids.every((r) => r.level === 2) });
      if (p === people[0]) await shoot(page, "menu-open");
      if (phone) await page.locator(`#${p.id}`).tap();
    }
    const bad = counts.filter((c) => c.n < 3 || c.deeper || !c.icons || !c.level2);
    say("People", !bad.length, people.length ? `${counts.map((c) => `${c.who} ${c.n}`).join(", ")}; none deeper than two levels` + (bad.length ? `; wrong: ${JSON.stringify(bad)}` : "") : "no person to open: one level");
  });

  await step("Search", async () => {
    const input = page.locator("#preset-search");
    await input.fill(riverside ? "rain corps" : "dog");
    await page.waitForTimeout(300);
    const hits = await rows();
    await shoot(page, "search");
    const ids = hits.map((r) => r.type).filter(Boolean);
    say("Search", riverside ? ids[0] === "ponding-after-rain" : ids.includes("dog-run") && ids.includes("drinking-fountain"), hits.map((r) => r.text).join(" | "));
    await input.fill("");
    await page.waitForTimeout(200);
  });

  await step("Choose", async () => {
    const want = riverside ? "sinkhole" : "add-bench";
    // (a type inside a person shows once the person is open: the search finds it wherever it is)
    await page.locator("#preset-search").fill(riverside ? "sinkhole" : "bench");
    await page.waitForSelector(`#preset-${want}`, { state: "visible", timeout: 5_000 });
    await press(`#preset-${want}`);
    await page.waitForFunction(() => document.getElementById("presets")?.hidden, null, { timeout: 8_000 });
    const st = await page.evaluate(() => ({ mode: window.exit12n.tools.mode(), type: window.exit12n.tools.style?.typeId ?? null, pressed: document.getElementById("tool-add")?.getAttribute("aria-pressed") }));
    say("Choose", st.mode === "place" && st.pressed === "true", `${want}: ${JSON.stringify(st)}`);
    await page.keyboard.press("Escape");
    await page.evaluate(() => { window.exit12n.tools.select(null); window.exit12n.tools.setMode("select"); });
  });

  await step("Card's type list", async () => {
    // the selection's card: its Type opens the same tree, the selection's own person open (none on Riverside: one level)
    await page.evaluate((id) => window.exit12n.tools.select(id), mine[0].id);
    // (a phone opens the card with its Details shut: the Type is in them)
    await page.waitForSelector("#card-details-button", { timeout: 10_000 });
    if (await page.evaluate(() => document.getElementById("card-details")?.hidden)) await press("#card-details-button");
    await page.waitForSelector("#pop-type", { state: "visible", timeout: 10_000 });
    await press("#pop-type");
    await page.waitForSelector("#pop-types", { timeout: 5_000 });
    const t = await page.evaluate(() => {
      const box = document.getElementById("pop-types");
      return { persons: [...box.querySelectorAll(".row.group")].map((r) => ({ text: r.innerText.trim(), open: r.getAttribute("aria-expanded") === "true" })),
        active: box.querySelector(".row.type.active")?.dataset.type ?? null, inKids: !!box.querySelector(".kids .row.type.active"), types: box.querySelectorAll(".row.type").length };
    });
    await shoot(page, "card-types");
    const ok = t.active === mine[0].typeId && (riverside ? !t.persons.length && t.types === 12 : t.persons.filter((p) => p.open).length === 1 && t.inKids);
    say("Card's type list", ok, `${mine[0].typeId}: ${t.types} types shown, ${t.persons.length} people${t.persons.filter((p) => p.open).map((p) => `, ${p.text} open`).join("")}, the selection's type marked${t.inKids ? " inside its person" : ""}`);
    await page.evaluate(() => window.exit12n.tools.select(null));
  });

  if (riverside) await step("Photo", async () => {
    const sink = mine.find((m) => m.typeId === "sinkhole");
    await page.evaluate((id) => window.exit12n.tools.select(id), sink.id);
    await page.waitForFunction(() => !!document.querySelector("#photo-file"), null, { timeout: 10_000 });
    await page.waitForTimeout(300);
    await shoot(page, "sinkhole-card");
    const card = await page.evaluate(() => (document.querySelector("#card, .card, #rail")?.innerText ?? "").replace(/\s+/g, " ").slice(0, 200));
    say("Photo", true, `the Sinkhole's card offers a photo: ${card}`);
    await page.evaluate(() => window.exit12n.tools.select(null));
  });

  await step("CSV", async () => {
    await page.keyboard.press("Escape");
    await press("#layers-button");
    await page.waitForSelector("#more-csv", { state: "visible", timeout: 10_000 });
    await page.locator("#more-csv").scrollIntoViewIfNeeded();
    await shoot(page, "hamburger");
    const [download] = await Promise.all([page.waitForEvent("download", { timeout: 15_000 }), press("#more-csv")]);
    const file = await download.path();
    const text = readFileSync(file, "utf8");
    const lines = text.split("\r\n").filter(Boolean);
    const head = lines[0].split(",");
    const cells = (line) => { const out = []; let c = "", q = false; for (let i = 0; i < line.length; i++) { const ch = line[i]; if (q) { if (ch === '"' && line[i + 1] === '"') { c += '"'; i++; } else if (ch === '"') q = false; else c += ch; } else if (ch === '"') q = true; else if (ch === ",") { out.push(c); c = ""; } else c += ch; } out.push(c); return out; };
    const body = lines.slice(1).map(cells).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
    const onMap = await page.evaluate(() => window.exit12n.state.submissions.length);
    const ours = mine.map((m) => body.find((r) => r.id === m.id));
    const ok = JSON.stringify(head) === JSON.stringify(COLUMNS) && body.length >= mine.length && body.length <= onMap && ours.every((r, i) => r && r.type_id === mine[i].typeId && r.persona && r.kind === "object"
      && Math.abs(Number(r.lat) - (riverside ? 40.80 : 40.817)) < 0.03 && Number(r.votes_for) >= 1 && Number(r.net) >= 1 && /^https?:\/\/[^?]+\?p=[^&]+$/.test(r.link) && !Number.isNaN(Date.parse(r.created)));
    say("CSV", ok, `${download.suggestedFilename()}: ${body.length} rows of ${onMap} on the map; this check's: ${ours.map((r) => r ? `${r.type} (${r.persona}) ${r.lat},${r.lon} +${r.votes_for}/−${r.votes_against} ${r.link}` : "missing").join("; ")}`);
  });
} catch (e) {
  say("Add by persona and export", false, `stopped: ${String(e?.message ?? e).split("\n")[0]}`);
} finally {
  await Promise.all(pendingSeen);
  let removed = 0; const left = [];
  for (const id of created) {
    const r = await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": me ?? "" } }).catch(() => null);
    if (r && (r.ok || r.status === 404)) removed++; else left.push(id);
  }
  log(`cleanup: removed ${removed} of ${created.size}${left.length ? `; left ${left.join(", ")}` : ""}`);
  say("No page errors", !errors.length, errors.length ? `${errors.length}: ${errors.slice(0, 4).join(" || ")}` : "none");
  await browser.close();
}
const failed = verdicts.filter((v) => !v).length;
console.log(failed ? `${failed} of ${verdicts.length} failed` : `all ${verdicts.length} passed`);
process.exit(failed ? 1 : 0);
