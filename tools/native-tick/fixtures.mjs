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
];
