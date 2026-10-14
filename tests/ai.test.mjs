import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Simulation } from '../public/simulation.mjs';

const asset = name =>
  JSON.parse(fs.readFileSync(new URL(`../public/assets/${name}`, import.meta.url)));

// Two computer players on Duel: the planner builds an economy, an army, and survives save/load.
test('native computer players build, produce, fight and survive save/load', () => {
  const s = new Simulation(asset('maps/duel-map.json'), asset('units.json'), {
    player: 0,
    ai: true,
    move: new Uint8Array(
      fs.readFileSync(new URL('../public/assets/raw/MOVE.bin', import.meta.url)),
    ),
    fog: false,
    seed: 7,
    research: asset('research.json'),
    market: asset('market.json'),
    intelligence: asset('intelligence.json'),
  });
  // No human: both armies are computer players.
  s.player = -1;
  s.players[-1] = { defeated: false };
  const start = s.players.map(p => s.entities.filter(e => e.owner === p.id).length);
  for (let i = 0; i < 15 * 60 * 8; i++) s.tick();
  const state = s.save();
  s.load(state);
  s.players[-1] = { defeated: false };
  for (let i = 0; i < 15 * 60 * 8; i++) s.tick();
  for (const p of s.players) {
    const own = s.entities.filter(e => e.hp > 0 && e.owner === p.id);
    assert.ok(own.length > start[p.id] + 10, `player ${p.id} grew`);
    assert.ok(
      own.some(e => (e.type >= 2 && e.type <= 10) || (e.type >= 26 && e.type <= 35)),
      `player ${p.id} has combat units`,
    );
    assert.ok(s.know(p.id).stats.in.some(v => v > 0) || s.income(p.id) > 0, `player ${p.id} earns`);
  }
  assert.ok(
    s.aiState.pl.some(P => P?.d.attack),
    'attack module started',
  );
});

// A factory the planner holds dies in the step; its next pass must not pick the corpse.
test('computer players forget a held factory that died before their next pass', () => {
  const s = new Simulation(asset('maps/duel-map.json'), asset('units.json'), {
    player: 0,
    ai: true,
    move: new Uint8Array(
      fs.readFileSync(new URL('../public/assets/raw/MOVE.bin', import.meta.url)),
    ),
    fog: false,
    seed: 7,
    research: asset('research.json'),
    market: asset('market.json'),
    intelligence: asset('intelligence.json'),
  });
  s.player = -1;
  s.players[-1] = { defeated: false };
  for (let i = 0; i < 15 * 60 * 8; i++) {
    s.tick();
    for (const [p, P] of s.aiState.pl.entries())
      for (const w of P?.work ?? [])
        for (const r of w ?? [])
          if (r.kind === 3 && r.status <= 1 && r.obj && s.mark(r.obj).alloc === r.id && s.ent(r.obj)) {
            s.ent(r.obj).hp = 0;
            while ((s.tickCount % 15) % 2) s.tickCount++;
            s.aiState.cur = (p + 7) % 8;
            assert.doesNotThrow(() => s.tick());
            return;
          }
  }
  assert.fail('no held factory found');
});
