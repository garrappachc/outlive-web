import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Simulation, FACTORIES } from '../public/simulation.mjs';
import { parseUnitMetadata, parseResearch } from '../tools/metadata.mjs';
import { contextCommand, attackClickTarget } from '../public/ui/context-command.mjs';
import { hitsEntity, hitTestWorld, pickWorld } from '../public/ui/hit-test.mjs';
import {
  statSlots,
  researchNoticeText,
  researchList,
  researchRow,
  researchDone,
  thumbAt,
  intelProgress,
} from '../public/hud.mjs';
import { researchScore } from '../public/sim/research-choice.mjs';
import { paletteColor } from '../public/ui/assets.mjs';
import { game as client } from '../public/ui/state.mjs';

const raw = name => fs.readFileSync(new URL(`../public/assets/raw/${name}.bin`, import.meta.url)),
  types = parseUnitMetadata(raw('INFOTIPO')),
  research = parseResearch(raw('RESEARCH')),
  strings = JSON.parse(fs.readFileSync(new URL('../public/assets/string.json', import.meta.url))),
  hud = JSON.parse(
    fs.readFileSync(new URL('../public/assets/interface/hud-rob-640.json', import.meta.url)),
  ),
  gates = JSON.parse(
    fs.readFileSync(new URL('../public/assets/research_button.json', import.meta.url)),
  ),
  rangeMask = new Uint8Array(raw('GUARD_MSK')).subarray(0, 16384),
  move = new Uint8Array(raw('MOVE'));
const intelligence = JSON.parse(
  fs.readFileSync(new URL('../public/assets/intelligence.json', import.meta.url)),
);
function game(objects = [], options = {}) {
  return new Simulation(
    {
      width: 40,
      height: 40,
      tiles: Array(1600).fill(0),
      source: { filename: 'todo-fixture' },
      objects,
      players: [
        { id: 0, faction: 1, credits: 100000 },
        { id: 1, faction: 0, credits: 100000 },
      ],
    },
    types,
    { ai: false, fog: false, research, rangeMask, move, intelligence, ...options },
  );
}
const ticksUntil = (s, done, limit = 1500) => {
  for (let i = 0; i < limit && !done(); i++) s.tick();
  assert.ok(done(), 'condition reached within simulation tick limit');
};

test('Tempest production matches native order 8, INFOTIPO HOT 117 and research gate', () => {
  const s = game(),
    basic = s.add(37, 0, 10, 10),
    advanced = s.add(38, 0, 20, 20);
  assert.ok(s.type(basic).buttons[0].includes(117));
  assert.equal(hud.hotspots.find(h => h.i === 117).text, 'Tempest');
  assert.ok(gates[117].includes(99));
  assert.ok(FACTORIES[37].includes(28));
  assert.ok(!FACTORIES[38].includes(28));
  assert.equal(s.produce(basic.id, 28), 'Research required.');
  s.players[0].research.push(99);
  assert.equal(s.produce(basic.id, 28), true);
  assert.equal(s.produce(advanced.id, 28), 'Select the required factory.');
  basic.queue[0].progress = 1;
  s.manufacture(basic, s.type(basic), s.players[0]);
  assert.ok(s.owned().some(e => e.type === 28));
});

test('one HQ, Research Lab, Intelligence/Control/Tech/Information Center per owner, refused on arrival', () => {
  for (const type of [12, 19, 21, 36, 44, 46]) {
    const s = game(),
      robot = s.types.get(type).faction === 1;
    s.add(type, 0, 10, 10);
    for (const r of research) if (r.available) s.players[0].research.push(r.id);
    assert.equal(s.canPlace(type, 25, 25), true, 'placement does not check the slot (0x436740)');
    const builder = s.add(robot ? 25 : 0, 0, 22, 25);
    assert.equal(s.build(builder.id, type, 25, 25), true, 'nor does the order');
    const credits = s.players[0].credits;
    ticksUntil(s, () => !builder.order);
    assert.equal(s.players[0].credits, credits, 'nothing paid');
    assert.equal(s.owned(0).filter(e => e.type === type).length, 1);
    assert.ok(builder.hp > 0, 'a Morpher is not consumed');
    assert.equal(s.events.at(-1).sound, 0x3a0, 'arrival refusal plays the native denial sound');
  }
});

test('construction credit and building-limit refusals sound only for the local player', () => {
  for (const owner of [0, 1]) for (const robot of [false, true]) for (const limit of [false, true]) {
    const s = game(), type = robot ? 37 : 22,
      builder = s.add(robot ? 25 : 0, owner, 22, 25);
    if (limit) for (let i = 0; i < 100; i++) s.add(type, owner, 10, 10);
    s.players[owner].credits = limit ? 10000 : 0;
    builder.order = { kind: 'construct', type, x: 25, y: 25 };
    builder.dir = 6; // Human docking quadrant 3.
    s.startConstruction(builder, s.players[owner]);
    assert.equal(builder.order, null);
    assert.ok(builder.hp > 0);
    const failures = s.events.filter(e => e.sound === 0x3a0);
    assert.equal(failures.length, owner === s.player ? 1 : 0);
    if (failures.length) assert.equal(failures[0].text,
      limit ? 'Building limit reached.' : 'Not enough credits.');
  }
});

test('native research panel lists only technologies supported by each laboratory', () => {
  const s = game(),
    lab = s.add(19, 0, 8, 8),
    tech = s.add(44, 0, 20, 20);
  assert.ok(s.researchOptions(lab).length > 4, 'Research Lab has a browsable list');
  assert.ok(s.researchOptions(tech).length > 4, 'Tech Center has a browsable list');
  assert.ok(s.researchOptions(lab).every(r => r.faction === s.type(lab).faction));
  assert.ok(s.researchOptions(tech).every(r => r.faction === s.type(tech).faction));
  const labOnly = research.find(r => r.faction === s.type(lab).faction && r.types.includes(19));
  assert.equal(s.startResearch(tech.id, labOnly.id), 'Cannot research here.');
});

test('defensive buildings turn toward the target when they fire', () => {
  const s = game(),
    tower = s.add(18, 0, 10, 10),
    target = s.add(6, 1, 14, 10);
  const weapon = s.weapons(tower, target)[0];
  assert.ok(weapon);
  assert.equal(tower.wantDir, undefined);
  tower.dir = 0;
  assert.equal(s.aimed(tower, target, weapon, false), false, 'facing north, it cannot fire yet');
  assert.equal(tower.wantDir, 4, 'tower aims east at its target');
  tower.dir = 4;
  assert.equal(s.aimed(tower, target, weapon, false), true, 'it fires once it faces the target');
});

for (const carrierType of [8, 32]) {
  for (const direction of ['pickup', 'board'])
    test(`${carrierType}: contextual ${direction} uses the native rendezvous`, () => {
      const s = game(),
        c = s.add(carrierType, 0, 8, 8, { alt: 0 }),
        u = s.add(26, 0, 18, 18);
      const result =
        direction === 'pickup' ? contextCommand(s, [c.id], u) : contextCommand(s, [u.id], c);
      assert.equal(result, true);
      if (direction === 'pickup') {
        assert.equal(c.order.kind, 'pickup');
        assert.deepEqual(c.goal, { x: 18, y: 16 });
        assert.equal(u.order, null, 'distant passenger keeps its order until carrier approaches');
      } else {
        assert.equal(u.order.kind, 'board');
        assert.deepEqual(u.goal, { x: 8, y: 10 });
      }
      ticksUntil(s, () => !!u.carriedBy);
      assert.equal(u.carriedBy, c.id);
      assert.deepEqual(c.passengers, [u.id]);
      assert.equal(s.seen(u), false);
      ticksUntil(s, () => c.order === null);
      assert.equal(c.alt, 0);
    });
}

test('Twister Improvement allows radius one around the offset docking cell', () => {
  const s = game(),
    c = s.add(32, 0, 10, 10, { alt: 0 }),
    u = s.add(26, 0, 11, 12);
  s.pickUp(c.id, u.id);
  c.path = [];
  assert.equal(s.orderDecision(c), 2);
  assert.equal(u.carriedBy, undefined);
  s.players[0].research.push(110);
  assert.equal(s.orderDecision(c), 0);
  s.transportTick(c);
  assert.equal(u.carriedBy, c.id);
});

test('loading rejects aircraft, enemies, hologram carriers and exhausted weight/slot capacity', () => {
  const s = game(),
    c = s.add(8, 0, 8, 8, { alt: 0 }),
    u = s.add(26, 0, 10, 10),
    enemy = s.add(26, 1, 12, 12),
    air = s.add(33, 0, 14, 14);
  assert.equal(contextCommand(s, [c.id], enemy), null);
  assert.equal(contextCommand(s, [c.id], air), null);
  c.hologram = true;
  assert.notEqual(contextCommand(s, [c.id], u), true);
  c.hologram = false;
  c.passengers = Array(6).fill(u.id);
  assert.notEqual(contextCommand(s, [c.id], u), true);
  c.passengers = [s.add(7, 0, 15, 15).id];
  assert.notEqual(contextCommand(s, [c.id], u), true);
});

test('right-click repair accepts damaged robots only, retaining other units orders', () => {
  const s = game(),
    f = s.add(45, 0, 20, 20),
    robot = s.add(26, 0, 15, 20),
    full = s.add(27, 0, 15, 21),
    human = s.add(6, 0, 15, 22),
    hologram = s.add(26, 0, 15, 23, { hologram: true });
  robot.hp--;
  human.hp--;
  hologram.hp--;
  assert.equal(contextCommand(s, [robot.id, full.id, human.id, hologram.id], f), true);
  assert.equal(robot.order.kind, 'repairUnit');
  for (const e of [full, human, hologram]) assert.equal(e.order, null);
  assert.notEqual(contextCommand(s, [robot.id], f), true, 'duplicate repair order refused');
  const enemy = s.add(45, 1, 30, 30);
  assert.equal(contextCommand(s, [robot.id], enemy), null);
  s.efficiency = () => 256;
  ticksUntil(s, () => robot.repairFacility === f.id);
  assert.equal(robot.repairFacility, f.id);
  assert.equal(s.seen(robot), false, 'native repair state is hidden from map and selection');
  ticksUntil(s, () => robot.hp === robot.maxHp);
  assert.equal(s.players[0].repairsStarted, 1);
});

test('repair visitors remain removed until restored; a dying facility releases them (0x4edfc0/0x403c50)', () => {
  const s = game(),
    f = s.add(45, 0, 20, 20),
    robot = s.add(26, 0, 20, 20);
  robot.hp -= 100;
  assert.equal(contextCommand(s, [robot.id], f), true);
  ticksUntil(s, () => robot.repairFacility === f.id);
  assert.equal(robot.repairFacility, f.id);
  assert.equal(robot.carriedBy, f.id);
  assert.equal(robot.ordersEnabled, false);
  assert.equal(s.seen(robot), false);
  assert.equal(s.watching(robot), false);
  assert.equal(s.canSee(1, robot), false);
  s.callForHelp(robot, s.add(26, 1, 21, 21));
  assert.equal(robot.order, null, 'removed visitors cannot answer help calls');
  f.hp = 0;
  s.onDeath(f);
  assert.equal(robot.repairFacility, undefined);
  assert.equal(robot.carriedBy, undefined);
  assert.equal(robot.ordersEnabled, true);
  assert.equal(s.seen(robot), true);
  assert.equal(s.watching(robot), true);
  assert.equal(s.canSee(1, robot), true);
  assert.deepEqual(f.repairSlots, []);
});

test('extraction counter counts actual ore, uses ore-type divisor, caps and survives saving', () => {
  for (const buildingType of [16, 17, 40, 41])
    for (const [oreType, divisor] of [60, 90, 40].entries()) {
      const s = game(),
        b = s.add(buildingType, 0, 10, 10, { richness: 100, oreType });
      const before = s.players[0].credits;
      if ([17, 41].includes(buildingType)) {
        s.process(b, s.type(b), s.players[0]);
        assert.equal(s.players[0].credits - before, Math.floor(b.oreMined / divisor));
      } else assert.equal(s.mine(b, s.type(b), 7).ore, 7);
      const first = b.oreMined;
      s.mine(b, s.type(b), 3);
      assert.equal(b.oreMined, first + 3);
      const slot = () =>
        statSlots(s, s.entity(b.id), true).find(x => x.tip === 'Credits Already Extracted');
      assert.equal(slot().value, String(Math.floor(b.oreMined / divisor)));
      const saved = s.save();
      s.load(saved);
      assert.equal(s.entity(b.id).oreMined, first + 3);
      s.entity(b.id).oreMined = 10000000 * divisor;
      assert.equal(slot().value, '9999999');
    }
});

test('destroyed extractors and processors restore their neutral mine payload', () => {
  for (const type of [16, 17, 40, 41]) {
    const s = game(),
      building = s.add(type, 0, 15, 15, { richness: 31, oreType: 2 });
    building.hp = 0;
    s.onDeath(building);
    const mine = s.entities.find(e => e.type === 255 && e.x === 15 && e.y === 15 && e.hp > 0);
    assert.ok(mine, `type ${type} restores a mine`);
    assert.equal(mine.owner, 8);
    assert.equal(mine.richness, 31);
    assert.equal(mine.oreType, 2);
  }
});

test('neutral Abominables hatch, then roam to cells within four of their own (0x4ed110, 0x4ece20)', () => {
  const s = game(),
    abominable = s.add(50, 8, 20, 20);
  assert.equal(abominable.hatch, 10, 'part 1 animation 2: nine frames, then the 0xfd hold');
  for (let i = 0; i < 10; i++) s.tick();
  assert.deepEqual(abominable.order, { kind: 'roam', x: 20, y: 20 });
  assert.equal(abominable.abState, 0x1a);
  for (let i = 0; i < 3000 && abominable.order.x === 20 && abominable.order.y === 20; i++) s.tick();
  assert.ok(abominable.order.x !== 20 || abominable.order.y !== 20, 'a new roaming cell');
  assert.ok(Math.abs(abominable.order.x - 20) <= 5 && Math.abs(abominable.order.y - 20) <= 5);
});

test('Builder repair work drives the native crane animation state', () => {
  const s = game(),
    builder = s.add(0, 0, 12, 12),
    target = s.add(22, 0, 13, 12, { hp: 50 });
  target.hp = Math.floor(target.maxHp / 2);
  builder.order = { kind: 'repair', targetId: target.id, x: target.x, y: target.y };
  s.refreshObstacles();
  for (let i = 0; i < 200 && builder.workTick === undefined; i++) s.tick();
  assert.equal(builder.workTick, s.tickCount);
  assert.ok([2, 3].includes(builder.craneAnim));
});

test('a gatherer final partial load counts only the ore transferred', () => {
  const s = game(),
    b = s.add(16, 0, 15, 15, { richness: 100 });
  const moved = s.mine(b, s.type(b), 3).ore;
  assert.equal(moved, 3);
  assert.equal(b.oreMined, 3);
});

test('native masks select an aircraft over a building and preserve transparent misses', () => {
  const s = game(),
    b = s.add(12, 0, 15, 15),
    u = s.add(8, 0, 15, 15, { alt: 0 });
  s.refreshObstacles();
  let overlap;
  for (let y = 15 * 24 - 70; y < 15 * 24 + 30 && !overlap; y++)
    for (let x = 15 * 48 - 50; x < 15 * 48 + 70; x++)
      if (hitsEntity(s, u, x, y) && hitsEntity(s, b, x, y) && hitTestWorld(s, x, y)?.id === u.id) {
        overlap = { x, y };
        break;
      }
  assert.ok(overlap, 'real extracted masks overlap');
  assert.equal(hitTestWorld(s, overlap.x, overlap.y).id, u.id);
  u.carriedBy = 999;
  assert.equal(hitTestWorld(s, overlap.x, overlap.y).id, b.id);
  delete u.carriedBy;
  assert.equal(hitsEntity(s, u, u.x * 48 + s.type(u).drawX, u.y * 24 + s.type(u).drawY), false);
});

test('completed labs emit one native Building Completed suggestion, for their owner only', () => {
  for (const type of [19, 44]) {
    const s = game(),
      lab = s.add(type, 0, 15, 15, { selfBuild: true, progress: 0.99999 });
    assert.equal(s.notices, undefined);
    s.construct(lab, s.type(lab), s.players[0]);
    assert.equal(lab.progress, 1);
    assert.deepEqual(s.notices, [
      { lab: lab.id, kind: 'building', suggest: s.suggestResearch(lab) },
    ]);
    const n = s.notices[0],
      text = researchNoticeText(strings, s.researchInfo, n);
    assert.match(text, /^I suggest that you research/);
    assert.ok(!text.includes('has been completed'));
    assert.equal(s.startResearchGoal(lab.id, n.suggest), true);
    const enemy = s.add(type, 1, 25, 25, { selfBuild: true, progress: 0.99999 });
    s.construct(enemy, s.type(enemy), s.players[1]);
    assert.equal(s.notices.length, 1);
    s.players[0].research = research.map(r => r.id);
    assert.equal(s.suggestResearch(lab), 0);
    assert.equal(
      researchNoticeText(strings, s.researchInfo, { kind: 'building', suggest: 0 }),
      strings[305],
    );
  }
});

test('native scientist priority and goal prerequisites replace file-order suggestions', () => {
  const s = game(),
    lab = s.add(19, 0, 10, 10);
  assert.equal(
    s.suggestResearch(lab),
    50,
    'native priority selects the highest eligible technology',
  );
  const r = id => s.researchInfo.get(id);
  assert.equal(researchScore(s, 0, r(47)), r(47).priority - 100, 'no extractor');
  s.add(16, 0, 25, 25);
  assert.equal(
    researchScore(s, 0, r(47)),
    r(47).priority,
    'extractor enables extraction upgrade priority',
  );
  const suggested = s.suggestResearch(lab);
  assert.equal(s.startResearchGoal(lab.id, 22), true);
  assert.deepEqual(lab.researching, { id: 18, goal: 22 });
  assert.equal(s.players[0].researchDeclined[suggested], 1);
  const completed = [];
  while (lab.researching) {
    const id = lab.researching.id;
    completed.push(id);
    (s.players[0].researchPaid ??= {})[id] = r(id).cost;
    s.advanceResearch(lab, s.players[0]);
  }
  assert.deepEqual(completed, [18, 19, 20, 21, 22]);
  assert.equal(s.notices.length, 1, 'only the final goal completion opens a notice');
  assert.equal(s.notices[0].research, 22);
});

test('maintenance bills fixed-point unit costs and separate quadratic faction surcharges', () => {
  const s = game(),
    p = s.players[0];
  for (const id of [0, 1, 25, 31, 6, 6, 26]) s.add(id, 0, 5, 5);
  // Native 0x435360, 0x4355e0: two human combat units, one robot combat unit.
  const base = [0, 1, 25, 31, 6, 6, 26].reduce(
    (sum, id) => sum + Math.floor((types.find(t => t.id === id).cost * 65536) / 9000),
    0,
  );
  const fixed = base + Math.floor((4 * 10240 * 256) / 9000) + Math.floor((15360 * 256) / 9000);
  const before = p.credits;
  for (let i = 0; i < 100; i++) s.upkeep();
  assert.equal(before - p.credits, Math.floor((fixed * 100) / 65536));
  assert.equal(p.upkeep, ((fixed * 100) % 65536) / 65536);
  const restored = game();
  restored.load(s.save());
  s.upkeep();
  restored.upkeep();
  assert.equal(restored.players[0].credits, p.credits);
  assert.equal(restored.players[0].upkeep, p.upkeep);
});

test('maintenance exempts buildings, biological units, holograms, dead and neutral units', () => {
  const s = game(),
    p = s.players[0];
  for (const id of [12, 19, 11, 49, 50]) s.add(id, 0, 5, 5);
  const hologram = s.add(6, 0, 5, 5, { hologram: true });
  s.add(6, 0, 5, 5, { hp: 0 });
  s.add(6, 8, 5, 5);
  p.maintenanceSetting = 0;
  p.maintenance = 0;
  s.slowCount = 5;
  s.slowTick();
  assert.equal(hologram.maint, 100);
  for (const id of [11, 49, 50]) assert.equal(s.owned().find(e => e.type === id).maint, 100);
  p.maintenanceSetting = 100;
  const before = p.credits;
  s.upkeep();
  assert.equal(p.credits, before);
  assert.equal(p.upkeep, 0);
});

test('transported units still incur upkeep and maintenance drift', () => {
  const s = game(),
    p = s.players[0],
    unit = s.add(26, 0, 5, 5, { carriedBy: 999 });
  p.maintenance = 0;
  s.slowCount = 5;
  s.slowTick();
  assert.equal(unit.maint, 99);
  assert.ok(p.upkeep > 0);
});

test('maintenance preserves fractions through poverty, recovery and a zero budget', () => {
  const s = game(),
    p = s.players[0];
  p.credits = 0;
  p.upkeep = 0.5;
  s.upkeep();
  assert.equal(p.maintenance, 0);
  assert.equal(p.upkeep, 0.5);
  p.credits = 1;
  p.upkeep = 2.5;
  s.upkeep();
  assert.equal(p.maintenance, 50);
  assert.equal(p.credits, 0);
  assert.equal(p.upkeep, 0.5);
  p.credits = 10;
  p.maintenanceSetting = 0;
  s.add(6, 0, 5, 5);
  s.upkeep();
  assert.equal(p.credits, 10);
  assert.equal(p.upkeep, 0.5);
  assert.equal(p.maintenance, 0);
  p.maintenanceSetting = 70;
  s.upkeep();
  assert.equal(p.maintenance, 70);
});

test('native eight-level tint blends RGB565 channels with the original integer rounding', async () => {
  const { blend565 } = await import('../public/ui/effect-blend.mjs');
  for (const background of [0, 0xffff, 0x1234, 0x7bef])
    for (const color of [0, 0xffff, 0x7eff]) {
      const channels = value => [value >> 11, (value >> 5) & 63, value & 31];
      for (let level = 0; level < 8; level++) {
        const expected = channels(background).map((b, i) => {
          const c = channels(color)[i];
          return [
            b + (c >> 3) - (b >> 3),
            b + (c >> 2) - (b >> 2),
            (b >> 1) + (b >> 3) + (c >> 2) + (c >> 3),
            (b >> 1) + (c >> 1),
            (b >> 2) + (b >> 3) + (c >> 1) + (c >> 3),
            (b >> 2) + c - (c >> 2),
            (b >> 3) + c - (c >> 3),
            c,
          ][level];
        });
        assert.deepEqual(channels(blend565(background, color, level)), expected);
      }
    }
});

test('radioactive clouds fade to half coverage while leak clouds retain only one eighth', async () => {
  const { cloudTransparency, paletteBlend565 } = await import('../public/ui/effect-blend.mjs'),
    radioactive = types.find(t => t.id === 162),
    leak = types.find(t => t.id === 171);
  assert.deepEqual(
    [0, 1, 2, 3, 40].map(age => cloudTransparency(radioactive, age)),
    [7, 6, 5, 4, 4],
  );
  assert.deepEqual(
    [0, 1, 2].map(age => cloudTransparency(radioactive, age, true)),
    [5, 6, 7],
  );
  assert.equal(cloudTransparency(leak, 40), 7);
  // At 50% coverage, foreground palette bank 4 + half of the background.
  assert.equal(paletteBlend565(0xffff, 0x6201, 4), 0x6201 + 0x7bef);
  // Leak opacity is 1/8; bank 7 + background minus one eighth.
  assert.equal(paletteBlend565(0xffff, 0x08a0, 7), 0x08a0 + 0xffff - 0x18e3);
});

test('radioactive cloud keeps its looping body through damage pulses and fades independently', () => {
  const s = game();
  s.impact({ type: 160, owner: 0, tx: 15, ty: 15, attack: 1, cloud: { ticks: 5, radius: 2 } });
  assert.equal(s.clouds.length, 1);
  assert.equal(s.clouds[0].start, 0);
  assert.equal(s.effects.filter(f => f.type === 162).length, 0, 'no opaque one-shot duplicate');
  for (let i = 0; i < 4; i++) {
    s.tickCount += 3;
    s.cloudTick();
  }
  assert.equal(s.clouds.length, 1);
  const restored = game();
  restored.load(s.save());
  assert.deepEqual(restored.clouds, s.clouds);
  s.tickCount += 3;
  s.cloudTick();
  const fade = s.clouds[0];
  assert.equal(fade.fadeAnimation, 2);
  assert.equal(fade.start, 0, 'body animation keeps its phase');
  assert.equal(fade.fadeStart, 15, 'transparency starts its own fade');
  assert.equal(s.pathCost(0, 15, 15), 11, 'fade still obstructs paths');
  restored.load(s.save());
  for (let i = 0; i < 4; i++) { s.cloudFadeTick(); restored.cloudFadeTick(); }
  assert.equal(s.clouds.length, 0);
  assert.equal(s.pathCost(0, 15, 15), 1);
  assert.deepEqual(restored.clouds, s.clouds);
  assert.deepEqual(restored.pathCosts, s.pathCosts);
});

test('native salvage chances cover light, heavy and gatherer units with exact ore bounds', () => {
  for (const [id, outcomes, drops] of [
    [0, 3, 1],
    [2, 3, 1],
    [3, 3, 1],
    [4, 3, 1],
    [5, 3, 1],
    [25, 3, 1],
    [26, 3, 1],
    [27, 3, 1],
    [28, 3, 1],
    [1, 4, 3],
    [6, 4, 3],
    [7, 4, 3],
    [29, 4, 3],
    [30, 4, 3],
    [31, 4, 3],
  ]) {
    for (let roll = 0; roll < outcomes; roll++) {
      const s = game(),
        unit = s.add(id, 0, 10, 10),
        calls = [];
      s.random = n => {
        calls.push(n);
        return calls.length === 1 ? roll : n - 1;
      };
      // This test isolates salvage rolls from the preceding death-effect sound.
      s.deathEffects = () => [];
      s.applyDamage(unit, 100000, 1);
      const scrap = s.entities.find(e => e.type === 256);
      assert.equal(!!scrap, roll < drops, `type ${id}, roll ${roll}`);
      assert.equal(calls[0], outcomes);
      if (!scrap) continue;
      let ore = 19999;
      while (Math.floor(ore / 40) > s.type(unit).cost) ore >>= 1;
      assert.equal(scrap.resource, ore);
      assert.equal(scrap.hp, Math.floor(ore / 200));
      assert.equal(scrap.owner, 8);
      assert.equal(scrap.scrapVariant, 3);
      assert.equal(s.blocked(10, 10), true);
    }
  }
});

test('salvage excludes aircraft, buildings, holograms, removed units, mine kills and occupied cells', () => {
  for (const [type, extra, source, blocked, disabled] of [
    [8, {}, null, false, false],
    [12, {}, null, false, false],
    [50, {}, null, false, false],
    [6, { hologram: true }, null, false, false],
    [6, { sold: true }, null, false, false],
    [6, { carriedBy: 99 }, null, false, false],
    [6, {}, 79, false, false],
    [6, {}, null, true, false],
    [6, {}, null, false, true],
    [1, { infiltratorId: 99 }, null, false, false],
  ]) {
    const s = game(),
      e = s.add(type, 0, 10, 10);
    Object.assign(e, extra);
    s.random = () => 0;
    // A constant roll would keep the debris disc (0x4dc7a0) rejecting forever.
    s.deathEffects = () => [];
    s.players[0].noScraps = disabled;
    if (blocked) s.add(6, 0, 10, 10);
    s.applyDamage(e, 100000, 1, null, source);
    assert.equal(
      s.entities.some(e => e.type === 256),
      false,
    );
  }
});

test('salvage ore survives save/load and damage removes ore in proportion to HP', () => {
  const s = game(),
    unit = s.add(7, 0, 10, 10);
  s.random = () => 0;
  s.applyDamage(unit, 100000, 1);
  const scrap = s.entities.find(e => e.type === 256),
    before = scrap.resource;
  s.applyDamage(scrap, 3);
  assert.equal(scrap.resource, before - 600);
  const copy = game();
  copy.load(s.save());
  assert.equal(copy.entity(scrap.id).resource, scrap.resource);
  assert.equal(copy.entity(scrap.id).scrapVariant, 0);
  const g = s.add(1, 0, 11, 10, { dir: 8 });
  s.issue([g.id], 'gather', scrap);
  ticksUntil(s, () => g.cargo > 0);
  assert.ok(scrap.resource < before - 600);
});

test('map salvage loads exact ore and its appearance independently of stored HP', () => {
  const raw = Array(13).fill(0);
  raw[0] = 40;
  raw[4] = 19999 & 255;
  raw[5] = 19999 >> 8;
  raw[8] = 7;
  const s = game([{ type: 256, owner: 8, x: 10, y: 10, raw }]);
  const scrap = s.entities[0];
  assert.equal(scrap.resource, 19999);
  assert.equal(scrap.hp, 40);
  assert.equal(scrap.scrapVariant, 3);
  assert.equal(scrap.oreType, 2);
});

test('trees accept direct attack commands, use building weapon masks and never auto-aggro', () => {
  for (let type = 224; type <= 254; type++) {
    const s = game(),
      tank = s.add(6, 0, 10, 10),
      tree = s.add(type, 8, 12, 10);
    assert.equal(attackClickTarget(s, tree), true);
    assert.equal(s.targetClass(tree), 4);
    assert.equal(s.canAttack(tank, tree), false);
    assert.equal(s.canAttack(tank, tree, true), true);
    assert.equal(s.issue([tank.id], 'attack', tree), 1);
    ticksUntil(s, () => tree.hp <= 0);
    assert.equal(s.blocked(12, 10), false);
    assert.ok(
      s.effects.some(e => e.type === 88),
      'native tree destruction effect',
    );
  }
  const s = game(),
    tank = s.add(6, 0, 10, 10);
  for (const type of [255, 256]) {
    const resource = s.add(type, 8, 12, 10);
    assert.equal(attackClickTarget(s, resource), false);
    assert.equal(s.canAttack(tank, resource), false);
    resource.hp = 0;
  }
  const tree = s.add(224, 8, 14, 10),
    aa = s.add(43, 0, 10, 12);
  assert.equal(s.canAttack(aa, tree, true), false, 'air-only weapons cannot hit trees');
  assert.equal(s.add(244, 8, 15, 10).hp, 25, 'dead trees start at their native burnt HP');
});

test('production searches around an occupied air exit (0x4d1870)', () => {
  const s = game(),
    factory = s.add(14, 0, 10, 10, { progress: 1 }),
    t = s.type(factory),
    sx = 10 + (t.spawnX || 0),
    sy = 10 + (t.spawnY || 0);
  // A ground unit alone at the exit cell must not stop an aircraft spawning there (different layer).
  s.add(0, 8, sx, sy);
  const blockingAir = s.add(9, 8, sx, sy, { alt: 46 });
  s.players[0].research.push(21); // Chopper's research gate
  assert.equal(s.produce(factory.id, 9, 0), true);
  ticksUntil(s, () => s.entities.some(e => e.type === 9 && e !== blockingAir), 3000);
  const spawned = s.entities.find(e => e.type === 9 && e !== blockingAir);
  assert.deepEqual([spawned.x, spawned.y], [sx - 1, sy - 1]);
  assert.equal(s.unitCells.get(s.cellKey(spawned, sx - 1, sy - 1)), spawned.id);
});

test('spawned units avoid a cell another unit has reserved to step into', () => {
  const s = game(),
    factory = s.add(14, 0, 10, 10, { progress: 1 }),
    t = s.type(factory),
    sx = 10 + (t.spawnX || 0),
    sy = 10 + (t.spawnY || 0),
    walker = s.add(0, 0, sx - 2, sy);
  s.issue([walker.id], 'move', { x: sx + 4, y: sy }, 0);
  // The walker stands short of the exit cell but already holds it (Purple's two stuck Morphers).
  ticksUntil(s, () => walker.next?.x === sx && walker.next?.y === sy && Math.round(walker.x) !== sx);
  const spot = s.freeGround(sx, sy);
  assert.ok(spot.x !== sx || spot.y !== sy, 'the reserved exit cell is not free');
  // A unit just created holds its cell before the next occupancy refresh.
  const fresh = s.add(0, 0, spot.x, spot.y);
  assert.equal(s.unitCells.get(s.cellKey(fresh, spot.x, spot.y)), fresh.id);
  // 0x4fc800 walks the ring clockwise from the top-left: with the cell and the top row taken,
  // the right column comes before the left one.
  for (const dx of [-1, 0, 1]) s.add(0, 0, 20 + dx, 19);
  s.add(0, 0, 20, 20);
  assert.deepEqual(s.freeGround(20, 20), { x: 21, y: 20 });
});

test('a U-turn at a cell edge ends facing the way the unit now goes (0x4c7930 state 4)', () => {
  const s = game(),
    u = s.add(1, 0, 20, 20);
  s.issue([u.id], 'move', { x: 24, y: 20 }, 0);
  ticksUntil(s, () => u.mv === 4);
  // Sent back from the edge of the next cell: curve east → west, whose first step already turns.
  s.issue([u.id], 'move', { x: 20, y: 20 }, 0);
  s.tick();
  ticksUntil(s, () => u.mv === 4);
  assert.equal(u.dir, 12, 'facing west, so the stop curve runs west to the cell centre');
});

test('a unit moved while at rest holds its occupant id on the cell it now stands on', () => {
  const s = game(),
    u = s.add(26, 0, 10, 10);
  s.issue([u.id], 'move', { x: 12, y: 10 }, 0);
  ticksUntil(s, () => !u.path.length && !u.mv);
  // Moved by something else (teleport, unloading…) without stepping.
  u.x = 14;
  u.y = 12;
  s.refreshUnitCells();
  assert.equal(s.occupants.get(12 * 40 + 14), u.id);
  assert.equal(s.occupants.get(10 * 40 + 12), undefined);
});

test('helpers shooting a building turn on units that shoot back (0x406aa0, 0x40b1a0)', () => {
  const s = game(),
    plant = s.add(22, 0, 14, 10, { progress: 1 }),
    raider = s.add(2, 1, 10, 10),
    mine = s.add(2, 0, 10, 13);
  // Called for help against the plant (order 6) while attack-moving.
  raider.order = { kind: 'attack', targetId: plant.id, x: 14, y: 10, resume: { kind: 'attackMove', x: 20, y: 10 } };
  const before = plant.hp;
  for (let i = 0; i < 150 && mine.hp === mine.maxHp; i++) s.tick();
  assert.ok(mine.hp < mine.maxHp, 'the Explorer that can shoot back is fought');
  const plantHp = plant.hp;
  for (let i = 0; i < 60 && mine.hp > 0; i++) s.tick();
  assert.equal(plant.hp, plantHp, 'the plant is left alone meanwhile');
  assert.ok(plantHp >= before - 30);
});

test('a unit next to a taken goal has arrived, so exploring does not stall (0x4ded30)', () => {
  const s = game(),
    u = s.add(8, 0, 1, 20, { alt: 0 });
  // Exploring toward a cell of the map's outer ring, which no ground unit may enter.
  u.order = { kind: 'explore', x: 0, y: 20 };
  s.pathTo(u, { x: 0, y: 20 });
  for (let i = 0; i < 3; i++) s.tick();
  assert.ok(!u.goal || u.goal.x !== 0, 'the next explore cell is picked');
});

test('an aircraft attacking a building stops in reach, not over it, and the cannon fires back (0x40b1a0)', () => {
  const s = game(),
    cannon = s.add(43, 1, 20, 20, { progress: 1 }),
    carrier = s.add(8, 0, 20, 30, { alt: 0 });
  cannon.hp = carrier.hp = 1e6;
  s.issue([carrier.id], 'attack', cannon, 0);
  ticksUntil(s, () => !carrier.path.length && !s.stepping(carrier) && carrier.y < 29);
  const at = s.cellOf(carrier);
  assert.ok(Math.max(Math.abs(at.x - 20), Math.abs(at.y - 20)) >= 1, 'it stops in reach, never over the cannon');
  assert.equal(cannon.autoTarget, carrier, 'so the Anti-Aircraft Cannon can pick it');
});

test('an attacker stops at the first cell in reach, whatever +0x6d holds (0x4c7930 state 4 → 0x40b1a0)', () => {
  const s = game(),
    tank = s.add(6, 0, 18, 20),
    enemy = s.add(6, 1, 30, 20);
  enemy.hp = 1e6;
  s.issue([tank.id], 'attack', enemy, 0);
  ticksUntil(s, () => tank.x > 19 && !tank.path.length && !s.stepping(tank));
  assert.equal(tank.x, 25, 'range 5: the cell 5 short of the target, not one past it');
});

test('a helper that acquires a target on the way stops there instead of heading on (0x40b1a0)', () => {
  const s = game(),
    helper = s.add(6, 0, 5, 10),
    near = s.add(6, 1, 10, 15),
    far = s.add(6, 1, 15, 10);
  near.hp = far.hp = 1e6;
  helper.order = { kind: 'attack', targetId: far.id, x: 15, y: 10, resume: { kind: 'move', x: 5, y: 10 }, home: { x: 5, y: 10 } };
  s.pathTo(helper, far);
  ticksUntil(s, () => helper.autoTarget === near);
  ticksUntil(s, () => !helper.path.length && !s.stepping(helper));
  assert.ok(helper.x < 10, `it stays to fight the Tank it met (x ${helper.x}), short of the far one's reach`);
});

test('the computer planner leaves units fighting from a standstill alone (0x46bb30, 0x46c3e0)', () => {
  const s = game(),
    raider = s.add(26, 1, 10, 10),
    idle = s.add(26, 1, 30, 30);
  s.add(22, 0, 12, 10, { progress: 1 });
  s.tick();
  assert.ok(raider.autoTarget, 'the Raider has acquired the building');
  assert.equal(s.planIdle(raider), false, 'pathStatus 4: fighting, not idle');
  assert.equal(s.planIdle(idle), true);
  s.movementStatus(idle, 2);
  assert.equal(s.planIdle(idle), false, 'blocked retry is not planner-idle even with no preview');
  s.movementStatus(idle, 0);
  idle.autoTarget = raider;
  assert.equal(s.planIdle(idle), true, 'acquisition does not change native status until dispatch');
});

test('a helper gives up once its target leaves attack range + help radius of home (0x40b1a0)', () => {
  const s = game(),
    helper = s.add(6, 0, 10, 10),
    victim = s.add(6, 0, 14, 10),
    // Beyond the helper's own reach (5), within reach + help radius (5) of it.
    enemy = s.add(6, 1, 17, 10);
  s.callForHelp(victim, enemy);
  assert.equal(helper.order?.kind, 'attack');
  assert.deepEqual(helper.order.helpOrigin, { x: 10, y: 10 });
  enemy.x = 35;
  enemy.y = 35;
  s.tick();
  assert.notEqual(helper.order?.kind, 'attack', 'back to its own order');
});

test('aircraft spawn over free landing ground; the Vampire and a full map follow createEntity', () => {
  const s = game();
  s.refreshUnitCells();
  // 0x4fce80: a Chopper wants the ground cell two rows down free (here a ground unit stands on
  // it); 0x4fc660 lets the Vampire spawn there anyway.
  s.add(0, 0, 20, 22);
  assert.deepEqual(s.spawnCell(20, 20, 9), { x: 19, y: 19 });
  assert.deepEqual(s.spawnCell(20, 20, 11), { x: 20, y: 20 });
  // Nor may it come within three rows of the bottom edge.
  assert.notEqual(s.spawnCell(20, 37, 9).y, 37);
  // With no cell free anywhere the unit keeps the cell it was given.
  s.unitCells = { has: () => true };
  assert.deepEqual(s.spawnCell(5, 5, 0), { x: 5, y: 5 });
});

test('Builders demolishing a building step it back down through the construction grids', () => {
  const s = game(),
    hq = s.add(12, 1, 10, 10, { progress: 1 }),
    builder = s.add(0, 1, 10, 10),
    before = s.players[1].credits,
    maxHp = hq.maxHp;
  assert.equal(s.demolishWith([builder.id], hq.id, 1), true);
  ticksUntil(s, () => hq.hp < maxHp, 400);
  assert.notEqual(builder.craneAnim, undefined, 'the Builder docks and works, like a repair');
  assert.ok(
    hq.progress < 1 && hq.progress > 0,
    'reversed construction progress, not HP-quarter damage',
  );
  const stalled = hq.hp;
  builder.order = null; // leaving stalls it, same as construction/repair
  for (let i = 0; i < 50; i++) s.tick();
  assert.equal(hq.hp, stalled);
  // A second Builder adds its own step, same as construction; both take it to completion.
  builder.order = { kind: 'demolish', targetId: hq.id, x: hq.x, y: hq.y };
  s.demolishWith([s.add(0, 1, 11, 10).id], hq.id, 1);
  ticksUntil(s, () => hq.sold, 2000);
  // The Builder that did not take the last step lets go on its next slow tick.
  for (let i = 0; i < 3 && builder.order; i++) s.tick();
  assert.equal(hq.hp, 0);
  assert.ok(s.players[1].credits > before, 'HP lost is refunded as it falls');
  assert.equal(builder.order, null, 'both Builders are released once the HQ is gone');
});

test('loaded Marauders right-clicked on a Control Center take their ore there (order 0x0f)', () => {
  const s = game(),
    cc = s.add(36, 0, 20, 20),
    m = s.add(31, 0, 10, 10);
  assert.equal(contextCommand(s, [m.id], cc), "Can't return without load");
  m.cargo = 500;
  assert.equal(contextCommand(s, [m.id], cc), true);
  assert.equal(m.order.kind, 'gather');
  assert.equal(m.order.depotId, cc.id);
});

test('depots refine each ore type at its own rate, first type first (0x4eeb40)', () => {
  const s = game(),
    p = s.players[0],
    hq = s.add(12, 0, 20, 20),
    rate = types.find(t => t.id === 12).oreRate;
  hq.ores = [59, 900, 400];
  hq.stock = 1359;
  const before = p.credits;
  s.refine(hq, s.type(hq), p);
  // Type 0 holds less than one credit (60 ore), so type 1 refines at 90 ore per credit.
  assert.equal(p.credits - before, Math.floor(rate / 90));
  assert.equal(hq.refineCarry, rate % 90);
  assert.deepEqual(hq.ores, [59, 900 - Math.floor(rate / 90) * 90, 400]);
  assert.equal(hq.stock, hq.ores.reduce((a, b) => a + b));
  hq.ores = [0, 0, 400];
  hq.refineCarry = 0;
  s.refine(hq, s.type(hq), p);
  assert.equal(hq.ores[2], 400 - Math.floor(rate / 40) * 40, 'scraps refine at 40 ore per credit');
});

test('gatherers keep ore types apart from extractor to depot', () => {
  const s = game(),
    g = s.add(1, 0, 5, 5),
    hq = s.add(12, 0, 20, 20);
  g.ores = [100, 50, 0];
  g.cargo = 150;
  g.order = { kind: 'gather', unloading: true, depotId: hq.id, working: true };
  s.gather(g, s.type(g), s.players[0]);
  assert.deepEqual(hq.ores, [100, 0, 0], 'one ore type per slow tick, the first carried');
  s.gather(g, s.type(g), s.players[0]);
  assert.deepEqual(hq.ores, [100, 50, 0]);
  assert.equal(g.cargo, 0);
});

test('laboratory research lists follow the native pages, rows and scroll thumb', () => {
  const s = game([{ type: 44, owner: 0, x: 10, y: 10 }]),
    lab = s.entities.find(e => e.type === 44),
    open = research.filter(r => r.faction === 1 && r.available && !s.researched(0, r.id));
  // Page 14 lists everything still open; page 13 a type's records, researched ones included.
  assert.deepEqual(researchList(s, 1, null), open.map(r => r.id).sort((a, b) => a - b));
  const tech = researchList(s, 1, 36);
  assert.ok(tech.some(id => s.researched(0, id)) && tech.some(id => !s.researched(0, id)));
  // A row needing prerequisites names how many and adds their cost.
  const r = open.find(r => r.prerequisites.some(q => !s.researched(0, q))),
    missing = r.prerequisites.filter(q => !s.researched(0, q) && s.researchInfo.get(q).available),
    row = researchRow(s, lab, r.id),
    cost = [r.id, ...missing].reduce((n, q) => n + s.researchInfo.get(q).cost, 0);
  assert.equal(row.name, `${r.name} (${missing.length})`);
  assert.equal(row.cost.replace(' ', ''), String(cost));
  assert.match(row.time, /^(\d+:)?\d\d:\d\d$/);
  s.players[0].researchPercent = 0;
  assert.equal(researchRow(s, lab, r.id).time, null, 'Stopped');
  // A type button lights up once nothing for its type is left (HOT 467: Control Center).
  assert.equal(researchDone(s, 467), false);
  for (const id of tech) if (!s.researched(0, id)) s.players[0].research.push(id);
  assert.equal(researchDone(s, 467), true);
  assert.equal(researchDone(s, 440), false, 'All Researches never lights up');
  // Thumb: 0 at the top, pinned to the end, proportional between (track 38, thumb 12).
  assert.equal(thumbAt(0, 10, 38, 12), 0);
  assert.equal(thumbAt(5, 10, 38, 12), 26);
  assert.equal(thumbAt(2, 10, 38, 12), 10);
});

test('a building remembered under fog is hit at its remembered place, yielding the live entity', () => {
  const s = game([], { fog: true }),
    b = s.add(12, 1, 15, 15),
    ghost = { ...b };
  s.updateFog?.();
  assert.ok(!s.seen(b), 'out of sight');
  const at = { x: 15 * 48 + 10, y: 15 * 24 };
  let p;
  for (let y = at.y - 60; y < at.y + 30 && !p; y++)
    for (let x = at.x - 60; x < at.x + 60; x++) if (hitsEntity(s, b, x, y)) { p = { x, y }; break; }
  assert.equal(hitTestWorld(s, p.x, p.y), null, 'not visible');
  assert.equal(hitTestWorld(s, p.x, p.y, [ghost]), b, '0x42b6e0: the record yields the entity');
  b.hp = 0;
  assert.equal(hitTestWorld(s, p.x, p.y, [ghost]), null, 'no live entity');
  assert.equal(pickWorld(s, p.x, p.y, [ghost]).record, ghost, 'a destroyed one yields its record (0x42b6e0 result 2)');
});

test('intelligence buildings show native levels, time left and progress (0x4bc730, 0x4b64b0)', () => {
  const s = game(),
    center = s.add(21, 0, 10, 10),
    enemy = s.add(12, 1, 30, 30);
  s.players[0].faction = 0;
  s.players[0].research.push(65, 66, 70);
  s.players[0].credits = 10000;
  const slots = () => statSlots(s, center, true).map(x => [x.icon, x.value]);
  assert.deepEqual(slots().slice(0, 2), [[29, '2'], [30, '1']], 'counts of researched levels');
  assert.equal(s.startMission(center.id, 0, 1), true);
  center.spy.success = false;
  s.advanceIntelligence(center);
  const step = Math.floor((s.efficiency(center) * 100) / intelligence.missions[0].time);
  assert.equal(center.secondsLeft, Math.trunc((25600 - step) / (step * 5)));
  assert.deepEqual(slots().at(-1), [25, `00:${String(center.secondsLeft).padStart(2, '0')}`]);
  assert.deepEqual(intelProgress(s, center, strings), [strings[241], Math.max(1, step >> 8)]);
  const credits = s.players[0].credits;
  s.cancelMission(center);
  assert.equal(s.players[0].credits, credits + intelligence.missions[0].cost, '0x484790 refunds');
  center.training = 2560;
  assert.deepEqual(intelProgress(s, center, strings), [strings[249], 10]);
  assert.equal(statSlots(s, center, true).at(-1).tip, 'Time Remaining for Spy Training');
  delete center.training;
  // 0x4efed0: a mission against an eliminated player is refunded and called off.
  assert.equal(s.startMission(center.id, 3, 1), true);
  s.players[1].defeated = true;
  s.advanceIntelligence(center);
  assert.equal(center.spy, null);
  assert.equal(s.players[0].credits, credits + intelligence.missions[0].cost);
  assert.ok(enemy);
});

test('spies on Open Sight and Steal Research are never captured; ICBM spies always return', () => {
  const s = game();
  s.players[0].faction = 0;
  const center = s.add(21, 0, 10, 10);
  s.add(12, 1, 30, 30);
  for (let i = 0; i < 40; i++) {
    assert.equal(s.startMission(center.id, 2, 1), true);
    assert.equal(center.spy.captured, false);
    center.spy = null;
  }
  assert.equal(s.startMission(center.id, 0, 1), true);
  Object.assign(center.spy, { mission: 5, success: false, captured: true });
  s.resolveMission(center);
  assert.equal(center.training, undefined, 'case 5 resets the state');
});

test('the computer takes the stolen research with the most cost left (0x4666a0)', () => {
  const s = game();
  s.players[0].faction = 0;
  const center = s.add(21, 0, 10, 10);
  s.add(12, 1, 30, 30);
  const ids = research.filter(r => r.faction === 0 && r.available && !r.researched && !r.prerequisites.length)
    .slice(0, 3).map(r => r.id);
  s.players[1].research.push(...ids);
  s.players[0].credits = 10000;
  assert.equal(s.startMission(center.id, 2, 1), true);
  Object.assign(center.spy, { success: true, captured: false });
  s.resolveMission(center);
  assert.deepEqual(center.stolen, [...ids].sort((a, b) => a - b));
  const best = [...ids].sort((a, b) => s.researchInfo.get(b).cost - s.researchInfo.get(a).cost)[0];
  s.aiCur = 0;
  s.aiState = { pl: [{ agLev: 1, d: {}, mods: [{}, {}, {}] }] };
  s.P = () => s.aiState.pl[0];
  s.evMission(1, center.stolen.length, center.id);
  assert.ok(s.researched(0, best));
  assert.equal(center.stolen, null);
});

test('the spied-on player hears native 0x488510 notices and their CONST sounds', () => {
  const s = game();
  s.player = 1;
  s.players[0].faction = 0;
  const center = s.add(21, 0, 10, 10);
  s.add(12, 1, 30, 30);
  const spy = (mission, success, captured) => {
    s.events.length = 0;
    center.spy = { mission, target: 1, success, captured, progress: 0 };
    s.resolveMission(center);
    return s.events.find(e => e.sound !== undefined);
  };
  assert.deepEqual([spy(0, true, false).text, spy(0, true, false).sound], ['Someone has entered our systems to spy on us', 0x408]);
  assert.equal(spy(3, false, false).sound, 0x40c);
  assert.deepEqual([spy(3, true, true).text, spy(3, true, true).sound], ['Player 1 is monitoring our troops', 0x418]);
  assert.deepEqual([spy(0, false, true).text, spy(0, false, true).sound], ['Player 1 tried to steal some information', 0x428]);
  assert.deepEqual([spy(2, false, false).text, spy(2, false, false).sound], ['Player 1 tried to steal one of our researches', 0x42c]);
  assert.equal(spy(1, true, false), undefined, 'Open Sight has no victim');
});

test('idle towers and units look around every 512 ticks in their slot (0x405700)', () => {
  const s = game(),
    tower = s.add(18, 1, 10, 10),
    tank = s.add(6, 1, 20, 20),
    builder = s.add(0, 1, 30, 30);
  tower.progress = 1;
  const seen = { tower: new Set(), tank: new Set(), builder: new Set() };
  for (let i = 0; i < 512 * 6; i++) {
    s.tick();
    seen.tower.add(tower.wantDir);
    seen.tank.add(tank.wantDir1);
    seen.builder.add(builder.wantDir);
  }
  assert.ok(seen.tower.size > 2, 'tower gun turns');
  assert.ok(seen.tank.size > 2, 'Tank turret (payload 0x25e = 1) turns');
  assert.ok(seen.builder.size > 2, 'Builder body turns');
  assert.equal(types.find(t => t.id === 6).idlePart, 1);
});

test('the Incinerator beam lasts payload 0x265 slow ticks, hitting for a share each (0x4d53d0, 0x4da650)', () => {
  const s = game(),
    inc = s.add(30, 0, 10, 10),
    tank = s.add(6, 1, 12, 10),
    n = s.type(inc).ability.data[0];
  s.launch(inc, tank, { projectile: 165 }, 90);
  const [beam] = s.beams;
  assert.equal(beam.attack, Math.floor(90 / n));
  for (let i = 0; i < 3 * n + 3; i++) s.tick();
  assert.equal(beam.left, 0, 'one hit per slow tick');
  assert.ok(!s.beams.includes(beam), 'gone once its hits are spent');
});

test('Flamethrower flames hit the cone once per slow tick, payload 0x265 times (0x4da650 0x70, 0x401000 0x8c)', () => {
  const s = game(),
    ft = s.add(5, 0, 10, 10),
    tank = s.add(6, 1, 12, 10),
    n = s.type(ft).ability.data[0];
  ft.dir = 4;
  const hp = tank.hp;
  s.launch(ft, tank, { projectile: 112 }, 100);
  assert.equal(tank.hp, hp, 'no damage on the firing tick');
  const [flame] = s.beams;
  assert.equal(flame.attack, Math.floor(100 / n));
  const fx = s.effects.find(f => f.type === 112), t = s.type(ft);
  assert.equal(fx.flameOf, ft.id, 'the sprite follows its shooter');
  assert.equal(fx.x, ft.x + (t.drawX + t.extentX) / 48 - 0.5, "at the shooter's extent point");
  const seen = new Set();
  for (let i = 0; i < 3 * n + 3; i++) {
    s.tick();
    seen.add(tank.hp);
  }
  assert.equal(seen.size, n + 1, 'one hit per slow tick');
  assert.ok(!s.beams.includes(flame), 'gone once its hits are spent');
});

test('the Apocalypse fires five homing missiles that steer onto the target (0x4da650 0xa8, 0x4f2090)', () => {
  const s = game(),
    a = s.add(35, 0, 10, 10),
    tank = s.add(6, 1, 16, 13);
  a.dir = 4;
  s.launch(a, tank, { projectile: 0xa8 }, 7);
  const missiles = s.projectiles.filter(p => p.homing);
  // Launched at 2f − 12, −7, 0, +7, +12, each has already steered one heading on its way out.
  assert.equal(missiles.length, 5);
  [28, 1, 8, 15, 20].forEach((h, i) => assert.ok(Math.abs(((missiles[i].heading - h + 48) % 32) - 16) <= 1));
  const hp = tank.hp;
  for (let i = 0; i < 60 && s.projectiles.some(p => p.homing); i++) s.moveProjectiles();
  assert.equal(s.projectiles.filter(p => p.homing).length, 0, 'all arrive');
  assert.ok(tank.hp < hp, 'and hit');
  assert.ok(s.effects.some(f => f.type === 102), 'leaving a trail (payload 0x170)');
});

test('a Thunder sonic wave rolls out its range, then hits the cone in front of the shooter (0x4f1bb0, 0x4127b0)', () => {
  const s = game(),
    th = s.add(34, 0, 10, 10),
    near = s.add(6, 1, 10, 8),
    behind = s.add(6, 1, 10, 13);
  th.dir = 0;
  s.launch(th, near, { projectile: 0xa9 }, 80);
  const [w] = s.projectiles.filter(p => p.wave);
  assert.equal(w.heading, 0);
  const hp = near.hp,
    hp2 = behind.hp;
  for (let i = 0; i < 40 && s.projectiles.includes(w); i++) s.moveProjectiles();
  assert.ok(!s.projectiles.includes(w));
  assert.equal(hp - near.hp, 80 - s.armorOf(near), 'multiplier 8/8 two rows north');
  assert.equal(behind.hp, hp2, 'nothing behind');
});

test('an idle unit that cannot hit its attacker flees (0x415270 order 0x54)', () => {
  const s = game(),
    tank = s.add(7, 0, 20, 20),
    chopper = s.add(9, 1, 22, 20);
  assert.equal(s.canAttack(tank, chopper), false);
  s.applyDamage(tank, 30, 1, chopper.id);
  assert.ok(tank.order || tank.path?.length, 'runs to a flee cell');
});

test('Explore heads for reached, unexplored quads and keeps going (0x41aec0, 0x420580)', () => {
  const s = game(),
    ex = s.add(2, 0, 4, 4);
  s.issue([ex.id], 'explore', { x: 4, y: 4 }, 0);
  const goals = new Set();
  for (let i = 0; i < 1500; i++) {
    s.tick();
    if (ex.order?.kind === 'explore') goals.add(`${ex.order.x},${ex.order.y}`);
  }
  assert.equal(ex.order?.kind, 'explore', 'never ends by itself');
  assert.ok(goals.size > 2, 'picks new goals as it arrives');
  const k = s.know(0);
  assert.ok(k.quads.filter(q => q.flags & 1).length > 4, 'quads it passed count as explored');
});

test('diplomacy: relation is the lesser of both stances, stance changes and transfers announce (0x422870, 0x4ce480, 0x4ce290)', () => {
  const s = game();
  s.player = 0;
  assert.equal(s.relation(0, 1), 0);
  s.setStance(1, 0, 2, true);
  assert.equal(s.relation(0, 1), 0, 'one-sided ally is still an enemy');
  assert.match(s.events.at(-1).text, /has changed diplomatic status to Ally$/);
  assert.equal(s.events.at(-1).sound, 0x3f4);
  s.setStance(0, 1, 1);
  assert.equal(s.relation(1, 0), 1);
  s.setStance(0, 1, 2);
  assert.equal(s.relation(1, 0), 2);
  const before = s.players[0].credits;
  assert.equal(s.transferCredits(1, 0, 500), true);
  assert.equal(s.players[0].credits, before + 500);
  assert.match(s.events.at(-1).text, /^500 credits received from/);
  assert.equal(s.transferCredits(0, 1, 1e9), false);
  assert.equal(s.events.at(-1).text, 'Insufficient credits');
  // Allies share vision.
  const scout = s.add(2, 1, 30, 30);
  s.fog = true;
  s.refreshFog();
  assert.ok(s.visible[30 * s.map.width + 30], 'an ally\'s unit lights its surroundings');
  assert.ok(scout);
});


test('native economy warning thresholds, sound, initial delay and shared cooldown', () => {
  const s = game(), p = s.players[0];
  p.maintenanceCost = 1001;
  s.tickCount = 300;
  s.economyAlert();
  assert.equal(s.events.length, 0);
  s.tickCount = 303;
  p.maintenanceCost = 1000;
  s.economyAlert();
  assert.equal(s.events.length, 0);
  p.maintenanceCost = 1001;
  s.know(0).stats.in = [100, 100, 100, 100, 0];
  s.economyAlert();
  assert.equal(s.events.length, 0);
  s.know(0).stats.out[0] = 4;
  s.economyAlert();
  assert.equal(s.events.at(-1).text, 'Maintenance too expensive');
  assert.equal(s.events.at(-1).sound, 0x3c4);
  s.tickCount = 603;
  s.economyAlert();
  assert.equal(s.events.length, 1);
  s.tickCount = 606;
  s.economyAlert();
  assert.equal(s.events.length, 2);
  const restored = game();
  restored.load(s.save());
  assert.equal(restored.economyAlertAt, 906);
});

test('upkeep warning estimate includes native faction surcharges and slider rounding', () => {
  const s = game(), p = s.players[0];
  for (const id of [0, 1, 6, 6, 26]) s.add(id, 0, 5, 5);
  s.add(50, 0, 6, 6); // biological exemption
  s.add(26, 0, 7, 7, { hologram: true });
  s.add(26, 1, 8, 8); // other player
  const cost = [0, 1, 6, 6, 26].reduce((n, id) => n + s.types.get(id).cost, 0) + 4 * 40 + 60;
  p.maintenanceSetting = 70;
  s.upkeep();
  assert.equal(p.maintenanceCost, Math.floor(cost / Math.floor(9000 / 210)));
  p.maintenanceSetting = 0;
  s.upkeep();
  assert.equal(p.maintenanceCost, 0);
});

test('research competes with maintenance for the native budget warning', () => {
  const s = game(), p = s.players[0], lab = s.add(44, 0, 10, 10);
  const average = Math.floor(research.reduce((n, r) => n + r.cost, 0) * 300 /
    research.reduce((n, r) => n + r.time, 0));
  assert.equal(s.researchCostPerMinute, 900, 'native full RESEARCH catalogue average');
  assert.equal(s.researchCostPerMinute, average);
  lab.researching = { id: 94 };
  lab.power = 256;
  s.tickCount = 303;
  p.maintenanceCost = 0;
  s.economyAlert();
  assert.equal(s.events.at(-1).text, 'Research too expensive');
  assert.equal(s.events.at(-1).sound, 0x3c8);
  s.tickCount = 606;
  p.maintenanceCost = average;
  s.economyAlert();
  assert.equal(s.events.at(-1).text, 'Maintenance too expensive', 'maintenance wins ties');
  s.tickCount = 909;
  p.maintenanceCost = 0;
  p.researchPercent = 0;
  s.economyAlert();
  assert.equal(s.events.length, 2);
});

test('income history rolls over with AI disabled', () => {
  const s = game();
  s.creditIn(0, 400);
  for (let i = 0; i < 300; i++) s.slowTick();
  assert.equal(s.income(0), 100);
  assert.equal(s.know(0).stats.in[4], 0);
});


test('slow tick emits maintenance warning for an expensive army despite ample credits', () => {
  const s = game();
  for (let i = 0; i < 30; i++) s.add(26, 0, 5 + i % 10, 5 + Math.floor(i / 10));
  s.add(0, 1, 30, 30);
  s.tickCount = 300;
  for (let i = 0; i < 3; i++) s.tick();
  assert.ok(s.players[0].credits > 90000);
  assert.ok(s.players[0].maintenanceCost > 1000);
  assert.ok(s.events.some(e => e.text === 'Maintenance too expensive' && e.sound === 0x3c4));
});

test('the Attack command takes scraps and mines; mine hits deplete richness down to 25', () => {
  const s = game(),
    tank = s.add(6, 0, 10, 10),
    scraps = s.add(256, 8, 12, 10, { resource: 4000, hp: 20 });
  assert.equal(attackClickTarget(s, scraps), false, 'a right-click still never attacks them');
  assert.equal(s.issue([tank.id], 'attack', scraps), 1);
  ticksUntil(s, () => scraps.hp <= 0);
  assert.equal(scraps.resource, 0);
  assert.equal(s.blocked(12, 10), false);
  const mine = s.add(255, 8, 12, 14, { richness: 26 }),
    { scrapPerHp, depletion } = s.type(mine);
  mine.mined = depletion - scrapPerHp;
  assert.equal(s.issue([tank.id], 'attack', mine), 1);
  ticksUntil(s, () => mine.richness === 25);
  assert.equal(mine.mined, 0);
  assert.equal(mine.hp, s.type(mine).hp, 'a mine never loses HP');
  ticksUntil(s, () => tank.order === null, 60);
});

test('the Attack command takes own units but not the attacker itself (0x44db60, 0x407860 case 3)', () => {
  const s = game(),
    tank = s.add(6, 0, 10, 10),
    friend = s.add(6, 0, 12, 10);
  assert.equal(s.issue([tank.id], 'attack', tank), 0);
  assert.equal(s.issue([tank.id], 'attack', friend), 1);
  assert.equal(tank.order.kind, 'attack');
  ticksUntil(s, () => friend.hp < friend.maxHp);
});

test('a unit that cannot hit the attacked layer attack-moves to the target (0x40d140 case 3)', () => {
  const s = game(),
    tank = s.add(6, 0, 10, 10),
    rockets = s.add(4, 0, 11, 10),
    transporter = s.add(8, 1, 14, 10);
  assert.equal(s.issue([tank.id, rockets.id], 'attack', transporter), 2);
  assert.equal(rockets.order.kind, 'attack');
  assert.deepEqual([tank.order.kind, tank.order.targetId, tank.order.x, tank.order.y],
    ['attackMove', null, 14, 10]);
});

test('a right-click attacks enemies and non-allied Abominables, not allies (0x456a10, 0x4fff50)', () => {
  const s = game(),
    tank = s.add(6, 0, 10, 10),
    enemy = s.add(6, 1, 14, 10),
    abominable = s.add(50, 8, 12, 14),
    neutralTank = s.add(6, 8, 16, 14);
  assert.equal(attackClickTarget(s, enemy), true);
  assert.equal(attackClickTarget(s, abominable), true, 'a calm neutral Abominable too');
  assert.equal(attackClickTarget(s, neutralTank), false, 'other neutral units are not hostile');
  assert.equal(attackClickTarget(s, tank), false);
  s.relation = () => 2;
  assert.equal(attackClickTarget(s, enemy), false, 'an ally is not attacked');
  delete s.relation;
  assert.equal(s.issue([tank.id], 'attack', abominable), 1);
  assert.equal(tank.order.kind, 'attack');
  assert.equal(s.issue([tank.id], 'attack', neutralTank), 1, 'the Attack button takes any unit');
});

test('the 5 Hz tick refreshes the market before the Abominable spawner (0x401000)', () => {
  const s = game(),
    calls = [];
  s.marketInfo = {};
  s.marketTick = () => calls.push('market');
  for (const name of ['spawnAbominable', 'reconTick', 'upkeep'])
    s[name] = () => calls.push(name);
  s.slowTick();
  assert.deepEqual(calls.slice(0, 2), ['market', 'spawnAbominable']);
  assert.equal(calls.indexOf('market'), calls.lastIndexOf('market'));
});

test('a 0x87 death scatters debris 0xc5–0xc8 and re-rolls the count each pass (0x4dc7a0)', () => {
  const s = game(),
    // Count 1+1; (19,-20) is outside the 20 px disc, (10,10) lands as 0xc8; count 0+1 ends it.
    rolls = [1, 39, 0, 30, 30, 3, 0];
  s.random = n => rolls.shift() % n;
  s.spawnDebris(0x87, 10, 10);
  assert.deepEqual(
    s.effects.map(f => [f.type, f.x, f.y]),
    [
      [0x87, 10, 10],
      [0xc8, 10 + 10 / 48, 10 + 5 / 24],
    ],
  );
  assert.equal(rolls.length, 0);
});

test('a right-click attacks explosive barrels, not other scenery (0x456a10)', () => {
  const s = game(),
    tank = s.add(6, 0, 10, 10);
  for (const type of [299, 304]) {
    const barrel = s.add(type, 8, 12, 10);
    assert.equal(attackClickTarget(s, barrel), true, `type ${type}`);
    assert.equal(s.issue([tank.id], 'attack', barrel), 1);
  }
  assert.equal(attackClickTarget(s, s.add(298, 8, 14, 10)), false);
  assert.equal(attackClickTarget(s, s.add(305, 8, 16, 10)), false);
});

test('paralysed entities take colour 8, a paralysed Abominable colour 9 (0x4d8810)', () => {
  const s = game(),
    tank = s.add(6, 0, 10, 10),
    abominable = s.add(50, 0, 12, 10);
  client.sim = s;
  assert.equal(paletteColor(tank), s.players[0].color ?? 0);
  s.setParalysis(tank, 10);
  s.setParalysis(abominable, 10);
  assert.equal(paletteColor(tank), 8);
  assert.equal(paletteColor(abominable), 9);
  tank.paralysis = 0;
  assert.equal(paletteColor(tank), s.players[0].color ?? 0);
});

test('Incubation fires parasite 0x5b; the incubation starts when it hits (0x4ea220, 0x4127b0)', () => {
  const s = game(),
    d = s.add(3, 0, 10, 10),
    abominable = s.add(50, 8, 13, 10);
  d.energy = 300 * 65536;
  s.applyIncubation(d, abominable);
  assert.equal(s.energy(d), 300 - s.incubationCost(d));
  assert.deepEqual(s.projectiles.map(p => [p.type, p.targetId]), [[0x5b, abominable.id]]);
  assert.equal(abominable.incubation, undefined, 'not before the hit');
  for (let i = 0; i < 60 && s.projectiles.length; i++) s.moveProjectiles();
  assert.equal(s.projectiles.length, 0);
  assert.equal(abominable.incubation.owner, 0);
  assert.ok(s.effects.some(f => f.type === 0x5c), 'impact 0x5c');
});

test('event action 18 asks for a map sound only for the executing player (0x51bca0 case 0x11)', () => {
  const s = game();
  s.action({ type: 18, player: 0, text: 'Hello.wav' }, 1 - s.player);
  assert.equal(s.mapSound ?? null, null);
  s.action({ type: 18, player: 0, text: 'Hello.wav' }, s.player);
  assert.equal(s.mapSound, 'Hello.wav');
});

test('event actions 11 and 17 record the campaign next map and animation (0x51bca0 cases 10, 0x10)', () => {
  const s = game();
  s.action({ type: 11, player: 0, text: 'M2.map' }, 1 - s.player);
  s.action({ type: 17, player: 0, text: 'intro2' }, 1 - s.player);
  assert.deepEqual([s.nextMap, s.nextAnimation], ['M2.map', 'intro2']);
});

test('Capture the flag builds its events: Flags by each start when timer 1 ends (0x520490)', () => {
  const s = game();
  s.players.forEach((p, i) => Object.assign(p, { x: 10 + i * 10, y: 10 }));
  for (const p of s.players) s.add(6, p.id, 10 + p.id * 10, 20);
  s.initTriggers(4);
  assert.deepEqual(s.triggers.locations[1], { id: 1, x0: 9, y0: 9, x1: 12, y1: 12 });
  assert.deepEqual(s.triggers.locations[2], { id: 2, x0: 10, y0: 10, x1: 11, y1: 11 });
  for (let i = 0; i < 30; i++) s.tick();
  assert.ok(s.triggers.timers[1] > 0, 'timer 1 runs');
  assert.equal(s.entities.filter(e => e.type === 62).length, 0);
  s.triggers.timers[1] = 0;
  for (let i = 0; i < 15; i++) s.tick();
  const flags = s.entities.filter(e => e.type === 62);
  assert.deepEqual(flags.map(f => f.owner).sort(), s.players.map(p => p.id));
  assert.deepEqual(s.triggers.flags[0], { location: 1, switch: 0 });
});
