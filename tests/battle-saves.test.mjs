import test from 'node:test';
import assert from 'node:assert/strict';
import { Simulation } from '../public/simulation.mjs';
import { removeGroupMember } from '../public/ui/control-groups.mjs';
import { serializeBattle, restoreBattle, zip, unzip } from '../public/ui/saves.mjs';

function fixture(onEntityRemoved) {
  return new Simulation({
    source: { filename: 'fixture.map' },
    width: 32, height: 32, tiles: Array(1024).fill(0), objects: [],
    players: [{ id: 0 }, { id: 1 }],
  }, [{ id: 0, ground: true, kind: 0 }], { ai: false, fog: false, onEntityRemoved });
}

test('battle saves restore ordered live groups and later deaths prune them', async () => {
  const sim = fixture();
  const first = sim.add(0, 0, 5, 5), second = sim.add(0, 0, 6, 5);
  const dead = sim.add(0, 0, 7, 5);
  dead.hp = 0;
  const missing = sim.nextId;
  const groups = new Map([
    ['9', [second.id, missing, first.id, dead.id]],
    ['0', [first.id]],
    ['5', [dead.id]],
  ]);
  const saved = JSON.parse(await unzip(await zip(serializeBattle({ mapId: 'fixture', sim, groups }, []))));

  let restored = new Map();
  const loaded = fixture(id => removeGroupMember(restored, id));
  restored = restoreBattle(loaded, saved);
  assert.deepEqual([...restored], [
    ['9', [second.id, first.id]],
    ['0', [first.id]],
  ]);
  assert.equal(loaded.byId(dead.id).hp, 0);
  loaded.setEntityHp(loaded.entity(first.id), 0);
  assert.deepEqual([...restored], [
    ['9', [second.id]],
    ['0', []],
  ]);
});

test('older battle saves without control groups restore an empty group map', () => {
  const sim = fixture();
  const unit = sim.add(0, 0, 8, 8);
  const saved = JSON.parse(JSON.stringify({ mapId: 'fixture', state: JSON.parse(sim.save()), memory: [] }));

  const loaded = fixture();
  assert.deepEqual(restoreBattle(loaded, saved), new Map());
  assert.equal(loaded.entity(unit.id).x, 8);
});
