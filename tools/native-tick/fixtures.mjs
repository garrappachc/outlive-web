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
