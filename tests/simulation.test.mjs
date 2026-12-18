import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Simulation, maintained, MOVE_TICKS, SLOW_EVERY } from '../public/simulation.mjs';
import { weaponEnabled } from '../public/sim/weapons.mjs';
import { espionageNoticeText } from '../public/hud.mjs';
const types = JSON.parse(fs.readFileSync(new URL('../public/assets/units.json', import.meta.url))),
  strings = JSON.parse(fs.readFileSync(new URL('../public/assets/string.json', import.meta.url)));
// MOVE section: curves and speed rows (0x4c7670).
const move = new Uint8Array(
  fs.readFileSync(new URL('../public/assets/raw/MOVE.bin', import.meta.url)),
);
const rangeMask = new Uint8Array(
  fs.readFileSync(new URL('../public/assets/raw/GUARD_MSK.bin', import.meta.url)),
).subarray(0, 16384);
const type = id => types.find(t => t.id === id);
function fixture() {
  return {
    name: 'Test',
    width: 32,
    height: 32,
    tiles: Array(1024).fill(0),
    source: { filename: 'fixture.map' },
    players: [
      { id: 0, name: 'Player', credits: 10000, color: 4 },
      { id: 1, name: 'Enemy', credits: 10000, color: 1 },
    ],
    objects: [
      { type: 0, owner: 0, x: 5, y: 5 },
      { type: 12, owner: 0, x: 3, y: 3 },
      { type: 12, owner: 1, x: 28, y: 28 },
    ],
  };
}
function game() {
  return new Simulation(fixture(), types, { ai: false, move, fog: true, rangeMask });
}
const ticks = (s, n) => {
  for (let i = 0; i < n; i++) s.tick();
};
const slowTicks = (s, n) => ticks(s, n * SLOW_EVERY);
// Lets every projectile in flight reach its target without advancing anything else.
const flush = s => {
  for (let i = 0; i < 500 && s.projectiles.length; i++) s.moveProjectiles();
};

test('facings step one sixteenth every (flags & 0x3e0) >> 5 ticks; turrets turn independently', () => {
  const s = game(),
    tank = s.add(6, 0, 10, 10);
  tank.dir = 0;
  tank.dir1 = 0;
  tank.wantDir = 4;
  tank.wantDir1 = 4;
  ticks(s, 2);
  assert.equal(tank.dir, 1);
  assert.equal(tank.dir1, 2);
  ticks(s, 6);
  assert.equal(tank.dir, 4);
  assert.equal(tank.dir1, 4);
  tank.wantDir = 14;
  ticks(s, 4);
  assert.equal(tank.dir, 2, 'turns the shorter way');
});
test('water and cliffs (tile flags 0x3000) block ground units; high ground costs uphill fire 25%', () => {
  const map = fixture();
  map.tiles = map.tiles.map((t, i) => (i % 32 === 15 && Math.floor(i / 32) < 30 ? 0x1000 : t));
  map.tiles[20 * 32 + 22] |= 0x8000;
  const s = new Simulation(map, types, { ai: false, move, rangeMask });
  assert.equal(s.blocked(15, 5), true);
  const tank = s.add(6, 0, 12, 5);
  s.pathTo(tank, { x: 18, y: 5 });
  assert.ok(
    tank.path.every(p => p.x !== 15 || p.y >= 30),
    'routes around the water',
  );
  const a = s.add(6, 0, 20, 20),
    b = s.add(6, 1, 22, 20),
    c = s.add(6, 1, 18, 20);
  s.shoot(a, c, type(6).weapons[0]);
  a.cooldowns[0] = 0;
  s.shoot(a, b, type(6).weapons[0]);
  flush(s);
  const flat = c.maxHp - c.hp,
    uphill = b.maxHp - b.hp;
  assert.equal(
    uphill,
    Math.max(1, type(6).weapons[0].damage - (type(6).weapons[0].damage >> 2) - type(6).armor),
  );
  assert.ok(uphill < flat);
});
test('units turn to face the next cell before moving, and wait behind a unit in the way', () => {
  const s = game(),
    tank = s.add(6, 0, 10, 10);
  tank.dir = 0;
  s.issue([tank.id], 'move', { x: 12, y: 10 });
  ticks(s, 3);
  assert.deepEqual([tank.x, tank.y], [10, 10], 'still turning from north to east');
  const blocker = s.add(6, 0, 11, 10),
    follower = s.add(6, 0, 12, 12);
  follower.dir = follower.wantDir = 0;
  s.issue([follower.id], 'move', { x: 12, y: 10 });
  s.issue([blocker.id], 'hold');
  ticks(s, 60);
  assert.equal(
    new Set(
      s
        .owned()
        .filter(e => e.type === 6)
        .map(e => `${Math.round(e.x)},${Math.round(e.y)}`),
    ).size,
    3,
    'no two units share a cell',
  );
});
test('native search routes a unit around water and past units standing still', () => {
  const map = fixture(),
    wall = (x, y) => x === 15 && y > 2 && y < 24;
  map.objects = [];
  map.tiles = map.tiles.map((t, i) => (wall(i % 32, Math.floor(i / 32)) ? 0x1000 : t));
  const s = new Simulation(map, types, { ai: false, move, fog: false, rangeMask }),
    tank = s.add(6, 0, 10, 12),
    idle = s.add(6, 0, 12, 12);
  s.issue([tank.id], 'move', { x: 20, y: 12 });
  const seen = [];
  for (let i = 0; i < 3000 && (tank.path.length || tank.next || i < 2); i++) {
    s.tick();
    if (tank.next) seen.push(`${tank.next.x},${tank.next.y}`);
  }
  assert.deepEqual([tank.x, tank.y], [20, 12]);
  assert.ok(!seen.some(c => wall(...c.split(',').map(Number))), 'never on water');
  assert.ok(!seen.includes('12,12'), 'never through the idle tank');
  assert.ok(seen.includes('15,2'), 'around the nearer end of the wall');
});
test('units turn along MOVE curves without stopping, facing changing on the way', () => {
  const s = game(),
    tank = s.add(6, 0, 10, 12);
  tank.dir = tank.wantDir = 4;
  // East then north-east: the line to (14, 10) mixes directions 2 and 1.
  s.issue([tank.id], 'move', { x: 14, y: 10 });
  const facings = new Set();
  let moving = false,
    rested = false;
  for (let i = 0; i < 400 && (tank.mv || i < 3); i++) {
    s.tick();
    if (tank.mv >= 2) moving = true;
    else if (moving && tank.mv) rested = true;
    facings.add(tank.dir);
  }
  assert.deepEqual([tank.x, tank.y], [14, 10]);
  assert.ok(!rested, 'never back at rest to turn in place');
  assert.ok(facings.has(3), 'the curve passes through the in-between facing');
});
test('gatherers pick the depot by stock and distance (0x4ca1a0 mode 0)', () => {
  const s = game(),
    g = s.add(1, 0, 12, 20),
    near = s.add(15, 0, 12, 15),
    far = s.add(15, 0, 21, 20);
  s.entities.find(e => e.type === 12 && e.owner === 0).stock = 400000;
  s.refreshObstacles();
  s.refreshUnitCells();
  near.stock = 0;
  assert.equal(s.pathSearch(g, 0), near.id, 'the empty nearer refinery');
  near.stock = 400000;
  assert.equal(s.pathSearch(g, 0), far.id, 'a full one loses to an empty one a few cells further');
});
test('an occupied adjacent destination completes the move (0x4ded30/0x417ca0)', () => {
  const s = game(),
    tank = s.add(6, 0, 10, 12),
    idle = s.add(6, 0, 14, 12);
  s.issue([tank.id], 'move', { x: 14, y: 12 });
  let i = 0;
  while ((tank.mv || i < 3) && i < 500) {
    s.tick();
    i++;
  }
  assert.deepEqual([tank.x, tank.y], [13, 12], 'next to the unit on its goal');
  assert.equal(tank.order, null, 'the order adopts its reached cell; this is not a failed plan');
  assert.equal(idle.order, null);
});
test('a moving unit stops on the centre of a mined cell, then carries on (flag 0x20000000)', () => {
  const s = game(),
    tank = s.add(6, 0, 10, 12);
  s.initResearch(researchRecords);
  tank.dir = tank.wantDir = 4;
  s.mines = [{ owner: 0, x: 12, y: 12, damage: 0 }];
  s.issue([tank.id], 'move', { x: 15, y: 12 });
  let rested = false;
  for (let i = 0; i < 400 && (tank.mv || tank.path.length || i < 3); i++) {
    s.tick();
    if (i > 3 && tank.mv < 2 && tank.x === 12) rested = true;
  }
  assert.ok(rested, 'came to rest on the mine cell');
  assert.deepEqual([tank.x, tank.y], [15, 12]);
});
test('movement takes MOVE_TICKS[speed] ticks per cell in any direction', () => {
  // MOVE rows differ in length (24 px north/south, 48 px otherwise) but not in time; a move
  // from rest adds start (0x405700), planning, reserving and stopping (0x4c7930).
  for (const [dx, dy] of [
    [6, 0],
    [0, 6],
    [6, 6],
  ]) {
    const s = game(),
      tank = s.add(6, 0, 10, 10);
    tank.dir = tank.wantDir = dx && dy ? 6 : dx ? 4 : 8; // already facing the way it goes
    s.issue([tank.id], 'move', { x: 10 + dx, y: 10 + dy });
    let n = 0;
    while ((tank.x !== 10 + dx || tank.y !== 10 + dy || tank.mv) && n < 1000) {
      s.tick();
      n++;
    }
    assert.equal(n, 6 * MOVE_TICKS[type(6).speed] + 4);
  }
});
const site = (s, builder) => {
  for (let k = 0; k < 600 && builder.order?.kind === 'construct'; k++) s.tick();
  return s.entities.find(e => e.progress < 1 && e.hp > 0) || s.entities.at(-1);
};
test('human construction: full cost on arrival, starts at 1/8, grows only while the Builder stays', () => {
  const s = game(),
    builder = s.entities[0],
    t = type(22);
  assert.equal(s.build(builder.id, 22, 8, 5), true);
  assert.equal(s.players[0].credits, 10000, 'nothing paid before arrival');
  const b = site(s, builder);
  assert.equal(b.type, 22);
  assert.equal(s.players[0].credits, 10000 - t.cost);
  assert.ok(b.progress >= 1 / 8 && b.progress < 1 / 8 + 2 / t.productionTicks);
  slowTicks(s, Math.ceil((t.productionTicks * 7) / 8));
  assert.equal(b.progress, 1);
  assert.equal(b.hp, b.maxHp);
  assert.equal(builder.hp, builder.maxHp);
});
test('robot construction: the Morpher is consumed and the building completes itself', () => {
  const s = game(),
    morpher = s.add(25, 0, 15, 15);
  s.refreshFog(); // the site must be explored (0x436740)
  assert.equal(s.build(morpher.id, 47, 18, 15), true);
  const b = site(s, morpher);
  assert.equal(b.type, 47);
  assert.equal(morpher.hp, 0);
  assert.equal(b.selfBuild, true);
  slowTicks(s, Math.ceil((type(47).productionTicks * 7) / 8));
  assert.equal(b.progress, 1);
});
test('a destroyed or demolished robot building leaves its Morpher (0x403c50)', () => {
  const s = game(),
    morpher = s.add(25, 0, 15, 15);
  morpher.hp = 100;
  s.refreshFog();
  assert.equal(s.build(morpher.id, 47, 18, 15), true);
  const b = site(s, morpher);
  s.applyDamage(b, 100000, 1);
  const m = s.byId(b.successor);
  assert.equal(m.type, 25);
  assert.equal(m.owner, 0);
  assert.equal(m.hp, 100, 'with the HP it morphed with');
  s.targetingSweep();
  assert.equal(s.slots()[m.slotKeys[0]], m.id, 'the building leaving its cells keeps the Morpher acquirable');
  assert.equal(m.ordersEnabled, false, 'state 0x52 holds orders for payload 0x26b ticks');
  slowTicks(s, type(25).ability.data[6] + 1);
  assert.equal(m.ordersEnabled, true);
  // A robot building it never was leaves a full-HP Morpher, demolished too.
  const plant = s.add(47, 0, 22, 22);
  s.demolish(plant.id);
  for (let i = 0; i < 2000 && plant.hp > 0; i++) s.serviceBuilding(plant, s.players[0]);
  assert.equal(s.byId(plant.successor).hp, type(25).hp);
  // Not at 100 robot units.
  for (let i = 0; i < 98; i++) s.add(26, 0, 1, 1);
  const last = s.add(47, 0, 10, 22);
  s.applyDamage(last, 100000, 1);
  assert.equal(last.successor, undefined);
});
test('robot building sites and self-demolishing robot buildings take ten times the attack (0x415270)', () => {
  const s = game(),
    site = s.add(47, 0, 18, 15, { progress: 1 / 8, hp: 200, selfBuild: true }),
    done = s.add(47, 0, 22, 22, { hp: 200 }),
    human = s.add(22, 0, 10, 22, { progress: 1 / 8, hp: 200 }),
    armor = e => s.armorOf(e);
  s.applyDamage(site, 10, 1);
  assert.equal(site.hp, 200 - (100 - armor(site)));
  s.applyDamage(done, 10, 1);
  assert.equal(done.hp, 200 - Math.max(1, 10 - armor(done)));
  s.demolish(done.id);
  s.applyDamage(done, 10, 1);
  assert.equal(done.hp, 200 - Math.max(1, 10 - armor(done)) - (100 - armor(done)));
  s.applyDamage(human, 10, 1);
  assert.equal(human.hp, 200 - Math.max(1, 10 - armor(human)), 'human sites take normal damage');
});
test('construction is refused without the full cost', () => {
  const s = game();
  s.players[0].credits = type(22).cost - 1;
  assert.equal(s.build(s.entities[0].id, 22, 8, 5), 'Not enough credits.');
});
test('buildings occupy their INFOTIPO footprint mask', () => {
  const s = game(),
    hq = s.entities[1];
  assert.equal(s.blocked(3, 3), true);
  assert.equal(s.cells(12, 3, 3).length, type(12).footprintMask.filter(Boolean).length);
  assert.equal(s.canPlace(22, 4, 4), false);
});
test('production is prepaid; unpowered buildings work at 25% speed', () => {
  const s = game(),
    hq = s.entities[1];
  assert.equal(s.produce(hq.id, 0), true);
  assert.equal(s.players[0].credits, 10000 - type(0).cost);
  assert.equal(hq.power, 64, 'HQ demand with no supply clamps to 25%');
  slowTicks(s, type(0).productionTicks * 4 - 1);
  assert.equal(s.owned().filter(e => e.type === 0).length, 1);
  slowTicks(s, 1);
  assert.equal(s.owned().filter(e => e.type === 0).length, 2);
  const credits = s.players[0].credits;
  s.produce(hq.id, 0);
  s.cancel(hq.id);
  assert.equal(s.players[0].credits, credits);
  // A queue slot click cancels that slot with its full cost back; the rest close up.
  s.produce(hq.id, 0);
  s.produce(hq.id, 1);
  s.produce(hq.id, 0);
  slowTicks(s, 3);
  const queued = s.players[0].credits;
  s.cancel(hq.id, 0);
  assert.deepEqual(
    hq.queue.map(q => [q.type, q.progress]),
    [
      [1, 0],
      [0, 0],
    ],
  );
  assert.equal(s.players[0].credits, queued + type(0).cost);
  while (hq.queue.length < 6) assert.equal(s.produce(hq.id, 0), true);
  assert.equal(s.produce(hq.id, 0), "Can't queue more units");
  assert.equal(typeof s.produce(hq.id, 7), 'string');
});
test('robot buildings share one wireless grid per player', () => {
  const s = game(),
    cc = s.add(36, 0, 10, 20),
    solar = s.add(47, 0, 28, 4);
  s.updatePower();
  assert.equal(s.efficiency(cc), 256);
});
test('units leave the factory at its exit cell', () => {
  const s = game(),
    hq = s.entities[1];
  s.produce(hq.id, 0);
  slowTicks(s, type(0).productionTicks * 4);
  const u = s
    .owned()
    .filter(e => e.type === 0)
    .at(-1);
  assert.ok(
    Math.hypot(u.x - 3 - type(12).spawnX, u.y - 3 - type(12).spawnY) < 1.5,
    'next to the exit cell',
  );
});
test('human power plants inside sight range share a grid', () => {
  const s = game(),
    hq = s.entities[1],
    plant = s.add(22, 0, 3, 8),
    far = s.add(13, 0, 25, 3);
  s.updatePower();
  assert.equal(s.efficiency(hq), 256, '300 supply covers HQ demand');
  assert.equal(far.power, 64, 'isolated factory is unpowered');
  assert.equal(s.players[0].energy, 300);
  assert.equal(s.players[0].demand, type(12).powerDemand + type(13).powerDemand);
});
test('native grids: ids, splitting, locks and HP-scaled supply', () => {
  const s = game(),
    hq = s.entities[1],
    a = s.add(24, 0, 9, 3),
    b = s.add(24, 0, 15, 3),
    plant = s.add(22, 0, 21, 3);
  s.updatePower();
  assert.ok(hq.grid && hq.grid === plant.grid, 'a substation chain joins HQ and plant');
  assert.equal(hq.grid, 1, 'grid ids are allocated from 1 in object order');
  assert.equal(s.grids().count, 3, "the enemy HQ's grid is 2");
  // Destroying the middle link splits the grid: the first part keeps its id, the next gets a new one.
  a.hp = 0;
  s.updatePower();
  assert.notEqual(hq.grid, plant.grid);
  assert.ok(hq.grid && plant.grid);
  // A locked building leaves its grid and works at full ratio (0x42e690 on no grid).
  s.setParalysis(plant, 100);
  s.updatePower();
  assert.equal(plant.grid, undefined);
  s.setParalysis(plant, 0);
  // Below 3/4 HP a plant loses a quarter of its supply, below 1/4 three quarters (0x5001d0).
  plant.hp = Math.floor(plant.maxHp / 2);
  s.updatePower();
  const full = type(22).powerSupply + s.windSupply(plant);
  assert.equal(s.grids().supply[plant.grid], full - (full >> 2));
});
test('gatherer fills from scraps and the HQ refines 40 ore per credit', () => {
  const s = game(),
    g = s.add(1, 0, 9, 4),
    scraps = s.add(256, 8, 11, 4);
  s.refreshObstacles();
  s.issue([g.id], 'gather', scraps);
  const before = s.players[0].credits;
  assert.equal(scraps.resource, type(256).hp * type(256).scrapPerHp);
  const upkeep = (((type(0).cost + type(1).cost) * 100) / 900000) * 2000;
  slowTicks(s, 2000);
  assert.equal(scraps.hp, 0);
  assert.equal(g.cargo, 0);
  assert.ok(
    Math.abs(
      s.players[0].credits - (before + (type(256).hp * type(256).scrapPerHp) / 40 - upkeep),
    ) <= 1,
  );
});
test('extractor output depends on mine richness and power', () => {
  const map = fixture();
  map.objects.push(
    { type: 16, owner: 0, x: 20, y: 5, raw: [192, 18, 0, 0, 40, 0, 0, 0, 1, 0, 0, 0, 255] },
    { type: 22, owner: 0, x: 20, y: 9 },
    { type: 255, owner: 8, x: 10, y: 20, raw: [224, 46, 0, 0, 30, 0, 0, 0, 0, 0, 0, 0, 255] },
  );
  const s = new Simulation(map, types, { ai: false, move, rangeMask }),
    ex = s.entities.find(e => e.type === 16);
  assert.equal(ex.oreType, 1);
  assert.equal(s.mine(ex, type(16)).ore, Math.floor((type(16).oreRate * 40 * 256) / 25600));
  const builder = s.entities[0];
  assert.equal(s.build(builder.id, 16, 10, 20), true);
  const built = site(s, builder);
  assert.equal(built.richness, 30);
  assert.equal(s.entities.find(e => e.type === 255).hp, 0);
});
test('maintenance keeps 25% and scales the rest', () => {
  assert.equal(maintained(80, 100), 80);
  assert.equal(maintained(80, 0), 20);
  assert.equal(maintained(80, 50), 50);
});
test('combat reduces enemy HP, fog hides enemies, save restores orders and economy', () => {
  const s = game();
  assert.equal(s.seen(s.entities[2]), false);
  const tank = s.add(6, 0, 18, 18),
    enemy = s.add(2, 1, 20, 18);
  s.issue([tank.id], 'attack', enemy);
  ticks(s, 20); // the turret turns to face it before the first shot
  assert.ok(enemy.hp < enemy.maxHp);
  const saved = s.save(),
    restored = game();
  restored.load(saved);
  assert.equal(restored.time, s.time);
  assert.deepEqual(restored.entities, s.entities);
  assert.deepEqual(restored.players, s.players);
  const corrupt = JSON.parse(saved);
  corrupt.entities[0].x = Infinity;
  assert.throws(() => restored.load(corrupt), /Invalid save entity/);
  const old = JSON.parse(saved);
  old.version = 1;
  assert.throws(() => restored.load(old), /Incompatible save/);
});
function duel(attacker, target) {
  const map = fixture();
  map.objects = [
    { type: attacker, owner: 0, x: 10, y: 10 },
    { type: target, owner: 1, x: 12, y: 10 },
  ];
  const s = new Simulation(map, types, { ai: false, move, fog: true, rangeMask });
  for (const e of s.entities) Object.assign(e, { alt: 0, takingOff: false, ordersEnabled: true }); // already airborne
  // Pre-aim using the original footprint and pixel offsets (0x4d9d00).
  const a = s.entities[0];
  for (const weapon of s.weapons(a, s.entities[1])) s.aimed(a, s.entities[1], weapon, false);
  a.dir = a.wantDir ?? a.dir;
  if (a.dir1 !== undefined) a.dir1 = a.wantDir1 ?? a.dir1;
  s.issue([s.entities[1].id], 'move', { x: 12, y: 10 }, 1);
  return s;
}
// 0x40d140 case 3: units attack-move to the target's cell instead; a tower keeps its order.
test('ground-only and anti-air weapons never hit an invalid attack target', () => {
  for (const [a, b] of [
    [6, 9],
    [5, 10],
    [34, 9],
    [43, 6],
    [4, 12],
  ]) {
    const s = duel(a, b),
      [unit, target] = s.entities,
      tower = s.type(unit).kind !== 0;
    s.issue([unit.id], 'hold');
    assert.equal(s.issue([unit.id], 'attack', target), tower ? 0 : 1);
    assert.equal(unit.order.kind, tower ? 'hold' : 'attackMove');
    ticks(s, 30);
    assert.equal(target.hp, target.maxHp, `${a} must not hit ${b}`);
  }
});
test('compatible weapons hit aircraft and buildings; towers accept explicit targets', () => {
  for (const [a, b] of [
    [43, 9],
    [4, 10],
    [6, 12],
    [18, 9],
    [42, 6],
  ]) {
    const s = duel(a, b),
      [unit, target] = s.entities;
    assert.equal(s.issue([unit.id], 'attack', target), 1);
    assert.equal(unit.order.kind, 'attack');
    s.tick();
    flush(s);
    assert.ok(target.hp < target.maxHp);
  }
});
test('damage is base damage minus armor, at least 1', () => {
  const s = duel(6, 7),
    [tank, heavy] = s.entities;
  s.issue([tank.id], 'attack', heavy);
  s.tick();
  flush(s);
  assert.equal(heavy.hp, heavy.maxHp - Math.max(1, type(6).weapons[0].damage - type(7).armor));
});
test('Fighter switches between its default ground and air weapons', () => {
  for (const [targetType, slot] of [
    [12, 0],
    [9, 1],
  ]) {
    const s = duel(10, targetType),
      [fighter, target] = s.entities;
    s.issue([fighter.id], 'attack', target);
    s.tick();
    flush(s);
    assert.equal(
      target.hp,
      target.maxHp - Math.max(1, type(10).weapons[slot].damage - type(targetType).armor),
    );
    assert.equal(fighter.fired.slot, slot);
    assert.equal(fighter.cooldowns[slot], type(10).weapons[slot].delayTicks);
  }
});
test('research-only secondary weapons stay locked, but Fighter secondary is available', () => {
  for (const [id, research] of [
    [9, 41],
    [28, 114],
    [33, 116],
  ]) {
    const t = type(id),
      weapon = t.weapons[1];
    assert.equal(weaponEnabled(t, weapon), false);
    assert.equal(weaponEnabled(t, weapon, [research]), true);
    const s = duel(id, 12);
    assert.ok(s.weapons(s.entities[0]).every(w => w.slot === 0));
  }
  const fighter = type(10);
  assert.equal(weaponEnabled(fighter, fighter.weapons[1]), true);
});
test('firing delay counts 15 Hz ticks and range uses the GUARD_MSK disc', () => {
  const s = duel(6, 12),
    [tank, target] = s.entities,
    delay = type(6).weapons[0].delayTicks,
    hit = type(6).weapons[0].damage;
  s.issue([tank.id], 'attack', target);
  s.tick();
  const first = tank.fired.tick;
  ticks(s, delay - 1);
  assert.equal(tank.fired.tick, first, 'no second shot before the delay');
  ticks(s, 1);
  assert.equal(tank.fired.tick, first + delay);
  flush(s);
  assert.equal(target.hp, target.maxHp - 2 * Math.max(1, hit - type(12).armor));
  const r = type(6).attackRange;
  assert.equal(s.inRange(tank, { x: 10 + r, y: 10 }, r), true);
  assert.equal(s.inRange(tank, { x: 10 + r, y: 10 + r }, r), false);
});
test('auto-targeting ignores incompatible closer enemies; an explicit attack reaches into fog (0x407860)', () => {
  const s = duel(6, 9),
    [tank, chopper] = s.entities,
    ground = s.add(12, 1, 13, 10);
  slowTicks(s, 4);
  flush(s);
  assert.equal(chopper.hp, chopper.maxHp);
  assert.ok(ground.hp < ground.maxHp);
  const hidden = s.add(12, 1, 25, 25);
  assert.equal(s.canSee(0, hidden), false);
  assert.equal(s.issue([tank.id], 'attack', hidden), 1);
  assert.equal(tank.order.targetId, hidden.id);
});
test('simulation is identical at 30, 60 and 144 display frames per second', () => {
  const snapshots = [];
  for (const fps of [30, 60, 144]) {
    const s = duel(6, 12);
    s.ai = true;
    for (let i = 0; i < fps * 6; i++) s.step(1 / fps);
    const saved = JSON.parse(s.save());
    delete saved.accumulator;
    snapshots.push(saved);
  }
  assert.deepEqual(snapshots[0], snapshots[1]);
  assert.deepEqual(snapshots[1], snapshots[2]);
});
test('fixed-step remainder survives saving and pausing does not advance it', () => {
  const s = game();
  s.step(0.05);
  s.paused = true;
  s.step(0.1);
  assert.equal(s.time, 0);
  const restored = game();
  restored.load(s.save());
  restored.step(0.02);
  assert.equal(restored.tickCount, 1);
});
test('stopping a builder suspends construction; repair order resumes it without paying again', () => {
  const s = game(),
    builder = s.entities[0];
  s.build(builder.id, 22, 8, 5);
  const b = site(s, builder),
    credits = s.players[0].credits;
  slowTicks(s, 20);
  s.issue([builder.id], 'stop');
  const progress = b.progress;
  assert.ok(progress > 1 / 8 && progress < 1);
  slowTicks(s, 50);
  assert.equal(b.progress, progress);
  s.issue([builder.id], 'repair', b);
  slowTicks(s, type(22).productionTicks);
  assert.equal(b.progress, 1);
  assert.ok(s.players[0].credits > credits - 30, 'no second payment');
});
test('computer build orders accept own units on the site (0x407860 case 10 checks no placement)', () => {
  const s = game(),
    builder = s.entities[0];
  s.add(0, 0, 8, 5);
  assert.equal(s.build(builder.id, 22, 8, 5), 'Choose clear ground.');
  assert.equal(s.build(builder.id, 22, 8, 5, 0, null), true);
});
test('map-specified zero starting credits remain zero', () => {
  const map = fixture();
  map.players[0].credits = 0;
  const s = new Simulation(map, types, { ai: false, move, rangeMask });
  assert.equal(s.players[0].credits, 0);
  assert.equal(s.produce(s.entities[1].id, 0), 'Insufficient credits');
});
test('travelling shots land after their flight time; heavy tank shells splash a quarter', () => {
  const s = duel(6, 12),
    [shooter, target] = s.entities,
    weapon = s.weapons(shooter, target)[0],
    kind = type(weapon.projectile).projectile;
  assert.ok(kind.speed > 0, 'a travelling projectile');
  s.shoot(shooter, target, weapon);
  assert.deepEqual(s.sounds.at(-1), {
    id: kind.sound,
    variants: kind.soundVariants,
    x: shooter.x,
    y: shooter.y,
  });
  assert.equal(target.hp, target.maxHp);
  assert.equal(s.projectiles.length, 1);
  const restored = new Simulation(s.map, types, { ai: false, move, rangeMask });
  restored.load(s.save());
  assert.equal(restored.projectiles.length, 1);
  flush(s);
  assert.ok(target.hp < target.maxHp);
  assert.ok(s.effects.some(f => f.type === kind.impact));

  const h = duel(7, 6),
    [tank, centre] = h.entities,
    side = h.add(6, 1, centre.x + 1, centre.y),
    friend = h.add(6, 0, centre.x, centre.y + 1),
    attack = h.attackValue(tank, centre, type(7).weapons[0]);
  h.shoot(tank, centre, type(7).weapons[0]);
  assert.equal(h.projectiles.length, 1, 'heavy tank hits await the next effect pass');
  assert.equal(h.projectiles[0].pendingImpact, true);
  assert.equal(centre.hp, centre.maxHp);
  const savedHit = new Simulation(h.map, types, { ai: false, move, rangeMask });
  savedHit.load(h.save());
  assert.equal(savedHit.projectiles[0].pendingImpact, true);
  h.moveProjectiles();
  savedHit.moveProjectiles();
  assert.equal(h.projectiles.length, 0);
  assert.equal(savedHit.byId(centre.id).hp, centre.hp);
  assert.equal(centre.maxHp - centre.hp, Math.max(1, attack - type(6).armor));
  assert.equal(side.maxHp - side.hp, Math.max(1, (attack >> 2) - type(6).armor));
  assert.equal(friend.hp, friend.maxHp, 'no friendly splash');
});
const researchRecords = JSON.parse(
  fs.readFileSync(new URL('../public/assets/research.json', import.meta.url)),
);
test('research gates production and pays its cost over its time at a laboratory', () => {
  const map = fixture();
  map.objects = [
    { type: 13, owner: 0, x: 10, y: 10 },
    { type: 19, owner: 0, x: 20, y: 10 },
    { type: 23, owner: 0, x: 26, y: 10 },
  ];
  const s = new Simulation(map, types, { ai: false, move, rangeMask, research: researchRecords }),
    [factory, lab] = s.entities,
    p = s.players[0],
    dominator = researchRecords.find(r => r.id === 18);
  assert.ok(s.researched(0, 14), 'Builder is researched from the start');
  assert.equal(s.produce(factory.id, 3), 'Research required.');
  assert.equal(
    s.startResearch(lab.id, 22),
    'Research unavailable.',
    'Tank needs its prerequisites',
  );
  assert.equal(s.startResearch(lab.id, 18), true);
  const before = p.credits;
  ticks(s, SLOW_EVERY * (dominator.time - 1));
  assert.equal(s.researched(0, 18), false);
  ticks(s, SLOW_EVERY);
  assert.equal(s.researched(0, 18), true);
  assert.equal(before - p.credits, dominator.cost);
  assert.equal(s.produce(factory.id, 3), true);
  // Without Auto-Research the lab stops and the communication display suggests the next one.
  const [notice] = s.notices.splice(0);
  assert.deepEqual(notice, { lab: lab.id, research: 18, suggest: s.suggestResearch(lab) });
  assert.ok(notice.suggest && !lab.researching);
  // 0x4ef6c0: the history always gets the line; the message line only when the lab carries on.
  const done = name => `Research Completed: ${name}`;
  assert.deepEqual(s.events.filter(e => e.chat).map(e => [e.text, e.chat]), [[null, done(dominator.name)]]);
  // With it the lab moves on and no notice is shown; Stop Research turns Auto-Research off.
  lab.autoResearch = true;
  s.startResearch(lab.id, notice.suggest);
  p.researchPaid[notice.suggest] = researchRecords.find(r => r.id === notice.suggest).cost - 1e-9;
  ticks(s, SLOW_EVERY);
  assert.equal(s.notices.length, 0);
  assert.ok(lab.researching);
  const auto = done(researchRecords.find(r => r.id === notice.suggest).name);
  assert.deepEqual(s.events.at(-1), { ...s.events.at(-1), text: auto, chat: auto });
  s.stopResearch(lab.id);
  assert.equal(lab.researching, null);
  assert.equal(lab.autoResearch, false);

  // 0x507ba0 case 0x1a: completing the ICBM fills the Headquarters (STRING 454, history).
  const hq = s.add(12, 0, 4, 20);
  s.chooseStolen(Object.assign(s.add(31, 0, 4, 26), { stolen: [26], stolenFrom: 1 }).id, 26);
  assert.equal(hq.icbmCharge, 100 * 65536);
  assert.ok(s.events.some(e => e.text === 'ICBM available' && e.chat === 'ICBM available'));

  // Light Plating adds its value to the listed types' armor; Cannon Improvement multiplies damage.
  p.research.push(53, 57);
  const flamer = s.add(5, 1, 3, 3),
    tank = s.add(6, 0, 5, 3);
  s.players[1].research.push(53);
  const attack = s.attackValue(tank, flamer, type(6).weapons[0]);
  assert.equal(attack, Math.floor((type(6).weapons[0].damage * 359) / 256));
  s.applyDamage(flamer, attack);
  assert.equal(flamer.maxHp - flamer.hp, attack - (type(5).armor + 4));
});
const marketData = JSON.parse(
  fs.readFileSync(new URL('../public/assets/market.json', import.meta.url)),
);
test('the market draws researched vehicles, prices follow demand, sold vehicles are paid on arrival', () => {
  const map = fixture();
  map.objects = [{ type: 20, owner: 0, x: 10, y: 10 }];
  const s = new Simulation(map, types, {
      ai: false,
      move,
      rangeMask,
      research: researchRecords,
      market: marketData,
      seed: 7,
    }),
    [mart] = s.entities,
    p = s.players[0];
  s.slowTick();
  assert.equal(s.market.offers.length, marketData.offers);
  assert.ok(
    s.market.offers.every(t => [0, 1, 2, 8].includes(t)),
    'only vehicles researched at the start',
  );
  const type = s.market.offers[0],
    price = s.marketPrice(type),
    cost = types.find(t => t.id === type).cost;
  assert.ok(price >= Math.trunc((40 * cost) / 100) && price <= Math.trunc((237 * cost) / 100));
  const credits = p.credits;
  assert.equal(s.buy(mart.id, 0), true);
  assert.equal(p.credits, credits - price);
  assert.equal(s.market.demand[type], -1, 'a purchase makes the vehicle scarcer');
  const unit = s.entities.at(-1);
  assert.equal(unit.type, type);
  const quote = s.sellPrice(unit);
  assert.equal(s.sell(unit.id, mart.id), true);
  s.tick();
  assert.ok(
    unit.path.length > 0 || Math.hypot(unit.x - unit.order.x, unit.y - unit.order.y) <= 1.5,
    'drives to the Market exit',
  );
  unit.x = unit.order.x;
  unit.y = unit.order.y;
  const before = p.credits;
  s.deliver(unit);
  assert.equal(unit.sold, true);
  assert.equal(p.credits - before, quote);
  assert.equal(s.market.demand[type], 0);
  // Order 4 (0x48ad40) runs the death handler: the cargo dies without Eject System (33).
  const transporter = s.add(8, 0, mart.x + 3, mart.y + 3),
    cargo = s.add(2, 0, mart.x + 3, mart.y + 5);
  s.storePassenger(transporter, cargo);
  assert.equal(s.sell(transporter.id, mart.id), true);
  Object.assign(transporter, { x: transporter.order.x, y: transporter.order.y });
  s.deliver(transporter);
  assert.equal(cargo.hp, 0, 'the cargo goes with the sold Transporter');
  assert.deepEqual(transporter.passengers, []);
});
const intelData = JSON.parse(
  fs.readFileSync(new URL('../public/assets/intelligence.json', import.meta.url)),
);
test('spy missions cost credits, take their time and apply native effects', () => {
  const map = fixture();
  map.objects = [
    { type: 21, owner: 0, x: 8, y: 8 },
    { type: 23, owner: 0, x: 14, y: 8 },
    { type: 19, owner: 1, x: 22, y: 22 },
  ];
  const s = new Simulation(map, types, {
      ai: false,
      move,
      rangeMask,
      research: researchRecords,
      intelligence: intelData,
      seed: 3,
    }),
    [center, , lab] = s.entities,
    p = s.players[0],
    steal = intelData.missions[2];
  assert.equal(s.missionChance(0, 2, 1), steal.chance, 'no intelligence research: base chance');
  p.research.push(65);
  assert.equal(s.missionChance(0, 2, 1), Math.floor((steal.chance * 130) / 100));
  assert.equal(s.startMission(center.id, 2, 0), "Can't spy yourself");
  const credits = p.credits;
  assert.equal(s.startMission(center.id, 2, 1), true);
  assert.equal(p.credits, credits - steal.cost);
  center.spy.success = true;
  center.spy.captured = false;
  // 0x508140 lists only what the spy's player could research now (status bit 4).
  s.players[1].research.push(18, 19);
  p.research.push(18);
  // 0x4efed0: whole steps of ⌊efficiency·100/time⌋ toward 25600.
  const ticks = Math.ceil(25600 / Math.floor((s.efficiency(center) * 100) / steal.time));
  for (let i = 0; i < ticks - 1; i++) s.advanceIntelligence(center);
  assert.ok(center.spy, 'still under way');
  assert.equal(center.secondsLeft, 0, 'under one second left');
  s.advanceIntelligence(center);
  assert.equal(center.spy, null);
  assert.deepEqual(center.stolen, [19], 'state 3: the player chooses what to steal (0x488c00)');
  assert.ok(!s.researched(0, 19));
  assert.equal(s.chooseStolen(center.id, 19), true);
  assert.ok(s.researched(0, 19), 'stole the Flamethrower research');
  assert.equal(center.stolen, null);

  assert.equal(s.startMission(center.id, 4, null, { x: 22, y: 22 }), true);
  Object.assign(center.spy, { success: true, captured: false });
  while (center.spy) s.advanceIntelligence(center);
  assert.ok(s.locked(lab), 'Lock Buildings paralyses buildings in the region');
});
test('Monitor Player reveals the target units for the native monitor duration', () => {
  const map = fixture();
  map.objects = [
    { type: 21, owner: 0, x: 8, y: 8 },
    { type: 6, owner: 1, x: 22, y: 22 },
    { type: 12, owner: 1, x: 26, y: 26 },
  ];
  const s = new Simulation(map, types, {
      ai: false,
      move,
      rangeMask,
      research: researchRecords,
      intelligence: intelData,
    }),
    center = s.entities[0],
    target = s.entities[1],
    building = s.entities[2];
  assert.equal(s.startMission(center.id, 3, 1), true);
  Object.assign(center.spy, { success: true, captured: false });
  center.spy.progress = 25599;
  s.advanceIntelligence(center);
  assert.equal(center.spy, null);
  for (const e of [target, building])
    assert.ok(
      s.intelVision(0).some(v => v.x === e.x && v.y === e.y && v.r === s.type(e).sightRange),
      'a monitored unit or building reveals its own sight range, not a flat radius',
    );
  assert.equal(s.players[0].monitoring[1], intelData.monitorTime * 3);
});
test('resolving a mission tallies outgoing/incoming success and failure for 0x5087d0; cancelling does not', () => {
  const map = fixture();
  map.objects = [
    { type: 21, owner: 0, x: 8, y: 8 },
    { type: 23, owner: 1, x: 22, y: 22 },
  ];
  const s = new Simulation(map, types, {
      ai: false,
      move,
      rangeMask,
      research: researchRecords,
      intelligence: intelData,
    }),
    center = s.entities[0];
  assert.equal(s.startMission(center.id, 0, 1), true);
  Object.assign(center.spy, { success: true, captured: false });
  s.resolveMission(center);
  assert.deepEqual(s.players[0].intelStats, [1, 0, 0, 0], 'outgoing success tallied for the spy');
  assert.deepEqual(
    s.players[1].intelStats,
    [0, 0, 1, 0],
    'incoming success tallied for the target',
  );

  assert.equal(s.startMission(center.id, 0, 1), true);
  Object.assign(center.spy, { success: false, captured: false });
  s.resolveMission(center);
  assert.deepEqual(s.players[0].intelStats, [1, 1, 0, 0], 'outgoing failure tallied');
  assert.deepEqual(s.players[1].intelStats, [0, 0, 1, 1], 'incoming failure tallied');

  // Open Sight (mission 1) targets a region, not a player: no opponent to tally.
  assert.equal(s.startMission(center.id, 1, null, { x: 22, y: 22 }), true);
  Object.assign(center.spy, { success: true, captured: false });
  s.resolveMission(center);
  assert.deepEqual(s.players[0].intelStats, [1, 1, 0, 0], 'regional missions tally nothing');

  assert.equal(s.startMission(center.id, 0, 1), true);
  s.cancelMission(center);
  assert.equal(center.spy, null, 'cancelling clears the mission without throwing');
  assert.deepEqual(s.players[0].intelStats, [1, 1, 0, 0], 'cancelling tallies nothing');
});
test('espionage notice text matches native STRING 310-333 for every mission/outcome', () => {
  const n = extra => ({ mission: 0, success: true, captured: false, robot: false, ...extra });
  assert.equal(espionageNoticeText(strings, n({ success: false })), strings[310]);
  assert.equal(espionageNoticeText(strings, n({ success: false, captured: true })), strings[311]);
  assert.equal(espionageNoticeText(strings, n()), strings[312]);
  assert.equal(espionageNoticeText(strings, n({ captured: true })), strings[313]);
  assert.equal(espionageNoticeText(strings, n({ robot: true, success: false })), strings[324]);
  assert.equal(espionageNoticeText(strings, n({ robot: true })), strings[325]);
  assert.equal(
    espionageNoticeText(strings, n({ mission: 1 })),
    strings[314],
    'Open Sight always succeeds',
  );
  assert.equal(espionageNoticeText(strings, n({ mission: 1, robot: true })), strings[326]);
  assert.equal(espionageNoticeText(strings, n({ mission: 2, found: true })), strings[319]);
  assert.equal(espionageNoticeText(strings, n({ mission: 2, found: false })), strings[320]);
  assert.equal(
    espionageNoticeText(strings, n({ mission: 2, robot: true, found: true })),
    strings[329],
  );
  assert.equal(espionageNoticeText(strings, n({ mission: 3 })), strings[315]);
  assert.equal(espionageNoticeText(strings, n({ mission: 3, captured: true })), strings[316]);
  assert.equal(espionageNoticeText(strings, n({ mission: 3, robot: true })), strings[327]);
  assert.equal(espionageNoticeText(strings, n({ mission: 4 })), strings[317]);
  assert.equal(espionageNoticeText(strings, n({ mission: 4, captured: true })), strings[318]);
  assert.equal(espionageNoticeText(strings, n({ mission: 4, robot: true })), strings[328]);
  assert.equal(espionageNoticeText(strings, n({ mission: 5 })), strings[321]);
  assert.equal(espionageNoticeText(strings, n({ mission: 5, success: false })), strings[322]);
  assert.equal(espionageNoticeText(strings, n({ mission: 5, robot: true })), strings[331]);
});
test('resolving a mission queues the Espionage Completed drop-down (0x431d00/0x431280)', () => {
  const map = fixture();
  map.objects = [
    { type: 21, owner: 0, x: 8, y: 8 },
    { type: 6, owner: 1, x: 22, y: 22 },
  ];
  const s = new Simulation(map, types, {
      ai: false,
      move,
      rangeMask,
      research: researchRecords,
      intelligence: intelData,
    }),
    center = s.entities[0];
  assert.equal(s.startMission(center.id, 0, 1), true);
  Object.assign(center.spy, { success: false, captured: true });
  s.resolveMission(center);
  assert.deepEqual(s.notices, [
    { kind: 'espionage', lab: center.id, mission: 0, success: false, captured: true, robot: false },
  ]);

  assert.equal(s.startMission(center.id, 0, 1), true);
  Object.assign(center.spy, { success: true, captured: false });
  s.notices = [];
  s.resolveMission(center);
  const [notice] = s.notices;
  assert.equal(
    notice.lab,
    center.id,
    'Zoom selects the Intelligence Center, matching a lab notice',
  );
  assert.deepEqual(
    notice.report,
    { name: 'Enemy', credits: 10000, air: 0, ground: 1, buildings: 0, towers: 0, allies: [] },
    'carries the 0x434020 report: credits, air/ground units, buildings/towers, allies/neutrals',
  );
  assert.equal(espionageNoticeText(strings, notice), strings[312]);
});
test('Information Centers produce six queued viruses for 250 credits each', () => {
  const map = fixture();
  map.players[0].faction = 1;
  map.objects = [{ type: 46, owner: 0, x: 8, y: 8 }];
  const s = new Simulation(map, types, { ai: false, move, rangeMask, intelligence: intelData }),
    center = s.entities[0],
    credits = s.players[0].credits;
  assert.equal(s.createVirus(center.id), true);
  assert.equal(s.players[0].credits, credits - intelData.virusCost);
  assert.equal(center.virusQueue, 1);
  center.virusProgress = 25599;
  s.advanceIntelligence(center);
  assert.equal(center.viruses, 1);
  assert.equal(center.virusQueue, 0);
  center.viruses = 6;
  assert.equal(s.createVirus(center.id), "Can't create any more viruses");
});
test('abilities charge to full, then drain while active; invulnerability blocks damage', () => {
  const s = duel(7, 6),
    [tank, enemy] = s.entities,
    t = type(7);
  s.initResearch(researchRecords);
  s.players[0].research.push(45);
  assert.equal(s.activate(tank), false, 'needs a full meter');
  // Invulnerability has no manualDivisor (case 0x28, with an "already activated" guard), so a
  // manual click needs a full meter too, same as automatic casting.
  tank.energy = Math.floor(t.ability.max / 100) * 65536;
  assert.equal(s.activate(tank), false, 'a manual click still needs a full meter');
  tank.energy = 0;
  const ticksToFull = Math.ceil((t.ability.max * 65536) / t.ability.recharge);
  for (let i = 0; i < ticksToFull; i++) s.chargeAbility(tank);
  assert.equal(s.energy(tank), t.ability.max);
  assert.equal(s.activate(tank), true);
  s.applyDamage(tank, 500);
  assert.equal(tank.hp, tank.maxHp);
  for (let i = 0; i < 100 && tank.active; i++) s.chargeAbility(tank);
  assert.equal(tank.active, false, 'switches off when drained');
  s.applyDamage(tank, 500);
  assert.ok(tank.hp < tank.maxHp);
  assert.ok(enemy);
});
test('invulnerability switches on automatically when hit, not while shooting (0x4dc1d0/0x4e9240)', () => {
  const s = duel(7, 6),
    [tank, enemy] = s.entities;
  s.initResearch(researchRecords);
  s.players[0].research.push(45);
  tank.energy = type(7).ability.max * 65536;
  tank.autoTarget = enemy; // a target alone must not trigger it
  s.slowTick();
  assert.ok(!tank.active);
  assert.equal(tank.energy, type(7).ability.max * 65536, 'no drain without being hit');
  s.applyDamage(tank, 10);
  assert.equal(tank.underFire, true);
  s.slowTick();
  assert.equal(tank.active, true, 'activates on the slow tick after a hit');
  assert.ok(s.sounds.some(x => x.id === 78), 'CONST 0x478 when it switches on');
  assert.ok(!tank.underFire, 'the flag lasts one slow tick');
});
test('a manual Stealth toggle plays the generic ability sounds (order 0x1c: CONST 0x460 / 0x464)', () => {
  const s = duel(10, 9),
    [fighter] = s.entities;
  s.initResearch(researchRecords);
  s.players[0].research.push(44);
  fighter.energy = type(10).ability.max * 65536;
  s.sounds.length = 0;
  assert.equal(s.activate(fighter), true);
  assert.deepEqual(s.sounds.map(x => x.id), [72]);
  s.deactivate(fighter, 73);
  assert.deepEqual(s.sounds.map(x => x.id), [72, 73]);
});
test('a Fighter cloaks automatically when hit while withdrawing, and uncloaks once no enemy is in sight (0x4e9540)', () => {
  const s = duel(10, 9),
    [fighter, enemy] = s.entities;
  s.initResearch(researchRecords);
  s.players[0].research.push(44);
  fighter.energy = (Math.floor(type(10).ability.max / 16) - 1) * 65536; // 17 of 300
  fighter.autoTarget = enemy; // a target alone must not trigger it
  s.applyDamage(fighter, 1);
  s.slowTick();
  assert.ok(!fighter.active, 'hit, but not exploring, retreating or withdrawing');
  fighter.order = { kind: 'harass', phase: 'withdraw' };
  s.slowTick();
  assert.ok(!fighter.active, 'needs a hit since the last slow tick');
  s.applyDamage(fighter, 1);
  s.slowTick();
  assert.ok(!fighter.active, 'below a sixteenth of the meter');
  fighter.energy = Math.floor(type(10).ability.max / 16) * 65536; // 18 of 300, not full
  s.applyDamage(fighter, 1);
  s.slowTick();
  assert.equal(fighter.active, true);
  assert.equal(fighter.autoTarget, null);
  assert.ok(s.sounds.some(x => x.id === 76), 'CONST 0x470 when it switches on');
  s.slowTick();
  assert.equal(fighter.active, true, 'stays on while an enemy is in sight');
  enemy.hp = 0;
  s.slowTick();
  assert.equal(fighter.active, false, 'switches off with nothing in sight');
});
test('a manual click needs only 1% of the meter for Nitro (0x44db60 case 0x21)', () => {
  const s = duel(2, 6),
    [explorer] = s.entities,
    t = type(2);
  s.initResearch(researchRecords);
  s.players[0].research.push(30);
  assert.equal(s.activate(explorer), false, 'no charge yet');
  explorer.energy = Math.floor(t.ability.max / 100) * 65536;
  assert.equal(s.activate(explorer), true, 'Nitro only needs 1% of its meter manually');
});
test('automatic Nitro: retreating in transit, or hit while exploring; off once idle (0x4e7f90)', () => {
  const s = duel(2, 6),
    [explorer] = s.entities,
    floor = Math.floor(type(2).ability.max / 16);
  s.initResearch(researchRecords);
  s.players[0].research.push(30);
  explorer.order = { kind: 'retreat' };
  explorer.pathStatus = 3;
  explorer.energy = (floor - 1) * 65536;
  s.slowTick();
  assert.ok(!explorer.active, 'below a sixteenth of the meter');
  explorer.energy = floor * 65536;
  s.slowTick();
  assert.equal(explorer.active, true, 'a retreat in transit needs no hit');
  assert.ok(s.sounds.some(x => x.id === 72), 'CONST 0x460');
  explorer.pathStatus = 0;
  s.slowTick();
  assert.equal(explorer.active, false, 'off once the retreat is out of transit');
  explorer.order = { kind: 'explore' };
  s.slowTick();
  assert.ok(!explorer.active, 'exploring needs a hit');
  s.applyDamage(explorer, 1);
  s.slowTick();
  assert.equal(explorer.active, true);
  s.slowTick();
  assert.equal(explorer.active, true, 'exploring keeps it on');
  explorer.order = null;
  s.slowTick();
  assert.equal(explorer.active, false, 'off when idle');
  explorer.energy = floor * 65536;
  assert.equal(s.activate(explorer), true);
  s.slowTick();
  assert.equal(explorer.active, true, 'a manual Nitro stays on');
});
test('Napalm needs 10% of its meter manually, between Nitro\'s 1% and Invulnerability\'s full (case 0x27, 0x4ea600)', () => {
  const s = duel(5, 6),
    [thrower] = s.entities,
    t = type(5);
  s.initResearch(researchRecords);
  s.players[0].research.push(38);
  thrower.energy = Math.floor(t.ability.max / 100) * 65536; // 1%, as Nitro would need
  assert.equal(s.activate(thrower), false, "1% isn't enough for Napalm");
  thrower.energy = Math.floor(t.ability.max / 10) * 65536; // 10%
  assert.equal(s.activate(thrower), true, 'Napalm only needs 10% of its meter manually');
});
test('transporters carry up to their weight capacity and unload one at a time', () => {
  const s = duel(8, 6),
    [carrier, enemy] = s.entities,
    tanks = [s.add(6, 0, 12, 14), s.add(6, 0, 13, 14)],
    heavy = s.add(7, 0, 14, 14);
  enemy.hp = 0;
  assert.equal(s.capacity(carrier), 6000);
  assert.equal(s.loadUnits(carrier.id, [tanks[0].id]), true);
  for (let i = 0; i < 400 && carrier.order?.phase !== 'lower'; i++) s.tick();
  assert.ok(s.sounds.some(x => x.id === 54), 'load sound (CONST 0x4a0) as it starts lowering');
  for (let i = 0; i < 400 && !tanks[0].carriedBy; i++) s.tick();
  assert.equal(tanks[0].carriedBy, carrier.id);
  assert.equal(carrier.alt, 24);
  assert.equal(s.seen(tanks[0]), false);
  assert.equal(s.canCarry(carrier, tanks[1]), false, '4000 + 4000 exceeds 6000');
  assert.equal(s.canCarry(carrier, heavy), false);
  for (let i = 0; i < 400 && carrier.order; i++) s.tick();
  assert.equal(carrier.alt, 0, 'back at cruising altitude');
  const builder = s.add(0, 0, 12, 14); // where the first passenger boarded
  assert.equal(s.loadUnits(carrier.id, [builder.id]), true);
  for (let i = 0; i < 600 && (!builder.carriedBy || carrier.order); i++) s.tick();
  assert.deepEqual(carrier.passengers, [tanks[0].id, builder.id]);
  // Unload is aimed at a cell: the Transporter hovers two rows north of it and drops there.
  assert.equal(s.unloadAt(carrier.id, { x: 20, y: 20 }), true);
  for (let i = 0; i < 400 && carrier.order?.phase !== 'lower'; i++) s.tick();
  assert.deepEqual(s.cellOf(carrier), { x: 20, y: 18 });
  assert.ok(s.sounds.some(x => x.id === 56), 'unload sound (CONST 0x4a4)');
  assert.notEqual(tanks[0].carriedBy, undefined, 'still aboard while the Transporter lowers');
  for (let i = 0; i < 400 && carrier.passengers.length === 2; i++) s.tick();
  assert.equal(tanks[0].carriedBy, undefined);
  assert.deepEqual({ x: tanks[0].x, y: tanks[0].y }, { x: 20, y: 20 });
  assert.equal(carrier.order.phase, 'rise', 'rises before the next passenger');
  assert.equal(builder.carriedBy, carrier.id);
  for (let i = 0; i < 400 && carrier.passengers.length; i++) s.tick();
  assert.equal(builder.carriedBy, undefined);
  assert.notDeepEqual({ x: builder.x, y: builder.y }, { x: 20, y: 20 }, 'moved on to a free cell');
  for (let i = 0; i < 400 && carrier.order; i++) s.tick();
  assert.equal(carrier.alt, 0);
  assert.equal(s.unloadAt(carrier.id, { x: 20, y: 20 }), 'Nothing to unload.');
});
test('a carrier and a boarding unit moving towards each other meet instead of swapping cells', () => {
  for (const [x, y] of [[9, 14], [12, 17], [11, 16], [10, 17], [15, 16]]) {
    const s = duel(8, 6),
      [carrier, enemy] = s.entities,
      tank = s.add(6, 0, 12, 14);
    enemy.hp = 0;
    s.add(6, 0, 13, 14);
    s.add(7, 0, 14, 14);
    s.loadUnits(carrier.id, [tank.id]);
    for (let i = 0; i < 600 && (!tank.carriedBy || carrier.order); i++) s.tick();
    const u = s.add(0, 0, x, y);
    assert.equal(s.loadUnits(carrier.id, [u.id]), true);
    for (let i = 0; i < 400 && !u.carriedBy; i++) s.tick();
    assert.equal(u.carriedBy, carrier.id, `boarded from ${x},${y}`);
  }
});
test('a Twister loads with effect 0x77 and unloads a passenger a tick with effect 0x78', () => {
  const s = duel(32, 6),
    [carrier] = s.entities,
    u = s.add(26, 0, 10, 14),
    v = s.add(0, 0, 11, 14);
  assert.equal(s.loadUnits(carrier.id, [u.id, v.id]), true);
  for (let i = 0; i < 600 && carrier.passengers?.length !== 2; i++) s.tick();
  assert.equal(carrier.passengers.length, 2);
  assert.ok(s.effects.some(f => f.type === 119));
  const [first, second] = carrier.passengers.map(id => s.entity(id));
  s.initResearch(researchRecords);
  s.players[0].research.push(110); // adjacent landing cells without moving the carrier
  assert.equal(s.unloadAt(carrier.id, { x: 20, y: 20 }), true);
  for (let i = 0; i < 400 && carrier.passengers.length === 2; i++) s.tick();
  assert.deepEqual({ x: first.x, y: first.y }, { x: 20, y: 20 });
  assert.equal(carrier.passengers.length, 1);
  s.tick();
  assert.equal(carrier.passengers.length, 0, 'the next one on the following tick');
  assert.deepEqual({ x: second.x, y: second.y }, { x: 20, y: 19 });
  assert.ok(s.effects.some(f => f.type === 120));
});
test('demolishing returns cost as HP falls; the Recycle Facility converts admitted units to ore then credits', () => {
  const map = fixture();
  map.objects = [
    { type: 13, owner: 0, x: 10, y: 10 },
    { type: 45, owner: 0, x: 20, y: 10 },
    { type: 26, owner: 0, x: 20, y: 13 },
  ];
  const s = new Simulation(map, types, { ai: false, move, rangeMask }),
    [factory, facility, raider] = s.entities,
    p = s.players[0],
    start = p.credits;
  s.demolish(factory.id);
  for (let i = 0; i < 2000 && !factory.sold; i++) s.serviceBuilding(factory, p);
  assert.equal(factory.sold, true);
  assert.ok(p.credits - start > type(13).cost * 0.95, 'about the full cost back');
  const before = p.credits;
  assert.equal(s.sendToFacility([raider.id], facility.id, 'recycle'), true);
  for (let i = 0; i < 2000 && !raider.sold; i++) s.tick();
  assert.equal(raider.sold, true);
  assert.equal(facility.stock, type(26).cost * 40);
  assert.equal(p.credits, before, 'credits arrive only as the stored ore is refined');
  facility.power = 256;
  for (let i = 0; i < 2000 && facility.stock >= 40; i++) s.serviceBuilding(facility, p);
  assert.equal(p.credits - before, type(26).cost);
});
test('Domination destroys holograms, takes Abominables for good and unmasks camouflaged Raiders (0x4e9d80)', () => {
  const s = duel(3, 6),
    [d, tank] = s.entities;
  s.add(13, 1, 25, 25);
  s.initResearch(researchRecords);
  s.players[0].research.push(37);
  const charge = () => (d.energy = s.energyMax(d) * 65536);
  charge();
  // handleCommandButton case 0x34 refusals (STRING 411–414, 440).
  assert.equal(s.dominate(d.id, s.add(13, 1, 20, 20).id), 'Only vehicles can be dominated');
  assert.equal(s.dominate(d.id, s.add(6, 0, 14, 14).id), 'Only vehicles of other players can be dominated');
  assert.equal(s.dominate(d.id, s.add(6, 0, 15, 15, { hologram: true }).id), "Can't dominate holograms");

  const hologram = s.add(6, 1, 11, 11, { hologram: true });
  s.sounds = [];
  s.applyDomination(d, hologram);
  assert.equal(hologram.hp, 0, 'an enemy hologram is destroyed');
  assert.equal(s.energy(d), 0, 'and the charge is spent');
  assert.equal(s.sounds.at(-1).id, 61, 'CONST 0x44c at the Dominator');

  charge();
  const abominable = s.add(50, 8, 11, 9);
  s.applyDomination(d, abominable);
  assert.equal(abominable.owner, 0);
  assert.equal(abominable.dominatedBy, undefined, 'no link: permanent');
  assert.equal(s.researchOwner(abominable), 0);

  charge();
  const raider = s.add(26, 1, 9, 9, { active: true });
  s.applyDomination(d, raider);
  assert.equal(raider.owner, 0);
  assert.equal(raider.dominatedBy, 0);
  assert.ok(!raider.active, 'unmasked');
  assert.equal(s.sounds.find(x => x.id === 81) !== undefined, true, 'CONST 0x484');

  charge();
  const linked = s.add(26, 1, 9, 11, { active: true });
  Object.assign(linked, { dominatedBy: 1, originalOwner: 2 });
  assert.equal(s.dominate(d.id, linked.id), true, 'a linked enemy camouflaged Raider can still be unmasked');
  s.applyDomination(d, linked);
  assert.equal(linked.owner, 1, 'only unmasked');
  assert.ok(!linked.active);
  assert.equal(s.dominate(d.id, tank.id), 'Domination is not charged.');

  charge();
  s.effectSlotAvailable = () => false;
  s.sounds = [];
  s.applyDomination(d, tank);
  assert.equal(tank.owner, 1, 'no slot for the link effect: no control');
  assert.equal(tank.dominatedBy, undefined);
  assert.equal(s.energy(d), s.energyMax(d), 'and no charge spent');
  assert.equal(s.sounds.at(-1).id, 61, 'the sound still plays (0x4ea153)');
});
test('domination lasts until the dominating or the original player is eliminated', () => {
  const s = duel(3, 6),
    [dominator, tank] = s.entities;
  s.add(13, 1, 25, 25); // keeps the original owner in the game
  s.initResearch(researchRecords);
  assert.notEqual(s.dominate(dominator.id, tank.id), true, 'needs the research');
  s.players[0].research.push(37);
  assert.equal(s.dominate(dominator.id, tank.id), 'Domination is not charged.');
  dominator.energy = s.energyMax(dominator) * 65536;
  assert.equal(s.dominate(dominator.id, tank.id), true);
  assert.equal(dominator.order.kind, 'dominate', 'order 0x27 walks into range first');
  for (let i = 0; i < 300 && tank.owner !== 0; i++) s.tick();
  assert.equal(tank.owner, 0);
  assert.equal(dominator.order, null, 'Stop once dominated');
  assert.equal(s.energy(dominator), 0);
  for (let i = 0; i < 600; i++) s.slowTick();
  assert.equal(tank.owner, 0, 'no countdown (payload 0x16d is never decremented)');
  s.players[0].defeated = true;
  s.releaseDomination(tank);
  assert.equal(tank.owner, 1, 'control returns when the dominator is eliminated');
});
test('an Explorer plants a charged Time Bomb that blasts the 3×3 cells after its fuse', () => {
  const s = duel(2, 6),
    [explorer, tank] = s.entities;
  s.initResearch(researchRecords);
  s.players[0].research.push(31);
  assert.equal(s.plantBomb(explorer.id, tank), 'No Time Bomb ready.');
  explorer.bombCharge = 100 * 65536;
  assert.equal(s.plantBomb(explorer.id, { x: tank.x - 1, y: tank.y }), true);
  for (let i = 0; i < 300 && !s.entities.some(e => e.type === 63); i++) s.tick();
  const bomb = s.entities.find(e => e.type === 63);
  assert.ok(bomb, 'planted');
  assert.equal(s.bombCharge(explorer), 0);
  tank.x = bomb.x + 1;
  tank.y = bomb.y;
  tank.path = [];
  tank.order = { kind: 'hold' };
  // Cargo boarded on the blast cells is off the map (0x4df770), out of 0x4127b0's reach.
  const carrier = s.add(8, 1, bomb.x, bomb.y - 4),
    cargo = s.add(2, 1, bomb.x, bomb.y);
  s.storePassenger(carrier, cargo);
  const fuse = bomb.fuse, hpBeforeBlast = tank.hp;
  for (let i = 0; i < fuse; i++) s.bombTick(bomb);
  assert.equal(bomb.sold, true);
  assert.equal(hpBeforeBlast - tank.hp, Math.max(1, bomb.blast - type(6).armor));
  assert.equal(cargo.hp, cargo.maxHp, 'carried units are not hit');
  // Nor are shells landing on the cell where the cargo boarded (victimsAt, same 0x4127b0).
  assert.deepEqual(s.victimsAt(Math.round(cargo.x), Math.round(cargo.y), { owner: 0 }), []);
});
test('a Builder lays a hidden land mine that an enemy ground unit sets off', () => {
  const s = duel(0, 6),
    [builder, tank] = s.entities;
  s.restoreUnit(tank, 28, 28);
  s.initResearch(researchRecords);
  s.players[0].research.push(28);
  const credits = s.players[0].credits;
  assert.equal(s.layMine(builder.id, { x: 8, y: 10 }), true);
  for (let i = 0; i < 600 && !s.mines?.length; i++) s.tick();
  assert.equal(s.mines.length, 1);
  assert.ok(s.players[0].credits <= credits - 100);
  assert.equal(s.mineFrame(s.mines[0], 1), null, 'hidden from the enemy');
  s.restoreUnit(builder, 5, 15);
  s.restoreUnit(tank, 8, 10);
  tank.order = { kind: 'hold' };
  s.checkMines();
  assert.equal(s.mines.length, 0);
  assert.equal(tank.maxHp - tank.hp, Math.max(1, 300 - type(6).armor));
});
test('Teleport spends energy and moves the Twister; Camouflage hides a Raider from targeting', () => {
  const s = duel(32, 26),
    [twister, raider] = s.entities;
  s.initResearch(researchRecords);
  s.players[0].research.push(111);
  s.players[1].research.push(108);
  twister.energy = 300 * 65536;
  assert.equal(s.teleport(twister.id, { x: 25, y: 25 }), true);
  assert.ok(Math.abs(twister.x - 25) <= 1 && Math.abs(twister.y - 25) <= 1);
  assert.equal(s.energy(twister), 50);
  raider.energy = s.energyMax(raider) * 65536;
  assert.equal(s.activate(raider), true);
  const tank = s.add(6, 0, raider.x - 2, raider.y);
  assert.equal(s.canAttack(tank, raider), false, 'disguised');
  s.applyDamage(raider, 10, 0);
  assert.equal(raider.active, false, 'being attacked ends it');
  assert.equal(s.canAttack(tank, raider), true);
});
test('Nova spends energy and hits enemies on the expanding native rings', () => {
  const s = duel(27, 6),
    [electro, tank] = s.entities;
  s.initResearch(researchRecords);
  s.players[0].research.push(113);
  electro.energy = 250 * 65536;
  tank.x = electro.x + 2;
  tank.y = electro.y;
  tank.order = { kind: 'hold' };
  assert.equal(s.nova(electro.id), true);
  assert.equal(s.energy(electro), 50);
  for (let i = 0; i < 60; i++) s.novaTick(s.tickCount++);
  assert.equal(tank.maxHp - tank.hp, Math.max(1, 5 * 10 - type(6).armor), 'ring 1 (×5) only');
});
test('the maintenance setting scales upkeep and caps unit maintenance', () => {
  const s = duel(6, 12),
    p = s.players[0];
  p.maintenanceSetting = 50;
  s.upkeep();
  assert.equal(p.maintenance, 50);
  const [tank] = s.entities;
  tank.maint = 100;
  for (let i = 0; i < 60; i++) s.slowTick();
  assert.ok(tank.maint < 100, 'drifts down toward the setting');
});
test('Incendiary Missile sets the 3×3 cells on fire: attack · weight / 3000 per tick, ignoring armor', () => {
  const s = duel(9, 6),
    [chopper, tank] = s.entities;
  s.initResearch(researchRecords);
  s.players[0].research.push(40);
  tank.order = { kind: 'hold' };
  assert.equal(s.incendiary(chopper.id, tank), 'Incendiary Missile is not charged.');
  chopper.energy = type(9).ability.max * 65536;
  assert.equal(s.incendiary(chopper.id, tank), true);
  assert.equal(chopper.order.kind, 'incendiary');
  for (let i = 0; i < 300 && !tank.burn; i++) s.tick();
  assert.ok(tank.burn, 'on fire');
  assert.ok(s.energy(chopper) < 1, 'spent');
  const perTick = Math.floor((5 * type(6).weight) / 3000),
    before = tank.hp,
    ticks = tank.burn.ticks;
  for (let i = 0; i < ticks; i++) s.burnTick(tank);
  assert.equal(before - tank.hp, perTick * ticks);
  assert.equal(tank.burn.ticks, 0);
  s.burnTick(tank);
  assert.equal(tank.burn, undefined);
});
test('automatic Incendiary Missile ignores aircraft and aims at the best ground cell (0x4fb450 / 0x4e8900)', () => {
  const s = game(),
    chopper = s.add(9, 0, 10, 10),
    fighter = s.add(10, 1, 12, 10);
  s.initResearch(researchRecords);
  s.players[0].research.push(40);
  chopper.energy = type(9).ability.max * 65536;
  s.targetingSweep();
  assert.ok(chopper.cands.includes(fighter.id));
  s.autoAbility(chopper);
  assert.equal(chopper.order, null, 'only aircraft listed: no shot');
  const tank = s.add(6, 1, 10, 12);
  s.add(1, 1, 8, 12);
  s.targetingSweep();
  s.autoAbility(chopper);
  assert.equal(chopper.order.kind, 'incendiary', 'order 0x55');
  assert.deepEqual([chopper.order.x, chopper.order.y], [9, 11], 'first cell covering both, in disc order');
  assert.ok(tank);
});
test('targeted auto abilities cast only idle, holding, moving, patrolling or between harass legs (+0x45 / +0x59)', () => {
  const s = game(),
    chopper = s.add(9, 0, 10, 10),
    tank = s.add(6, 1, 10, 12);
  s.initResearch(researchRecords);
  s.players[0].research.push(40);
  s.targetingSweep();
  const casts = (order, status = 0) => {
    chopper.order = order;
    chopper.pathStatus = status;
    chopper.energy = type(9).ability.max * 65536;
    s.autoAbility(chopper);
    return chopper.order?.kind === 'incendiary';
  };
  assert.ok(casts(null), 'idle');
  assert.ok(casts({ kind: 'patrol', x: 20, y: 10, origin: { x: 10, y: 10 } }));
  assert.ok(!casts({ kind: 'attack', targetId: tank.id }), 'attack order on a target: state 2');
  assert.ok(!casts({ kind: 'escort', targetId: tank.id }));
  assert.ok(casts({ kind: 'attack', targetId: tank.id, resume: { kind: 'move', x: 10, y: 10 } }), 'helping');
  assert.ok(!casts(null, 3), 'in transit');
  assert.ok(casts({ kind: 'harass', phase: 'engage', x: 20, y: 10, origin: { x: 10, y: 10 } }));
  assert.ok(casts({ kind: 'harass', phase: 'recover', x: 20, y: 10, origin: { x: 10, y: 10 } }));
  assert.ok(!casts({ kind: 'harass', phase: 'advance' }));
  assert.ok(!casts({ kind: 'harass', phase: 'withdraw' }));
});
test('automatic Radioactive Cloud ignores aircraft and aims at the fullest ground disc (0x4eb370)', () => {
  const s = game(),
    chaos = s.add(29, 0, 10, 10);
  s.add(10, 1, 12, 10);
  s.initResearch(researchRecords);
  s.players[0].research.push(117);
  chaos.energy = type(29).ability.max * 65536;
  s.autoAbility(chaos);
  assert.equal(chaos.order, null, 'only aircraft around: no shot');
  s.add(6, 1, 13, 10);
  s.targetingSweep();
  s.autoAbility(chaos);
  assert.equal(chaos.order.kind, 'radioactiveCloud', 'order 0x58');
  assert.deepEqual([chaos.order.x, chaos.order.y], [13, 10], 'one unit: its own cell, spread 0');
});
test('automatic Incinerator Beam takes the hardest-hitting listed ground target (0x4fa680)', () => {
  const s = game(),
    incinerator = s.add(30, 0, 10, 10);
  s.add(10, 1, 12, 10);
  s.add(1, 1, 10, 12);
  const tank = s.add(6, 1, 12, 11);
  s.initResearch(researchRecords);
  s.players[0].research.push(119);
  s.targetingSweep();
  assert.equal(s.incineratorTarget(incinerator), tank);
  tank.type = 7;
  tank.active = true;
  assert.equal(s.incineratorTarget(incinerator), null, 'an invulnerable Heavy Tank is refused');
});
test('Airstrike drops three half-splash bombs; Incubation hatches a Vampire from an Abominable', () => {
  const s = duel(8, 6),
    [transporter, tank] = s.entities;
  s.initResearch(researchRecords);
  s.players[0].research.push(34, 35);
  transporter.airstrikeCharge = 100 * 65536;
  s.restoreUnit(tank, 18, 10);
  tank.order = { kind: 'hold' };
  assert.equal(s.airstrike(transporter.id, tank), true);
  for (let i = 0; i < 600 && (transporter.order || s.projectiles.length); i++) s.tick();
  assert.ok(tank.hp < tank.maxHp, 'bombed');

  const d = s.add(3, 0, 20, 20),
    abominable = s.add(50, 8, 21, 20);
  d.energy = 300 * 65536;
  assert.equal(s.incubate(d.id, abominable.id), true);
  assert.equal(d.order.kind, 'incubate', 'order 0x29 walks into range first');
  for (let i = 0; i < 300 && !abominable.incubation; i++) s.tick();
  assert.equal(s.energy(d), 100, 'payload 0x267 = 200 energy');
  assert.equal(d.order, null, 'Stop once planted');
  const ticks = abominable.incubation.ticks;
  for (let i = 0; i < ticks; i++) s.incubationTick(abominable);
  assert.equal(abominable.hp, 0);
  assert.ok(
    s.entities.some(e => e.type === 11 && e.owner === 0 && e.hp > 0),
    'Vampire for the incubator',
  );
});
test('Radioactive Cloud pulses in its disc; Incinerator Beam hits for 1200; Energy Steal leeches power', () => {
  const s = duel(29, 6),
    [chaos, tank] = s.entities;
  s.initResearch(researchRecords);
  s.players[0].research.push(117, 119, 112);
  tank.order = { kind: 'hold' };
  chaos.energy = type(29).ability.max * 65536;
  assert.equal(s.radioactiveCloud(chaos.id, tank), true);
  assert.equal(chaos.order.kind, 'radioactiveCloud');
  for (let i = 0; i < 300 && !s.projectiles.length; i++) s.tick();
  for (let i = 0; i < 300 && s.projectiles.length; i++) s.moveProjectiles();
  assert.equal(s.clouds.length, 1);
  const before = tank.hp;
  for (let i = 0; i < 5; i++) s.cloudTick();
  const perPulse = Math.floor((40 * type(6).weight) / 3000); // armor does not apply (0x415270)
  assert.equal(before - tank.hp, 5 * perPulse);
  assert.equal(s.clouds[0].fadeAnimation, 2);

  const inc = s.add(30, 0, tank.x - 2, tank.y);
  inc.energy = type(30).ability.max * 65536;
  const hp = tank.hp;
  assert.equal(s.incineratorBeam(inc.id, tank.id), true);
  for (let i = 0; i < 100 && inc.order; i++) { s.incineratorAction(inc); s.turn(inc); }
  for (let i = 0; i < 300 && s.projectiles.length; i++) s.moveProjectiles();
  assert.equal(hp - tank.hp, 1200 - s.armorOf(tank));

  const hq = s.add(12, 1, 25, 25),
    electro = s.add(27, 0, 22, 25);
  assert.equal(s.energySteal(electro.id, hq.id), true);
  for (let i = 0; i < 600 && !electro.plugged; i++) s.tick();
  assert.equal(hq.leeches, 1);
  s.updatePower();
  assert.ok(s.players[1].demand >= 500, 'the grid carries the Electro payload 0x26c demand');
});
test('Force Field soaks damage from energy first and recharges faster with the advanced research', () => {
  const s = duel(33, 6),
    [avenger] = s.entities;
  s.initResearch(researchRecords);
  s.players[0].research.push(136);
  // A manual click only needs 1% of the max charge (0x4cf360 case 0x4d).
  avenger.energy = Math.floor(type(33).ability.max / 100) * 65536;
  assert.equal(s.toggleForceField(avenger.id), true, 'a manual click only needs 1% of the max charge');
  assert.equal(s.effects.filter(f => f.shieldOf === avenger.id).length, 1, 'the shield effect is linked');
  s.toggleForceField(avenger.id);
  assert.equal(s.effects.some(f => f.shieldOf === avenger.id), false);
  avenger.energy = type(33).ability.max * 65536;
  assert.equal(s.toggleForceField(avenger.id), true);
  const hp = avenger.hp,
    damage = 50 - s.armorOf(avenger);
  s.applyDamage(avenger, 50, 1);
  assert.equal(avenger.hp, hp, 'absorbed');
  assert.equal(s.energy(avenger), type(33).ability.max - damage);
  assert.equal(s.effects.find(f => f.shieldOf === avenger.id).anim, 1, 'a hit plays animation 1');
  s.applyDamage(avenger, 100000, 1);
  assert.ok(avenger.hp < hp);
  s.shieldTick();
  assert.equal(avenger.shield, false, 'collapses when energy runs out');
});
test('the automatic Force Field rises only when hit and drops after 15 quiet slow ticks', () => {
  const s = duel(33, 6),
    [avenger] = s.entities,
    max = type(33).ability.max;
  s.initResearch(researchRecords);
  s.players[0].research.push(136);
  // 0x4d99c0: whole energy · 16 ≥ max & 0xfff0, and flag 0x20000 (hit since the last slow tick).
  avenger.energy = (Math.floor(max / 16) - 1) * 65536;
  avenger.underFire = true;
  s.autoForceField(avenger);
  assert.equal(avenger.shield, undefined, 'not enough charge');
  avenger.energy = Math.floor(max / 16) * 65536;
  avenger.underFire = false;
  s.autoForceField(avenger);
  assert.equal(avenger.shield, undefined, 'not hit');
  avenger.underFire = true;
  s.autoForceField(avenger);
  assert.equal(avenger.shield, true);
  avenger.underFire = false;
  for (let i = 0; i < 14; i++) s.autoForceField(avenger);
  s.applyDamage(avenger, 1, 1);
  for (let i = 0; i < 14; i++) s.autoForceField(avenger);
  assert.equal(avenger.shield, true, 'a hit restarts the count');
  s.autoForceField(avenger);
  assert.equal(avenger.shield, false, 'type byte 0x239 slow ticks without a hit');
  // A manually raised shield stays up.
  avenger.energy = max * 65536;
  s.toggleForceField(avenger.id);
  for (let i = 0; i < 30; i++) s.autoForceField(avenger);
  assert.equal(avenger.shield, true);
});
test('the Control Center clones real units and projects harmless holograms (0x4ef400, 0x415270)', () => {
  const map = fixture();
  map.objects = [
    { type: 36, owner: 0, x: 10, y: 10 },
    { type: 47, owner: 0, x: 16, y: 10 },
    { type: 6, owner: 1, x: 20, y: 14 },
  ];
  const s = new Simulation(map, types, {
      ai: false,
      move,
      rangeMask,
      research: researchRecords,
      fog: false,
    }),
    [cc, , tank] = s.entities;
  s.players[0].research.push(105, 106);
  assert.equal(s.makeCopy(cc.id, tank.id, 'clone'), 'No clone ready.');
  cc.cloneCharge = cc.hologramCharge = 100 * 65536;
  assert.equal(s.makeCopy(cc.id, tank.id, 'clone'), true);
  assert.equal(s.makeCopy(cc.id, tank.id, 'hologram'), true);
  const [clone, holo] = s.entities.slice(-2);
  assert.equal(clone.type, 6);
  assert.equal(clone.owner, 0);
  assert.equal(holo.hologram, true);
  assert.equal(s.effects.filter(fx => fx.type === 0x7a).length, 2, 'effect 0x7a on the hologram and its original');
  const hp = tank.hp;
  s.shoot(holo, tank, type(6).weapons[0]);
  for (let i = 0; i < 300 && s.projectiles.length; i++) s.moveProjectiles();
  assert.equal(tank.hp, hp, 'holograms deal no damage');
  s.applyDamage(holo, 100, 1);
  assert.ok(holo.hp > 0 && holo.hp < holo.maxHp, 'a hit only takes HP, as from the unit it copies');
  s.applyDamage(holo, holo.maxHp * 10, 1);
  assert.ok(holo.hp <= 0);
  assert.equal(s.effects.filter(fx => fx.type === 0x7a).length, 3, 'it vanishes with effect 0x7a, no explosion');
  cc.hologramCharge = 100 * 65536;
  s.makeCopy(cc.id, tank.id, 'hologram');
  const second = s.entities.at(-1);
  s.applyDamage(cc, cc.maxHp * 10, 1);
  assert.ok(second.hp <= 0, "the Control Center's death dispels its owner's holograms");
});
test('holograms take no work or ability orders, and friendly ones refuse Clone, Incubation and the Recycle Facility (0x407860, 0x447500)', () => {
  const s = game();
  (s.players[0].research ??= []).push(105, 106, 35, 44);
  const cc = s.add(36, 0, 10, 10),
    gatherer = s.add(1, 0, 20, 20, { hologram: true }),
    fighter = s.add(10, 0, 22, 20, { hologram: true }),
    abominable = s.add(50, 0, 24, 20, { hologram: true }),
    dominator = s.add(3, 0, 24, 22),
    facility = s.add(45, 0, 30, 30),
    robot = s.add(26, 0, 26, 20, { hologram: true });
  cc.cloneCharge = cc.hologramCharge = 100 * 65536;
  s.issue([gatherer.id], 'gather', { x: 5, y: 5 });
  assert.equal(gatherer.order, null, 'order 0x0e refused');
  s.issue([gatherer.id], 'move', { x: 5, y: 5 });
  assert.equal(gatherer.order?.kind, 'move');
  fighter.energy = s.energyMax(fighter) * 65536;
  assert.equal(s.activate(fighter), false, 'the toggle (order 0x1c) refused');
  assert.equal(s.makeCopy(cc.id, fighter.id, 'clone'), "Can't clone holograms");
  assert.equal(s.makeCopy(cc.id, fighter.id, 'hologram'), true);
  dominator.energy = s.energyMax(dominator) * 65536;
  assert.equal(s.incubate(dominator.id, abominable.id), "Can't incubate holograms");
  assert.equal(s.sendToFacility([robot.id], facility.id, 'recycle'), "Can't recycle holograms");
  robot.hp--;
  assert.equal(s.sendToFacility([robot.id], facility.id, 'repairUnit'), "Can't repair holograms");
});
test('a Morpher turns into five Freeze Devices that paralyse an enemy unit', () => {
  const s = duel(25, 6),
    [morpher, tank] = s.entities;
  tank.x = 28;
  tank.y = 28;
  s.issue([tank.id], 'hold', null, 1);
  s.initResearch(researchRecords);
  s.players[0].research.push(107);
  assert.equal(s.freezeDevices(morpher.id, { x: 8, y: 10 }), true);
  // 200 slow work ticks follow the opening animation and precede closing.
  for (let i = 0; i < 900 && !s.mines?.length; i++) s.tick();
  assert.equal(s.mines.length, 5);
  assert.equal(morpher.sold, true, 'the Morpher is used up');
  Object.assign(tank, { x: 8, y: 9, path: [], order: { kind: 'hold' } });
  s.syncUnitCells(tank);
  const hp = tank.hp;
  s.checkMines();
  assert.equal(s.mines.length, 4);
  assert.equal(tank.hp, hp, 'no damage');
  assert.ok(s.locked(tank), 'paralysed');
});
test('Land Mine and Freeze Device cursors mark their site cells as 0x436740 does', () => {
  const s = duel(0, 6),
    [builder, tank] = s.entities,
    marks = site => site.cells.map(c => `${c.x},${c.y}:${+c.ok}`).join(' ');
  s.tick();
  // A mine cell holding a unit is refused unless that unit is selected; one usable cell is enough.
  let site = s.mineSiteCells(false, 11, 10, 0, [builder.id]);
  assert.equal(marks(site), '11,10:1 12,10:0 11,11:1 12,11:1');
  assert.equal(site.ok, true);
  assert.equal(marks(s.mineSiteCells(false, 9, 9, 0, [builder.id])), '9,9:1 10,9:1 9,10:1 10,10:1');
  assert.equal(s.mineSiteCells(false, 9, 9, 0, []).cells[3].ok, false);
  // Freeze Devices may go under units, but not a centre held by an unselected one.
  site = s.mineSiteCells(true, 11, 10, 0, [builder.id]);
  assert.equal(marks(site), '11,9:1 10,10:1 11,10:1 12,10:1 11,11:1');
  site = s.mineSiteCells(true, tank.x, tank.y, 0, [builder.id]);
  assert.equal(site.ok, false);
  assert.equal(site.cells[2].ok, false);
  // Unexplored ground refuses the whole site.
  assert.equal(s.mineSiteCells(false, 40, 40, 0, []).ok, false);
});
test('Eject System sets cargo down; a Vampire with Corrosive Gas leaves a damaging cloud', () => {
  const s = duel(8, 6),
    [carrier, tank] = s.entities;
  s.initResearch(researchRecords);
  const passenger = s.add(0, 0, 3, 3);
  carrier.passengers = [passenger.id];
  passenger.carriedBy = carrier.id;
  s.players[0].research.push(33, 36);
  s.applyDamage(carrier, 100000, 1);
  assert.ok(passenger.hp > 0 && passenger.carriedBy === undefined, 'ejected');

  const vampire = s.add(11, 0, tank.x, tank.y - 1, { alt: 0, takingOff: false, ordersEnabled: true });
  Object.assign(tank, { order: { kind: 'hold' }, path: [] });
  assert.equal(s.corrosiveGas(vampire.id), true);
  assert.equal(vampire.order.kind, 'corrosiveGas', 'order 0x3b bursts on its own cell');
  for (let i = 0; i < 10 && vampire.hp > 0; i++) s.tick();
  const hp = tank.hp;
  assert.equal(s.clouds.at(-1).ticks, 60);
  s.cloudTick();
  assert.equal(hp - tank.hp, 25, 'one pulse, armor ignored');
});
test('an ICBM charges, flies its native time and devastates a radius-2 disc; spies can disarm it', () => {
  const map = fixture();
  map.objects = [
    { type: 12, owner: 0, x: 8, y: 8 },
    { type: 13, owner: 1, x: 24, y: 24 },
    { type: 21, owner: 1, x: 24, y: 14 },
  ];
  const s = new Simulation(map, types, {
      ai: false,
      move,
      rangeMask,
      research: researchRecords,
      intelligence: intelData,
    }),
    [hq, factory, center] = s.entities;
  s.players[0].research.push(26);
  assert.equal(s.launchIcbm(hq.id, factory), 'The ICBM is not ready.');
  hq.icbmCharge = 100 * 65536;
  assert.equal(s.launchIcbm(hq.id, factory), true);
  assert.equal(s.icbms[0].ticks, 150);
  assert.equal(s.startMission(center.id, 5, null, null, 1), true, 'Disarm ICBM');
  Object.assign(center.spy, { success: true, captured: false });
  s.resolveMission(center);
  assert.equal(s.icbms.length, 0, 'disarmed');

  hq.icbmCharge = 100 * 65536;
  assert.equal(s.launchIcbm(hq.id, factory), true);
  hq.icbmCharge = 100 * 65536;
  assert.equal(s.launchIcbm(hq.id, factory), 'The ICBM is not ready.', 'one missile in flight');
  for (let i = 0; i < 150; i++) s.icbmTick();
  assert.equal(s.icbms.length, 0, 'countdown over: the missile falls');
  const sight = () => s.intelVision(0).find(c => c.x === Math.round(factory.x) && c.y === Math.round(factory.y));
  const radius = sight()?.r;
  assert.ok(radius > 0, 'the target is revealed while the missile falls');
  for (let i = 0; i < 30; i++) s.tickFadingReveals();
  assert.equal(sight().r, radius, 'held until impact');
  for (let i = 0; i < 600 && s.projectiles.length; i++) s.moveProjectiles();
  assert.ok(factory.hp <= 0, 'destroyed');
  assert.equal(hq.icbmInFlight, false);
  for (let i = 0; i < 24; i++) s.tickFadingReveals();
  assert.equal(sight().r, radius, 'still open 24 slow ticks after impact');
  s.tickFadingReveals();
  assert.equal(sight().r, radius - 1, 'then it closes like a death');
});
test('an ICBM on an extractor restores the mine beneath, which no blast can destroy (0x415270)', () => {
  const s = game(),
    mine = s.add(255, 8, 20, 20, { richness: 40, oreType: 1 }),
    extractor = s.add(16, 1, 20, 20, { richness: mine.richness, oreType: mine.oreType });
  mine.hp = 0; // The extractor replaces the mine (0x4e2730).
  s.icbmImpact({ tx: 20, ty: 20, attack: 10000, owner: 0, icbm: { radius: 2, id: 1 } });
  assert.ok(extractor.hp <= 0, 'the extractor is destroyed');
  const restored = s.entities.filter(e => e.type === 255 && e.hp > 0);
  assert.equal(restored.length, 1, 'the mine reappears and survives the same blast');
  assert.equal(restored[0].hp, type(255).hp, '0x415270 subtracts no HP from a mine');
  // Richness carries over, then the blast's 10000 × scrapPerHp 80 counts as mined ore.
  assert.equal(restored[0].richness, 39, 'richness carries over, less one depletion');
  assert.equal(restored[0].mined, 200000);
  assert.equal(restored[0].oreType, 1, 'ore type carries over');
  s.applyDamage(restored[0], 10000, 0);
  assert.equal(restored[0].hp, type(255).hp, 'direct fire leaves the mine at full HP');
  assert.equal(restored[0].richness, 38);
});
test('an ICBM leaves its crater only away from water and cliffs (0x4127b0 case 0x6e)', () => {
  const s = game(),
    craters = () => s.effects.filter(fx => fx.type === 0x86).length;
  s.icbmImpact({ tx: 20, ty: 20, attack: 10000, owner: 0, icbm: { radius: 2, id: 1 } });
  assert.equal(craters(), 1, 'open ground');
  s.terrain[21 * s.map.width + 31] |= 1; // water/cliff diagonal to the target
  s.icbmImpact({ tx: 30, ty: 20, attack: 10000, owner: 0, icbm: { radius: 2, id: 2 } });
  assert.equal(craters(), 1, 'no crater next to water or a cliff');
});
test('an ICBM blasts the ground within radius 2 and, within 7, aircraft and sets the ground on fire (0x4127b0 case 0x6e)', () => {
  const s = game(),
    centre = s.add(6, 1, 20, 20),
    ring = s.add(6, 1, 24, 20),
    chopper = s.add(9, 1, 20, 24),
    far = s.add(6, 1, 30, 20);
  s.icbmImpact({ tx: 20, ty: 20, attack: 10000, owner: 0, icbm: { radius: 2, id: 1 } });
  assert.ok(centre.hp <= 0, 'blast');
  assert.equal(ring.hp, ring.maxHp, 'no blast beyond radius 2 on the ground');
  assert.deepEqual(ring.burn, { damage: 5, ticks: 100, owner: 0 }, 'payload 0x386 fire for 0x388 ticks');
  assert.ok(chopper.hp <= 0, 'aircraft within radius 7 take the blast');
  assert.equal(far.burn, undefined, 'nothing beyond radius 7');
});
test('AI ICBM: allied missiles are no target for spies, and order 0x37 calls a mission off (0x5000c0, 0x484790)', () => {
  const map = fixture();
  map.objects = [
    { type: 21, owner: 0, x: 8, y: 8 },
    { type: 23, owner: 1, x: 22, y: 22 },
  ];
  const s = new Simulation(map, types, { ai: false, move, rangeMask, research: researchRecords, intelligence: intelData }),
    center = s.entities[0];
  s.icbms = [{ id: 1, owner: 1, hqId: 0, x: 8, y: 8, ticks: 150, damage: 10000, radius: 2, redirected: false }];
  assert.equal(s.enemyIcbm(0)?.id, 1);
  s.setStance(0, 1, 2, false);
  s.setStance(1, 0, 2, false);
  assert.equal(s.enemyIcbm(0), undefined, "an ally's missile");
  const credits = s.players[0].credits;
  assert.equal(s.startMission(center.id, 0, 1), true);
  s.aiOrder(center, 0x37);
  assert.equal(center.spy, null);
  assert.equal(s.players[0].credits, credits, 'refunded');
});
test('research effects: Builder Improvement, Extra Plating, Create Abominable, Radar for the Mines', () => {
  const s = duel(6, 12),
    [tank] = s.entities;
  s.initResearch(researchRecords);
  const p = s.players[0];
  const lab = s.add(19, 0, 20, 20);
  assert.equal(s.buildTicks(lab), type(19).productionTicks);
  p.research.push(27);
  assert.equal(s.buildTicks(lab), (type(19).productionTicks * 12) >> 4);

  p.research.push(42);
  for (let i = 0; i < 2000; i++) s.platingTick(tank);
  assert.equal(Math.floor(tank.plating / 65536), 150);
  const hp = tank.hp;
  s.applyDamage(tank, 100 + s.armorOf(tank), 1);
  assert.equal(tank.hp, hp, 'plating takes it');

  assert.equal(s.unlocked(0, 50), false, 'Abominables need Create Abominable');
  p.research.push(25);
  assert.equal(s.unlocked(0, 50), true);

  s.mines = [{ owner: 0, x: 5, y: 5, damage: 300 }];
  assert.equal(s.intelVision(0).length, 0);
  p.research.push(29);
  assert.equal(s.intelVision(0)[0].r, 3);
});
test('command panels follow the INFOTIPO button lists; holograms and mixed selections adapt', async () => {
  const { panelIds } = await import('../public/hud.mjs');
  const s = game(),
    ids = (...units) => panelIds(s, units);
  const builder = s.add(0, 0, 10, 10),
    explorer = s.add(2, 0, 11, 10),
    tank = s.add(6, 0, 12, 10);
  assert.deepEqual(ids(builder), [17, 18, 19, 20, 21, 23, 29, 30, 31, 32, 33, 28]);
  assert.ok(!ids(builder).includes(26), 'Builders cannot explore');
  assert.ok(ids(explorer).includes(26));
  for (const type of [15, 16, 17, 19, 22, 23, 24, 44])
    assert.deepEqual(ids(s.add(type, 0, 2, 2)), [], `${type} has no buttons`);
  assert.deepEqual(ids(s.add(47, 0, 2, 2)), [109, 111], 'robot buildings repair and demolish');
  assert.deepEqual(ids(tank, explorer), [17, 18, 19, 20, 22, 23, 24, 25, 28], 'Patrol → Scatter');
  builder.hologram = true;
  assert.deepEqual(ids(builder), [17, 18, 19, 20, 21, 23, 24, 25, 28, 26]);
});
test('selection stat slots follow 0x4bc730: weapon, armor, then the type extras', async () => {
  const { statSlots } = await import('../public/hud.mjs');
  const s = game(),
    slots = e => statSlots(s, e, false).map(({ icon, value }) => [icon, value]);
  const transporter = s.add(8, 0, 10, 10);
  s.researchInfo = new Map([[34, { available: true }]]);
  assert.deepEqual(
    slots(transporter),
    [
      [2, '5'],
      [0, '0'],
      [3, '0/6000'],
      [17, null],
    ],
    'Airstrike waits for research 34',
  );
  (s.players[0].research ??= []).push(34);
  assert.deepEqual(slots(transporter).at(-1), [17, '0%']);
  // 0x4ba5e0 / 0x4bb3d0: others see no Load and the research state of the unit's owner.
  const enemy = s.add(8, 1, 12, 10);
  assert.deepEqual(slots(enemy), [[2, '5'], [0, '0'], [17, null]], 'not yet researched: disabled');
  (s.players[1].research ??= []).push(34);
  assert.deepEqual(slots(enemy).at(-1), [17, ''], 'researched: a blank value');
  s.setStance(0, 1, 2, false);
  s.setStance(1, 0, 2, false);
  assert.deepEqual(slots(enemy).slice(2), [[3, '0/6000'], [17, '0%']], 'allies see the values');
  // An allied hologram has no Load and no ability slots; an enemy sees it as the real unit.
  enemy.hologram = true;
  assert.deepEqual(slots(enemy), [[2, '5'], [0, '0']]);
  s.setStance(0, 1, 0, false);
  assert.deepEqual(slots(enemy).at(-1), [17, '']);
  // Extra Plating (0x4bb270): every viewer sees the pool, a hologram's 0; full meters say
  // "Available" (STRING 134), an active one "Activated" (STRING 192).
  (s.players[1].research ??= []).push(42);
  s.researchInfo.set(42, { available: true });
  const tank = s.add(6, 1, 14, 10);
  tank.plating = 100 * 65536;
  assert.deepEqual(slots(tank).at(-1), [14, '100/150']);
  tank.hologram = true;
  assert.deepEqual(slots(tank).at(-1), [14, '0/150']);
  (s.players[0].research ??= []).push(39);
  s.researchInfo.set(39, { available: true });
  const rockets = s.add(4, 0, 16, 10);
  rockets.energy = s.energyMax(rockets) * 65536;
  assert.equal(slots(rockets).at(-1)[1], 'Available');
  rockets.active = true;
  assert.equal(slots(rockets).at(-1)[1], 'Activated');
  // 0x4b71e0 / 0x4b77c0: others see a camouflaged Raider as an Abominable's base stats.
  const raider = s.add(51, 1, 18, 10);
  assert.deepEqual(slots(raider), [[36, '90'], [54, '2']]);
  s.setStance(0, 1, 2, false);
  assert.deepEqual(slots(raider).slice(0, 2), [[59, String(slots(raider)[0][1])], [0, '1']]);
});
test('the Market shows time until its next stock update (STRING 112, stat slot 0x19)', async () => {
  const { statSlots } = await import('../public/hud.mjs'),
    map = fixture();
  map.objects = [
    { type: 20, owner: 0, x: 10, y: 10 },
    { type: 20, owner: 1, x: 20, y: 20 },
  ];
  const s = new Simulation(map, types, { ai: false, move, rangeMask, market: marketData, seed: 7 }),
    [mine, theirs] = s.entities,
    slot = e => statSlots(s, e, true).find(x => x.tip === 'Time for Stock Updating');
  s.slowTick();
  assert.ok(s.market.timer > 0);
  assert.equal(
    slot(mine).value,
    `${String(Math.floor(s.market.timer / 5 / 60)).padStart(2, '0')}:${String(Math.floor((s.market.timer / 5) % 60)).padStart(2, '0')}`,
  );
  assert.equal(slot(theirs), undefined, "not shown for another player's Market");
  const before = s.market.timer;
  s.slowTick();
  assert.equal(s.market.timer, before - 1);
  assert.equal(
    slot(mine).value,
    `${String(Math.floor(s.market.timer / 5 / 60)).padStart(2, '0')}:${String(Math.floor((s.market.timer / 5) % 60)).padStart(2, '0')}`,
  );
});
test('gatherers back onto depots and extractors, face scraps, and take the scrap rate', () => {
  const s = game(),
    g = s.add(1, 0, 9, 4),
    scraps = s.add(256, 8, 11, 6);
  s.refreshObstacles();
  s.issue([g.id], 'gather', scraps);
  slowTicks(s, 40);
  assert.ok(g.cargo > 0 && g.cargo < type(1).cargo);
  assert.equal(g.cargo % type(256).oreRate, 0, 'scraps give their ore rate per slow tick');
  assert.ok(g.scrapTick, 'lights on while picking up scraps');
  g.order = null;
  g.cargo = 900;
  g.ores = [0, 0, 900];
  s.returnOre([g.id]);
  // Checked as the last ore leaves: standing idle afterwards it looks around (0x405700).
  for (let i = 0; i < 600 && g.cargo; i++) s.tick();
  assert.equal(g.cargo, 0);
  const hq = s.entities.find(e => e.type === 12 && e.owner === 0);
  assert.equal(g.dir, [6, 2, 10, 14][(g.x < hq.x) * 2 + (g.y < hq.y)], 'backs onto the depot');
});
test('Advanced Options: retreat below the level once, factories pass them on; builders demolish', () => {
  const s = game(),
    tank = s.add(6, 0, 12, 12),
    hq = s.entities.find(e => e.type === 12 && e.owner === 0);
  // createEntity's help range: 100%, the Vampire 150%, workers none.
  const t = game();
  assert.deepEqual(t.advancedOptions([t.add(6, 0, 12, 12).id]), {
    retreat: 0,
    help: 100,
    auto: true,
    point: null,
  });
  assert.equal(t.helpRadius(t.add(11, 0, 14, 12)), 7);
  assert.equal(t.advancedOptions([t.add(1, 0, 16, 12).id]).help, 0);
  s.setAdvancedOptions([tank.id], { retreat: 50, help: 100, auto: false, point: { x: 20, y: 20 } });
  assert.deepEqual(s.advancedOptions([tank.id]), {
    retreat: 50,
    help: 100,
    auto: false,
    point: { x: 20, y: 20 },
  });
  assert.equal(s.helpRadius(tank), 5);
  s.applyDamage(tank, tank.maxHp * 0.6, 1);
  assert.equal(tank.order?.kind, 'retreat'); // native command 0x10, state 0x19
  assert.deepEqual([tank.order.x, tank.order.y], [20, 20]);
  s.setAdvancedOptions([hq.id], { retreat: 30, help: 0, auto: true, point: null });
  hq.queue.push({ type: 1, progress: 0.999 });
  s.players[0].credits = 99999;
  slowTicks(s, 5);
  const made = s.entities.find(e => e.type === 1 && e.owner === 0);
  assert.equal(made?.options.retreat, 30);
  const builder = s.entities.find(e => e.type === 0 && e.owner === 0),
    before = hq.hp;
  assert.equal(s.demolishWith([builder.id], hq.id), true);
  slowTicks(s, 200);
  assert.ok(hq.hp < before, 'the Builder on site takes the HQ down');
  assert.ok(hq.progress < 1, 'steps back down through the construction grids (stageOf)');
  assert.notEqual(builder.craneAnim, undefined, 'the Builder stays and works like a repair');
  builder.order = null;
  const stalled = hq.hp;
  slowTicks(s, 50);
  assert.equal(hq.hp, stalled, 'leaving stalls it, same as construction/repair');
});
test('extractor corners (footprint 3) are walkable outputs; helping builders add their own step', () => {
  const s = game(),
    ex = s.add(16, 0, 20, 20);
  s.refreshObstacles();
  assert.equal(s.blocked(21, 21), false, 'corner output');
  assert.equal(s.blocked(21, 20), true);
  const timed = helpers => {
    const t = game();
    t.players[0].credits = 99999;
    const builders = Array.from({ length: helpers }, (_, k) => t.add(0, 0, 10 + k * 2, 14));
    t.refreshFog();
    assert.equal(t.build(builders[0].id, 18, 12, 18), true);
    let site;
    while (!(site = t.entities.find(e => e.type === 18))) t.tick();
    t.issue(
      builders.slice(1).map(b => b.id),
      'repair',
      site,
    );
    let n = 0;
    while (site.progress < 1 && n < 20000) {
      t.tick();
      n++;
    }
    return n;
  };
  const one = timed(1),
    two = timed(2);
  assert.ok(two < one * 0.7, `two builders (${two}) beat one (${one})`);
  assert.ok(ex);
});
test('wind drifts within its bounds and drives the Wind Power Plant; docks flag their quadrant', () => {
  const s = game();
  for (let i = 0; i < 3000; i++) {
    s.windTick();
    assert.ok(s.wind.dir >= 0 && s.wind.dir < 16 && s.wind.speed >= 0 && s.wind.speed < 100);
  }
  const plant = s.add(22, 0, 12, 12);
  s.wind.speed = 80;
  s.updatePower();
  const strong = s.players[0].energy;
  s.wind.speed = 20;
  s.updatePower();
  assert.equal(strong - s.players[0].energy, 60, 'supply follows wind speed − 50');
  assert.ok(plant);
  const ex = s.add(16, 0, 20, 20),
    g = s.add(1, 0, 21, 21);
  g.dir = 6;
  assert.equal(s.dockAt(g, ex), true);
  assert.equal(s.docks(ex), 1, 'south-east corner is dock bit 1');
});
test('a damaged tree burns, spreads fire downwind and becomes a dead tree', () => {
  const map = fixture();
  map.objects.push(
    { type: 224, owner: 8, x: 15, y: 15 },
    { type: 225, owner: 8, x: 16, y: 15 },
    { type: 226, owner: 8, x: 14, y: 15 },
  );
  const s = new Simulation(map, types, { ai: false, move, rangeMask }),
    [a, east, west] = s.entities.filter(e => e.type >= 224 && e.type <= 226);
  s.wind = { dir: 4, speed: 30, dirTarget: 4, speedTarget: 30, dirWait: 1e9, speedWait: 1e9 };
  a.hp = type(224).fire.burnAt - 1;
  slowTicks(s, 400);
  assert.ok(a.type >= 244 && a.type <= 254, 'burnt into a dead tree');
  assert.equal(a.fire, 8);
  assert.ok(east.hp < type(225).hp, 'the eastern neighbour caught the wind-blown fire');
  assert.equal(west.hp, type(226).hp, 'nothing spreads upwind');
});
test('occupied goals move to the nearest free ring cell (0x4c9380); only Alt moves keep offsets', () => {
  const s = game(),
    hq = s.entities[1],
    tank = s.add(6, 0, 10, 3);
  s.refreshUnitCells();
  assert.deepEqual(
    s.approach(tank, { x: 3, y: 3 }),
    { x: 5, y: 2 },
    'least |dx|+|dy|, then nearest, then first clockwise',
  );
  assert.equal(s.blocked(0, 10), true, 'the map edge is occupied (0x440b60)');
  const a = s.add(6, 0, 10, 10),
    b = s.add(6, 0, 12, 10),
    c = s.add(6, 0, 11, 12);
  s.issue([a.id, b.id, c.id], 'move', { x: 20, y: 20 });
  assert.deepEqual(
    [a, b, c].map(e => [e.order.x, e.order.y]),
    [
      [20, 20],
      [20, 20],
      [20, 20],
    ],
    'command 2: one shared goal',
  );
  s.issue([a.id, b.id, c.id], 'move', { x: 20, y: 20 }, 0, true);
  assert.deepEqual(
    [a, b, c].map(e => [e.order.x, e.order.y]),
    [
      [19, 19],
      [21, 19],
      [20, 21],
    ],
    'command 5 (Alt, 0x44d8d0 → 0x4ce680): offsets from the bounding box centre',
  );
  assert.ok(hq && tank);
});
test('Shift queues orders until the current one is done; a plain order clears the queue', () => {
  const s = game(),
    tank = s.add(6, 0, 10, 10);
  s.issue([tank.id], 'move', { x: 13, y: 10 });
  s.issue([tank.id], 'move', { x: 13, y: 13 }, 0, false, true);
  s.issue([tank.id], 'move', { x: 10, y: 13 }, 0, false, true);
  assert.deepEqual([tank.order.x, tank.order.y], [13, 10], 'the first order runs');
  assert.equal(tank.pending.length, 2);
  for (let i = 0; i < 2000 && (Math.round(tank.x) !== 13 || Math.round(tank.y) !== 13); i++) s.tick();
  assert.deepEqual([Math.round(tank.x), Math.round(tank.y)], [13, 13], 'then the second');
  assert.deepEqual(tank.pending.map(p => [p.x, p.y]), [[10, 13]]);
  s.issue([tank.id], 'move', { x: 20, y: 20 });
  assert.deepEqual(tank.pending, [], 'a plain order replaces the queue');
  const idle = s.add(6, 0, 20, 10);
  s.issue([idle.id], 'move', { x: 22, y: 10 }, 0, false, true);
  assert.deepEqual([idle.order.x, idle.order.y], [22, 10], 'an idle unit takes it at once');
});
test('gatherers load beside scraps, builders build from a footprint work cell', () => {
  const s = game(),
    g = s.add(1, 0, 9, 4),
    scraps = s.add(256, 8, 12, 6);
  s.refreshObstacles();
  assert.equal(s.blocked(12, 6), true, 'scraps hold their cell');
  s.issue([g.id], 'gather', scraps);
  for (let i = 0; i < 600 && !g.cargo; i++) s.tick();
  assert.ok(g.cargo > 0);
  assert.equal(Math.abs(g.x - 12) + Math.abs(g.y - 6), 1, 'on an orthogonal neighbour (value 3)');
  const builder = s.entities[0];
  s.refreshFog();
  assert.equal(s.build(builder.id, 22, 8, 8), true);
  const b = site(s, builder),
    mask = type(22).footprintMask,
    v = mask[(builder.x - b.x + 3) * 8 + builder.y - b.y + 4];
  assert.ok(v >= 2 && v <= 4, `builder on work cell (value ${v})`);
});
test('idle units flee a burning tree without queuing a return; aircraft rise 2 px per tick after creation', () => {
  const map = fixture();
  map.objects.push({ type: 224, owner: 8, x: 15, y: 15 });
  const s = new Simulation(map, types, { ai: false, move, rangeMask }),
    tree = s.entities.find(e => e.type === 224),
    tank = s.add(6, 0, 15, 16);
  s.wind = { dir: 0, speed: 0, dirTarget: 0, speedTarget: 0, dirWait: 1e9, speedWait: 1e9 };
  tree.hp = type(224).fire.burnAt - 1;
  for (let i = 0; i < 60 && tank.order?.kind !== 'flee'; i++) s.tick();
  assert.equal(tank.order?.kind, 'flee');
  assert.equal(tank.order.resume, null);
  const fighter = s.add(10, 0, 5, 20);
  assert.equal(fighter.alt, 48);
  ticks(s, 10);
  assert.equal(fighter.alt, 28);
});
test('placement (0x436740): only building cells must be clear; units in sight block them', () => {
  const s = game(),
    builder = s.entities[0];
  s.refreshFog();
  s.refreshUnitCells();
  // The Defense Tower holds one cell; its diagonal work cells may be occupied.
  assert.equal(s.canPlace(18, 6, 6), true);
  assert.equal(s.canPlace(18, 5, 5), false, 'the Builder stands on the cell');
  assert.equal(s.canPlace(18, 5, 5, 0, [builder.id]), true, 'unless it is selected');
  assert.equal(s.canPlace(18, 6, 4), true, 'a unit on a work cell does not matter');
  assert.equal(s.canPlace(18, 20, 20), false, 'unexplored');
});
test('several Builders ordered to one site: the first starts it, the rest help (0x418210)', () => {
  const s = game(),
    a = s.entities[0],
    b = s.add(0, 0, 6, 7);
  s.refreshFog();
  const credits = s.players[0].credits;
  assert.equal(s.build([a.id, b.id], 22, 9, 6), true);
  for (let k = 0; k < 900 && [a, b].some(u => u.order?.kind === 'construct'); k++) s.tick();
  const site = s.entities.find(e => e.type === 22);
  assert.ok(site);
  assert.deepEqual(
    [a, b].map(u => u.order?.targetId),
    [site.id, site.id],
  );
  assert.equal(credits - s.players[0].credits, type(22).cost, 'paid once');
});
test('human units heal payload 0x261 · maintenance per slow tick; robots do not (0x4de810)', () => {
  const s = game(),
    tank = s.add(6, 0, 12, 12),
    raider = s.add(26, 0, 14, 12);
  tank.hp = raider.hp = 100;
  slowTicks(s, 11);
  assert.equal(tank.hp, 100 + Math.floor((11 * type(6).regen) / 65536));
  assert.equal(raider.hp, 100);
});
test('units acquire within attack range; allies in reach answer the call for help (0x406aa0)', () => {
  const map = fixture(),
    r = type(6).attackRange;
  map.objects = [
    { type: 6, owner: 0, x: 10, y: 10 },
    { type: 6, owner: 0, x: 10, y: 13 },
    { type: 6, owner: 1, x: 10 + r + 2, y: 10 },
  ];
  const s = new Simulation(map, types, { ai: false, move, fog: false, rangeMask }),
    [a, b, enemy] = s.entities;
  enemy.options = { help: 0 };
  slowTicks(s, 4);
  assert.equal(a.autoTarget, null, 'in sight but out of attack range');
  // Hit from out of range, the tank calls; its neighbour reaches with the 100% help radius (5).
  s.applyDamage(a, 1, 1, enemy.id);
  assert.equal(a.order?.kind, 'attack');
  assert.equal(b.order?.targetId, enemy.id);
  assert.deepEqual(b.order.resume, { kind: 'attackMove', x: 10, y: 13 });
});
test('acquisition prefers what can hit back, then the rest, lowest HP first (0x4f8250)', () => {
  const s = game(),
    tank = s.add(6, 0, 10, 10),
    hq = s.entities[1],
    rockets = s.add(4, 1, 11, 10), // air-only weapon: cannot hit the ground tank
    rival = s.add(6, 1, 12, 10),
    weak = s.add(6, 1, 10, 12);
  rockets.hp = 1;
  hq.hp = 2;
  weak.hp = rival.hp - 1;
  assert.equal(s.acquireTarget(tank, [hq, rockets, rival, weak]), weak, 'a threat, the weakest');
  assert.equal(s.acquireTarget(tank, [hq, rockets]), rockets, 'otherwise the lowest HP');
  weak.type = 7;
  weak.active = true;
  assert.equal(s.acquireTarget(tank, [weak, hq]), hq, 'an invulnerable Heavy Tank last');
  assert.equal(s.acquireTarget(tank, [weak]), weak);
});
test('acquisition lists: disc order on registering, then arrival order with swap removal', () => {
  const s = game(),
    east = s.add(6, 1, 12, 10),
    west = s.add(6, 1, 8, 10),
    tank = s.add(6, 0, 10, 10);
  assert.deepEqual(tank.cands, [west.id, east.id], 'the disc is walked dx-major (0x4f4a30)');
  assert.equal(tank.autoTarget, west, 'equal HP: the first listed');
  const s2 = game(),
    t2 = s2.add(6, 0, 10, 10),
    [a, b, c] = [[12, 10], [8, 10], [10, 12]].map(([x, y]) => s2.add(6, 1, x, y));
  assert.deepEqual(t2.cands, [a.id, b.id, c.id], 'arrivals are appended (0x4f2e90)');
  assert.equal(t2.autoTarget, a);
  a.hp = 0;
  s2.targetingSweep();
  assert.deepEqual(t2.cands, [c.id, b.id], 'the last fills the hole (0x4f30e0)');
  assert.equal(t2.autoTarget, c);
});
test('a moving unit picks at each cell boundary from the disc around the cell entered (0x4fb7b0)', () => {
  const s = game(),
    tank = s.add(6, 0, 5, 20),
    south = s.add(6, 1, 8, 22),
    north = s.add(6, 1, 8, 18);
  s.issue([tank.id], 'move', { x: 15, y: 20 });
  for (let i = 0; i < 200 && !(tank.mv > 0 && tank.at?.x === 6); i++) s.tick();
  assert.equal(tank.watch, undefined, 'unregistered while moving (0x4f4910)');
  assert.equal(tank.autoTarget, north, 'same column: lower dy first');
  assert.ok(south);
});
test('Abominables acquire only once provoked, and calm down with nothing listed (0x4ecdf0, 0x4ecbc0)', () => {
  const s = game(),
    enemy = s.add(6, 1, 12, 10),
    abom = s.add(50, 0, 10, 10);
  delete abom.hatch;
  assert.ok(abom.cands.includes(enemy.id));
  assert.equal(abom.autoTarget, null, 'not provoked: no target');
  s.applyDamage(abom, 30, 1, enemy.id);
  assert.equal(abom.aggro, 1);
  assert.equal(abom.autoTarget, enemy);
  enemy.hp = 0;
  s.targetingSweep();
  slowTicks(s, 1);
  assert.equal(abom.aggro, 0, 'nothing left in its list');
});
test('unprovoked Abominables are ignored; provoked ones are targets (0x4ffe50 table 0x55f900)', () => {
  const s = game(),
    wild = s.add(50, 8, 12, 10),
    owned = s.add(50, 1, 8, 10),
    tank = s.add(6, 0, 10, 10);
  delete wild.hatch;
  delete owned.hatch;
  assert.equal(s.listTarget(tank), null, 'calm Abominables of any owner are not acquired');
  s.provoke(owned);
  assert.equal(s.listTarget(tank), owned);
  s.provoke(wild);
  assert.ok(s.hostile(wild, tank), 'a provoked neutral one attacks any player');
  assert.ok(!s.hostile(wild, owned), 'but not an Abominable');
});
test('neutral Abominables: provoked when hit, flee below a quarter, recover above half (0x415270, 0x4ece20)', () => {
  const s = game(),
    wild = s.add(50, 8, 20, 20),
    tank = s.add(6, 0, 23, 20);
  for (let i = 0; i < 10; i++) s.tick();
  s.applyDamage(wild, 1, 0, tank.id);
  assert.equal(wild.abState, 0x1b);
  assert.equal(wild.aggro, 1);
  wild.hp = Math.floor(wild.maxHp / 4) - 1;
  s.applyDamage(wild, 1, 0, tank.id);
  assert.equal(wild.abState, 0x1c);
  const before = s.randomCalls;
  s.abominableState(wild);
  assert.equal(s.randomCalls, before + 2, 'a threat in sight: choose two map coordinates');
  assert.ok(wild.order.x >= 1 && wild.order.x < 31 && wild.order.y >= 1 && wild.order.y < 31);
  wild.hp = Math.floor(wild.maxHp / 2) + 1;
  s.abominableState(wild);
  assert.equal(wild.abState, 0x1a);
  assert.equal(wild.aggro, 0);
});
test('a fleeing neutral Abominable ranks behind anything that can hit back (0x4f8250)', () => {
  const s = game(),
    tank = s.add(6, 0, 10, 10),
    rival = s.add(6, 1, 12, 10),
    wild = s.add(50, 8, 8, 10);
  wild.abState = 0x1c;
  wild.hp = 1;
  assert.equal(s.acquireTarget(tank, [wild, rival]), rival);
  wild.abState = 0x1b;
  assert.equal(s.acquireTarget(tank, [wild, rival]), wild, 'provoked, it can hit back: lowest HP');
});
test('a neutral Abominable hit by an Abominable attacks it; the map sets the provocation rate', () => {
  const s = game(),
    wild = s.add(50, 8, 20, 20),
    other = s.add(50, 1, 22, 20);
  for (let i = 0; i < 10; i++) s.tick();
  s.applyDamage(wild, 1, 1, other.id);
  assert.equal(wild.order.kind, 'attack');
  assert.equal(wild.order.targetId, other.id);
  const s2 = game();
  s2.abominable.provokeRate = 6;
  const calm = s2.add(50, 8, 20, 20);
  for (let i = 0; i < 11; i++) s2.tick();
  assert.equal(calm.abState, 0x1b, 'rate index 6: 1 000 000 in 1 000 000 per tick (0x41d770)');
});
test('neutral Abominables spawn below the map cap, placed ones uncounted (0x41d8c0, 0x422c70)', () => {
  const map = fixture();
  map.abominableCap = 1;
  map.abominableSpawnRate = 6;
  map.objects.push({ type: 50, owner: 8, x: 16, y: 16 });
  const s = new Simulation(map, types, { ai: false, move, fog: false, rangeMask }),
    wild = () => s.entities.filter(e => e.type === 50 && e.owner === 8 && e.hp > 0);
  assert.equal(s.neutralAbominables, 0, 'map-placed Abominables are not counted');
  ticks(s, SLOW_EVERY);
  assert.equal(wild().length, 2, 'rate index 6 spawns on the first slow tick');
  ticks(s, SLOW_EVERY * 5);
  assert.equal(wild().length, 2, 'none more at the cap');
  const spawned = wild().find(e => e.x !== 16 || e.y !== 16);
  assert.ok(spawned.x >= 1 && spawned.x <= 30 && spawned.y >= 1 && spawned.y <= 30);
  s.applyDamage(spawned, spawned.hp + 1000, 1);
  assert.equal(s.neutralAbominables, 0);
  ticks(s, SLOW_EVERY * 2);
  assert.equal(wild().length, 2, 'its death frees the slot');
});
test('a unit keeps moving while it fires on a target in range, instead of halting (0x405700/0x4c7930)', () => {
  const map = fixture();
  map.objects = [
    { type: 6, owner: 0, x: 10, y: 10 },
    { type: 6, owner: 1, x: 12, y: 10 },
  ];
  const s = new Simulation(map, types, { ai: false, move, fog: false, rangeMask }),
    [tank, enemy] = s.entities;
  // Plain Move cannot be interrupted by order-6 help. Attack-move can (0x406aa0).
  s.issue([tank.id], 'move', { x: 10, y: 14 });
  let hits = 0,
    lastHp = enemy.hp,
    pathAfterSecondHit;
  for (let i = 0; i < 200 && !pathAfterSecondHit; i++) {
    s.tick();
    if (enemy.hp < lastHp) {
      lastHp = enemy.hp;
      if (++hits === 2) pathAfterSecondHit = tank.path.length;
    }
  }
  // The old behaviour cleared the path on the very first shot, so by the second it was long gone.
  assert.ok(pathAfterSecondHit > 0, 'the move path survives repeated firing');
  assert.ok(tank.y > 10.5, 'and the tank keeps advancing toward its goal cell by cell while it fires');
});
test('on the move only turret weapons turn to fire; hull weapons and robots hold fire (0x4da2a0/0x4d9d00)', () => {
  assert.deepEqual(
    types.filter(t => t.weapons.some(w => w.aimPart === 1)).map(t => t.id),
    [6, 28, 30],
    'Tank, Tempest and Incinerator aim with a turret',
  );
  for (const [id, fires] of [
    [6, true],
    [30, true],
    [7, false],
    [5, false],
    [26, false],
  ]) {
    const map = fixture();
    map.objects = [
      { type: id, owner: 0, x: 10, y: 8 },
      { type: 13, owner: 1, x: 13, y: 12 },
    ];
    const s = new Simulation(map, types, { ai: false, move, fog: false, rangeMask }),
      [unit] = s.entities;
    unit.dir = unit.wantDir = 8; // already facing south, along the route
    if (unit.dir1 !== undefined) unit.dir1 = unit.wantDir1 = 8;
    s.issue([unit.id], 'attackMove', { x: 10, y: 16 });
    let fired = false;
    for (let i = 0; i < 120 && (unit.path.length || s.stepping(unit)); i++) {
      s.tick();
      fired ||= !!unit.fired;
      assert.equal(unit.x, 10, `${type(id).name} keeps to its route`);
    }
    assert.equal(fired, fires, `${type(id).name} ${fires ? 'fires' : 'holds fire'} on the move`);
  }
});
test('a standing unit turns its aiming part to the target before the first shot (0x4d9d00)', () => {
  const s = duel(7, 12),
    [heavy, target] = s.entities;
  heavy.dir = heavy.wantDir = 0; // facing north, the target is east
  s.issue([heavy.id], 'attack', target);
  let ticksToShot = 0;
  while (!heavy.fired && ticksToShot < 30) {
    s.tick();
    ticksToShot++;
  }
  assert.equal(heavy.dir, 4, 'it fires only once the hull faces east');
  assert.ok(ticksToShot >= 4, 'after turning a sixteenth at a time');
  const apocalypse = s.add(35, 0, 10, 14),
    beam = type(35).weapons[0];
  apocalypse.dir = 0;
  assert.equal(s.aimed(apocalypse, target, beam, false), true, 'the 0xa8 beam fires while turning');
  assert.notEqual(apocalypse.wantDir, 0);
});
test('an Abominable neither fires nor turns while its fire animation plays (0x4d9d00)', () => {
  const s = duel(50, 12),
    [abom, target] = s.entities,
    weapon = type(50).weapons[0],
    facing = abom.dir;
  assert.equal(s.aimed(abom, target, weapon, false), true);
  s.shoot(abom, target, weapon);
  abom.cooldowns[0] = 0;
  abom.dir = abom.wantDir = 0;
  ticks(s, 12);
  assert.equal(abom.fired.tick, s.tickCount - 12, 'no second shot during the 13-entry animation');
  assert.equal(abom.dir, 0, 'and no turn toward the target');
  ticks(s, 1);
  assert.equal(s.aimed(abom, target, weapon, false), false);
  assert.equal(abom.wantDir, facing, 'once it ends, the Abominable turns to aim again');
  abom.fireAnimEnd = s.tickCount + 5;
  s.restMove(abom, true);
  assert.equal(abom.fireAnimEnd, undefined, 'arriving sets the idle animation');
});
test('an idle unit hit from beyond its reach stays at its flee destination (0x415270 → 0x54)', () => {
  const map = fixture(),
    r = type(6).attackRange;
  map.objects = [
    { type: 6, owner: 0, x: 10, y: 10 },
    { type: 6, owner: 1, x: 10 + r + 7, y: 10 },
  ];
  const s = new Simulation(map, types, { ai: false, move, fog: false, rangeMask }),
    [a, enemy] = s.entities;
  s.applyDamage(a, 1, 1, enemy.id);
  assert.equal(a.order?.kind, 'flee');
  assert.equal(a.order.resume, null);
  const destination = { x: a.order.x, y: a.order.y };
  ticks(s, 300);
  assert.deepEqual(s.cellOf(a), destination);
  assert.equal(a.order, null);
});
test('damaged nuclear plants and ore-type-0 mines leak radiation; invulnerable Heavy Tanks flee it', () => {
  const map = fixture();
  map.objects = [
    { type: 23, owner: 0, x: 10, y: 10 },
    { type: 6, owner: 1, x: 11, y: 12 },
    { type: 7, owner: 1, x: 9, y: 12 },
  ];
  const s = new Simulation(map, types, { ai: false, move, fog: false, rangeMask }),
    [plant, tank, heavy] = s.entities,
    leak = type(23).leak;
  slowTicks(s, 1);
  assert.equal(s.clouds?.length ?? 0, 0, 'no leak above 0x369');
  plant.hp = leak.atHp;
  heavy.active = true; // Invulnerability, with a full meter
  heavy.energy = type(7).ability.max * 65536;
  slowTicks(s, 1);
  const cloud = s.clouds.find(c => c.leak);
  assert.ok(cloud);
  const hp = tank.hp;
  slowTicks(s, 3);
  assert.equal(hp - tank.hp, 3 * leak.attack, 'armor ignored');
  assert.equal(cloud.ticks, leak.pulses, 'kept topped up');
  assert.equal(heavy.hp, heavy.maxHp);
  assert.equal(heavy.order?.kind, 'flee');
  plant.hp = plant.maxHp;
  slowTicks(s, leak.pulses + 1);
  assert.equal(s.clouds.filter(c => c.leak).length, 0, 'runs out once repaired');
});
test('units hit by Corrosive Gas or a radiation leak flee; the Radioactive Cloud does not scare (0x415270 tail)', () => {
  for (const variant of [{ gas: true }, { leak: true }, {}]) {
    const s = game(),
      tank = s.add(6, 0, 10, 10),
      moving = s.add(6, 0, 30, 30),
      held = s.add(6, 0, 10, 11);
    s.issue([moving.id], 'move', { x: 40, y: 30 });
    ticks(s, 2);
    s.issue([held.id], 'hold');
    s.spawnCloud({ x: 10, y: 10, owner: 1, radius: 2, attack: 1, ticks: 5, ...variant });
    s.spawnCloud({ x: moving.x, y: moving.y, owner: 1, radius: 2, attack: 1, ticks: 5, ...variant });
    slowTicks(s, 1);
    const scared = !!(variant.gas || variant.leak);
    assert.equal(tank.order?.kind === 'flee', scared, JSON.stringify(variant));
    assert.notEqual(moving.order?.kind, 'flee', 'a moving unit keeps going');
    assert.equal(held.order?.kind, 'hold');
  }
});
test('towers and cannons fire slower when damaged or short of power (0x4da650)', () => {
  const s = game(),
    tower = s.add(18, 0, 10, 10),
    tank = s.add(6, 1, 12, 10),
    fire = () => {
      tower.cooldowns[0] = 0;
      s.shoot(tower, tank, type(18).weapons[0]);
      return tower.cooldowns[0];
    };
  tower.power = 256;
  assert.equal(fire(), 9);
  tower.hp = Math.floor(tower.maxHp / 2);
  assert.equal(fire(), 12, 'HP quarter 2 → 192/256');
  tower.hp = tower.maxHp;
  tower.power = 64;
  assert.equal(fire(), 36, 'a quarter of the power, a quarter of the rate');
});
test('AI weapon DPS (0x41e760) uses fired damage, maintenance and tower efficiency', () => {
  const s = new Simulation(fixture(), types, { ai: false, move, rangeMask, research: researchRecords }),
    tank = s.add(6, 0, 10, 10),
    tower = s.add(18, 0, 14, 14),
    fighter = s.add(10, 0, 20, 20),
    dps = (e, w = 0) => s.weaponDps(e, w);
  const w = type(6).weapons[0];
  tank.maint = 50;
  assert.equal(dps(tank), Math.floor((maintained(w.damage, 50) * 15) / w.delayTicks));
  tower.power = 64;
  const t = type(18).weapons[0];
  assert.equal(dps(tower), Math.floor((t.damage * 15) / (t.delayTicks * 4)));
  const f = type(10).weapons;
  assert.equal(dps(fighter, 1), Math.floor((maintained(f[0].damage, fighter.maint ?? 100) * 15) / f[1].delayTicks),
    'without the Air-Air Guided Missile the second slot fires the first weapon');
  tower.demolishing = true;
  assert.equal(s.weaponMask(tower, 0), 0, 'a demolishing tower counts no weapon');
});
test('a tower demolishing itself (state 0x11) holds fire (0x4da2a0)', () => {
  const s = game(),
    cannon = s.add(42, 0, 10, 10),
    tank = s.add(6, 1, 12, 10);
  cannon.power = 256;
  cannon.autoTarget = tank;
  ticks(s, 30);
  assert.ok(cannon.fired, 'fires while standing');
  const last = cannon.fired.tick;
  cannon.demolishing = true;
  ticks(s, 30);
  assert.equal(cannon.fired.tick, last);
  assert.equal(s.weapons(cannon).length, 0);
});
test('a tower a Builder is demolishing (state 0x11 from 0x4e53a0) holds fire', () => {
  const s = game(),
    tower = s.add(18, 0, 10, 10),
    builder = s.add(0, 0, 10, 12),
    tank = s.add(6, 1, 13, 10);
  tower.power = 256;
  tower.autoTarget = tank;
  ticks(s, 15);
  assert.ok(tower.fired, 'fires while standing');
  assert.equal(s.demolishWith([builder.id], tower.id), true);
  while (tower.progress >= 1 && s.tickCount < 600) s.tick();
  assert.ok(tower.progress < 1, 'the Builder started');
  const last = tower.fired.tick;
  ticks(s, 30);
  assert.equal(tower.fired.tick, last);
});
// Runs fast ticks until `n` more event passes (0x51ae00) have happened.
const passes = (s, n) => {
  const until = s.triggers.passes + n;
  while (s.triggers.passes < until && !s.result) s.tick();
};
test('Deathmatch (0x51f100): allied survivors win, a player with nothing left loses a pass later', () => {
  const deathmatch = () => {
    const s = duel(2, 6);
    s.initTriggers(3);
    return s;
  };
  let s = deathmatch();
  passes(s, 3);
  assert.equal(s.result, null, 'enemies still standing');
  assert.equal(s.triggers.timers[1] > 0, true, 'timer 1 runs for the Abominables');
  assert.equal(s.players[0].objectives[0].text, 'Eliminate your enemies');
  s.setStance(0, 1, 2, false);
  passes(s, 1);
  assert.equal(s.result, null, 'one-sided alliance');
  s.setStance(1, 0, 2, false);
  passes(s, 1);
  assert.equal(s.result, 'Victory', 'every survivor allied (condition 0x18)');
  assert.equal(s.resultText, 'All your enemies have been eliminated!');

  s = deathmatch();
  passes(s, 1);
  s.entities[1].hp = 0;
  passes(s, 1);
  assert.equal(s.players[1].defeated, true);
  assert.equal(s.result, null, 'victory reads the conditions before the defeat');
  assert.deepEqual(s.events.filter(e => e.chat).map(e => e.chat), ['Enemy was eliminated!']);
  passes(s, 1);
  assert.equal(s.result, 'Victory');

  s = deathmatch();
  passes(s, 1);
  s.entities[1].hp = 0;
  passes(s, 1);
  s.entities[0].hp = 0;
  passes(s, 1);
  assert.equal(s.result, 'Victory', 'victory comes before defeat in the same pass');
});
test("a hero takes its record's maximum HP, plating, range, sight and name (0x4d1870)", () => {
  const map = fixture();
  map.heroes = [{ name: 'King', maxHp: 3000, armor: 7, range: 2, sight: 9 }];
  map.objects.push({ type: 6, owner: 0, x: 12, y: 12, raw: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x03] });
  const s = new Simulation(map, types, { ai: false, move, fog: true, rangeMask }),
    king = s.entities.find(e => e.hero === 0);
  assert.equal(king.group, 3);
  assert.equal(king.maxHp, 3000);
  assert.equal(king.hp, 3000);
  assert.equal(s.armorOf(king), 7);
  assert.equal(s.attackRange(king), 2);
  assert.equal(s.sight(king), 9);
});
test('a building ignores the hero slot and group in its map record (0x423140)', () => {
  const map = fixture();
  map.heroes = [0, 1, 2, 3].map(() => ({ name: '', maxHp: 0 }));
  map.objects.push({ type: 12, owner: 0, x: 14, y: 14, raw: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x33] });
  const s = new Simulation(map, types, { ai: false, move, fog: true, rangeMask }),
    plant = s.entities.find(e => e.type === 12 && e.x === 14 && e.y === 14);
  assert.equal(plant.hero, undefined);
  assert.equal(plant.group, undefined);
  assert.equal(plant.hp, 12000, "the type's full HP");
});
test('player statistics (0x421bd0): made, lost, destroyed by the killer, groups; read by conditions', () => {
  const map = fixture();
  map.objects.push({ type: 6, owner: 1, x: 20, y: 20, raw: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xf2] });
  const s = new Simulation(map, types, { ai: false, move, fog: false, rangeMask }),
    tank = s.entities.find(e => e.type === 6);
  assert.deepEqual(s.stats[1][6], [0, 1, 0, 0, 0, 1], 'map objects count as made');
  assert.deepEqual(s.stats[1][0x3a], [0, 1, 0, 0, 0, 1], 'group 2');
  assert.deepEqual(s.stats[0][0x36], [0, 1, 0, 0, 0, 1], "player 0's Headquarters");
  s.applyDamage(tank, 100000, 0);
  assert.deepEqual(s.stats[1][0x34], [0, 1, 1, 0, 0, 0], 'lost by its owner');
  assert.deepEqual(s.stats[0][6], [0, 0, 0, 1, 0, 0], 'destroyed, credited to the killer');
  assert.equal(s.unitStat(3, 0x37, 0), 1);
  assert.equal(s.condition(rec(0xb, { player: 1, unit: 6, number: 1 }), 0), true, 'condition 11 reads it');
});
test('the spending ledger (+0xdcb6) and credits sent (+0x24) feed event action 31 and condition 20', () => {
  const s = game(),
    hq = s.entities.find(e => e.type === 12 && e.owner === 0);
  assert.equal(s.players[0].ledger[1], s.types.get(12).cost, 'the starting Headquarters booked as buildings');
  s.transferCredits(0, 1, 500);
  assert.equal(s.players[0].creditsSent[1], 500);
  assert.equal(s.condition(rec(0x14, { player: 1, player2: 2, number: 500, compare: 2 }), 0), true);
  s.produce(hq.id, 0);
  assert.equal(s.players[0].ledger[0], s.types.get(0).cost + s.types.get(0).cost, 'starting Builder plus the queued one');
  s.initTriggers(0);
  s.triggerResult = Array(8).fill(2);
  s.action(rec(0x1f, { counter: 2, value: 5 }), 0);
  assert.equal(s.triggers.counters[2], s.players[0].ledger[5]);
});
test('"Map defaults" takes stances and research from the map; action 14 changes research', () => {
  const map = fixture(),
    state = Array(152).fill(0);
  state[14] = 1;
  state[18] = 255;
  map.players[0].stances = [2, 2];
  map.players[1].stances = [2, 2];
  for (const p of map.players) p.researchState = state;
  let s = new Simulation(map, types, { ai: false, move, rangeMask, research: researchRecords });
  assert.equal(s.relation(0, 1), 2, 'allied by the map');
  assert.deepEqual(s.players[0].research, [14]);
  assert.equal(s.researchable(0, 18), false, 'not available');
  s.initTriggers(0);
  s.triggerResult = Array(8).fill(2);
  s.action(rec(0xe, { research: 18, value: 0 }), 0);
  assert.equal(s.researchEnabled(0, 18), true);
  s.action(rec(0xe, { research: 18, value: 1 }), 0);
  assert.equal(s.researched(0, 18), true);
  s.action(rec(0xe, { research: 18, value: 255 }), 0);
  assert.equal(s.researched(0, 18), false, 'researched needs it available (0x507ba0)');
  s = new Simulation(map, types, { ai: false, move, rangeMask, research: researchRecords, gameType: 3 });
  assert.equal(s.relation(0, 1), 0, 'other game types reset diplomacy (0x41dc40)');
  assert.ok(s.players[0].research.length > 1, 'and use the records’ research');
  assert.deepEqual(s.players.map(p => p.credits), [5000, 5000], '0x41dc40: 5000 credits each');
  assert.ok(s.players.every(p => [0, 1, 2, 3, 4, 5, 6, 7].includes(p.color)));
});
// A map's own events ("Map defaults"), as tools/maps.mjs reads them.
const rec = (type, f = {}) => ({
  type, player: 0x100, player2: 0, unit: 0, location: 0, location2: 0, research: 0, value: 0,
  mode: 0, minutes: 0, seconds: 0, compare: 0, counter: 0, relative: 0, number: 0, text: '', ...f,
});
function eventGame(events) {
  const map = fixture();
  Object.assign(map, { events, locations: [{ id: 1, x0: 2, y0: 2, x1: 8, y1: 8 }] });
  return new Simulation(map, types, { ai: false, move, fog: false, rangeMask });
}
test('events run before the first tick, then on ticks 5 and 13 of every 15 (0x55e958 task 0x68)', () => {
  const s = eventGame([]),
    at = [];
  for (let i = 0; i < 31; i++) {
    const n = s.triggers.passes;
    s.tick();
    if (s.triggers.passes > n) at.push(i);
  }
  assert.deepEqual(at, [0, 5, 13, 20, 28]);
});
test('timers fire for one pass; preserved events run again; counters and switches', () => {
  const s = eventGame([
    { players: 0x1000, conditions: [rec(0xe)], actions: [rec(4, { number: 1, seconds: 1 }), rec(0xc, { number: 7, value: 1 })] },
    { players: 1, conditions: [rec(8, { number: 1 })], actions: [rec(7, { counter: 0, number: 3 }), rec(0xf)] },
    { players: 1, conditions: [rec(0x12, { number: 7, value: 1 })], actions: [rec(7, { counter: 1, number: 1 }), rec(0xf)] },
  ]);
  passes(s, 1);
  assert.equal(s.triggers.timers[1], 5, 'one second is five slow ticks');
  passes(s, 8);
  assert.equal(s.triggers.counters[0], 3, 'the timer at zero held for one pass');
  assert.equal(s.triggers.timers[1], -1);
  assert.equal(s.triggers.counters[1], 8, 'preserved, it runs every pass after the switch (conditions come first)');
  const copy = eventGame(s.map.events);
  copy.load(s.save());
  passes(copy, 2);
  assert.equal(copy.triggers.counters[1], 10, 'the events carry on from a save');
  assert.equal(copy.triggers.counters[0], 3, 'fired timers stay fired');
});
test('location counts, victory and defeat: once anybody wins, everyone else fails', () => {
  const s = eventGame([
    { players: 0x1000, conditions: [rec(3, { location: 1, unit: 0, number: 1 })], actions: [rec(0x13, { text: 'Won' })] },
  ]);
  passes(s, 1);
  assert.equal(s.result, 'Victory');
  assert.equal(s.resultText, 'Won');
  assert.equal(s.players[1].outcome, 'lost');
  assert.equal(s.players[1].endText, 'The objectives have not been accomplished. Mission failed!');
});
test('events create units at a location, kill them, and set credits like the original', () => {
  const s = eventGame([
    { players: 1, conditions: [rec(0xe)], actions: [rec(2, { location: 1, unit: 6, number: 2 })] },
    { players: 1, conditions: [rec(3, { location: 1, unit: 6, number: 2 })], actions: [rec(5, { location: 1, unit: 6 })] },
    { players: 2, conditions: [rec(0xe)], actions: [rec(8, { player: 2, mode: 2, number: 12000 })] },
  ]);
  passes(s, 1);
  const tanks = s.entities.filter(e => e.type === 6 && e.owner === 0);
  assert.equal(tanks.length, 2);
  assert.ok(tanks.every(e => e.x >= 2 && e.x < 8 && e.y >= 2 && e.y < 8));
  assert.equal(s.players[1].credits, 8000, '"change to" subtracts the difference (0x51bca0 case 7)');
  passes(s, 1);
  assert.ok(tanks.every(e => e.hp <= 0));
});
test('boxes and flags ride on Gatherers (0x4e0360 / 0x4e0120) and are captured in flag locations (0x51e490)', () => {
  const s = eventGame([]),
    gatherer = s.add(1, 0, 10, 10),
    box = s.add(56, 8, 11, 10),
    flag = s.add(62, 0, 10, 11);
  slowTicks(s, 1);
  assert.equal(gatherer.carrying, box.id);
  assert.equal(box.carriedBy, gatherer.id);
  assert.equal(flag.carriedBy, undefined, 'a Flag only goes to its owner\'s enemies');
  assert.equal(s.locationCount(1, 0x4a, 0), 0, 'outside location 1');
  s.triggers.locations[2] = { x0: 9, y0: 9, x1: 12, y1: 12 };
  s.locationTallies = new Map();
  assert.equal(s.locationCount(2, 0x4a, 0), 1, 'box 3 carried by player 0');
  s.applyDamage(box, 1000);
  assert.ok(box.hp > 0, 'boxes take no damage');
  s.applyDamage(gatherer, 100000, 1);
  s.tick();
  assert.equal(box.carriedBy, undefined, 'set down where its carrier died');
  // A Gatherer of player 0 brings player 1's Flag into player 0's flag location.
  const g2 = s.add(1, 0, 20, 20), f2 = s.add(62, 1, 20, 21);
  slowTicks(s, 1);
  assert.equal(g2.carrying, f2.id);
  s.triggers.locations[3] = { x0: 19, y0: 19, x1: 22, y1: 22 };
  s.triggers.flags = { 0: { location: 3, switch: 0 } };
  const result = Array(8).fill(2);
  s.flagCaptures(result);
  assert.equal(result[1], 1, 'the Flag\'s owner loses');
  assert.equal(s.players[1].endText, 'Your Flag has been captured!');
  assert.equal(f2.carriedBy, undefined, 'Map defaults sets the Flag down');
});
test('event notices (0x432ea0) with titles (0x431c50) and the scoreboard (0x5222b0–0x5223a0)', () => {
  const s = eventGame([
    { players: 0x1000, conditions: [rec(0xe)], actions: [
      rec(0x32, { text: 'Adviser' }),
      rec(0x18, { mode: 0x34, text: 'Ready?', minutes: 1, number: 4, counter: 5 }),
      rec(0x14, { text: 'Points' }),
      rec(0x15, { number: 2 }),
      rec(0x16, { text: 'pts', counter: 3, relative: 1 }),
    ] },
  ]);
  passes(s, 1);
  assert.deepEqual(s.notices, [{ kind: 'event', title: 'Adviser', picture: 0x34, text: 'Ready?', ticks: 300, yes: 4, no: 5 }],
    "the player's own notice only");
  s.eventSwitch(5);
  assert.equal(s.triggers.switches[5], 1, 'No turns its switch on');
  assert.deepEqual(s.triggers.scoreboard, { title: 'Points', on: true, timer: 2, text: 'pts', counter: 3, relative: 1, players: [true, true] });
  s.action(rec(0x17), 0);
  assert.deepEqual(s.triggers.scoreboard, {});
});
test('event action 16: the radar sweep opens, holds and closes rows (0x4f15f0)', () => {
  const s = eventGame([{ players: 1, conditions: [rec(0xe)], actions: [rec(0x10, { relative: 0 })] }]);
  passes(s, 1);
  const sw = s.triggers.sweeps[0];
  assert.deepEqual(sw.open, [1], 'the first row opens at once');
  const t = s.tickCount;
  while (s.tickCount % SLOW_EVERY !== 0 || s.tickCount === t) s.tick();
  assert.deepEqual(sw.open, [1, 2], 'one row per 5 Hz tick, not per fast tick');
  for (let i = 0; i < 28; i++) s.sweepTick();
  assert.equal(sw.open.length, 30, 'rows 1–30 of a 32-row map');
  s.refreshFog();
  assert.equal(s.visible[30 * 32 + 16], 1);
  s.sweepTick();
  assert.equal(sw.state, 0x98);
  for (let i = 0; i < 32; i++) s.sweepTick();
  assert.equal(sw.state, 0x99);
  assert.equal(sw.open.includes(1), false, 'closing starts at the first row');
  for (let i = 0; i < 40; i++) s.sweepTick();
  assert.equal(s.triggers.sweeps.length, 0);
});
test('event action 32 launches an ICBM from no Headquarters (0x4d7fe0)', () => {
  const s = eventGame([{ players: 1, conditions: [rec(0xe)], actions: [rec(0x20, { location: 1 })] }]);
  passes(s, 1);
  assert.equal(s.icbms.length, 1);
  assert.deepEqual([s.icbms[0].x, s.icbms[0].y, s.icbms[0].owner, s.icbms[0].hqId], [5, 5, 0, null]);
});
test('event action 2 places finished buildings on the nearest clear footprint (0x51ea70)', () => {
  const s = eventGame([{ players: 1, conditions: [rec(0xe)], actions: [rec(2, { location: 1, unit: 22, number: 2 })] }]);
  passes(s, 1);
  const plants = s.entities.filter(e => e.type === 22 && e.owner === 0);
  assert.equal(plants.length, 2);
  assert.ok(plants.every(e => !s.isConstructionSite(e)));
  assert.notDeepEqual([plants[0].x, plants[0].y], [plants[1].x, plants[1].y]);
  assert.equal(s.stats[0][22][1], 2, 'counted as made');
});
test('a dead unit leaves its sight disc, which closes one cell per effect 0x54 delay (0x403c50, 0x4f1510)', () => {
  const s = game(),
    tank = s.add(6, 0, 16, 16),
    r = type(6).sightRange,
    delay = type(84).projectile.effectDelay,
    seen = d => !!s.visible[16 * s.map.width + 16 + d];
  s.refreshFog();
  assert.ok(seen(r) && !seen(r + 1));
  tank.hp = 0;
  s.onDeath(tank);
  s.refreshFog();
  assert.ok(seen(r), 'still open right after death');
  for (let i = 0; i < delay; i++) s.tickFadingReveals();
  s.refreshFog();
  assert.ok(seen(r - 1) && !seen(r), 'one cell closed');
  for (let i = 0; i < delay * (r + 1); i++) s.tickFadingReveals();
  s.refreshFog();
  assert.ok(!seen(0), 'closed');
});
test('Attack takes scenery in state 0x47/0x48; inert scenery (0x46/0x57) is immune (0x4d3ce0, 0x415270)', () => {
  const map = fixture();
  map.objects.push({ type: 257, owner: 8, x: 15, y: 15 }, { type: 260, owner: 8, x: 20, y: 15 });
  const s = new Simulation(map, types, { ai: false, move, rangeMask }),
    lab = s.entities.find(e => e.type === 257),
    rock = s.entities.find(e => e.type === 260),
    tank = s.add(6, 0, 15, 18);
  assert.equal(s.canAttack(tank, lab, true), true);
  assert.equal(s.canAttack(tank, rock, true), false);
  assert.equal(s.canAttack(tank, lab), false, 'not an automatic target');
  const hp = rock.hp;
  s.applyDamage(rock, 500, 0);
  assert.equal(rock.hp, hp);
  s.applyDamage(lab, 500, 0);
  assert.equal(lab.hp, type(257).hp - 500);
});
test('scenery dies with its own effects; a barrel blasts its disc after the delay (0x4dc7a0, 0x4127b0 0xbd)', () => {
  const map = fixture();
  map.objects.push({ type: 299, owner: 8, x: 15, y: 15 });
  const s = new Simulation(map, types, { ai: false, move, rangeMask }),
    barrel = s.entities.find(e => e.type === 299),
    tank = s.add(6, 1, 16, 15),
    { attack, radius } = type(299).death;
  assert.deepEqual([type(299).death.effect, attack, radius], [0xbd, 500, 1]);
  s.refreshUnitCells();
  s.applyDamage(barrel, 100, 0);
  const fx = s.effects.map(f => f.type),
    at = fx.indexOf(0xbd);
  assert.deepEqual(fx.slice(at, at + 2), [0xbd, 0x87]);
  assert.ok(fx.slice(at + 2).length >= 1 && fx.slice(at + 2).every(t => t >= 0xc5 && t <= 0xc8), 'debris follows 0x87');
  const hp = tank.hp,
    delay = type(0xbd).projectile.blastDelay;
  ticks(s, delay - 1);
  assert.equal(tank.hp, hp);
  ticks(s, 1);
  assert.ok(tank.hp < hp, 'the blast hits the neighbour');
});
test('destroying linked scenery turns its switch on; the rest of the link follows (0x401000 0x47)', () => {
  const map = fixture(),
    raw = [0, 0, 0, 0, 1, 0, 0, 0, 5, 0, 0, 0, 0];
  map.objects.push({ type: 291, owner: 1, x: 15, y: 15, raw }, { type: 291, owner: 8, x: 20, y: 15, raw });
  const s = new Simulation(map, types, { ai: false, move, rangeMask }),
    [a, b] = s.entities.filter(e => e.type === 291);
  s.applyDamage(a, 1000, 0);
  assert.equal(s.triggers.switches[5], 1);
  ticks(s, SLOW_EVERY);
  assert.equal(b.hp, 0);
});
test('0x415270: an ally\'s building under attack raises "Allied Base under attack" (0x4287e0)', () => {
  const map = fixture();
  map.players.push({ id: 2, name: 'Ally', credits: 10000, color: 2 });
  map.players[0].stances = [2, 0, 2];
  map.players[1].stances = [0, 2, 0];
  map.players[2].stances = [2, 0, 2];
  const s = new Simulation(map, types, { ai: false, move, rangeMask }),
    hq = s.add(12, 2, 15, 15);
  assert.equal(s.relation(2, 0), 2);
  s.applyDamage(hq, 10, 1);
  assert.equal(s.events.at(-1).text, 'Allied Base under attack');
  assert.equal(s.sounds.at(-1).id, 441);
  const n = s.events.length;
  s.applyDamage(hq, 10, 1);
  assert.equal(s.events.length, n, 'at most once per 300 ticks');
  s.applyDamage(s.entities.find(e => e.type === 12 && e.owner === 0), 10, 1);
  assert.equal(s.events.at(-1).text, 'Base under attack', 'separate timer for the own base');
});
