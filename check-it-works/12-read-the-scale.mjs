// node check-it-works/12-read-the-scale.mjs [--url http://localhost:5173/] [--api http://127.0.0.1:5112/api] [--out shots/scale.png] [--allow-shared]
// Read the scale bar and the colour key off the running app, headless.
//
// Scale: the bar in the lower-left says a round length ("50 m"), its width in px times the metres per pixel at the
// focus (the camera's own numbers, read here, not the bar's) equals that length within 5 %, the label changes after
// `rig.zoomBy`, and the standing figure beside it is 1.75 m tall at the same scale (hidden under 6 px). At a phone's
// width the bar is drawn and inside the screen (back on 2026-11-21 after "the scale marking on the bottom left is
// gone"; where it stands against the window and the map's controls is check 13's).
// Key: it places a bench, a tree and a bike lane (each with its +) and reads the colour key, once as
// 20-show-the-ground/74-key-the-colours.ts builds it (dev server) and once in the View window that places it
// (its Colours group `#view-colours`; a SKIP line until it exists): every persona group of the drawings on the map is listed, in the groups'
// order, each swatch the group's own colour (the first chosen persona of each type, from personas.json and personas-exit12n.json, the six colours written out here). Every row
// it saved goes in a `finally`. It refuses the shared API (:5112) unless `--allow-shared`.
import { chromium } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const out = opt("--out", "shots/scale.png");
mkdirSync(dirname(out), { recursive: true });
const api = opt("--api", "http://127.0.0.1:5112/api");
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("tip", "0");
if (/:5112\b/.test(api) && !flag("--allow-shared")) { console.log("Refusing the shared API (:5112): pass --api for your own, or --allow-shared"); process.exit(2); }

// The groups' colours (Eric, 2026-11-23: colour by the person a thing helps): the type's first persona's group, from
// personas.json, and the six colours as 13-serve-by-persona.ts names them (written out here so the check is its own witness);
// the unresolved create-your-own is the grey of Other.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const personas = JSON.parse(readFileSync(join(root, "40-vote-on-proposals/personas.json"), "utf8"));
const GROUP_HEX = { "getting-around": "#0072b2", "daily-regulars": "#d55e00", players: "#cc79a7", gathering: "#f0e442", "nature-and-water": "#009e73", "heat-and-rain": "#56b4e9", other: "#9e9e9e" };
const chosen = new Set(JSON.parse(readFileSync(join(root, "40-vote-on-proposals/personas-exit12n.json"), "utf8")).personas.filter((p) => p.applies).map((p) => p.id));
const groupOfType = (typeId) => { const list = personas.kinds[typeId]?.personas; if (typeId === "create-your-own" || !list) return "other"; const first = list.find((id) => chosen.has(id) && id !== "unhoused-neighbour") ?? "walker"; return personas.personas.find((p) => p.id === first).group; };
const groupHex = (id) => GROUP_HEX[id] ?? GROUP_HEX.other;
const groupOrder = [...personas.groups.map((g) => g.id), "other"];
const rgbHex = (css) => { const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(css ?? ""); return m ? "#" + m.slice(1, 4).map((v) => (+v).toString(16).padStart(2, "0")).join("") : String(css); };

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl", "--disable-gpu-sandbox"] });
const errors = [], verdicts = [], created = new Set(), pendingSeen = [];
let me = null;
/** A shot is evidence, not a verdict: under a loaded software GPU it may time out, and the run goes on. */
const shoot = (page, path) => page.screenshot({ path, timeout: 60_000 }).then(() => console.log(`screenshot: ${path}`), (e) => console.log(`screenshot ${path} skipped: ${String(e.message).split("\n")[0]}`));
const verdict = (name, ok, detail) => { verdicts.push(ok); console.log(`${name}: ${ok ? "PASS" : "FAIL"} (${detail})`); };

/** Wait until the camera rests and two more frames are drawn, then read the bar against the camera's own scale. */
async function readTheScale(page) {
  const wait = (what, fn, arg) => page.waitForFunction(fn, arg, { timeout: 180_000 }).catch((e) => { throw new Error(`gave up waiting for ${what}: ${String(e.message).split("\n")[0]}`); });
  await wait("the camera to rest", () => !window.exit12n.rig.moving && !window.exit12n.state.moving, null);
  for (let i = 0; i < 2; i++) {
    const n = await page.evaluate(() => { window.exit12n.requestRender(); return window.exit12n.frameStats.frames; });
    await wait("a frame", (n) => window.exit12n.frameStats.frames > n, n);
  }
  return page.evaluate(() => {
    const { rig } = window.exit12n;
    const cam = rig.camera, canvas = document.querySelector("#scene canvas");
    const fx = rig.pose.x, fz = rig.focusZ, fy = rig.pose.y;
    const dist = Math.hypot(cam.position.x - fx, cam.position.y - fz, cam.position.z + fy);
    const mpp = (2 * dist * Math.tan((cam.fov * Math.PI) / 360)) / canvas.clientHeight;
    const box = document.getElementById("scale"), bar = document.getElementById("scale-bar"), label = document.getElementById("scale-label");
    const figure = document.getElementById("scale-figure");
    const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
    const shown = (el) => !!el && !el.hidden && getComputedStyle(el).display !== "none" && el.getBoundingClientRect().width > 0;
    return {
      mpp, viewWidth: canvas.clientWidth, viewHeight: canvas.clientHeight, distance: rig.pose.distance,
      present: !!box && shown(box), label: label?.textContent?.trim() ?? null, barPx: bar ? bar.getBoundingClientRect().width : null,
      box: rect(box), figureShown: shown(figure), figurePx: figure && shown(figure) ? figure.getBoundingClientRect().height : 0,
      rail: rect(document.getElementById("rail")), zoom: rect(document.getElementById("zoom")),
    };
  });
}
const metresOf = (label) => { const m = /^(\d+) m$/.exec(label ?? ""); return m ? +m[1] : NaN; };
const within = (a, b, tol) => Math.abs(a - b) <= tol * b;
const overlaps = (a, b) => !!a && !!b && a.width > 0 && b.width > 0 && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } }); // not a first visit: the name plate's question (20/80) is check 42's
  // the sign-in prompt (under the bar on every signed-out load where accounts are on; check 89 reads it) is put away as it appears
  await page.addInitScript(() => { new MutationObserver(() => document.getElementById("prompt-not-now")?.click()).observe(document, { childList: true, subtree: true }); });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !(m.location()?.url ?? "").includes("74-key-the-colours")) errors.push(`console: ${m.text().slice(0, 300)} (${m.location()?.url ?? "?"})`); });
  page.on("response", (r) => {
    if (r.request().method() !== "POST" || !/\/submissions$/.test(new URL(r.url()).pathname) || r.status() >= 300) return;
    pendingSeen.push(r.json().then((s) => { if (s?.id) created.add(s.id); }, () => {}));
  });
  await page.goto(url.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => !!window.exit12n?.tools && !!window.exit12n.rig && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
  me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));

  // ── the scale bar at the default view ──
  const a = await readTheScale(page);
  await shoot(page, out);
  const aM = metresOf(a.label);
  verdict("Scale bar", a.present && Number.isFinite(aM) && a.barPx > 0 && within(a.barPx * a.mpp, aM, 0.05),
    `label ${JSON.stringify(a.label)}, bar ${a.barPx?.toFixed(1)} px × ${a.mpp.toFixed(4)} m/px = ${(a.barPx * a.mpp).toFixed(2)} m at distance ${a.distance.toFixed(0)} m`);
  verdict("Round length", Number.isFinite(aM) && a.barPx >= 0.1 * a.viewWidth && a.barPx <= 0.5 * a.viewWidth,
    `${a.barPx?.toFixed(0)} px of a ${a.viewWidth} px view (a quarter is ${(a.viewWidth / 4).toFixed(0)})`);
  // where the person stands on the map instead (the one bar, Exit 12N since 2026-11-20: 20/73), the corner has the bar alone
  const noCornerFigure = await page.evaluate(() => document.body.hasAttribute("data-one-bar"));
  verdict("Figure (far)", noCornerFigure ? !a.figureShown : a.figureShown ? within(a.figurePx * a.mpp, 1.75, 0.08) && a.figurePx >= 6 : 1.75 / a.mpp < 6,
    noCornerFigure ? "no person in the corner: it stands on the map" : a.figureShown ? `${a.figurePx.toFixed(1)} px tall = ${(a.figurePx * a.mpp).toFixed(2)} m` : `hidden (1.75 m is ${(1.75 / a.mpp).toFixed(1)} px)`);

  // ── zoom in: the label changes, and stays true; up close the figure shows at 1.75 m ──
  await page.evaluate(() => window.exit12n.rig.zoomBy(0.2));
  const b = await readTheScale(page);
  const bM = metresOf(b.label);
  verdict("After zoomBy", Number.isFinite(bM) && bM !== aM && within(b.barPx * b.mpp, bM, 0.05),
    `${JSON.stringify(a.label)} → ${JSON.stringify(b.label)}, bar ${b.barPx?.toFixed(1)} px × ${b.mpp.toFixed(4)} = ${(b.barPx * b.mpp).toFixed(2)} m`);
  await page.evaluate(() => { const r = window.exit12n.rig; r.goTo({ ...r.pose, distance: 40 }, false); });
  const c = await readTheScale(page);
  await shoot(page, out.replace(/\.png$/, "-close.png"));
  verdict("Figure (close)", (noCornerFigure ? !c.figureShown : c.figureShown && c.figurePx >= 6 && within(c.figurePx * c.mpp, 1.75, 0.08)) && within(c.barPx * c.mpp, metresOf(c.label), 0.05),
    noCornerFigure ? `${c.label}; no person in the corner at distance ${c.distance.toFixed(0)} m` : `${c.label}; figure ${c.figurePx.toFixed(1)} px = ${(c.figurePx * c.mpp).toFixed(2)} m at distance ${c.distance.toFixed(0)} m`);

  // ── the colour key: seed a bench, a tree and a bike lane, then read the Layers popover ──
  const seeded = await page.evaluate(async () => {
    const { tools } = window.exit12n;
    const at = { lat: 40.81765, lon: -73.961037 };
    const near = (dLat, dLon) => ({ lat: at.lat + dLat, lon: at.lon + dLon });
    const ids = [];
    const place = async (typeId, p) => { tools.select(null); tools.setMode("place"); await tools.setStyle({ typeId }); ids.push((await tools.placeDot(p)).id); await tools.vote(1); };
    await place("add-bench", near(0, 0));
    await place("add-tree", near(0.00008, 0.00008));
    tools.select(null); tools.setMode("path"); await tools.setStyle({ typeId: "add-bike-lane" });
    ids.push((await tools.drawPath({ lat: 40.81915, lon: -73.95935 }, { lat: 40.8159, lon: -73.9602 })).id); await tools.vote(1);
    tools.select(null); tools.setMode("select");
    return ids;
  });
  await page.waitForFunction((ids) => ids.every((id) => window.exit12n.state.submissions.some((s) => s.id === id && s.votes.some((v) => v.dir === 1))), seeded, { timeout: 30_000 });
  // The key as the module builds it (dev server only: the source path is not in a built bundle), then in the View
  // window that places it (proposal-list's; a SKIP line until the window is in the tree).
  const readKey = () => {
    const onMap = window.exit12n.state.submissions.filter((s) => s.votes.some((v) => v.dir === 1)).map((s) => s.typeId);
    const items = [...document.querySelectorAll("#colour-key [data-group]")].filter((el) => el.getBoundingClientRect().width > 0).map((el) => ({
      group: el.getAttribute("data-group"), label: el.textContent.trim(), swatch: getComputedStyle(el.querySelector(".swatch") ?? el).backgroundColor,
    }));
    return { onMap, items };
  };
  const judge = (name, key) => {
    const want = [...new Set(key.onMap.map(groupOfType))];
    const listed = key.items.map((i) => i.group);
    const missing = want.filter((f) => !listed.includes(f));
    const wrong = key.items.filter((i) => rgbHex(i.swatch) !== groupHex(i.group)).map((i) => `${i.group} ${rgbHex(i.swatch)} ≠ ${groupHex(i.group)}`);
    const inOrder = listed.every((f, i) => i === 0 || groupOrder.indexOf(listed[i - 1]) < groupOrder.indexOf(f));
    verdict(name, key.items.length > 0 && !missing.length && !wrong.length && inOrder,
      `listed ${key.items.map((i) => `${i.group} ${rgbHex(i.swatch)}`).join(", ") || "none"}; on the map ${want.join(", ")}${missing.length ? `; missing ${missing.join(", ")}` : ""}${wrong.length ? `; ${wrong.join("; ")}` : ""}${inOrder ? "" : "; out of order"}`);
  };
  const built = await page.evaluate(async (readKeySrc) => {
    let m;
    try { m = await import("/20-show-the-ground/74-key-the-colours.ts"); } catch { return null; }
    const el = m.groupKey(m.groupsInUse(window.exit12n.state.submissions));
    el.style.cssText = "position:absolute;left:0;top:0;z-index:9999;background:#fff";
    document.body.appendChild(el);
    const key = (0, eval)(`(${readKeySrc})`)();
    el.remove();
    return key;
  }, readKey.toString());
  if (built) judge("Colour key (groupKey)", built); else console.log("Colour key (groupKey): SKIP (not a dev server: the module's source is not served)");
  // The View window keeps the toolbar's `#layers-button`; its Colours group is `#view-colours` (proposal-list's).
  if (await page.$("#view-colours")) {
    await page.click("#view-button, #layers-button");
    await page.waitForSelector("#view-colours #colour-key [data-group]", { state: "visible", timeout: 10_000 }).catch(() => {});
    const key = await page.evaluate(readKey);
    await shoot(page, out.replace(/\.png$/, "-key.png"));
    judge("Colour key (View window)", key);
    await page.keyboard.press("Escape");
  } else console.log("Colour key (View window): SKIP (no #view-colours group yet: proposal-list places the key)");

  // ── a phone: the scale bar is drawn, inside the screen ──
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.exit12n.rig.nudge());
  const p = await readTheScale(page);
  await shoot(page, out.replace(/\.png$/, "-phone.png"));
  const pm = metresOf(p.label);
  const inside = !!p.box && p.box.width > 0 && p.box.left >= 0 && p.box.top >= 0 && p.box.right <= 390 && p.box.bottom <= 844;
  verdict("Phone", p.present && inside && Number.isFinite(pm) && within(p.barPx * p.mpp, pm, 0.05), `${p.present ? `a scale bar (${p.label})` : "no scale bar"} at 390 px, bar box ${JSON.stringify(p.box && { left: Math.round(p.box.left), top: Math.round(p.box.top), right: Math.round(p.box.right), bottom: Math.round(p.box.bottom) })}`);
} catch (e) {
  verdict("Scale and key", false, `stopped: ${String(e?.message ?? e).split("\n")[0]}`);
} finally {
  await Promise.all(pendingSeen);
  let removed = 0; const left = [];
  for (const id of created) {
    const status = me ? await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": me } }).then((r) => r.status, () => 0) : 0;
    if (status === 204 || status === 404) removed++; else left.push(`${id} (${status})`);
  }
  console.log(`removed ${removed} of ${created.size} seeded submissions${left.length ? `; left: ${left.join(", ")}` : ""}`);
  if (left.length) verdict("Cleanup", false, `${left.length} left`);
  if (errors.length) console.log("page errors:\n  " + errors.join("\n  "));
  await browser.close();
}
process.exit(verdicts.length && verdicts.every(Boolean) && errors.length === 0 ? 0 : 1);
