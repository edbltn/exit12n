// node check-it-works/86-tie-the-suggestions.mjs --url http://127.0.0.1:<vite>/ --api <own votes API> [--shots dir] [--gl swiftshader|metal] [--area riverside]
// Eric, 11/23 (item 8): "new suggestions should replace old ones, not stack into a backlog he has to X out. Add a color link so each
// suggestion is visually tied to what it suggests on the map." At 1280 and at 390 (touch):
//   Tie: a bench placed beside another voter's shows two boxes; each box carries a tie colour (the rule at its left edge, `--tie`),
//     the first the accent, the second a light grey, the two different.
//   Replace: a second bench placed beside a different proposal takes the first's offer away: the strip's offer is about the second pair only.
//   Nothing near: a bench placed away from everything leaves no nearby offer (the old one does not stay).
//   No backlog: a bench placed between two proposals gets the nearest one's two boxes; closing both leaves no other offer behind.
// Screenshots go to --shots (look at them: the dotted rings on the map are drawn, and read, by eye). Benches go to your own API under
// voters of their own and are deleted at the end. Refuses the shared API (:5112). Run it under the machine-wide lock.
import { chromium, devices } from "playwright";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const shots = opt("--shots", "shots/86-tie-the-suggestions");
mkdirSync(shots, { recursive: true });
const base = new URL(opt("--url", "http://localhost:5173/"));
base.searchParams.set("name", "Tie Checker");
base.searchParams.set("tip", "0");
let api = opt("--api", null);
if (/:5112\b/.test(api ?? base.toString())) { console.error("Refusing the shared API (:5112): pass --api to your own"); process.exit(2); }
const gl = opt("--gl", "swiftshader");
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];
const browser = await chromium.launch({ headless: true, args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [], verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
async function step(name, fn) { try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; } }
const owner = `check86t-${Math.random().toString(36).slice(2)}`;
const created = new Map();
const call = (path, voter, body, method = "POST") => fetch(`${api}${path}`, { method, headers: { "Content-Type": "application/json", "X-Voter-Id": voter }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => { if (!r.ok) throw new Error(`${method} ${path} ${r.status}`); return r.status === 204 ? null : r.json(); });
const need = (p, what, fn, arg, ms = 20_000) => p.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => { throw new Error(`${what}: not within ${ms / 1000} s`); });
const shot = (p, name) => p.screenshot({ path: `${shots}/${name}.png`, timeout: 60_000 }).catch((e) => console.log(`screenshot ${name} skipped: ${firstLine(e)}`));
const TIES = ["#E0A23A", "#d9d9d9"];

async function run(kind) {
  const phone = kind === "phone";
  const ctx = await browser.newContext(phone ? { ...devices["iPhone 13"], deviceScaleFactor: 1 } : { viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } });
  await ctx.addInitScript(() => { let put = false; new MutationObserver(() => { if (!put && document.getElementById("rail")?.dataset.view === "sign-in") { put = true; document.getElementById("panel-close")?.click(); } }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-view"] }); });
  const page = await ctx.newPage();
  page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !m.text().includes("ERR_CONNECTION_RESET")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  await page.goto(base.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => window.exit12n?.state?.phase === "ready" && !!window.exit12n.visits && !!document.getElementById("rail")?.dataset.panel, null, { timeout: 240_000 });
  const me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
  const seed = async (x, y, votes = 2) => {
    const s = await page.evaluate(async ({ x, y }) => {
      const { lat, lon } = window.exit12n.grid.local.toLatLon(x, y);
      const h = Math.round((await window.exit12n.sampleHeight(lat, lon)) * 100) / 100;
      return { id: crypto.randomUUID(), kind: "point", typeId: "add-bench", widthM: 1.8, lengthM: 0.6, shape: "square", rotationDeg: 0, color: "#8a6d3b", coords: [[x, y, h]] };
    }, { x, y });
    const who = `${owner}-${kind}-${s.id.slice(0, 6)}`;
    await call("/submissions", who, s); created.set(s.id, who);
    for (let i = 0; i < votes; i++) await call(`/submissions/${s.id}/vote`, `${who}-up-${i}`, { dir: 1 });
    await page.waitForFunction((id) => window.exit12n.tools.submissions().some((p) => p.id === id), s.id, { timeout: 30_000 });
    return s.id;
  };
  const place = async (x, y) => {
    const id = await page.evaluate(async ({ x, y }) => {
      const { tools, grid } = window.exit12n;
      tools.select(null); tools.setMode("place"); await tools.setStyle({ typeId: "add-bench" });
      const { lat, lon } = grid.local.toLatLon(x, y);
      return (await tools.placeDot({ lat, lon })).id;
    }, { x, y });
    created.set(id, me);
    return id;
  };
  const strip = () => page.evaluate(() => {
    const boxes = [...document.querySelectorAll("#suggest-slot .strip-suggest")];
    const s = window.exit12n.state.suggestion;
    return { boxes: boxes.length, ties: boxes.map((b) => b.style.getPropertyValue("--tie").trim().toLowerCase()), rule: boxes.map((b) => getComputedStyle(b).borderLeftWidth), link: !!document.getElementById("suggest-link"), down: !!document.getElementById("suggest-downvote"),
      offer: s ? { mine: s.mineId, target: s.targetId } : null, text: boxes.map((b) => b.innerText.split("\n")[0]).join(" | "), scrollW: document.documentElement.scrollWidth, w: innerWidth };
  });
  const tag = (s) => `${kind}-${s}`;
  const t1 = await seed(-98, -104), t2 = await seed(-98, -55);
  let m1 = null, m2 = null;
  await step(`${kind}: Tie`, async () => {
    m1 = await place(-97.1, -104);
    await need(page, "the offer", (id) => window.exit12n.state.suggestion?.mineId === id && !!document.getElementById("suggestions-2"), m1);
    const s = await strip();
    const ok = s.boxes === 2 && s.ties[0] === TIES[0].toLowerCase() && s.ties[1] === TIES[1] && s.ties[0] !== s.ties[1] && s.rule.every((r) => r === "3px") && s.offer.target === t1 && s.link && s.down && s.scrollW <= s.w;
    say(`${kind}: Tie`, ok, `two boxes, rules ${s.ties.join(" and ")}, offer on the first proposal`, JSON.stringify(s));
    await shot(page, tag("1-pair-with-ties"));
  });
  await step(`${kind}: Replace`, async () => {
    m2 = await place(-97.1, -55);
    await need(page, "the new offer", (id) => window.exit12n.state.suggestion?.mineId === id && !!document.getElementById("suggestions-2"), m2);
    const s = await strip();
    say(`${kind}: Replace`, s.boxes === 2 && s.offer.target === t2 && s.offer.mine === m2 && s.ties[0] === TIES[0].toLowerCase(), "the second bench's pair took the first's place: one offer, about the second proposal", JSON.stringify(s));
    await shot(page, tag("2-replaced"));
  });
  await step(`${kind}: Nothing near`, async () => {
    await place(-98, 20);
    await need(page, "the old offer gone", () => !window.exit12n.state.suggestion && !document.getElementById("suggest-link"), null);
    const s = await strip();
    say(`${kind}: Nothing near`, !s.offer && !s.link && !s.down, "a bench away from everything leaves no nearby offer behind", JSON.stringify(s));
    await shot(page, tag("3-nothing-near"));
  });
  await step(`${kind}: No backlog`, async () => {
    const a = await seed(-60, -104), b = await seed(-52, -104);
    const m = await place(-57, -104);
    await need(page, "the offer", (id) => window.exit12n.state.suggestion?.mineId === id, m);
    const first = await strip();
    for (let i = 0; i < 6 && await page.evaluate(() => !!document.getElementById("suggest-close")); i++) { await page.evaluate(() => document.getElementById("suggest-close")?.click()); await page.waitForTimeout(300); }
    await page.waitForTimeout(800);
    const s = await strip();
    say(`${kind}: No backlog`, [a, b].includes(first.offer?.target) && !s.link && !s.down && !s.offer, "two proposals near: one pair, and after both X the other proposal is not offered", JSON.stringify({ first, s }));
    await shot(page, tag("4-no-backlog"));
  });
  await ctx.close();
  for (const [id, voter] of [...created]) { await call(`/submissions/${id}`, voter, null, "DELETE").catch((e) => console.log(`could not delete ${id}: ${firstLine(e)}`)); created.delete(id); }
}
try {
  if (/:5112\b/.test(api ?? "")) throw new Error(`the page calls the shared API (${api})`);
  await run("desk");
  await run("phone");
} catch (e) { say("Run", false, "", firstLine(e)); }
finally {
  for (const [id, voter] of created) await call(`/submissions/${id}`, voter, null, "DELETE").catch(() => undefined);
  await browser.close();
}
say("Console", errors.length === 0, "no page errors", errors.slice(0, 3).join(" | "));
const failed = [...verdicts].filter(([, ok]) => !ok).map(([n]) => n);
console.log(failed.length ? `FAILED: ${failed.join(", ")}` : "ALL PASS");
process.exit(failed.length ? 1 : 0);
