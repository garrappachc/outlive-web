import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { routeEndpoint, routePreview } from '../public/ui/route-controls.mjs';
import { Simulation } from '../public/simulation.mjs';
import { projectileLine, advanceProjectile } from '../public/sim/projectile-flight.mjs';
import { statSlots } from '../public/hud.mjs';
const types = JSON.parse(fs.readFileSync(new URL('../public/assets/units.json', import.meta.url))),
  move = new Uint8Array(fs.readFileSync(new URL('../public/assets/raw/MOVE.bin', import.meta.url))),
  rangeMask = new Uint8Array(
    fs.readFileSync(new URL('../public/assets/raw/GUARD_MSK.bin', import.meta.url)),
  ).subarray(0, 16384);
const game = () =>
  new Simulation(
    {
      width: 32,
      height: 32,
      tiles: Array(1024).fill(0),
      source: { filename: 'movement-native' },
      players: [{ id: 0 }, { id: 1 }],
      objects: [],
    },
    types,
    { ai: false, fog: false, move, rangeMask },
  );
const ticks = (s, n) => {
  for (let i = 0; i < n; i++) s.tick();
};
const researchRecords = JSON.parse(
  fs.readFileSync(new URL('../public/assets/research.json', import.meta.url)),
);

const leechFixture = () => {
  const s = game(),
    e = s.add(27, 0, 10, 10),
    b = s.add(12, 0, 16, 16);
  s.initResearch(researchRecords);
  s.players[0].research.push(112, 113);
  s.updatePower();
  assert.equal(s.energySteal(e.id, b.id), true);
  return { s, e, b };
};
const attachLeech = (s, e) => {
  for (let i = 0; i < 1000 && !e.plugged; i++) s.tick();
  assert.ok(e.plugged, 'the complete move and turn must reach the attached state');
};

test('0x418d40/0x4eba40: Energy Steal reaches a footprint cell and finishes turning before attachment', () => {
  const { s, e, b } = leechFixture();
  let attached = false;
  for (let i = 0; i < 1000 && !attached; i++) {
    const wasMoving = s.stepping(e) || e.pathStatus === 3;
    s.tick();
    if (!e.plugged) continue;
    assert.equal(wasMoving, false, 'a movement completion tick cannot attach');
    assert.equal(s.stepping(e), false);
    const c = s.occupiedCell(e),
      target = s.occupiedCell(b),
      v = s.type(b).footprintMask[(c.x - target.x + 3) * 8 + c.y - target.y + 4];
    assert.ok(v >= 2 && v <= 4);
    assert.equal(e.dir, [14, 10, 2, 6][(c.x <= target.x ? 2 : 0) + (c.y <= target.y ? 1 : 0)]);
    attached = true;
  }
  assert.equal(attached, true);
  assert.equal(b.leeches, 1);
  const fx = s.effects.find(f => f.leechSource === e.id);
  assert.equal(fx.type, 164);
  assert.equal(fx.anim, e.dir >> 2);
  assert.equal(fx.loop, true);
  ticks(s, 60);
  assert.equal(
    s.effects.find(f => f.leechSource === e.id),
    fx,
    'the cable persists across animation loops',
  );
});

test('0x40c550: Stop, replacement and death remove the cable and release the target immediately', () => {
  for (const command of ['stop', 'move', 'death']) {
    const { s, e, b } = leechFixture();
    attachLeech(s, e);
    const G = s.grids(),
      g = G.of[b.id],
      demand = G.demand[g];
    if (command === 'death') s.applyDamage(e, 100000, 1);
    else s.issue([e.id], command, { x: 5, y: 5 });
    assert.equal(b.leeches, 0, command);
    assert.equal(e.plugged, undefined);
    assert.equal(
      s.effects.some(f => f.leechSource === e.id),
      false,
    );
    assert.equal(G.demand[g], demand, 'cleanup leaves grid accounting for the building update');
    s.updatePower();
    assert.equal(G.demand[g], demand - s.leechDemand());
  }
});

test('Energy Steal ends when its building dies or enters demolition, including while attached', () => {
  for (const attached of [false, true])
    for (const invalid of ['dead', 'demolishing', 'construction']) {
      const { s, e, b } = leechFixture();
      if (attached) attachLeech(s, e);
      if (invalid === 'dead') s.applyDamage(b, 100000, 1);
      if (invalid === 'demolishing') b.demolishing = true;
      if (invalid === 'construction') b.constructionSite = true;
      assert.equal(s.orderDecision(e), 3);
      s.tick();
      assert.equal(e.order, null);
      assert.equal(e.plugged, undefined);
      assert.equal(b.leeches ?? 0, 0);
    }
});

test('0x4ebb40: Nova gates energy gain, capped by the victim HP and received grid power', () => {
  const { s, e, b } = leechFixture();
  attachLeech(s, e);
  e.energy = 0;
  s.players[0].research = [112];
  s.energyStealTick(e);
  assert.equal(e.energy, 0);
  s.players[0].research.push(113);
  const G = s.grids(),
    g = G.of[b.id],
    rate = s.wordAt(s.type(e), 0x26e);
  G.dem[b.id] = G.demand[g] = 600;
  G.supply[g] = 600;
  b.hp = b.maxHp / 2;
  s.energyStealTick(e);
  assert.equal(e.energy, Math.imul(rate, 192) >>> 8);
  G.supply[g] = 0;
  s.energyStealTick(e);
  assert.equal(e.energy, (Math.imul(rate, 192) >>> 8) + (Math.imul(rate, 64) >>> 8));
  e.energy = s.type(e).ability.max * 65536 - 1;
  s.energyStealTick(e);
  assert.equal(e.energy, s.type(e).ability.max * 65536);
  e.energy = 0;
  s.setParalysis(e, 2);
  s.slowTick();
  assert.equal(e.energy, 0);
  s.slowTick();
  assert.ok(e.energy > 0, 'the expiry slow tick resumes the attached action');
});

test('Energy Steal restores its cable on load without another sound, random draw or leech count', () => {
  const { s, e, b } = leechFixture();
  attachLeech(s, e);
  ticks(s, 12);
  const copy = game();
  copy.initResearch(researchRecords);
  copy.load(s.save());
  assert.equal(copy.entity(b.id).leeches, 1);
  assert.equal(copy.seed, s.seed);
  assert.deepEqual(
    copy.effects.find(f => f.leechSource === e.id),
    s.effects.find(f => f.leechSource === e.id),
  );
  ticks(s, 30);
  ticks(copy, 30);
  assert.equal(copy.entity(e.id).energy, e.energy);
  assert.equal(copy.entity(e.id).plugged, b.id);
});

test('Energy Steal uses the original research owner and evaluates queued commands on dispatch', () => {
  const { s, e, b } = leechFixture();
  s.issue([e.id], 'move', { x: 12, y: 12 });
  e.originalOwner = 1;
  assert.notEqual(s.energySteal(e.id, b.id), true, 'the current owner cannot supply the research');
  assert.equal(s.energySteal(e.id, b.id, 0, true), true);
  assert.equal(e.order.kind, 'move');
  s.players[1].research.push(112);
  attachLeech(s, e);
  assert.equal(e.plugged, b.id);
  assert.notEqual(s.energySteal(e.id, b.id), true, 'duplicate attachment is rejected');
  assert.equal(b.leeches, 1);
});

test('0x401000: leech demand catches up in building update order, including across save/load', () => {
  for (const buildingFirst of [false, true]) {
    const s = game();
    let b = buildingFirst ? s.add(12, 0, 16, 16) : null;
    const e = s.add(27, 0, 10, 10);
    b ??= s.add(12, 0, 16, 16);
    const other = s.add(27, 0, 22, 22);
    s.initResearch(researchRecords);
    s.players[0].research.push(112, 113);
    s.updatePower();
    s.energySteal(e.id, b.id);
    s.energySteal(other.id, b.id);
    attachLeech(s, e);
    attachLeech(s, other);
    s.issue([other.id], 'stop');
    const oldDemand = s.grids().dem[b.id],
      newDemand = oldDemand - s.leechDemand();
    assert.equal(b.leeches, 1);
    const copy = game();
    copy.initResearch(researchRecords);
    copy.load(s.save());
    assert.equal(copy.grids().dem[b.id], oldDemand, 'loading preserves pending grid accounting');
    for (const sim of [s, copy]) {
      let seen;
      const tickLeech = sim.energyStealTick;
      sim.energyStealTick = function (u) {
        if (u.id === e.id) seen = this.grids().dem[b.id];
        tickLeech.call(this, u);
      };
      sim.slowTick();
      assert.equal(seen, buildingFirst ? oldDemand : newDemand, 'newest entity updates first');
      assert.equal(sim.grids().dem[b.id], newDemand);
    }
    assert.equal(copy.entity(e.id).energy, e.energy);
  }
});

test('0x41b0a0: Airstrike drops at successive movement checkpoints and returns to its departure cell', () => {
  const s = game(),
    e = s.add(8, 0, 8, 10, { alt: 0, dir: 4 });
  s.initResearch(researchRecords);
  s.players[0].research.push(34);
  e.airstrikeCharge = 100 * 65536;
  assert.equal(s.airstrike(e.id, { x: 20, y: 12 }), true);
  assert.deepEqual(e.goal, { x: 20, y: 10 });
  const dropped = [],
    drop = s.dropAirstrikeBomb;
  s.dropAirstrikeBomb = function (unit) {
    drop.call(this, unit);
    const p = this.projectiles.at(-1);
    dropped.push({ x: p.tx, y: p.ty, tick: this.tickCount });
  };
  for (let tick = 0; tick < 1500 && e.order; tick++) s.tick();
  assert.deepEqual(
    dropped.map(({ x, y }) => [x, y]),
    [
      [18, 12],
      [19, 12],
      [20, 12],
    ],
  );
  assert.equal(new Set(dropped.map(p => p.tick)).size, 3);
  assert.equal(e.order, null);
  for (let tick = 0; tick < 50 && (e.mv || e.path.length); tick++) s.tick();
  assert.deepEqual(s.occupiedCell(e), { x: 8, y: 10 });
  assert.ok(e.airstrikeCharge < 100 * 65536);
});

test('0x4e7d30: Airstrike charge uses the original research owner and pauses during paralysis', () => {
  const s = game(),
    e = s.add(8, 0, 10, 10, { alt: 0, originalOwner: 1, maint: 25 });
  s.initResearch(researchRecords);
  s.players[0].research.push(34);
  s.chargeAirstrike(e);
  assert.equal(e.airstrikeCharge ?? 0, 0);
  s.players[1].research.push(34);
  const d = s.type(e).ability.data,
    rate = d[5] | (d[6] << 8) | (d[7] << 16) | (d[8] << 24);
  s.chargeAirstrike(e);
  assert.equal(e.airstrikeCharge, Math.floor(rate / 4));
  s.setParalysis(e, 1);
  s.chargeAirstrike(e);
  assert.equal(e.airstrikeCharge, Math.floor(rate / 4));
  s.paralysisTick(e);
  s.chargeAirstrike(e);
  assert.equal(e.airstrikeCharge, 2 * Math.floor(rate / 4));
});

test('the Airstrike HUD shows its separate charge and old saves stop orders without a departure cell', () => {
  const s = game(),
    e = s.add(8, 0, 10, 10, { alt: 0 });
  s.initResearch(researchRecords);
  s.players[0].research.push(34);
  e.airstrikeCharge = 50 * 65536;
  assert.equal(statSlots(s, e, false).find(slot => slot.tip === 'Airstrike').value, '50%');
  e.order = { kind: 'airstrike', x: 20, y: 20, dropped: 1 };
  s.pathTo(e, e.order);
  const copy = game();
  copy.initResearch(researchRecords);
  copy.load(s.save());
  assert.equal(copy.entity(e.id).order, null);
  assert.deepEqual(copy.entity(e.id).goal, { x: 10, y: 10 });
});

test('0x40c550: stopping an unused Airstrike retains its charge; stopping a partial salvo spends it', () => {
  for (const dropped of [0, 1, 2]) {
    const s = game(),
      e = s.add(8, 0, 10, 10, { alt: 0 });
    s.initResearch(researchRecords);
    s.players[0].research.push(34);
    e.airstrikeCharge = 100 * 65536;
    s.airstrike(e.id, { x: 20, y: 20 });
    for (let i = 0; i < dropped; i++) s.dropAirstrikeBomb(e);
    s.issue([e.id], 'stop');
    assert.equal(e.airstrikeCharge, dropped ? 0 : 100 * 65536);
  }
});

test('Airstrike defers through takeoff and Shift queueing, retaining the requested impact cell', () => {
  const s = game(),
    e = s.add(8, 0, 10, 10);
  s.initResearch(researchRecords);
  s.players[0].research.push(34);
  e.airstrikeCharge = 100 * 65536;
  assert.equal(s.airstrike(e.id, { x: 20, y: 20 }), true);
  assert.equal(e.order, null);
  assert.equal(e.pending[0].kind, 'airstrike');
  for (let i = 0; i < 40 && !e.order; i++) s.tick();
  assert.deepEqual(e.goal, { x: 20, y: 18 });
  s.issue([e.id], 'move', { x: 12, y: 12 });
  assert.equal(s.airstrike(e.id, { x: 25, y: 25 }, 0, true), true);
  assert.equal(e.order.kind, 'move');
  for (let i = 0; i < 600 && e.order?.kind !== 'airstrike'; i++) s.tick();
  assert.equal(e.order.kind, 'airstrike');
  assert.deepEqual(e.order.origin, { x: 12, y: 12 });
  assert.deepEqual(e.goal, { x: 25, y: 23 });
});

test('0x407780: queued Airstrike range is validated from the departure cell when it executes', () => {
  const s = game(),
    e = s.add(8, 0, 10, 10, { alt: 0 });
  s.initResearch(researchRecords);
  s.players[0].research.push(34);
  e.airstrikeCharge = 100 * 65536;
  s.issue([e.id], 'move', { x: 18, y: 18 });
  assert.equal(s.canAirstrike(e, { x: 10, y: 10 }), false);
  assert.equal(s.airstrike(e.id, { x: 10, y: 10 }, 0, true), true);
  for (let i = 0; i < 800 && e.order?.kind !== 'airstrike'; i++) s.tick();
  assert.equal(e.order.kind, 'airstrike');
  assert.deepEqual(e.order.origin, { x: 18, y: 18 });
  assert.deepEqual(e.goal, { x: 10, y: 8 });
});

test('an Airstrike saved after its first bomb resumes the salvo and return without extra bombs', () => {
  const s = game(),
    e = s.add(8, 0, 8, 10, { alt: 0, dir: 4 });
  s.initResearch(researchRecords);
  s.players[0].research.push(34);
  e.airstrikeCharge = 100 * 65536;
  s.airstrike(e.id, { x: 20, y: 12 });
  for (let i = 0; i < 500 && !e.order.dropped; i++) s.tick();
  assert.equal(e.order.dropped, 1);
  const copy = game();
  copy.initResearch(researchRecords);
  copy.load(s.save());
  const restored = copy.entity(e.id);
  for (let i = 0; i < 1000 && e.order; i++) {
    s.tick();
    copy.tick();
    assert.deepEqual(
      [restored.order, restored.x, restored.y, restored.airstrikeCharge, copy.seed],
      [e.order, e.x, e.y, e.airstrikeCharge, s.seed],
    );
  }
  assert.equal(e.order, null);
});

test('0x4f24e0: a Land Mine kills before the first fast unit tick and leaves no salvage', () => {
  const s = game(),
    e = s.add(6, 1, 10, 10, { hp: 1 });
  s.initResearch(researchRecords);
  s.issue([e.id], 'move', { x: 15, y: 10 }, 1);
  s.spawnMine({ owner: 0, x: 10, y: 10, damage: 300 });
  s.tick();
  assert.equal(s.tickCount, 1);
  assert.equal(s.mineCount(0), 0);
  assert.ok(e.hp <= 0);
  assert.deepEqual([e.x, e.y], [10, 10]);
  assert.equal(s.entityAt(10, 10), null);
  assert.equal(
    s.entities.some(u => u.type === 256),
    false,
  );
});

test('0x4151b0: a Land Mine hits only the actual ground slot, including a driving occupant', () => {
  const s = game(),
    overwritten = s.add(6, 1, 10, 10),
    e = s.add(6, 1, 10, 10),
    air = s.add(9, 1, 10, 10);
  s.initResearch(researchRecords);
  Object.assign(e, {
    x: 10.75,
    pathStatus: 3,
    mv: 4,
    occ: { x: 10, y: 10 },
    next: { x: 11, y: 10 },
  });
  s.syncUnitCells(e);
  s.spawnMine({ owner: 0, x: 10, y: 10, damage: 300 });
  s.checkMines();
  assert.equal(s.mineCount(0), 0);
  assert.equal(e.maxHp - e.hp, 300 - s.armorOf(e));
  assert.equal(overwritten.hp, overwritten.maxHp);
  assert.equal(air.hp, air.maxHp);
  assert.ok(s.effects.some(f => f.type === 117));
});

test('0x401000/0x402730: mines blink every payload 0x169 slow ticks; who sees which animation', () => {
  const s = game();
  s.initResearch(researchRecords);
  const m = s.spawnMine({ owner: 0, x: 10, y: 10, damage: 300 });
  m.timer = 1;
  s.fog = true;
  s.visible.fill(0);
  assert.deepEqual(s.mineFrame(m, 0), { anim: 0, idx: 0 }, 'own mines idle under fog');
  assert.equal(s.mineFrame(m, 1), null, 'an enemy sees nothing between blinks');
  s.mineBlinkTick();
  assert.equal(m.blink, 0);
  assert.equal(s.mineFrame(m, 1), null, 'nor a blink outside its sight');
  s.visible[10 * s.map.width + 10] = 1;
  assert.deepEqual(s.mineFrame(m, 1), { anim: 3, idx: 0 });
  assert.deepEqual(s.mineFrame(m, 0), { anim: 1, idx: 0 });
  const seen = [];
  while (m.blink !== undefined) {
    seen.push([m.blink, !!m.hold]);
    s.checkMines();
  }
  // Animation 1 is 1,2,1,0 then the hold marker; the next fast tick returns to idle.
  assert.deepEqual(seen, [[0, false], [1, false], [2, false], [3, false], [3, true]]);
  assert.equal(m.timer, 75);
  s.players[1].monitoring = { 0: s.tickCount + 1 };
  s.visible.fill(0);
  assert.equal(s.mineFrame(m, 1), null, 'monitored enemy mines still need sight');
  s.visible.fill(1);
  assert.deepEqual(s.mineFrame(m, 1), { anim: 0, idx: 0 });
  m.radar = 3;
  assert.ok(s.intelVision(1).some(c => c.x === 10 && c.y === 10), 'their radar counts');
});

test('0x4127b0: Incendiary Missiles and Radioactive Cloud pulses reveal mines on their empty cells', () => {
  const s = game();
  s.initResearch(researchRecords);
  const ally = s.add(6, 0, 10, 10);
  for (const [x, y] of [[10, 10], [11, 11], [14, 20], [15, 20]]) s.spawnMine({ owner: 0, x, y, damage: 300 });
  s.impact({ type: 0x6c, owner: 1, tx: 10, ty: 10, attack: 1, sourceType: 9 });
  assert.deepEqual(s.mines.map(m => !!m.revealed), [false, true, false, false], 'occupied cells stay hidden');
  s.impact({ type: 0xa0, owner: 1, tx: 13, ty: 20, attack: 1, cloud: { ticks: 5, radius: 1 } });
  assert.equal(s.mines[2].revealed, undefined, 'the 0xa0 landing itself reveals nothing');
  s.cloudTick();
  assert.deepEqual(s.mines.map(m => !!m.revealed), [false, true, true, false]);
  s.checkMines();
  assert.equal(s.mines.length, 2);
  assert.equal(ally.hp, ally.maxHp);
});

test('0x4f24e0: revelation detonates empty and allied cells; allied buildings remove mines harmlessly', () => {
  for (const type of [null, 6, 18]) {
    const s = game(),
      e = type === null ? null : s.add(type, 0, 10, 10);
    s.initResearch(researchRecords);
    s.refreshObstacles();
    const m = s.spawnMine({ owner: 0, x: 10, y: 10, damage: 300 });
    if (type !== 18) m.revealed = true;
    s.checkMines();
    assert.equal(s.mineCount(0), 0);
    assert.equal(s.minedCell(10, 10), false);
    assert.equal(s.mineCellRevealed(10, 10), false);
    if (type === 18) {
      assert.equal(e.hp, e.maxHp);
      assert.equal(s.effects.length, 0);
    } else {
      assert.ok(s.effects.some(f => f.type === (e ? 117 : 80)));
      if (e) assert.equal(e.maxHp - e.hp, 300 - s.armorOf(e));
    }
  }
});

test('0x4f24e0: Land Mine radar updates on fast ticks and its consumed sight fades after saving', () => {
  const s = game();
  s.initResearch(researchRecords);
  s.players[0].research.push(29);
  const m = s.spawnMine({ owner: 0, x: 10, y: 10, damage: 300 }),
    radius = s.researchInfo.get(29).value & 255;
  assert.equal(m.radar, 0);
  assert.equal(s.intelVision(0).length, 0);
  s.checkMines();
  assert.equal(m.radar, radius);
  assert.equal(s.intelVision(0)[0].r, radius);
  s.players[0].research = [];
  s.checkMines();
  assert.equal(s.intelVision(0).length, 0);
  s.players[0].research.push(29);
  m.revealed = true;
  s.checkMines();
  assert.equal(s.mineCount(0), 0);
  const copy = game();
  copy.initResearch(researchRecords);
  copy.load(s.save());
  assert.deepEqual(copy.reveals, s.reveals);
  assert.equal(copy.reveals[0].r, radius);
  for (let tick = 0; tick < (radius + 1) * s.types.get(84).projectile.effectDelay; tick++)
    copy.tickFadingReveals();
  assert.equal(copy.reveals.length, 0);
});

test('mixed traps run newest first and clear their shared cell revelation before the next effect', () => {
  const s = game();
  s.initResearch(researchRecords);
  const older = s.spawnMine({ owner: 0, x: 10, y: 10, damage: 300 });
  s.spawnMine({ owner: 0, x: 10, y: 10, freeze: true }).revealed = true;
  s.checkMines();
  assert.deepEqual(s.mines, [older]);
  assert.equal(older.cellCleared, true);
  assert.equal(s.mineCellRevealed(10, 10), false);
  assert.equal(
    s.effects.some(f => f.type === 206),
    true,
  );
  assert.equal(
    s.effects.some(f => f.type === 80),
    false,
  );
});

test('0x402730 / 0x4f2940: Freeze Devices trigger on fast ticks before a stationary enemy acts', () => {
  const s = game(),
    e = s.add(6, 1, 10, 10);
  s.initResearch(researchRecords);
  s.issue([e.id], 'move', { x: 15, y: 10 }, 1);
  s.spawnMine({ owner: 0, x: 10, y: 10, freeze: true });
  s.tick();
  assert.equal(s.tickCount, 1);
  assert.equal(s.mineCount(0), 0);
  assert.equal(e.paralysis, s.researchInfo.get(107).value);
  assert.deepEqual(s.occupiedCell(e), { x: 10, y: 10 });
  assert.equal(e.order.kind, 'move');
});

test('a unit crossing a Freeze Device stops at its cell centre, freezes, and resumes its original path', () => {
  const s = game(),
    e = s.add(6, 0, 10, 10, { dir: 4 });
  s.initResearch(researchRecords);
  s.spawnMine({ owner: 1, x: 11, y: 10, freeze: true });
  s.issue([e.id], 'move', { x: 15, y: 10 });
  for (let tick = 0; tick < 200 && !s.locked(e); tick++) s.tick();
  assert.ok(s.locked(e));
  assert.deepEqual([e.x, e.y], [11, 10]);
  assert.deepEqual(s.cellOf(e), { x: 11, y: 10 });
  assert.equal(e.order.kind, 'move');
  assert.deepEqual(e.goal, { x: 15, y: 10 });
  for (let tick = 0; tick < 1500 && e.order; tick++) s.tick();
  assert.equal(e.paralysis, 0);
  assert.deepEqual(s.occupiedCell(e), { x: 15, y: 10 });
});

test('0x4f2940: driving phases pass over Freeze Devices; the actual turning occupant triggers them', () => {
  const s = game(),
    e = s.add(6, 1, 10, 10);
  s.initResearch(researchRecords);
  s.spawnMine({ owner: 0, x: 10, y: 10, freeze: true });
  Object.assign(e, {
    x: 10.75,
    pathStatus: 3,
    mv: 4,
    occ: { x: 10, y: 10 },
    next: { x: 11, y: 10 },
  });
  s.syncUnitCells(e);
  s.checkFreezeDevices();
  assert.equal(s.mineCount(0), 1);
  assert.equal(s.locked(e), false);
  Object.assign(e, { x: 10, mv: 1 });
  delete e.next;
  s.syncUnitCells(e);
  s.checkFreezeDevices();
  assert.equal(s.mineCount(0), 0);
  assert.ok(s.locked(e));
});

test('0x4d53d0 / 0x4f1510: Freeze Device radar does not require research and fades one radius at a time', () => {
  const s = game();
  s.initResearch(researchRecords);
  const m = s.spawnMine({ owner: 0, x: 10, y: 10, freeze: true }),
    radius = s.researchInfo.get(29).value & 255;
  assert.equal(s.researched(0, 29), false);
  assert.ok(s.intelVision(0).some(c => c.x === 10 && c.y === 10 && c.r === radius));
  assert.ok(s.minedCell(10, 10));
  m.revealed = true;
  s.checkFreezeDevices();
  assert.equal(s.mineCount(0), 0);
  assert.equal(s.minedCell(10, 10), false);
  const delay = s.types.get(84).projectile.effectDelay;
  for (let tick = 0; tick < delay; tick++) s.tickFadingReveals();
  assert.equal(s.reveals[0].r, radius - 1);
  const copy = game();
  copy.initResearch(researchRecords);
  copy.load(s.save());
  assert.deepEqual(copy.reveals, s.reveals);
  for (let tick = 0; tick < radius * delay; tick++) copy.tickFadingReveals();
  assert.equal(copy.reveals.length, 0);
});

test('0x4f2940: a building consumes the Freeze Device without paralysis or an explosion', () => {
  const s = game(),
    b = s.add(18, 1, 10, 10);
  s.initResearch(researchRecords);
  s.refreshObstacles();
  s.spawnMine({ owner: 0, x: 10, y: 10, freeze: true });
  s.tick();
  assert.equal(s.mineCount(0), 0);
  assert.equal(s.locked(b), false);
  assert.equal(
    s.effects.some(e => e.type === 206),
    false,
  );
  assert.equal(s.reveals.length, 1);
});

test('0x402730 / 0x4de390: paralysis preserves a moving unit and its reservation until the expiry tick', () => {
  for (const type of [6, 8]) {
    const s = game(),
      e = s.add(type, 0, 10, 10, { dir: 0, alt: 0, takingOff: false });
    s.issue([e.id], 'move', { x: 18, y: 17 });
    for (let i = 0; i < 100 && !s.stepping(e); i++) s.tick();
    assert.ok(s.stepping(e));
    const position = () => [
        e.x,
        e.y,
        e.dir,
        e.wantDir,
        e.mv,
        e.prog,
        s.cellOf(e),
        s.occupiedCell(e),
      ],
      before = structuredClone(position()),
      order = structuredClone(e.order);
    e.cooldowns = [7, 9];
    s.setParalysis(e, 2);
    while (e.paralysis > 1 || (s.tickCount + 1) % 3 !== 0) {
      s.tick();
      assert.deepEqual(position(), before);
      assert.deepEqual(e.order, order);
    }
    assert.ok(e.cooldowns[0] < 7, 'weapon cooldowns run during paralysis');
    s.tick();
    assert.equal(e.paralysis, 0);
    for (let i = 0; i < 900 && e.order; i++) s.tick();
    assert.deepEqual(s.occupiedCell(e), { x: 18, y: 17 });
  }
});

test('a Freeze Device pauses a Builder already laying a paid mine and work resumes on expiry', () => {
  const s = game(),
    e = s.add(0, 0, 10, 10, { dir: 0 });
  s.initResearch(researchRecords);
  s.players[0].research = [28];
  s.players[0].maintenanceSetting = 0;
  s.layMine(e.id, { x: 10, y: 10 });
  ticks(s, 3);
  assert.equal(e.order.progress, 1);
  const credits = s.players[0].credits;
  s.mines = [{ owner: 1, x: 10, y: 10, freeze: true }];
  s.checkMines();
  assert.equal(e.paralysis, s.researchInfo.get(107).value);
  ticks(s, 12);
  assert.equal(e.order.progress, 1);
  assert.equal(s.players[0].credits, credits);
  s.setParalysis(e, 2);
  ticks(s, 5);
  assert.equal(e.order.progress, 1);
  s.tick();
  assert.equal(e.paralysis, 0);
  assert.equal(e.order.progress, 2);
  assert.equal(s.players[0].credits, credits);
});

test('0x4db5e0: recharging observes paralysis before decay; active abilities still drain', () => {
  const s = game(),
    explorer = s.add(2, 0, 10, 10),
    tank = s.add(7, 0, 14, 10);
  s.initResearch(researchRecords);
  s.players[0].research = [30, 45];
  explorer.energy = 0;
  s.setParalysis(explorer, 1);
  tank.energy = s.energyMax(tank) * 65536;
  tank.active = true;
  s.setParalysis(tank, 10);
  const energy = tank.energy;
  s.slowTick();
  assert.equal(explorer.paralysis, 0);
  assert.equal(explorer.energy, 0);
  assert.ok(tank.energy < energy);
  assert.ok(tank.paralysis > 0);
  s.slowTick();
  assert.ok(explorer.energy > 0);
});

test('0x486ab0 / 0x4de390: locked buildings leave power grids and reconnect at expiry', () => {
  const s = game(),
    b = s.add(47, 0, 15, 15);
  b.selfRepair = true;
  b.hp -= 100;
  s.updatePower();
  assert.ok(b.grid);
  s.setParalysis(b, 1);
  assert.equal(b.grid, undefined);
  const hp = b.hp;
  s.slowTick();
  assert.equal(b.paralysis, 0);
  assert.ok(b.grid);
  assert.equal(b.hp, hp, 'self-repair precedes expiry');
  s.slowTick();
  assert.ok(b.hp > hp);
});

test('paralysis counters survive saves and old absolute deadlines migrate once', () => {
  const s = game(),
    e = s.add(6, 0, 10, 10);
  s.setParalysis(e, 17);
  ticks(s, 4);
  const copy = game();
  copy.load(s.save());
  assert.equal(copy.entity(e.id).paralysis, 16);
  const legacy = JSON.parse(s.save());
  delete legacy.entities[0].paralysis;
  legacy.entities[0].lockedUntil = legacy.tickCount + 7;
  copy.load(legacy);
  assert.equal(copy.entity(e.id).paralysis, 3);
  assert.equal(copy.entity(e.id).lockedUntil, undefined);
  const second = game();
  second.load(copy.save());
  assert.equal(second.entity(e.id).paralysis, 3);
});

test('0x4e5e90 / 0x4e6160: Freeze Devices pay, transform and work before consuming the Morpher', () => {
  const s = game(),
    e = s.add(25, 0, 10, 10, { dir: 6 });
  s.initResearch(researchRecords);
  s.players[0].research = [107];
  s.players[0].maintenanceSetting = 0;
  const credits = s.players[0].credits;
  s.freezeDevices(e.id, { x: 10, y: 10 });
  ticks(s, 2);
  assert.equal(s.players[0].credits, credits);
  s.tick();
  assert.equal(e.order.freezeState, 0x54);
  assert.equal(s.players[0].credits, credits - 250);
  ticks(s, 596);
  assert.ok(e.hp > 0);
  assert.equal(s.mineCount(0), 0);
  for (let i = 0; i < 100 && e.hp > 0; i++) s.tick();
  assert.equal(e.hp, 0);
  assert.equal(e.sold, true);
  assert.deepEqual(
    s.mines.map(m => [m.x, m.y]),
    [
      [10, 10],
      [10, 9],
      [11, 10],
      [10, 11],
      [9, 10],
    ],
  );
  assert.equal(s.players[0].credits, credits - 250);
  assert.notEqual(s.occupants.get(10 * 32 + 10), e.id);
});

test('0x40c550: Freeze Device opening/work refunds on cancellation; closing and death do not', () => {
  for (const state of [0x53, 0x54, 0x55, 0x56])
    for (const dying of [false, true]) {
      const s = game(),
        e = s.add(25, 0, 10, 10);
      e.order = {
        kind: 'freezeDevices',
        x: 10,
        y: 10,
        freezeState: state,
        progress: 30,
        ...(state !== 0x53 && { animation: state === 0x54 ? 2 : state === 0x55 ? 3 : 4 }),
      };
      const credits = s.players[0].credits;
      if (dying) s.applyDamage(e, 10000, 1);
      else s.issue([e.id], 'stop');
      assert.equal(
        s.players[0].credits,
        credits + (!dying && (state === 0x54 || state === 0x55) ? 250 : 0),
      );
    }
});

test('0x4e6160: a land mine anywhere in the cross is revealed and delays all deployment', () => {
  const s = game(),
    e = s.add(25, 0, 10, 10);
  s.initResearch(researchRecords);
  e.order = {
    kind: 'freezeDevices',
    x: 10,
    y: 10,
    freezeState: 0x56,
    animation: 4 | 8,
    progress: 0,
  };
  s.pathTo(e, e.order);
  s.mines = [{ owner: 1, x: 11, y: 10, damage: 300 }];
  s.freezeAction(e);
  assert.equal(s.mines[0].revealed, true);
  assert.ok(e.hp > 0);
  assert.equal(s.mineCount(0), 0);
  s.mines = [{ owner: 0, x: 11, y: 10, freeze: true }];
  s.freezeAction(e);
  assert.ok(e.hp > 0, 'Freeze Devices set the same mine occupancy bit');
  assert.equal(s.mines[0].revealed, true);
  s.checkFreezeDevices();
  assert.equal(s.mineCount(0), 0, 'revealed device is consumed even without an occupant');
  s.freezeAction(e);
  assert.equal(e.hp, 0);
  assert.equal(s.mineCount(0), 5);
});

test('0x4e6160: deployment allows mobile occupants but skips buildings, rough terrain and exclusions', () => {
  const s = game(),
    e = s.add(25, 0, 10, 10),
    mobile = s.add(6, 0, 10, 9);
  s.initResearch(researchRecords);
  s.add(18, 0, 11, 10);
  s.refreshObstacles();
  s.terrain[11 * 32 + 10] = 1;
  s.constructionExclusions[10 * 32 + 9] = 1;
  e.order = {
    kind: 'freezeDevices',
    x: 10,
    y: 10,
    freezeState: 0x56,
    animation: 4 | 8,
    progress: 0,
  };
  s.pathTo(e, e.order);
  s.freezeAction(e);
  assert.deepEqual(
    s.mines.map(m => [m.x, m.y]),
    [
      [10, 10],
      [10, 9],
    ],
  );
  assert.equal(s.occupants.get(9 * 32 + 10), mobile.id);
});

test('Freeze Device work and animation hold markers persist through save/load and paralysis', () => {
  const s = game(),
    e = s.add(25, 0, 10, 10, { dir: 6 });
  s.initResearch(researchRecords);
  s.players[0].research = [107];
  s.players[0].maintenanceSetting = 0;
  s.freezeDevices(e.id, { x: 10, y: 10 });
  ticks(s, 50);
  assert.equal(e.order.freezeState, 0x55);
  const before = structuredClone(e.order),
    copy = game();
  copy.initResearch(researchRecords);
  copy.load(s.save());
  const restored = copy.entity(e.id),
    credits = copy.players[0].credits;
  restored.paralysis = 10;
  copy.freezeTick(restored);
  copy.freezeAnimationTick(restored);
  assert.deepEqual(restored.order, before);
  restored.paralysis = 0;
  for (let i = 0; i < 800 && restored.hp > 0; i++) copy.tick();
  assert.equal(restored.hp, 0);
  assert.equal(copy.mineCount(0), 5);
  assert.equal(copy.players[0].credits, credits);
});

test('0x41c640 / 0x4e5bf0: a mine command visits all four cells and pays once per mine', () => {
  const s = game(),
    builder = s.add(0, 0, 10, 10, { dir: 0 });
  s.initResearch(researchRecords);
  s.players[0].research = [28];
  s.players[0].maintenanceSetting = 0;
  const credits = s.players[0].credits;
  assert.equal(s.layMine(builder.id, { x: 10, y: 10 }), true);
  for (let tick = 0; tick < 1800 && builder.order; tick++) s.tick();
  assert.equal(builder.order, null);
  assert.deepEqual(
    s.mines.map(m => [m.x, m.y]),
    [
      [10, 10],
      [11, 10],
      [10, 11],
      [11, 11],
    ],
  );
  assert.equal(s.players[0].credits, credits - 400);
});

test('0x40c550: interrupted mines refund their prepayment; lethal damage keeps it spent', () => {
  for (const command of ['stop', 'move', 'board', 'death']) {
    const s = game(),
      builder = s.add(0, 0, 10, 10);
    s.initResearch(researchRecords);
    s.players[0].research = [28];
    s.players[0].maintenanceSetting = 0;
    s.layMine(builder.id, { x: 10, y: 10 });
    s.mineTick(builder);
    const paid = s.players[0].credits;
    assert.equal(builder.order.progress, 1);
    if (command === 'death') s.applyDamage(builder, 10000, 1);
    else if (command === 'board') s.setTransportOrder(builder, 'board', s.add(8, 0, 12, 12));
    else s.issue([builder.id], command, { x: 15, y: 15 });
    assert.equal(s.players[0].credits, paid + (command === 'death' ? 0 : 100));
    assert.equal(s.mineCount(0), 0);
  }
});

test('0x41c640: skipped and occupied cells do not consume a mine payment', () => {
  const s = game(),
    builder = s.add(0, 0, 10, 10, { dir: 0 });
  s.initResearch(researchRecords);
  s.players[0].research = [28];
  s.players[0].maintenanceSetting = 0;
  s.constructionExclusions[10 * 32 + 10] = 1;
  s.add(6, 0, 11, 10);
  s.mines = [{ owner: 0, x: 10, y: 11, damage: 300 }];
  const credits = s.players[0].credits;
  s.layMine(builder.id, { x: 10, y: 10 });
  for (let tick = 0; tick < 700 && builder.order; tick++) s.tick();
  assert.equal(builder.order, null);
  assert.deepEqual(
    s.mines.map(m => [m.x, m.y]),
    [
      [10, 11],
      [11, 11],
    ],
  );
  assert.equal(s.players[0].credits, credits - 100);
});

test('mine placement progress and next cell survive save/load without charging twice', () => {
  const s = game(),
    builder = s.add(0, 0, 10, 10);
  s.initResearch(researchRecords);
  s.players[0].research = [28];
  s.players[0].maintenanceSetting = 0;
  s.layMine(builder.id, { x: 10, y: 10 });
  ticks(s, 99);
  assert.equal(builder.order.progress, 33);
  const savedCredits = s.players[0].credits,
    copy = game();
  copy.initResearch(researchRecords);
  copy.load(s.save());
  for (let tick = 0; tick < 1500 && copy.entity(builder.id).order; tick++) copy.tick();
  assert.equal(copy.mineCount(0), 4);
  assert.equal(copy.players[0].credits, savedCredits - 300);
});

test('mine commands wait for command availability and honour Shift queueing', () => {
  const s = game(),
    builder = s.add(0, 0, 10, 10, { ordersEnabled: false });
  s.initResearch(researchRecords);
  s.players[0].research = [28];
  s.players[0].maintenanceSetting = 0;
  s.layMine(builder.id, { x: 11, y: 11 });
  assert.equal(builder.order, null);
  assert.equal(builder.pending[0].kind, 'layMine');
  builder.ordersEnabled = true;
  s.tick();
  assert.equal(builder.order.kind, 'layMine');
  s.layMine(builder.id, { x: 20, y: 20 }, 0, true);
  assert.equal(builder.order.x, 11);
  assert.equal(builder.pending[0].x, 20);
});

test('0x417ca0 / order 0x54: Scatter finishes through WAIT and repeated flee requests preserve its destination', () => {
  const s = game(),
    e = s.add(6, 0, 10, 10);
  s.issue([e.id], 'move', { x: 20, y: 10 });
  s.flee(e, { x: 12, y: 10 });
  const fleeing = e.order,
    seed = s.seed;
  assert.equal(s.flee(e), false);
  assert.equal(s.seed, seed);
  assert.equal(e.order, fleeing);
  s.pathTo(e, { x: 10, y: 10 });
  e.helpOrigin = { x: 9, y: 10 };
  s.finishOrderDispatch(e);
  assert.deepEqual(e.helpOrigin, { x: 9, y: 10 }, 'an unfinished Scatter retains the help origin');
  assert.equal(s.orderDecision(e), 1);
  assert.equal(e.order.fleeComplete, true);
  s.tick();
  assert.equal(e.order, null);
  assert.equal(e.pending.length, 1);
  s.tick();
  s.tick();
  assert.equal(e.order.kind, 'move');
  assert.deepEqual(e.goal, { x: 20, y: 10 });
});

test('0x418210: a temporary footprint blocker preserves construction and payment waits for clearance', () => {
  const s = game(),
    builder = s.add(0, 0, 15, 15),
    entrances = s.cells(18, 16, 16).filter(c => c.x !== 16 || c.y !== 16);
  Object.assign(builder, entrances[0]);
  builder.dir = builder.wantDir = [14, 10, 2, 6][(16 >= builder.x) * 2 + (16 >= builder.y)];
  s.refreshUnitCells();
  assert.equal(s.build(builder.id, 18, 16, 16), true);
  const order = builder.order,
    credits = s.players[0].credits,
    blocker = s.add(6, 0, 16, 16);
  ticks(s, 10);
  assert.equal(builder.order, order);
  assert.equal(s.players[0].credits, credits);
  assert.equal(
    s.entities.some(e => e.type === 18),
    false,
  );
  blocker.hp = 0;
  s.refreshUnitCells();
  s.tick();
  const building = s.entities.find(e => e.type === 18);
  assert.ok(building);
  assert.equal(s.players[0].credits, credits - s.type(building).cost);
  assert.equal(builder.order.constructing, true);
});

test('0x417eb0 / 0x4e2730: a Morpher enters the centre and transforms without a docking turn', () => {
  const s = game(),
    morpher = s.add(25, 0, 12, 16, { dir: 0 });
  assert.equal(s.build(morpher.id, 47, 16, 16), true);
  for (let i = 0; i < 400 && morpher.hp > 0; i++) s.tick();
  assert.equal(morpher.hp, 0);
  assert.deepEqual([morpher.x, morpher.y], [16, 16]);
  assert.ok(s.entities.find(e => e.type === 47 && e.selfBuild));
  const second = game(),
    atSite = second.add(25, 0, 16, 16, { dir: 0 });
  assert.equal(second.build(atSite.id, 47, 16, 16), true);
  second.tick();
  assert.equal(atSite.hp, 0, 'transforms on the first 15 Hz action, regardless of facing');
  assert.equal(atSite.dir, 0);
  assert.equal(
    second.staticBlocked(1, 15, 16, 2),
    true,
    'consuming the Morpher must not clear the building mask',
  );
});

test('0x4d53d0: type 0xbb excludes construction but leaves movement passable, including after save/load', () => {
  const s = game();
  s.add(187, 8, 16, 16);
  const builder = s.add(0, 0, 12, 12);
  assert.equal(s.canPlace(18, 15, 15), false);
  assert.equal(s.canPlace(18, 14, 14), true);
  assert.equal(s.liveBlocked(1, 15, 15), false);
  builder.order = { kind: 'construct', type: 18, x: 15, y: 15 };
  s.pathTo(builder, builder.order);
  assert.equal(s.orderDecision(builder), 3);
  const copy = game();
  copy.load(s.save());
  assert.deepEqual(copy.constructionExclusions, s.constructionExclusions);
  assert.equal(copy.canPlace(18, 15, 15), false);
  assert.equal(copy.liveBlocked(1, 15, 15), false);
});

test('0x45ca60 events 5/9: AI clears the requested building footprint, using actual occupants', () => {
  const s = game(),
    blocker = s.add(6, 0, 16, 16),
    outsider = s.add(6, 0, 10, 10),
    builder = s.add(0, 0, 15, 15);
  s.ai = true;
  s.aiState = { pl: [{ agLev: 1 }] };
  builder.order = { kind: 'construct', type: 18, x: 16, y: 16 };
  s.pathTo(builder, builder.order);
  assert.equal(s.orderDecision(builder), 1);
  assert.equal(blocker.order?.kind, 'flee');
  assert.notDeepEqual(blocker.goal, { x: 16, y: 16 });
  assert.equal(outsider.order, null);
  assert.equal(builder.order.kind, 'construct');
});

test('0x4e38c0: fixed-point construction preserves combat damage and its fraction across saves', () => {
  const s = game(),
    builder = s.add(0, 0, 15, 15),
    tower = s.add(18, 0, 16, 16, {
      progress: 0.5,
      hp: 450,
      prepaid: true,
      buildFixed: 128000,
      buildPaid: 200,
    });
  builder.order = { kind: 'build', targetId: tower.id, working: true, constructing: true };
  for (let i = 0; i < 9; i++) s.construct(tower, s.type(tower), s.players[0], builder);
  const copy = game();
  copy.load(s.save());
  const restored = copy.entity(tower.id);
  for (let i = 9; i < 20; i++)
    copy.construct(restored, copy.type(restored), copy.players[0], copy.entity(builder.id));
  assert.deepEqual([restored.hp, restored.buildFixed, restored.buildPaid], [483, 136520, 213]);
  assert.equal(Math.floor(restored.buildFixed / 256) - restored.hp, 50);
});

test('0x4e4d50: helpers dock on fast ticks; damaged nuclear buildings require paid reconstruction', () => {
  const s = game(),
    builder = s.add(0, 0, 15, 15, { dir: 6 }),
    plant = s.add(23, 0, 16, 16, { hp: 4000 });
  builder.order = { kind: 'repair', targetId: plant.id };
  s.updatePower();
  assert.ok(s.grids().of[plant.id]);
  s.builderArrived(builder);
  assert.equal(s.grids().of[plant.id], undefined);
  assert.equal(builder.order.constructing, true);
  assert.equal(builder.order.kind, 'build');
  assert.equal(plant.prepaid, false);
  assert.equal(plant.buildFixed, 4000 * 256);
  s.players[0].credits = 0;
  s.construct(plant, s.type(plant), s.players[0], builder);
  assert.equal(plant.hp, 4000);
  s.players[0].credits = 10;
  s.construct(plant, s.type(plant), s.players[0], builder);
  assert.equal(plant.hp, 4008);
  assert.equal(s.players[0].credits, 7);
});

test('0x4e5030: repair workers share the HP fraction and do not accumulate unpaid work', () => {
  const s = game(),
    tower = s.add(18, 0, 16, 16, { hp: 500 }),
    a = s.add(0, 0, 15, 15),
    b = s.add(0, 0, 17, 17);
  for (const e of [a, b]) e.order = { kind: 'repair', targetId: tower.id, working: true };
  s.players[0].credits = 0;
  s.repair(a, s.players[0]);
  assert.deepEqual([tower.hp, tower.buildFixed], [501, 170]);
  s.repair(b, s.players[0]);
  assert.deepEqual([tower.hp, tower.buildFixed], [501, 170]);
  assert.equal(b.workPaused, true);
  s.players[0].credits = 1;
  s.repair(b, s.players[0]);
  s.repair(a, s.players[0]);
  assert.deepEqual([tower.hp, tower.buildFixed, s.players[0].credits], [504, 254, 0]);
});

test('0x4e53a0 / 0x40c550: demolition cancels production and becomes a site when its Builder leaves', () => {
  const s = game(),
    factory = s.add(13, 0, 16, 16),
    builder = s.add(0, 0, 15, 15, { dir: 6 });
  assert.equal(s.produce(factory.id, 0), true);
  const credits = s.players[0].credits,
    queuedCost = s.types.get(0).cost;
  builder.order = { kind: 'demolish', targetId: factory.id };
  s.updatePower();
  s.builderArrived(builder);
  assert.equal(factory.queue.length, 0);
  assert.equal(s.players[0].credits, credits + queuedCost);
  assert.equal(factory.demolishing, true);
  assert.equal(s.grids().of[factory.id], undefined);
  assert.equal(builder.craneAnim, 4);
  s.demolishTick(builder, s.players[0]);
  const hp = factory.hp;
  s.issue([builder.id], 'stop');
  assert.equal(factory.demolishing, false);
  assert.equal(s.isConstructionSite(factory), true);
  assert.equal(factory.buildFixed, hp * 256);
  assert.equal(factory.buildPaid, Math.floor((hp * s.type(factory).cost) / factory.maxHp));
  assert.equal(factory.ordersEnabled, false);
  ticks(s, 30);
  assert.equal(factory.hp, hp);
  assert.equal(
    s.entities.filter(e => e.type === 0).length,
    1,
    'cancelled production stays cancelled',
  );
});

test('0x40c550: only the last construction worker refunds unused prepayment; resumed work pays again', () => {
  const s = game(),
    site = s.add(18, 0, 15, 15, {
      progress: 0.5,
      hp: 450,
      buildFixed: 128000,
      buildPaid: 200,
      prepaid: true,
    }),
    a = s.add(0, 0, 14, 14, { dir: 6 }),
    b = s.add(0, 0, 16, 16, { dir: 14 });
  for (const e of [a, b]) {
    s.issue([e.id], 'repair', site);
    e.path = [];
    s.builderArrived(e);
  }
  assert.equal(site.constructionWorkers, 2);
  const credits = s.players[0].credits;
  s.issue([a.id], 'stop');
  assert.equal(site.constructionWorkers, 1);
  assert.equal(site.prepaid, true);
  assert.equal(s.players[0].credits, credits);
  s.issue([b.id], 'move', { x: 20, y: 20 });
  assert.equal(site.constructionWorkers, 0);
  assert.equal(site.prepaid, false);
  assert.equal(s.players[0].credits, credits + 200);
  s.stopOrder(b);
  assert.equal(s.players[0].credits, credits + 200, 'cleanup cannot refund twice');
  s.issue([b.id], 'repair', site);
  b.path = [];
  s.builderArrived(b);
  assert.equal(site.constructionWorkers, 1);
  s.players[0].credits = 10;
  for (let i = 0; i < 10; i++) s.construct(site, s.type(site), s.players[0], b);
  assert.equal(s.players[0].credits, 10 - (site.buildPaid - 200));
  assert.equal(
    Math.floor(site.buildFixed / 256) - site.hp,
    50,
    'resumption preserves combat damage',
  );
});

test('0x40c550: demolition worker counts survive save/load; only the last departure changes the site', () => {
  const s = game(),
    target = s.add(18, 0, 15, 15, { hp: 700 }),
    a = s.add(0, 0, 14, 14, { dir: 6 }),
    b = s.add(0, 0, 16, 16, { dir: 14 });
  for (const e of [a, b]) {
    s.demolishWith([e.id], target.id);
    e.path = [];
    s.builderArrived(e);
  }
  assert.equal(target.demolitionWorkers, 2);
  s.stopOrder(a);
  assert.equal(target.demolishing, true);
  assert.equal(target.demolitionWorkers, 1);
  const copy = game();
  copy.load(s.save());
  const restored = copy.entity(target.id);
  copy.stopOrder(copy.entity(b.id));
  assert.equal(restored.demolitionWorkers, 0);
  assert.equal(restored.demolishing, false);
  assert.equal(restored.progress, 0.7);
  assert.equal(restored.buildFixed, 700 * 256);
  assert.equal(restored.buildPaid, 280);
  assert.equal(restored.ordersEnabled, false);
  copy.issue([b.id], 'repair', restored);
  copy.entity(b.id).path = [];
  copy.builderArrived(copy.entity(b.id));
  for (let i = 0; i < 200 && copy.isConstructionSite(restored); i++)
    copy.construct(restored, copy.type(restored), copy.players[0], copy.entity(b.id));
  assert.equal(copy.isConstructionSite(restored), false);
  assert.equal(restored.ordersEnabled, true);
  assert.ok(copy.grids().of[restored.id]);
});

test('0x40c550: cancelling demolition at full health preserves a site, including after save/load', () => {
  const s = game(),
    target = s.add(18, 0, 15, 15),
    builder = s.add(0, 0, 14, 14, { dir: 6 });
  s.updatePower();
  s.demolishWith([builder.id], target.id);
  builder.path = [];
  s.builderArrived(builder);
  s.stopOrder(builder);
  assert.equal(target.hp, target.maxHp);
  assert.equal(target.progress, 1);
  assert.equal(s.isConstructionSite(target), true);
  assert.deepEqual(s.weapons(target), []);
  const copy = game();
  copy.load(s.save());
  ticks(copy, 15);
  const restored = copy.entity(target.id);
  assert.equal(copy.isConstructionSite(restored), true);
  assert.equal(copy.grids().of[restored.id], undefined);
  assert.deepEqual(copy.weapons(restored), []);
});

test('0x415270 / 0x40c550: a killed Builder releases construction and refunds the building owner', () => {
  const s = game(),
    builder = s.add(0, 0, 14, 14, { hp: 1 }),
    site = s.add(18, 1, 15, 15, {
      progress: 0.5,
      hp: 450,
      buildFixed: 128000,
      buildPaid: 200,
      prepaid: true,
    });
  builder.order = { kind: 'build', targetId: site.id, working: true, constructing: true };
  const credits = s.players.map(p => p.credits);
  s.applyDamage(builder, 1000, 1);
  assert.ok(builder.hp <= 0);
  assert.equal(site.constructionWorkers, 0);
  assert.equal(site.prepaid, false);
  assert.equal(s.players[0].credits, credits[0]);
  assert.equal(s.players[1].credits, credits[1] + 200);
});

test('0x40c550: fleeing and reciprocal boarding release Builder work before resumption or loading', () => {
  for (const command of ['flee', 'board']) {
    const s = game(),
      builder = s.add(0, 0, 14, 14, { dir: 6 }),
      site = s.add(18, 0, 15, 15, {
        progress: 0.5,
        hp: 500,
        buildFixed: 128000,
        buildPaid: 200,
        prepaid: true,
      });
    s.issue([builder.id], 'repair', site);
    builder.path = [];
    s.builderArrived(builder);
    if (command === 'flee') s.flee(builder, { x: 10, y: 10 });
    else s.setTransportOrder(builder, 'board', s.add(8, 0, 10, 10));
    assert.equal(site.constructionWorkers, 0);
    assert.equal(site.prepaid, false);
    if (command === 'flee') {
      assert.equal(builder.order.resume.working, false);
      s.resumeOrder(builder);
      builder.path = [];
      s.builderArrived(builder);
      assert.equal(site.constructionWorkers, 1);
    }
  }
});

test('0x4dcd70: domination preserves the original research owner for movement, armour and weapons', () => {
  const s = game();
  s.initResearch(researchRecords);
  s.players[0].research = [37];
  s.players[1].research = [54, 55, 57, 59, 60, 61, 41, 43, 64, 32];
  const d = s.add(3, 0, 10, 10, { dir: 4 });
  for (const type of [6, 4, 9, 10, 8]) {
    const u = s.add(type, 1, 12, 10, { dir: 4, alt: 0 }),
      snapshot = () => [
        s.researchBonus(u, 'speed'),
        s.researchBonus(u, 'armor'),
        s.attackRange(u),
        s.damageFactor(u, s.type(u).weapons[0].projectile),
        s.weapons(u).map(w => s.firedWeapon(u, w).projectile),
        type === 8 ? s.capacity(u) : 0,
      ],
      before = snapshot();
    d.energy = s.energyMax(d) * 65536;
    s.applyDomination(d, u);
    assert.equal(u.owner, 0);
    assert.equal(s.researchOwner(u), 1);
    assert.deepEqual(snapshot(), before);
  }
  const copy = game();
  copy.initResearch(researchRecords);
  copy.load(s.save());
  assert.equal(
    copy.researchBonus(
      copy.entities.find(e => e.type === 6),
      'speed',
    ),
    1,
  );
});

test('0x402730 state 0x88: original-owner defeat makes domination permanent and preserves orders', () => {
  const s = game();
  s.initResearch(researchRecords);
  s.players[0].research = [37];
  s.players[1].research = [59];
  const d = s.add(3, 0, 10, 10, { dir: 4 }),
    u = s.add(6, 1, 12, 10, { dir: 4 });
  d.energy = s.energyMax(d) * 65536;
  s.applyDomination(d, u);
  // The link (state 0x88) stays attached until the release.
  assert.equal(u.linkStart, s.tickCount);
  s.issue([u.id], 'move', { x: 22, y: 10 });
  const order = u.order;
  s.players[1].defeated = true;
  s.tick();
  assert.equal(u.linkStart, undefined);
  assert.equal(u.owner, 0);
  assert.equal(u.originalOwner, undefined);
  assert.equal(u.dominatedBy, undefined);
  assert.equal(u.order, order);
  assert.equal(s.researchBonus(u, 'speed'), 0);
});

test('0x4dcd70: changing controller refreshes nearby acquisition and defers Stop during takeoff', () => {
  const s = game();
  s.initResearch(researchRecords);
  s.players[0].research = [37];
  const d = s.add(3, 0, 10, 10, { dir: 4 }),
    u = s.add(9, 1, 12, 10, { dir: 4, alt: 24 }),
    watcher = s.add(10, 0, 13, 10, { dir: 4, alt: 0 });
  s.issue([u.id], 'move', { x: 25, y: 10 }, 1);
  s.targetingSweep();
  watcher.autoTarget = s.listTarget(watcher);
  assert.equal(watcher.autoTarget, u);
  d.energy = s.energyMax(d) * 65536;
  s.applyDomination(d, u);
  assert.equal(watcher.autoTarget, null);
  assert.deepEqual(u.retreatPoint, { x: 12, y: 10 });
  assert.equal(u.alt, 24);
  assert.deepEqual(
    u.pending.map(p => p.kind),
    ['stop'],
  );
  ticks(s, 14);
  assert.equal(u.pending.length, 0);
  assert.equal(u.order, null);
});
const until = (s, check, n = 1000) => {
  for (let i = 0; i < n && !check(); i++) s.tick();
  assert.ok(check(), 'condition reached within tick limit');
};
function enclose(s, e) {
  for (let x = e.x - 1; x <= e.x + 1; x++)
    for (let y = e.y - 1; y <= e.y + 1; y++) if (x !== e.x || y !== e.y) s.terrain[y * 32 + x] = 1;
  s.initStaticDirections();
}

test('0x4060a0: a failed moving plan registers a stationary retry, then counts seven staggered failures', () => {
  const s = game(),
    e = s.add(6, 0, 10, 10, { dir: 4 });
  enclose(s, e);
  s.issue([e.id], 'move', { x: 20, y: 10 });
  s.tick();
  assert.equal(e.pathStatus, 3, '0x405700 starts the move before planning');
  s.tick();
  assert.equal(e.pathStatus, 2);
  assert.ok(e.watch, 'blocked units reacquire targets');
  assert.equal(e.stuck, 0);
  for (let i = 1; i <= 6; i++) {
    until(s, () => e.stuck === i);
    assert.equal(s.tickCount & 31, (e.id & 15) * 2);
    assert.equal(e.order.kind, 'move');
    ticks(s, 31);
    assert.equal(e.stuck, i, 'does not fail again between retry slots');
  }
  s.tick();
  assert.equal(e.order, null);
  assert.equal(e.pathStatus, 0);
});

test('a temporary obstruction clears before the next retry without losing the order', () => {
  const s = game(),
    e = s.add(6, 0, 10, 10, { dir: 4 });
  enclose(s, e);
  s.issue([e.id], 'move', { x: 20, y: 10 });
  ticks(s, 10);
  assert.equal(e.order.kind, 'move');
  s.terrain[10 * 32 + 11] = 0;
  s.initStaticDirections();
  until(s, () => e.x === 20 && !e.mv);
  assert.equal(e.y, 10);
});

test('0x4cbe70/0x4cbf60: reservation and occupant handover are immediate and distinct', () => {
  const s = game(),
    e = s.add(6, 0, 10, 10, { dir: 4 });
  s.issue([e.id], 'move', { x: 15, y: 10 });
  until(s, () => e.mv === 2);
  assert.equal(s.unitCells.has(s.cellKey(e, 10, 10)), false);
  assert.equal(s.unitCells.get(s.cellKey(e, 11, 10)), e.id);
  assert.equal(s.occupants.get(s.cellKey(e, 10, 10)), e.id);
  until(s, () => e.occ.x === 11);
  assert.equal(s.occupants.has(s.cellKey(e, 10, 10)), false);
  assert.equal(s.occupants.get(s.cellKey(e, 11, 10)), e.id);
});

test('native occupancy is one slot: overwritten factory occupants do not reappear each tick or after load', () => {
  const s = game(),
    a = s.add(6, 0, 10, 10, { dir: 4 }),
    b = s.add(6, 0, 10, 10, { dir: 4 });
  s.issue([b.id], 'move', { x: 15, y: 10 });
  until(s, () => b.occ?.x === 11);
  const key = s.cellKey(a, 10, 10);
  s.refreshUnitCells();
  assert.equal(s.occupants.has(key), false);
  assert.equal(s.slots()[key], 0);
  const copy = game();
  copy.load(s.save());
  assert.equal(copy.occupants.has(key), false);
  assert.equal(copy.slots()[key], 0);
  ticks(copy, 3);
  assert.equal(copy.occupants.has(key), false);
  assert.equal(copy.slots()[key], 0);
});

test('save rejects invalid occupancy indices and references before changing the simulation', () => {
  const s = game();
  s.add(6, 0, 10, 10);
  const before = s.save(),
    corrupt = JSON.parse(before);
  corrupt.movementCells.reserved.push([-1, 1]);
  assert.throws(() => s.load(corrupt), /Invalid save movement cells/);
  assert.equal(s.save(), before);
  const badTarget = JSON.parse(before);
  badTarget.targetingCells = [[0, 99999]];
  assert.throws(() => s.load(badTarget), /Invalid save targeting cells/);
  const badMask = JSON.parse(before);
  badMask.staticDirections[0] = 256;
  assert.throws(() => s.load(badMask), /Invalid save static directions/);
});

test('0x4cb930/0x4cb980: overlapping blockers clear a single bit and preserve it across save/load', () => {
  const s = game(),
    a = s.add(6, 0, 10, 10),
    b = s.add(6, 0, 10, 10);
  assert.equal(s.staticBlocked(1, 9, 10, 2), true);
  s.movementStatus(b, 3);
  assert.equal(s.staticBlocked(1, 9, 10, 2), false);
  s.refreshObstacles();
  assert.equal(s.staticBlocked(1, 9, 10, 2), false, 'the older occupant is not reinserted');
  const copy = game();
  copy.load(s.save());
  copy.refreshUnitCells();
  assert.equal(copy.staticBlocked(1, 9, 10, 2), false);
  s.movementStatus(b, 0);
  assert.equal(s.staticBlocked(1, 9, 10, 2), true);
  a.hp = 0;
  s.refreshObstacles();
  assert.equal(s.staticBlocked(1, 9, 10, 2), false, 'removal clears the overlapping blocker too');
});

test('native static clear retains terrain blocking on the original layer-specific conditions', () => {
  for (const tile of [0, 0x1000, 0x2000, 0x3000])
    for (const air of [false, true]) {
      const s = game();
      s.map.tiles[10 * 32 + 10] = tile;
      s.buildTerrain();
      s.initStaticDirections();
      const e = s.add(air ? 9 : 6, 0, 10, 10);
      s.movementStatus(e, 3);
      assert.equal(s.staticBlocked(air ? 0 : 1, 9, 10, 2), air ? tile === 0x3000 : !!tile);
    }
});

test('ground restoration ignores aircraft and preserves clockwise placement beyond eight cells', () => {
  const s = game();
  s.add(9, 0, 10, 10, { alt: 0 });
  assert.deepEqual(s.freeGround(10, 10), { x: 10, y: 10 });
  for (let y = 1; y <= 19; y++) for (let x = 1; x <= 19; x++) s.terrain[y * 32 + x] = 1;
  assert.deepEqual(s.freeGround(10, 10), { x: 20, y: 1 });
});

test('0x4e6f10: Transporter reserves its southern dock and unloads one passenger per descent', () => {
  const s = game(),
    c = s.add(8, 0, 10, 10, { alt: 0 }),
    a = s.add(0, 0, 10, 12),
    b = s.add(0, 0, 11, 12);
  s.storePassenger(c, a);
  s.storePassenger(c, b);
  s.unloadAll(c.id);
  until(s, () => c.order.phase === 'lower');
  assert.equal(s.unitCells.get(12 * 32 + 10), c.id);
  assert.equal(s.occupants.has(12 * 32 + 10), false);
  until(s, () => !a.carriedBy);
  assert.deepEqual([a.x, a.y], [10, 12]);
  assert.equal(b.carriedBy, c.id);
  assert.equal(c.order.phase, 'rise');
  until(s, () => !b.carriedBy);
  assert.equal(c.passengers.length, 0);
  assert.notDeepEqual([b.x, b.y], [a.x, a.y]);
  assert.equal(s.unitCells.get(s.cellKey(a, a.x, a.y)), a.id);
});

test('0x4e7660: Twister releases one passenger at a time in its fixed southern nine-cell order', () => {
  const s = game(),
    c = s.add(32, 0, 10, 10, { alt: 0 }),
    a = s.add(0, 0, 10, 12),
    b = s.add(0, 0, 11, 12);
  s.storePassenger(c, a);
  s.storePassenger(c, b);
  assert.equal(s.dropPassengers(c), true);
  assert.deepEqual([a.x, a.y], [10, 12]);
  assert.equal(b.carriedBy, c.id);
  assert.equal(s.dropPassengers(c), true);
  assert.deepEqual([b.x, b.y], [10, 11]);
  assert.equal(s.effects.at(-1).type, 0x78);
});

test('0x4e7860: emergency ejection uses the fixed southern cells and kills cargo with no exit', () => {
  const s = game(),
    c = s.add(8, 0, 10, 10),
    cargo = [];
  for (let i = 0; i < 4; i++) {
    const u = s.add(0, 0, 5 + i, 5);
    s.storePassenger(c, u);
    cargo.push(u);
  }
  const exits = [
    [10, 12],
    [9, 11],
    [10, 11],
    [11, 11],
    [9, 12],
    [11, 12],
    [9, 13],
    [10, 13],
    [11, 13],
  ];
  for (const [x, y] of exits.slice(2)) s.terrain[y * 32 + x] = 1;
  s.initStaticDirections();
  s.ejectPassengers(c);
  assert.deepEqual(
    cargo.slice(0, 2).map(u => [u.x, u.y]),
    exits.slice(0, 2),
  );
  assert.ok(cargo.slice(0, 2).every(u => u.hp > 0 && !u.carriedBy));
  assert.ok(cargo.slice(2).every(u => u.hp === 0 && u.pathStatus === 0));
  assert.deepEqual(c.passengers, []);
  assert.equal(s.occupants.get(s.cellKey(cargo[0], 10, 12)), cargo[0].id);
});

test('0x41b250: Time Bomb planting vacates the exact site and resumes its saved return after load', () => {
  const s = game(),
    e = s.add(2, 0, 8, 10, { dir: 4, bombCharge: 100 * 65536 });
  s.plantBomb(e.id, { x: 12, y: 10 });
  until(s, () => e.order?.phase === 'vacate');
  assert.deepEqual(e.order.site, { x: 12, y: 10 });
  assert.equal(
    s.entities.some(u => u.type === 63),
    false,
  );
  assert.equal(s.occupiedCell(e).x, 12);
  const copy = game();
  copy.load(s.save());
  const restored = copy.entity(e.id);
  until(s, () => s.entities.some(u => u.type === 63));
  until(copy, () => copy.entities.some(u => u.type === 63));
  assert.equal(s.save(), copy.save());
  assert.notDeepEqual(s.occupiedCell(e), { x: 12, y: 10 });
  const bomb = s.entities.find(u => u.type === 63);
  assert.deepEqual([bomb.x, bomb.y], [12, 10]);
  assert.equal(e.bombCharge, 0);
  until(copy, () => !restored.order);
  assert.deepEqual(copy.cellOf(restored), { x: 8, y: 10 });
});

test('0x41b250: a claimed planting site restarts approach without spending the bomb charge', () => {
  const s = game(),
    e = s.add(2, 0, 10, 10, { bombCharge: 100 * 65536 });
  e.order = { kind: 'plantBomb', phase: 'vacate', site: { x: 12, y: 10 }, origin: { x: 8, y: 10 } };
  e.goal = { x: 8, y: 10 };
  s.add(6, 0, 12, 10);
  assert.equal(s.bombDecision(e), true);
  assert.equal(e.order.phase, 'approach');
  assert.deepEqual(e.goal, { x: 12, y: 10 });
  assert.deepEqual(e.order.origin, { x: 8, y: 10 });
  assert.equal(e.bombCharge, 100 * 65536);
  assert.equal(
    s.entities.some(u => u.type === 63),
    false,
  );
});

test('teleport clears an active movement reservation and uses the air layer over ground occupants', () => {
  const s = game(),
    c = s.add(32, 0, 8, 8, { dir: 4, alt: 0 }),
    ground = s.add(6, 0, 20, 20);
  s.players[0].research = [111];
  c.energy = 300 * 65536;
  s.issue([c.id], 'move', { x: 16, y: 8 });
  until(s, () => c.next);
  const old = s.cellOf(c);
  assert.equal(s.teleport(c.id, { x: 20, y: 20 }), true);
  assert.deepEqual([c.x, c.y], [20, 20]);
  assert.equal(s.unitCells.has(s.cellKey(c, old.x, old.y)), false);
  assert.equal(s.unitCells.get(s.cellKey(c, 20, 20)), c.id);
  assert.equal(s.unitCells.get(s.cellKey(ground, 20, 20)), ground.id);
  assert.equal(c.mv, 0);
  assert.equal(c.pathStatus, 0);
  assert.equal(c.teleportTicks, 5);
  ticks(s, 18);
  assert.equal(c.teleportTicks, undefined);
  assert.deepEqual([c.x, c.y], [20, 20]);
});

test('Harass fires then withdraws and observes the native recovery timer before advancing again', () => {
  const s = game(),
    e = s.add(6, 0, 6, 10, { dir: 4 }),
    target = s.add(12, 1, 20, 10);
  s.refreshObstacles();
  s.issue([e.id], 'harass', { x: 18, y: 10 });
  until(s, () => e.order?.phase === 'withdraw');
  assert.equal(e.order.fired, true);
  assert.deepEqual(e.goal, { x: 6, y: 10 });
  until(s, () => e.order?.phase === 'recover');
  assert.equal(e.order.ticks, 50);
  assert.deepEqual([e.x, e.y], [6, 10]);
  const copy = game();
  copy.load(s.save());
  const restored = copy.entity(e.id);
  until(copy, () => restored.order.phase === 'advance', 200);
  assert.deepEqual(restored.goal, { x: 18, y: 10 });
  assert.equal(restored.order.fired, false);
  assert.ok(target.hp <= target.maxHp);
});

test('patrol swaps its saved endpoint after a blockage without drifting the return point', () => {
  const s = game(),
    e = s.add(6, 0, 10, 10, { dir: 4 });
  enclose(s, e);
  s.issue([e.id], 'patrol', { x: 20, y: 10 });
  until(s, () => e.pathStatus === 2);
  assert.equal(e.pathInterrupted, true);
  s.movementDecision(e);
  assert.deepEqual(e.goal, { x: 10, y: 10 });
  assert.deepEqual(e.order.origin, { x: 20, y: 10 });
});

test('attack reach uses the target occupant until its reservation becomes occupied', () => {
  const s = game(),
    shooter = s.add(6, 0, 10, 10),
    target = s.add(6, 1, 15, 10);
  const r = s.attackRange(shooter);
  target.x = 10 + r;
  target.y = 10;
  target.mv = 2;
  target.occ = { x: 10 + r, y: 10 };
  target.next = { x: 11 + r, y: 10 };
  assert.equal(s.targetInReach(shooter, target), true);
  target.occ = { ...target.next };
  assert.equal(s.targetInReach(shooter, target), false);
});

test('0x40b1a0: explicit attack follows a moving target and stops at weapon reach', () => {
  const s = game(),
    hunter = s.add(6, 0, 5, 10, { dir: 4 }),
    target = s.add(0, 1, 24, 10);
  s.issue([hunter.id], 'attack', target);
  ticks(s, 24);
  target.x = 24;
  target.y = 22;
  s.refreshUnitCells();
  s.syncTargeting(target);
  s.tick();
  assert.deepEqual(hunter.goal, { x: 24, y: 22 });
  until(s, () => !!hunter.fired);
  assert.ok(s.targetInReach(hunter, target));
  assert.ok(hunter.x !== target.x || hunter.y !== target.y);
});

test('explicit attacks measure range against blocking footprint cells', () => {
  const s = game(),
    e = s.add(6, 0, 10, 15, { dir: 4 }),
    b = s.add(12, 1, 16, 15);
  assert.equal(s.inRange(e, b, s.attackRange(e)), false);
  assert.equal(s.targetInReach(e, b), true);
  s.issue([e.id], 'attack', b);
  until(s, () => !!e.fired);
  assert.deepEqual([e.x, e.y], [10, 15]);
});

test('0x40b1a0/0x405700: a helper returns when the attacker leaves its original help radius', () => {
  const s = game(),
    e = s.add(6, 0, 10, 10),
    enemy = s.add(6, 1, 14, 10);
  s.callForHelp(e, enemy);
  assert.deepEqual(e.order.helpOrigin, { x: 10, y: 10 });
  enemy.x = 29;
  enemy.y = 29;
  s.refreshUnitCells();
  s.syncTargeting(enemy);
  s.tick();
  assert.notEqual(e.order?.kind, 'attack');
  until(s, () => !e.order && !e.mv);
  assert.deepEqual([e.x, e.y], [10, 10]);
});

test('0x40b1a0: a helper fights its nearby armed acquisition before chasing the distant attacker', () => {
  const s = game(),
    e = s.add(6, 0, 10, 10),
    attacker = s.add(6, 1, 17, 10),
    nearby = s.add(6, 1, 10, 12);
  attacker.order = nearby.order = { kind: 'hold' };
  s.callForHelp(e, attacker);
  assert.equal(e.order.targetId, attacker.id);
  until(s, () => !!e.fired);
  assert.deepEqual(s.cellOf(e), { x: 10, y: 10 });
  assert.equal(e.autoTarget.id, nearby.id);
  assert.ok(s.projectiles.some(p => p.sourceId === e.id && p.targetId === nearby.id));
  nearby.hp = 0;
  s.refreshObstacles();
  s.syncTargeting(nearby);
  until(s, () => e.pathStatus === 3);
  assert.deepEqual(e.goal, s.cellOf(attacker));
});

test('0x406aa0/0x40b1a0: escort help stays within the moving leader sight radius', () => {
  const s = game(),
    leader = s.add(7, 0, 14, 10),
    escort = s.add(6, 0, 10, 10),
    attacker = s.add(6, 1, 21, 10);
  s.issue([escort.id], 'escort', leader);
  s.callForHelp(leader, attacker);
  assert.equal(escort.order.kind, 'attack');
  assert.equal(escort.order.resume.kind, 'escort');
  assert.equal(s.inRange(escort, attacker, s.attackRange(escort) + s.helpRadius(escort)), false);
  leader.x = 8;
  s.refreshUnitCells();
  assert.equal(s.movementDecision(escort), false);
  assert.equal(s.orderDecision(escort), 3);
  assert.equal(escort.order.kind, 'attack', 'a curve only observes END');
  s.tick();
  assert.equal(escort.order.kind, 'escort');
  assert.equal(escort.order.targetId, leader.id);
  leader.x = 20;
  s.refreshUnitCells();
  s.callForHelp(leader, attacker);
  assert.equal(
    escort.order.kind,
    'escort',
    'an escort outside following radius cannot answer help',
  );
});

test('0x4cb170: flee uses path costs, excludes hazards and stationary units, and consumes search budget', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const s = game(),
      e = s.add(6, 0, 10, 10),
      blocker = s.add(6, 0, 12, 10);
    s.pathCosts = new Uint8Array(2048).fill(1);
    for (let x = 8; x <= 11; x++) for (let y = 8; y <= 12; y++) s.pathCosts[1024 + y * 32 + x] = 11;
    s.seed = seed;
    const cell = s.fleeCell(e);
    assert.ok(cell);
    assert.equal(s.pathCost(1, cell.x, cell.y), 1);
    assert.notDeepEqual(cell, { x: blocker.x, y: blocker.y });
    assert.ok(s.pathBudget > 0);
  }
});

test('Scatter cannot choose any destination when every reached cell is hazardous', () => {
  const s = game(),
    e = s.add(6, 0, 10, 10);
  s.pathCosts = new Uint8Array(2048).fill(11);
  assert.equal(s.fleeCell(e), null);
  assert.equal(s.flee(e), false);
});

test('0x4df110: fleeing restores an interrupted attack and its pursuit destination', () => {
  const s = game(),
    e = s.add(6, 0, 8, 8),
    target = s.add(0, 1, 25, 25);
  s.issue([e.id], 'attack', target);
  s.flee(e, { x: 8, y: 4 });
  until(s, () => e.order?.kind === 'attack');
  assert.equal(e.order.targetId, target.id);
  s.tick();
  assert.deepEqual(e.goal, s.cellOf(target));
  assert.ok(e.path.length);
});

test('0x417d40: escort stays within radius 4 and resumes when its leader moves', () => {
  const s = game(),
    e = s.add(6, 0, 10, 10),
    leader = s.add(6, 0, 13, 10);
  s.issue([e.id], 'escort', leader);
  ticks(s, 6);
  assert.deepEqual([e.x, e.y], [10, 10]);
  leader.x = 23;
  s.refreshUnitCells();
  s.syncTargeting(leader);
  until(s, () => e.x > 12);
  assert.deepEqual(e.goal, s.cellOf(leader));
});

test('neutral mobile creatures occupy the unit layer, never permanent building footprints', () => {
  const s = game(),
    wild = s.add(50, 8, 10, 10);
  s.refreshObstacles();
  assert.equal(s.obstacles[10 * 32 + 10], 0);
  assert.equal(s.unitCells.get(10 * 32 + 10), wild.id);
  wild.x = 11;
  s.refreshUnitCells();
  assert.equal(s.liveBlocked(1, 10, 10), false);
  assert.equal(s.liveBlocked(1, 11, 10), true);
});

test('0x52b950: native RNG vectors and zero bound (no advance)', () => {
  const s = game();
  s.seed = 1;
  assert.equal(s.random(0), 0);
  assert.equal(s.seed, 1);
  let state = 1n;
  for (let i = 0; i < 100; i++) {
    state = (state * 16307n) % 2147483647n;
    assert.equal(s.random(50), Number(state % 50n));
    assert.equal(s.seed, Number(state));
  }
});

test('0x4d8290: half turns follow native tie direction and aligned parts retain their turn counter', () => {
  const s = game(),
    e = s.add(6, 0, 10, 10, { dir: 12, wantDir: 4, turnWait: 1 });
  s.turnPart(e, 'dir', 'wantDir', 'turnWait', 0);
  assert.equal(e.dir, 13);
  Object.assign(e, { dir: 4, wantDir: 12, turnWait: 1 });
  s.turnPart(e, 'dir', 'wantDir', 'turnWait', 0);
  assert.equal(e.dir, 3);
  Object.assign(e, { wantDir: 3, turnWait: 1 });
  s.turnPart(e, 'dir', 'wantDir', 'turnWait', 0);
  assert.equal(e.turnWait, 1);
  e.wantDir = 4;
  s.turnPart(e, 'dir', 'wantDir', 'turnWait', 0);
  assert.equal(e.dir, 4);
});

test('0x4c7930: even one unit of ore selects the slower Gatherer/Marauder curve row', () => {
  for (const type of [1, 31]) {
    const s = game(),
      empty = s.add(type, 0, 8, 8, { dir: 4 }),
      loaded = s.add(type, 0, 8, 12, { dir: 4, cargo: 1 });
    s.issue([empty.id], 'move', { x: 12, y: 8 });
    s.issue([loaded.id], 'move', { x: 12, y: 12 });
    until(s, () => loaded.mv === 2 && empty.mv >= 2);
    assert.equal(empty.row - loaded.row, 1);
    until(s, () => !empty.order);
    assert.equal(loaded.order.kind, 'move');
    until(s, () => !loaded.order);
  }
});

test('0x4d1870/0x4d2d60: units retreat to creation cells; factories default to their exit', () => {
  const s = game(),
    e = s.add(6, 0, 8, 8),
    f = s.add(13, 0, 20, 20);
  e.x = 14;
  s.refreshUnitCells();
  s.retreat([e.id]);
  assert.deepEqual(e.goal, { x: 8, y: 8 });
  f.queue = [{ type: 6, progress: 1 }];
  s.manufacture(f, s.type(f), s.players[0]);
  const produced = s.entities.at(-1);
  assert.deepEqual(produced.retreatPoint, { x: 19, y: 21 });
  s.retreat([produced.id]);
  assert.deepEqual(produced.goal, { x: 19, y: 21 });
});

test('0x40d140/0x4e0900: a factory stores a route reference and queues attack-move at production', () => {
  const s = game(),
    f = s.add(13, 0, 8, 8);
  s.appendRoutePoint(2, 15, 8);
  s.appendRoutePoint(2, 20, 8);
  assert.equal(s.issueRoute([f.id], 'rally', 2, true), 1);
  assert.equal(f.rally.routeFlags, 130);
  f.queue = [{ type: 6, progress: 1 }];
  s.manufacture(f, s.type(f), s.players[0]);
  const u = s.entities.at(-1);
  assert.equal(u.order, null);
  assert.equal(u.pending[0].kind, 'attackMove');
  assert.equal(u.pending[0].routeFlags, 130);
  s.tick();
  assert.equal(u.order.kind, 'attackMove');
  assert.equal(u.order.routeIndex, 1);
  assert.deepEqual(u.goal, { x: 20, y: 8 });
  until(s, () => !u.order && !s.stepping(u));
  assert.deepEqual(s.cellOf(u), { x: 15, y: 8 });
});

test('queued rally generations expire during takeoff; facility exits prepend rally before saved commands', () => {
  const s = game(),
    f = s.add(14, 0, 8, 8);
  s.appendRoutePoint(0, 20, 20);
  s.issueRoute([f.id], 'move', 0);
  f.queue = [{ type: 9, progress: 1 }];
  s.manufacture(f, s.type(f), s.players[0]);
  const u = s.entities.at(-1),
    start = s.cellOf(u);
  s.clearRoute(0);
  s.appendRoutePoint(0, 25, 25);
  until(s, () => !u.takingOff && !u.order && !u.pending.length);
  assert.deepEqual(s.cellOf(u), start);
  const repair = s.add(45, 0, 20, 20),
    v = s.add(26, 0, 20, 20, { carriedBy: repair.id });
  v.pending = [{ kind: 'move', x: 5, y: 5, waitForIdle: true }];
  repair.repairSlots = [v.id];
  repair.rally = { x: 25, y: 20 };
  s.releaseRepair(repair, v.id);
  assert.deepEqual(
    v.pending.map(p => p.kind),
    ['attackMove', 'move'],
  );
  assert.equal(v.order, null);
});

test('0x405700: stationary acquisition enters fighting state before the first shot', () => {
  for (const [targetType, status] of [
    [6, 1],
    [12, 4],
  ]) {
    const s = game(),
      a = s.add(6, 0, 10, 10),
      b = s.add(targetType, 1, 12, 10);
    s.aimed(a, b, s.weapons(a, b)[0], false);
    a.dir1 = a.wantDir1;
    s.tick();
    assert.equal(a.pathStatus, status);
    assert.equal(a.fired, undefined);
    s.tick();
    assert.equal(a.fired.tick, 2);
  }
});

test('0x415270: a moving victim calls helpers without replacing its own move', () => {
  const s = game(),
    victim = s.add(6, 0, 10, 10),
    helper = s.add(6, 0, 10, 12),
    enemy = s.add(6, 1, 16, 10);
  s.issue([victim.id], 'move', { x: 4, y: 10 });
  s.tick();
  assert.equal(victim.pathStatus, 3);
  s.applyDamage(victim, 20, enemy.owner, enemy.id);
  assert.equal(victim.order.kind, 'move');
  assert.equal(helper.order.kind, 'attack');
  assert.equal(helper.order.targetId, enemy.id);
});

test('0x4fcd60: aircraft repair exit checks its air slot and the ground dock two rows south', () => {
  const s = game(),
    aircraft = s.add(9, 0, 10, 10),
    blocker = s.add(6, 0, 15, 17);
  assert.deepEqual(s.aircraftExit(aircraft, 15, 15), { x: 14, y: 14 });
  blocker.hp = 0;
  s.refreshUnitCells();
  assert.deepEqual(s.aircraftExit(aircraft, 15, 15), { x: 15, y: 15 });
});

test('0x4edfc0/0x4ee180: repairs remove occupancy, pause without power, preserve fractions and charge cumulative HP cost', () => {
  const s = game(),
    f = s.add(45, 0, 15, 15),
    u = s.add(26, 0, 14, 14, { hp: 1 });
  s.sendToFacility([u.id], f.id, 'repairUnit');
  assert.equal(s.facilityArrival(u), true);
  assert.equal(u.carriedBy, f.id);
  assert.deepEqual(f.repairSlots, [u.id]);
  assert.equal(s.occupants.has(14 * 32 + 14), false);
  assert.equal(s.unitCells.has(14 * 32 + 14), false);
  assert.equal(s.slots()[14 * 32 + 14], 0);
  f.power = 0;
  s.serviceVisitors(f, s.players[0]);
  assert.equal(u.hp, 1);
  f.power = 256;
  const credits = s.players[0].credits,
    fullCost = (s.type(u).cost * 12) >> 4;
  s.serviceVisitors(f, s.players[0]);
  const copy = game();
  copy.load(s.save());
  const restored = copy.entity(u.id),
    facility = copy.entity(f.id);
  facility.power = 256;
  while (u.repairFacility) {
    s.serviceVisitors(f, s.players[0]);
    copy.serviceVisitors(facility, copy.players[0]);
    assert.deepEqual(
      [restored.hp, restored.repairCarry, copy.players[0].credits],
      [u.hp, u.repairCarry, s.players[0].credits],
    );
  }
  assert.deepEqual(copy.cellOf(restored), s.cellOf(u));
  assert.equal(u.hp, u.maxHp);
  assert.equal(credits - s.players[0].credits, fullCost - Math.trunc(fullCost / u.maxHp));
  assert.equal(u.repairCarry, 0);
  assert.equal(restored.carriedBy, undefined);
  assert.deepEqual(f.repairSlots, []);
  assert.equal(s.occupants.get(s.cellKey(u, u.x, u.y)), u.id);
});

test('0x407860/0x4ee8f0 order 0x48: cancelling a repair slot sends that unit out unrepaired', () => {
  const s = game(),
    f = s.add(45, 0, 15, 15),
    a = s.add(26, 0, 14, 14, { hp: 1 }),
    b = s.add(26, 0, 16, 14, { hp: 1 });
  s.sendToFacility([a.id, b.id], f.id, 'repairUnit');
  s.facilityArrival(a);
  s.facilityArrival(b);
  s.cancelRepair(f.id, 5);
  s.cancelRepair(f.id, 0, 1);
  assert.deepEqual(f.repairSlots, [a.id, b.id]);
  s.cancelRepair(f.id, 0);
  assert.deepEqual(f.repairSlots, [b.id]);
  assert.equal(a.carriedBy, undefined);
  assert.equal(a.hp, 1);
  assert.equal(s.occupants.get(s.cellKey(a, a.x, a.y)), a.id);
});

test('0x403c50/0x4ee8f0: facility destruction releases its six repair slots with native exit placement', () => {
  const s = game(),
    f = s.add(45, 0, 15, 15),
    admitted = [];
  for (let i = 0; i < 6; i++) {
    const u = s.add(i % 2 ? 33 : 26, 0, 14, 14, { hp: 1, alt: 0 });
    s.sendToFacility([u.id], f.id, 'repairUnit');
    s.facilityArrival(u);
    admitted.push(u);
  }
  const waiting = s.add(26, 0, 14, 14, { hp: 1 });
  assert.notEqual(s.sendToFacility([waiting.id], f.id, 'repairUnit'), true);
  assert.equal(f.repairSlots.length, 6);
  f.hp = 0;
  s.refreshObstacles();
  s.onDeath(f);
  assert.deepEqual(f.repairSlots, []);
  for (const u of admitted) {
    assert.equal(u.hp, 1);
    assert.equal(u.carriedBy, undefined);
    assert.equal(u.repairFacility, undefined);
    assert.equal(s.occupants.get(s.cellKey(u, u.x, u.y)), u.id);
    assert.equal(u.alt, s.airborne(u) ? 48 : 0);
  }
});

test('0x4f1c30: projectile golden trajectory retains line error and spends whole pixel steps', () => {
  const t = types.find(t => t.id === 0x42).projectile,
    p = {
      mx: 500,
      my: 500,
      gx: 609,
      gy: 551,
      pixelX: 500 - (t.hitW >> 1),
      pixelY: 500 - (t.hitH >> 1),
      travelled: 0,
    };
  projectileLine(p);
  const frames = [];
  for (let i = 0; i < 7; i++) {
    const hit = advanceProjectile(p, 24, t.hitW, t.hitH);
    frames.push([+hit, p.mx, p.my, p.line.error, p.travelled]);
  }
  // Also executed against the recovered binary by verify-movement-native.mjs.
  assert.deepEqual(frames, [
    [0, 517, 508, -17, 25],
    [0, 534, 516, -27, 50],
    [0, 551, 524, -37, 75],
    [0, 568, 532, -47, 100],
    [0, 585, 540, -57, 125],
    [0, 602, 548, -67, 150],
    [1, 606, 550, -95, 156],
  ]);
});

test('ordinary weapon flight uses the native aim point and survives save/load mid-flight', () => {
  const s = game(),
    a = s.add(6, 0, 10, 10),
    b = s.add(6, 1, 14, 10),
    weapon = s.weapons(a, b)[0];
  s.aimed(a, b, weapon, false);
  a.dir1 = a.wantDir1;
  assert.ok(s.aimed(a, b, weapon, false));
  s.shoot(a, b, weapon);
  assert.equal(s.projectiles[0].gx, a.aimPoint.px);
  assert.equal(s.projectiles[0].gy, a.aimPoint.py);
  s.moveProjectiles();
  const copy = game();
  copy.load(s.save());
  for (let i = 0; i < 50 && s.projectiles.length; i++) {
    s.moveProjectiles();
    copy.moveProjectiles();
    assert.deepEqual(copy.projectiles, s.projectiles);
  }
  assert.equal(s.projectiles.length, 0);
  assert.equal(copy.entity(b.id).hp, b.hp);
  assert.ok(b.hp < b.maxHp);
});

test('0x41aec0: Explore waits for search budget and chooses a reachable region', () => {
  const s = game(),
    e = s.add(2, 0, 8, 8);
  for (let y = 1; y < 31; y++) s.terrain[y * 32 + 16] = 1;
  s.initStaticDirections();
  s.issue([e.id], 'explore', e);
  s.pathBudget = 3000;
  assert.equal(s.exploreDecision(e), false);
  assert.equal(e.order.kind, 'explore');
  s.pathBudget = 0;
  assert.equal(s.exploreDecision(e), true);
  assert.ok(e.goal.x < 16);
  assert.notEqual(s.pf().dist[e.goal.x * 256 + e.goal.y], 0xffff);
  until(s, () => e.x !== 8 || e.y !== 8);
  assert.equal(e.order.kind, 'explore');
});

test('work-cell movement responds to a new reservation before the economy tick', () => {
  const s = game(),
    worker = s.add(0, 0, 5, 5),
    building = s.add(12, 0, 15, 15);
  building.hp--;
  s.issue([worker.id], 'repair', building);
  assert.equal(s.movementDecision(worker), true);
  const first = { ...worker.goal };
  s.add(6, 0, first.x, first.y);
  assert.equal(s.movementDecision(worker), true);
  assert.notDeepEqual(worker.goal, first);
  assert.equal(s.tickCount, 0);
});

test('movement requires original MOVE curves; absent assets do not substitute synthetic paths', () => {
  const s = game();
  s.moveData = null;
  assert.throws(() => s.moveTables(), /Original MOVE data is required/);
  s.rangeMask = null;
  assert.throws(
    () => s.inRange({ x: 0, y: 0 }, { x: 1, y: 0 }, 1),
    /Original GUARD_MSK data is required/,
  );
});

test('0x419a60/0x419e10: the raw dock precedes map clamping and passengers WAIT at arrival', () => {
  const s = game(),
    c = s.add(8, 0, 10, 1, { alt: 0 }),
    u = s.add(0, 0, 10, 1);
  s.pickUp(c.id, u.id);
  s.loadUnits(c.id, [u.id]);
  assert.equal(s.orderDecision(c), 1);
  assert.deepEqual(c.goal, { x: 10, y: 1 });
  assert.equal(c.order.phase, 'approach');
  u.y = 3;
  s.refreshUnitCells();
  assert.equal(s.orderDecision(u), 1);
  assert.equal(s.orderDecision(c), 0);
  u.hp = 0;
  assert.equal(s.orderDecision(c), 3);
});

test('0x419a60: the previous destination controls reciprocal boarding and disabled carriers keep their order', () => {
  const s = game(),
    c = s.add(8, 0, 10, 10, { alt: 0 }),
    u = s.add(0, 0, 20, 20);
  s.pickUp(c.id, u.id);
  s.pathTo(c, { x: 10, y: 10 });
  assert.equal(s.orderDecision(c), 2);
  assert.equal(
    u.order.kind,
    'board',
    'the old goal is in sight even though the new dock is distant',
  );
  s.stopOrder(c);
  c.ordersEnabled = false;
  s.loadUnits(c.id, [u.id]);
  s.orderDecision(u);
  assert.equal(c.order, null);
  c.ordersEnabled = true;
  s.orderDecision(u);
  assert.equal(c.order.kind, 'pickup');
});

test('0x41a270: dominated Twisters use their original owner’s docking research', () => {
  const s = game(),
    c = s.add(32, 0, 10, 10, { alt: 0, originalOwner: 1 }),
    u = s.add(26, 0, 11, 12);
  s.initResearch(researchRecords);
  s.players[0].research.push(110);
  s.pickUp(c.id, u.id);
  assert.equal(s.orderDecision(c), 2);
  s.players[1].research.push(110);
  assert.equal(s.orderDecision(c), 0);
});

test('0x40c550: Stop cancels the matching transport approach while preserving its reserved destination', () => {
  const s = game(),
    c = s.add(8, 0, 10, 10, { alt: 0 }),
    u = s.add(0, 0, 20, 20);
  s.pickUp(c.id, u.id);
  s.loadUnits(c.id, [u.id]);
  Object.assign(c, { pathStatus: 3, mv: 2, next: { x: 11, y: 10 }, occ: { x: 10, y: 10 } });
  s.issue([u.id], 'stop');
  assert.equal(c.order, null);
  assert.deepEqual(c.goal, { x: 11, y: 10 });
  assert.equal(c.pathStatus, 3);
  assert.equal(u.order, null);
});

test('0x407780: public transport commands defer during takeoff and loading', () => {
  const s = game(),
    c = s.add(8, 0, 10, 10),
    u = s.add(0, 0, 10, 12);
  s.pickUp(c.id, u.id);
  assert.equal(c.order, null);
  assert.equal(c.pending[0].kind, 'pickup');
  until(s, () => c.order?.phase === 'lower');
  const second = s.add(0, 0, 18, 18);
  s.pickUp(c.id, second.id);
  assert.equal(c.order.targetId, u.id);
  assert.equal(c.pending[0].id, second.id);
  until(s, () => c.order?.targetId === second.id);
  assert.equal(u.carriedBy, c.id);
  assert.equal(c.alt, 0);
});

test('0x405700: boarding WAIT allows stationary combat while the carrier cannot load', () => {
  const s = game(),
    c = s.add(8, 0, 10, 10, { alt: 0, paralysis: 100 }),
    u = s.add(6, 0, 10, 12),
    enemy = s.add(6, 1, 12, 12, { paralysis: 100 });
  s.loadUnits(c.id, [u.id]);
  u.dir = u.wantDir = u.dir1 = u.wantDir1 = 4;
  s.syncTargeting(u);
  u.autoTarget = enemy;
  s.movementStatus(u, 1);
  s.tick();
  assert.equal(u.order.kind, 'board');
  assert.ok(u.cooldowns.some(Boolean), 'the arrived passenger can return fire');
  assert.equal(u.carriedBy, undefined);
});

test('0x405700/0x4e6bf0: pickup actions wait until the carrier’s movement tick has finished', () => {
  const s = game(),
    c = s.add(8, 0, 10, 10, { alt: 0 }),
    u = s.add(0, 0, 10, 12);
  s.pickUp(c.id, u.id);
  s.loadUnits(c.id, [u.id]);
  s.movementStatus(c, 3);
  s.tick();
  assert.equal(c.order.phase, 'approach');
  assert.equal(c.pathStatus, 0);
  s.tick();
  assert.equal(c.order.phase, 'lower');
});

test('0x4e7460: Twister loading retains passenger pixels and completes on the next decision', () => {
  const s = game(),
    c = s.add(32, 0, 10, 10, { alt: 0 }),
    u = s.add(26, 0, 10, 12);
  s.pickUp(c.id, u.id);
  s.tick();
  assert.equal(c.order.phase, 'loaded');
  assert.equal(c.order.targetId, null);
  assert.equal(u.carriedBy, c.id);
  assert.deepEqual([u.x, u.y], [10, 12]);
  assert.deepEqual(s.occupiedCell(u), { x: 10, y: 10 });
  assert.equal(u.mv, 0);
  const copy = game();
  copy.load(s.save());
  assert.deepEqual(copy.occupiedCell(copy.entity(u.id)), { x: 10, y: 10 });
  copy.tick();
  assert.equal(copy.entity(c.id).order, null);
});

test('0x40d140/0x44d8d0: unload clicks use ground coordinates and cargo clicks queue selected passengers', () => {
  const s = game(),
    c = s.add(32, 0, 10, 10, { alt: 0 }),
    a = s.add(0, 0, 10, 12),
    b = s.add(0, 0, 11, 12);
  s.storePassenger(c, a);
  s.storePassenger(c, b);
  s.unloadAt(c.id, { x: 20, y: 18 });
  assert.deepEqual(c.goal, { x: 20, y: 16 });
  s.issue([c.id], 'stop');
  s.unloadPassenger(c.id, b.id);
  assert.equal(c.order.targetId, b.id);
  assert.deepEqual(c.goal, { x: 10, y: 10 });
  s.unloadPassenger(c.id, a.id);
  assert.equal(c.order.targetId, b.id);
  assert.equal(c.pending[0].id, a.id);
  assert.equal(c.pending[0].waitForIdle, true);
  s.tick();
  assert.equal(b.carriedBy, undefined);
  assert.equal(a.carriedBy, c.id);
  assert.deepEqual(c.passengers, [a.id]);
  until(s, () => !a.carriedBy);
  assert.notDeepEqual([a.x, a.y], [b.x, b.y]);
});

test('0x4e6bf0: interrupted pickup finishes its four-pixel ascent and zero-altitude transition', () => {
  const s = game(),
    c = s.add(8, 0, 10, 10, { alt: 0 }),
    u = s.add(0, 0, 10, 12);
  s.pickUp(c.id, u.id);
  until(s, () => c.alt === 12);
  u.hp = 0;
  s.tick();
  assert.equal(c.order.phase, 'rise');
  assert.equal(c.alt, 12, 'interruption changes phase without ascending on the same tick');
  for (const altitude of [8, 4, 0]) {
    s.tick();
    assert.equal(c.alt, altitude);
    assert.equal(c.order.phase, 'rise');
  }
  s.tick();
  assert.equal(c.order.phase, 'approach');
  s.tick();
  assert.equal(c.order, null);
});

test('0x4e6bf0: a moving passenger interrupts descent without being carried', () => {
  const s = game(),
    c = s.add(8, 0, 10, 10, { alt: 12 }),
    u = s.add(0, 0, 10, 12);
  c.order = { kind: 'pickup', targetId: u.id, phase: 'lower' };
  u.pathStatus = 3;
  assert.equal(s.transportTick(c), true);
  assert.equal(c.order.phase, 'rise');
  assert.equal(c.alt, 12);
  assert.equal(u.carriedBy, undefined);
});

test('0x43bb00–0x43bba0: route capacity, generation rollover and live edits', () => {
  const s = game();
  for (let i = 0; i < 99; i++) assert.equal(s.appendRoutePoint(11, i, 2), true);
  assert.equal(s.appendRoutePoint(11, 100, 2), false);
  s.removeRoutePoint(11);
  assert.equal(s.routeList(0, 11).generation, 0);
  s.clearRoute(11);
  assert.equal(s.routeList(0, 11).generation, 1);
  s.clearRoute(11);
  assert.equal(
    s.routeList(0, 11).generation,
    1,
    'clearing an empty list does not invalidate twice',
  );
  for (let i = 0; i < 7; i++) {
    s.appendRoutePoint(11, 4, 4);
    s.removeRoutePoint(11);
  }
  assert.equal(s.routeList(0, 11).generation, 0);
  assert.equal(s.routeList(0, 12), null);
});

test('0x417ca0: finite route follows each point and completes in either direction', () => {
  for (const reverse of [false, true]) {
    const s = game(),
      e = s.add(2, 0, 8, 8);
    for (const [x, y] of [
      [10, 8],
      [10, 12],
      [14, 12],
    ])
      s.appendRoutePoint(0, x, y);
    assert.equal(s.issueRoute([e.id], 'move', 0, reverse), 1);
    assert.deepEqual(e.goal, reverse ? { x: 14, y: 12 } : { x: 10, y: 8 });
    const seen = new Set();
    for (let i = 0; i < 1000 && e.order; i++) {
      seen.add(e.order.routeIndex);
      s.tick();
    }
    assert.equal(e.order, null);
    assert.deepEqual(s.occupiedCell(e), reverse ? { x: 10, y: 8 } : { x: 14, y: 12 });
    assert.deepEqual([...seen].sort(), [0, 1, 2]);
  }
});

test('route reflection and loops persist their position across save/load', () => {
  for (const mode of [1, 2]) {
    const s = game(),
      e = s.add(2, 0, 8, 8);
    for (const [x, y] of [
      [10, 8],
      [10, 12],
      [14, 12],
    ])
      s.appendRoutePoint(0, x, y);
    s.setRouteMode(0, mode);
    s.issueRoute([e.id], 'move', 0);
    until(s, () => e.order.routeIndex === 2);
    const copy = game();
    copy.load(s.save());
    assert.deepEqual(copy.routes, s.routes);
    until(copy, () => copy.entity(e.id).order.routeIndex !== 2);
    const o = copy.entity(e.id).order;
    assert.equal(o.routeIndex, mode === 1 ? 1 : 0);
    assert.equal(!!(o.routeFlags & 128), mode === 1);
  }
});

test('route replacement invalidates queued commands; Patrol stops on duplicate points', () => {
  const s = game(),
    e = s.add(2, 0, 8, 8);
  s.appendRoutePoint(0, 10, 8);
  s.issue([e.id], 'move', { x: 9, y: 8 });
  s.issueRoute([e.id], 'move', 0, false, 0, true);
  s.clearRoute(0);
  s.appendRoutePoint(0, 20, 20);
  until(s, () => !e.order && !e.pending.length);
  assert.deepEqual(s.occupiedCell(e), { x: 9, y: 8 });
  s.appendRoutePoint(0, 20, 20);
  s.issueRoute([e.id], 'patrol', 0);
  until(s, () => !e.order && !s.stepping(e));
  assert.deepEqual(s.occupiedCell(e), { x: 20, y: 20 });
});

test('0x41ad50/0x4dea80: Harass walks the entire route before reversing', () => {
  const s = game(),
    e = s.add(2, 0, 8, 8);
  for (const [x, y] of [
    [10, 8],
    [10, 12],
    [14, 12],
  ])
    s.appendRoutePoint(0, x, y);
  s.issueRoute([e.id], 'harass', 0);
  until(s, () => e.order.phase === 'engage');
  assert.deepEqual(s.occupiedCell(e), { x: 14, y: 12 });
  assert.equal(e.order.routeIndex, 2);
  until(s, () => e.order.phase === 'recover');
  assert.deepEqual(s.occupiedCell(e), { x: 10, y: 8 });
  assert.equal(e.order.routeIndex, 0);
  assert.ok(e.order.routeFlags & 128);
  until(s, () => e.order.phase === 'advance');
  assert.equal(e.order.routeIndex, 1);
  assert.equal(e.order.routeFlags & 128, 0);
});

test('0x415270: idle unarmed workers and aircraft flee hostile damage without a compatible weapon', () => {
  for (const type of [0, 1, 25, 31, 9]) {
    const s = game(),
      u = s.add(type, 0, 10, 10, { alt: 0 }),
      attacker = s.add(6, 1, 20, 10);
    s.applyDamage(u, 1, 1, attacker.id);
    assert.equal(u.order?.kind, 'flee', `type ${type} responds to hostile damage`);
    assert.equal(u.order.resume, null);
    assert.notDeepEqual(u.goal, { x: 10, y: 10 });
  }
});

test('0x415270: an unarmed victim calls armed helpers; moving victims flee; Hold and takeoff suppress fleeing', () => {
  const s = game(),
    worker = s.add(0, 0, 10, 10),
    helper = s.add(6, 0, 11, 10),
    attacker = s.add(6, 1, 16, 10);
  s.applyDamage(worker, 1, 1, attacker.id);
  assert.equal(helper.order?.kind, 'attack');
  assert.equal(helper.order.targetId, attacker.id);
  for (const kind of ['move', 'hold']) {
    const u = s.add(0, 0, 8, 8);
    s.issue([u.id], kind, { x: 5, y: 5 });
    s.applyDamage(u, 1, 1, attacker.id);
    assert.equal(u.order.kind, kind === 'move' ? 'flee' : kind);
    if (kind === 'move') assert.equal(u.order.resume, null);
  }
  const aircraft = s.add(9, 0, 8, 8);
  s.applyDamage(aircraft, 1, 1, attacker.id);
  assert.equal(aircraft.order, null);
});

test('0x415270/0x401000: automatic retreat rearms only at twice its threshold, capped by max HP', () => {
  for (const threshold of [30, 60]) {
    const s = game(),
      e = s.add(6, 0, 10, 10);
    e.options = { retreat: threshold, point: { x: 5, y: 5 } };
    const hp = Math.floor((e.maxHp * threshold) / 100),
      reset = Math.min(e.maxHp, hp * 2);
    e.hp = hp - 1;
    s.checkRetreat(e);
    assert.equal(e.retreating, true);
    assert.deepEqual(e.goal, { x: 5, y: 5 });
    s.issue([e.id], 'move', { x: 20, y: 20 });
    e.hp = reset - 1;
    s.resetRetreat(e);
    e.hp = hp - 1;
    s.checkRetreat(e);
    assert.deepEqual(e.goal, { x: 20, y: 20 }, 'partial recovery cannot retrigger retreat');
    e.hp = reset;
    s.resetRetreat(e);
    assert.equal(e.retreating, false);
    e.hp = hp - 1;
    s.checkRetreat(e);
    assert.deepEqual(e.goal, { x: 5, y: 5 });
    s.issue([e.id], 'hold');
    e.retreating = false;
    s.checkRetreat(e);
    assert.equal(e.order.kind, 'hold', 'order 7 suppresses automatic retreat');
  }
});

test('0x40d000: unavailable towers and defeated owners have no enabled weapons for acquisition or help', () => {
  const s = game(),
    e = s.add(6, 0, 10, 10),
    tower = s.add(18, 1, 12, 10);
  assert.ok(s.weapons(tower, e).length);
  tower.progress = 0.5;
  assert.equal(s.weapons(tower, e).length, 0);
  tower.progress = 1;
  tower.demolishing = true;
  assert.equal(s.weapons(tower, e).length, 0);
  tower.demolishing = false;
  s.players[1].defeated = true;
  assert.equal(s.weapons(tower, e).length, 0);
});

test('save rejects malformed route lists before changing live state', () => {
  const s = game();
  s.add(2, 0, 8, 8);
  s.appendRoutePoint(0, 10, 10);
  const before = s.save();
  for (const change of [
    r => (r.generation = 8),
    r => (r.points[0].x = -1),
    r => (r.points = Array(100).fill({ x: 1, y: 1 })),
  ]) {
    const value = JSON.parse(before);
    change(value.routes[0][0]);
    assert.throws(() => s.load(value), /Invalid save routes/);
    assert.equal(s.save(), before);
  }
});

test('legacy version-2 repair admissions migrate to removed occupants and release normally', () => {
  const s = game(),
    f = s.add(45, 0, 16, 16),
    u = s.add(26, 0, 15, 18);
  u.hp -= 10;
  u.repairFacility = f.id;
  u.order = { kind: 'repairUnit', targetId: f.id };
  const old = JSON.parse(s.save());
  for (const e of old.entities) {
    delete e.ordersEnabled;
    delete e.takingOff;
  }
  const copy = game();
  copy.load(old);
  const repaired = copy.entity(u.id),
    facility = copy.entity(f.id);
  assert.equal(repaired.carriedBy, f.id);
  assert.deepEqual(facility.repairSlots, [u.id]);
  assert.equal([...copy.occupants.values()].includes(u.id), false);
  assert.equal(copy.slots().includes(u.id), false);
  copy.releaseRepair(facility, u.id);
  assert.equal(repaired.carriedBy, undefined);
  assert.equal(repaired.ordersEnabled, true);
  assert.equal(repaired.hp, u.hp);
});

test('legacy stale repair markers do not remove visitors whose orders already ended', () => {
  for (const deadFacility of [false, true]) {
    const s = game(), f = s.add(45, 0, 16, 16), u = s.add(26, 0, 15, 18);
    u.repairFacility = f.id;
    u.order = deadFacility ? { kind: 'repairUnit', targetId: f.id } : null;
    if (deadFacility) f.hp = 0;
    const copy = game();
    copy.load(s.save());
    const restored = copy.entity(u.id);
    assert.equal(restored.repairFacility, undefined);
    assert.equal(restored.carriedBy, undefined);
    assert.equal(copy.watching(restored), true);
    assert.equal(copy.occupants.get(18 * 32 + 15), restored.id);
  }
});

test('0x402730: takeoff reenables damage reactions on the following zero-altitude tick', () => {
  const s = game(),
    e = s.add(9, 0, 10, 10);
  until(s, () => e.alt === 0);
  assert.equal(e.takingOff, true);
  assert.equal(e.ordersEnabled, false);
  const copy = game();
  copy.load(s.save());
  copy.tick();
  assert.equal(copy.entity(e.id).takingOff, false);
  assert.equal(copy.entity(e.id).ordersEnabled, true);
});

test('0x407780/0x4d0be0: commands wait through loading and replace the queue without aborting ascent', () => {
  const s = game(),
    c = s.add(8, 0, 10, 10, { alt: 0 }),
    u = s.add(0, 0, 10, 12);
  s.pickUp(c.id, u.id);
  until(s, () => c.order.phase === 'lower');
  s.issue([c.id], 'move', { x: 20, y: 20 });
  assert.equal(c.order.kind, 'pickup');
  assert.equal(c.pending.length, 1);
  s.issue([c.id], 'move', { x: 6, y: 6 });
  assert.equal(c.pending.length, 1);
  s.issue([c.id], 'move', { x: 15, y: 6 }, 0, false, true);
  assert.equal(c.pending.length, 2);
  until(s, () => c.order?.kind === 'move');
  assert.equal(c.alt, 0);
  assert.equal(c.ordersEnabled, true);
  assert.equal(u.carriedBy, c.id);
  assert.deepEqual(c.goal, { x: 6, y: 6 });
  assert.equal(c.pending.length, 1);
  until(s, () => c.goal.x === 15);
  until(s, () => !c.order);
  assert.deepEqual(s.occupiedCell(c), { x: 15, y: 6 });
});

test('0x444090 / 0x4c2ce0: route UI respects endpoint masks, priority and editor exclusions', () => {
  const s = game();
  for (const [x, y] of [
    [10, 10],
    [12, 12],
    [14, 10],
  ])
    s.appendRoutePoint(0, x, y);
  for (const [x, y] of [
    [10, 10],
    [16, 10],
  ])
    s.appendRoutePoint(1, x, y);
  const point = { x: 10 * 48 + 24, y: 10 * 24 + 12 };
  assert.deepEqual(routeEndpoint(s, point), { slot: 0, reverse: false });
  assert.deepEqual(routeEndpoint(s, { x: 14 * 48 + 24, y: point.y }), { slot: 0, reverse: true });
  assert.equal(routeEndpoint(s, { x: 12 * 48 + 24, y: 12 * 24 + 12 }), null);
  assert.equal(routeEndpoint(s, point, { action: 'repair' }), null);
  assert.equal(routeEndpoint(s, point, { shown: false }), null);
  assert.deepEqual(routeEndpoint(s, point, { editing: 0 }), { slot: 1, reverse: false });
  assert.equal(routeEndpoint(s, { x: 10 * 48 + 1, y: 10 * 24 + 1 }), null);
  assert.deepEqual(routeEndpoint(s, { x: 10 * 48 + 1, y: 10 * 24 + 1 }, { editing: 0 }), {
    slot: 1,
    reverse: false,
  });
  assert.equal(routePreview(s, 0, point), null);
  assert.equal(routePreview(s, 0, { x: 12 * 48 + 24, y: 12 * 24 + 12 }), null);
  assert.deepEqual(routePreview(s, 0, { x: 18 * 48 + 47, y: 18 * 24 + 23 }), { x: 18, y: 18 });
  assert.equal(routePreview(s, 0, point, { slot: 1 }), null);
  assert.equal(routePreview(s, 0, { x: -1, y: 0 }), null);
  while (s.routeList(0, 0).points.length < 99) s.appendRoutePoint(0, 20, 20);
  assert.equal(routePreview(s, 0, { x: 18 * 48, y: 18 * 24 }), null);
});

test('0x41ae60: retreat traverses each route mode once and rejects a stale reference', () => {
  for (const mode of [0, 1, 2])
    for (const reverse of [false, true]) {
      const s = game(),
        u = s.add(6, 0, 10, 10, { dir: 4 });
      for (const [x, y] of [
        [12, 10],
        [14, 12],
        [16, 10],
      ])
        s.appendRoutePoint(0, x, y);
      s.setRouteMode(0, mode);
      const flags = reverse ? 128 : 0;
      s.setAdvancedOptions([u.id], {
        retreat: 30,
        help: 100,
        auto: true,
        point: { x: 0, y: 0, routeFlags: flags },
      });
      s.retreat([u.id]);
      assert.equal(u.order.kind, 'retreat');
      assert.deepEqual(u.goal, reverse ? { x: 16, y: 10 } : { x: 12, y: 10 });
      ticks(s, 500);
      assert.equal(u.order, null);
      assert.deepEqual(s.cellOf(u), reverse ? { x: 12, y: 10 } : { x: 16, y: 10 });
      s.clearRoute(0);
      s.appendRoutePoint(0, 20, 20);
      s.retreat([u.id]);
      assert.equal(u.order.kind, 'move');
      assert.deepEqual(
        u.goal,
        s.cellOf(u),
        'cleared route must not become a new retreat destination',
      );
    }
});

test('0x4defc0: robot retreat queues facility repair at the far end, after deferred dispatch', () => {
  const s = game(),
    f = s.add(45, 0, 20, 20),
    u = s.add(33, 0, 10, 10, { dir: 4, alt: 4, takingOff: true, ordersEnabled: false });
  u.hp = Math.floor(u.maxHp / 2);
  s.refreshObstacles();
  const end = s.cells(f.type, f.x, f.y, true)[0];
  s.appendRoutePoint(0, 12, 10);
  s.appendRoutePoint(0, end.x, end.y);
  s.setAdvancedOptions([u.id], {
    retreat: 50,
    help: 100,
    auto: true,
    point: { x: 0, y: 0, routeFlags: 0 },
  });
  s.retreat([u.id]);
  s.issue([u.id], 'move', { x: 8, y: 8 }, 0, false, true);
  assert.deepEqual(
    u.pending.map(o => o.kind),
    ['retreat', 'move'],
  );
  ticks(s, 4);
  assert.equal(u.order.kind, 'retreat');
  assert.deepEqual(
    u.pending.map(o => o.kind),
    ['repairUnit', 'move'],
  );
  assert.equal(u.pending[0].id, f.id);
  const human = s.add(6, 0, 12, 14);
  human.options = { point: { ...end } };
  s.retreat([human.id]);
  assert.equal(human.pending.length, 0);
});

test('0x405700: waiting first enters combat; a blocked waiter first returns to idle', () => {
  for (const previous of [0, 2]) {
    const s = game(),
      e = s.add(6, 0, 10, 10, { dir: 4, dir1: 4 }),
      target = s.add(12, 1, 14, 10);
    s.issue([e.id], 'hold');
    e.autoTarget = target;
    s.movementStatus(e, previous);
    s.tick();
    assert.equal(e.pathStatus, previous === 2 ? 0 : 4);
    assert.equal(e.fired, undefined);
    if (previous === 2) {
      s.tick();
      assert.equal(e.pathStatus, 4);
      assert.equal(e.fired, undefined);
    }
    s.tick();
    assert.ok(e.fired, 'only the already fighting waiter fires');
  }
});

test('0x405700: ending an out-of-range tower attack does not fire its acquisition that tick', () => {
  const s = game(),
    e = s.add(18, 0, 10, 10, { dir: 4 }),
    nearby = s.add(12, 1, 14, 10),
    distant = s.add(12, 1, 27, 10);
  s.issue([e.id], 'attack', distant);
  e.autoTarget = nearby;
  assert.equal(s.orderDecision(e), 3);
  s.tick();
  assert.equal(e.order, null);
  assert.equal(e.fired, undefined);
  s.tick();
  assert.equal(e.pathStatus, 4);
  assert.equal(e.fired, undefined);
  until(s, () => !!e.fired);
});

test('0x405700/0x4c7930: Stop while turning lets movement finish its turn before resting', () => {
  const s = game(),
    e = s.add(6, 0, 10, 10, { dir: 0 });
  s.issue([e.id], 'move', { x: 20, y: 10 });
  until(s, () => e.mv === 1 && e.dir !== e.wantDir);
  s.issue([e.id], 'stop');
  s.tick();
  assert.equal(e.mv, 1);
  assert.equal(e.pathStatus, 3);
  assert.deepEqual(s.cellOf(e), { x: 10, y: 10 });
  until(s, () => e.pathStatus === 0);
  assert.equal(e.mv, 0);
  assert.equal(e.dir, 4);
  assert.deepEqual([e.x, e.y], [10, 10]);
});

test('0x405fd0: returning helpers keep their origin so a second call cannot extend the leash', () => {
  const s = game(),
    e = s.add(6, 0, 10, 10, { dir: 4 }),
    attacker = s.add(6, 1, 19, 10);
  attacker.paralysis = 1;
  s.callForHelp(e, attacker);
  until(s, () => s.occupiedCell(e).x >= 13);
  const origin = { ...e.helpOrigin };
  attacker.x = 26;
  s.refreshUnitCells();
  s.syncTargeting(attacker);
  s.tick();
  assert.equal(e.order.kind, 'attackMove');
  assert.deepEqual(e.helpOrigin, origin);
  const copy = game();
  copy.load(s.save());
  const restored = copy.entity(e.id),
    enemy = copy.entity(attacker.id);
  enemy.x = 22;
  copy.refreshUnitCells();
  copy.syncTargeting(enemy);
  copy.callForHelp(restored, enemy);
  assert.equal(restored.order.kind, 'attackMove', 'new threat is outside the retained origin disc');
  enemy.x = 19;
  copy.refreshUnitCells();
  copy.syncTargeting(enemy);
  copy.callForHelp(restored, enemy);
  assert.equal(restored.order.kind, 'attack');
  assert.deepEqual(restored.helpOrigin, origin);
  enemy.x = 26;
  copy.refreshUnitCells();
  copy.syncTargeting(enemy);
  until(copy, () => !restored.order && !restored.mv);
  assert.deepEqual(copy.cellOf(restored), origin);
  assert.equal(restored.helpOrigin, undefined);
});

test('0x4190c0: depleted scraps redirect to nearby scraps before returning a partial load', () => {
  const s = game(),
    e = s.add(1, 0, 8, 10),
    first = s.add(256, 8, 12, 10, { resource: 100 }),
    second = s.add(256, 8, 14, 10, { resource: 1000 }),
    depot = s.add(12, 0, 20, 20);
  s.issue([e.id], 'gather', first);
  until(s, () => first.hp <= 0);
  assert.equal(e.cargo, 100);
  until(s, () => e.order.sourceId === second.id);
  assert.equal(e.order.unloading, undefined);
  until(s, () => second.hp <= 0);
  assert.equal(e.cargo, 1100);
  until(s, () => !e.order && e.cargo === 0);
  assert.ok(depot.stock > 0 || s.players[0].credits > 1000);
});

test('0x4e6470/0x4e6990: docking finishes before any loading or unloading slow tick', () => {
  const s = game(),
    e = s.add(1, 0, 10, 10, { dir: 0 }),
    source = s.add(256, 8, 12, 10, { resource: 1000 });
  s.issue([e.id], 'gather', source);
  until(s, () => e.order.working);
  assert.equal(e.cargo, 0, 'entry into loading does not transfer ore');
  const copy = game();
  copy.load(s.save());
  ticks(s, 3);
  ticks(copy, 3);
  assert.equal(s.save(), copy.save());
  assert.ok(e.cargo > 0);
});

test('0x4195f0: a lost depot restarts depot search and keeps the original source', () => {
  const s = game(),
    e = s.add(1, 0, 10, 10),
    source = s.add(16, 0, 15, 15, { richness: 100 }),
    depot = s.add(12, 0, 20, 20),
    replacement = s.add(15, 0, 24, 24);
  e.cargo = 100;
  e.ores = [100, 0, 0];
  e.order = {
    kind: 'gather',
    targetId: source.id,
    sourceId: source.id,
    depotId: depot.id,
    unloading: true,
  };
  s.pathTo(e, depot);
  depot.hp = 0;
  s.refreshObstacles();
  assert.equal(s.orderDecision(e), 1);
  assert.equal(e.order.depotId, 0);
  assert.equal(e.order.sourceId, source.id);
  until(s, () => e.order?.depotId === replacement.id);
  until(s, () => e.cargo === 0);
  assert.equal(e.order.unloading, false);
  assert.equal(e.order.sourceId, source.id);
});

test('0x4e20d0: Self-Repair at an eighth of build rate, cumulative price, switches off at full HP', () => {
  const s = game(),
    b = s.add(47, 0, 15, 15),
    t = s.type(b),
    p = s.players[0];
  b.hp = 1;
  b.power = 256;
  b.selfRepair = true;
  p.credits = 1e6;
  const step = Math.trunc((b.maxHp * 256) / (s.buildTicks(b) << 3)),
    hp = Math.min(b.maxHp, 1 + (step >> 8));
  s.selfRepairTick(b, p);
  assert.equal(b.hp, hp);
  assert.equal(b.repairCarry, step & 0xff);
  assert.equal(p.credits, 1e6 - (Math.trunc((t.cost * hp) / b.maxHp) - Math.trunc(t.cost / b.maxHp)));
  b.hp = b.maxHp;
  s.selfRepairTick(b, p);
  assert.equal(b.selfRepair, false);
});

test('0x4da650: a shooter outside the target sight disc shows its cell to the target side', () => {
  const s = game(),
    tower = s.add(18, 1, 10, 10),
    far = s.add(7, 0, 17, 10),
    near = s.add(7, 0, 15, 10);
  s.shoot(far, tower, s.weapons(far, tower)[0]);
  assert.deepEqual(s.reveals, [{ owner: 1, x: 17, y: 10, r: 1, ticks: 10 }]);
  s.shoot(near, tower, s.weapons(near, tower)[0]);
  assert.equal(s.reveals.length, 1, 'a shooter in sight reveals nothing');
  for (let i = 0; i < 10; i++) s.tickFadingReveals();
  assert.equal(s.reveals[0].r, 0, 'held 10 slow ticks, then closed by 0x4f1510');
});

test('0x4eacb0: an Auto-Tracking Tempest cycles slot 1 through its listed targets by id', () => {
  const s = game(),
    tempest = s.add(28, 0, 10, 10),
    a = s.add(9, 1, 13, 10),
    b = s.add(9, 1, 10, 13);
  s.players[0].research = [114];
  a.hp = b.hp = 1e6;
  s.targetingSweep();
  const shots = [];
  for (let i = 0; i < 12; i++) {
    const before = s.projectiles.length;
    s.autoTrack(tempest);
    if (s.projectiles.length > before) shots.push(s.projectiles.at(-1).targetId);
    tempest.cooldowns = tempest.cooldowns.map(c => Math.max(0, c - 1));
  }
  assert.deepEqual(shots, [a.id, b.id, a.id, b.id], 'every 3 ticks, lowest id first, then wrap');
  assert.equal(tempest.trackId, b.id);
  s.players[0].research = [];
  s.autoTrack(tempest);
  assert.equal(tempest.trackId, 0, 'without Auto-Tracking Gun (114) the pick resets');
});
