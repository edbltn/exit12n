// node check-it-works/25-see-the-neighbours.mjs --url http://localhost:<your vite>/ [--api http://127.0.0.1:<your api>/api] [--out shots/m4-ghost.png] [--allow-shared]
// Two people on the live channel (/api/live): page A arms Place with a bench and moves the pointer over the ground, so
// its ghost travels; page B, looking at the same spot, must hear it (a ghost message with A's name and the bench) and
// draw its plate within a bounded time. Then A leaves (its page closes) and B's ghost must go. Presence only: nothing
// is saved, and the drawings' count is the same afterwards. Refuses the shared stack (API :5112, or the Vite on :5173 that proxies to it) unless --allow-shared.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const out = opt("--out", "shots/m4-ghost.png");
mkdirSync(dirname(out), { recursive: true });
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("view", "viaduct");
// a ghost ticks twice a second (11/3; was 4); a closed socket is unregistered at once. The waits allow a loaded machine (the
// pointer's moves and the frames come slowly in software WebGL); the relay itself, A's first send to B hearing it, must
// be quick.
const HEAR_MS = 30_000, GONE_MS = 15_000, RELAY_MS = 5_000;
const t0 = Date.now();
const lines = [];
const verdict = (name, ok, detail) => { lines.push(ok); console.log(`${name}: ${ok ? "PASS" : "FAIL"} (${detail})`); };

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
let code = 1;
try {
  const errors = [];
  /** A person: their own browser context (their own voter id), the page loaded and its name plate answered. */
  async function person(label, name) {
    const ctx = await browser.newContext({ viewport: { width: 960, height: 640 } });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(`${label} pageerror: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errors.push(`${label} console: ${m.text().slice(0, 300)}`); });
    const heard = [], said = [];
    const ghostOf = (f) => { try { const m = JSON.parse(String(f.payload)); return m.t === "ghost" ? { ...m, at: Date.now() } : null; } catch { return null; } };
    page.on("websocket", (ws) => {
      if (!/\/live(\?|$)/.test(ws.url())) return;
      ws.on("framereceived", (f) => { const m = ghostOf(f); if (m) heard.push(m); });
      ws.on("framesent", (f) => { const m = ghostOf(f); if (m) said.push(m); });
    });
    let api = opt("--api", null);
    page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
    // the name kept before the page opens, as a returning person's is: the live socket opens with it (a rename later
    // reconnects the socket, and the ghosts sent before that go out under the old name)
    await page.addInitScript((n) => { try { localStorage.setItem("exit12n.name", n); } catch { /* storage off */ } }, name);
    await page.goto(url.toString(), { waitUntil: "load" });
    await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
    if ((!api || new URL(api).port === "5112" || url.port === "5173") && !args.includes("--allow-shared")) throw new Error(`refusing the shared stack (${url.host}, API ${api}): pass your own --url/--api, or --allow-shared`);
    // the name plate, if it asks (a kept name only fills it in), put away
    const skip = page.locator("#name-skip");
    if (await skip.waitFor({ state: "visible", timeout: 5_000 }).then(() => true, () => false)) await skip.click();
    // the live socket open, and this page's view sent (the room sends each page only the ghosts in its view)
    if (!(await page.waitForFunction(() => window.exit12n?.live?.connected === true && window.exit12n.live.sent >= 1, null, { timeout: 20_000 }).then(() => true, () => false))) throw new Error(`${label}: the live socket did not connect and send its view within 20 s (is the API's /api/live up?)`);
    return { ctx, page, heard, said, api: () => api, myName: () => page.evaluate(() => window.exit12n.people?.myName ?? null) };
  }
  const [a, b] = await Promise.all([person("A", "Check A"), person("B", "Check B")]);
  const api = a.api() ?? b.api();
  const countRows = () => fetch(`${api}/submissions`).then((r) => r.json()).then((l) => l.length);
  const rowsBefore = await countRows();
  // both look at the same spot (the bench spot by the viaduct), so each page's view takes in the other's ghost
  const spot = { lat: 40.8179, lon: -73.9606 };
  for (const p of [a.page, b.page]) {
    const sent = await p.evaluate(({ lat, lon }) => {
      const { rig, grid, requestRender, live } = window.exit12n; const [x, y] = grid.local.toLocal(lat, lon);
      rig.goTo({ x, y, headingDeg: rig.pose.headingDeg, distance: 120 }, false); requestRender();
      return live.sent;
    }, spot);
    // its new view on the socket (sent at most twice a second; unchanged if the view barely moved)
    await p.waitForFunction((n) => window.exit12n.live.sent > n, sent, { timeout: 5_000 }).catch(() => {});
  }
  const nameA = await a.myName();
  // A arms Place with a bench and moves the pointer over the ground: its ghost goes out on the tick
  await a.page.evaluate(async () => { const { tools } = window.exit12n; tools.select(null); tools.setMode("place"); await tools.setStyle({ typeId: "add-bench" }); });
  const sentAt = Date.now();
  for (let i = 0; i <= 8; i++) await a.page.mouse.move(440 + i * 10, 330 + (i % 2) * 6);
  const aSent = await a.page.waitForFunction(() => (window.exit12n.live?.ghostSentAt ?? 0) > 0, null, { timeout: HEAR_MS }).then(() => true, () => false);
  // B hears it and draws its plate
  const plateDrawn = () => b.page.evaluate(() => { const m = window.exit12n.scene?.getObjectByName("live-ghosts"); return { ghosts: window.exit12n.live.ghosts, drawn: m ? m.visible && m.geometry.instanceCount > 0 : false }; });
  const bSaw = await b.page.waitForFunction(() => { const m = window.exit12n.scene?.getObjectByName("live-ghosts"); return window.exit12n.live.ghosts >= 1 && !!m && m.visible && m.geometry.instanceCount > 0; }, null, { timeout: HEAR_MS }).then(() => true, () => false);
  const firstHeard = b.heard.find((m) => !m.gone);
  const seen = await plateDrawn();
  await b.page.evaluate(() => window.exit12n.requestRender());
  await b.page.waitForFunction((n) => window.exit12n.frameStats.frames > n, await b.page.evaluate(() => window.exit12n.frameStats.frames), { timeout: 10_000 }).catch(() => {});
  await b.page.screenshot({ path: out });
  console.log(`screenshot (B sees A's ghost): ${out}`);
  // the relay: A's first ghost frame on its socket to B's first one heard (both seen here, on one clock)
  const firstSaid = a.said.find((m) => !m.gone), aSentAt = firstSaid?.at ?? null;
  const relayMs = firstHeard && aSentAt !== null ? firstHeard.at - aSentAt : null;
  const heardOk = !!firstHeard && firstHeard.typeId === "add-bench" && (nameA == null || firstHeard.name === nameA) && relayMs !== null && relayMs <= RELAY_MS;
  verdict("Ghost seen", aSent && bSaw && heardOk,
    `A sent its first ghost ${aSent && aSentAt !== null ? `${aSentAt - sentAt} ms after the pointer started` : "never"}; B heard ${firstHeard ? `${JSON.stringify({ name: firstHeard.name, typeId: firstHeard.typeId })} ${relayMs} ms after that (at most ${RELAY_MS})` : "nothing"} (A is ${JSON.stringify(nameA)}); B draws ${seen.ghosts} ghost(s), plate drawn: ${seen.drawn}`);
  // A leaves: its page closes, the server drops its socket and tells B the ghost has gone
  const leftAt = Date.now();
  await a.ctx.close();
  const gone = await b.page.waitForFunction(() => window.exit12n.live.ghosts === 0, null, { timeout: GONE_MS }).then(() => true, () => false);
  const goneMsg = b.heard.find((m) => m.gone && m.at >= leftAt);
  verdict("Ghost gone", gone, gone ? `B's ghost went ${Date.now() - leftAt} ms after A left${goneMsg ? " (a gone message)" : " (swept)"}` : `B still draws ${(await plateDrawn()).ghosts} ghost(s) ${GONE_MS / 1000} s after A left`);
  const rowsAfter = await countRows();
  verdict("Nothing saved", rowsAfter === rowsBefore, `${rowsBefore} drawings before, ${rowsAfter} after`);
  if (errors.length) console.log("page errors:\n  " + errors.join("\n  "));
  code = lines.every(Boolean) && errors.length === 0 ? 0 : 1;
} catch (e) {
  console.log(`Neighbours: FAIL (${String(e?.message ?? e).split("\n")[0]})`);
} finally {
  await browser.close();
  console.log(`took ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
process.exit(code);
