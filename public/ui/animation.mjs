// Native unit/building animation driver (see docs/MECHANICS.md, "Animation").
import { BUILDINGS, BUILDERS, GATHERERS } from '../simulation.mjs';
import { game } from './state.mjs';

// Native animation: 0x4d8390 advances one frame-table entry per tick (0xfe loop,
// 0xff stop, 0xfd hold); 0x4d8810 draws part sprite = base + table offset (+ facing).
export const NONE = 15,
  anims = new Map(),
  WIND = 50,
  PART1_SHOWN = new Set([4, 5, 6, 9, 11, 28, 30]); // ponytail: wind is fixed at 50 (see STATUS)
const recent = tick => tick !== undefined && game.sim.tickCount - tick < 6;
function wanted(e, t, slot) {
  const group = k => {
    const v = t.animGroups?.[k * 6 + slot];
    return v === undefined || v === 0xff || slot >= t.parts ? NONE : v;
  };
  if (BUILDINGS.has(e.type)) {
    // Per-type rules from native 0x4fd570 (parts get NONE unless listed).
    const making = e.queue?.length > 0,
      dumping = recent(e.receivingTick),
      loading = recent(e.loadingTick),
      rich = e.richness >= 51 ? 0 : e.richness >= 26 ? 1 : 2;
    const rules = {
      12: [0, 1, dumping ? 2 : NONE, making ? 3 : NONE], // HQ: radar, flag, intake, exit lights
      13: [making ? 0 : NONE],
      14: [making ? 0 : NONE],
      38: [making ? 0 : NONE], // factories: exit while producing
      15: [dumping ? 0 : NONE, e.stock > 0 ? 0 : NONE],
      39: [dumping ? 0 : NONE, e.stock > 0 ? 0 : NONE], // refineries
      16: loading ? [rich, 3, 3] : [], // Ore Extractor while a gatherer loads
      17: [rich], // Ore Processor, by richness
      22: [4 - Math.min(4, Math.floor(WIND / 20))], // Wind: rotor speed from wind
      23: [0],
      46: [0],
      47: [0],
      48: [0, 1, 2],
      44: [0, NONE], // always-on plants / centres
      36: [making ? 0 : NONE, dumping ? 1 : NONE], // Control Center
      37: [making ? 0 : NONE, making ? 1 : NONE], // Basic Factory
      40: loading ? [rich, rich, rich, rich] : [], // Mining Facility pads
      41: [rich, rich === 0 ? 0 : rich], // Ore Assimilator
    }[e.type];
    return rules ? (rules[slot] ?? NONE) : NONE;
  }
  if (BUILDERS.has(e.type) && recent(e.workTick) && e.craneAnim !== undefined)
    return slot === 1 ? e.craneAnim : NONE;
  // Gatherer lights only while it picks up scraps (0x4e6470); docking leaves 0x1cc's NONE.
  if (GATHERERS.has(e.type) && recent(e.scrapTick)) return slot === 0 ? 2 : NONE;
  if (e.type === 9 && slot === 1) return 1; // Chopper rotor runs from creation (0x4d1870)
  return e.path?.length ? group(1) : group(0);
}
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
    if (st.tick % every) continue;
    for (const a of Object.values(st.parts)) {
      if (a.anim === NONE || a.hold) continue;
      const next = t.animFrames[t.animStart[a.anim] + a.idx + 1];
      if (next === 0xff) {
        a.anim = NONE;
        a.idx = 0;
        a.oneShot = false;
      } else if (next === 0xfd) a.hold = true;
      else if (next === 0xfe) a.idx = 0;
      else a.idx++;
    }
  }
  return st;
}
export const offsetOf = (t, a) => (!a || a.anim === NONE ? 0 : t.animFrames[t.animStart[a.anim] + a.idx]);
