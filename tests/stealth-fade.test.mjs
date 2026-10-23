import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Simulation } from '../public/simulation.mjs';
import { game } from '../public/ui/state.mjs';
import { animate, anims, fadeLevel } from '../public/ui/animation.mjs';

const types = JSON.parse(fs.readFileSync(new URL('../public/assets/units.json', import.meta.url))),
  rangeMask = new Uint8Array(fs.readFileSync(new URL('../public/assets/raw/GUARD_MSK.bin', import.meta.url))).subarray(0, 16384);

// 0x4fd570 case 10 / 0x4d8390: part 0's transparency channel, one level per tick.
test('a stealthed Fighter fades to level 4 for its side and to 8 for others, then back (0x4fd570)', () => {
  const sim = new Simulation({
    width: 32, height: 32, tiles: Array(1024).fill(0), objects: [],
    players: [{ id: 0 }, { id: 1 }],
  }, types, { ai: false, fog: false, rangeMask });
  game.sim = sim;
  const fighter = sim.add(10, 0, 10, 10),
    t = sim.type(fighter),
    info = { parts: [{ slot: 0 }] },
    levels = viewer => {
      sim.player = viewer;
      anims.clear();
      fighter.active = false;
      const seen = [fadeLevel(t, animate(fighter, t, info))];
      fighter.active = true;
      for (let i = 0; i < 10; i++) {
        animate(fighter, t, info);
        sim.tickCount++;
        seen.push(fadeLevel(t, animate(fighter, t, info)));
      }
      fighter.active = false;
      animate(fighter, t, info);
      for (let i = 0; i < 10; i++) {
        sim.tickCount++;
        seen.push(fadeLevel(t, animate(fighter, t, info)));
      }
      return seen;
    };
  assert.deepEqual(levels(0), [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 4, 4, 3, 3, 2, 2, 1, 1, 0, 0, 0]);
  assert.deepEqual(levels(1), [0, 1, 2, 3, 4, 5, 6, 7, 8, 8, 8, 7, 6, 5, 4, 3, 2, 1, 0, 0, 0]);
});
