// Prove the voted-content fork against a local API, with a real mouse drag before and after a vote arrives.
// Run under /tmp/exit12n-headless.lock; --url and --api must both be loopback addresses.
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
const args = process.argv.slice(2);
const opt = (k, d) => args.includes(k) ? args[args.indexOf(k) + 1] : d;
const url = opt("--url", "http://127.0.0.1:5276/");
const api = opt("--api", "http://127.0.0.1:5356/api");
const shots = opt("--shots", "../shots");
for (const address of [url, api]) assert(["localhost", "127.0.0.1", "[::1]"].includes(new URL(address).hostname), "local stack required");
mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ["--mute-audio", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-webgl"] });
const results = [];
try {
  for (const width of [390, 1280]) for (const colorScheme of ["light", "dark"]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, colorScheme, reducedMotion: "reduce" });
    const page = await context.newPage();
    const errors = [], refusals = [];
    await context.route("**/*", (route) => {
      const r = route.request();
      if (!["GET", "HEAD", "OPTIONS"].includes(r.method()) && !["localhost", "127.0.0.1", "[::1]"].includes(new URL(r.url()).hostname)) return route.abort("blockedbyclient");
      return route.continue();
    });
    page.on("pageerror", e => errors.push(e.message));
    page.on("response", r => { if (r.status() === 409 && r.request().method() === "PUT") refusals.push(r.url()); });
    await page.addInitScript(() => {
      localStorage.setItem("exit12n.name.asked", "1");
      new MutationObserver(() => document.getElementById("prompt-not-now")?.click()).observe(document, { childList: true, subtree: true });
    });
    await page.goto(url);
    await page.waitForFunction(() => window.exit12n?.state.phase === "ready" && !!window.exit12n.tools.me(), null, { timeout: 240_000 });
    await page.evaluate(() => { window.exit12n.tools.setPollMs(0); window.exit12n.tools.setFlight(null); window.exit12n.tools.setShowOthers(false); });
    const voter = `lock-browser-${width}-${colorScheme}-${Date.now()}`;
    const enrol = await context.request.post(api + "/device", { headers: { "X-Voter-Id": voter } });
    assert(enrol.ok(), await enrol.text());
    const { token } = await enrol.json();
    const headers = { "X-Voter-Id": voter, "X-Device-Token": token };
    for (const midEdit of [false, true]) {
      const name = `${width}-${colorScheme}-${midEdit ? "mid-edit" : "already-voted"}`;
      const original = await page.evaluate(async (midEdit) => {
        const e = window.exit12n;
        e.tools.select(null);
        e.rig.goTo({ ...e.rig.target, x: e.rig.target.x + (midEdit ? 40 : 0), distance: 100 }, false);
        e.tools.setMode("place");
        await e.tools.setStyle({ typeId: "create-your-own", widthM: 6, shape: "square" });
        const { x, y } = e.rig.pose;
        const dot = await e.tools.placeDot(e.grid.local.toLatLon(x, y));
        await e.tools.setNote("The creator's note");
        e.tools.setMode("select");
        e.tools.select(dot.id);
        return e.tools.selected();
      }, midEdit);
      const vote = async () => {
        const response = await context.request.post(`${api}/submissions/${original.id}/vote`, { headers, data: { dir: -1 } });
        assert(response.ok(), await response.text());
        return response.json();
      };
      let voted;
      if (!midEdit) {
        voted = await vote();
        await page.evaluate(() => window.exit12n.tools.refresh());
        await page.getByText("Others have voted on this, so your changes make a new proposal.", { exact: true }).waitFor({ state: "visible" });
        await page.screenshot({ path: `${shots}/${name}-line.png` });
      }
      await page.evaluate(() => window.exit12n.tools.modelsSettled());
      await page.waitForTimeout(500);
      const pin = await page.evaluate(id => {
        const e = window.exit12n;
        const p = e.tools.pinned().find(p => p.id === id || p.ids.includes(id));
        return p ? { x: p.headX, y: p.headY } : null;
      }, original.id);
      assert(pin && pin.x > 0 && pin.x < width && pin.y > 0 && pin.y < 650, `visible pin: ${JSON.stringify(pin)}`);
      const drop = { x: pin.x + (pin.x + 70 < width - 20 ? 70 : -70), y: pin.y - 30 };
      await page.mouse.move(pin.x, pin.y);
      await page.mouse.down();
      await page.mouse.move(pin.x + (drop.x - pin.x) / 2, pin.y - 15, { steps: 4 });
      if (midEdit) {
        assert(await page.evaluate(() => window.exit12n.tools.busy()), "a real edit must be underway before B votes");
        voted = await vote();
      }
      await page.mouse.move(drop.x, drop.y, { steps: 4 });
      const previewDrop = await page.evaluate(id => window.exit12n.tools.submissions().find(s => s.id === id).coords[0].slice(0, 2), original.id);
      await page.mouse.up();
      await page.waitForFunction(id => window.exit12n.tools.submissions().some(s => s.forkedFrom === id), original.id, { timeout: 20_000 });
      const list = await context.request.get(api + "/submissions").then(r => r.json());
      const kept = list.find(s => s.id === original.id), fork = list.find(s => s.forkedFrom === original.id);
      assert.deepEqual(kept, voted, "the original content and every vote stay exactly as they were");
      assert.deepEqual(fork.coords[0].slice(0, 2), previewDrop, "the new proposal is exactly where the drag preview was dropped");
      assert.equal(fork.authorId, original.authorId);
      assert.equal(fork.note, original.note);
      assert.equal(fork.votes.length, 1);
      assert.equal(fork.votes[0].dir, 1);
      assert(Math.hypot(fork.coords[0][0] - original.coords[0][0], fork.coords[0][1] - original.coords[0][1]) > 1, "the fork moved to the drop");
      assert.equal(await page.evaluate(() => window.exit12n.tools.selected()?.id), fork.id);
      if (midEdit) assert(refusals.some(u => u.endsWith(original.id)), "the mid-edit PUT must really be refused by the API");
      await page.screenshot({ path: `${shots}/${name}-fork.png` });
      await page.evaluate(id => window.exit12n.tools.select(id), original.id);
      await page.getByText("Others have voted on this, so your changes make a new proposal.", { exact: true }).waitFor({ state: "visible" });
      await page.screenshot({ path: `${shots}/${name}-original.png` });
      results.push({ name, original: original.id, fork: fork.id, originalCoords: kept.coords, forkCoords: fork.coords, votes: kept.votes, refusedPut: midEdit });
      console.log(`${name}: PASS (original and votes unchanged; fork owns the drop and note; line visible)`);
    }
    assert.deepEqual(errors, [], "no page errors");
    await context.close();
  }
} finally {
  writeFileSync(`${shots}/voted-lock-results.json`, JSON.stringify(results, null, 2));
  await browser.close();
}
