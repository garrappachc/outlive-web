// Each fixture starts a fresh world; startTick selects the scheduler phase, not a save.
export const scenarios = [
  {
    name: 'single-tick-turn-and-cooldown',
    ticks: 1,
    units: [{ x: 8, y: 8, state: { wantDir: 8, wantDir1: 12, cooldowns: [5, 20] } }],
  },
  {
    name: 'slow-tick-paralysis-and-regeneration',
    startTick: 2,
    ticks: 1,
    units: [
      { type: 0, x: 8, y: 8, state: { hp: 50, hpFrac: 60000, paralysis: 17, cooldowns: [5, 20] } },
    ],
  },
  { name: 'idle-rng-and-wind', ticks: 600, units: [{ x: 8, y: 8 }] },
  { name: 'diagonal-movement', ticks: 600, units: [{ x: 8, y: 8, move: [20, 17] }] },
  {
    name: 'paralysed-movement',
    ticks: 600,
    units: [{ x: 8, y: 8, move: [20, 17], state: { paralysis: 17, cooldowns: [30, 50] } }],
  },
  {
    name: 'redirect-and-stop',
    ticks: 600,
    units: [{ x: 8, y: 8, move: [20, 17] }],
    commands: [
      { tick: 60, id: 1, kind: 'move', x: 18, y: 8 },
      { tick: 140, id: 1, kind: 'stop' },
    ],
  },
  {
    name: 'wall-detour',
    ticks: 900,
    walls: Array.from({ length: 12 }, (_, i) => [14, i + 3]),
    units: [{ x: 8, y: 8, move: [20, 17] }],
  },
  {
    name: 'crossing-units',
    ticks: 900,
    units: [
      { x: 8, y: 8, move: [20, 8] },
      { x: 20, y: 8, move: [8, 8] },
    ],
  },
  {
    name: 'phase-and-turning',
    startTick: 31,
    ticks: 100,
    units: [{ x: 8, y: 8, state: { wantDir: 8, wantDir1: 12, cooldowns: [5, 20] } }],
  },
  {
    name: 'builder-regeneration',
    ticks: 600,
    units: [{ type: 0, x: 8, y: 8, state: { hp: 50, hpFrac: 60000 } }],
  },
  ...[1, 2, 17, 12345].map(seed => ({
    name: `tank-duel-seed-${seed}`,
    seed,
    ticks: 900,
    units: [
      { owner: 0, x: 10, y: 10, dir: 4 },
      { owner: 1, x: 14, y: 10, dir: 12 },
    ],
  })),
  {
    name: 'tank-duel-angled',
    ticks: 900,
    units: [
      { x: 10, y: 10 },
      { owner: 1, x: 13, y: 13 },
    ],
  },
  {
    name: 'tank-duel-moving',
    ticks: 600,
    units: [
      { x: 8, y: 10, move: [20, 10] },
      { owner: 1, x: 18, y: 10, dir: 12 },
    ],
  },
  {
    name: 'tank-duel-paralysed',
    ticks: 600,
    units: [
      { x: 10, y: 10, state: { paralysis: 17 } },
      { owner: 1, x: 14, y: 10, dir: 12 },
    ],
  },
  {
    name: 'tank-duel-low-hp',
    ticks: 100,
    units: [
      { x: 10, y: 10, dir: 4, state: { hp: 30 } },
      { owner: 1, x: 14, y: 10, dir: 12, state: { hp: 30 } },
    ],
  },
];

// Creation order is intentional: it exercises candidate insertion and removal order.
const group = [
  { x: 10, y: 10, dir: 4 },
  { owner: 1, x: 14, y: 10, dir: 12 },
  { owner: 1, x: 13, y: 12, dir: 12 },
];
scenarios.push(
  { name: 'three-tanks', ticks: 900, units: group },
  { name: 'four-tanks', ticks: 900, units: [...group, { x: 10, y: 12, dir: 4 }] },
  ...[1, 2, 17].map(seed => ({
    name: `six-tanks-seed-${seed}`,
    seed,
    ticks: 900,
    units: [
      ...group,
      { x: 10, y: 12, dir: 4 },
      { x: 10, y: 14, dir: 4 },
      { owner: 1, x: 14, y: 14, dir: 12 },
    ],
  })),
  {
    name: 'attack-selected-target',
    ticks: 900,
    units: group,
    commands: [{ tick: 1, id: 1, kind: 'attack', targetId: 3 }],
  },
  {
    name: 'attack-retarget-and-stop',
    ticks: 600,
    units: group,
    commands: [
      { tick: 1, id: 1, kind: 'attack', targetId: 3 },
      { tick: 40, id: 1, kind: 'attack', targetId: 2 },
      { tick: 70, id: 1, kind: 'stop' },
    ],
  },
  {
    name: 'attack-chase',
    ticks: 900,
    units: [
      { x: 8, y: 8 },
      { owner: 1, x: 20, y: 18 },
    ],
    commands: [{ tick: 1, id: 1, kind: 'attack', targetId: 2 }],
  },
  {
    name: 'attack-moving-target',
    ticks: 900,
    units: [
      { x: 8, y: 8 },
      { owner: 1, x: 16, y: 12, move: [24, 18] },
    ],
    commands: [{ tick: 1, id: 1, kind: 'attack', targetId: 2 }],
  },
);

export const mixedScenarios = [
  { name: 'heavy-idle', ticks: 600, units: [{ type: 7, x: 8, y: 8 }] },
  { name: 'heavy-movement', ticks: 600, units: [{ type: 7, x: 8, y: 8, move: [20, 17] }] },
  {
    name: 'heavy-duel',
    ticks: 900,
    units: [
      { type: 7, x: 10, y: 10, dir: 4 },
      { type: 7, owner: 1, x: 14, y: 10, dir: 12 },
    ],
  },
  {
    name: 'heavy-versus-tank',
    ticks: 900,
    units: [
      { type: 7, x: 10, y: 10, dir: 4 },
      { owner: 1, x: 14, y: 10, dir: 12 },
    ],
  },
  {
    name: 'heavy-splash',
    ticks: 900,
    units: [
      { type: 7, x: 10, y: 10, dir: 4 },
      { owner: 1, x: 14, y: 10, dir: 12 },
      { owner: 1, x: 14, y: 11, dir: 12 },
      { x: 13, y: 10, dir: 4 },
    ],
  },
  {
    name: 'builder-duel',
    ticks: 900,
    units: [
      { type: 0, x: 10, y: 10, dir: 4 },
      { type: 0, owner: 1, x: 12, y: 10, dir: 12 },
    ],
  },
  {
    name: 'builder-versus-tank',
    ticks: 900,
    units: [
      { type: 0, x: 10, y: 10, dir: 4 },
      { owner: 1, x: 12, y: 10, dir: 12 },
    ],
  },
  ...[1, 2, 17].map(seed => ({
    name: `mixed-group-seed-${seed}`,
    seed,
    ticks: 900,
    units: [
      { type: 7, x: 10, y: 10, dir: 4 },
      { type: 0, x: 11, y: 12, dir: 4 },
      { x: 10, y: 14, dir: 4 },
      { owner: 1, x: 14, y: 10, dir: 12 },
      { type: 7, owner: 1, x: 15, y: 12, dir: 12 },
      { type: 0, owner: 1, x: 14, y: 14, dir: 12 },
    ],
  })),
  {
    name: 'heavy-chase',
    ticks: 900,
    units: [
      { type: 7, x: 8, y: 8 },
      { owner: 1, x: 18, y: 14, move: [24, 18] },
    ],
    commands: [{ tick: 1, id: 1, kind: 'attack', targetId: 2 }],
  },
  {
    name: 'builder-attack',
    ticks: 900,
    units: [
      { type: 0, x: 8, y: 8 },
      { owner: 1, x: 12, y: 10 },
    ],
    commands: [{ tick: 1, id: 1, kind: 'attack', targetId: 2 }],
  },
];
scenarios.push(...mixedScenarios);

export const rocketScenarios = [
  { name: 'fighter-idle-airborne', ticks: 600, units: [{ type: 10, x: 10, y: 10 }] },
  { name: 'fighter-air-movement', ticks: 600, units: [{ type: 10, x: 10, y: 10, move: [20, 17] }] },
  { name: 'rocket-launcher-idle', ticks: 600, units: [{ type: 4, x: 10, y: 10 }] },
  {
    name: 'rocket-launcher-movement',
    ticks: 600,
    units: [{ type: 4, x: 10, y: 10, move: [20, 17] }],
  },
  ...[1, 2, 17].map(seed => ({
    name: `rocket-versus-fighter-seed-${seed}`,
    seed,
    ticks: 900,
    units: [
      { type: 4, x: 10, y: 10, dir: 4 },
      { type: 10, owner: 1, x: 14, y: 10, dir: 12 },
    ],
  })),
  {
    name: 'rocket-moving-aircraft',
    ticks: 900,
    units: [
      { type: 4, x: 10, y: 10, dir: 4 },
      { type: 10, owner: 1, x: 14, y: 10, move: [20, 17] },
    ],
  },
  {
    name: 'rocket-chase-aircraft',
    ticks: 900,
    units: [
      { type: 4, x: 8, y: 8 },
      { type: 10, owner: 1, x: 20, y: 17 },
    ],
    commands: [{ tick: 1, id: 1, kind: 'attack', targetId: 2 }],
  },
  {
    name: 'rocket-aircraft-group',
    ticks: 900,
    units: [
      { type: 4, x: 10, y: 10, dir: 4 },
      { type: 4, x: 10, y: 12, dir: 4 },
      { type: 10, owner: 1, x: 14, y: 10, dir: 12 },
      { type: 10, owner: 1, x: 14, y: 12, dir: 12 },
    ],
  },
  {
    name: 'fighter-attacks-tank',
    ticks: 900,
    units: [
      { type: 10, x: 10, y: 10, dir: 4 },
      { owner: 1, x: 14, y: 10, dir: 12 },
    ],
  },
];
scenarios.push(...rocketScenarios);

export const trackingScenarios = [
  {
    name: 'fighter-guided-duel-1',
    seed: 1,
    ticks: 900,
    units: [
      { type: 10, x: 10, y: 10, dir: 4 },
      { type: 10, owner: 1, x: 14, y: 10, dir: 12 },
    ],
    guidedMissiles: [0, 1],
  },
  {
    name: 'fighter-guided-duel-2',
    seed: 2,
    ticks: 900,
    units: [
      { type: 10, x: 10, y: 10, dir: 4 },
      { type: 10, owner: 1, x: 14, y: 10, dir: 12 },
    ],
    guidedMissiles: [0, 1],
  },
  {
    name: 'fighter-guided-duel-17',
    seed: 17,
    ticks: 900,
    units: [
      { type: 10, x: 10, y: 10, dir: 4 },
      { type: 10, owner: 1, x: 14, y: 10, dir: 12 },
    ],
    guidedMissiles: [0, 1],
  },
  {
    name: 'fighter-guided-moving',
    ticks: 900,
    units: [
      { type: 10, x: 10, y: 10, dir: 4 },
      { type: 10, owner: 1, x: 14, y: 10, move: [20, 17], dir: 5 },
    ],
    guidedMissiles: [0, 1],
  },
  {
    name: 'fighter-guided-angle',
    ticks: 900,
    units: [
      { type: 10, x: 10, y: 10 },
      { type: 10, owner: 1, x: 14, y: 12 },
    ],
    guidedMissiles: [0, 1],
    commands: [{ tick: 1, id: 1, kind: 'attack', targetId: 2 }],
  },
  {
    name: 'fighter-guided-group',
    ticks: 900,
    units: [
      { type: 10, x: 10, y: 10, dir: 4 },
      { type: 10, x: 10, y: 12, dir: 4 },
      { type: 10, owner: 1, x: 14, y: 10, dir: 12 },
      { type: 10, owner: 1, x: 14, y: 12, dir: 12 },
    ],
    guidedMissiles: [0, 1],
  },
  {
    name: 'fighter-unguided-duel',
    ticks: 900,
    units: [
      { type: 10, x: 10, y: 10, dir: 4 },
      { type: 10, owner: 1, x: 14, y: 10, dir: 12 },
    ],
  },
  {
    name: 'fighter-guided-one-side',
    guidedMissiles: [0],
    ticks: 900,
    units: [
      { type: 10, x: 10, y: 10, dir: 4 },
      { type: 10, owner: 1, x: 14, y: 10, dir: 12 },
    ],
  },
  {
    name: 'fighter-guided-redirect',
    guidedMissiles: [0, 1],
    ticks: 900,
    units: [
      { type: 10, x: 10, y: 10, dir: 4 },
      { type: 10, owner: 1, x: 14, y: 10, dir: 5, move: [20, 17] },
    ],
    commands: [
      { tick: 15, id: 2, kind: 'move', x: 10, y: 20 },
      { tick: 45, id: 2, kind: 'stop' },
    ],
  },
  {
    name: 'fighter-guided-target-death',
    guidedMissiles: [0, 1],
    ticks: 900,
    units: [
      { type: 10, x: 10, y: 10, dir: 4 },
      { type: 10, x: 11, y: 10, dir: 4 },
      {
        type: 10,
        owner: 1,
        x: 14,
        y: 10,
        dir: 12,
        state: { hp: 20 },
      },
    ],
  },
  {
    name: 'fighter-guided-pursuit',
    guidedMissiles: [0, 1],
    ticks: 900,
    units: [
      { type: 10, x: 8, y: 8 },
      { type: 10, owner: 1, x: 22, y: 17 },
    ],
    commands: [{ tick: 1, id: 1, kind: 'attack', targetId: 2 }],
  },
];
scenarios.push(...trackingScenarios);

export const homingScenarios = [
  {
    name: 'apocalypse-idle',
    ticks: 600,
    units: [{ type: 35, x: 10, y: 10 }],
  },
  {
    name: 'apocalypse-move',
    ticks: 600,
    units: [{ type: 35, x: 10, y: 10, move: [20, 17] }],
  },
  {
    name: 'apocalypse-tank',
    ticks: 900,
    units: [
      { type: 35, x: 10, y: 10, dir: 4 },
      { type: 6, owner: 1, x: 14, y: 10, dir: 12 },
    ],
  },
  {
    name: 'apocalypse-heavy',
    ticks: 900,
    units: [
      { type: 35, x: 10, y: 10, dir: 4 },
      { type: 7, owner: 1, x: 14, y: 10, dir: 12 },
    ],
  },
  {
    name: 'homing-salvo-1',
    seed: 1,
    ticks: 900,
    units: [
      {
        type: 35,
        x: 10,
        y: 10,
        dir: 4,
        state: { missileReserve: 65536 },
      },
      { owner: 1, x: 14, y: 10 },
    ],
  },
  {
    name: 'homing-salvo-2',
    seed: 2,
    ticks: 900,
    units: [
      {
        type: 35,
        x: 10,
        y: 10,
        dir: 4,
        state: { missileReserve: 65536 },
      },
      { owner: 1, x: 14, y: 10 },
    ],
  },
  {
    name: 'homing-salvo-17',
    seed: 17,
    ticks: 900,
    units: [
      {
        type: 35,
        x: 10,
        y: 10,
        dir: 4,
        state: { missileReserve: 65536 },
      },
      { owner: 1, x: 14, y: 10 },
    ],
  },
  {
    name: 'homing-moving-target',
    ticks: 900,
    units: [
      {
        type: 35,
        x: 10,
        y: 10,
        dir: 4,
        state: { missileReserve: 65536 },
      },
      { owner: 1, x: 14, y: 10, dir: 5, move: [20, 17] },
    ],
  },
  {
    name: 'homing-redirect',
    ticks: 900,
    units: [
      {
        type: 35,
        x: 10,
        y: 10,
        dir: 4,
        state: { missileReserve: 65536 },
      },
      { owner: 1, x: 14, y: 10, dir: 5, move: [20, 17] },
    ],
    commands: [
      { tick: 15, id: 2, kind: 'move', x: 10, y: 20 },
      { tick: 45, id: 2, kind: 'stop' },
    ],
  },
  {
    name: 'homing-retarget',
    ticks: 900,
    units: [
      {
        type: 35,
        x: 10,
        y: 10,
        dir: 4,
        state: { missileReserve: 65536 },
      },
      {
        owner: 1,
        x: 14,
        y: 10,
        state: { hp: 10 },
      },
      { owner: 1, x: 14, y: 11 },
    ],
  },
  {
    name: 'homing-shooter-death',
    ticks: 900,
    units: [
      {
        type: 35,
        x: 10,
        y: 10,
        dir: 4,
        state: { missileReserve: 65536, hp: 20 },
      },
      { owner: 1, x: 14, y: 10 },
      { type: 4, owner: 1, x: 14, y: 11 },
    ],
  },
  {
    name: 'homing-moving-shooter',
    ticks: 900,
    units: [
      {
        type: 35,
        x: 10,
        y: 10,
        dir: 4,
        state: { missileReserve: 65536 },
        move: [20, 17],
      },
      { owner: 1, x: 14, y: 10 },
    ],
  },
  {
    name: 'homing-paralysis',
    ticks: 600,
    units: [
      {
        type: 35,
        x: 10,
        y: 10,
        dir: 4,
        state: { missileReserve: 655260, paralysis: 17 },
      },
    ],
  },
  {
    name: 'homing-last-target-death',
    ticks: 900,
    units: [
      {
        type: 35,
        x: 10,
        y: 10,
        dir: 4,
        state: { missileReserve: 65536 },
      },
      {
        owner: 1,
        x: 14,
        y: 10,
        state: { hp: 10 },
      },
    ],
  },
];
scenarios.push(...homingScenarios);

export const beamScenarios = [
  {
    name: 'incinerator-idle',
    ticks: 600,
    units: [{ type: 30, x: 10, y: 10 }],
  },
  {
    name: 'incinerator-move',
    ticks: 600,
    units: [{ type: 30, x: 10, y: 10, move: [20, 17] }],
  },
  {
    name: 'beam-tank-1',
    seed: 1,
    ticks: 900,
    units: [
      {
        type: 30,
        x: 10,
        y: 10,
        dir: 4,
        state: { dir1: 4 },
      },
      { owner: 1, x: 14, y: 10, dir: 12 },
    ],
  },
  {
    name: 'beam-tank-2',
    seed: 2,
    ticks: 900,
    units: [
      {
        type: 30,
        x: 10,
        y: 10,
        dir: 4,
        state: { dir1: 4 },
      },
      { owner: 1, x: 14, y: 10, dir: 12 },
    ],
  },
  {
    name: 'beam-tank-17',
    seed: 17,
    ticks: 900,
    units: [
      {
        type: 30,
        x: 10,
        y: 10,
        dir: 4,
        state: { dir1: 4 },
      },
      { owner: 1, x: 14, y: 10, dir: 12 },
    ],
  },
  {
    name: 'beam-moving-target',
    ticks: 900,
    units: [
      {
        type: 30,
        x: 10,
        y: 10,
        dir: 4,
        state: { dir1: 4 },
      },
      { owner: 1, x: 12, y: 10, dir: 5, move: [20, 17] },
    ],
  },
  {
    name: 'beam-moving-shooter',
    ticks: 900,
    units: [
      {
        type: 30,
        x: 10,
        y: 10,
        dir: 4,
        state: { dir1: 4 },
        move: [20, 17],
      },
      { owner: 1, x: 14, y: 10 },
    ],
  },
  {
    name: 'beam-target-death',
    ticks: 900,
    units: [
      {
        type: 30,
        x: 10,
        y: 10,
        dir: 4,
        state: { dir1: 4 },
      },
      {
        owner: 1,
        x: 14,
        y: 10,
        state: { hp: 20 },
      },
    ],
  },
  {
    name: 'beam-shooter-death',
    ticks: 900,
    units: [
      {
        type: 30,
        x: 10,
        y: 10,
        dir: 4,
        state: { dir1: 4, hp: 70 },
      },
      { owner: 1, x: 14, y: 10, dir: 12 },
    ],
  },
  {
    name: 'beam-duel',
    ticks: 900,
    units: [
      {
        type: 30,
        x: 10,
        y: 10,
        dir: 4,
        state: { dir1: 4 },
      },
      {
        type: 30,
        owner: 1,
        x: 12,
        y: 10,
        dir: 12,
        state: { dir1: 12 },
      },
    ],
  },
  {
    name: 'beam-mutual-death',
    ticks: 900,
    units: [
      {
        type: 30,
        x: 10,
        y: 10,
        dir: 4,
        state: { dir1: 4, hp: 20 },
      },
      {
        type: 30,
        owner: 1,
        x: 12,
        y: 10,
        dir: 12,
        state: { dir1: 12, hp: 20 },
      },
    ],
  },
  {
    name: 'beam-crossing-0',
    ticks: 600,
    units: [
      {
        type: 30,
        x: 10,
        y: 10,
        dir: 4,
        state: { dir1: 4, cooldowns: [0, 0] },
      },
      { owner: 1, x: 14, y: 10, dir: 12, move: [8, 10] },
    ],
  },
  {
    name: 'beam-crossing-20',
    ticks: 600,
    units: [
      {
        type: 30,
        x: 10,
        y: 10,
        dir: 4,
        state: { dir1: 4, cooldowns: [20, 0] },
      },
      { owner: 1, x: 14, y: 10, dir: 12, move: [8, 10] },
    ],
  },
  {
    name: 'beam-group',
    ticks: 900,
    units: [
      {
        type: 30,
        x: 10,
        y: 10,
        dir: 4,
        state: { dir1: 4 },
      },
      {
        type: 30,
        x: 11,
        y: 10,
        dir: 4,
        state: { dir1: 4 },
      },
      {
        owner: 1,
        x: 14,
        y: 10,
        state: { hp: 60 },
      },
      { owner: 1, x: 14, y: 11, dir: 12 },
    ],
  },
  {
    name: 'beam-shared-target',
    ticks: 900,
    units: [
      {
        type: 30,
        x: 10,
        y: 10,
        dir: 4,
        state: { dir1: 4 },
      },
      {
        type: 30,
        x: 11,
        y: 10,
        dir: 4,
        state: { dir1: 4 },
      },
      {
        owner: 1,
        x: 14,
        y: 10,
        state: { hp: 60 },
      },
    ],
  },
  {
    name: 'beam-initial-phase',
    startTick: 1,
    ticks: 600,
    units: [
      {
        type: 30,
        x: 10,
        y: 10,
        dir: 4,
        state: { dir1: 4 },
      },
      { owner: 1, x: 14, y: 10, dir: 12 },
    ],
  },
  {
    name: 'beam-stop-source',
    ticks: 600,
    units: [
      {
        type: 30,
        x: 10,
        y: 10,
        dir: 4,
        state: { dir1: 4 },
      },
      { owner: 1, x: 14, y: 10, dir: 12 },
    ],
    commands: [{ tick: 23, id: 1, kind: 'stop' }],
  },
];
beamScenarios.push(
  ...[10, 15, 20, 25].map(delay => ({
    name: `beam-shell-${delay}`,
    ticks: 300,
    units: [
      { type: 30, x: 10, y: 10, dir: 4, state: { dir1: 4 } },
      { x: 11, y: 10, dir: 4, state: { dir1: 4, cooldowns: [delay, 0] } },
      { owner: 1, x: 14, y: 10, state: { hp: 60 } },
    ],
  })),
);
scenarios.push(...beamScenarios);

export const flameScenarios = [
  { name: 'flamethrower-idle', ticks: 600, units: [{ type: 5, x: 10, y: 10 }] },
  { name: 'flamethrower-move', ticks: 600, units: [{ type: 5, x: 10, y: 10, move: [20, 17] }] },
  ...[1, 2, 17].map(seed => ({
    name: `flame-tank-${seed}`,
    seed,
    ticks: 900,
    units: [
      { type: 5, x: 10, y: 10, dir: 4 },
      { owner: 1, x: 11, y: 10, dir: 12, state: { dir1: 12 } },
    ],
  })),
  ...[
    [0, -1],
    [1, -1],
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [-1, -1],
  ].map(([dx, dy], i) => ({
    name: `flame-cone-${i}`,
    ticks: 600,
    units: [
      { type: 5, x: 10, y: 10, dir: i * 2 },
      { owner: 1, x: 10 + dx, y: 10 + dy },
      { owner: 1, x: 10 + dx * 2, y: 10 + dy * 2 },
    ],
  })),
  ...['shooter', 'target'].map(who => ({
    name: `flame-moving-${who}`,
    ticks: 900,
    units: [
      { type: 5, x: 10, y: 10, dir: 4 },
      { owner: 1, x: 11, y: 10, dir: 12, state: { dir1: 12 } },
    ],
    commands: [{ tick: 5, id: who === 'shooter' ? 1 : 2, kind: 'move', x: 18, y: 15 }],
  })),
  {
    name: 'flame-shooter-death',
    ticks: 600,
    units: [
      { type: 5, x: 10, y: 10, dir: 4, state: { hp: 20 } },
      { owner: 1, x: 11, y: 10, dir: 12, state: { dir1: 12 } },
    ],
  },
  {
    name: 'flame-target-death',
    ticks: 600,
    units: [
      { type: 5, x: 10, y: 10, dir: 4 },
      { owner: 1, x: 11, y: 10, state: { hp: 5 } },
    ],
  },
  {
    name: 'flame-friendly-cone',
    ticks: 600,
    units: [
      { type: 5, x: 10, y: 10, dir: 4 },
      { owner: 1, x: 12, y: 10 },
      { x: 11, y: 10 },
    ],
  },
  {
    name: 'flame-duel',
    ticks: 900,
    units: [
      { type: 5, x: 10, y: 10, dir: 4 },
      { type: 5, owner: 1, x: 11, y: 10, dir: 12 },
    ],
  },
  {
    name: 'flame-stop-source',
    ticks: 600,
    units: [
      { type: 5, x: 10, y: 10, dir: 4 },
      { owner: 1, x: 11, y: 10, dir: 12, state: { dir1: 12 } },
    ],
    commands: [{ tick: 5, id: 1, kind: 'stop' }],
  },
  {
    name: 'flame-initial-phase',
    startTick: 1,
    ticks: 600,
    units: [
      { type: 5, x: 10, y: 10, dir: 4 },
      { owner: 1, x: 11, y: 10, dir: 12, state: { dir1: 12 } },
    ],
  },
];
flameScenarios.push({
  name: 'flame-area',
  ticks: 600,
  units: [
    { type: 5, x: 10, y: 10, dir: 4 },
    { owner: 1, x: 12, y: 10, state: { hp: 400 } },
    { owner: 1, x: 11, y: 10 },
  ],
});
scenarios.push(...flameScenarios);

export const sonicScenarios = [
  { name: 'thunder-idle', ticks: 600, units: [{ type: 34, x: 10, y: 10 }] },
  { name: 'thunder-move', ticks: 600, units: [{ type: 34, x: 10, y: 10, move: [20, 17] }] },
  ...[1, 2, 17].map(seed => ({
    name: `sonic-tank-${seed}`,
    seed,
    ticks: 900,
    units: [
      { type: 34, x: 10, y: 10, dir: 4 },
      { owner: 1, x: 13, y: 10 },
    ],
  })),
  ...[
    [0, -3],
    [2, -3],
    [3, -3],
    [3, -1],
    [3, 0],
    [3, 1],
    [3, 3],
    [2, 3],
    [0, 3],
    [-2, 3],
    [-3, 3],
    [-3, 1],
    [-3, 0],
    [-3, -1],
    [-3, -3],
    [-2, -3],
  ].map(([dx, dy], i) => ({
    name: `sonic-cone-${i}`,
    ticks: 600,
    units: [
      { type: 34, x: 10, y: 10, dir: i },
      { owner: 1, x: 10 + dx, y: 10 + dy },
      { owner: 1, x: 10 + dx + 1, y: 10 + dy },
    ],
  })),
  ...['shooter', 'target'].map(who => ({
    name: `sonic-moving-${who}`,
    ticks: 900,
    units: [
      { type: 34, x: 10, y: 10, dir: 4 },
      { owner: 1, x: 13, y: 10, dir: 4 },
    ],
    commands: [{ tick: 3, id: who === 'shooter' ? 1 : 2, kind: 'move', x: 18, y: 10 }],
  })),
  {
    name: 'sonic-moving-fire',
    ticks: 900,
    units: [
      { type: 34, x: 10, y: 10, dir: 4, move: [20, 10] },
      { owner: 1, x: 13, y: 10 },
      { owner: 1, x: 16, y: 10 },
      { owner: 1, x: 19, y: 10 },
    ],
  },
  {
    name: 'sonic-shooter-death',
    ticks: 900,
    units: [
      { type: 34, x: 10, y: 10, dir: 4, state: { hp: 20 } },
      { type: 4, owner: 1, x: 11, y: 10, dir: 12 },
    ],
  },
  {
    name: 'sonic-target-death',
    ticks: 900,
    units: [
      { type: 34, x: 10, y: 10, dir: 4 },
      { owner: 1, x: 13, y: 10, state: { hp: 20 } },
      { x: 12, y: 10, dir: 4, state: { dir1: 4 } },
      { owner: 1, x: 14, y: 10 },
    ],
  },
  {
    name: 'sonic-friendly-cone',
    ticks: 600,
    units: [
      { type: 34, x: 10, y: 10, dir: 4 },
      { owner: 1, x: 13, y: 10 },
      { x: 12, y: 10 },
    ],
  },
  {
    name: 'sonic-stop-source',
    ticks: 600,
    units: [
      { type: 34, x: 10, y: 10, dir: 4 },
      { owner: 1, x: 13, y: 10 },
    ],
    commands: [{ tick: 3, id: 1, kind: 'stop' }],
  },
  {
    name: 'sonic-initial-phase',
    startTick: 1,
    ticks: 600,
    units: [
      { type: 34, x: 10, y: 10, dir: 4 },
      { owner: 1, x: 13, y: 10 },
    ],
  },
];
scenarios.push(...sonicScenarios);

const napalmFlamer = {
  type: 5,
  x: 10,
  y: 10,
  dir: 4,
  state: { active: true, energy: 300 * 65536 },
};
export const napalmScenarios = [
  { name: 'napalm-idle', ticks: 600, units: [napalmFlamer] },
  {
    name: 'napalm-recharge',
    ticks: 600,
    units: [{ ...napalmFlamer, state: { active: false, energy: 0 } }],
  },
  {
    name: 'napalm-empty',
    ticks: 600,
    units: [{ ...napalmFlamer, state: { active: true, energy: 1 } }],
  },
  {
    name: 'napalm-paralysed',
    ticks: 600,
    units: [{ ...napalmFlamer, state: { ...napalmFlamer.state, paralysis: 12 } }],
  },
  ...[0, 6, 7, 30].map(type => ({
    name: `napalm-victim-${type}`,
    ticks: 900,
    units: [napalmFlamer, { type, owner: 1, x: 12, y: 10 }],
  })),
  {
    name: 'napalm-drain',
    ticks: 600,
    units: [
      { ...napalmFlamer, state: { active: true, energy: 10 * 65536 } },
      { owner: 1, x: 12, y: 10 },
    ],
  },
  {
    name: 'napalm-source-death',
    ticks: 600,
    units: [
      { ...napalmFlamer, state: { ...napalmFlamer.state, hp: 20 } },
      { owner: 1, x: 12, y: 10, dir: 12, state: { dir1: 12 } },
    ],
  },
  {
    name: 'napalm-target-death',
    ticks: 600,
    units: [napalmFlamer, { owner: 1, x: 12, y: 10, state: { hp: 10 } }],
  },
  ...['shooter', 'target'].map(who => ({
    name: `napalm-moving-${who}`,
    ticks: 900,
    units: [napalmFlamer, { owner: 1, x: 12, y: 10 }],
    commands: [{ tick: 5, id: who === 'shooter' ? 1 : 2, kind: 'move', x: 20, y: 17 }],
  })),
  {
    name: 'napalm-area',
    ticks: 900,
    units: [
      napalmFlamer,
      { owner: 1, x: 12, y: 10, state: { hp: 400 } },
      { owner: 1, x: 11, y: 10 },
    ],
  },
  {
    name: 'napalm-two-sources',
    ticks: 900,
    units: [napalmFlamer, { ...napalmFlamer, y: 11 }, { owner: 1, x: 12, y: 10 }],
  },
  {
    name: 'napalm-initial-phase',
    startTick: 1,
    ticks: 600,
    units: [napalmFlamer, { owner: 1, x: 12, y: 10 }],
  },
].map(f => ({ ...f, napalm: [0] }));
scenarios.push(...napalmScenarios);

const incendiaryChopper = { type: 9, x: 10, y: 10, dir: 4, state: { energy: 100 * 65536 } };
const incendiaryCommand = { tick: 1, id: 1, kind: 'incendiary', x: 14, y: 10 };
export const incendiaryScenarios = [
  { name: 'incendiary-idle', units: [incendiaryChopper] },
  { name: 'incendiary-recharge', units: [{ ...incendiaryChopper, state: { energy: 0 } }] },
  {
    name: 'incendiary-paralysed',
    units: [{ ...incendiaryChopper, state: { energy: 0, paralysis: 12 } }],
  },
  { name: 'incendiary-empty-cell', units: [incendiaryChopper], commands: [incendiaryCommand] },
  ...[0, 6, 7, 30].map(type => ({
    name: `incendiary-victim-${type}`,
    units: [incendiaryChopper, { type, owner: 1, x: 14, y: 10 }],
    commands: [incendiaryCommand],
  })),
  ...[
    [10, 6],
    [14, 14],
    [6, 13],
    [7, 7],
  ].map(([x, y], i) => ({
    name: `incendiary-angle-${i}`,
    units: [incendiaryChopper, { owner: 1, x, y }],
    commands: [{ ...incendiaryCommand, x, y }],
  })),
  {
    name: 'incendiary-two-sources',
    units: [incendiaryChopper, { ...incendiaryChopper, y: 11 }, { owner: 1, x: 14, y: 10 }],
    commands: [incendiaryCommand, { ...incendiaryCommand, id: 2 }],
  },
  {
    name: 'incendiary-target',
    units: [incendiaryChopper, { owner: 1, x: 14, y: 10 }],
    commands: [{ ...incendiaryCommand, x: undefined, y: undefined, targetId: 2 }],
  },
  ...['shooter', 'target'].map(who => ({
    name: `incendiary-moving-${who}`,
    units: [incendiaryChopper, { owner: 1, x: 14, y: 10 }],
    commands: [
      incendiaryCommand,
      { tick: 5, id: who === 'shooter' ? 1 : 2, kind: 'move', x: 20, y: 17 },
    ],
  })),
  {
    name: 'incendiary-area',
    units: [
      incendiaryChopper,
      { owner: 1, x: 15, y: 11 },
      { owner: 1, x: 14, y: 10 },
      { owner: 1, x: 13, y: 9 },
      { x: 14, y: 11 },
    ],
    commands: [incendiaryCommand],
  },
  {
    name: 'incendiary-target-death',
    units: [incendiaryChopper, { owner: 1, x: 14, y: 10, state: { hp: 10 } }],
    commands: [incendiaryCommand],
  },
  {
    name: 'incendiary-source-death',
    units: [
      { ...incendiaryChopper, state: { energy: 100 * 65536, hp: 10 } },
      { type: 4, owner: 1, x: 14, y: 10, dir: 12, state: { dir1: 12 } },
    ],
    commands: [incendiaryCommand],
  },
  {
    name: 'incendiary-repeat',
    ticks: 4200,
    units: [incendiaryChopper, { owner: 1, x: 14, y: 10 }],
    commands: [incendiaryCommand, { ...incendiaryCommand, tick: 3300 }],
  },
].map(f => ({ ticks: 900, ...f, incendiary: [0] }));
scenarios.push(...incendiaryScenarios);

const autoChopper = { ...incendiaryChopper, state: { energy: 100 * 65536, auto: true } };
export const autoIncendiaryScenarios = [
  { name: 'auto-incendiary-idle', units: [autoChopper] },
  {
    name: 'auto-incendiary-disabled',
    units: [
      { ...autoChopper, state: { energy: 6553600, auto: false } },
      { owner: 1, x: 14, y: 10 },
    ],
  },
  {
    name: 'auto-incendiary-uncharged',
    units: [
      { ...autoChopper, state: { energy: 0, auto: true } },
      { owner: 1, x: 14, y: 10 },
    ],
  },
  ...[0, 4, 6, 9, 10, 30].map(type => ({
    name: `auto-incendiary-victim-${type}`,
    units: [autoChopper, { type, owner: 1, x: 14, y: 10 }],
  })),
  {
    name: 'auto-incendiary-cluster',
    units: [
      autoChopper,
      { owner: 1, x: 14, y: 10 },
      { owner: 1, x: 14, y: 11 },
      { owner: 1, x: 13, y: 9 },
    ],
  },
  {
    name: 'auto-incendiary-friendly',
    units: [autoChopper, { owner: 1, x: 14, y: 10 }, { x: 13, y: 10 }],
  },
  {
    name: 'auto-incendiary-priority',
    units: [autoChopper, { type: 4, owner: 1, x: 13, y: 10 }, { owner: 1, x: 7, y: 10 }],
  },
  {
    name: 'auto-incendiary-tie',
    units: [autoChopper, { owner: 1, x: 7, y: 10 }, { owner: 1, x: 13, y: 10 }],
  },
  {
    name: 'auto-incendiary-edge',
    units: [
      { ...autoChopper, x: 2, y: 2 },
      { owner: 1, x: 1, y: 1 },
    ],
  },
  {
    name: 'auto-incendiary-paralysed',
    units: [
      { ...autoChopper, state: { ...autoChopper.state, paralysis: 12 } },
      { owner: 1, x: 14, y: 10 },
    ],
  },
  {
    name: 'auto-incendiary-moving',
    units: [
      { ...autoChopper, move: [18, 10] },
      { owner: 1, x: 14, y: 10 },
    ],
  },
  {
    name: 'auto-incendiary-attack-order',
    units: [autoChopper, { owner: 1, x: 14, y: 10 }],
    commands: [{ tick: 1, id: 1, kind: 'attack', targetId: 2 }],
  },
  {
    name: 'auto-incendiary-two-sources',
    units: [
      autoChopper,
      { ...autoChopper, y: 11 },
      { owner: 1, x: 14, y: 10 },
      { owner: 1, x: 13, y: 8 },
    ],
  },
  {
    name: 'auto-incendiary-burning-priority',
    units: [
      autoChopper,
      { ...autoChopper, y: 11, state: { energy: 6500000, auto: true } },
      { owner: 1, x: 14, y: 10 },
      { owner: 1, x: 13, y: 8 },
    ],
  },
  {
    name: 'auto-incendiary-repeat',
    ticks: 4200,
    units: [autoChopper, { owner: 1, x: 14, y: 10 }, { type: 7, owner: 1, x: 25, y: 25 }],
    commands: [{ tick: 3300, id: 3, kind: 'move', x: 14, y: 10 }],
  },
].map(f => ({ ticks: 900, incendiary: [0], ...f }));
scenarios.push(...autoIncendiaryScenarios);

const cloudChaos = { type: 29, x: 10, y: 10, dir: 4, state: { energy: 210 * 65536 } };
const cloudCommand = { tick: 1, id: 1, kind: 'radioactiveCloud', x: 14, y: 10 };
export const cloudScenarios = [
  { name: 'cloud-idle', units: [cloudChaos] },
  { name: 'cloud-recharge', units: [{ ...cloudChaos, state: { energy: 0 } }] },
  { name: 'cloud-paralysed', units: [{ ...cloudChaos, state: { energy: 0, paralysis: 12 } }] },
  { name: 'cloud-empty', units: [cloudChaos], commands: [cloudCommand] },
  ...[0, 6, 7, 9, 30].map(type => ({
    name: `cloud-victim-${type}`,
    units: [cloudChaos, { type, owner: 1, x: 14, y: 10 }],
    commands: [cloudCommand],
  })),
  { name: 'cloud-friendly', units: [cloudChaos, { x: 14, y: 10 }], commands: [cloudCommand] },
  {
    name: 'cloud-area',
    units: [cloudChaos, { owner: 1, x: 15, y: 11 }, { owner: 1, x: 14, y: 10 }, { x: 13, y: 9 }],
    commands: [cloudCommand],
  },
  ...['shooter', 'target'].map(who => ({
    name: `cloud-moving-${who}`,
    units: [cloudChaos, { owner: 1, x: 14, y: 10 }],
    commands: [
      cloudCommand,
      { tick: 5, id: who === 'shooter' ? 1 : 2, kind: 'move', x: 20, y: 17 },
    ],
  })),
  {
    name: 'cloud-source-death',
    units: [
      { ...cloudChaos, state: { energy: 210 * 65536, hp: 10 } },
      { owner: 1, x: 14, y: 10, dir: 12, state: { dir1: 12 } },
    ],
    commands: [cloudCommand],
  },
  {
    name: 'cloud-target-death',
    units: [cloudChaos, { owner: 1, x: 14, y: 10, state: { hp: 10 } }],
    commands: [cloudCommand],
  },
  {
    name: 'cloud-overlap',
    units: [cloudChaos, { ...cloudChaos, y: 11 }, { owner: 1, x: 14, y: 10 }],
    commands: [cloudCommand, { ...cloudCommand, id: 2 }],
  },
  {
    name: 'cloud-edge',
    units: [{ ...cloudChaos, x: 2, y: 2 }],
    commands: [{ ...cloudCommand, x: 1, y: 1 }],
  },
  {
    name: 'cloud-repeat',
    ticks: 4200,
    units: [cloudChaos],
    commands: [cloudCommand, { ...cloudCommand, tick: 3300 }],
  },
].map(f => ({ ticks: 900, radioactiveCloud: [0], ...f }));
scenarios.push(...cloudScenarios);

const autoChaos = { ...cloudChaos, state: { energy: 210 * 65536, auto: true } };
export const autoCloudScenarios = [
  { name: 'auto-cloud-idle', units: [autoChaos] },
  {
    name: 'auto-cloud-disabled',
    units: [
      { ...autoChaos, state: { energy: 210 * 65536, auto: false } },
      { owner: 1, x: 14, y: 10 },
    ],
  },
  {
    name: 'auto-cloud-uncharged',
    units: [
      { ...autoChaos, state: { energy: 0, auto: true } },
      { owner: 1, x: 14, y: 10 },
    ],
  },
  ...[0, 6, 7, 9, 30].map(type => ({
    name: `auto-cloud-victim-${type}`,
    units: [autoChaos, { type, owner: 1, x: 14, y: 10 }],
  })),
  { name: 'auto-cloud-beyond-range', units: [autoChaos, { owner: 1, x: 18, y: 10 }] },
  {
    name: 'auto-cloud-blocked-friendly',
    units: [
      autoChaos,
      { owner: 1, x: 14, y: 10 },
      ...[
        [13, 10],
        [15, 10],
        [14, 9],
        [14, 11],
      ].map(([x, y]) => ({ x, y })),
    ],
  },
  {
    name: 'auto-cloud-cluster',
    units: [
      autoChaos,
      { owner: 1, x: 14, y: 10 },
      { owner: 1, x: 14, y: 11 },
      { owner: 1, x: 13, y: 9 },
    ],
  },
  { name: 'auto-cloud-friendly', units: [autoChaos, { owner: 1, x: 14, y: 10 }, { x: 13, y: 10 }] },
  {
    name: 'auto-cloud-tie',
    units: [autoChaos, { owner: 1, x: 7, y: 10 }, { owner: 1, x: 13, y: 10 }],
  },
  {
    name: 'auto-cloud-spread',
    units: [
      autoChaos,
      { owner: 1, x: 6, y: 9 },
      { owner: 1, x: 6, y: 12 },
      { owner: 1, x: 14, y: 9 },
      { owner: 1, x: 14, y: 10 },
    ],
  },
  {
    name: 'auto-cloud-edge',
    units: [
      { ...autoChaos, x: 2, y: 2 },
      { owner: 1, x: 4, y: 2 },
    ],
  },
  {
    name: 'auto-cloud-paralysed',
    units: [
      { ...autoChaos, state: { ...autoChaos.state, paralysis: 12 } },
      { owner: 1, x: 14, y: 10 },
    ],
  },
  {
    name: 'auto-cloud-moving',
    units: [
      { ...autoChaos, move: [18, 10] },
      { owner: 1, x: 14, y: 10 },
    ],
  },
  {
    name: 'auto-cloud-attack-order',
    units: [autoChaos, { owner: 1, x: 14, y: 10 }],
    commands: [{ tick: 1, id: 1, kind: 'attack', targetId: 2 }],
  },
  {
    name: 'auto-cloud-two-sources',
    units: [
      autoChaos,
      { ...autoChaos, y: 11 },
      { owner: 1, x: 14, y: 10 },
      { owner: 1, x: 13, y: 8 },
    ],
  },
  {
    name: 'auto-cloud-existing-cloud',
    units: [
      autoChaos,
      { ...autoChaos, y: 11, state: { energy: 210 * 65536 - 4 * 13107, auto: true } },
      { owner: 1, x: 14, y: 10 },
      { owner: 1, x: 13, y: 8 },
    ],
  },
  {
    name: 'auto-cloud-repeat',
    ticks: 4200,
    units: [autoChaos, { owner: 1, x: 14, y: 10 }, { type: 7, owner: 1, x: 25, y: 25 }],
    commands: [{ tick: 3300, id: 3, kind: 'move', x: 14, y: 10 }],
  },
].map(f => ({ ticks: 900, radioactiveCloud: [0], ...f }));
scenarios.push(...autoCloudScenarios);

// Vampire self-destruction and the persistent Corrosive Gas left on its cell.
export const gasScenarios = [
  {
    name: 'gas-hostile-ground',
    units: [
      { type: 11, x: 10, y: 10 },
      { owner: 1, x: 11, y: 10 },
    ],
  },
  {
    name: 'gas-hostile-air',
    units: [
      { type: 11, x: 10, y: 10 },
      { type: 10, owner: 1, x: 11, y: 10 },
    ],
  },
  {
    name: 'gas-diagonal',
    units: [
      { type: 11, x: 10, y: 10 },
      { x: 11, y: 11 },
    ],
  },
  {
    name: 'gas-outside',
    units: [
      { type: 11, x: 10, y: 10 },
      { x: 12, y: 10 },
    ],
  },
  {
    name: 'gas-edge',
    units: [
      { type: 11, x: 1, y: 1 },
      { x: 2, y: 1 },
    ],
  },
  {
    name: 'gas-lethal',
    units: [
      { type: 11, x: 10, y: 10 },
      { x: 11, y: 10, state: { hp: 20 } },
    ],
  },
  {
    name: 'gas-moving-victim',
    units: [
      { type: 11, x: 10, y: 10 },
      { x: 11, y: 10, move: [18, 10] },
    ],
  },
  {
    name: 'gas-moving-source',
    units: [
      { type: 11, x: 10, y: 10, move: [18, 10] },
      { x: 11, y: 10 },
    ],
    commands: [{ tick: 12, id: 1, kind: 'corrosiveGas' }],
  },
  {
    name: 'gas-multiple-victims',
    units: [
      { type: 11, x: 10, y: 10 },
      { x: 11, y: 11 },
      { type: 10, x: 10, y: 9 },
      { x: 9, y: 9 },
      { type: 11, x: 9, y: 10 },
    ],
  },
  {
    name: 'gas-overlap',
    units: [
      { type: 11, x: 10, y: 10 },
      { type: 11, x: 11, y: 10 },
      { x: 10, y: 11 },
    ],
    commands: [
      { tick: 1, id: 1, kind: 'corrosiveGas' },
      { tick: 4, id: 2, kind: 'corrosiveGas' },
    ],
  },
  {
    name: 'gas-combat-death',
    units: [
      { type: 11, x: 10, y: 10, state: { hp: 10 } },
      { type: 4, owner: 1, x: 12, y: 10 },
    ],
    commands: [{ tick: 1, id: 2, kind: 'attack', targetId: 1 }],
  },
  {
    name: 'gas-unresearched-death',
    corrosiveGas: [],
    units: [
      { type: 11, x: 10, y: 10, state: { hp: 10 } },
      { type: 4, owner: 1, x: 12, y: 10 },
    ],
    commands: [{ tick: 1, id: 2, kind: 'attack', targetId: 1 }],
  },
  { name: 'gas-empty', units: [{ type: 11, x: 10, y: 10 }] },
  {
    name: 'gas-friendly-ground',
    units: [
      { type: 11, x: 10, y: 10 },
      { x: 11, y: 10 },
    ],
  },
  {
    name: 'gas-friendly-air',
    units: [
      { type: 11, x: 10, y: 10 },
      { type: 10, x: 11, y: 10 },
    ],
  },
  {
    name: 'gas-vampire-immunity',
    units: [
      { type: 11, x: 10, y: 10 },
      { type: 11, x: 11, y: 10 },
    ],
  },
].map(f => ({
  ticks: 900,
  corrosiveGas: [0],
  commands: [{ tick: 1, id: 1, kind: 'corrosiveGas' }],
  ...f,
}));
scenarios.push(...gasScenarios);
