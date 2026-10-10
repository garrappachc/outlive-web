// Use an installed Playwright module: PLAYWRIGHT_MODULE=/absolute/path/index.mjs
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }),
    errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  await page.goto('http://127.0.0.1:3030');
  // Menu screens: Main → Single Player → Custom Map (buttons carry data-go).
  const go = (from, to) => page.locator(`section[data-screen="${from}"] [data-go="${to}"]`).click();
  await go('main', 'single');
  await go('single', 'custom');
  await page.locator('#play:not([disabled])').waitFor();
  await fs.mkdir('artifacts', { recursive: true });
  await page.screenshot({ path: 'artifacts/menu.png' });
  assert.equal(await page.locator('#map-select option').count(), 39);
  await page.locator('#play').click();
  await page.locator('#battle:not(.hidden)').waitFor();
  await page.waitForTimeout(1500);
  const coords = await page.evaluate(() => {
    const s = outlive.simulation,
      e = s.owned().find(e => e.type === 0),
      p = outlive.screenOf(e),
      r = document.querySelector('#world').getBoundingClientRect();
    return { x: p.x + r.x, y: p.y + r.y - 12, id: e.id, ex: e.x, ey: e.y };
  });
  await page.mouse.click(coords.x, coords.y);
  await page.waitForTimeout(150);
  assert.deepEqual(await page.evaluate(() => outlive.selection), [coords.id]);
  await page.mouse.click(coords.x + 110, coords.y + 60, { button: 'right' });
  await page.waitForTimeout(1800);
  assert.ok(
    await page.evaluate(({ id, ex, ey }) => {
      const e = outlive.simulation.entity(id);
      return e.x !== ex || e.y !== ey;
    }, coords),
    'Selected unit moved',
  );
  const menu = () =>
    page.evaluate(() => document.getElementById('battle').classList.add('menu-open'));
  await menu();
  await page.locator('#save').click();
  assert.ok(await page.evaluate(() => localStorage.getItem('outlive-save-v1')));
  await page.locator('#pause').click();
  assert.equal(await page.evaluate(() => outlive.simulation.paused), true);
  await page.screenshot({ path: 'artifacts/battle.png' });
  await page.locator('#back').click();
  await go('custom', 'single');
  await page.locator('#resume').click();
  await page.locator('#battle:not(.hidden)').waitFor();
  await menu();
  await page.locator('#back').click();
  await go('single', 'main');
  await page.locator('#reference').click();
  assert.ok((await page.locator('.unit-card').count()) > 40);
  await page.locator('#unit-filter').fill('Rocket Launcher');
  assert.equal(await page.locator('.unit-card').count(), 1);
  assert.match(await page.locator('.weapon-detail').textContent(), /aircraft/);
  assert.doesNotMatch(await page.locator('.weapon-detail').textContent(), /ground units/);
  await page.locator('#unit-filter').fill('Fighter');
  assert.equal(await page.locator('.weapon-detail').count(), 2);
  assert.match(await page.locator('.weapon-detail').nth(1).textContent(), /40 damage.*aircraft/);
  await page.locator('#unit-filter').fill('Chopper');
  assert.match(await page.locator('.weapon-detail').nth(1).textContent(), /requires research #41/);
  await page.locator('#reference-dialog [data-close]').click();
  await go('main', 'single');
  await go('single', 'custom');
  await page.locator('#map-select').selectOption('forest-map');
  await page.locator('#play:not([disabled])').waitFor();
  await page.locator('#explore').click();
  await page.locator('#battle:not(.hidden)').waitFor();
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'artifacts/forest.png' });
  assert.equal(await page.evaluate(() => outlive.simulation.fog), false);
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify(
      {
        maps: 39,
        selection: true,
        movement: true,
        saveLoad: true,
        pause: true,
        reference: true,
        weaponReference: true,
        forest: true,
        errors,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
