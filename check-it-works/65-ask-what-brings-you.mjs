// Check 65: the first visit's question, "What brings you to the old Exit 12N ramp?" (Eric's workshop answer 54, 2026-11-24),
// on the real page, as a new visitor:
//   The question   it comes up by itself once the map is in: the place's own words, the helper line, nine choices, Skip for now
//   Several        two choices pressed (more than one at once), Continue: the plate goes, the answer is kept on this device
//                  and on the API under this visitor's id (GET /api/groups)
//   Add first      the Add menu's first level now starts with the people of the groups picked (a desk opens the first)
//   Asked once     a reload does not ask again
//   Changed later  the account view's "What brings you" row says the answer; it opens the plate, one choice swapped, Save:
//                  the row, the API and Add's first level follow
//   Skip           a second new visitor skips: filed as Didn't say (an empty list) on the API, and the row says so
//   No page errors
// `--phone`: 390 × 844 with touch (dpr 1); else 1280 × 800. `--riverside`: the page names Riverside Park. Needs its own API.
//   lockf -k -t 3600 /tmp/exit12n-headless.lock node check-it-works/65-ask-what-brings-you.mjs --url … --api … [--phone] [--riverside]
import { chromium } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const phone = flag("--phone"), riverside = flag("--riverside");
const url = new URL(opt("--url", "http://localhost:5173/"));
const api = opt("--api", null);
if (!api || !/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(api)) { console.error("pass --api: your own local scratch API"); process.exit(2); }
const shotDir = opt("--shots", "shots/65");
mkdirSync(shotDir, { recursive: true });
const name = `onboarding-${riverside ? "riverside" : "exit12n"}-${phone ? "phone" : "desk"}`;
const t0 = Date.now();
const log = (m) => console.log(`[${new Date().toTimeString().slice(0, 8)} +${((Date.now() - t0) / 1000).toFixed(0)} s] ${m}`);
const shoot = (page, what) => page.screenshot({ path: join(shotDir, `${name}-${what}.png`), timeout: 60_000 }).then(() => log(`screenshot ${name}-${what}.png`), (e) => log(`screenshot ${what} skipped: ${String(e.message).split("\n")[0]}`));
const verdicts = [];
const say = (what, ok, detail) => { verdicts.push(ok); console.log(`${what}: ${ok ? "PASS" : "FAIL"} (${detail})`); };
async function step(what, fn) { try { await fn(); } catch (e) { say(what, false, `stopped: ${String(e?.message ?? e).split("\n")[0].slice(0, 300)}`); } }

const here = new URL("..", import.meta.url);
const words = JSON.parse(readFileSync(new URL("40-vote-on-proposals/what-brings-you.json", here)));
const library = JSON.parse(readFileSync(new URL("40-vote-on-proposals/personas.json", here)));
const site = riverside ? null : JSON.parse(readFileSync(new URL("40-vote-on-proposals/personas-exit12n.json", here)));
const has = new Set(site ? site.personas.filter((p) => p.applies).map((p) => p.id) : library.personas.map((p) => p.id));
const sensitive = new Set(library.personas.filter((p) => p.sensitive).map((p) => p.id));
/** The persona a type row stands for at this site (13's rule), or a person row's own. */
const personaOfRow = (r) => r.key.startsWith("p:") ? r.key.slice(2) : (library.kinds[r.type]?.personas ?? []).find((id) => has.has(id) && !sensitive.has(id)) ?? "walker";
const personasOf = (groups) => words.groups.filter((g) => groups.includes(g.id)).flatMap((g) => g.personas);
// two groups whose people this site's menu has, and the one swapped in later
const inOrder = (ids) => words.groups.filter((g) => ids.includes(g.id)).map((g) => g.id);   // the page keeps the groups' order
const PICK = inOrder(riverside ? ["river-and-green", "sit"] : ["bike", "sit"]);
const SWAP = { out: riverside ? "river-and-green" : "bike", in: "walk" };
const place = riverside ? "Riverside Park" : "the old Exit 12N ramp";

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl", "--disable-gpu-sandbox"] });
const errors = [];
const groupsOnApi = async () => (await (await fetch(`${api.replace(/\/$/, "")}/groups`)).json()).groups;
async function newVisitor() {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, deviceScaleFactor: 1, hasTouch: phone, isMobile: phone });
  const page = await context.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.camera-tip.dismissed", "1"); } catch { /* storage off */ } });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  await page.goto(url.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 240_000 });
  await page.waitForFunction(() => window.exit12n?.state.phase === "ready", null, { timeout: 120_000 }).catch(() => {});
  return { context, page, press: (sel) => (phone ? page.locator(sel).first().tap() : page.locator(sel).first().click()) };
}
const plate = (page) => page.evaluate(() => {
  const p = document.getElementById("wby-plate");
  return p ? { shown: !p.hidden && p.getBoundingClientRect().height > 0, title: p.querySelector("h2")?.textContent ?? "", hint: p.querySelector("#wby-hint")?.textContent ?? "",
    choices: [...p.querySelectorAll(".wby-choice")].map((b) => ({ group: b.dataset.group, text: b.textContent, pressed: b.getAttribute("aria-pressed") === "true", h: b.getBoundingClientRect().height })),
    skip: p.querySelector("#wby-skip")?.textContent ?? "", fits: p.getBoundingClientRect().top >= 0 && p.getBoundingClientRect().bottom <= innerHeight } : null;
});
const kept = (page) => page.evaluate((k) => localStorage.getItem(k), `exit12n.what-brings-you.${riverside ? "riverside-85-120" : "exit12n"}`);
const myIds = (page) => page.evaluate(() => [window.exit12n?.people?.myId].filter(Boolean));
async function firstLevel(page, press) {
  await press("#tool-add");
  await page.waitForFunction(() => !document.getElementById("presets")?.hidden, null, { timeout: 15_000 });
  await page.waitForTimeout(400);
  const rows = await page.evaluate(() => [...document.querySelectorAll("#preset-list .row")].filter((r) => r.getAttribute("aria-level") === "1" && !r.closest(".kids") && (r.closest(".col")?.dataset.col ?? "1") === "1")
    .map((r) => ({ key: r.dataset.key ?? "", type: r.dataset.type ?? null, text: (r.querySelector(".name")?.innerText ?? "").trim(), open: r.classList.contains("open") })));
  return rows;
}
const closeMenu = async (page) => { await page.keyboard.press("Escape"); await page.waitForTimeout(200); };
const openAccount = async (page, press) => {
  await press("#bar-account-button");
  await page.waitForSelector("#account-groups", { state: "visible", timeout: 15_000 });
  return (await page.locator("#account-groups").innerText()).replace(/\s+/g, " ").trim();
};

try {
  const { context, page, press } = await newVisitor();
  log("page ready (a new visitor)");
  await step("The question", async () => {
    await page.waitForFunction(() => { const p = document.getElementById("wby-plate"); return p && !p.hidden; }, null, { timeout: 30_000 });
    const p = await plate(page);
    await shoot(page, "question");
    say("The question", p.shown && p.title === `What brings you to ${place}?` && p.hint === words.helper && p.choices.length === 9 && p.choices.every((c, i) => c.text === words.groups[i].label && !c.pressed)
      && p.skip === "Skip for now" && p.fits && p.choices.every((c) => c.h >= 44),
      `"${p.title}" / "${p.hint}" / ${p.choices.length} choices, none pressed, each ${Math.min(...p.choices.map((c) => c.h)).toFixed(0)} px or more / "${p.skip}" / on screen: ${p.fits}`);
  });
  await step("Several", async () => {
    for (const g of PICK) await press(`#wby-plate .wby-choice[data-group="${g}"]`);
    const p = await plate(page);
    await shoot(page, "several");
    await press("#wby-continue");
    await page.waitForFunction(() => document.getElementById("wby-plate")?.hidden, null, { timeout: 5_000 });
    await page.waitForTimeout(800);
    const local = JSON.parse(await kept(page) ?? "null"), onApi = await groupsOnApi(), ids = await myIds(page);
    const mine = ids.map((id) => onApi[id]).find(Boolean);
    say("Several", p.choices.filter((c) => c.pressed).map((c) => c.group).join() === PICK.join() && JSON.stringify(local) === JSON.stringify(words.groups.filter((g) => PICK.includes(g.id)).map((g) => g.id)) && JSON.stringify(mine) === JSON.stringify(local),
      `pressed ${p.choices.filter((c) => c.pressed).map((c) => c.group).join(", ")}; kept here ${JSON.stringify(local)}; on the API under this visitor ${JSON.stringify(mine)}`);
  });
  await step("Add first", async () => {
    const rows = await firstLevel(page, press);
    await shoot(page, "add-first-level");
    const lead = personasOf(PICK), first = personaOfRow(rows[0]);
    const opened = rows.find((r) => r.open);
    say("Add first", lead.includes(first) && (phone || riverside || !opened || lead.includes(personaOfRow(opened))),
      `the first row is ${rows[0].text} (${first}), one of the picked groups' people; ${opened ? `open: ${opened.text}` : "none open"}; first five: ${rows.slice(0, 5).map((r) => r.text).join(" | ")}`);
    await closeMenu(page);
  });
  await step("Asked once", async () => {
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => window.exit12n?.state.terrainLoaded, null, { timeout: 240_000 });
    await page.waitForTimeout(2500);
    const p = await plate(page);
    say("Asked once", !p?.shown, `after a reload the plate is ${p?.shown ? "up again" : "not asked"}`);
  });
  await step("Changed later", async () => {
    const before = await openAccount(page, press);
    await shoot(page, "account-row");
    await press("#account-groups");
    await page.waitForFunction(() => { const p = document.getElementById("wby-plate"); return p && !p.hidden; }, null, { timeout: 5_000 });
    const p0 = await plate(page);
    await press(`#wby-plate .wby-choice[data-group="${SWAP.out}"]`);
    await press(`#wby-plate .wby-choice[data-group="${SWAP.in}"]`);
    await shoot(page, "changed");
    await press("#wby-continue");
    await page.waitForFunction(() => document.getElementById("wby-plate")?.hidden, null, { timeout: 5_000 });
    await page.waitForTimeout(800);
    const after = (await page.locator("#account-groups").innerText()).replace(/\s+/g, " ").trim();
    const now = words.groups.filter((g) => g.id === SWAP.in || (PICK.includes(g.id) && g.id !== SWAP.out)).map((g) => g.id);
    const onApi = await groupsOnApi(), ids = await myIds(page), mine = ids.map((id) => onApi[id]).find(Boolean);
    await closeMenu(page);
    const rows = await firstLevel(page, press);
    await shoot(page, "add-after-change");
    const lead = personasOf(now);
    say("Changed later", p0.choices.filter((c) => c.pressed).map((c) => c.group).join() === PICK.join() && p0.skip === "Cancel" && JSON.stringify(mine) === JSON.stringify(now)
      && after.includes(words.groups.find((g) => g.id === SWAP.in).label) && !after.includes(words.groups.find((g) => g.id === SWAP.out).label) && lead.includes(personaOfRow(rows[0])),
      `row before "${before}", after "${after}"; the plate opened with ${p0.choices.filter((c) => c.pressed).map((c) => c.group).join(", ")} pressed and "${p0.skip}"; API ${JSON.stringify(mine)}; Add starts with ${rows[0].text}`);
    await closeMenu(page);
  });
  await context.close();

  const second = await newVisitor();
  log("page ready (a second new visitor)");
  await step("Skip", async () => {
    const { page: p2, press: press2 } = second;
    await p2.waitForFunction(() => { const p = document.getElementById("wby-plate"); return p && !p.hidden; }, null, { timeout: 30_000 });
    await press2("#wby-skip");
    await p2.waitForFunction(() => document.getElementById("wby-plate")?.hidden, null, { timeout: 5_000 });
    await p2.waitForTimeout(800);
    const local = await kept(p2), onApi = await groupsOnApi(), ids = await myIds(p2), mine = ids.map((id) => onApi[id]).find((v) => v !== undefined);
    const row = await openAccount(p2, press2);
    await shoot(p2, "skipped");
    say("Skip", local === "[]" && Array.isArray(mine) && mine.length === 0 && row.includes("Didn't say"), `kept here ${local}; on the API ${JSON.stringify(mine)}; the account row "${row}"`);
  });
  await second.context.close();
} catch (e) {
  say("Onboarding", false, `stopped: ${String(e?.message ?? e).split("\n")[0]}`);
} finally {
  say("No page errors", !errors.length, errors.slice(0, 3).join(" || ") || "none");
  await browser.close();
}
const failed = verdicts.filter((v) => !v).length;
console.log(failed ? `${failed} of ${verdicts.length} failed` : `all ${verdicts.length} passed`);
process.exit(failed ? 1 : 0);
