// Computer-player knobs: the native per-difficulty tables, one set per computer player.
// Difficulty 3 ("Trained", not in the original) plays Hard with TRAINED overrides found by
// tools/tune.mjs, one set per race (0 Human, 1 Robot); difficulties 0–2 use exactly the native
// values.
export const KNOBS = {
  armyCap: [2500, 7500, 15000],
  weak: [0.33, 0.5, 0.66],
  retry: [1200, 600, 0],
  towerSpacing: [8, 6, 4],
  abominable: [240, 120, 60],
  troopShare: [0.25, 0.4000000059604645, 0.6000000238418579],
};
// Indexed by turret / mine slot, not difficulty.
export const SLOT_KNOBS = {
  turretIncome: [1500, 2250, 3000],
  mineIncome: [2500, 4000, 0],
};
// Not in the native tables: 1 / its native constant at every difficulty. `prior` scales each
// module's priority when requests are admitted (0x460bb0; modules 0 master … 11 diplomacy);
// `assault` is the credit range an assault plan is sized for (0x46a240: 2000–10000). Not in
// the original at all: `screen` holds an assault's weaker ground type back (ai-attack.mjs fight).
export const EXTRA_KNOBS = {
  prior: Array(12).fill(1),
  assault: [2000, 10000],
  screen: 0,
};
// Search bounds for tools/tune.mjs: [min, max, integer or 'log' (stepped as a ratio)].
export const BOUNDS = {
  armyCap: [2000, 40000, true],
  weak: [0.1, 1, false],
  retry: [0, 2400, true],
  towerSpacing: [3, 10, true],
  abominable: [20, 400, true],
  troopShare: [0.1, 1, false],
  turretIncome: [0, 6000, true],
  mineIncome: [0, 8000, true],
  prior: [0.25, 4, 'log'],
  assault: [500, 40000, true],
  screen: [0, 1, false],
};
// ponytail: hand-pasted from tools/tune.mjs output; regenerate after changing the AI.
// Human: 16 rounds of 24 90-minute Duel games vs Hard; on unused seeds it scores +0.42 vs Hard
// on Duel (7W/1L of 24), but only +0.05 on Two Bases and −0.09 on Urban Chaos.
// `screen` 0.5 (set by hand): +0.20 (4W/2L of 36) vs +0.08 (2W/2L) without it, on 13 maps.
export const TRAINED = [
  {
    turretIncome: [0, 440, 800],
    mineIncome: [8000, 5819, 3915],
    armyCap: 4331,
    weak: 0.7789357768177744,
    retry: 675,
    towerSpacing: 4,
    abominable: 400,
    troopShare: 0.9306193969592611,
    screen: 0.5,
  },
  // Robot: 13 rounds of 24 90-minute games vs Hard rotating through every Robot seat of 12 maps;
  // on unused seeds it scores −0.18 (0W/3L of 36) where the previous set scored −0.27 (1W/5L).
  // `assault` is inverted (lo > hi): plans are sized for 2000 below 2000 credits, else for 500.
  {
    turretIncome: [0, 647, 0],
    mineIncome: [7304, 5541, 4551],
    prior: [1, 1, 1, 1, 1, 1, 1.129273664104598, 1, 1, 1, 1, 1],
    assault: [2000, 500],
    armyCap: 14902,
    weak: 0.1456369091212012,
    retry: 0,
    towerSpacing: 4,
    abominable: 66,
    troopShare: 0.5620577779989365,
  },
];

export const knobs = (difficulty, overrides, race = 0) => {
  const d = Math.min(difficulty, 2),
    k = structuredClone({ ...SLOT_KNOBS, ...EXTRA_KNOBS });
  for (const [name, v] of Object.entries(KNOBS)) k[name] = v[d];
  return Object.assign(k, structuredClone(overrides ?? (difficulty === 3 ? TRAINED[race] : {})));
};
