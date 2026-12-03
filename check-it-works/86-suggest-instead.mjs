// node check-it-works/86-suggest-instead.mjs --url http://127.0.0.1:<vite>/ [--api <own votes API>] [--shots dir] [--gl swiftshader|metal]
// A placement near another's object (Eric, 11/21: "I never get a suggestion to link a vote"; "two suggestion boxes: one to downvote the
// thing I placed it on top of, another to link what I just placed to it"), at 1280 px and 390 px (an iPhone 13):
//   Another voter's bench, with two votes behind it, stands on the map. I place a bench touching it:
//   Suggestion: the strip directly under the bar (one strip, as wide as the bar) shows TWO boxes, one under the other, each with its
//     own X: "Link your vote to the nearby proposal" (button "Link my vote") and "Downvote the nearby proposal" (button "Downvote
//     it"), each with "Someone proposed a bench …" on a quiet second line; both fit above the panel's sheet; the app holds the
//     suggestion (mine and the target) and the map paints the other bench's dotted outline. My phase is one higher.
//   Downvote: casts my − on the other bench, selects it alone and opens it in the panel; mine keeps its +, my turn stays.
//   Undo: Ctrl+Z takes my − off the other bench.
//   Link: accepting takes my separate + off the new bench in the one write that makes the linked proposal (my vote on both, the new
//     bench never without support: it persists as 0 + 1 linked), leaves my turn, selects both and opens the linked view; Ctrl+Z brings my + back.
//   Keep: placing another touching it and closing both boxes ("Keep mine", the X of each) clears the strip and leaves my bench with its + (phase +1 once more).
//   No horizontal scroll at either width.
// The benches go to the page's own API (or --api) under voters of their own and are deleted in a `finally`. Refuses the
// shared API (:5112). Run it under the machine-wide lock:
//   lockf -k -t 1200 /tmp/exit12n-headless.lock node check-it-works/86-suggest-instead.mjs --url … --api …
import { chromium, devices } from "playwright";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const shots = opt("--shots", "shots/86-suggest-instead");
mkdirSync(shots, { recursive: true });
const base = new URL(opt("--url", "http://localhost:5173/"));
base.searchParams.set("name", "Suggest Checker");
base.searchParams.set("tip", "0");
let api = opt("--api", null);
if (/:5112\b/.test(api ?? base.toString()) && !args.includes("--allow-shared")) { console.error("Refusing the shared API (:5112): pass --api to your own, or --allow-shared"); process.exit(2); }
const gl = opt("--gl", "swiftshader");
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];
const browser = await chromium.launch({ headless: true, args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
async function step(name, fn) { try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; } }

const owner = `check86-${Math.random().toString(36).slice(2)}`;
const created = new Map(); // id -> the voter id that made it (for the clean-up)
const call = (path, voter, body, method = "POST") => fetch(`${api}${path}`, { method, headers: { "Content-Type": "application/json", "X-Voter-Id": voter }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => { if (!r.ok) throw new Error(`${method} ${path} ${r.status}`); return r.status === 204 ? null : r.json(); });
const need = (p, what, fn, arg, ms = 15_000) => p.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => { throw new Error(`${what}: not within ${ms / 1000} s`); });
const shot = (p, name) => p.screenshot({ path: `${shots}/${name}.png`, timeout: 60_000 }).catch((e) => console.log(`screenshot ${name} skipped: ${firstLine(e)}`));
const settled = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 150)))));

async function run(kind) {
  const phone = kind === "phone";
  const ctx = await browser.newContext(phone ? { ...devices["iPhone 13"], deviceScaleFactor: 1 } : { viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } });
  // the Sign in view (it opens by itself on every signed-out load where accounts are on; check 89 reads it) is closed the once, as it appears
  await ctx.addInitScript(() => { let put = false; new MutationObserver(() => { if (!put && document.getElementById("rail")?.dataset.view === "sign-in") { put = true; document.getElementById("panel-close")?.click(); } }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-view"] }); });
  const page = await ctx.newPage();
  page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !m.text().includes("ERR_CONNECTION_RESET")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  await page.goto(base.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => window.exit12n?.state?.phase === "ready" && !!window.exit12n.visits && !!document.getElementById("rail")?.dataset.panel, null, { timeout: 240_000 });
  const me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
  const tag = (s) => `${kind}-${s}`;

  // another voter's bench with two votes behind it, in the first view's reach
  const target = await page.evaluate(async () => {
    const r = (v) => Math.round(v * 100) / 100;
    const { lat, lon } = window.exit12n.grid.local.toLatLon(-98, -104);
    const h = r(await window.exit12n.sampleHeight(lat, lon));
    return { id: crypto.randomUUID(), kind: "point", typeId: "add-bench", widthM: 1.8, lengthM: 0.6, shape: "square", rotationDeg: 0, color: "#8a6d3b", coords: [[-98, -104, h]] };
  });
  const seller = `${owner}-${kind}-seller`;
  await call("/submissions", seller, target); created.set(target.id, seller);
  for (let i = 0; i < 2; i++) await call(`/submissions/${target.id}/vote`, `${owner}-${kind}-up-${i}`, { dir: 1 });
  await page.waitForFunction((id) => window.exit12n.tools.submissions().some((s) => s.id === id), target.id, { timeout: 30_000 });
  const myPhase = async () => (await call("/me", me, null, "GET")).phase;
  const mine = async (id) => (await call("/submissions", me, null, "GET")).find((s) => s.id === id);
  const placeBeside = async (dx) => page.evaluate(async ({ dx }) => {
    const { tools, grid } = window.exit12n;
    tools.select(null);
    tools.setMode("place");
    await tools.setStyle({ typeId: "add-bench" });
    const { lat, lon } = grid.local.toLatLon(-98 + dx, -104);
    const s = await tools.placeDot({ lat, lon });
    return s.id;
  }, { dx });
  const slot = () => page.evaluate(() => {
    const el = document.getElementById("suggestions"), all = [...document.querySelectorAll("#suggest-slot .strip-suggest")].map((e) => e.innerText).join("\n"), strip = document.getElementById("notice-strip"), bar = document.getElementById("toolbar");
    const r = el?.getBoundingClientRect(), sb = strip?.getBoundingClientRect(), bb = bar.getBoundingClientRect(), rail = document.getElementById("rail").getBoundingClientRect();
    const s = window.exit12n.state.suggestion;
    return { shown: !!el && !!strip && !strip.hidden && r.width > 0, text: all || (el?.innerText ?? ""), right: r?.right, bottom: r?.bottom, top: r?.top, left: r?.left, stripTop: sb?.top, stripLeft: sb?.left, stripWidth: sb?.width, stripBottom: sb?.bottom, barBottom: bb.bottom, barLeft: bb.left, barWidth: bb.width,
      railTop: rail.top, railBottom: rail.bottom, railLeft: rail.left, railShown: !document.getElementById("rail").dataset.closed,
      nearby: !!document.getElementById("suggest-downvote") || !!document.getElementById("suggest-link"), take: !!document.getElementById("suggest-downvote"), link: !!document.getElementById("suggest-link"), close: !!document.getElementById("suggest-close"), inRail: !!document.getElementById("rail").querySelector("#suggest-slot"),
      suggestion: s ? { mine: s.mineId, target: s.targetId } : null, boxes: document.querySelectorAll("#suggest-slot .strip-suggest").length, second: (() => { const e = document.getElementById("suggestions-2")?.getBoundingClientRect(); return e ? { top: e.top, bottom: e.bottom } : null; })(), scrollW: document.documentElement.scrollWidth, w: innerWidth };
  });
  // Keep mine: the X of the first answer, then the X of the next ("Link your vote to the nearby proposal"), then, for each other proposal
  // near mine (nearest first, one at a time: 2026-11-21), the X of its two answers: all closed, the offer is over
  const closeBoth = async () => { for (let i = 0; i < 12 && await page.evaluate(() => !!document.getElementById("suggest-close")); i++) { await page.evaluate(() => document.getElementById("suggest-close")?.click()); await page.waitForTimeout(250); } };
  const p0 = await myPhase();
  const innerHeightOf = () => page.viewportSize().height;
  let mineId = null;
  await step(`${kind}: Suggestion`, async () => {
    mineId = await placeBeside(0.9); created.set(mineId, me);
    await need(page, "the suggestion", () => !!window.exit12n.state.suggestion && !!document.getElementById("suggestions"), null, 20_000);
    const s = await slot();   // read first: a screenshot under software GL can outlast the suggestion's 12 s (it is taken last, below)
    const p1 = await myPhase();
    const words = /Someone proposed an? .* (right there|\d+ m away), with 3 votes for it\./.test(s.text);
    // the strip is directly under the bar, as wide as it, and not in the window (2026-11-21): the nearby proposal's answers
    // come one at a time, the first "Link your vote to the nearby proposal" with its button; its X closes it
    const answers = /Link your vote to the nearby proposal/.test(s.text) && /Link my vote/.test(s.text) && !/Downvote the nearby proposal/.test(s.text) && s.link && !s.take && s.nearby && s.close && !s.inRail;   // one box at a time (Eric, 12/2): the link first, the downvote once it is closed
    const placed = Math.abs(s.stripLeft - s.barLeft) < 1.5 && Math.abs(s.stripWidth - s.barWidth) < 1.5 && s.stripTop >= s.barBottom - 1 && s.stripTop - s.barBottom <= 12 && (!s.railShown || phone || s.railTop >= s.stripBottom - 0.5);
    const ok = s.shown && words && answers && s.suggestion?.target === target.id && s.suggestion?.mine === mineId && p1 === p0 + 1 && placed && s.scrollW <= s.w && s.boxes === 1 && !s.second && (!s.railShown || s.railTop >= s.bottom - 0.5);   // the offer is one box, never more (Eric, 12/2), and clear of the sheet
    say(`${kind}: Suggestion`, ok, `the strip under the bar says "${s.text.split("\n").find((l) => /nearby|Someone/.test(l)) ?? s.text.split("\n")[0]}" with its button and its X (Keep mine), as wide as the bar, my phase ${p0} to ${p1}`, JSON.stringify({ s, p0, p1 }));
  });

  await step(`${kind}: Downvote`, async () => {
    await page.evaluate(() => document.getElementById("suggest-close")?.click());   // close the link: the downvote is the one box now
    await need(page, "the downvote box", () => !!document.querySelector("#suggest-downvote"), null, 20_000);
    await page.evaluate(() => document.querySelector("#suggest-downvote").click());   // in the page: a loaded machine can spend the 12 s on a click's actionability waits
    await need(page, "the other bench selected", (id) => window.exit12n.state.selectedSubmissionId === id, target.id, 20_000);
    await settled(page);
    const [m, t, p2, s] = [await mine(mineId), await mine(target.id), await myPhase(), await slot()];
    const keeps = !!m && m.votes.some((v) => v.dir === 1 && (v.voterId === me || v.voterId === m.authorId));
    const down = !!t && t.votes.some((v) => v.dir === -1 && (v.voterId === me || v.voterId === m.authorId));
    const view = await page.evaluate(() => ({ view: document.getElementById("rail").dataset.view, selected: window.exit12n.state.selectedIds }));
    const ok = keeps && down && p2 === p0 + 1 && !s.nearby && !s.suggestion && view.view === "proposal" && view.selected.length === 1 && s.scrollW <= s.w;
    say(`${kind}: Downvote`, ok, `my − is on the other bench, mine keeps its +, phase ${p0 + 1} (unchanged), the other bench alone selected and open in the panel`, JSON.stringify({ keeps, down, p2, slotShown: s.shown, view }));
    await shot(page, tag("2-downvoted"));
  });

  await step(`${kind}: Undo`, async () => {
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(2500);
    const [m, t, p3] = [await mine(mineId), await mine(target.id), await myPhase()];
    const kept = !!m && m.votes.some((v) => v.dir === 1 && (v.voterId === me || v.voterId === m.authorId));
    const off = !!t && !t.votes.some((v) => v.voterId === me || v.voterId === m.authorId);
    say(`${kind}: Undo`, kept && off && p3 === p0 + 1, "Ctrl+Z took my − off the other bench, mine keeps its +, my phase unchanged", JSON.stringify({ kept, off, p3 }));
  });

  await step(`${kind}: Keep mine`, async () => {
    const second = await placeBeside(-0.9); created.set(second, me);
    await need(page, "the suggestion again", () => !!window.exit12n.state.suggestion && !!document.getElementById("suggestions"), null, 20_000);
    await closeBoth();
    await page.waitForTimeout(600);
    const [m, p4, s] = [await mine(second), await myPhase(), await slot()];
    const kept = !!m && m.votes.some((v) => v.dir === 1);
    const asksForTheSame = /Vote for /.test(s.text) && s.text.includes(target.name ?? "\u0000");
    say(`${kind}: Keep mine`, kept && !s.nearby && !s.suggestion && p4 === p0 + 2, `the nearby proposal's answers left the strip, my second bench keeps its +, phase ${p0 + 2} (+1 more, once)`, JSON.stringify({ kept, slotShown: s.shown, text: s.text.slice(0, 80), asksForTheSame, p4 }));
    await shot(page, tag("3-kept"));
  });

  // Link (Eric, 11/21: "it should suggest to link it to that proposal (which would unvote and instead create a linked proposal,
  // selecting the two objects, and opening that linked proposal)"): a bench placed beside the other's offers to link first; the link
  // takes my + off mine, makes the joint of the two with my votes on both, leaves my turn, selects both and opens the linked view; Undo brings it back
  await step(`${kind}: Link`, async () => {
    const linked = await placeBeside(0.6); created.set(linked, me);
    await need(page, "the offer to link", () => !!window.exit12n.state.suggestion && !!document.getElementById("suggest-link"), null, 20_000);
    const pBefore = await myPhase();
    await page.evaluate(() => document.getElementById("suggest-link").click());   // in the page: the 12 s must not go on a click's waits
    await need(page, "both selected", (ids) => { const s = window.exit12n.state.selectedIds ?? []; return s.length === 2 && ids.every((i) => s.includes(i)); }, [linked, target.id], 20_000);
    await need(page, "the linked view", () => document.getElementById("rail").dataset.view === "joint", null, 10_000);
    await settled(page);
    const [m, pAfter, s, joints] = [await mine(linked), await myPhase(), await slot(), await call("/joints", me, null, "GET")];
    const view = await page.evaluate(() => ({ view: document.getElementById("rail").dataset.view, selected: window.exit12n.state.selectedIds }));
    const withdrawn = !!m && !m.votes.some((v) => v.dir === 1 && (v.voterId === me || v.voterId === m.authorId));
    const joint = joints.find((j) => j.members.includes(linked) && j.members.includes(target.id));
    const mineLinked = !!joint && [linked, target.id].every((id) => joint.votes.some((v) => v.submissionId === id && (v.voterId === me || v.voterId === m.authorId)));
    const standing = !!m && (m.conditionalVotes ?? 0) === 1 && m.votes.length === 0;   // 0 direct + 1 linked: the placed object persists
    const railText = await page.evaluate(() => document.getElementById("rail").innerText);
    const reads = /1 linked/.test(railText);
    say(`${kind}: Link`, withdrawn && mineLinked && standing && reads && pAfter === pBefore && view.view === "joint" && view.selected.join() === [linked, target.id].join() && !s.nearby && !s.suggestion && s.scrollW <= s.w,
      "my separate + is off the new bench, the linked proposal holds my vote on both, my turn did not move, both are selected and the linked view is open", JSON.stringify({ withdrawn, mineLinked, standing, reads, pBefore, pAfter, view, nearby: s.nearby }));
    await shot(page, tag("5-linked"));
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(2500);
    const [m2, joints2, p4] = [await mine(linked), await call("/joints", me, null, "GET"), await myPhase()];
    const back = !!m2 && m2.votes.some((v) => v.dir === 1 && (v.voterId === me || v.voterId === m2.authorId));
    const gone = !(joints2.find((j) => j.members.includes(linked) && j.members.includes(target.id))?.votes ?? []).some((v) => v.voterId === me);
    say(`${kind}: Link, undone`, back && gone && p4 === pBefore, "Ctrl+Z put my + back on the new bench and took my votes off the linked proposal, my turn unchanged", JSON.stringify({ back, gone, p4, pBefore }));
  });

  // the picture of the suggestion, last: a third placement offers one again (my + is off the other bench since Undo), and the shot is the only thing waiting
  await step(`${kind}: Suggestion picture`, async () => {
    const third = await placeBeside(0.4); created.set(third, me);
    await need(page, "the suggestion", () => !!window.exit12n.state.suggestion && !!document.getElementById("suggestions"), null, 20_000);
    await shot(page, tag("1-suggestion"));
    await closeBoth();
  });

  // a row of More opens its view even with a suggestion up (the new bench is selected, so opening another view clears the selection and the suggestion with it: the empty selection must not close the panel on a phone)
  // (Mine is the person's view since 2026-11-21: the bar's person opens it, Sign in while signed out)
  const you = await page.evaluate(() => (window.exit12n.state.me?.signedIn ? "account" : "sign-in"));
  for (const [row, view, at] of [["bar-account-button", you, 0.8], ["top-button", "top", -0.4]]) {
    await step(`${kind}: With a suggestion up, More's ${row.replace("more-", "").replace("bar-account-button", "mine")} opens ${view}`, async () => {
      const bench = await placeBeside(at); created.set(bench, me);
      await need(page, "the suggestion", () => !!window.exit12n.state.suggestion && !!document.getElementById("suggestions"), null, 20_000);
      const up = await page.evaluate((r) => { const was = !!window.exit12n.state.suggestion; document.getElementById("layers-button").click(); document.getElementById(r).click(); return was; }, row);   // in the page: the 12 s must not go on a click's waits
      await page.waitForTimeout(1500);
      const f = await page.evaluate(() => ({ view: document.getElementById("rail").dataset.view, closed: !!document.getElementById("rail").dataset.closed, suggestion: !!window.exit12n.state.suggestion }));
      say(`${kind}: With a suggestion up, More's ${row.replace("more-", "").replace("bar-account-button", "mine")} opens ${view}`, up && f.view === view && !f.closed, `the panel is on ${view} after the tap`, JSON.stringify({ up, ...f }));
      await closeBoth();
    });
  }

  // Mine reads the live phase: after these placements its line says as many objects as the stored turn, not the start-up snapshot
  await step(`${kind}: Mine's line`, async () => {
    await page.evaluate(() => document.getElementById("bar-account-button").click());
    await need(page, "the person's view", () => ["account", "sign-in"].includes(document.getElementById("rail").dataset.view) && !!document.getElementById("mine-line"), null, 10_000);
    const r = await page.evaluate(() => { const n = window.exit12n.state.myPhase; return { phase: n, line: document.getElementById("mine-line").textContent, want: `${n === 1 ? "1 object" : `${n} objects`} placed · turn ${n}` }; });
    say(`${kind}: Mine's line`, r.phase > 1 && r.line === r.want, "Mine says the placements and the phase of the live state, not 'No objects placed · turn 0'", JSON.stringify(r));
    await shot(page, tag("4-mine-line"));
  });

  await step(`${kind}: No horizontal scroll`, async () => {
    const s = await slot();
    say(`${kind}: No horizontal scroll`, s.scrollW <= s.w, `${s.scrollW} px wide in ${s.w}`);
  });
  await ctx.close();
  // each width starts from a clean map: what this run made would be a candidate for the next
  for (const [id, voter] of [...created]) { await call(`/submissions/${id}`, voter, null, "DELETE").catch((e) => console.log(`could not delete ${id}: ${firstLine(e)}`)); created.delete(id); }
}

try {
  if (/:5112\b/.test(api ?? "")) throw new Error(`the page calls the shared API (${api})`);
  await run("desk");
  await run("phone");
} catch (e) { say("Run", false, "", firstLine(e)); }
finally {
  for (const [id, voter] of created) await call(`/submissions/${id}`, voter, null, "DELETE").catch((e) => console.log(`could not delete ${id}: ${firstLine(e)}`));
  await browser.close();
}
say("Console", errors.length === 0, "no page errors", errors.slice(0, 3).join(" | "));
const failed = [...verdicts].filter(([, ok]) => !ok).map(([n]) => n);
console.log(failed.length ? `FAILED: ${failed.join(", ")}` : "ALL PASS");
process.exit(failed.length ? 1 : 0);
