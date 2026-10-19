import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Simulation } from '../public/simulation.mjs';
import { cursorFor, animateCursor } from '../public/ui/cursor-choice.mjs';

const types = JSON.parse(fs.readFileSync(new URL('../public/assets/units.json', import.meta.url)));
const rangeMask = new Uint8Array(fs.readFileSync(new URL('../public/assets/raw/GUARD_MSK.bin', import.meta.url))).subarray(0, 16384);
const sim = new Simulation({
  width: 32, height: 32, tiles: Array(1024).fill(0), objects: [],
  players: [{ id: 0 }, { id: 1 }],
}, types, { ai: false, fog: false, rangeMask });
const own = sim.add(0, 0, 10, 10), enemy = sim.add(0, 1, 12, 10), hq = sim.add(12, 0, 20, 20);

test('0x444e80: cursor by pending command and what the pointer is over', () => {
  const none = 0xffff;
  assert.equal(cursorFor(sim, none, { region: 3 }), 8);
  assert.equal(cursorFor(sim, none, { region: 5, entity: enemy }), 8);
  assert.equal(cursorFor(sim, none, { drag: true }), 15);
  assert.equal(cursorFor(sim, 0x11, { region: 3 }), 10); // Move on ground
  assert.equal(cursorFor(sim, 0x14, { region: 3 }), 11); // Attack on ground
  assert.equal(cursorFor(sim, 0x14, { region: 5, entity: enemy }), 12);
  assert.equal(cursorFor(sim, 0x14, { region: 4, entity: own }), 13);
  assert.equal(cursorFor(sim, 0x1e, { region: 4, entity: hq }), 13); // Demolish own building
  assert.equal(cursorFor(sim, 0x1e, { region: 4, entity: own }), 10);
  assert.equal(cursorFor(sim, 0x8c, { region: 5, entity: enemy }), 12); // Steal Information
  assert.equal(cursorFor(sim, 0x8c, { region: 1, category: 4 }), 11); // falls through to 0x97
  assert.equal(cursorFor(sim, 0x21, { region: 4, entity: own }), 8); // placement
  // Edge hotspot 1 (top-right): diagonal, right at the top limit, up at the right limit.
  assert.equal(cursorFor(sim, none, { region: 2, edge: 1, limits: 0 }), 1);
  assert.equal(cursorFor(sim, none, { region: 2, edge: 1, limits: 4 }), 2);
  assert.equal(cursorFor(sim, none, { region: 2, edge: 1, limits: 2 }), 0);
  assert.equal(cursorFor(sim, none, { region: 2, edge: null }), 9);
});

test('0x5393b0: frames step every delay ticks and wrap', () => {
  const r = { delay: 4, pingPong: false, tiles: [0, 1, 2] };
  assert.equal(animateCursor(99, r, 0), 0);
  assert.equal(animateCursor(99, r, 3), 0);
  assert.equal(animateCursor(99, r, 4), 1);
  assert.equal(animateCursor(99, r, 8), 2);
  assert.equal(animateCursor(99, r, 12), 0);
});
