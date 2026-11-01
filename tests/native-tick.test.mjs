import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateFixture } from '../tools/native-tick/validate.mjs';
import {
  assets,
  buildProbe,
  compareScenario,
  differences,
  NativeTick,
  createScenario,
  snapshot,
} from '../tools/native-tick/harness.mjs';
import {
  scenarios,
  mixedScenarios,
  rocketScenarios,
  trackingScenarios,
  homingScenarios,
  beamScenarios,
  flameScenarios,
  sonicScenarios,
  napalmScenarios,
  incendiaryScenarios,
  autoIncendiaryScenarios,
  cloudScenarios,
  autoCloudScenarios,
  gasScenarios,
} from '../tools/native-tick/fixtures.mjs';

test('native tick fixtures reject unsupported or ambiguous state', () => {
  for (const fixture of scenarios) assert.equal(validateFixture(fixture), fixture);
  assert.doesNotThrow(() =>
    validateFixture({
      units: [
        { type: 4, x: 8, y: 8 },
        { type: 35, owner: 1, x: 12, y: 8 },
      ],
      commands: [{ tick: 1, id: 1, kind: 'attack', targetId: 2 }],
    }),
  );
  for (const bad of [
    { units: [{ type: 12, x: 8, y: 8 }] },
    { incendiary: [2] },
    { corrosiveGas: [2] },
    { corrosiveGas: true },
    { units: [{ type: 11, x: 8, y: 8 }], commands: [{ tick: 1, id: 1, kind: 'corrosiveGas' }] },
    {
      corrosiveGas: [0],
      units: [{ type: 6, x: 8, y: 8 }],
      commands: [{ tick: 1, id: 1, kind: 'corrosiveGas' }],
    },
    {
      corrosiveGas: [0],
      units: [{ type: 11, x: 8, y: 8 }],
      commands: [{ tick: 1, id: 1, kind: 'corrosiveGas', x: 8, y: 8 }],
    },
    { radioactiveCloud: [2] },
    { radioactiveCloud: true },
    { units: [{ type: 29, x: 8, y: 8, state: { energy: 1 } }] },
    { radioactiveCloud: [0], units: [{ type: 29, x: 8, y: 8, state: { energy: 13762561 } }] },
    {
      radioactiveCloud: [0],
      units: [{ type: 29, x: 8, y: 8 }],
      commands: [{ tick: 1, id: 1, kind: 'radioactiveCloud', targetId: 1 }],
    },
    { units: [{ type: 6, x: 8, y: 8, state: { auto: true } }] },
    { units: [{ type: 9, x: 8, y: 8, state: { auto: 1 } }] },
    { units: [{ type: 9, x: 8, y: 8, state: { energy: 1 } }] },
    { incendiary: [0], units: [{ type: 9, x: 8, y: 8, state: { energy: 6553601 } }] },
    { units: [{ x: 8, y: 8, state: { order: 'attack' } }] },
    {
      units: [
        { x: 8, y: 8 },
        { x: 8, y: 8 },
      ],
    },
    { walls: [[8, 8]], units: [{ x: 8, y: 8 }] },
    { units: [{ x: 8, y: 8, move: null }] },
    { units: [{ owner: 2, x: 8, y: 8 }] },
    { units: [{ x: 8, y: 8 }], commands: [{ tick: 1, id: 1, kind: 'attack', targetId: 1 }] },
    {
      units: [
        { x: 8, y: 8 },
        { owner: 1, x: 12, y: 8 },
      ],
      commands: [{ tick: 1, id: 1, kind: 'attack', targetId: 3 }],
    },
    {
      units: [
        { x: 8, y: 8 },
        { owner: 1, x: 12, y: 8 },
      ],
      commands: [{ tick: 1, id: 1, kind: 'attack', targetId: 2, x: 12, y: 8 }],
    },
    { guidedMissiles: true },
    { guidedMissiles: [2] },
    { guidedMissiles: ['0'] },
    {
      units: [
        { type: 4, x: 8, y: 8 },
        { owner: 1, x: 12, y: 8 },
      ],
      commands: [{ tick: 1, id: 1, kind: 'attack', targetId: 2 }],
    },
    { units: [{ type: 35, x: 8, y: 8, state: { missileReserve: 655361 } }] },
    { units: [{ type: 35, x: 8, y: 8, state: { missileReserve: -1 } }] },
    { units: [{ type: 6, x: 8, y: 8, state: { missileReserve: 65536 } }] },
    { ticks: -1 },
    { startTick: 100 },
    { seed: 0 },
    { units: [{ x: 8, y: 8 }], commands: [{ tick: 1, id: 1, kind: 'attack' }] },
  ])
    assert.throws(() => validateFixture(bad));
});

test('native tick differences identify missing fields and exact array paths', () => {
  assert.deepEqual(differences({ entities: [{ hp: 10 }], seed: 1 }, { entities: [{ hp: 9 }] }), [
    { field: 'entities.0.hp', native: 10, port: 9 },
    { field: 'seed', native: 1, port: undefined },
  ]);
});

test('Tank combat retains native impact, RNG and salvage checkpoints without the executable', () => {
  const s = createScenario(
    scenarios.find(f => f.name === 'tank-duel-seed-1'),
    assets(),
  );
  for (let tick = 1; tick <= 220; tick++) {
    s.tick();
    // Captured from the unchanged original dispatchers; the integration test
    // checks every intervening tick, including projectile trajectories.
    if (tick === 9) {
      assert.equal(s.byId(1).hp, 454);
      assert.equal(s.byId(1).hpFrac ?? 0, 0); // Slow maintenance preceded this impact.
      assert.equal(s.seed, 1127285865);
    }
    if (tick === 219) {
      assert(s.byId(2).hp <= 0);
      assert.equal(s.byId(1).hp, 46);
      assert.equal(s.seed, 1150609148);
      assert.equal(s.byId(3).resource, 15756);
    }
  }
  assert(s.byId(1).hp <= 0);
  assert.equal(s.seed, 1805135486);
  assert.deepEqual(
    s.entities.filter(e => e.type === 256).map(e => [e.resource, e.hp]),
    [
      [15756, 78],
      [18895, 94],
    ],
  );
});

test('multi-target native checkpoints preserve death-list order and release shell targets', () => {
  const data = assets();
  const three = createScenario(
    scenarios.find(f => f.name === 'three-tanks'),
    data,
  );
  for (let i = 0; i < 114; i++) three.tick();
  assert.deepEqual(three.byId(2).cands, [3, 4]);
  assert.deepEqual(three.byId(3).cands, [2, 4]);
  const six = createScenario(
    scenarios.find(f => f.name === 'six-tanks-seed-1'),
    data,
  );
  for (let i = 0; i < 73; i++) six.tick();
  assert(six.byId(1).hp <= 0);
  assert.equal(six.projectiles.length, 1);
  assert.equal(six.projectiles[0].targetId, 0);
  assert.equal(six.projectiles[0].sourceId, 6);
});

test('native immediate-hit checkpoints wait one tick and preserve salvage from the same splash', () => {
  const data = assets();
  const s = createScenario(
    scenarios.find(f => f.name === 'heavy-versus-tank'),
    data,
  );
  s.tick();
  s.tick();
  assert.equal(s.byId(2).hp, 500);
  assert(snapshot(s).pendingImpacts.some(p => p[0] === 81));
  s.tick();
  assert.equal(s.byId(2).hp, 384);
  for (let i = 3; i < 183; i++) s.tick();
  assert(s.byId(2).hp <= 0);
  assert.equal(s.byId(3).resource, 15088);
  assert.equal(s.byId(3).hp, 75);
  const b = createScenario(
    scenarios.find(f => f.name === 'builder-duel'),
    data,
  );
  b.tick();
  b.tick();
  assert.equal(b.byId(1).hp, 120);
  assert.equal(snapshot(b).pendingImpacts.length, 2);
  b.tick();
  assert.equal(b.byId(1).hp, 115);
});

test('native rocket checkpoints retain trails through their final animation tick', () => {
  const s = createScenario(
    scenarios.find(f => f.name === 'rocket-versus-fighter-seed-1'),
    assets(),
  );
  for (let tick = 1; tick <= 9; tick++) {
    s.tick();
    const frame = snapshot(s);
    if (tick === 3) {
      assert.equal(s.seed, 433184230);
      assert.deepEqual(frame.trails, [[102, 631, 243]]);
      assert.deepEqual(frame.airOccupancy, [[14, 10, 2, 1]]);
      assert.equal(s.byId(2).alt, 0);
    }
    if (tick === 8) {
      assert.equal(s.seed, 553302363);
      assert.equal(s.byId(2).hp, 281);
      assert.equal(frame.trails.length, 8);
      assert(frame.trails.some(t => t[0] === 102 && t[1] === 631 && t[2] === 243));
    }
    if (tick === 9) assert(!frame.trails.some(t => t[0] === 102 && t[1] === 631 && t[2] === 243));
  }
});

test('native aircraft impacts schedule flee path work after budget decay and leave idle victims there', () => {
  const s = createScenario(
    scenarios.find(f => f.name === 'fighter-attacks-tank'),
    assets(),
  );
  for (let tick = 1; tick <= 81; tick++) {
    s.tick();
    const frame = snapshot(s);
    if (tick === 7) {
      assert.equal(s.seed, 68435782);
      assert.equal(frame.pathBudget, 25);
      assert.equal(s.byId(2).hp, 488);
      assert.deepEqual(frame.entities[1].order, [24, 17, 7, 0]);
    }
    if (tick === 81) {
      assert.equal(s.seed, 20527799);
      assert.equal(s.byId(2).hp, 478);
      assert.deepEqual(s.cellOf(s.byId(2)), { x: 17, y: 7 });
      assert.deepEqual(frame.entities[1].order, [1, 17, 7, 0]);
    }
  }
});

test('native tracking checkpoints follow moving targets and retain the last line after target death', () => {
  const data = assets();
  for (const name of ['fighter-guided-moving', 'fighter-guided-target-death']) {
    const s = createScenario(
      trackingScenarios.find(f => f.name === name),
      data,
    );
    for (let tick = 1; tick <= 8; tick++) s.tick();
    const frame = snapshot(s);
    // Captured directly from native 0x4f1e80 + 0x4f1c30 at tick 8.
    if (name === 'fighter-guided-moving') {
      assert.equal(s.seed, 1821886335);
      assert.deepEqual(frame.projectiles, [
        [74, 0, 1, 2, 40, 14, 10, 5, 644, 256, 720, 264, 622, 245, 2, 3, -90, 20, -168, 146, 1],
      ]);
    } else {
      assert.equal(s.seed, 1127285865);
      assert(s.byId(3).hp <= 0);
      assert.deepEqual(
        frame.projectiles[0],
        [74, 0, 1, 0, 40, 14, 10, 4, 650, 252, 696, 252, 628, 241, 2, 1, -86, 0, -172, 146, 1],
      );
    }
  }
});

test('Fighter fixture research selects guided payloads independently for each owner', () => {
  const data = assets();
  for (const guidedMissiles of [[], [0], [1], [0, 1]]) {
    const s = createScenario(
      {
        guidedMissiles,
        units: [
          { type: 10, x: 10, y: 10, dir: 4 },
          { type: 10, owner: 1, x: 14, y: 10, dir: 12 },
        ],
      },
      data,
    );
    s.tick();
    s.tick();
    assert.equal(s.projectiles.length, 2);
    for (const p of s.projectiles) {
      const guided = guidedMissiles.includes(p.owner);
      assert.equal(p.type, guided ? 74 : 104);
      assert.equal(p.attack, guided ? 40 : 16);
    }
  }
});

test('native Apocalypse reserve checkpoints delay firing, pause under paralysis, and cap charge', () => {
  const data = assets();
  const s = createScenario(
    homingScenarios.find(f => f.name === 'apocalypse-tank'),
    data,
  );
  for (let tick = 1; tick <= 303; tick++) {
    s.tick();
    if (tick === 300) {
      assert.equal(s.byId(1).missileReserve, 65500);
      assert.equal(s.projectiles.length, 0);
    }
  }
  assert.equal(s.byId(1).missileReserve, 619);
  assert.equal(s.projectiles.length, 5);
  assert.equal(s.seed, 1949704267);
  const p = createScenario(
    homingScenarios.find(f => f.name === 'homing-paralysis'),
    data,
  );
  for (let tick = 1; tick <= 54; tick++) {
    p.tick();
    if (tick === 51) assert.equal(p.byId(1).missileReserve, 655260);
  }
  assert.equal(p.byId(1).missileReserve, 655360);
});

test('native homing salvo and moving-target damage checkpoints', () => {
  const data = assets();
  const s = createScenario(
    homingScenarios.find(f => f.name === 'homing-salvo-1'),
    data,
  );
  s.tick();
  s.tick();
  assert.equal(s.seed, 430240616);
  assert.equal(s.byId(1).missileReserve, 0);
  assert.deepEqual(snapshot(s).homingMissiles, [
    [168, 0, 1, 2, 60, 14, 10, 2, 509, 234, 696, 240, 489, 224, 0, 1],
    [168, 0, 1, 2, 60, 14, 10, 8, 518, 241, 696, 240, 498, 231, 0, 1],
    [168, 0, 1, 2, 60, 14, 10, 14, 509, 247, 696, 240, 489, 237, 0, 1],
    [168, 0, 1, 2, 60, 14, 10, 19, 496, 246, 696, 240, 476, 236, 0, 1],
    [168, 0, 1, 2, 60, 14, 10, 29, 496, 235, 696, 240, 476, 225, 0, 1],
  ]);
  const moving = createScenario(
    homingScenarios.find(f => f.name === 'homing-moving-target'),
    data,
  );
  for (let tick = 0; tick < 15; tick++) moving.tick();
  assert.equal(moving.byId(2).hp, 332);
  assert.equal(moving.seed, 190582235);
  assert.deepEqual(
    snapshot(moving).homingMissiles.map(p => p.slice(5, 7)),
    [
      [14, 10],
      [14, 10],
    ],
  );
});

test('native retargeting preserves salvage path blockers and targetless missiles leave scraps intact', () => {
  const data = assets();
  const s = createScenario(
    homingScenarios.find(f => f.name === 'homing-retarget'),
    data,
  );
  for (let tick = 0; tick < 12; tick++) s.tick();
  assert.equal(s.seed, 582274636);
  assert.equal(s.byId(3).hp, 444);
  assert.deepEqual(snapshot(s).entities[2].order, [24, 16, 10, 0]);
  assert.equal(s.pathBudget, 24);
  assert(snapshot(s).homingMissiles.every(p => p[3] === 3));
  const last = createScenario(
    homingScenarios.find(f => f.name === 'homing-last-target-death'),
    data,
  );
  for (let tick = 0; tick < 80; tick++) last.tick();
  assert(last.byId(2).hp <= 0);
  assert.equal(last.byId(3).type, 256);
  assert.equal(last.byId(3).hp, 94);
});

test('native beam endpoints, direct hits, and pulses after shooter death', () => {
  const data = assets();
  const s = createScenario(
    beamScenarios.find(f => f.name === 'beam-shooter-death'),
    data,
  );
  for (let tick = 0; tick < 29; tick++) s.tick();
  assert(s.byId(1).hp <= 0);
  assert.equal(s.byId(2).hp, 408);
  assert.equal(s.seed, 30766035);
  assert.deepEqual(snapshot(s).beams, [[165, 0, 1, 2, 50, 1, 544, 239, 696, 240, 670, 214]]);
  s.tick();
  assert.equal(s.byId(2).hp, 362);
  assert.deepEqual(snapshot(s).beams, []);
  const moving = createScenario(
    beamScenarios.find(f => f.name === 'beam-crossing-0'),
    data,
  );
  for (let tick = 0; tick < 75; tick++) moving.tick();
  assert.equal(moving.byId(2).hp, 133);
  assert.equal(moving.seed, 1445354728);
  assert.deepEqual(snapshot(moving).beams, [[165, 0, 1, 2, 50, 1, 504, 239, 526, 264, 500, 238]]);
});

test('a dead shell shooter still triggers help before movement dispatch', () => {
  const s = createScenario(beamScenarios.find(f => f.name === 'beam-shell-25'));
  for (let tick = 0; tick < 32; tick++) s.tick();
  assert(s.byId(3).hp <= 0);
  assert.deepEqual(snapshot(s).entities[0].pixel, [514, 202]);
  assert.equal(s.seed, 62192030);
  assert.equal(s.pathBudget, 0);
});

test('native Flamethrower idle RNG and unused-part facing checkpoint', () => {
  const s = createScenario(flameScenarios.find(f => f.name === 'flamethrower-idle'));
  for (let i = 0; i < 32; i++) s.tick();
  assert.equal(s.seed, 1431453723);
  assert.deepEqual(snapshot(s).entities[0].facing, [0, 0, 0, 11]);
});

test('native flames keep pulsing after shooter death and outlive their final pulse', () => {
  const s = createScenario(flameScenarios.find(f => f.name === 'flame-shooter-death'));
  for (let i = 0; i < 18; i++) s.tick();
  assert(s.byId(1).hp <= 0);
  assert.equal(s.byId(2).hp, 470);
  assert.equal(s.seed, 863886333);
  assert.deepEqual(snapshot(s).flames, [[112, 0, 1, 2, 20, 0, 10, 10, 5, 378, 171]]);
  assert(s.effects.some(f => f.type === 112));
  s.tick();
  assert.deepEqual(snapshot(s).flames, []);
  assert(!s.effects.some(f => f.type === 112));
});

test('native flame cone damages both occupied enemy cells', () => {
  const s = createScenario(flameScenarios.find(f => f.name === 'flame-area'));
  for (let i = 0; i < 3; i++) s.tick();
  assert.equal(s.byId(2).hp, 384);
  assert.equal(s.byId(3).hp, 484);
  assert.equal(s.seed, 1821886335);
  assert.deepEqual(snapshot(s).flames, [[112, 0, 1, 2, 20, 4, 10, 10, 4, 378, 171]]);
});

test('native moving flames cache source position and facing before unit movement', () => {
  const f = flameScenarios.find(f => f.name === 'flame-moving-shooter');
  const s = createScenario(f);
  for (let tick = 1; tick <= 18; tick++) {
    for (const c of f.commands.filter(c => c.tick === tick))
      s.issue([c.id], c.kind, { x: c.x, y: c.y }, 0);
    s.tick();
  }
  assert.equal(s.byId(2).hp, 494);
  assert.equal(s.seed, 387930295);
  assert.deepEqual(snapshot(s).flames, [[112, 0, 1, 2, 20, 0, 11, 11, 6, 408, 186]]);
  assert.deepEqual(snapshot(s).entities[0].pixel, [513, 236]);
  assert.equal(s.byId(1).dir, 5);
  const fx = s.effects.find(f => f.type === 112);
  assert.equal(fx.dir, 6);
  assert.deepEqual([Math.round(fx.x * 48 + 24 - 126), Math.round(fx.y * 24 + 12 - 74)], [408, 186]);
});

test('native sonic travel reaches its limit before applying cone damage', () => {
  const s = createScenario(sonicScenarios.find(f => f.name === 'sonic-tank-1'));
  for (let i = 0; i < 5; i++) s.tick();
  assert.equal(s.byId(2).hp, 500);
  assert.deepEqual(snapshot(s).sonicWaves, [
    [169, 0, 1, 2, 48, 10, 10, 8, 504, 252, 694, 252, 568, 189, 192, 190],
  ]);
  s.tick();
  assert.deepEqual(snapshot(s).sonicWaves, []);
  assert.equal(s.byId(2).hp, 456);
  assert.equal(s.seed, 27766815);
});

test('native moving sonic launch uses pixel position independently of cone cell', () => {
  const s = createScenario(sonicScenarios.find(f => f.name === 'sonic-moving-fire'));
  for (let i = 0; i < 10; i++) s.tick();
  assert.deepEqual(snapshot(s).sonicWaves, [
    [169, 0, 1, 2, 48, 11, 10, 8, 532, 252, 542, 252, 416, 189, 192, 10],
  ]);
  assert.equal(s.seed, 1431453723);
  for (let i = 10; i < 14; i++) s.tick();
  assert.deepEqual([s.byId(2).hp, s.byId(3).hp, s.byId(4).hp], [456, 456, 500]);
  assert.equal(s.seed, 68435782);
});

test('native sonic cone still hits after its shooter dies', () => {
  const s = createScenario(sonicScenarios.find(f => f.name === 'sonic-shooter-death'));
  for (let i = 0; i < 5; i++) s.tick();
  assert(s.byId(1).hp <= 0);
  assert.equal(snapshot(s).sonicWaves.length, 1);
  s.tick();
  assert.equal(s.byId(2).hp, 354);
  assert.equal(s.seed, 1438284281);
  assert.deepEqual(snapshot(s).sonicWaves, []);
});

test('native Napalm recharges before draining, except while paralysed', () => {
  for (const [name, energy] of [
    ['napalm-idle', 19254477],
    ['napalm-paralysed', 19241370],
  ]) {
    const s = createScenario(napalmScenarios.find(f => f.name === name));
    for (let i = 0; i < 6; i++) s.tick();
    assert.equal(s.byId(1).energy, energy);
  }
});

test('native attached fire starts next slow pass and expires after its final damage tick', () => {
  const s = createScenario(napalmScenarios.find(f => f.name === 'napalm-source-death'));
  for (let i = 0; i < 3; i++) s.tick();
  assert.equal(s.byId(2).hp, 484);
  assert.deepEqual(snapshot(s).fires, [[2, 95, 6, 50, 588, 218]]);
  for (let i = 3; i < 165; i++) s.tick();
  assert(s.byId(1).hp <= 0);
  assert.equal(s.byId(2).hp, 101);
  assert.equal(s.seed, 1530514924);
  assert.deepEqual(snapshot(s).fires, [[2, 95, 6, 0, 588, 218]]);
  for (let i = 165; i < 168; i++) s.tick();
  assert.deepEqual(snapshot(s).fires, []);
});

test('native Napalm ignites the dead victim first and salvage on a later pulse', () => {
  const s = createScenario(napalmScenarios.find(f => f.name === 'napalm-target-death'));
  for (let i = 0; i < 3; i++) s.tick();
  assert(s.byId(2).hp <= 0);
  assert.deepEqual(snapshot(s).fires, [[2, 94, 6, 50, 584, 209]]);
  for (let i = 3; i < 6; i++) s.tick();
  assert.deepEqual(snapshot(s).fires, [[3, 96, 5, 50, 592, 234]]);
  for (let i = 6; i < 29; i++) s.tick();
  assert.equal(s.seed, 1197417796);
});

test('attached-fire ordering and lifetime survive a save round trip', () => {
  const f = napalmScenarios.find(f => f.name === 'napalm-area'),
    s = createScenario(f);
  for (let i = 0; i < 6; i++) s.tick();
  const restored = createScenario(f);
  restored.load(s.save());
  for (let i = 0; i < 15; i++) {
    s.tick();
    restored.tick();
    assert.deepEqual(snapshot(restored), snapshot(s));
  }
});

test(
  'original native dispatchers match small scenarios tick by tick',
  {
    skip: !process.env.OUTLIVE_EXE && 'Set OUTLIVE_EXE to enable original-code execution',
  },
  async t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'native-tick-test-'));
    try {
      const data = assets(),
        binary = buildProbe(directory),
        executable = process.env.OUTLIVE_EXE;
      for (const fixture of scenarios)
        await t.test(fixture.name, async () => {
          const seen = new Set();
          let launches = 0,
            cloudLaunches = 0,
            hadCloudShot = false,
            hadMissile = false;
          await compareScenario(fixture, {
            executable,
            binary,
            data,
            onSnapshot(frame) {
              if (frame.gasClouds.length) seen.add('gas');
              if (frame.gasClouds.some(c => c[5] === 138)) seen.add('gas-fade');
              if (seen.has('gas') && !frame.gasClouds.length) seen.add('gas-ended');
              const hasMissile = frame.projectiles.some(p => p[0] === 108);
              if (hasMissile && !hadMissile) launches++;
              hadMissile = hasMissile;
              if (hasMissile) seen.add('incendiary');
              const hasCloudShot = frame.projectiles.some(p => p[0] === 160);
              if (hasCloudShot && !hadCloudShot) cloudLaunches++;
              hadCloudShot = hasCloudShot;
              if (frame.entities[0]?.alive === false) seen.add('source-dead');
              if (frame.clouds.length) seen.add('cloud');
              if (frame.clouds.some(c => c[5] === 0x8a)) seen.add('cloud-fade');
              if (seen.has('cloud') && !frame.clouds.length) seen.add('cloud-ended');
              if (frame.clouds.length && !frame.entities[0].alive)
                seen.add('cloud-after-source-death');
              if (frame.projectiles.some(p => [153, 155, 157].includes(p[0])))
                seen.add('chaos-scatter');
              if (frame.fires.length) seen.add('fire');
              if (seen.has('fire') && !frame.fires.length) seen.add('fire-ended');
              if (frame.fires.some(f => f[3] === 0)) seen.add('final-fire-tick');
              if (frame.fires.some(f => frame.entities.find(e => e.id === f[0])?.type === 256))
                seen.add('burning-scraps');
              if (
                frame.projectiles.length ||
                frame.pendingImpacts.length ||
                frame.homingMissiles.length ||
                frame.beams.length ||
                frame.flames.length ||
                frame.sonicWaves.length
              )
                seen.add('projectile');
              if (frame.sonicWaves.length) seen.add('sonic-wave');
              for (const w of frame.sonicWaves) {
                seen.add(`sonic-facing-${w[7] / 2}`);
                if (!frame.entities.find(e => e.id === w[2])?.alive)
                  seen.add('wave-after-source-death');
                if (!frame.entities.find(e => e.id === w[3])?.alive)
                  seen.add('wave-after-target-death');
                if (frame.entities.find(e => e.id === w[2])?.pathStatus === 3)
                  seen.add('moving-wave');
              }
              if (frame.flames.length) seen.add('flame');
              if (frame.flames.some(b => !frame.entities.find(e => e.id === b[2])?.alive))
                seen.add('flame-after-source-death');
              if (frame.flames.some(b => !frame.entities.find(e => e.id === b[3])?.alive))
                seen.add('flame-after-target-death');
              if (frame.flames.some(b => frame.entities.find(e => e.id === b[2])?.pathStatus === 3))
                seen.add('moving-flame');
              if (frame.beams.length) seen.add('beam');
              if (frame.beams.some(b => !frame.entities.find(e => e.id === b[2])?.alive))
                seen.add('beam-after-source-death');
              if (frame.homingMissiles.length === 5) seen.add('five-missile-salvo');
              for (const p of frame.homingMissiles) {
                if (p[3] === 3) seen.add('homing-target-3');
                if (p[3] === 0) seen.add('homing-no-target');
              }
              for (const p of frame.projectiles) {
                seen.add(`shot-${p[0]}`);
                if (p[0] === 74 && !p[3]) seen.add('released-tracking-target');
                if (p[0] === 74 && p[7] === 5) seen.add('tracking-turn');
              }
              for (const trail of frame.trails) seen.add(`trail-${trail[0]}`);
              if (frame.airOccupancy.length) seen.add('air');
              for (const p of frame.pendingImpacts) seen.add(`pending-${p[0]}`);
              if (
                frame.entities.some(
                  e =>
                    e.alive &&
                    [0, 4, 5, 6, 7, 10, 30, 34, 35].includes(e.type) &&
                    e.hp < data.types.find(t => t.id === e.type).hp,
                )
              )
                seen.add('damage');
              if (frame.entities.some(e => !e.alive)) seen.add('death');
              if (frame.entities.some(e => e.type === 256)) seen.add('scraps');
            },
          });
          if (
            fixture.name.startsWith('tank-duel') ||
            fixture.name.includes('tanks') ||
            fixture.name.startsWith('attack-') ||
            (mixedScenarios.includes(fixture) &&
              !['heavy-idle', 'heavy-movement'].includes(fixture.name))
          )
            for (const event of ['projectile', 'damage', 'death']) assert(seen.has(event), event);
          if (rocketScenarios.includes(fixture) && fixture.units.some(u => u.type === 10)) {
            assert(seen.has('air'));
            if (fixture.units.length > 1) {
              for (const event of ['projectile', 'damage']) assert(seen.has(event), event);
              // A Fighter following a Move order need not return fire.
              if (!fixture.units.some(u => u.type === 10 && u.move))
                for (const event of ['shot-104', 'trail-102']) assert(seen.has(event), event);
              if (fixture.units.some(u => u.type === 4))
                for (const event of ['shot-106', 'trail-159']) assert(seen.has(event), event);
            }
          }
          if (trackingScenarios.includes(fixture)) {
            for (const event of ['air', 'projectile', 'damage']) assert(seen.has(event), event);
            if (fixture.guidedMissiles?.length) assert(seen.has('shot-74'));
            if (!fixture.guidedMissiles || fixture.guidedMissiles.length === 1)
              assert(seen.has('shot-104'));
          }
          if (fixture.name === 'fighter-guided-moving') assert(seen.has('tracking-turn'));
          if (fixture.name === 'fighter-guided-target-death')
            assert(seen.has('released-tracking-target'));
          if (homingScenarios.includes(fixture) && fixture.units.length > 1)
            for (const event of ['five-missile-salvo', 'projectile', 'damage', 'trail-102'])
              assert(seen.has(event), event);
          if (fixture.name === 'homing-retarget') assert(seen.has('homing-target-3'));
          if (fixture.name === 'homing-last-target-death') assert(seen.has('homing-no-target'));
          if (beamScenarios.includes(fixture) && fixture.units.length > 1)
            for (const event of ['beam', 'damage']) assert(seen.has(event), event);
          if (fixture.name === 'beam-shooter-death') assert(seen.has('beam-after-source-death'));
          if (flameScenarios.includes(fixture) && fixture.units.length > 1)
            for (const event of ['flame', 'damage']) assert(seen.has(event), event);
          if (fixture.name === 'flame-shooter-death') assert(seen.has('flame-after-source-death'));
          if (fixture.name === 'flame-target-death') assert(seen.has('flame-after-target-death'));
          if (fixture.name === 'flame-moving-shooter') assert(seen.has('moving-flame'));
          if (sonicScenarios.includes(fixture) && fixture.units.length > 1)
            for (const event of ['sonic-wave', 'damage']) assert(seen.has(event), event);
          if (fixture.name.startsWith('sonic-cone-'))
            assert(seen.has(`sonic-facing-${fixture.name.split('-').at(-1)}`));
          if (fixture.name === 'sonic-shooter-death') assert(seen.has('wave-after-source-death'));
          if (fixture.name === 'sonic-target-death') assert(seen.has('wave-after-target-death'));
          if (fixture.name === 'sonic-moving-fire') assert(seen.has('moving-wave'));
          if (napalmScenarios.includes(fixture) && fixture.units.length > 1)
            for (const event of ['fire', 'fire-ended']) assert(seen.has(event), event);
          if (fixture.name === 'napalm-source-death') assert(seen.has('final-fire-tick'));
          if (fixture.name === 'napalm-target-death') assert(seen.has('burning-scraps'));
          if (incendiaryScenarios.includes(fixture) && fixture.commands?.length)
            assert(seen.has('incendiary'));
          if (fixture.name === 'incendiary-source-death') assert(seen.has('source-dead'));
          if (autoIncendiaryScenarios.includes(fixture)) {
            const noLaunch = [
              'idle',
              'disabled',
              'uncharged',
              'victim-9',
              'victim-10',
              'friendly',
              'attack-order',
            ].some(n => fixture.name === `auto-incendiary-${n}`);
            assert.equal(seen.has('incendiary'), !noLaunch, fixture.name);
            if (fixture.name === 'auto-incendiary-repeat') assert.equal(launches, 2);
          }
          if (cloudScenarios.includes(fixture) && fixture.commands?.length)
            for (const event of ['cloud', 'cloud-fade', 'cloud-ended'])
              assert(seen.has(event), event);
          if (autoCloudScenarios.includes(fixture)) {
            const noLaunch = [
              'idle',
              'disabled',
              'uncharged',
              'victim-9',
              'beyond-range',
              'blocked-friendly',
              'attack-order',
            ].some(n => fixture.name === `auto-cloud-${n}`);
            assert.equal(seen.has('cloud'), !noLaunch, fixture.name);
            if (!noLaunch)
              for (const event of ['cloud-fade', 'cloud-ended']) assert(seen.has(event), event);
            if (['auto-cloud-repeat', 'auto-cloud-existing-cloud'].includes(fixture.name))
              assert.equal(cloudLaunches, 2);
          }
          if (gasScenarios.includes(fixture)) {
            const expected = fixture.name !== 'gas-unresearched-death';
            for (const event of ['gas', 'gas-fade', 'gas-ended'])
              assert.equal(seen.has(event), expected, event);
          }
          if (fixture.name === 'cloud-source-death') assert(seen.has('cloud-after-source-death'));
          if (fixture.name === 'cloud-victim-6') assert(seen.has('chaos-scatter'));
          if (fixture.name === 'heavy-duel') assert(seen.has('pending-81'));
          if (fixture.name === 'builder-duel') assert(seen.has('pending-64'));
          if (fixture.name === 'tank-duel-seed-1') assert(seen.has('scraps'));
        });
      await t.test('commands use the unit owner and ignore dead units', async () => {
        await compareScenario(
          {
            ticks: 180,
            units: [{ owner: 1, x: 8, y: 8 }],
            commands: [
              { tick: 1, id: 1, kind: 'move', x: 15, y: 8 },
              { tick: 80, id: 1, kind: 'stop' },
            ],
          },
          { executable, binary, data },
        );
        const duel = scenarios.find(f => f.name === 'tank-duel-seed-1');
        await compareScenario(
          { ...duel, ticks: 230, commands: [{ tick: 225, id: 1, kind: 'move', x: 15, y: 8 }] },
          { executable, binary, data },
        );
      });
      await t.test('attacking an already dead target preserves the current order', async () => {
        const three = scenarios.find(f => f.name === 'three-tanks');
        await compareScenario(
          { ...three, ticks: 180, commands: [{ tick: 120, id: 2, kind: 'attack', targetId: 1 }] },
          { executable, binary, data },
        );
      });
      await t.test(
        'attack command snapshots identify the chosen target before a tick',
        async () => {
          const fixture = scenarios.find(f => f.name === 'attack-selected-target');
          const simulation = createScenario(fixture, data);
          const native = await NativeTick.start({
            executable,
            simulation,
            data,
            binary,
            directory,
          });
          try {
            const command = fixture.commands[0];
            const frame = await native.command(command);
            simulation.issue([command.id], 'attack', simulation.byId(command.targetId), 0);
            assert.deepEqual(differences(frame, snapshot(simulation)), []);
            assert.equal(frame.entities[0].order[0], 3);
            assert.equal(frame.entities[0].order[3], 3);
          } finally {
            native.close();
          }
        },
      );
      await t.test(
        'a changed port regeneration rate produces a replayable first divergence',
        async () => {
          const changed = { ...data, types: structuredClone(data.types) };
          changed.types.find(t => t.id === 0).regen = 65536;
          const failureDirectory = path.join(directory, 'failure');
          const fixture = { ticks: 6, units: [{ type: 0, x: 8, y: 8, state: { hp: 50 } }] };
          await assert.rejects(
            compareScenario(fixture, { executable, binary, data: changed, failureDirectory }),
            /Tick 3:/,
          );
          const report = JSON.parse(fs.readFileSync(path.join(failureDirectory, 'mismatch.json')));
          assert.equal(
            fs.readFileSync(path.join(failureDirectory, 'requests.txt'), 'utf8'),
            'step\nstep\nstep\n',
          );
          assert.equal(report.tick, 3);
          assert.equal(report.previous.native.tick, 2);
          assert(report.differences.some(d => d.field.startsWith('entities.0.hp')));
          assert.deepEqual(
            JSON.parse(fs.readFileSync(path.join(failureDirectory, 'fixture.json'))),
            fixture,
          );
          assert(fs.statSync(path.join(failureDirectory, 'fixture.bin')).size > 0);
          assert.equal(
            JSON.parse(fs.readFileSync(path.join(failureDirectory, 'port-save.json'))).tickCount,
            3,
          );
        },
      );
      await t.test(
        'persistent worker can advance a single tick and reports invalid requests',
        async () => {
          const simulation = createScenario({ units: [{ x: 8, y: 8 }] }, data);
          const native = await NativeTick.start({
            executable,
            simulation,
            data,
            binary,
            directory,
          });
          try {
            assert.equal(native.initial.tick, 0);
            assert.equal((await native.step()).tick, 1);
            native.child.stdin.write('unsupported\n');
            await assert.rejects(native.read(), /unknown request/);
          } finally {
            native.close();
          }
        },
      );
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  },
);

// Frozen from the original executable; these run without OUTLIVE_EXE.
function runIncendiary(name, ticks) {
  const f = incendiaryScenarios.find(f => f.name === name),
    s = createScenario(f);
  while (s.tickCount < ticks) {
    for (const c of f.commands ?? [])
      if (c.tick === s.tickCount + 1)
        s.issue(
          [c.id],
          c.kind,
          c.targetId ? s.byId(c.targetId) : { x: c.x, y: c.y },
          s.byId(c.id).owner,
        );
    s.tick();
  }
  return snapshot(s);
}
test('native Incendiary Missile uses the aimed pixel line without tracking its target', () => {
  const f = runIncendiary('incendiary-target', 2);
  assert.deepEqual(f.projectiles, [
    [108, 0, 1, 0, 5, 14, 10, 4, 557, 244, 695, 235, 531, 231, 2, 1, -41, 24, -358, 56, 1],
  ]);
  assert.equal(f.entities[0].incendiaryEnergy, 0);
  assert.equal(f.seed, 559403150);
});
test('native incendiary splash ignites friendly occupants in cell order', () => {
  const f = runIncendiary('incendiary-area', 6);
  assert.deepEqual(f.fires, [
    [2, 95, 6, 40, 732, 242],
    [3, 94, 6, 40, 680, 209],
    [4, 95, 6, 40, 636, 194],
    [5, 94, 6, 40, 680, 233],
  ]);
  assert.equal(f.seed, 58968032);
});
test('native Chopper impact makes a moving victim flee and resume its queued destination', () => {
  const f = runIncendiary('incendiary-moving-target', 59);
  assert.deepEqual(f.entities[1].order, [1, 20, 17, 0]);
  assert.equal(f.entities[1].hp, 383);
  assert.equal(f.seed, 1401504019);
});

test('native automatic incendiary selection prefers anti-air threats over equal-distance tanks', () => {
  for (const [name, cell, seed] of [
    ['auto-incendiary-priority', [12, 9], 1822233667],
    ['auto-incendiary-tie', [6, 9], 1431453723],
  ]) {
    const s = createScenario(autoIncendiaryScenarios.find(f => f.name === name));
    for (let i = 0; i < 3; i++) s.tick();
    const f = snapshot(s);
    assert.deepEqual(f.entities[0].order, [85, ...cell, 0]);
    assert.equal(f.entities[0].queuedOrders, 1);
    assert.equal(f.seed, seed);
  }
});
test('native automatic casting preserves the order beneath a help response across save/load', () => {
  const fixture = autoIncendiaryScenarios.find(f => f.name === 'auto-incendiary-burning-priority');
  const s = createScenario(fixture);
  for (let i = 0; i < 129; i++) s.tick();
  const frame = snapshot(s);
  assert.deepEqual(frame.entities[1].order, [85, 13, 8, 0]);
  assert.equal(frame.entities[1].queuedOrders, 1);
  assert.equal(frame.seed, 1404132564);
  const restored = createScenario(fixture);
  restored.load(s.save());
  for (let i = 0; i < 15; i++) {
    s.tick();
    restored.tick();
    assert.deepEqual(snapshot(restored), snapshot(s));
    if (s.tickCount === 132) {
      const f = snapshot(s);
      assert.deepEqual(f.entities[1].order, [1, 10, 11, 0]);
      assert.equal(f.entities[1].queuedOrders, 0);
      assert.equal(f.seed, 398422183);
    }
  }
});

function cloudSimulation(name, ticks) {
  const f = cloudScenarios.find(f => f.name === name),
    s = createScenario(f);
  while (s.tickCount < ticks) {
    for (const c of f.commands ?? [])
      if (c.tick === s.tickCount + 1)
        s.issue([c.id], c.kind, { x: c.x, y: c.y }, s.byId(c.id).owner);
    s.tick();
  }
  return s;
}
test('native radiation keeps path costs through fading and removes them at expiry', () => {
  const s = cloudSimulation('cloud-empty', 7);
  assert.deepEqual(snapshot(s).clouds, [[14, 10, 40, 5, 2, 137]]);
  assert.equal(s.seed, 104650363);
  for (let i = 7; i < 21; i++) s.tick();
  assert.deepEqual(snapshot(s).clouds, [[14, 10, 40, 0, 2, 138]]);
  assert.equal(snapshot(s).pathCosts.length, 42);
  assert(snapshot(s).pathCosts.every(c => c[3] === 11));
  const restored = createScenario(cloudScenarios.find(f => f.name === 'cloud-empty'));
  restored.load(s.save());
  for (let i = 0; i < 6; i++) {
    s.tick();
    restored.tick();
    assert.deepEqual(snapshot(restored), snapshot(s));
  }
  assert.deepEqual(snapshot(s).clouds, []);
  assert.deepEqual(snapshot(s).pathCosts, []);
});
test('native radiation spares aircraft and overlapping final pulses do not hit new scraps twice', () => {
  const aircraft = snapshot(cloudSimulation('cloud-victim-9', 21));
  assert.equal(aircraft.entities[1].hp, 150);
  const overlap = snapshot(cloudSimulation('cloud-overlap', 21));
  assert.equal(overlap.entities[2].alive, false);
  assert.equal(overlap.entities[3].hp, 88);
  assert.equal(overlap.entities[3].resource, 17728);
  assert.equal(overlap.seed, 1801894154);
});
test('native Chaos impact creates ten moving scatter projectiles for the next effect pass', () => {
  const f = snapshot(cloudSimulation('cloud-victim-6', 30));
  const shards = f.projectiles.filter(p => [153, 155, 157].includes(p[0]));
  assert.equal(shards.length, 10);
  assert.deepEqual(
    shards[0],
    [153, 0, 1, 2, 25, 12, 10, 11, 691, 239, 596, 250, 681, 234, 6, 5, -73, 22, -168, 0, 0],
  );
  assert.equal(f.seed, 1444313927);
});

function automaticCloud(name, ticks) {
  const s = createScenario(autoCloudScenarios.find(f => f.name === name));
  for (let i = 0; i < ticks; i++) s.tick();
  return s;
}
test('native automatic radiation selects concentrated targets and avoids friendly splash', () => {
  for (const [name, order, seed] of [
    ['spread', [88, 14, 9, 0], 2049191558],
    ['tie', [88, 7, 10, 0], 27766815],
    ['friendly', [88, 16, 10, 0], 1211692247],
    ['blocked-friendly', [1, 10, 10, 0], 1932300325],
  ]) {
    const f = snapshot(automaticCloud(`auto-cloud-${name}`, 3));
    assert.deepEqual(f.entities[0].order, order);
    assert.equal(f.seed, seed);
    assert.equal(f.entities[0].queuedOrders, name === 'blocked-friendly' ? 0 : 1);
  }
});
test('native automatic radiation waits for existing cloud costs to clear, including after save/load', () => {
  const s = automaticCloud('auto-cloud-existing-cloud', 12);
  const restored = automaticCloud('auto-cloud-existing-cloud', 0);
  restored.load(s.save());
  assert.equal(s.byId(2).energy, 210 * 65536);
  assert.equal(snapshot(s).clouds.length, 1);
  for (let tick = 13; tick <= 36; tick++) {
    s.tick();
    restored.tick();
    // Save files omit transient projectile trails; compare persistent simulation state.
    const { trails: restoredTrails, ...actual } = snapshot(restored);
    const { trails: liveTrails, ...expected } = snapshot(s);
    assert.deepEqual(actual, expected);
    if (tick < 30) assert.notEqual(s.byId(2).order?.kind, 'radioactiveCloud');
    if (tick === 30) {
      const f = snapshot(s);
      assert.deepEqual(f.entities[1].order, [88, 13, 8, 0]);
      assert.equal(f.entities[1].queuedOrders, 1);
      assert.equal(f.seed, 2524143);
    }
  }
});
test('native ordinary movement searches around cloud costs instead of using the Airstrike bypass', () => {
  const f = snapshot(automaticCloud('auto-cloud-victim-30', 9));
  assert.equal(f.pathBudget, 6);
  assert.deepEqual(f.entities[1].facing, [0, 14, 0, 0]);
  assert.equal(f.seed, 1590667981);
});

function gasSimulation(name, ticks) {
  const f = gasScenarios.find(f => f.name === name),
    s = createScenario(f);
  while (s.tickCount < ticks) {
    for (const c of f.commands ?? [])
      if (c.tick === s.tickCount + 1)
        s.issue(
          [c.id],
          c.kind,
          c.targetId ? s.byId(c.targetId) : s.cellOf(s.byId(c.id)),
          s.byId(c.id).owner,
        );
    s.tick();
  }
  return s;
}
test('native gas rolls the flee destination twice and damages occupied cells during movement', () => {
  const s = gasSimulation('gas-friendly-ground', 3);
  assert.equal(s.seed, 430240616);
  assert.deepEqual(snapshot(s).entities[1].order, [24, 14, 13, 0]);
  while (s.tickCount < 27) s.tick();
  assert.equal(s.byId(2).hp, 275);
  assert.equal(gasSimulation('gas-friendly-air', 15).byId(2).hp, 195);
});
test('native gas visits clockwise cells, spares Vampires and damages friendly units', () => {
  const f = snapshot(gasSimulation('gas-multiple-victims', 3));
  assert.equal(f.seed, 611311369);
  assert.deepEqual(
    f.entities.slice(1).map(e => [e.hp, e.order]),
    [
      [475, [24, 13, 12, 0]],
      [295, [24, 7, 10, 0]],
      [475, [24, 8, 9, 0]],
      [250, [1, 9, 10, 0]],
    ],
  );
});
test('native gas lasts 60 pulses and retains path costs until fade ends at tick 195', () => {
  const s = gasSimulation('gas-empty', 1);
  assert.deepEqual(snapshot(s).gasClouds, [[10, 10, 25, 60, 1, 137]]);
  assert.equal(s.seed, 16307);
  while (s.tickCount < 180) s.tick();
  assert.deepEqual(snapshot(s).gasClouds, [[10, 10, 25, 0, 1, 138]]);
  const restored = gasSimulation('gas-empty', 0);
  restored.load(s.save());
  while (s.tickCount < 195) {
    s.tick();
    restored.tick();
    assert.deepEqual(snapshot(restored), snapshot(s));
    if (s.tickCount < 195) assert.equal(snapshot(s).pathCosts.length, 18);
  }
  assert.deepEqual(snapshot(s).gasClouds, []);
  assert.deepEqual(snapshot(s).pathCosts, []);
});
test('gas damage and flee movement survive save/load during an active pulse sequence', () => {
  const s = gasSimulation('gas-friendly-ground', 3),
    restored = gasSimulation('gas-friendly-ground', 0);
  restored.load(s.save());
  while (s.tickCount < 40) {
    s.tick();
    restored.tick();
    assert.deepEqual(snapshot(restored), snapshot(s));
  }
});
