import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Simulation } from '../public/simulation.mjs';
import { commandPanelUnavailable, refreshCommandPanel } from '../public/ui/command-panel.mjs';
import { pruneSelection } from '../public/ui/visibility.mjs';
import { removeGroupMember } from '../public/ui/control-groups.mjs';

const types = JSON.parse(fs.readFileSync(new URL('../public/assets/units.json', import.meta.url)));
const rangeMask = new Uint8Array(fs.readFileSync(new URL('../public/assets/raw/GUARD_MSK.bin', import.meta.url))).subarray(0, 16384);
function fixture(fog = true, groups) {
  return new Simulation({
    width: 32, height: 32, tiles: Array(1024).fill(0), objects: [],
    players: [{ id: 0 }, { id: 1 }],
  }, types, {
    ai: false, fog, rangeMask,
    onEntityRemoved: groups && (id => removeGroupMember(groups, id)),
  });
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

test('a Morpher hands off a sole selection but leaves its control groups (0x4e2730)', () => {
  const groups = new Map(), sim = fixture(true, groups), other = sim.add(26, 0, 20, 20);
  const morph = x => {
    const m = sim.add(25, 0, x, 10);
    groups.set('0', [m.id]);
    groups.set('9', [m.id, other.id]);
    sim.refreshFog();
    assert.equal(sim.build(m.id, 47, x, 14), true);
    sim.startConstruction(m, sim.players[0]);
    const site = sim.byId(m.morphedInto);
    assert.equal(site.type, 47);
    return [m, site];
  };
  const [alone, site] = morph(5);
  const state = { sim, selected: [alone.id], action: 'move', actionHot: 17 };
  assert.equal(refreshCommandPanel(state), true);
  assert.deepEqual(state.selected, [site.id]);
  assert.equal(state.action, null);
  assert.equal(state.actionHot, null);
  assert.equal(commandPanelUnavailable(sim, state.selected), true);
  assert.deepEqual([...groups.values()], [[], [other.id]]);

  const [grouped] = morph(12);
  Object.assign(state, { selected: [grouped.id, other.id], action: 'move', actionHot: 17 });
  assert.equal(refreshCommandPanel(state), false);
  assert.deepEqual(state.selected, [other.id]);
  assert.equal(state.action, 'move');
  assert.deepEqual([...groups.values()], [[], [other.id]]);
});

test('an armed command survives ordinary panel refreshes, even when a selected unit is paralysed (0x439b40)', () => {
  const sim = fixture(false), unit = sim.add(6, 0, 10, 10),
    state = { sim, selected: [unit.id], action: 'move', actionHot: 17, hudMode: 'info' };
  assert.equal(refreshCommandPanel(state), false);
  sim.setParalysis(unit, 10);
  assert.equal(refreshCommandPanel(state), false);
  assert.equal(state.action, 'move');
  assert.equal(state.actionHot, 17);
  unit.hp = 0;
  assert.equal(refreshCommandPanel(state), true);
  assert.deepEqual(state.selected, []);
  assert.equal(state.action, null);
});

test('placement survives an ordinary refresh and clears when an event locks orders (0x43a0d0)', () => {
  const sim = fixture(false), builder = sim.add(0, 0, 10, 10),
    placement = { builder: builder.id, type: 22 }, state = { sim, selected: [builder.id], placement };
  assert.equal(refreshCommandPanel(state), false);
  assert.equal(state.placement, placement);
  sim.players[0].ordersLocked = true;
  assert.equal(refreshCommandPanel(state), true);
  assert.equal(state.placement, null);
  sim.players[0].ordersLocked = false;
  assert.equal(refreshCommandPanel(state), false);
  assert.equal(state.placement, null);
});

test('an unfinished, demolishing, foreign or paralysed sole building clears the pending command (0x43a0d0)', () => {
  for (const fields of [{ constructionSite: true }, { demolishing: true }, { owner: 1 }, { paralysis: 1 }]) {
    const sim = fixture(false), factory = sim.add(13, 0, 10, 10),
      state = { sim, selected: [factory.id], action: 'rally' };
    assert.equal(refreshCommandPanel(state), false);
    Object.assign(factory, fields);
    assert.equal(refreshCommandPanel(state), true);
    assert.equal(state.action, null);
  }
});

test('a Market keeps targeting while its grid supplies power, and clears it at zero share (0x48a030)', () => {
  const sim = fixture(false), market = sim.add(20, 0, 10, 10), plant = sim.add(22, 0, 10, 14),
    state = { sim, selected: [market.id], action: 'sell' };
  sim.updatePower();
  assert.equal(refreshCommandPanel(state), false);
  plant.hp = 0;
  sim.updatePower();
  assert.equal(market.power, 64, 'simulation efficiency still has its floor');
  assert.equal(refreshCommandPanel(state), true);
  assert.equal(state.action, null);
});

test('switching to an intelligence status page clears an armed command (0x43a23c / 0x43a264)', () => {
  for (const fields of [{ spy: {} }, { training: 0 }, { stolen: [1] }]) {
    const sim = fixture(false), center = sim.add(21, 0, 10, 10),
      state = { sim, selected: [center.id], action: 'spy:1' };
    assert.equal(refreshCommandPanel(state), false);
    Object.assign(center, fields);
    assert.equal(refreshCommandPanel(state), true);
    assert.equal(state.action, null);
  }
});

test('the Advanced Options target stays armed until the console leaves Information', () => {
  const sim = fixture(false), unit = sim.add(6, 0, 10, 10),
    state = { sim, selected: [unit.id], action: 'retreatPoint', hudMenu: 'advanced' };
  assert.equal(refreshCommandPanel(state), false);
  assert.equal(state.action, 'retreatPoint');
  state.hudMode = 'messages';
  assert.equal(refreshCommandPanel(state), true);
  assert.equal(state.action, null);
  assert.equal(state.hudMenu, null);
});

test('a research lab forces its research page when it is the sole selection (0x43a1a4)', () => {
  const sim = fixture(false), lab = sim.add(19, 0, 10, 10),
    state = { sim, selected: [lab.id], action: 'move' };
  assert.equal(refreshCommandPanel(state), true);
  assert.equal(state.action, null);
  assert.equal(commandPanelUnavailable(sim, state.selected), false);
});

test('deaths swap the last member into each affected group in removal order (0x429560)', () => {
  const groups = new Map(), sim = fixture(true, groups);
  const [a, b, c, d, e] = [5, 8, 11, 14, 17].map(x => sim.add(0, 0, x, 10));
  groups.set('0', [a.id, b.id, c.id, d.id, e.id]);
  groups.set('1', [b.id]);
  groups.set('2', [b.id, c.id]);
  groups.set('9', [c.id, d.id]);
  sim.applyDamage(b, 1);
  assert.deepEqual(groups.get('1'), [b.id]);
  sim.applyDamage(b, b.hp + 1000);
  assert.equal(sim.byId(b.id), b, 'death record still exists when the groups are pruned');
  assert.deepEqual(groups.get('0'), [a.id, e.id, c.id, d.id]);
  assert.deepEqual(groups.get('1'), []);
  assert.deepEqual(groups.get('2'), [c.id]);
  sim.applyDamage(a, a.hp + 1000);
  assert.deepEqual(groups.get('0'), [d.id, e.id, c.id]);
  assert.deepEqual(groups.get('9'), [c.id, d.id]);
});

test('a Morpher emerging from a destroyed building stays out of the building’s groups (0x403c50)', () => {
  const groups = new Map(), sim = fixture(true, groups), building = sim.add(47, 0, 10, 10);
  groups.set('4', [building.id]);
  sim.applyDamage(building, building.hp + 1000);
  assert.equal(sim.entity(building.successor)?.type, 25);
  assert.deepEqual(pruneSelection(sim, [building.id]), [building.successor]);
  assert.deepEqual(groups.get('4'), []);
});
