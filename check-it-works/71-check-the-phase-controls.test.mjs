// Final, short browser pass only. Run through lockf /tmp/exit12n-headless.lock after gaming-now exits 1.
// PHASE_UI_URL is a frozen local Vite; PHASE_ADMIN_TOKEN is a session in its disposable Postgres.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
const url = process.env.PHASE_UI_URL;
if (!url || !/^http:\/\/127\.0\.0\.1:(?:527|535)[0-9]\/$/.test(url)) throw new Error('assigned local frozen stack required');
if (!process.env.PHASE_ADMIN_TOKEN) throw new Error('seed a real local admin session first');
const shots = process.env.PHASE_UI_SHOTS;
if (!shots) throw new Error('PHASE_UI_SHOTS required');
mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const evidence = [];
const failures = [];
try {
  for (const admin of [false, true]) {
    const context = await browser.newContext({ viewport: { width: 1100, height: 800 }, deviceScaleFactor: 1 });
    try {
      await context.addInitScript(({ admin, token }) => {
        localStorage.setItem('exit12n.name.asked', '1');
        if (admin) localStorage.setItem('exit12n.session', token);
      }, { admin, token: process.env.PHASE_ADMIN_TOKEN });
      const page = await context.newPage();
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.exit12n?.state?.phase === 'ready' && window.exit12n.state.me, null, { timeout: 120000 });
      const state = await page.evaluate(() => ({ me: window.exit12n.state.me, phase: window.exit12n.state.myPhase, mapPhase: window.exit12n.state.mapPhase }));
      assert.equal(state.me.admin, admin, 'role must come from the real API');
      // the admin's controls are a section of the account view (the person in the bar), not of Top
      if (admin) { await page.locator('#bar-account-button').click(); await page.waitForSelector('#phase-next', { state: 'visible', timeout: 30000 }); }
      const controls = await page.locator('#phase-prev, #phase-next').count();
      const showAll = await page.locator('#top-show-all').count();
      const words = await page.locator('#phase-words').textContent().catch(() => null);
      evidence.push({ admin, state, controls, showAll, words });
      await page.screenshot({ path: `${shots}/${admin ? 'admin' : 'visitor'}.png` });
      if (admin) {
        assert.equal(controls, 2, 'admin has both directions');
        assert.ok(words?.includes(process.env.PHASE_UI_WORD ?? 'Turn'), 'chosen visitor-facing phase word');
        const before = state.me.phase;
        if (await page.locator('#phase-next').isEnabled()) await page.locator('#phase-next').click();
        if (await page.locator('#phase-prev').isEnabled()) await page.locator('#phase-prev').click();
        const me = await page.evaluate(async () => {
          const token = localStorage.getItem('exit12n.session');
          const response = await fetch('/api/me', { headers: { 'X-Voter-Id': 'phase-final-ui-check', Authorization: 'Bearer ' + token } });
          return response.json();
        });
        assert.equal(me.phase, before, 'admin browsing must not alter stored phase');
      } else {
        assert.equal(controls, 0, 'visitor has no phase stepper');
        assert.equal(showAll, 0, 'visitor has no Show all');
        assert.equal(state.me.phase, 0, 'newcomer starts at zero');
      }
    } catch (error) { failures.push({ admin, error: String(error) }); }
    finally { await context.close(); }
  }
} finally {
  writeFileSync(`${shots}/evidence.json`, JSON.stringify({ evidence, failures }, null, 2));
  await browser.close();
}

assert.deepEqual(failures, [], JSON.stringify(failures));
