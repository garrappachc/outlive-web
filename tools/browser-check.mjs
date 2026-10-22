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
  await page.goto(process.env.BASE_URL || 'http://127.0.0.1:3030');
  // Menu screens (ui/menu.mjs, a canvas): clicks land on HOT_MENU records by index.
  await page.waitForFunction(() => window.outlive?.menu?.screen === 1);
  const hot = async i => {
    const p = await page.evaluate(i => outlive.menu.hotCentre(i), i);
    await page.mouse.click(p.x, p.y);
    await page.waitForTimeout(100);
  };
  const WELCOME_OK = 12, SINGLE = 13, CUSTOM = 22, LOAD = 23, DELETE = 50, OK = 51, PREVIOUS = 52, START = 164, CONFIG_BACK = 165;
  // The welcome screen (Player ID): its difficulty box keeps the option, Ok leads to Main Menu.
  await fs.mkdir('artifacts', { recursive: true });
  await page.locator('#difficulty').click();
  await page.locator('.drop li').nth(2).click();
  assert.equal(await page.locator('#difficulty .label').textContent(), 'Hard');
  assert.equal(await page.evaluate(async () => (await import('/ui/settings.mjs')).settings.difficulty), 2);
  await page.screenshot({ path: 'artifacts/menu-welcome.png' });
  await page.locator('#difficulty').click();
  await page.locator('.drop li').nth(1).click();
  await hot(WELCOME_OK);
  assert.equal(await page.evaluate(() => outlive.menu.screen), 2);
  await hot(SINGLE);
  await hot(CUSTOM);
  assert.equal(await page.evaluate(() => outlive.menu.screen), 5);
  await page.evaluate(() => outlive.menu.select('duel-map'));
  await page.screenshot({ path: 'artifacts/menu.png' });
  await hot(OK);
  await page.waitForFunction(() => outlive.menu.screen === 6);
  await hot(START);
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
  // Exercise the recovered route editor through real pointer and keyboard events.
  await page.keyboard.press('F10');
  const routePoints = await page.evaluate(() => {
    const s = outlive.simulation, p = s.players[s.player],
      r = document.querySelector('#world').getBoundingClientRect();
    return [[p.x - 2, p.y - 3], [p.x + 1, p.y - 3], [p.x + 2, p.y - 1]].map(([x, y]) => {
      const at = outlive.screenOf({ x, y });
      return { x, y, sx: at.x + r.x, sy: at.y + r.y };
    });
  });
  for (const p of routePoints) await page.mouse.click(p.sx, p.sy);
  await page.mouse.click(routePoints[0].sx, routePoints[0].sy);
  assert.deepEqual(await page.evaluate(() => outlive.simulation.routeList(outlive.simulation.player, 0).points),
    routePoints.map(({ x, y }) => ({ x, y })));
  await page.keyboard.press('t');
  assert.equal(await page.evaluate(() => outlive.simulation.routeList(outlive.simulation.player, 0).mode), 1);
  await page.keyboard.press('s');
  assert.equal(await page.evaluate(() => outlive.simulation.routeList(outlive.simulation.player, 0).points.length), 2);
  await page.mouse.click(routePoints[2].sx, routePoints[2].sy);
  await page.screenshot({ path: 'artifacts/routes.png' });
  await page.keyboard.press('b');
  await page.mouse.click(routePoints[1].sx, routePoints[1].sy);
  assert.equal(await page.evaluate(() => outlive.simulation.routeList(outlive.simulation.player, 1).points.length), 1);
  await page.keyboard.press('p');
  assert.equal(await page.evaluate(() => outlive.simulation.routeList(outlive.simulation.player, 1).points.length), 0);
  await page.keyboard.press('F10');
  await page.mouse.click(routePoints[2].sx, routePoints[2].sy, { button: 'right' });
  assert.ok(await page.evaluate(id => {
    const u = outlive.simulation.entity(id);
    return !!((u.order?.routeFlags ?? u.pending?.[0]?.routeFlags ?? 0) & 128);
  }, coords.id), 'Last route endpoint issues a reverse order');
  // Cargo HOTs dispatch a selected passenger; Unload itself targets the ground.
  const transport = await page.evaluate(async () => {
    const s = outlive.simulation, p = s.players[s.player];
    s.paused = true;
    const c = s.add(8, s.player, p.x, p.y - 6, { alt: 0 }),
      a = s.add(0, s.player, p.x, p.y - 4), b = s.add(0, s.player, p.x + 1, p.y - 4);
    s.storePassenger(c, a);
    s.storePassenger(c, b);
    outlive.select([c.id]);
    const hud = await (await fetch('/assets/interface/hud-hum-640.json')).json(),
      r = document.querySelector('#world').getBoundingClientRect(),
      scale = Math.min(r.width / 640, r.height / 480),
      left = Math.round((r.width / scale - 640) / 2), top = Math.round(r.height / scale - 480),
      point = id => {
        const h = hud.hotspots[id];
        return { x: r.x + (left + h.x + h.w / 2) * scale, y: r.y + (top + h.y + h.h / 2) * scale };
      },
      ground = { x: p.x + 3, y: p.y - 7 }, screen = outlive.screenOf(ground);
    return { c: c.id, a: a.id, b: b.id, first: point(165), second: point(166), unload: point(60),
      ground: { ...ground, sx: screen.x + r.x, sy: screen.y + r.y } };
  });
  await page.waitForTimeout(150);
  await page.mouse.click(transport.second.x, transport.second.y);
  assert.equal(await page.evaluate(id => outlive.simulation.entity(id).order?.targetId, transport.c), transport.b);
  await page.mouse.click(transport.first.x, transport.first.y);
  assert.equal(await page.evaluate(id => outlive.simulation.entity(id).pending?.[0]?.id, transport.c), transport.a);
  await page.evaluate(id => outlive.simulation.issue([id], 'stop'), transport.c);
  await page.mouse.click(transport.unload.x, transport.unload.y);
  assert.equal(await page.evaluate(async () => (await import('/ui/state.mjs')).game.action), 'unload');
  await page.mouse.click(transport.ground.sx, transport.ground.sy);
  assert.deepEqual(await page.evaluate(id => outlive.simulation.entity(id).goal, transport.c),
    { x: transport.ground.x, y: transport.ground.y - 2 });
  const mine = await page.evaluate(async () => {
    const s = outlive.simulation, p = s.players[s.player];
    p.research = [...new Set([...p.research, 28])];
    const e = s.add(0, s.player, p.x - 3, p.y - 5);
    outlive.select([e.id]);
    const hud = await (await fetch('/assets/interface/hud-hum-640.json')).json(),
      r = document.querySelector('#world').getBoundingClientRect(),
      scale = Math.min(r.width / 640, r.height / 480),
      left = Math.round((r.width / scale - 640) / 2), top = Math.round(r.height / scale - 480),
      h = hud.hotspots[33];
    return { id: e.id, button: { x: r.x + (left + h.x + h.w / 2) * scale,
      y: r.y + (top + h.y + h.h / 2) * scale } };
  });
  await page.waitForTimeout(150);
  await page.mouse.click(mine.button.x, mine.button.y);
  assert.equal(await page.evaluate(async () => (await import('/ui/state.mjs')).game.action), 'landMine');
  await page.mouse.click(transport.ground.sx, transport.ground.sy);
  assert.deepEqual(await page.evaluate(id => {
    const o = outlive.simulation.entity(id).order;
    return [o.kind, o.x, o.y, o.index, o.progress];
  }, mine.id), ['layMine', transport.ground.x, transport.ground.y, 0, 0]);
  await page.mouse.click(mine.button.x, mine.button.y);
  await page.keyboard.down('Shift');
  await page.mouse.click(transport.ground.sx, transport.ground.sy);
  await page.keyboard.up('Shift');
  assert.equal(await page.evaluate(id => outlive.simulation.entity(id).pending?.[0]?.kind, mine.id), 'layMine');
  const freeze = await page.evaluate(async at => {
    const s = outlive.simulation, p = s.players[s.player];
    p.research = [...new Set([...p.research, 107])];
    const e = s.add(25, s.player, at.x, at.y, { dir: 6 });
    outlive.select([e.id]);
    const hud = await (await fetch('/assets/interface/hud-hum-640.json')).json(),
      r = document.querySelector('#world').getBoundingClientRect(),
      scale = Math.min(r.width / 640, r.height / 480),
      left = Math.round((r.width / scale - 640) / 2), top = Math.round(r.height / scale - 480),
      h = hud.hotspots[156];
    return { id: e.id, button: { x: r.x + (left + h.x + h.w / 2) * scale,
      y: r.y + (top + h.y + h.h / 2) * scale } };
  }, transport.ground);
  await page.waitForTimeout(150);
  await page.mouse.click(freeze.button.x, freeze.button.y);
  assert.equal(await page.evaluate(async () => (await import('/ui/state.mjs')).game.action), 'freezeDevices');
  await page.mouse.click(transport.ground.sx, transport.ground.sy);
  assert.equal(await page.evaluate(id => outlive.simulation.entity(id).order?.freezeState, freeze.id), 0x53);
  await page.mouse.click(freeze.button.x, freeze.button.y);
  await page.keyboard.down('Shift');
  await page.mouse.click(transport.ground.sx, transport.ground.sy);
  await page.keyboard.up('Shift');
  assert.equal(await page.evaluate(id => outlive.simulation.entity(id).pending?.[0]?.kind, freeze.id), 'freezeDevices');
  await page.evaluate(id => {
    const s = outlive.simulation, e = s.entity(id);
    s.freezeTick(e);
    s.freezeAnimationTick(e);
  }, freeze.id);
  await page.waitForTimeout(150);
  assert.deepEqual(await page.evaluate(async id => {
    const e = outlive.simulation.entity(id), a = (await import('/ui/animation.mjs')).anims.get(id)?.parts[1];
    return [e.order.freezeState, a?.anim, a?.idx];
  }, freeze.id), [0x54, 2, 1]);
  await page.screenshot({ path: 'artifacts/freeze-device.png' });
  const airstrike = await page.evaluate(async at => {
    const s = outlive.simulation, p = s.players[s.player];
    p.research = [...new Set([...p.research, 34])];
    const e = s.add(8, s.player, at.x > 5 ? at.x - 4 : at.x + 4, at.y, { alt: 0, dir: 4 });
    e.airstrikeCharge = 100 * 65536;
    outlive.select([e.id]);
    const hud = await (await fetch('/assets/interface/hud-hum-640.json')).json(),
      r = document.querySelector('#world').getBoundingClientRect(),
      scale = Math.min(r.width / 640, r.height / 480),
      left = Math.round((r.width / scale - 640) / 2), top = Math.round(r.height / scale - 480),
      h = hud.hotspots[61];
    return { id: e.id, button: { x: r.x + (left + h.x + h.w / 2) * scale,
      y: r.y + (top + h.y + h.h / 2) * scale } };
  }, transport.ground);
  await page.waitForTimeout(150);
  await page.mouse.click(airstrike.button.x, airstrike.button.y);
  assert.equal(await page.evaluate(async () => (await import('/ui/state.mjs')).game.action), 'airstrike');
  await page.mouse.click(transport.ground.sx, transport.ground.sy);
  assert.deepEqual(await page.evaluate(id => {
    const o = outlive.simulation.entity(id).order;
    return [o.kind, o.phase, o.x, o.y];
  }, airstrike.id), ['airstrike', 'outbound', transport.ground.x, Math.max(1, transport.ground.y - 2)]);
  await page.mouse.click(airstrike.button.x, airstrike.button.y);
  await page.keyboard.down('Shift');
  await page.mouse.click(transport.ground.sx, transport.ground.sy);
  await page.keyboard.up('Shift');
  assert.equal(await page.evaluate(id => outlive.simulation.entity(id).pending?.[0]?.kind, airstrike.id), 'airstrike');
  const leech = await page.evaluate(async () => {
    const s = outlive.simulation, p = s.players[s.player], b = s.owned().find(e => e.type === 12);
    p.research = [...new Set([...p.research, 112])];
    const e = s.add(27, s.player, b.x - 4, b.y);
    outlive.select([e.id]);
    const hud = await (await fetch('/assets/interface/hud-hum-640.json')).json(),
      r = document.querySelector('#world').getBoundingClientRect(),
      scale = Math.min(r.width / 640, r.height / 480),
      left = Math.round((r.width / scale - 640) / 2), top = Math.round(r.height / scale - 480),
      h = hud.hotspots[94], target = outlive.screenOf(b);
    return { id: e.id, targetId: b.id, target: { x: target.x + r.x, y: target.y + r.y },
      button: { x: r.x + (left + h.x + h.w / 2) * scale, y: r.y + (top + h.y + h.h / 2) * scale } };
  });
  await page.waitForTimeout(150);
  await page.mouse.click(leech.button.x, leech.button.y);
  assert.equal(await page.evaluate(async () => (await import('/ui/state.mjs')).game.action), 'energySteal');
  await page.mouse.click(leech.target.x, leech.target.y);
  assert.deepEqual(await page.evaluate(id => {
    const o = outlive.simulation.entity(id).order;
    return [o?.kind, o?.targetId];
  }, leech.id), ['energySteal', leech.targetId]);
  await page.mouse.click(leech.button.x, leech.button.y);
  await page.keyboard.down('Shift');
  await page.mouse.click(leech.target.x, leech.target.y);
  await page.keyboard.up('Shift');
  assert.equal(await page.evaluate(id => outlive.simulation.entity(id).pending?.[0]?.kind, leech.id), 'energySteal');
  const incinerator = await page.evaluate(async () => {
    const s = outlive.simulation, p = s.players[s.player], b = s.owned().find(e => e.type === 12);
    p.research = [...new Set([...p.research, 119])];
    const e = s.add(30, s.player, b.x - 5, b.y, { options: { auto: false } });
    e.energy = s.energyMax(e) * 65536; outlive.select([e.id]);
    const hud = await (await fetch('/assets/interface/hud-hum-640.json')).json(),
      r = document.querySelector('#world').getBoundingClientRect(),
      scale = Math.min(r.width / 640, r.height / 480),
      left = Math.round((r.width / scale - 640) / 2), top = Math.round(r.height / scale - 480),
      h = hud.hotspots[100], target = outlive.screenOf(b);
    return { id: e.id, targetId: b.id, energy: e.energy,
      target: { x: target.x + r.x, y: target.y + r.y },
      button: { x: r.x + (left + h.x + h.w / 2) * scale, y: r.y + (top + h.y + h.h / 2) * scale } };
  });
  await page.waitForTimeout(150);
  await page.mouse.click(incinerator.button.x, incinerator.button.y);
  assert.equal(await page.evaluate(async () => (await import('/ui/state.mjs')).game.action), 'incineratorBeam');
  await page.mouse.click(incinerator.target.x, incinerator.target.y);
  assert.deepEqual(await page.evaluate(id => {
    const e = outlive.simulation.entity(id); return [e.order?.kind, e.order?.targetId, e.energy];
  }, incinerator.id), ['incineratorBeam', incinerator.targetId, incinerator.energy]);
  await page.mouse.click(incinerator.button.x, incinerator.button.y);
  await page.keyboard.down('Shift');
  await page.mouse.click(incinerator.target.x, incinerator.target.y);
  await page.keyboard.up('Shift');
  assert.equal(await page.evaluate(id => outlive.simulation.entity(id).pending?.[0]?.kind, incinerator.id), 'incineratorBeam');
  await page.evaluate(() => { outlive.simulation.paused = false; });
  const menu = () =>
    page.evaluate(() => document.getElementById('battle').classList.add('menu-open'));
  await menu();
  // Two saves list newest first (ui/saves.mjs, IndexedDB).
  const savesNow = () => page.evaluate(async () => (await import('/ui/saves.mjs')).saves.map(s => s.name));
  const before = (await savesNow()).length;
  await page.locator('#save').click();
  await page.waitForFunction(async n => (await import('/ui/saves.mjs')).saves.length === n, before + 1);
  await page.waitForTimeout(1100);
  await page.locator('#save').click();
  await page.waitForFunction(async n => (await import('/ui/saves.mjs')).saves.length === n, before + 2);
  const named = await savesNow();
  assert.match(named[0], /\d\d:\d\d:\d\d$/);
  assert.notEqual(named[0], named[1]);
  await page.locator('#pause').click();
  assert.equal(await page.evaluate(() => outlive.simulation.paused), true);
  await page.screenshot({ path: 'artifacts/battle.png' });
  await page.locator('#back').click();
  await hot(CONFIG_BACK);
  await hot(PREVIOUS);
  // Load Game (MENU_INFO 4): the saves newest first; Ok loads the selected one, Delete asks.
  await hot(LOAD);
  assert.equal(await page.evaluate(() => outlive.menu.screen), 4);
  assert.deepEqual(
    await page.locator('section[data-screen="load"] .list li').allTextContents(),
    await savesNow(),
  );
  await page.screenshot({ path: 'artifacts/load-game.png' });
  page.once('dialog', d => d.accept());
  await hot(DELETE);
  await page.waitForFunction(async n => (await import('/ui/saves.mjs')).saves.length === n, before + 1);
  assert.deepEqual(await savesNow(), named.slice(1));
  await hot(OK);
  await page.locator('#battle:not(.hidden)').waitFor();
  await menu();
  await page.locator('#back').click();
  // The earlier builds' localStorage slot moves into the store on the next start.
  await page.evaluate(async () => {
    const { saves, readSave, zip } = await import('/ui/saves.mjs'),
      json = await readSave(saves[0].id);
    localStorage.setItem('outlive-save-v1', JSON.stringify({ mapId: JSON.parse(json).mapId, gzip: (await zip(json)).toBase64() }));
  });
  await page.reload();
  await page.waitForFunction(() => window.outlive?.menu?.screen === 1);
  assert.equal((await savesNow()).length, before + 2);
  assert.equal(await page.evaluate(() => localStorage.getItem('outlive-save-v1')), null);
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
  await hot(WELCOME_OK);
  await hot(SINGLE);
  await hot(CUSTOM);
  await page.evaluate(() => outlive.menu.select('forest-map'));
  assert.equal(await page.locator('#explore').isVisible(), false);
  await hot(OK);
  await page.waitForFunction(() => outlive.menu.screen === 6);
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
        routeEditor: true,
        transportControls: true,
        mineControls: true,
        freezeControls: true,
        airstrikeControls: true,
        energyStealControls: true,
        incineratorBeamControls: true,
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
