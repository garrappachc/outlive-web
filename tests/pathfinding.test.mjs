import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Simulation } from '../public/simulation.mjs';

const types = JSON.parse(fs.readFileSync(new URL('../public/assets/units.json', import.meta.url))),
  move = new Uint8Array(fs.readFileSync(new URL('../public/assets/raw/MOVE.bin', import.meta.url))),
  rangeMask = new Uint8Array(
    fs.readFileSync(new URL('../public/assets/raw/GUARD_MSK.bin', import.meta.url)),
  ).subarray(0, 16384);

function game(width = 32, height = 32, tiles) {
  return new Simulation(
    {
      name: 'Test',
      width,
      height,
      tiles: tiles ?? Array(width * height).fill(0),
      source: { filename: 'fixture.map' },
      players: [
        { id: 0, name: 'Player', credits: 10000, color: 4 },
        { id: 1, name: 'Enemy', credits: 10000, color: 1 },
      ],
      objects: [],
    },
    types,
    { ai: false, move, fog: true, rangeMask },
  );
}
const settle = (s, e) => {
  for (let i = 0; i < 600 && ((e.mv ?? 0) || e.path.length); i++) s.tick();
};

test('pathSearch mode 6 approaches a taken target like mode 2 (0x4ca1a0 case 2: case 6:)', () => {
  const tiles = Array(32 * 32).fill(0);
  tiles[10 * 32 + 14] = 0x1000; // water: no ground unit ever holds the target cell
  const s = game(32, 32, tiles);
  const tank = s.add(6, 0, 10, 10);
  s.tick();
  const limit = -s.map.width * 4;
  assert.ok((s.pathSearch(tank, 2, 14, 10, limit) & 0xffff) > 0, 'mode 2 measures to the approached cell');
  assert.ok((s.pathSearch(tank, 6, 14, 10, limit) & 0xffff) > 0, 'mode 6 does too');
});

test('pathSearch mode 3 floods quads instead of matching the unused (0, 0) target', () => {
  const s = game();
  const tank = s.add(6, 0, 1, 1);
  s.tick();
  assert.equal(s.pathSearch(tank, 3, 0, 0, -24), 1);
  assert.equal(s.pf().quads[(17 >> 3) * 32 + (1 >> 3)], 1, 'the flood passed through quad (2, 0)');
});

test('pathSearch mode 0 refuses to search without a depot standing (FUN_00422480 stat +0x252)', () => {
  const s = game();
  const gatherer = s.add(1, 0, 10, 10);
  s.tick();
  assert.equal(s.pathSearch(gatherer, 0), 0);
  assert.equal(s.pathBudget, 0, 'no search nodes were spent');
  const hq = s.add(12, 0, 20, 20);
  s.refreshObstacles();
  s.tick();
  assert.equal(s.pathSearch(gatherer, 0), hq.id, 'the standing HQ is found once one exists');
});

test('quadReached fails a quad straddling the map edge (off-map cells never have dist)', () => {
  const s = game(39, 39); // quad 4 covers x 32..39, but the map ends at 38
  s.pathSearch(null, 5, 0, 0, -60, 33, 33);
  assert.equal(s.quadReached(3, 3), true, 'a quad fully inside the flooded area counts');
  assert.equal(s.quadReached(4, 3), false, 'a quad reaching past the edge never completes');
});

test('a finished move clamps its goal to the cell reached (0x417ca0)', () => {
  const tiles = Array(32 * 32).fill(0);
  tiles[10 * 32 + 20] = 0x1000; // the goal is water, so the unit arrives beside it
  const s = game(32, 32, tiles);
  const tank = s.add(6, 0, 10, 10);
  s.issue([tank.id], 'move', { x: 20, y: 10 });
  settle(s, tank);
  assert.equal(tank.mv ?? 0, 0);
  assert.deepEqual(tank.goal, { x: 19, y: 10 }, 'the goal follows the unit to where it stopped');
});

test('an aircraft stopped over terrain 0x3000 leaves its air cell blocked after it moves on (0x4cb980)', () => {
  const tiles = Array(32 * 32).fill(0);
  tiles[10 * 32 + 10] = 0x3000;
  const s = game(32, 32, tiles);
  const fighter = s.add(8, 0, 10, 10);
  s.tick(); // refreshUnitCells marks the stopped aircraft
  s.pathTo(fighter, { x: 20, y: 10 });
  settle(s, fighter);
  assert.equal(s.staticBlocked(0, 10, 11, 0), true, 'the air cell stays path-blocked');
  assert.equal(s.staticBlocked(0, 11, 11, 0), false, 'only the 0x3000 cell is affected');
});

// Water walls around (10, 10), leaving only an east corridor of the given length.
function pocket(corridorLength) {
  const tiles = Array(32 * 32).fill(0);
  for (let x = 8; x <= 14; x++)
    for (let y = 8; y <= 12; y++) {
      const corridor = y === 10 && x >= 10 && x < 10 + corridorLength;
      if (!(x === 10 && y === 10) && !corridor) tiles[y * 32 + x] = 0x1000;
    }
  return tiles;
}

test('fleeCell only offers cells of path cost 1 — a fire pocket has no way out (0x4cb170)', () => {
  const s = game(32, 32, pocket(3));
  const tank = s.add(6, 0, 10, 10);
  s.changePathCost(1, 12, 10, 1, 10);
  s.tick();
  assert.equal(s.fleeCell(tank), null, 'every reachable cell costs more than 1');
  s.changePathCost(1, 12, 10, 1, -10);
  s.tick();
  const picks = new Set();
  for (let i = 0; i < 100; i++) picks.add(JSON.stringify(s.fleeCell(tank)));
  assert.ok([...picks].length > 0, 'without the fire the corridor is offered again');
});

test('fleeCell stops at standing units beyond the first ring (static mask, 0x4cb170)', () => {
  const s = game(32, 32, pocket(2));
  const tank = s.add(6, 0, 10, 10);
  s.add(6, 0, 12, 10); // parked at the corridor's far end
  s.tick(); // refreshUnitCells puts it in the static mask
  for (let i = 0; i < 100; i++)
    assert.deepEqual(s.fleeCell(tank), { x: 11, y: 10 }, 'the held cell is never offered');
});

test('fleeCell spends the shared node budget (0x8ed18)', () => {
  const s = game();
  const tank = s.add(6, 0, 10, 10);
  s.tick();
  s.fleeCell(tank);
  assert.ok(s.pathBudget > 0 && s.pathBudget <= 50, `budget counted the popped nodes (${s.pathBudget})`);
});

test('the stale air mask survives a save round-trip (FUN_00518ed0 saves the mask layers)', () => {
  const tiles = Array(32 * 32).fill(0);
  tiles[10 * 32 + 10] = 0x3000;
  const a = game(32, 32, tiles);
  const fighter = a.add(8, 0, 10, 10);
  a.tick();
  a.pathTo(fighter, { x: 20, y: 10 });
  settle(a, fighter);
  const b = game(32, 32, tiles);
  b.load(a.save());
  assert.equal(b.staticBlocked(0, 10, 11, 0), true);
});


test('legacy staleAir saves migrate to the native directional mask', () => {
  const s = game(), old = JSON.parse(s.save());
  delete old.staticDirections;
  old.staleAir = [10 * 32 + 10];
  s.load(old);
  assert.equal(s.staticBlocked(0, 10, 11, 0), true);
  assert.equal(s.staticBlocked(0, 11, 11, 0), false);
  const copy = game();
  copy.load(s.save());
  assert.deepEqual(copy.staticDirections, s.staticDirections);
});

// 0x4c99d0 keeps its line on the unit; a stale one (Challenge, a Chopper's attack-move) passes
// beside the target. The gatherer search's spill (0x4ca414, byte 1) had cleared the edge's air
// directions where it crosses, so the line leaves the map, which blocks it instead of looping.
test('a stale straight line that misses its target stops off the map', () => {
  const s = game(),
    e = s.add(9, 0, 20, 20);
  const c = s.cellOf(e);
  s.staticDirections[1 * 256 + 6] = s.staticDirections[0 * 256 + 5] = 1;
  Object.assign(e, { lineFresh: false, line: { a: 6, b: 7, err: 4, incB: -4, incA: 12 } });
  assert.equal(s.traceClear(e, c.x - 3, c.y - 3), -1);
});
