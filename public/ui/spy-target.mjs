// Espionage targets: the refusals of a mission's click (0x482730) and the hint box that shows
// them, or the success chance, while the target is being chosen (0x4817f0 → 0x481d20).
import { BUILDINGS } from '../simulation.mjs';
import { game } from './state.mjs';
import { cellAt, minimapCell } from './view.mjs';

// Open Sight, Lock Buildings and the ICBM missions aim at a region (0x8d / 0x90 / 0x97 skip the
// target-player checks); the others at the player owning the clicked object.
export const regional = mission => mission === 1 || mission === 4 || mission === 5;

// Native 0x486350: a non-allied, non-neutral building other than an intelligence building, on
// explored ground within the lock radius.
// ponytail: live buildings stand in for the remembered-object records under fog.
function lockable(sim, at, owner) {
  const W = sim.map.width;
  return sim.entities.some(
    e =>
      e.hp > 0 &&
      BUILDINGS.has(e.type) &&
      e.owner < 8 &&
      ![21, 46].includes(e.type) &&
      sim.relation(e.owner, owner) !== 2 &&
      (!sim.fog || sim.explored[Math.round(e.y) * W + Math.round(e.x)]) &&
      Math.hypot(e.x - at.x, e.y - at.y) <= sim.intelInfo.lockRadius,
  );
}

// The refusal (STRING 229–235) for `mission` from `center` at `target` (an entity, or a
// remembered object's { owner, type }) or the cell `at`; null when the mission may start.
export function spyRefusal(sim, center, mission, target, at) {
  if (mission === 1) return null;
  if (mission === 4) return lockable(sim, at, center.owner) ? null : 'There is no building that may be locked';
  if (mission === 5) return sim.enemyIcbm(center.owner) ? null : 'No enemy ICBM was detected';
  if (!target || target.owner === 8) return 'Invalid target for spying';
  if (target.owner === center.owner) return "Can't spy yourself";
  // An enemy Abominable / Camouflaged Raider (types 50/51, 0x4d9880).
  if (target.id && [50, 51].includes(target.type) && sim.relation(center.owner, target.owner) !== 2)
    return 'Invalid target for spying';
  if (sim.players[target.owner]?.defeated) return "Can't spy eliminated players";
  if (mission === 2 && sim.types.get(target.type).faction !== sim.type(center).faction)
    return "Can't steal research from another race";
  if (mission === 3 && sim.relation(target.owner, center.owner) === 2) return "Can't monitor allied players";
  return null;
}

// The hint's text for the pointer state `h` (cursor.mjs hover): over a live or remembered
// object, or over open ground for a regional mission; none over the interface.
export function spyHint(h) {
  const sim = game.sim,
    m = /^spy:(\d)$/.exec(game.action ?? ''),
    center = game.selected.length === 1 && sim.entity(game.selected[0]);
  if (!m || !h || !center || ![21, 46].includes(center.type)) return null;
  const mission = Number(m[1]);
  let target = null;
  if (h.region === 4 || h.region === 5 || (h.region === 1 && h.category < 2)) target = h.entity;
  else if (h.region === 6 || h.region === 7 || (h.region === 1 && h.category < 4))
    target = { owner: h.owner, type: h.type };
  else if (!((h.region === 3 || h.region === 1) && regional(mission))) return null;
  const mini = h.region === 1 && game.hud.minimapAt(game.pointer.x, game.pointer.y),
    p = mini ? minimapCell(mini.x, mini.y) : cellAt(game.pointer.x, game.pointer.y);
  if (!p) return null;
  const at = { x: Math.round(p.x), y: Math.round(p.y) },
    refusal = spyRefusal(sim, center, mission, target, at);
  if (refusal) return refusal;
  // "%s: %d%%" with STRING 240, the chance of 0x482410 kept within 0–100.
  const chance = sim.missionChance(center.owner, mission, target?.owner, at);
  return `Success probability: ${Math.max(0, Math.min(100, chance))}%`;
}
