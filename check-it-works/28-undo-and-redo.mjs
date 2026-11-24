// node check-it-works/28-undo-and-redo.mjs [--url http://localhost:5173/] [--api <the votes API; default: the one the page calls>] [--shots dir]
// Eric's ask of 2026-11-03: Undo and Redo that undo this viewer's last action; since 2026-11-04 in the top bar. Since
// 2026-11-19 (panel+phases) Undo covers only the shared writes (votes, placements, takes, edits of mine, notes): a
// selection, the eye and the switches left the history, since the panel's back and forward cover views.
// Driven headlessly with the real pointer and keyboard where a hand would use them:
//   Buttons: ↶ Undo and ↷ Redo stand in the toolbar (#toolbar) right after Select and before More (Mine went under More
//     on 2026-11-10), 32 px icon buttons
//     on the toolbar's row; Redo is disabled with nothing to redo,
//     and Undo's title says what it will undo ("Undo: place Bench"). With the one bar (Exit 12N since 2026-11-20) they
//     are worded rows of the hamburger instead, read with it open, and pressed there.
//   Selection: a planter and a bench of mine put down (the bench selected), a click on the planter selects it, and
//     Undo still reads "Undo: place Bench": the selection is not an action.
//   Placement: Undo again hides the bench the way − does (my + taken back in the API's row, the row kept, off the map).
//   Redo: the bench is back (my + in the API's row) and selected.
//   Withdraw: + on the bench's card asks "Remove your vote?" (a line with no number); Remove hides it, and 7 s later (the
//     notice's shortcut gone) the bar's Undo brings it back with my + in the API row, Redo takes it away, Undo again.
//   Switch: − on the bench's card (mine, titled "Vote against") switches my + to −1 in one entry ("Undo: vote against
//     Bench"); one Undo puts the + back (the API's row); Ctrl+Shift+Z redoes the − and Ctrl+Z undoes it again, with the
//     focus on the page.
//   Resize: a corner of the bench's selection box dragged out (saved larger); Undo puts its old size back in the API.
//   Move: the bench dragged 6 m (saved there); Undo puts it back where it was, in the API.
//   Text field: Ctrl+Z with the focus in the note does nothing to the map (the selection, the rows and the history as they were).
//   Switches: Mine pressed under More leaves Undo's title as it was (a switch is not an action), and is put back by hand.
// Every row the run made is deleted in a `finally`. Refuses the shared API (:5112) unless --allow-shared.
// Run it under the machine-wide lock: lockf -k -t 1200 /tmp/exit12n-headless.lock node check-it-works/28-undo-and-redo.mjs --url … --api …
import { chromium } from "playwright";
import { standOnEditableGround } from "./07-find-editable-ground.mjs";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const shots = opt("--shots", "shots/28-undo-and-redo");
mkdirSync(shots, { recursive: true });
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("view", "viaduct");
url.searchParams.set("name", "Undo Checker");
url.searchParams.set("tip", "0");
let api = opt("--api", null);
if (/:5112\b/.test(api ?? url.toString()) && !args.includes("--allow-shared")) { console.error("Refusing the shared API (:5112): pass --api to your own, or --allow-shared"); process.exit(2); }
const t0 = Date.now();

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
async function step(name, fn) { try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; } }

const created = new Set();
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
    pendingSeen.push(r.json().then((s) => { if (s?.id) created.add(s.id); }, () => {}));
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
  /** A local point's pixel, asserted to be on the canvas (not under the rail, the toolbar or the buttons). */
  async function onCanvas(x, y) {
    const s = await screenAt(x, y);
    const tag = await page.evaluate(([sx, sy]) => document.elementFromPoint(sx, sy)?.tagName ?? null, [s.x, s.y]);
    if (tag !== "CANVAS") throw new Error(`(${x.toFixed(1)}, ${y.toFixed(1)}) is under ${tag} at ${s.x.toFixed(0)},${s.y.toFixed(0)}, not the canvas`);
    return s;
  }
  const shot = (name) => page.screenshot({ path: `${shots}/${name}.png`, timeout: 60_000 }).catch((e) => console.log(`screenshot ${name} skipped: ${firstLine(e)}`));
  const row = (id) => fetch(`${api}/submissions`).then((r) => r.json()).then((l) => l.find((s) => s.id === id) ?? null);
  /** Wait until the API's row for `id` meets `pred` (over the row, or null when there is none). */
  async function rowUntil(what, id, pred, ms = 15_000) {
    const deadline = Date.now() + ms;
    for (;;) {
      const r = await row(id);
      if (pred(r)) return r;
      if (Date.now() > deadline) throw new Error(`${what}: the API's row not within ${ms / 1000} s (${JSON.stringify(r && { votes: r.votes, widthM: r.widthM, coords: r.coords })})`);
      await new Promise((res) => setTimeout(res, 250));
    }
  }
  /** The id the API counts this page's votes under (not the device id): read off the bench's own + once it is down. */
  let voter = null;
  const myVote = (r) => r?.votes?.find((v) => v.voterId === voter)?.dir ?? 0;
  const selectedId = () => page.evaluate(() => window.exit12n.tools.selected()?.id ?? null);
  const buttons = () => page.evaluate(() => {
    const at = (id) => { const e = document.getElementById(id); if (!e) return null; const b = e.getBoundingClientRect(); return { title: e.title, disabled: e.disabled, text: e.textContent.trim(), left: b.left, top: b.top, bottom: b.bottom, right: b.right, width: b.width, shown: b.width > 0 && !e.closest("[hidden]"), inToolbar: !!e.closest("#toolbar") }; };
    const edge = (id) => { const b = document.getElementById(id)?.getBoundingClientRect(); return b ? { left: b.left, right: b.right, top: b.top, bottom: b.bottom } : null; };
    return { undo: at("undo-action"), redo: at("redo-action"), select: edge("tool-select"), mine: edge("layers-button") };
  });
  // Undo and Redo wherever the page keeps them: in the toolbar, or (the one bar, Exit 12N since 2026-11-20) as worded rows
  // of the hamburger, which is opened to reach them and put away after the press
  const oneBar = () => page.evaluate(() => document.body.hasAttribute("data-one-bar"));
  const menuOpen = () => page.evaluate(() => { const m = document.getElementById("layers"); return !!m && !m.hidden; });
  const openMenu = async () => { if (!(await menuOpen())) { await page.click("#layers-button"); await need("the hamburger open", () => document.getElementById("layers")?.hidden === false, null, 5_000); } };
  // (the menu is a view of the panel: an undo or redo that selects a proposal swaps it for that proposal's view a moment
  // later, so a press of the hamburger can land after the swap and open it again; ask until it is shut)
  const closeMenu = async () => { for (let i = 0; i < 6 && await menuOpen(); i++) { await page.click("#layers-button"); await page.waitForTimeout(400); } if (await menuOpen()) throw new Error("the hamburger would not close"); };
  const press = async (which) => {
    await need(`${which} enabled`, (id) => { const b = document.getElementById(id); return !!b && !b.disabled; }, `${which}-action`, 10_000);
    const inMenu = await page.evaluate((id) => !!document.getElementById(id)?.closest("#layers"), `${which}-action`);
    if (inMenu) await openMenu();
    await page.click(`#${which}-action`);
    if (inMenu) { await settle(); await page.waitForTimeout(300); await closeMenu(); }
  };
  const settle = () => page.waitForFunction(() => window.exit12n.tools.history?.busy() === false && window.exit12n.tools.writesInFlight?.() === 0, null, { timeout: 15_000 }).catch(() => {});

  // a planter of mine, then a bench of mine 8 m east of it (the bench selected, as a placement leaves it), both
  // either side of the view's focus, the camera 45 m away so the box's corners stand apart
  await standOnEditableGround(page, 16);   // the first view's focus is outside the editable strip since 2026-11-21
  const pair = await step("Setup", () => page.evaluate(async () => {
    const { tools, grid, rig } = window.exit12n;
    const { x: fx, y: fy } = rig.pose;
    // each type has its own smallest and largest size since 2026-11-20 (a bench at most 2.4 m), so the pair is two
    // types that may be 4 and 5 m across and still grow: market stalls and a picnic area, both squares. The verdicts
    // below still call them "the planter" and "the bench", which is what they were; the names Undo says are read off the page.
    rig.goTo({ x: fx, y: fy, headingDeg: rig.pose.headingDeg, distance: 45 }, false);
    tools.setMode("place");
    // sized before each goes down, so the placement is the action on top (a resize after it would be one more)
    await tools.setStyle({ typeId: "market-stalls" });
    await tools.setStyle({ widthM: 4 });
    const a = await tools.placeDot(grid.local.toLatLon(fx - 4, fy));
    tools.select(null);
    const [x, y] = a.coords[0];
    tools.setMode("place");
    await tools.setStyle({ typeId: "picnic-area" });
    await tools.setStyle({ widthM: 5 });
    const b = await tools.placeDot(grid.local.toLatLon(x + 8, y));
    return { a: a.id, b: b.id, x, y, bx: b.coords[0][0], by: b.coords[0][1] };
  }));
  if (!pair) throw new Error("no drawings to work with");
  voter = (await rowUntil("the bench's own +", pair.b, (r) => r?.votes?.length === 1)).votes[0].voterId;
  // what Undo calls the second one ("Undo: place Picnic area"): every title below is read against it
  const NAME = ((await buttons()).undo?.title ?? "").replace(/^Undo: place /, "");
  if (!NAME) throw new Error("Undo's title does not say what was placed");
  await frames(3);

  await step("Selection", async () => {
    const s = await onCanvas(pair.x, pair.y);
    await page.mouse.click(s.x, s.y);
    await need("the planter selected by the click", (id) => window.exit12n.tools.selected()?.id === id, pair.a, 10_000);
    await settle();
    if (await oneBar()) {
      // the two-row bar (Eric, 2026-11-21): Undo and Redo are two of its squares in row 1 (an icon each, of the bar's own set, saying what it is by its title), Redo disabled
      const inMenu = await page.evaluate(() => ["undo-action", "redo-action"].map((id) => { const e = document.getElementById(id), b = e?.getBoundingClientRect(); return { id, row: !!e?.closest("#toolbar"), shown: !!b && b.width > 0 && b.height > 0, text: e?.textContent.trim() ?? "", icon: !!e?.querySelector("svg"), title: e?.title ?? "", disabled: !!e?.disabled, h: Math.round(b?.height ?? 0) }; }));
      await shot("buttons");
      const [u, r] = inMenu;
      say("Buttons", u.row && r.row && u.shown && r.shown && u.icon && r.icon && u.text === "" && r.text === "" && u.h >= 31 && r.h >= 31 && u.title === `Undo: place ${NAME}` && r.disabled && !u.disabled,
        `squares of the bar, an icon each and no letter, Undo's title "${u.title}", Redo disabled`, JSON.stringify(inMenu));
      say("Selection", u.title === `Undo: place ${NAME}`, `the planter selected, Undo still reads "${u.title}"`, `Undo reads "${u.title}"`);
      return;
    }
    const before = await buttons();
    await shot("buttons");
    const { undo: u, redo: r, select: sel, mine } = before;
    // in the toolbar, after Select and before More (`mine` here: the switches went under it) on the same row, each 32 px wide (40 on a coarse pointer)
    const placed = !!u?.shown && !!r?.shown && u.inToolbar && r.inToolbar && !!sel && !!mine
      && u.left >= sel.right - 1 && r.left >= u.right - 1 && mine.left >= r.right - 1
      && Math.abs(u.top - sel.top) < 2 && Math.abs(r.top - sel.top) < 2 && [u.width, r.width].every((w) => w >= 31 && w <= 41);
    say("Buttons", placed && before.undo.title === `Undo: place ${NAME}` && before.redo.disabled === true && !before.undo.disabled,
      `in the toolbar between Select and More, ${Math.round(u.width)} px, Undo's title "${before.undo?.title}", Redo disabled`, JSON.stringify(before));
    say("Selection", before.undo?.title === `Undo: place ${NAME}`, `the planter selected, Undo still reads "${before.undo?.title}"`, `Undo reads "${before.undo?.title}"`);
  });

  await step("Placement", async () => {
    await settle();
    const title = (await buttons()).undo?.title;
    await press("undo");
    const r = await rowUntil("my + taken back from the bench", pair.b, (r) => !!r && myVote(r) === 0);
    await settle();
    // since 2026-11-19 the undo flies there and fades the bench out (about half a second) before it leaves the map
    const onMap = await page.waitForFunction((id) => !window.exit12n.tools.visible?.().some((s) => s.id === id), pair.b, { timeout: 8_000 }).then(() => false, () => true);
    const after = await buttons();
    say("Placement", title === `Undo: place ${NAME}` && onMap === false && !!r && r.votes.length === 0 && after.redo?.title === `Redo: place ${NAME}`,
      `"${title}" hid the bench (row kept, no + of mine), Redo reads "${after.redo?.title}"`, JSON.stringify({ title, onMap, votes: r?.votes, redo: after.redo }));
  });

  await step("Redo", async () => {
    await press("redo");
    const r = await rowUntil("my + back on the bench", pair.b, (r) => myVote(r) === 1);
    await need("the bench selected", (id) => window.exit12n.tools.selected()?.id === id, pair.b, 10_000);
    say("Redo", !!r, "the bench is back with my + and selected");
  });

  await step("Withdraw", async () => {
    // + on mine asks "Remove your vote?"; Remove takes my + off and hides the bench: one step of the history, which Undo
    // brings back whenever it is pressed (Eric, 11/21: "undo should just bring it back"), with no time limit and no number in the words
    await settle();
    await need("the bench's + pressed", () => document.querySelector("#draw-card:not([hidden]) #cast-up")?.getAttribute("aria-pressed") === "true", null, 10_000);
    await page.click("#draw-card #cast-up");
    await need("the question up", () => !!document.getElementById("sure"), null, 5_000);
    const asked = await page.evaluate(() => ({ question: document.getElementById("sure-question")?.textContent, line: document.getElementById("sure-line")?.textContent }));
    await shot("withdraw-question");
    await page.click("#sure-yes");
    await rowUntil("Remove took my + off", pair.b, (r) => !!r && myVote(r) === 0 && r.votes.length === 0);
    await settle();
    const hidden = await page.waitForFunction((id) => !window.exit12n.tools.visible?.().some((s) => s.id === id), pair.b, { timeout: 8_000 }).then(() => true, () => false);
    const title = (await buttons()).undo?.title;
    // well past the old five seconds, and the notice's own shortcut gone with it
    await page.waitForTimeout(7_000);
    const shortcut = await page.evaluate(() => !!document.getElementById("undo"));
    await shot("withdraw-after-wait");
    await press("undo");
    const back = await rowUntil("Undo, long after, brought my + back", pair.b, (r) => myVote(r) === 1);
    await need("the bench shown and selected again", (id) => window.exit12n.tools.selected()?.id === id && window.exit12n.tools.visible().some((s) => s.id === id), pair.b, 10_000);
    await settle();
    const redoTitle = (await buttons()).redo?.title;
    await press("redo");
    await rowUntil("Redo took my + away again", pair.b, (r) => !!r && myVote(r) === 0 && r.votes.length === 0);
    await settle();
    await press("undo");
    await rowUntil("Undo put my + back once more", pair.b, (r) => myVote(r) === 1);
    await need("the bench selected", (id) => window.exit12n.tools.selected()?.id === id, pair.b, 10_000);
    await settle();
    const noNumber = !/\d|second/i.test(`${asked.line} ${title} ${redoTitle}`);
    say("Withdraw", hidden && title === `Undo: take your + back from ${NAME}` && redoTitle === `Redo: take your + back from ${NAME}` && asked.question === "Remove your vote?" && /Undo brings it back\.$/.test(asked.line ?? "") && noNumber && !shortcut && !!back,
      `Remove hid the bench ("${title}"), 7 s later (notice gone) the bar's Undo put my + back, Redo took it away, Undo again; the question's line "${asked.line}"`,
      JSON.stringify({ hidden, title, redoTitle, asked, shortcut, noNumber }));
  });

  await step("Switch", async () => {
    await settle();
    await need("the bench's − titled Vote against", () => { const d = document.querySelector("#draw-card:not([hidden]) #cast-down"); return d?.title === "Vote against"; }, null, 10_000);
    await page.click("#draw-card #cast-down");
    // − on mine is a downvote: my + becomes −1 in one entry (hidden: no + left), and one Undo puts the + back
    await rowUntil("the − switched my + to −", pair.b, (r) => myVote(r) === -1 && r.votes.length === 1);
    await settle();
    const title = (await buttons()).undo?.title;
    await press("undo");
    await rowUntil("one Undo put my + back", pair.b, (r) => myVote(r) === 1);
    await settle();
    // the keyboard, with the focus on the page: Ctrl+Shift+Z redoes the −, Ctrl+Z undoes it again
    await page.evaluate(() => { document.activeElement?.blur?.(); });
    await page.keyboard.press("Control+Shift+Z");
    await rowUntil("Ctrl+Shift+Z cast the − again", pair.b, (r) => myVote(r) === -1);
    await settle();
    await page.evaluate(() => { document.activeElement?.blur?.(); });
    await page.keyboard.press("Control+z");
    await rowUntil("Ctrl+Z put the + back again", pair.b, (r) => myVote(r) === 1);
    await settle();
    say("Switch", title === `Undo: vote against ${NAME}`, `− (my vote −1, "${title}"), one Undo (+1 in the API), Ctrl+Shift+Z (−1), Ctrl+Z (+1)`, `undo title "${title}"`);
  });

  await step("Resize", async () => {
    await page.evaluate((id) => { const t = window.exit12n.tools; if (t.selected()?.id !== id) t.select(id); }, pair.b);
    await frames(2);
    await need("the bench's box", () => document.querySelectorAll(".handle-corner").length === 4, null);
    const w0 = (await row(pair.b)).widthM;
    const bc = await screenAt(pair.bx, pair.by);
    const seen = await page.evaluate(() => [...document.querySelectorAll(".handle-corner")].map((e) => { const b = e.getBoundingClientRect(), at = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return { x: b.x + b.width / 2, y: b.y + b.height / 2, top: e.contains(at) }; }));
    const h = seen.find((c) => c.top);
    if (!h) throw new Error("no corner the pointer meets first");
    const to = { x: bc.x + (h.x - bc.x) * 1.6, y: bc.y + (h.y - bc.y) * 1.6 };
    await page.mouse.move(h.x, h.y); await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(h.x + ((to.x - h.x) * i) / 8, h.y + ((to.y - h.y) * i) / 8);
    await page.mouse.up();
    const grown = await rowUntil("the corner's resize saved", pair.b, (r) => r.widthM > w0 + 0.1);
    await settle();
    const title = (await buttons()).undo?.title;
    await press("undo");
    const back = await rowUntil("Undo put the old size back", pair.b, (r) => Math.abs(r.widthM - w0) < 1e-6);
    say("Resize", title === `Undo: resize ${NAME}`, `${w0} m → ${grown.widthM.toFixed(2)} m, "${title}" → ${back.widthM} m in the API`, JSON.stringify({ w0, grown: grown.widthM, title }));
  });

  await step("Move", async () => {
    await settle();
    // the undo before this one flew to the bench and framed it from afar (2026-11-19), where a pin stands over it: come back
    // to 45 m over it, the bench in the middle of the map, clear of the panel at the right
    // and from the far side of it (heading turned round): from the near side the camera looks at the bench low over a
    // bridge (the "bridges" layer), and with the ground stretched (20-show-the-ground/19-exaggerate-the-heights) the press met the
    // deck before the bench (2026-11-24)
    await page.evaluate(([x, y]) => { const { rig } = window.exit12n; rig.goTo({ x, y, headingDeg: rig.pose.headingDeg + 180, distance: 45 }, false); }, [pair.bx, pair.by]);
    await page.waitForTimeout(500);
    await page.evaluate((id) => { const t = window.exit12n.tools; if (t.selected()?.id !== id) t.select(id); }, pair.b);
    await frames(2);
    const c0 = (await row(pair.b)).coords[0];
    const from = await onCanvas(pair.bx, pair.by);
    const to = await screenAt(pair.bx, pair.by - 6);
    await page.mouse.move(from.x, from.y); await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / 10, from.y + ((to.y - from.y) * i) / 10);
    await page.mouse.up();
    const moved = await rowUntil("the drag saved", pair.b, (r) => Math.hypot(r.coords[0][0] - c0[0], r.coords[0][1] - c0[1]) > 2);
    await settle();
    const title = (await buttons()).undo?.title;
    await press("undo");
    const back = await rowUntil("Undo put it back", pair.b, (r) => Math.hypot(r.coords[0][0] - c0[0], r.coords[0][1] - c0[1]) < 0.01);
    const d = Math.hypot(moved.coords[0][0] - c0[0], moved.coords[0][1] - c0[1]);
    say("Move", title === `Undo: move ${NAME}` && !!back, `dragged ${d.toFixed(1)} m, "${title}" put it back in the API`, JSON.stringify({ title, d }));
  });

  await step("Text field", async () => {
    await settle();
    await page.evaluate((id) => { const t = window.exit12n.tools; if (t.selected()?.id !== id) t.select(id); }, pair.b);
    await need("the note field", () => !!document.querySelector("#draw-card:not([hidden]) #note"), null, 10_000);
    const before = { sel: await selectedId(), b: await buttons(), rows: JSON.stringify([await row(pair.a), await row(pair.b)]) };
    await page.focus("#draw-card #note");
    await page.keyboard.press("Control+z");
    await new Promise((r) => setTimeout(r, 1500));
    await settle();
    const after = { sel: await selectedId(), b: await buttons(), rows: JSON.stringify([await row(pair.a), await row(pair.b)]), focus: await page.evaluate(() => document.activeElement?.id ?? null) };
    const ok = before.sel === after.sel && before.rows === after.rows && before.b.undo?.title === after.b.undo?.title && before.b.redo?.title === after.b.redo?.title;
    say("Text field", ok, `Ctrl+Z in the note left the selection, the rows and "${after.b.undo?.title}" as they were`, JSON.stringify({ before: { sel: before.sel, undo: before.b.undo?.title }, after: { sel: after.sel, undo: after.b.undo?.title, focus: after.focus } }));
  });
  await step("Switches", async () => {
    await settle();
    // the switches are the eye's since 2026-11-21 (`#view-panel-mine`; the menu's "On the map" went)
    const pressed = () => page.evaluate(() => document.getElementById("view-panel-mine")?.getAttribute("aria-pressed"));
    const was = await pressed();
    const before = (await buttons()).undo?.title;
    await page.click("#eye-button");
    await page.click("#view-panel-mine");
    await need("Mine switched", (w) => document.getElementById("view-panel-mine")?.getAttribute("aria-pressed") !== w, was, 5_000);
    const title = (await buttons()).undo?.title;
    await page.click("#view-panel-mine"); // back by hand: Undo no longer does it
    await need("Mine back as it was", (w) => document.getElementById("view-panel-mine")?.getAttribute("aria-pressed") === w, was, 5_000);
    say("Switches", title === before, `Mine switched, Undo still reads "${title}"`, JSON.stringify({ was, before, title }));
  });
  await shot("end");
} catch (e) {
  say("Run", false, "", firstLine(e));
} finally {
  await Promise.all(pendingSeen);
  const cleaned = { deleted: 0, of: created.size, left: [] };
  if (api) {
    for (const id of created) {
      if (!me) { cleaned.left.push(`${id} (no voter)`); continue; }
      const status = await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": me } }).then((r) => r.status, () => 0);
      if (status === 204 || status === 404) cleaned.deleted++; else cleaned.left.push(`${id} (${status})`);
    }
  }
  console.log("cleaned:", JSON.stringify(cleaned));
  if (cleaned.left.length) say("Cleanup", false, "", `${cleaned.left.length} drawing(s) left: ${cleaned.left.join(", ")}`);
  if (errors.length) console.log("page errors:\n  " + errors.join("\n  "));
  await browser.close();
  console.log(`took ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
const all = ["Buttons", "Selection", "Placement", "Redo", "Switch", "Resize", "Move", "Text field", "Switches"];
process.exit(all.every((n) => verdicts.get(n) === true) && ![...verdicts.values()].includes(false) && errors.length === 0 ? 0 : 1);
