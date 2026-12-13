// Keep typing a voted proposal’s note through a delayed fork; save a name on Enter; keep edits on their proposal.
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
  for (const width of opt("--widths", "390,1280").split(",").map(Number)) for (const field of opt("--fields", "note,label").split(",")) for (const quickClick of opt("--cases", "save,quick-click").split(",").map(c => c === "quick-click")) {
    const name = `${width}-${quickClick ? "quick-click" : "typing"}-${field}`;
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
    const original = await page.evaluate(async (quickClick) => {
      const e = window.exit12n;
      e.tools.setPollMs(0); e.tools.setFlight(null); e.tools.setShowOthers(quickClick);
      e.tools.armCustom("Original name");
      const s = await e.tools.placeDot(e.grid.local.toLatLon(e.rig.pose.x, e.rig.pose.y));
      await e.tools.setNote("Original note");
      e.tools.dismissSuggestion();
      return e.tools.selected();
    }, quickClick);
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
    let other, focus;
    if (quickClick) {
      const otherCoords = await page.evaluate(origin => {
        const e = window.exit12n, target = { x: innerWidth / 2 + 55, y: 340 };
        let [x, y] = origin;
        for (let k = 0; k < 12; k++) {
          const s = e.screenOf(x, y), a = e.screenOf(x + 5, y), b = e.screenOf(x, y + 5);
          const xx = (a.x - s.x) / 5, yx = (a.y - s.y) / 5, xy = (b.x - s.x) / 5, yy = (b.y - s.y) / 5, det = xx * yy - xy * yx;
          if (Math.abs(det) < 1e-9) break;
          const dx = target.x - s.x, dy = target.y - s.y;
          x += (yy * dx - xy * dy) / det; y += (-yx * dx + xx * dy) / det;
        }
        return [x, y, origin[2]];
      }, original.coords[0]);
      const response = await context.request.post(api + "/submissions", { headers, data: {
        ...original, id: crypto.randomUUID(), label: "Someone else's place", note: "Someone else's note",
        coords: [otherCoords],
      } });
      assert(response.ok(), await response.text());
      other = await response.json();
      await page.evaluate(async ([mine, other]) => { const e = window.exit12n; await e.tools.refresh(); for (const s of e.tools.submissions()) if (s.id !== mine && s.id !== other) e.tools.viewerHidden.hide(s.id); e.tools.dismissSuggestion(); await e.tools.modelsSettled(); }, [original.id, other.id]);
      await page.waitForTimeout(300);
      const spotOf = () => page.evaluate(id => {
        const pin = window.exit12n.tools.pinned().find(p => p.id === id || p.ids.includes(id));
        return pin ? { x: pin.headX, y: pin.headY } : null;
      }, other.id);
      let spot = await spotOf();
      assert(spot && spot.x > 0 && spot.x < width && spot.y > 100 && spot.y < 450, `the other proposal has a visible map pin: ${JSON.stringify(spot)}`);
      await page.locator(`#${id}`).fill("");
      await page.keyboard.type(full);
      const typedAt = Date.now();
      // A real map click, with no Tab, Enter or programmatic blur to flush the field first.
      spot = await spotOf();
      assert(await page.evaluate(p => document.elementFromPoint(p.x, p.y)?.tagName === "CANVAS", spot), "the click must land on the map, not a panel or suggestion");
      await page.mouse.click(spot.x, spot.y);
      assert(Date.now() - typedAt < 300, "click the other proposal within 300 ms of typing");
      await page.waitForFunction(otherId => window.exit12n.tools.selected()?.id === otherId, other.id, { timeout: 2000 });
      await page.waitForTimeout(2500);
    } else if (field === "label") {
      await page.locator(`#${id}`).fill("");
      await page.keyboard.type(full);
      await page.keyboard.press("Enter");
      await Promise.race([started, new Promise((_, reject) => setTimeout(() => reject(new Error("Enter did not start the name save")), 4000))]);
      await page.waitForFunction(originalId => window.exit12n.tools.selected()?.forkedFrom === originalId, original.id, { timeout: 10_000 });
    } else {
      await page.locator(`#${id}`).fill("");
      await page.keyboard.type(first, { delay: 30 });
      await Promise.race([started, new Promise((_, reject) => setTimeout(() => reject(new Error("resting in the field did not start the fork save")), 4000))]);
      await page.keyboard.type(during, { delay: 40 });
      await page.waitForFunction(originalId => window.exit12n.tools.selected()?.forkedFrom === originalId, original.id, { timeout: 10_000 });
      assert.equal(await page.evaluate(() => document.activeElement?.id), id, "the caret stays in the same field after the fork");
      await page.keyboard.type(after, { delay: 30 });
      await page.waitForTimeout(1200);
      focus = await page.evaluate(() => ({ id: document.activeElement?.id, value: document.activeElement?.value, caret: document.activeElement?.selectionStart }));
      assert.deepEqual(focus, { id, value: full, caret: full.length }, "all typing and the caret survive the save");
    }
    const list = await context.request.get(api + "/submissions").then(r => r.json());
    const forks = list.filter(s => s.forkedFrom === original.id);
    if (quickClick) {
      assert.equal(list.filter(s => s.forkedFrom === other.id).length, 0, "the click never sends the old field to someone else's proposal");
      assert.deepEqual(list.find(s => s.id === other.id), other, "the other proposal stays unchanged");
    }
    assert.equal(posts, 1, "one fork POST");
    assert.equal(forks.length, 1, "one new proposal");
    assert.equal(forks[0][field], full, "every typed word reaches the API");
    assert.deepEqual(list.find(s => s.id === original.id), voted, "the original content and votes stay unchanged");
    assert.deepEqual(errors, []);
    await page.screenshot({ path: `${shots}/${name}.png` });
    results.push({ name, posts, original: original.id, fork: forks[0].id, field, value: full, caret: focus?.caret, quickClick, other: other?.id });
    console.log(`${name}: PASS (one fork; complete text; original unchanged; correct edit target)`);
    await context.close();
  }
} finally {
  writeFileSync(`${shots}/typing-fork-results.json`, JSON.stringify(results, null, 2));
  await browser.close();
}
