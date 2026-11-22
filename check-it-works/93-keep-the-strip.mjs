// node check-it-works/93-keep-the-strip.mjs --url http://127.0.0.1:<vite>/ [--shots dir] [--widths 390,1280]
// The strip directly under the bar (Eric, 2026-11-21: "the info panes (Connecting, signed in, etc.) should appear directly
// below the menu always, and pop the pane down. also so should tool tips suggesting actions ... dismissable ... 'move to
// XYZ' by default, or 'Vote on XYZ' with +/- as options if there's a proposal available in your phase"). At 1280 and 390 px,
// on an empty scratch stack with other voters' benches seeded near the first view:
//   Newcomer:   at turn 0 nothing is visible to vote on: no "Vote on" (a "Move to ..." or nothing), no panel row for it.
//   Vote:       after placing one object ("turn 1") the strip says "Vote on <name>" with + and −, as wide as the bar and
//               directly under it, with no pane open or with one.
//   Notices:    a notice shown while the suggestion is up stands above it in the same strip; the strip grows by its height
//               and the window's top follows (no overlap); two notices stand newest first; the map does not move.
//   Press:      + casts my + (the vote path of the proposal's own buttons) and the next suggestion takes its place; − casts a −.
//   Close:      the X closes the suggestion for the session (also after a reload); the next one may come.
// Refuses anything but a scratch stack. Run it under the machine-wide lock:
//   lockf -k -t 1800 /tmp/exit12n-headless.lock node --import ./check-it-works/03-use-the-gpu.mjs check-it-works/93-keep-the-strip.mjs --url …
import { chromium, devices } from "playwright";
import { mkdirSync } from "node:fs";

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const url = arg("url", "http://localhost:5173/"), out = arg("shots", "shots/93-keep-the-strip"), widths = arg("widths", "1280,390").split(",").map(Number);
mkdirSync(out, { recursive: true });
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url) || /:5112\b|:5173\b/.test(url)) { console.error("93-keep-the-strip places proposals and wants a scratch stack on this machine (not :5173 or :5112)"); process.exit(2); }
const origin = new URL(url).origin;
{ const have = await fetch(`${origin}/api/submissions`).then((r) => r.json()).catch(() => null); if (!Array.isArray(have) || have.length) { console.error("93-keep-the-strip wants an empty map"); process.exit(2); } }
const verdicts = [];
const say = (ok, what, detail = "") => { verdicts.push({ ok, what, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail ? `  (${detail})` : ""}`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
const call = (path, voter, body, method = "POST") => fetch(`${origin}/api${path}`, { method, headers: { "Content-Type": "application/json", "X-Voter-Id": voter }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => { if (!r.ok) throw new Error(`${method} ${path} ${r.status}`); return r.status === 204 ? null : r.json(); });
const owner = `check93-${Math.random().toString(36).slice(2)}`;
const created = new Map();

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
console.log(`${new Date().toISOString()} 93-keep-the-strip started`);

/** What the strip, the bar, the window and the map are, in px. */
const read = (page) => page.evaluate(() => {
  const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height } : null; };
  const strip = document.getElementById("notice-strip"), rail = document.getElementById("rail");
  const rows = [...document.querySelectorAll("#strip-notices > *")].filter((e) => !e.hidden).sort((a, b) => Number(a.style.order) - Number(b.style.order)).map((e) => ({ id: e.id, text: e.textContent.trim(), lines: (() => { /* the text's own lines (a row has a 32 px minimum for its Undo button since 2026-11-21): the distinct tops of the text nodes' boxes */ const tops = new Set(); const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { if (!n.textContent.trim()) continue; const r = document.createRange(); r.selectNodeContents(n); for (const q of r.getClientRects()) if (q.width > 0) tops.add(Math.round(q.top / 4)); } return tops.size; })(), h: e.getBoundingClientRect().height, box: box(e) }));
  const sug = document.getElementById("suggestions");
  return {
    strip: strip && !strip.hidden ? box(strip) : null, bar: box(document.getElementById("toolbar")), rail: rail && !rail.dataset.closed ? box(rail) : null, canvas: box(document.querySelector("#scene canvas")),
    rows, windowsTop: getComputedStyle(document.documentElement).getPropertyValue("--windows-top"),
    suggestion: sug ? { text: sug.querySelector("#suggest-words")?.textContent ?? "", count: sug.querySelector("#suggest-count")?.textContent ?? "", plus: !!sug.querySelector("#suggest-plus"), minus: !!sug.querySelector("#suggest-minus"), go: !!sug.querySelector("#suggest-go"), close: !!sug.querySelector("#suggest-close"), open: !!sug.querySelector("#suggest-open"), sizes: [...sug.querySelectorAll("button")].map((b) => [b.id, Math.round(b.getBoundingClientRect().width), Math.round(b.getBoundingClientRect().height)]), barSquare: Math.round(document.getElementById("layers-button")?.getBoundingClientRect().height ?? 0), buttonsLeft: (() => { const w = sug.querySelector("#suggest-words")?.getBoundingClientRect(), m = sug.querySelector("#suggest-minus")?.getBoundingClientRect(); return !!w && !!m && Math.abs(m.left - w.left) < 2; })(), closeAtTop: (() => { const c = sug.querySelector("#suggest-close")?.getBoundingClientRect(), l = sug.querySelector("#suggest-label")?.getBoundingClientRect(), b = sug.getBoundingClientRect(); return !!c && !!l && c.top < l.bottom && b.right - c.right < 16; })(), words: (() => { const e = sug.querySelector("#suggest-words"); const r = e?.getBoundingClientRect(); return r ? { w: r.width, whole: e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 1, visible: getComputedStyle(e).visibility !== "hidden" && !!e.textContent.trim() } : null; })(), box: box(sug), w: innerWidth } : null,
    view: rail?.dataset.view ?? null, scrollW: document.documentElement.scrollWidth, w: innerWidth, h: innerHeight,
  };
});
/** Every box of the strip's rows and of its suggestion, pairwise: none touches another (Eric, 2026-11-21: "the Failed to fetch message got blended onto the tool tip modal. Instead it should have moved it down"). */
const stacked = (r) => { const boxes = [...r.rows.map((x) => [x.id, x.box]), ["suggestion", r.suggestion?.box ?? null]].filter(([, b]) => b); const bad = []; for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (!clear(boxes[i][1], boxes[j][1])) bad.push(`${boxes[i][0]} x ${boxes[j][0]}`); return { bad, count: boxes.length }; };
/** The px between the notices' box (the last row's foot, plus the box's border) and the suggestion's top. */
const document_gap = (r) => { const last = r.rows.map((x) => x.box?.b ?? 0).sort((a, b) => b - a)[0]; return r.suggestion?.box && last ? Math.round(r.suggestion.box.t - last) - 2 : null; };
const clear = (a, b) => !a || !b || a.b <= b.t + 0.5 || b.b <= a.t + 0.5 || a.r <= b.l + 0.5 || b.r <= a.l + 0.5;
const settled = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 250)))));
const shot = (p, name) => p.screenshot({ path: `${out}/${name}.png`, timeout: 60_000 }).catch((e) => console.log(`screenshot ${name} skipped: ${firstLine(e)}`));
const until = (p, what, fn, arg, ms = 20_000) => p.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => { throw new Error(`${what}: not within ${ms / 1000} s`); });

for (const w of widths) {
  const phone = w <= 900, kind = phone ? "phone" : "desk";
  try {
    // other voters' benches near the first view: a tree and a bench with votes behind them, all placed in their voters' turn 0
    const seeds = [{ at: [-98, -104], type: "add-bench", ups: 3 }, { at: [-110, -96], type: "add-bench", ups: 1 }, { at: [-90, -112], type: "add-bench", ups: 0 }];
    const ctx = await browser.newContext(phone ? { viewport: { width: w, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, userAgent: devices["iPhone 15"].userAgent } : { viewport: { width: w, height: 800 }, deviceScaleFactor: 1 });
    await ctx.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => { if (m.type() === "error" && !/favicon|ERR_CONNECTION_RESET/.test(m.text())) errors.push(m.text().slice(0, 200)); });
    const q = (extra = "") => `${url}${url.includes("?") ? "&" : "?"}name=Strip&tip=0${extra}`;
    await page.goto(q(), { waitUntil: "load" });
    await until(page, "the app", () => window.exit12n?.state?.phase === "ready" && !!window.exit12n.visits && !!document.getElementById("rail")?.dataset.panel, null, 240_000);
    const me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
    const geometry = await page.evaluate(async (seeds) => {
      const r = (v) => Math.round(v * 100) / 100;
      return Promise.all(seeds.map(async (s) => { const { lat, lon } = window.exit12n.grid.local.toLatLon(s.at[0], s.at[1]); const h = r(await window.exit12n.sampleHeight(lat, lon)); return { id: crypto.randomUUID(), kind: "point", typeId: s.type, widthM: 1.8, lengthM: 0.6, shape: "square", rotationDeg: 0, color: "#8a6d3b", coords: [[s.at[0], s.at[1], h]] }; }));
    }, seeds);
    // the page loaded before the seeds: a newcomer in turn 0 (they are not in view of anyone's turn 0)
    await settled(page);
    const t0 = await read(page);
    say(!t0.suggestion || /^Move to /.test(t0.suggestion.text), `${kind}: a newcomer at turn 0 is not asked to vote (nothing is visible to them)`, JSON.stringify({ suggestion: t0.suggestion?.text ?? null, view: t0.view }));
    say(t0.scrollW <= t0.w, `${kind}: no horizontal scroll at turn 0`);
    await shot(page, `${kind}-1-turn0`);

    // the seeds, by voters of their own
    for (let i = 0; i < seeds.length; i++) {
      const seller = `${owner}-${kind}-seller${i}`;
      await call("/submissions", seller, geometry[i]); created.set(geometry[i].id, seller);
      for (let u = 0; u < seeds[i].ups; u++) await call(`/submissions/${geometry[i].id}/vote`, `${owner}-${kind}-up-${i}-${u}`, { dir: 1 });
    }
    await until(page, "the seeds", (ids) => ids.every((id) => window.exit12n.tools.submissions().some((s) => s.id === id)), geometry.map((g) => g.id), 30_000);

    // one object of mine, away from theirs: turn 1, and the others' turn-0 placements are visible to me
    const mineId = await page.evaluate(async () => {
      const { tools, grid } = window.exit12n; tools.select(null); tools.setMode("place"); await tools.setStyle({ typeId: "add-bench" });
      const { lat, lon } = grid.local.toLatLon(-60, -80); return (await tools.placeDot({ lat, lon })).id;
    });
    created.set(mineId, me);
    // the API names a vote by its voter's storage identity (a hash of the device id), which is the author id of my own proposal
    const meKey = (await call("/submissions", me, null, "GET")).find((s) => s.id === mineId)?.authorId;
    const isMe = (v) => v.voterId === me || v.voterId === meKey;
    await until(page, "a suggestion to vote", () => !!document.getElementById("suggest-plus"), null, 30_000);
    await settled(page);
    const v1 = await read(page);
    const bar = v1.bar, strip = v1.strip, sug = v1.suggestion;
    say(!!sug && /^Vote on /.test(sug.text) && sug.plus && sug.minus && sug.close && !sug.go, `${kind}: after one placement the strip says "${sug?.text}" with + and − and an X`, JSON.stringify(sug && { ...sug, box: undefined }));
    say(!!sug?.words && sug.words.w > 40 && sug.words.visible && sug.words.whole, `${kind}: the suggestion's words have a width (${Math.round(sug?.words?.w ?? 0)} px) and show`, JSON.stringify(sug?.words));
    say(!!sug?.open, `${kind}: a vote suggestion has an Open proposal button`);
    say(!!sug && sug.sizes.every(([, w, h]) => h === sug.barSquare && w >= sug.barSquare - 1), `${kind}: every button of the suggestion is the bar's ${sug?.barSquare} px high`, JSON.stringify(sug?.sizes));
    say(!!sug?.buttonsLeft, `${kind}: the buttons start at the words' left edge, at the bottom left`);
    say(!!sug?.closeAtTop, `${kind}: the X is at the top right, on the label's line`);
    const one = stacked(v1);
    say(one.bad.length === 0, `${kind}: with no notice the suggestion is the strip's one box`, JSON.stringify(one));
    say(!!strip && Math.abs(strip.l - bar.l) < 1.5 && Math.abs(strip.w - bar.w) < 1.5 && strip.t >= bar.b - 1 && strip.t - bar.b <= 12, `${kind}: the strip is as wide as the bar and directly under it`, JSON.stringify({ bar: [bar.l, bar.b, bar.w], strip: strip && [strip.l, strip.t, strip.w] }));
    // since 2026-11-21 (Eric: the strip looks like a proposal's card) the suggestion is its label, its words on their own line, and the vote row under them
    say(!!sug?.box && sug.box.h <= 120 && v1.scrollW <= v1.w, `${kind}: the suggestion is a small card, its label, its words and the vote row (${sug?.box?.h} px high)`);
    say(clear(v1.rail, v1.strip) && clear(v1.strip, v1.bar), `${kind}: the window does not touch the strip`, JSON.stringify({ rail: v1.rail && [v1.rail.t, v1.rail.b], strip: v1.strip && [v1.strip.t, v1.strip.b] }));
    if (!phone && v1.rail) say(v1.rail.t >= v1.strip.b + 6 && v1.rail.t <= v1.strip.b + 12, `${kind}: the window starts under the strip, ${Math.round(v1.rail.t - v1.strip.b)} px below it`);
    await shot(page, `${kind}-2-vote`);

    // with the window closed, and with it open on another view: the suggestion is there on every view
    for (const view of ["menu", "sign-in", "top"]) {
      await page.evaluate((v) => { const open = window.exit12n.visits?.openView ?? null; void open; document.getElementById(v === "menu" ? "layers-button" : v === "sign-in" ? "bar-account-button" : "layers-button")?.click(); }, view);
      await page.waitForTimeout(400);
      const r = await read(page);
      say(!!r.suggestion && r.strip && clear(r.rail, r.strip), `${kind}: on the ${r.view ?? "closed"} view the suggestion stands in the strip and the window clears it`, JSON.stringify({ view: r.view, text: r.suggestion?.text }));
      if (r.view) await page.evaluate(() => document.getElementById("panel-close")?.click());
      await page.waitForTimeout(300);
    }

    // a notice while the suggestion is up: above it, in the same strip; the window's top follows; the map does not move
    const before = await read(page);
    await page.evaluate(() => window.exit12n.app.status("Signed in", "info"));
    await settled(page);
    const n1 = await read(page);
    say(n1.rows.length === 1 && n1.rows[0].text === "Signed in" && n1.rows[0].lines <= 1, `${kind}: a notice is one line in the strip`, JSON.stringify(n1.rows));
    say(!!n1.strip && !!n1.suggestion?.box && n1.rows.length === 1 && n1.suggestion.box.t >= n1.strip.t && n1.strip.b > before.strip.b, `${kind}: the strip grew to hold the notice above the suggestion`, JSON.stringify({ was: before.strip.b, now: n1.strip.b }));
    say(stacked(n1).bad.length === 0, `${kind}: with one notice up it and the suggestion do not touch`, JSON.stringify(stacked(n1)));
    { const nb = document_gap(n1); say(nb !== null && nb >= 7 && nb <= 9, `${kind}: a gap of ${nb} px (the bar's 8) stands between the notice's box and the suggestion's`);
      const grew = n1.strip.b - before.strip.b; say(grew >= (n1.rows[0]?.h ?? 0) && grew <= (n1.rows[0]?.h ?? 0) + 14, `${kind}: it grew by the notice's height and the gap (${Math.round(grew)} px)`); }
    if (!phone && before.rail && n1.rail) say(Math.abs(n1.rail.t - before.rail.t - (n1.strip.b - before.strip.b)) < 2 && clear(n1.rail, n1.strip), `${kind}: the window moved down with the strip, no overlap`, JSON.stringify({ was: before.rail.t, now: n1.rail.t }));
    say(JSON.stringify(n1.canvas) === JSON.stringify(before.canvas), `${kind}: the map did not move or resize`);
    await shot(page, `${kind}-3-notice`);

    // two notices, newest first: the drawing's Undo line comes after "Signed in", so it stands above it
    await page.evaluate(async () => { const { tools } = window.exit12n; tools.select(null); await new Promise((r) => setTimeout(r, 50)); });
    const mineSel = await page.evaluate(async (id) => { const { tools } = window.exit12n; tools.select(id); await tools.withdrawSelected(); return true; }, mineId);
    await until(page, "the drawing's notice", () => !!document.getElementById("undo"), null, 10_000);
    await settled(page);
    const n2 = await read(page);
    say(mineSel && n2.rows.length === 2 && n2.rows[0].id === "draw-notice" && n2.rows[1].id === "status", `${kind}: two notices, the newest first (${n2.rows.map((r) => r.id).join(", ")})`, JSON.stringify(n2.rows.map((r) => [r.id, r.lines])));
    // a short notice is one line; the drawing's own (words and its Undo) may wrap on a phone, at the body size, rather than be
    // cut (Eric, 2026-11-21: "notices that wrap instead of being cut"; x12-style's 15 px)
    say(n2.rows.every((r) => r.lines <= (r.id === "draw-notice" && phone ? 2 : 1)), `${kind}: each is one line (the drawing's notice may take two on a phone)`, JSON.stringify(n2.rows.map((r) => [r.id, r.lines])));
    await page.evaluate(() => window.exit12n.app.status("Votes counted", "info"));
    await settled(page);
    const n3 = await read(page);
    say(n3.rows[0]?.id === "status" && n3.rows[0].text === "Votes counted", `${kind}: a notice that says something new goes to the top`, JSON.stringify(n3.rows.map((r) => r.id)));
    await shot(page, `${kind}-4-two-notices`);
    const two = stacked(n3);
    say(two.bad.length === 0 && n3.rows.length === 2 && !!n3.suggestion, `${kind}: with two notices up no notice and no suggestion touch another`, JSON.stringify(two));
    // a third notice (Select several's line): all three rows and the suggestion stand one above the other
    await page.evaluate(() => window.exit12n.app.setGroupMode?.(true));
    await settled(page);
    const n5 = await read(page);
    const three = stacked(n5);
    say(n5.rows.length === 3 && three.bad.length === 0 && !!n5.suggestion && n5.strip.b >= n5.suggestion.box.b - 0.5, `${kind}: with three notices up none touches another and the suggestion is the last row`, JSON.stringify({ ids: n5.rows.map((r) => r.id), ...three }));
    if (!phone && n5.rail) say(clear(n5.rail, n5.strip), `${kind}: the window clears three notices and the suggestion`);
    await shot(page, `${kind}-4b-three-notices`);
    await page.evaluate(() => window.exit12n.app.setGroupMode?.(false));
    await settled(page);
    // the conditions end: the notices go and the strip falls back to the suggestion alone, the window up with it
    await page.evaluate(() => { window.exit12n.app.clearStatus(); document.getElementById("undo")?.click(); });
    await page.waitForTimeout(800);
    await page.evaluate(() => window.exit12n.app.clearStatus());
    await settled(page);
    const n4 = await read(page);
    say(n4.rows.length === 0 || n4.rows.every((r) => r.id === "draw-notice"), `${kind}: the status notice is gone when its condition ends`, JSON.stringify(n4.rows.map((r) => r.id)));
    if (!phone && n4.rail && before.rail) say(clear(n4.rail, n4.strip), `${kind}: still no overlap after the notices went`);

    // + and −: the vote path of the proposal's own buttons, then the next suggestion takes its place
    const first = (await read(page)).suggestion;
    const proposals = async () => (await call("/submissions", me, null, "GET")).filter((s) => geometry.some((g) => g.id === s.id));
    await page.evaluate(() => document.getElementById("suggest-plus")?.click());
    await page.waitForTimeout(1500);
    const afterPlus = await proposals();
    const votedPlus = afterPlus.filter((s) => s.votes.some((v) => isMe(v) && v.dir === 1));
    const second = (await read(page)).suggestion;
    say(votedPlus.length === 1 && (!second || second.text !== first?.text || second.count !== first?.count) /* the seeds share a name: the next one differs by its count */, `${kind}: + cast my + on one proposal and the next suggestion took its place (${first?.text} -> ${second?.text ?? "none"})`, JSON.stringify({ voted: votedPlus.length }));
    if (second?.minus) {
      await page.evaluate(() => document.getElementById("suggest-minus")?.click());
      await page.waitForTimeout(1500);
      const afterMinus = await proposals();
      say(afterMinus.filter((s) => s.votes.some((v) => isMe(v) && v.dir === -1)).length === 1, `${kind}: − cast my − on the next one`);
    } else say(false, `${kind}: a second vote suggestion to press − on`, JSON.stringify(second));

    // the X: it does not come back this session, also after a reload; the next one may
    const third = (await read(page)).suggestion;
    if (third?.close) {
      await page.evaluate(() => document.getElementById("suggest-close")?.click());
      await page.waitForTimeout(800);
      const fourth = (await read(page)).suggestion;
      say(!fourth || fourth.text !== third.text, `${kind}: the X closed "${third.text}" (now ${fourth?.text ?? "nothing"})`);
      await page.reload({ waitUntil: "load" });
      await until(page, "the app again", () => window.exit12n?.state?.phase === "ready" && !!document.getElementById("rail")?.dataset.panel, null, 240_000);
      await page.waitForTimeout(2500);
      const after = (await read(page)).suggestion;
      say(!after || after.text !== third.text, `${kind}: after a reload "${third.text}" does not come back (${after?.text ?? "nothing"})`);
      await shot(page, `${kind}-5-closed`);
    } else say(false, `${kind}: a third suggestion to close`, JSON.stringify(third));
    say(errors.length === 0, `${kind}: no page errors`, errors.slice(0, 3).join(" | "));
    await ctx.close();
  } catch (e) { say(false, `${kind}: stopped`, firstLine(e)); }
  for (const [id, voter] of [...created]) { await call(`/submissions/${id}`, voter, null, "DELETE").catch(() => null); created.delete(id); }
}
await browser.close();
const failed = verdicts.filter((v) => !v.ok);
console.log(failed.length ? `FAILED: ${failed.length} of ${verdicts.length}` : `ALL PASS (${verdicts.length})`);
process.exit(failed.length ? 1 : 0);
