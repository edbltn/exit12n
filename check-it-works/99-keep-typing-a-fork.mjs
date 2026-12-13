// A voted proposal's note/name can keep being typed while its single fork POST takes 1.5 seconds.
// Loopback stack only; run muted repo Chromium under the machine's headless lock.
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
const args = process.argv.slice(2);
const opt = (k, d) => args.includes(k) ? args[args.indexOf(k) + 1] : d;
const url = opt("--url", "http://127.0.0.1:5276/");
const api = opt("--api", "http://127.0.0.1:5356/api");
const shots = opt("--shots", "../shots");
for (const a of [url, api]) assert(["localhost", "127.0.0.1", "[::1]"].includes(new URL(a).hostname), "local stack required");
mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ["--mute-audio", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-webgl"] });
const results = [];
try {
  for (const width of opt("--widths", "390,1280").split(",").map(Number)) for (const field of opt("--fields", "note,label").split(",")) {
    const name = `${width}-typing-${field}`;
    const context = await browser.newContext({ viewport: { width, height: 844 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await context.route("**/*", route => {
      const r = route.request();
      if (!["GET", "HEAD", "OPTIONS"].includes(r.method()) && !["localhost", "127.0.0.1", "[::1]"].includes(new URL(r.url()).hostname)) return route.abort();
      return route.continue();
    });
    await page.addInitScript(() => {
      localStorage.setItem("exit12n.name.asked", "1");
      new MutationObserver(() => document.getElementById("prompt-not-now")?.click()).observe(document, { childList: true, subtree: true });
    });
    await page.goto(url);
    await page.waitForFunction(() => window.exit12n?.state.phase === "ready" && !!window.exit12n.tools.me(), null, { timeout: 240_000 });
    const original = await page.evaluate(async () => {
      const e = window.exit12n;
      e.tools.setPollMs(0); e.tools.setFlight(null); e.tools.setShowOthers(false);
      e.tools.armCustom("Original name");
      const s = await e.tools.placeDot(e.grid.local.toLatLon(e.rig.pose.x, e.rig.pose.y));
      await e.tools.setNote("Original note");
      return e.tools.selected();
    });
    const voter = `typing-${width}-${field}-${Date.now()}`;
    const enrol = await context.request.post(api + "/device", { headers: { "X-Voter-Id": voter } });
    assert(enrol.ok());
    const headers = { "X-Voter-Id": voter, "X-Device-Token": (await enrol.json()).token };
    const voting = await context.request.post(`${api}/submissions/${original.id}/vote`, { headers, data: { dir: 1 } });
    assert(voting.ok());
    const voted = await voting.json();
    await page.evaluate(() => window.exit12n.tools.refresh());
    if (await page.locator("#card-details-button").getAttribute("aria-expanded") === "false") await page.locator("#card-details-button").click();
    const id = field === "note" ? "note" : "pop-name";
    let posts = 0, began;
    const started = new Promise(resolve => { began = resolve; });
    await page.route("**/api/submissions", async route => {
      const r = route.request();
      if (r.method() === "POST" && r.postDataJSON()?.forkedFrom === original.id) {
        posts++;
        began();
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
      await route.continue();
    });
    const first = "A quiet place", during = " under the trees", after = " for everyone";
    const full = first + during + after;
    await page.locator(`#${id}`).fill("");
    await page.keyboard.type(first, { delay: 30 });
    await Promise.race([started, new Promise((_, reject) => setTimeout(() => reject(new Error("resting in the field did not start the fork save")), 4000))]);
    await page.keyboard.type(during, { delay: 40 });
    await page.waitForFunction(originalId => window.exit12n.tools.selected()?.forkedFrom === originalId, original.id, { timeout: 10_000 });
    assert.equal(await page.evaluate(() => document.activeElement?.id), id, "the caret stays in the same field after the fork");
    await page.keyboard.type(after, { delay: 30 });
    await page.waitForTimeout(1200);
    const focus = await page.evaluate(() => ({ id: document.activeElement?.id, value: document.activeElement?.value, caret: document.activeElement?.selectionStart }));
    assert.deepEqual(focus, { id, value: full, caret: full.length }, "all typing and the caret survive the save");
    const list = await context.request.get(api + "/submissions").then(r => r.json());
    const forks = list.filter(s => s.forkedFrom === original.id);
    assert.equal(posts, 1, "one fork POST");
    assert.equal(forks.length, 1, "one new proposal");
    assert.equal(forks[0][field], full, "every typed word reaches the API");
    assert.deepEqual(list.find(s => s.id === original.id), voted, "the original content and votes stay unchanged");
    assert.deepEqual(errors, []);
    await page.screenshot({ path: `${shots}/${name}.png` });
    results.push({ name, posts, original: original.id, fork: forks[0].id, field, value: full, caret: focus.caret });
    console.log(`${name}: PASS (one fork; complete text; original unchanged; caret kept)`);
    await context.close();
  }
} finally {
  writeFileSync(`${shots}/typing-fork-results.json`, JSON.stringify(results, null, 2));
  await browser.close();
}
