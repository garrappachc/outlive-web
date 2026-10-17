import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Simulation } from '../public/simulation.mjs';
import { pruneSelection } from '../public/ui/visibility.mjs';

const types = JSON.parse(fs.readFileSync(new URL('../public/assets/units.json', import.meta.url)));
const rangeMask = new Uint8Array(fs.readFileSync(new URL('../public/assets/raw/GUARD_MSK.bin', import.meta.url))).subarray(0, 16384);
function fixture(fog = true) {
  return new Simulation({
    width: 32, height: 32, tiles: Array(1024).fill(0), objects: [],
    players: [{ id: 0 }, { id: 1 }],
  }, types, { ai: false, fog, rangeMask });
}

for (const type of [0, 12]) {
  test(`selected enemy type ${type} is removed when sight is lost and stays deselected`, () => {
    const sim = fixture(), scout = sim.add(0, 0, 10, 10), enemy = sim.add(type, 1, 11, 10);
    sim.refreshFog();
    let selected = pruneSelection(sim, [enemy.id]);
    assert.deepEqual(selected, [enemy.id]);
    scout.x = scout.y = 28;
    sim.refreshFog();
    assert.ok(sim.explored[10 * 32 + 11], 'enemy location remains explored');
    selected = pruneSelection(sim, selected);
    assert.deepEqual(selected, []);
    scout.x = scout.y = 10;
    sim.refreshFog();
    assert.deepEqual(pruneSelection(sim, selected), []);
  });
}

test('building stays selected until its last visible footprint cell leaves sight', () => {
  const sim = fixture(), enemy = sim.add(12, 1, 10, 10);
  sim.visible.fill(0);
  const edge = sim.cells(enemy.type, enemy.x, enemy.y).find(c => c.x !== 10 || c.y !== 10);
  assert.ok(edge);
  sim.visible[edge.y * 32 + edge.x] = 1;
  assert.deepEqual(pruneSelection(sim, [enemy.id]), [enemy.id]);
  sim.visible.fill(0);
  assert.deepEqual(pruneSelection(sim, [enemy.id]), []);
});

test('own units remain selected; missing, dead and contained units are removed', () => {
  const sim = fixture(), own = sim.add(0, 0, 10, 10), enemy = sim.add(0, 1, 20, 20);
  assert.deepEqual(pruneSelection(sim, [own.id, enemy.id, 999]), [own.id]);
  for (const state of [{ carriedBy: 99 }, { repairFacility: 99 }, { hp: 0 }]) {
    Object.assign(own, { carriedBy: null, repairFacility: null, hp: 100 }, state);
    assert.deepEqual(pruneSelection(sim, [own.id]), []);
  }
});

test('disabling fog preserves enemy unit and building selections', () => {
  const sim = fixture(false), ids = [0, 12].map(type => sim.add(type, 1, 20, 20).id);
  sim.refreshFog();
  assert.deepEqual(pruneSelection(sim, ids), ids);
});
