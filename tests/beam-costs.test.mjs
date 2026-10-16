import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Simulation } from '../public/simulation.mjs';
const read = name => fs.readFileSync(new URL(`../public/assets/${name}`, import.meta.url));
const types = JSON.parse(read('units.json')),
  research = JSON.parse(read('research.json')),
  move = read('raw/MOVE.bin'),
  rangeMask = read('raw/GUARD_MSK.bin').subarray(0, 16384);
function game() {
  const s = new Simulation(
    {
      width: 32,
      height: 32,
      tiles: Array(1024).fill(0),
      source: { filename: 'beam-costs' },
      players: [{ id: 0 }, { id: 1 }],
      objects: [],
    },
    types,
    { ai: false, fog: false, move, rangeMask },
  );
  s.initResearch(research);
  s.players[0].research.push(119);
  return s;
}
function beamFixture() {
  const s = game(),
    e = s.add(30, 0, 6, 6, { dir: 0, dir1: 0, options: { auto: false } }),
    target = s.add(6, 0, 24, 24);
  e.energy = s.energyMax(e) * 65536;
  return { s, e, target };
}
const fire = (s, e) => {
  for (let i = 0; i < 1500 && !e.fired; i++) s.tick();
  assert.ok(e.fired, 'approach and aim must complete');
};

test('Beam accepts a distant friendly target, approaches, aims, spends energy and stops once', () => {
  const { s, e, target } = beamFixture();
  assert.equal(s.incineratorBeam(e.id, target.id), true);
  assert.equal(s.projectiles.length, 0);
  const initial = e.energy;
  s.tick();
  assert.equal(e.energy, initial);
  fire(s, e);
  assert.ok(s.targetInReach(e, target));
  assert.equal(e.energy, 0);
  assert.equal(e.cooldowns[0], 28);
  assert.equal(e.order, null);
  assert.equal(s.projectiles.filter(p => p.type === 166).length, 1);
});

test('Beam approach and pending commands survive save/load without changing the firing tick', () => {
  const { s, e, target } = beamFixture();
  s.incineratorBeam(e.id, target.id);
  s.issue([e.id], 'move', { x: 4, y: 4 }, 0, false, true);
  for (let i = 0; i < 15; i++) s.tick();
  const restored = game();
  restored.load(s.save());
  const other = restored.entity(e.id);
  fire(s, e);
  fire(restored, other);
  assert.deepEqual(JSON.parse(JSON.stringify(other)), JSON.parse(JSON.stringify(e)));
  assert.deepEqual(restored.projectiles, s.projectiles);
  s.tick();
  assert.equal(e.order.kind, 'move');
});

test('Beam validates research and charge when queued commands execute, using the original owner', () => {
  const { s, e, target } = beamFixture();
  e.originalOwner = 1;
  assert.notEqual(s.incineratorBeam(e.id, target.id), true);
  s.players[1].research.push(119);
  s.issue([e.id], 'move', { x: 8, y: 6 });
  e.energy = 0;
  assert.equal(s.incineratorBeam(e.id, target.id, 0, true), true);
  s.stopOrder(e);
  s.tick();
  assert.notEqual(e.order?.kind, 'incineratorBeam');
  assert.equal(s.projectiles.length, 0);
});

test('a deferred Beam whose target died still replaces the interrupted command, then ends', () => {
  const { s, e, target } = beamFixture();
  s.issue([e.id], 'move', { x: 20, y: 6 });
  e.ordersEnabled = false;
  assert.equal(s.incineratorBeam(e.id, target.id), true);
  target.hp = 0;
  e.ordersEnabled = true;
  s.tick();
  assert.equal(e.order, null);
  assert.equal(s.projectiles.length, 0);
  assert.equal(e.energy, s.energyMax(e) * 65536);
});

test('Beam waits through turning, ignores primary cooldown, and stops without payment on allocation failure', () => {
  const { s, e, target } = beamFixture();
  s.restoreUnit(target, 8, 6);
  s.incineratorBeam(e.id, target.id);
  const initial = e.energy;
  e.cooldowns[0] = 100;
  s.incineratorAction(e);
  assert.equal(e.energy, initial);
  assert.equal(e.order.kind, 'incineratorBeam');
  e.dir1 = e.wantDir1;
  s.effects = Array.from({ length: 4094 }, () => ({ type: 98, end: Infinity }));
  s.incineratorAction(e);
  assert.equal(e.order, null);
  assert.equal(e.energy, initial);
  assert.equal(e.cooldowns[0], 100);
  assert.equal(s.projectiles.length, 0);
  s.effects = [];
  s.incineratorBeam(e.id, target.id);
  s.incineratorAction(e);
  assert.equal(e.energy, 0);
  assert.equal(e.cooldowns[0], 28);
});

test('lost targets and charge end Beam without firing or consuming its pending queue', () => {
  for (const loss of ['target', 'charge']) {
    const { s, e, target } = beamFixture();
    s.restoreUnit(target, 8, 6);
    s.incineratorBeam(e.id, target.id);
    s.issue([e.id], 'move', { x: 4, y: 4 }, 0, false, true);
    if (loss === 'target') target.hp = 0;
    else e.energy = 0;
    for (let i = 0; i < 30 && e.order; i++) s.tick();
    assert.equal(e.order, null);
    assert.equal(s.projectiles.length, 0);
    assert.equal(e.pending[0].kind, 'move');
  }
});

test('automatic Beam preserves the movement continuation before already queued commands', () => {
  const { s, e, target } = beamFixture();
  target.owner = 1;
  e.cands = [target.id];
  e.autoTarget = null;
  s.issue([e.id], 'patrol', { x: 20, y: 20 });
  e.pathStatus = 0;
  s.issue([e.id], 'move', { x: 4, y: 4 }, 0, false, true);
  s.autoIncinerator(e);
  assert.equal(e.order.kind, 'incineratorBeam');
  assert.deepEqual(
    e.pending.map(p => [p.kind, p.x, p.y]),
    [
      ['attackMove', 20, 20],
      ['patrol', 6, 6],
      ['move', 4, 4],
    ],
  );
  assert.equal(s.projectiles.length, 0);
  const restored = game();
  restored.load(s.save());
  assert.deepEqual(restored.entity(e.id).pending, JSON.parse(JSON.stringify(e.pending)));
});

test('automatic Beam is gated by native casting states and rejects the selected invulnerable target', () => {
  const { s, e, target } = beamFixture();
  target.owner = 1;
  e.cands = [target.id];
  for (const kind of ['attack', 'escort', 'explore', 'retreat']) {
    e.order = { kind, targetId: target.id };
    e.pathStatus = 0;
    s.autoIncinerator(e);
    assert.equal(e.order.kind, kind);
  }
  e.order = null;
  e.pathStatus = 3;
  s.autoIncinerator(e);
  assert.equal(e.order, null);
  e.pathStatus = 0;
  target.type = 7;
  target.active = true;
  s.autoIncinerator(e);
  assert.equal(e.order, null);
});

test('path costs apply immediately, saturate per event, persist across ticks/saves, and include map borders', () => {
  const s = game(),
    clouds = [];
  for (let i = 0; i < 26; i++)
    clouds.push(s.spawnCloud({ x: 0, y: 0, radius: 1, attack: 0, ticks: 9 }));
  assert.equal(s.pathCost(0, 0, 0), 250);
  assert.equal(s.pathCost(1, 0, 0), 250);
  s.cloudPathCost(clouds.pop(), -10);
  s.clouds.pop();
  assert.equal(
    s.pathCost(0, 0, 0),
    240,
    '25 remaining effects cannot reconstruct saturation history',
  );
  s.pathTick();
  s.radioactiveCell(s.add(29, 0, 10, 10));
  assert.equal(s.pathCost(0, 0, 0), 240);
  const restored = game();
  restored.load(s.save());
  assert.deepEqual(restored.pathCosts, s.pathCosts);
  const invalid = JSON.parse(s.save());
  invalid.pathCosts[0] = 0;
  assert.throws(() => restored.load(invalid), /path costs/);
});

test('all cloud types keep costs through fading, stop damage pulses, and restore their fade on load', () => {
  for (const variant of [{ gas: true }, { leak: true }, {}]) {
    const s = game(),
      target = s.add(6, 0, 10, 10),
      c = s.spawnCloud({ x: 10, y: 10, owner: 1, radius: 1, attack: 2, ticks: 1, ...variant });
    s.cloudTick();
    const hp = target.hp;
    assert.equal(c.fadeAnimation, 2);
    assert.equal(s.pathCost(1, 10, 10), 11);
    s.cloudTick();
    assert.equal(target.hp, hp);
    const restored = game();
    restored.load(s.save());
    for (let i = 0; i < 100 && s.clouds.length; i++) {
      s.cloudFadeTick();
      restored.cloudFadeTick();
      assert.deepEqual(restored.pathCosts, s.pathCosts);
      assert.deepEqual(restored.clouds, s.clouds);
    }
    assert.equal(s.clouds.length, 0);
    assert.equal(s.pathCost(1, 10, 10), 1);
  }
});

test('tree cost enters on ignition, stays through smouldering, and leaves on smoking or death', () => {
  const s = game(),
    tree = s.add(224, 8, 0, 0);
  tree.hp = s.type(tree).fire.burnAt - 1;
  s.treeTick(tree);
  assert.equal(tree.fire, 5);
  assert.equal(s.pathCost(1, 0, 0), 11);
  assert.equal(s.pathCost(0, 0, 0), 1);
  tree.hp = s.type(tree).fire.burntAt - 1;
  s.slowCount = 2;
  s.treeTick(tree);
  assert.equal(tree.fire, 6);
  tree.smoulder = 0;
  s.treeTick(tree);
  assert.equal(tree.fire, 7);
  assert.equal(s.pathCost(1, 0, 0), 1);
  const other = s.add(224, 8, 10, 10);
  other.hp = s.type(other).fire.burnAt - 1;
  s.treeTick(other);
  s.applyDamage(other, 65535);
  assert.equal(s.pathCost(1, 10, 10), 1);
});

test('legacy saves reconstruct hazard costs only once; new saves retain their event history', () => {
  const s = game();
  s.spawnCloud({ x: 0, y: 0, radius: 1, attack: 0, ticks: 10 });
  const saved = JSON.parse(s.save());
  delete saved.pathCosts;
  const restored = game();
  restored.load(saved);
  assert.equal(restored.pathCost(0, 0, 0), 11);
  restored.changePathCost(0, 0, 0, 1, -10);
  restored.pathTick();
  assert.equal(restored.pathCost(0, 0, 0), 1);
  const again = game();
  again.load(restored.save());
  assert.equal(again.pathCost(0, 0, 0), 1);
});
