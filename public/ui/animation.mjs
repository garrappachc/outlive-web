// Native unit/building animation driver (see docs/MECHANICS.md, "Animation").
import { BUILDINGS, BUILDERS, GATHERERS } from '../simulation.mjs';
import { game } from './state.mjs';

// Native animation: 0x4d8390 advances one frame-table entry per tick (0xfe loop,
// 0xff stop, 0xfd hold); 0x4d8810 draws part sprite = base + table offset (+ facing).
export const NONE = 15,
  anims = new Map(),
  PART1_SHOWN = new Set([4, 5, 6, 9, 11, 28, 30]);
const recent = tick => tick !== undefined && game.sim.tickCount - tick < 6;
const recycling = f =>
  game.sim.entities.some(
    u =>
      u.hp > 0 &&
      (u.repairFacility === f.id ||
        (u.order?.kind === 'recycle' && u.order.targetId === f.id && Math.hypot(u.x - f.x, u.y - f.y) <= 3)),
  );
function wanted(e, t, slot) {
  const group = k => {
    const v = t.animGroups?.[k * 6 + slot];
    return v === undefined || v === 0xff || slot >= t.parts ? NONE : v;
  };
  if (BUILDINGS.has(e.type)) {
    // Per-type rules from native 0x4fd570 (parts get NONE unless listed).
    // Dock bits (+0xce, 1 << quadrant) of the gatherers working at the building; a paralysed
    // building stops its dock parts.
    const making = e.queue?.length > 0,
      locked = game.sim.locked(e),
      docks = locked ? 0 : game.sim.docks(e),
      at = (bit, anim) => (docks & bit ? anim : NONE),
      rich = e.richness >= 51 ? 0 : e.richness >= 26 ? 1 : 2,
      wind = game.sim.wind?.speed ?? 50,
      // Laboratories work while a research is set and the research budget is above zero.
      researching =
        !locked && !!e.researching && (game.sim.players[e.owner]?.researchPercent ?? 100) > 0;
    const rules = {
      // HQ: radar, flag, intake (south-west dock), exit lights while producing.
      12: [0, locked ? NONE : 1, at(4, 2), making && !locked ? 3 : NONE],
      13: [making ? 0 : NONE],
      14: [making ? 0 : NONE],
      38: [making ? 0 : NONE], // factories: exit while producing
      15: [at(4, 0), at(1, 0)],
      39: [at(4, 0), at(1, 0)], // refineries: the two front intakes
      // Ore Extractor: the drill by richness while any dock works, front arms per dock.
      16: [docks ? rich : NONE, at(4, 3), at(1, 3)],
      17: [rich], // Ore Processor, by richness
      22: [locked ? NONE : 4 - Math.min(4, Math.floor(wind / 20))], // Wind: rotor speed
      23: [0],
      // Intelligence Center: antenna spins while a mission or spy retraining runs (work+0x1d /
      // +0x2c), idle otherwise; paralysed freezes it either way.
      21: [!locked && (e.spy || e.training !== undefined) ? 0 : NONE],
      46: [locked ? NONE : 0], // Information Center: antenna always spins unless paralysed
      47: [0],
      48: [0, 1, 2],
      19: [researching ? 0 : NONE], // Research Lab: the lightning
      44: [locked ? NONE : 0, researching ? 1 : NONE], // Tech Center
      36: [making ? 0 : NONE, at(4, 1)], // Control Center
      37: [making ? 0 : NONE, making ? 1 : NONE], // Basic Factory
      40: [at(4, rich), at(1, rich), at(8, rich), at(2, rich)], // Mining Facility, a pad per dock
      41: [rich, rich === 0 ? 0 : rich], // Ore Assimilator
      // Recycle Facility: both parts work while a unit is inside being repaired or recycled
      // (+0x9f slots, +0xbd stock), stopped when idle or paralysed.
      45: recycling(e) && !locked ? [0, 1] : [],
    }[e.type];
    return rules ? (rules[slot] ?? NONE) : NONE;
  }
  if (BUILDERS.has(e.type) && e.order?.working && e.craneAnim !== undefined)
    return slot === 1 ? e.craneAnim : NONE;
  // Gatherer lights only while it picks up scraps (0x4e6470); docking leaves 0x1cc's NONE.
  if (GATHERERS.has(e.type) && recent(e.scrapTick)) return slot === 0 ? 2 : NONE;
  if (e.type === 9 && slot === 1) return 1; // Chopper rotor runs from creation (0x4d1870)
  if (e.fire === 5 || e.fire === 6) return 0; // a burning tree's flames (state 5 sets anim 0)
  return e.path?.length ? group(1) : group(0);
}
// 0x4d8390: one frame-table entry per tick (0xff stops, 0xfd holds, 0xfe loops).
function advance(t, a) {
  const next = t.animFrames[t.animStart[a.anim] + a.idx + 1];
  if (next === 0xff) {
    a.anim = NONE;
    a.idx = 0;
    a.oneShot = false;
  } else if (next === 0xfd) a.hold = true;
  else if (next === 0xfe) a.idx = 0;
  else a.idx++;
}
const held = (t, anim) => {
  let idx = 0;
  while (t.animFrames[t.animStart[anim] + idx + 1] < 0xfd) idx++;
  return { anim, idx, hold: true };
};
export function animate(e, t, info) {
  let st = anims.get(e.id);
  if (!st) {
    st = { tick: game.sim.tickCount, parts: {} };
    anims.set(e.id, st);
  }
  const every = BUILDINGS.has(e.type) ? 3 : 1;
  for (const part of info.parts) {
    const a = st.parts[part.slot] || (st.parts[part.slot] = { anim: NONE, idx: 0 });
    // A shot restarts the slot's one-shot fire animation (game.groups 2 + weapon slot).
    if (e.fired && e.fired.tick !== a.shot) {
      a.shot = e.fired.tick;
      const v = t.animGroups?.[(2 + e.fired.slot) * 6 + part.slot];
      if (v !== undefined && v !== 0xff && part.slot < t.parts) {
        a.anim = v;
        a.idx = 0;
        a.hold = false;
        a.oneShot = true;
      }
    }
    if (!a.oneShot) {
      const w = wanted(e, t, part.slot);
      if (w !== a.anim) {
        a.anim = w;
        a.idx = 0;
        a.hold = false;
      }
    }
  }
  for (; st.tick < game.sim.tickCount; st.tick++) {
    if (t.kind === 0 && game.sim.locked(e)) continue;
    if (st.tick % every) continue;
    for (const [slot, a] of Object.entries(st.parts)) {
      if (a.anim === NONE || a.hold) continue;
      if (slot === '1' && e.order?.working && e.workPaused) continue;
      advance(t, a);
    }
    if (st.fade && st.fade.anim !== NONE && !st.fade.hold) advance(t, st.fade);
  }
  // Freeze Device transformation advances in simulation because its hold
  // marker controls deployment, including while the Morpher is off screen.
  if (e.order?.kind === 'freezeDevices' && e.order.animation !== undefined) {
    const word = e.order.animation;
    st.parts[1] = { anim: word & 7, idx: word >> 4 & 127, hold: !!(word & 8) };
  }
  // The invulnerable Heavy Tank's glow (part 1) runs the hull's animation: 0x4fd570 case 7
  // copies part 0's record into part 1 while the ability is on, and hides it otherwise.
  if (e.type === 7 && e.active) st.parts[1] = { ...st.parts[0] };
  // Stealth (0x4fd570 case 10): part 0's transparency channel (+4) runs anim 1 for the Fighter's
  // own side or 2 for others while it is cloaked, 3 / 4 otherwise: 0→4 / 0→8 and back to 0.
  // ponytail: a Fighter first drawn starts at its sequence's end, not replaying the fade.
  if (e.type === 10) {
    const own = game.sim.relation(e.owner, game.sim.player) === 2,
      want = e.active ? (own ? 1 : 2) : own ? 3 : 4;
    if (!st.fade) st.fade = held(t, want);
    else if (st.fade.anim !== want) st.fade = { anim: want, idx: 0, hold: false };
  }
  return st;
}
// The part 0 level 0x4d8810 reads from that channel (0 opaque … 8 not drawn).
export const fadeLevel = (t, st) =>
  st?.fade && st.fade.anim !== NONE ? t.animFrames[t.animStart[st.fade.anim] + st.fade.idx] : 0;
export const offsetOf = (t, a) =>
  !a || a.anim === NONE ? 0 : t.animFrames[t.animStart[a.anim] + a.idx];
