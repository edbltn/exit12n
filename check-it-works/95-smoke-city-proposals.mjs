// Read-only first-load checks for the shared map: all turns visible, city seeds ranked, no example UI.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';
const args = process.argv.slice(2);
const opt = (name, fallback) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
const url = opt('--url', 'http://localhost:5190/');
const out = opt('--out', 'shots/shared-map');
const fixturePath = opt('--fixture', '');
if (fixturePath && !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw Error('Fixtures require loopback');
const fixture = fixturePath ? JSON.parse(readFileSync(fixturePath, 'utf8')) : null;
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ['--mute-audio', '--use-angle=metal', '--enable-gpu'] });
try {
 for (const width of [390, 1280]) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width === 390, hasTouch: width === 390 });
  const page = await context.newPage(); const errors = []; let blockedWrites = 0;
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/**', route => {
   const request = route.request();
   if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method())) { blockedWrites++; return route.abort('blockedbyclient'); }
   if (fixture && new URL(request.url()).pathname.endsWith('/api/submissions')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fixture) });
   return route.continue();
  });
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.exit12n?.state.terrainLoaded && window.exit12n.state.structuresLoaded && window.exit12n.state.streetsLoaded && window.exit12n.tools && window.exit12n.state.topMap, null, { timeout: 120000 });
  const state = await page.evaluate(() => {
   const e = window.exit12n, rows = e.state.submissions, joints = e.tools.joints();
   const end = Math.max(0, ...rows.map(s => (s.phase ?? 0) + 1), ...rows.flatMap(s => s.votes.map(v => v.phase ?? 0)), ...joints.flatMap(j => j.votes.map(v => v.phase ?? 0)));
   return { error: e.state.error, phase: e.state.topMap.phase, end, rows, eligible: e.tools.eligibleRows().map(s => s.id), selected: e.state.topMap.selected, scores: e.state.topMap.scores, voteMode: e.state.voteMode, names: rows.flatMap(s => s.votes.filter(v => v.systemSeed).map(v => v.name)) };
  });
  assert.equal(state.error, undefined); assert.equal(state.voteMode, false, 'all turns can be seen while adding proposals remains enabled');
  assert.equal(state.phase, state.end, 'the map loads at the final turn');
  assert(state.rows.every(s => state.eligible.includes(s.id)), 'no turn is excluded from eligible proposals');
  const city = state.rows.filter(s => s.authorId === 'system:ville-de-montreal');
  for (const row of city) {
   assert.equal(row.votes.filter(v => v.systemSeed).length, 1);
   assert.equal(row.votes.find(v => v.systemSeed).dir, 1);
   assert(row.votes.find(v => v.systemSeed).systemSeed.source.startsWith('https://montreal.ca/'));
   assert(state.selected.includes(row.id), `city proposal ranked: ${row.label}`);
   assert(state.scores[row.id] >= 1);
  }
  assert(state.names.every(n => n === 'City proposal (implicit vote)'));
  assert.equal(await page.locator('#public-plan-intro, #public-plan-examples, [data-public-examples]').count(), 0);
  assert(!/Example:|no votes have been cast yet|Approximate example locations/.test(await page.locator('body').innerText()));
  assert(await page.locator('.one-bar').isVisible());
  assert(await page.locator('#scene canvas').first().isVisible());
  assert.equal(await page.evaluate(() => document.querySelector('#scene').getBoundingClientRect().top), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.screenshot({ path: `${out}/${width}.png` });
  assert.deepEqual(errors, []);
  console.log(`${width}px: PASS (shared UI, ${state.rows.length} proposals across every turn, final turn ${state.end}, ${city.length} city proposals ranked; ${blockedWrites} writes blocked)`);
  await context.close();
 }
} finally { await browser.close(); }
