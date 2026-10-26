import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Simulation } from '../public/simulation.mjs';
import { TRAINED, knobs } from '../public/sim/ai-tuning.mjs';
import { qi } from '../public/sim/ai-knowledge.mjs';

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
    rangeMask: new Uint8Array(fs.readFileSync(new URL('../public/assets/raw/GUARD_MSK.bin', import.meta.url))).subarray(0, 16384),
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

const aiDuel = () => {
  const s = new Simulation(asset('maps/duel-map.json'), asset('units.json'), {
    player: 0,
    ai: true,
    move: new Uint8Array(
      fs.readFileSync(new URL('../public/assets/raw/MOVE.bin', import.meta.url)),
    ),
    rangeMask: new Uint8Array(fs.readFileSync(new URL('../public/assets/raw/GUARD_MSK.bin', import.meta.url))).subarray(0, 16384),
    fog: false,
    seed: 7,
    research: asset('research.json'),
    market: asset('market.json'),
    intelligence: asset('intelligence.json'),
  });
  s.player = -1;
  s.players[-1] = { defeated: false };
  return s;
};

// A factory the planner holds dies in the step; its next pass must not pick the corpse.
test('computer players forget a held factory that died before their next pass', () => {
  const s = aiDuel();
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

// 0x4dcd70: Domination moves the unit from the old owner's object list to the new owner's.
test('computer players hand a dominated unit over to its new owner', () => {
  const s = aiDuel();
  for (let i = 0; i < 15 * 60 * 2; i++) s.tick();
  const tank = s.entities.find(e => e.hp > 0 && e.owner === 1 && s.list(e.type, 1).includes(e.id) && s.type(e).kind === 0 && e.type !== 3),
    dominator = s.add(3, 0, Math.round(tank.x), Math.round(tank.y) + 1);
  s.players[0].research.push(37);
  dominator.energy = s.energyMax(dominator) * 65536;
  s.applyDomination(dominator, tank);
  assert.ok(!s.list(tank.type, 1).includes(tank.id), 'gone from the old owner');
  assert.ok(s.list(tank.type, 0).includes(tank.id), 'listed for the new owner');
  s.players[1].defeated = true;
  s.releaseDomination(tank);
  assert.equal(tank.owner, 0, '0x402730 retains control when the original owner was defeated');
  assert.ok(s.list(tank.type, 0).includes(tank.id));
});

// Trained (3) plays Hard; its per-player knobs take overrides, and Hard's stay native.
test('trained difficulty plays hard with per-player knob overrides', () => {
  const s = aiDuel();
  s.difficulty = 3;
  s.aiParams = [{ armyCap: 30000 }, {}];
  s.tick();
  assert.equal(s.aiState.difficulty, 2);
  assert.equal(s.tune(0).armyCap, 30000);
  assert.deepEqual(s.tune(1), knobs(2));
  assert.equal(knobs(3).armyCap, TRAINED[0].armyCap);
  assert.deepEqual(knobs(3, undefined, 1), knobs(2, TRAINED[1]));
  assert.equal(knobs(1).troopShare, 0.4000000059604645);
  // A save from before the extra knobs keeps its own and gets the native rest.
  s.P(1).tune = { armyCap: 1234 };
  assert.deepEqual(s.tune(1), { ...knobs(2), armyCap: 1234 });
});

// 0x420960 / 0x420ef0: a split leaves labels on cleared records; a merge then trims the count
// below one of them, and that quad's next building still joins its record (natively a fixed array).
test('a building joins a cluster labelled past the count', () => {
  const s = aiDuel(),
    at = (id, qx, qy) => ({ id, type: 13, owner: 0, x: qx * 8 + 4, y: qy * 8 + 4 });
  [at(1, 0, 0), at(2, 2, 0), at(3, 1, 2), at(4, 1, 1)].forEach(e => s.baseAdd(e));
  s.baseRemove(12, 12, 0);
  assert.deepEqual([s.know(0).numBases, s.know(0).baseMap[qi(1, 2)]], [3, 2]);
  s.baseAdd(at(5, 1, 0));
  assert.equal(s.know(0).numBases, 1);
  assert.doesNotThrow(() => s.baseAdd(at(6, 1, 2)));
  assert.equal(s.know(0).bases[2].nodes.length, 1);
  assert.equal(s.clusters(0).length, 1);
});

// 0x464f10 leaves a kind-5 unit's mark on the removed request; a later steal (0x464810) then
// overwrites the flagged root, and the stack completes into the freed record (The End of the
// Minerals, seed 4, Normal: a recycle-module sale crashed the tick).
test('a work stack revived by a steal completes into its freed request', () => {
  const s = aiDuel();
  s.tick();
  const p = 1,
    P = s.aiState.pl[p],
    unit = s.entities.find(e => e.hp > 0 && e.owner === p && s.type(e).kind === 0);
  s.aiCur = p;
  const id = s.reqCreate(p, 10, { num: 2, kind: 5, transp: [unit.id], x: Math.round(unit.x), y: Math.round(unit.y), flag: 1 });
  s.mark(unit.id).alloc = id;
  P.work[0] = [{ ...s.req(id), id, transp: [unit.id] }];
  s.aiSortWork();
  s.reqRemove(p, 10, id);
  assert.equal(P.work[0][0].status, 5);
  s.steal(unit.id, id, 4, p);
  assert.equal(P.work[0][0].status, 4);
  assert.doesNotThrow(() => s.workAdvance(P.work[0], 0));
});

// 0x462090: a factory already allocated to the request is the one to use (Robots asked an
// Advanced Factory for a Morpher, which needs a Morpher to build, and never got power).
test('a unit request keeps the factory allocated to it', () => {
  const s = aiDuel();
  s.tick();
  s.aiCur = 0;
  for (const [type, id] of [[13, 901], [37, 902]]) {
    s.list(type).push(id);
    s.mark(id).alloc = 55;
  }
  assert.equal(s.factoryFor(0, 55), 13);
  assert.equal(s.factoryFor(25, 55), 37);
});

// 0x478aa0 / 0x479200 take only Solar Collectors in the wireless grid (grid byte 0xf0 + player),
// so one still under construction is neither upgraded nor demolished.
test('robots upgrade or demolish only Solar Collectors in their grid', () => {
  const s = aiDuel();
  s.tick();
  const p = 1;
  s.aiCur = p;
  s.players[p].faction = 1;
  s.researched = () => true;
  s.robotPower = () => ({ ratio: 0x200, supply: 0, demand: 0 });
  const site = s.add(47, p, 30, 20);
  assert.equal(s.upgradeable(0xf0 + p), 0);
  assert.equal(s.surplusPlant(), 0);
  site.grid = 0xf0 + p;
  assert.equal(s.upgradeable(0xf0 + p), site.id);
  assert.equal(s.surplusPlant(), site.id);
});

// 0x47fa40 reads the robot idle ages as ints at 0x55dcf8 + type * 4: Raider 40, Electro 30.
test('robots sell idle units after the native idle age', () => {
  const s = aiDuel();
  s.tick();
  const p = 1,
    P = s.aiState.pl[p];
  s.aiCur = p;
  s.players[p].faction = 1;
  s.netIncome = () => 500;
  const market = s.reqCreate(p, 10, { num: 1, kind: 3, tipo: 45 });
  s.req(market).status = 2;
  P.d.recycle = { tick: 0, req: market, constr: [], veic: [] };
  for (const [type, age] of [[26, 40], [27, 30], [34, 0]]) {
    const u = s.add(type, p, 30, 20);
    s.mark(u.id).lastUp = s.now() - 1000;
    assert.equal(s.sellValue(u), 1000 - (600 - 20 - age), `type ${type}`);
  }
});

// 0x4676d0: on Hard the strike goes where its blast disc (radius 1, robots 2) covers the most
// mines, nearest the approach; otherwise the k-th mine of the quad for k = rand(n) after two rand(8).
test('a minefield strike aims at the native cell', () => {
  const s = aiDuel();
  s.tick();
  s.aiCur = 1;
  s.mines = [{ x: 20, y: 20, owner: 0 }];
  s.aiState.difficulty = 2;
  assert.deepEqual(s.strikeCell(2, 2, 20, 12, 6), { x: 20, y: 19 });
  s.players[1].faction = 1;
  assert.deepEqual(s.strikeCell(2, 2, 20, 12, 6), { x: 20, y: 18 });
  s.aiState.difficulty = 1;
  s.mines = [{ x: 21, y: 18, owner: 0 }, { x: 17, y: 17, owner: 0 }];
  const draws = [3, 4, 1];
  s.rand = () => draws.shift();
  assert.deepEqual(s.strikeCell(2, 2, 20, 12, 2), { x: 21, y: 18 });
});

// 0x474230: a robot scout retreats at 75% to the Recycle Facility; 0x45d450 resets the options
// (no retreat, help 100) when the unit leaves its request.
test('a robot scout retreats to the Recycle Facility until released', () => {
  const s = aiDuel();
  s.tick();
  const p = 1;
  s.aiCur = p;
  s.players[p].faction = 1;
  const rf = s.add(45, p, 40, 30),
    scout = s.add(32, p, 20, 20),
    id = s.reqCreate(p, 3, { num: 1, kind: 4, tipo: 32 });
  s.scoutOptions(scout.id);
  assert.deepEqual([scout.options.retreat, scout.options.point], [75, { x: rf.x, y: rf.y }]);
  s.mark(scout.id).alloc = id;
  s.release(scout.id, id);
  assert.deepEqual([scout.options.retreat, scout.options.help], [0, 100]);
});

// 0x45f4a0 case 4 state 3: a robot building already demorphing (state 0x11) is left alone.
test('a demorph is not ordered again while the building demorphs', () => {
  const s = aiDuel();
  s.tick();
  const p = 1;
  s.aiCur = p;
  const b = s.add(47, p, 40, 30, { demolishing: true, buildFixed: 77 }),
    parent = { kind: 8, tipo: 0, transp: [b.id], status: 0 };
  s.executeWorker({ kind: 4, tipo: 25, state: 3, transp: [b.id], obj: 0 }, parent, p);
  assert.deepEqual([b.buildFixed, parent.status], [77, 0]);
});

// 0x466220 links a demorphed Morpher once; a second entry outlived its death and hid the
// "no Morpher left" case from the planner (0x45e650 → 0x462a80).
test('a Morpher left by a building is listed once and forgotten when it dies', () => {
  const s = aiDuel();
  s.tick();
  const p = 1,
    b = s.add(42, p, 40, 30);
  s.leaveMorpher(b);
  const m = s.ent(b.successor);
  assert.equal(s.list(25, p).filter(id => id === m.id).length, 1);
  assert.equal(s.list(25, p)[0], m.id);
  m.hp = 0;
  s.tick();
  assert.ok(!s.list(25, p).includes(m.id));
});

// 0x45f4a0 case 4: a site that must be clear (state 1) fails the request even while the worker
// is still on its way.
test('a builder on its way gives up a site that is no longer clear', () => {
  const s = aiDuel();
  s.tick();
  const p = 1;
  s.aiCur = p;
  const m = s.add(25, p, 20, 20, { order: { kind: 'construct', type: 47, x: 1, y: 1 }, path: [{ x: 19, y: 19 }] }),
    parent = { kind: 1, state: 1, tipo: 47, x: 1, y: 1, status: 1 };
  assert.equal(s.siteClear(1, 1, s.maskClass(47) + 1), false);
  assert.equal(s.executeWorker({ kind: 4, tipo: 25, state: 1, obj: m.id, transp: [] }, parent, p), 3);
});

// 0x475e40: a failed depot moved onto a free depot of ours need not find its site clear (state 0).
test('a failed depot request retries on a depot already there', () => {
  const s = aiDuel();
  s.tick();
  const p = 1,
    P = s.aiState.pl[p];
  s.aiCur = p;
  const depot = s.add(15, p, 30, 22),
    ex = s.reqCreate(p, 4, { num: 3, kind: 1, tipo: 16, x: 30, y: 20 }),
    dr = s.reqCreate(p, 4, { num: 4, kind: 1, tipo: 15, x: 30, y: 24, state: 1 });
  s.req(dr).status = 3;
  s.mineScore = () => 1;
  s.know(p).mines.push({ x: 30, y: 20 });
  P.d.mines = [{ reqs: [ex, dr, 0, 0, 0, 0, 0, 0, 0, 0], x: 30, y: 20, tipo: 16 }];
  s.keepMine(0);
  assert.deepEqual([s.req(dr).x, s.req(dr).y, s.req(dr).state], [depot.x, depot.y, 0]);
});

test('a freeze device field reserves the Morpher ability cost, as 0x47b560', () => {
  const s = aiDuel();
  assert.equal(s.mineCost(0), 100);
  assert.equal(s.mineCost(25), 250);
});

test('0x46f3d0 locks the first tower quad on a copied route, testing both army types', () => {
  const s = aiDuel();
  s.tick();
  s.aiCur = 0;
  s.players[1].faction = 1;
  const a = s.add(43, 1, 27, 28),
    b = s.add(43, 1, 30, 28),
    plan = {
      pos: { x: 44, y: 28 }, entry: { qx: 1, qy: 3 },
      stage: { x: 0, y: 0 }, target: { x: 0, y: 0 },
      typeA: 6, typeB: 10, countA: 4, countB: 0,
      mask: Array(1024).fill(0),
    };
  for (let x = 2; x <= 5; x++) plan.mask[qi(x, 3)] = 1;
  s.know(0).quads[qi(3, 3)].nET = 2;
  s.refreshObstacles();
  const original = structuredClone(plan);
  // Even with zero B units, anti-air towers threaten the second army type.
  assert.deepEqual(s.lockTarget(plan), { x: 27, y: 27, pl: 2 });
  assert.deepEqual(plan, original, 'route stepping must not consume the assault mask');
  plan.typeB = 6;
  assert.equal(s.lockTarget(plan), null, 'anti-air towers do not threaten ground units');
  plan.typeB = 10;
  b.demolishing = true;
  assert.equal(s.lockTarget(plan), null, '256 + 1 is below the 512 threshold');
  b.demolishing = false;
  a.progress = 0.5;
  assert.equal(s.lockTarget(plan), null, 'building sites do not threaten the army');
});

test('0x46ece0 ignores counter-intelligence without an active center', () => {
  const s = aiDuel();
  s.tick();
  s.aiCur = 0;
  s.players[1].faction = 1;
  s.players[1].research.push(147);
  Object.assign(s.know(0).quads[qi(3, 3)], { owners: 2, eTDpsG: 100 });
  const score = () => s.scoreLock({ x: 28, y: 28 }, {}, { typeA: 6, typeB: 6, mult: 1 }, false);
  assert.equal(score(), 200, 'no center: researched counter level is inactive');
  const center = s.add(46, 1, 28, 28);
  assert.equal(score(), 0, 'active counter level exceeds our intelligence');
  s.setParalysis(center, 30);
  assert.equal(score(), 200, 'locked center cannot counter the mission');
});
