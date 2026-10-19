// Computer-player knobs: the native per-difficulty tables, one set per computer player.
// Difficulty 3 ("Trained", not in the original) plays Hard with TRAINED overrides found by
// tools/tune.mjs; difficulties 0–2 use exactly the native values.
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
// Search bounds for tools/tune.mjs: [min, max, integer].
export const BOUNDS = {
  armyCap: [2000, 40000, true],
  weak: [0.1, 1, false],
  retry: [0, 2400, true],
  towerSpacing: [3, 10, true],
  abominable: [20, 400, true],
  troopShare: [0.1, 1, false],
  turretIncome: [0, 6000, true],
  mineIncome: [0, 8000, true],
};
// ponytail: hand-pasted from tools/tune.mjs output; regenerate after changing the AI.
export const TRAINED = {};

export const knobs = (difficulty, overrides) => {
  const d = Math.min(difficulty, 2),
    k = structuredClone(SLOT_KNOBS);
  for (const [name, v] of Object.entries(KNOBS)) k[name] = v[d];
  return Object.assign(k, structuredClone(overrides ?? (difficulty === 3 ? TRAINED : {})));
};
