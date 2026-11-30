// Verify the Montréal first view with bundled headless Chromium; live is read-only.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
const args = process.argv.slice(2);
const option = (name, fallback) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
const url = option('--url', 'http://127.0.0.1:5196/pere-marquette/');
const out = option('--out', 'shots/pere-marquette');
const writes = args.includes('--local-vote');
if (writes && !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw Error('--local-vote requires loopback');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ['--mute-audio', '--use-angle=metal', '--enable-gpu'] });
try {
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width === 390, hasTouch: width === 390 });
    const page = await context.newPage(); const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/submissions**', route => {
      const mutation = !['GET', 'HEAD', 'OPTIONS'].includes(route.request().method());
      const loopbackApi = ['localhost', '127.0.0.1'].includes(new URL(route.request().url()).hostname);
      if (mutation && (!writes || !loopbackApi)) return route.abort('blockedbyclient');
      return route.continue();
    });
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction(() => window.exit12n?.state?.terrainLoaded && window.exit12n.state.structuresLoaded && window.exit12n.state.streetsLoaded && window.exit12n?.tools, null, { timeout: 120000 });
    await page.waitForSelector('.public-example', { timeout: 60000 });
    const state = await page.evaluate(() => ({ rows: window.exit12n.state.submissions, error: window.exit12n.state.error, showAll: window.exit12n.state.showAll }));
    assert.equal(state.error, undefined); assert.equal(state.showAll, true);
    const examples = state.rows.filter(row => row.authorId === 'public-plan-example');
    assert.equal(examples.length, 5);
    const visible = await page.evaluate(() => window.exit12n.tools.visible().map(s => s.id));
    assert(examples.every(s => visible.includes(s.id)), 'every example is visible on the map');
    assert(examples.every(row => row.label.startsWith('Example: ') && row.note.includes('https://montreal.ca/')));
    if (writes) assert(examples.every(row => row.votes.length === 0));
    assert.equal(await page.locator('.public-example').count(), 5);
    const first = page.locator('.public-example').first();
    await first.getByRole('button', { name: /^For:/ }).scrollIntoViewIfNeeded();
    assert(await first.getByRole('button', { name: /^For:/ }).isVisible());
    assert(await first.getByRole('button', { name: /^Against:/ }).isVisible());
    assert.equal(await page.locator('.public-example a').count(), 5);
    assert(await page.locator('#public-plan-intro').isVisible());
    assert(await page.locator('#scene canvas').first().isVisible());
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    assert.equal(overflow, false);
    if (writes && width === 390) {
      const id = await first.getAttribute('data-example-id');
      await first.getByRole('button', { name: /^For:/ }).click();
      await page.waitForFunction(id => window.exit12n.state.submissions.find(row => row.id === id)?.votes.length === 1, id);
      assert((await page.locator('#public-plan-intro').innerText()).includes('visitor votes'));
      await page.locator(`[data-example-id="${id}"]`).getByRole('button', { name: /^For:/ }).click();
      await page.waitForFunction(id => window.exit12n.state.submissions.find(row => row.id === id)?.votes.length === 0, id);
      console.log('Local vote and undo: PASS');
    }
    await page.screenshot({ path: `${out}/${width}.png` });
    if (writes && width === 1280) {
      const created = await page.evaluate(async () => {
        const tools = window.exit12n.tools;
        tools.select(null); tools.setMode('place'); await tools.setStyle({ typeId: 'add-bench' });
        const row = await tools.placeDot({ lat: 45.54030, lon: -73.59425 });
        await tools.setNote('Local verification only');
        return { id: row.id, type: row.typeId, saved: tools.submissions().some(s => s.id === row.id) };
      });
      assert.equal(created.type, 'add-bench'); assert.equal(created.saved, true);
      console.log(`Local resident proposal: PASS (${created.id}; retained only in the disposable local database)`);
    }
    assert.deepEqual(errors, []);
    console.log(`${width}px: PASS (map, five sourced examples, voting controls, no horizontal overflow; ${examples.flatMap(s => s.votes).length} votes)`);
    await context.close();
  }
} finally { await browser.close(); }
