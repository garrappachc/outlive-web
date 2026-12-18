// Original in-game interface, drawn from GRAPH_INT tiles/sprites with the
// HOT (hotspots), SIMBOLO (icons) and FONT layouts (tools/interface-images.mjs).
import { maintained, ORE_DIVISOR } from './sim/rules.mjs';
import { NO_HELP } from './sim/orders.mjs';
import { TYPE_RESEARCH } from './sim/research.mjs';
import { commandPanelUnavailable } from './ui/command-panel.mjs';

// In-game resolutions (0x441010): each loads its own CONST/GRAPH_INT/FONT/MAPA_CEL/HOT/SIMBOLO set.
export const RESOLUTIONS = [
  [640, 480],
  [800, 600],
  [1024, 768],
];

// Native 0x431280 kinds 1/2: construction has no completed-research prefix.
export function researchNoticeText(strings, research, notice) {
  const next = research.get(notice.suggest),
    suggestion = next
      ? `${strings[309]} \x03${next.name}\x03${next.help ?? ''}`
      : strings[305];
  if (notice.kind === 'building' || notice.kind === 'notice') return suggestion;
  return `${strings[307]} \x03${research.get(notice.research).name}\x03 ${strings[308]}. ${
    next ? suggestion : strings[306]
  }`;
}
// Native 0x431280 cases 5–10: the Espionage Completed drop-down, by mission/success/capture/
// faction. Open Sight always succeeds (base chance 100%); stealing research reports whether
// anything useful was found instead of capture. Steal Information's report is drawn under it
// (0x434020).
export function espionageNoticeText(strings, n) {
  // 0x4efed0 → 0x431d00 kind 4: the target was eliminated, the mission called off.
  // ponytail: shown under the espionage title; kind 4's own title isn't mapped.
  if (n.aborted) return strings[342];
  const { mission, success, captured, robot, found } = n,
    id =
      mission === 1
        ? robot ? 326 : 314
        : mission === 5
          ? robot ? (success ? 331 : 332) : success ? 321 : 322
          : !success
            ? robot ? 324 : captured ? 311 : 310
            : mission === 0
              ? robot ? 325 : captured ? 313 : 312
              : mission === 2
                ? robot ? (found ? 329 : 330) : found ? 319 : 320
                : mission === 3
                  ? robot ? 327 : captured ? 316 : 315
                  : robot ? 328 : captured ? 318 : 317; // mission === 4, Lock Buildings
  return strings[id];
}
// Command buttons by HOT id (the ids INFOTIPO lists per type, payload 0x168). Production
// buttons are matched to the factory's types by name instead.
const COMMANDS = {
  17: { order: 'move' },
  18: { order: 'stop' },
  19: { order: 'hold' },
  20: { order: 'attackMove' },
  21: { order: 'patrol' },
  22: { scatter: true },
  23: { retreat: true },
  24: { order: 'escort' },
  25: { order: 'harass' },
  26: { explore: true },
  27: { order: 'rally' },
  28: { menu: 'advanced' },
  29: { order: 'repair' },
  30: { order: 'demolish' },
  31: { menu: 'basic' },
  32: { menu: 'resource' },
  33: { order: 'landMine' },
  47: { order: 'gather' },
  48: { returnOre: true },
  49: { order: 'timeBomb' },
  50: { ability: true },
  52: { order: 'dominate' },
  53: { order: 'incubate' },
  54: { ability: true },
  55: { order: 'incendiary' },
  56: { ability: true },
  57: { ability: true },
  59: { order: 'load' },
  60: { order: 'unload' },
  61: { order: 'airstrike' },
  62: { ability: true },
  64: { order: 'icbm' },
  77: { menu: 'basic' },
  78: { menu: 'resource' },
  91: { ability: true },
  93: { nova: true },
  94: { order: 'energySteal' },
  95: { ability: true },
  99: { order: 'radioactiveCloud' },
  100: { order: 'incineratorBeam' },
  101: { order: 'gather' },
  102: { returnOre: true },
  103: { order: 'load' },
  104: { order: 'unload' },
  105: { order: 'teleport' },
  106: { forceField: true },
  108: { ability: true },
  109: { selfRepair: true },
  111: { demolish: true },
  112: { order: 'hologram' },
  113: { order: 'clone' },
  125: { order: 'repairUnit' },
  126: { order: 'recycle' },
  137: { corrosiveGas: true },
  140: { order: 'spy:0' },
  141: { order: 'spy:1' },
  142: { order: 'spy:2' },
  143: { order: 'spy:3' },
  144: { order: 'spy:4' },
  145: { spy: 5, target: null },
  146: { order: 'spy:0' },
  147: { order: 'spy:1' },
  148: { order: 'spy:2' },
  149: { order: 'spy:3' },
  150: { order: 'spy:4' },
  151: { order: 'spy:5' },
  152: { createVirus: true },
  156: { order: 'freezeDevices' },
};
// [off] → on HOT pairs, swapped when most of the selection has the state on (0x43a000).
const TOGGLES = {
  50: 51,
  54: 138,
  56: 127,
  57: 58,
  62: 63,
  91: 92,
  95: 97,
  108: 98,
  106: 107,
  109: 110,
};
// Holograms (flag 0x80000000) get Explore, Escort / Harass for their work orders, no abilities.
const HOLO_ESCORT = [29, 47, 59, 77, 101, 103],
  HOLO_HARASS = [30, 48, 60, 78, 102, 104],
  HOLO_DROP = [
    31, 32, 33, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 61, 62, 63, 91, 92, 93, 94, 95, 97, 98, 99,
    100, 105, 106, 107, 108, 127, 138, 156,
  ];
export function panelIds(sim, own) {
  const lists = [...new Set(own.map(u => u.type))].map(k => sim.types.get(k).buttons?.[0] ?? []);
  let ids = lists[0].filter(id => lists.every(l => l.includes(id)));
  // Mixed types: Patrol becomes Scatter; no build or freeze menus.
  if (lists.length > 1)
    ids = ids.map(id => (id === 21 ? 22 : id)).filter(id => ![77, 78, 156].includes(id));
  if (own.every(u => u.hologram)) {
    if (!ids.includes(26)) ids.push(26);
    ids = ids
      .map(id => (HOLO_ESCORT.includes(id) ? 24 : HOLO_HARASS.includes(id) ? 25 : id))
      .filter((id, k, a) => !HOLO_DROP.includes(id) && a.indexOf(id) === k);
  }
  return ids;
}
// Most of the non-hologram selection has the toggle on (+0x83 ability, +0x84 force field / repair).
function toggled(id, own) {
  const real = own.filter(u => !u.hologram),
    on = real.filter(u => (id === 106 ? u.shield : id === 109 ? u.selfRepair : u.active)).length;
  return on > real.length >> 1;
}
// The button of the order the whole selection is carrying out draws with the active palette
// (0x4b2180 → 0x4b2260); robot variants of Gather, Return Ore, Load and Unload are 0x36
// further on (orders 0x0e/0x0f, 0x41, 0x43). Passengers boarding (0x15/0x42) light Move.
const ORDER_HOT = {
  board: 17,
  repairUnit: 17,
  recycle: 17,
  sell: 17,
  hold: 19,
  attack: 20,
  patrol: 21,
  retreat: 23,
  escort: 24,
  harass: 25,
  explore: 26,
  repair: 29,
  build: 29,
  demolish: 30,
  layMine: 33,
  gather: 47,
  plantBomb: 49,
  pickup: 59,
  unload: 60,
  airstrike: 61,
  dominate: 52,
  incubate: 53,
  incendiary: 55,
  energySteal: 94,
  radioactiveCloud: 99,
  incineratorBeam: 100,
  corrosiveGas: 137,
  freezeDevices: 156,
};
const ROBOT_HOT = { 47: 101, 48: 102, 59: 103, 60: 104 };
// Orders 0x0a / 0x3e keep the building type until the Builder leaves the site; a repair-resumed
// site (0x0b) lights Repair instead.
const buildType = u =>
  u.order?.kind === 'construct' || u.order?.kind === 'build' ? u.order.type : undefined;
function currentOrder(sim, own) {
  const of = u => {
      const o = u.order;
      if (!o) return u.path?.length ? 17 : 18;
      // Scatter and automatic flee (0x18) light Scatter until they end in order 1.
      if (o.kind === 'flee' && !o.fleeComplete) return 22;
      // Orders 1 / 6: Stop once on the order cell with a usable path, else Move (attack-move,
      // flag 0x4000, Attack).
      if (['move', 'attackMove', 'flee'].includes(o.kind)) {
        const c = sim.cellOf(u);
        if (c.x === o.x && c.y === o.y && u.pathStatus !== 3) return 18;
        return o.kind === 'attackMove' ? 20 : 17;
      }
      // Page 0 lights the menu holding the building (Basic / Resource Buildings, robots 77 / 78).
      const b = buildType(u);
      if (b !== undefined) return (BUILDING_GROUPS.basic.includes(b) ? 31 : 32) + (b >= 36 ? 46 : 0);
      const h = o.returning ? 48 : ORDER_HOT[o.kind];
      return h === undefined ? null : sim.type(u).faction === 1 ? ROBOT_HOT[h] ?? h : h;
    },
    hot = of(own[0]);
  return own.every(u => of(u) === hot) ? hot : null;
}
// Builder / Morpher menus (help 20–21, 66–67).
export const BUILDING_GROUPS = {
  basic: [12, 13, 14, 18, 19, 20, 21, 36, 37, 38, 42, 43, 44, 45, 46],
  resource: [15, 16, 17, 22, 23, 24, 39, 40, 41, 47, 48],
};

// Laboratory pages (0x50ae90): page 8 opens the category pages 9–12 (HOT 432–435, robots
// 436–439) and the All Researches list (HOT 440, page 14). A category page lists one button per
// type whose unlocking research is in the game; each opens that type's research list (page 13).
const RESEARCH_PAGES = {
  hum: {
    9: [441, 445, 446, 447, 448, 449, 450],
    10: [442, 443, 444, 451, 452, 453],
    11: [454, 455, 456, 457, 459, 458, 460, 461, 462],
    12: [463, 464, 465, 466],
  },
  rob: {
    9: [467, 471, 472, 473, 474, 475, 476, 479],
    10: [468, 469, 470, 477, 478],
    11: [480, 486, 481, 487, 482, 483, 488],
    12: [484, 489, 485, 490],
  },
};
// Table 0x560588: the types behind each research HOT 432–490 (a type button's own type first).
const RESEARCH_HOT_TYPES = [
  [12, 13, 14, 18, 20, 19, 21], [15, 16, 17, 22, 23, 24], [0, 1, 2, 3, 5, 4, 6, 7, 50],
  [8, 9, 10, 11], [36, 37, 38, 42, 45, 44, 46, 43], [39, 40, 41, 47, 48],
  [25, 31, 26, 32, 27, 28, 33], [29, 34, 30, 35], [],
  ...[12, 15, 16, 17, 13, 14, 18, 20, 19, 21, 22, 23, 24, 0, 1, 2, 3, 4, 5, 6, 7, 50, 8, 9, 10,
    11, 36, 39, 40, 41, 37, 38, 42, 45, 44, 46, 47, 48, 43, 25, 26, 27, 28, 29, 30, 31, 32, 33,
    34, 35].map(t => [t]),
];
const hotTypes = i => RESEARCH_HOT_TYPES[i - 432] ?? [];
const typeResearch = t => (t === 50 ? 25 : TYPE_RESEARCH[t]);
const LIST_ROWS = 5;
// A list's rows are HOT base…base+4, its arrows base+5 / base+6 and its thumb track base+7:
// laboratory pages 13 / 14 from 319, the Steal Research choice (page 0x16) from 367.
const LAB_LIST = 319,
  STOLEN_LIST = 367;
// Research list of page 13 (one type: every available record listing it, researched ones too)
// or page 14 (type null: everything available and not yet researched), by id (0x5070b0).
export function researchList(sim, faction, type) {
  return [...sim.researchInfo.values()]
    .filter(
      r =>
        sim.researchEnabled(sim.player, r.id) &&
        r.faction === faction &&
        (type === null ? !sim.researched(sim.player, r.id) : r.types.includes(type)),
    )
    .sort((a, b) => a.id - b.id)
    .map(r => r.id);
}
// A research HOT shows the active icon palette once nothing it covers is left (0x50ad70 →
// 0x4b1a80): no available, unresearched record lists one of its types that is in the game.
export function researchDone(sim, i) {
  if (i === 440) return false;
  const types = hotTypes(i);
  return ![...sim.researchInfo.values()].some(
    r =>
      sim.researchEnabled(sim.player, r.id) &&
      !sim.researched(sim.player, r.id) &&
      r.types.some(t => types.includes(t) && sim.researchEnabled(sim.player, typeResearch(t))),
  );
}
// One list row (0x509e20 / 0x507320 / 0x509b60): the research and its available, unresearched
// direct prerequisites; cost and time are what all of them still need. `missing` counts the
// prerequisites; the name shows it when the research cannot start yet (status bit 4).
export function researchRow(sim, lab, id) {
  const r = sim.researchInfo.get(id),
    p = sim.player,
    open = q => !sim.researched(p, q) && sim.researchEnabled(p, q),
    ids = [...new Set([...(sim.researched(p, id) ? [] : [id]), ...r.prerequisites.filter(open)])],
    left = q => sim.researchInfo.get(q).cost - Math.floor(sim.researchPaid(p, q)),
    cost = ids.reduce((s, q) => s + left(q), 0),
    percent = sim.players[p].researchPercent ?? 100,
    // 0x5074b0: remaining credits ≪ 16 over the 16.16 rate per 5 Hz tick; −1 without a rate.
    ticks = q => {
      const x = sim.researchInfo.get(q),
        rate = Math.floor(
          (x.cost * Math.floor((percent * 256) / 100) * sim.efficiency(lab)) / x.time,
        );
      return rate ? Math.floor((left(q) * 65536) / rate) : 0xffffffff;
    },
    total = ids.reduce((s, q) => (s + ticks(q)) >>> 0, 0),
    ready = r.prerequisites.every(
      q => !sim.researchEnabled(p, q) || sim.researched(p, q),
    );
  return {
    researched: sim.researched(p, id),
    name: ready || sim.researched(p, id) ? r.name : `${r.name} (${ids.length - 1})`,
    cost: cost >= 1000 ? `${Math.floor(cost / 1000)} ${String(cost % 1000).padStart(3, '0')}` : `${cost}`,
    // "%02d:%02d" minutes:seconds, "%d:%02d:%02d" from an hour; STRING 218 "Stopped".
    time:
      !percent || total === 0xffffffff
        ? null
        : (total >= 18000 ? `${Math.floor(total / 18000)}:` : '') +
          [Math.floor((total % 18000) / 300), Math.floor((total % 300) / 5)]
            .map(n => String(n).padStart(2, '0'))
            .join(':'),
  };
}
// Scroll thumb offset in HOT 326 (0x507690 / 0x5077c0): proportional, pinned to the ends.
export function thumbAt(first, count, track, thumb) {
  if (!first) return 0;
  if (first + LIST_ROWS === count) return track - thumb;
  return Math.floor(((track - thumb) * Math.floor((first * 100) / (count - LIST_ROWS))) / 100);
}
export const MODES = ['info', 'paths', 'messages', 'diplomacy'];
// What an intelligence building is doing (0x4b64b0): its label and percent. A queued virus
// comes first (STRING 250, work +0x25 ≫ 8); a mission (STRINGs 241–248 by mission, the ally
// variants 242 / 245) or spy training (249) shows work +0x23 ≫ 8, at least 1%.
const MISSION_LABEL = [241, 243, 244, 246, 247, 248];
export function intelProgress(sim, e, strings) {
  if (e.virusQueue > 0) return [strings[250], Math.floor((e.virusProgress ?? 0) / 256)];
  if (e.spy) {
    const { mission, target } = e.spy,
      ally = (mission === 0 || mission === 2) && sim.relation(e.owner, target) === 2;
    return [strings[MISSION_LABEL[mission] + (ally ? 1 : 0)], Math.max(1, e.spy.progress >> 8)];
  }
  if (e.training !== undefined) return [strings[249], Math.max(1, e.training >> 8)];
  return null;
}

// Selection-panel stat slots (0x4bc730 → 0x4b4370): HOT 312–317 in order, each a SIMBOLO stat
// icon, a tooltip and a value; a null value draws the slot disabled (research not done yet).
// Weapons [icon, tooltip] (0x4b71e0); second weapons wait for a research (0x4b71e0 param 1).
const WEAPON = {
  0: [1, 'Machine Gun Damage'],
  1: [1, 'Machine Gun Damage'],
  2: [1, 'Machine Gun Damage'],
  3: [6, 'Cannon Damage'],
  4: [9, 'Anti-Aerial Missile Damage'],
  5: [12, 'Flame Damage'],
  6: [6, 'Cannon Damage'],
  7: [15, 'High Impact Gun Damage'],
  8: [2, 'Machine Gun Damage'],
  9: [2, 'Machine Gun Damage'],
  10: [19, 'Missile Damage'],
  11: [22, 'Bite Damage'],
  18: [37, 'Cannon Damage'],
  25: [58, 'Plasma Damage'],
  26: [59, 'Plasma Damage'],
  27: [60, 'Lightning Bolt Damage'],
  28: [61, 'Gamma Gun Damage'],
  29: [62, 'Cannon Damage'],
  30: [63, 'Laser Damage'],
  31: [58, 'Plasma Damage'],
  32: [58, 'Plasma Damage'],
  33: [64, 'Laser Damage'],
  34: [65, 'Sonic Wave Damage'],
  35: [66, 'Missile Damage'],
  42: [67, 'Laser Damage'],
  43: [67, 'Laser Damage'],
  49: [56, 'Pistol Damage'],
  50: [36, 'Rock Damage'],
  51: [59, 'Plasma Damage'],
};
const WEAPON2 = {
  9: [18, 41, 'Air-Ground Missile'],
  10: [20, 43, 'Air-Air Guided Missile'],
  28: [43, 114, 'Auto-Tracking Gun'],
  33: [45, 116, 'Photon Torpedo'],
};
const FORCE_FIELD = new Set([33, 34, 35]);
const CONSUMERS = new Set([
  12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46,
]);
const clock = s =>
  `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export function statSlots(sim, e, isBuilding) {
  const t = sim.type(e),
    own = e.owner === sim.player,
    list = [],
    slot = (icon, tip, value) => list.push({ icon, tip, value }),
    available = r => !sim.researchInfo || sim.researchEnabled(e.owner, r),
    done = r => sim.researched(e.owner, r),
    percent = (v, max) => `${max ? Math.floor((100 * v) / max) : 0}%`;
  if (sim.locked?.(e)) {
    slot(25, 'Time Remaining in Locked State', clock((e.locked ?? 0) / 5));
    return list;
  }
  const weapon = (icon, tip, k = 0) => {
    const w = t.weapons?.[k],
      base = Math.floor((w?.damage ?? 0) * (w ? sim.damageFactor(e, w.projectile) : 1));
    slot(icon, tip, String(isBuilding ? base : maintained(base, e.maint ?? 100)));
  };
  // A unit's research is its research owner's (+0x44); allies (relation 2) see the values.
  const ro = isBuilding ? e.owner : sim.researchOwner(e),
    allied = sim.relation(e.owner, sim.player) === 2,
    has = r => !sim.researchInfo || sim.researchEnabled(ro, r),
    got = r => sim.researched(ro, r);
  // 0x4b71e0 / 0x4b77c0: a camouflaged Raider shows others the Abominable's base weapon
  // damage and armor (type 0x32's own values, no research or maintenance), and nothing else.
  if (e.type === 51 && !allied) {
    const a = sim.types.get(50);
    slot(36, 'Rock Damage', String(a.weapons[0].damage));
    slot(54, 'Keratin Scales', String(a.armor));
    return list;
  }
  if (WEAPON[e.type]) {
    weapon(...WEAPON[e.type]);
    const armor = sim.armorOf(e);
    if ([11, 50].includes(e.type)) slot(54, 'Keratin Scales', String(armor));
    else if (e.type === 49) slot(55, 'Armor', String(armor));
    else slot(0, 'Plating', String(armor));
    // The second weapon follows the armor; unresearched, only allies see it, disabled.
    const w2 = WEAPON2[e.type];
    if (w2 && has(w2[1]))
      if (got(w2[1])) weapon(w2[0], `${w2[2]} Damage`, 1);
      else if (allied) slot(w2[0], w2[2], null);
  }
  if (isBuilding) {
    const demand = t.powerDemand || 0,
      supply = (t.powerSupply || 0) + sim.researchBonus(e, 'power') + sim.windSupply(e),
      // Grid supply / demand in percent, uncapped; STRING 200 without demand (0x4bba80).
      network = () =>
        slot(
          27,
          'Network Energy',
          e.gridDemand ? `${Math.floor((e.gridSupply * 100) / e.gridDemand)}%` : 'Maximum',
        );
    // Received = demand · grid supply / grid demand, above the demand when the grid has spare
    // power (0x4bb9d0 → 0x42e690).
    const received = () => (e.gridDemand ? Math.floor((demand * e.gridSupply) / e.gridDemand) : 0);
    if (CONSUMERS.has(e.type) && ![21, 46].includes(e.type))
      slot(26, 'Energy Received/Necessary', `${received()}/${demand}`);
    if ([12, 15, 36, 39].includes(e.type) && own)
      // 0x4bb620: Σ ⌊stock[type] / ORE_DIVISOR[type]⌋.
      slot(24, 'Credits Not Refined', String(ORE_DIVISOR.reduce((sum, div, k) => sum + Math.floor((e.ores?.[k] ?? 0) / div), 0)));
    if (e.type === 45 && own)
      slot(24, 'Credits Not Recycled', String(Math.floor((e.stock ?? 0) / 40)));
    if ([16, 17, 40, 41].includes(e.type)) {
      slot(57, 'Purity', `${e.richness ?? 0}%`);
      // Native 0x4bb910: entity +0xc9 / orePerCredit[entity +0xcd], capped at 9,999,999.
      if (own) slot(24, 'Credits Already Extracted', String(Math.min(9999999,
        Math.floor((e.oreMined ?? 0) / (ORE_DIVISOR[e.oreType ?? 0] ?? 60)))));
    }
    if (e.type === 12 && available(26))
      slot(32, 'ICBM', done(26) ? percent(e.icbmCharge ?? 0, 100 * 65536) : null);
    if (e.type === 36) {
      if (available(105))
        slot(51, 'Hologram', done(105) ? percent(e.hologramCharge ?? 0, 100 * 65536) : null);
      if (available(106))
        slot(52, 'Clone', done(106) ? percent(e.cloneCharge ?? 0, 100 * 65536) : null);
    }
    if ([19, 44].includes(e.type) && own) {
      slot(28, 'Research Priority', `${sim.players[e.owner].researchPercent ?? 100}%`);
      if (e.researching) {
        const r = sim.researchInfo.get(e.researching.id);
        slot(24, 'Cost Remaining', String(Math.ceil(r.cost - sim.researchPaid(e.owner, r.id))));
      }
    }
    // 0x4bc730: the researched levels of the building's race, energy, then for an ally the
    // mission / spy training time left (Intelligence Center, 0x4bbc40, work +0x29 seconds) or
    // the viruses over payload 0x36d (Information Center, 0x4bbde0). An own building choosing a
    // stolen research shows none (its list fills the panel).
    if ([21, 46].includes(e.type) && !(own && e.stolen)) {
      const allied = sim.relation(e.owner, sim.player) === 2;
      slot(29, 'Intelligence Level', String(sim.intelLevel(e.owner, t.faction)));
      slot(30, 'Counter-Intelligence Level', String(sim.counterLevel(e.owner, t.faction)));
      slot(26, 'Energy Received/Necessary', `${received()}/${demand}`);
      if (e.type === 21 && allied && (e.spy || e.training !== undefined) && !e.stolen)
        slot(
          25,
          e.spy ? 'Espionage Time Remaining' : 'Time Remaining for Spy Training',
          clock(e.secondsLeft ?? 0),
        );
      if (e.type === 46 && allied && !e.stolen)
        slot(34, 'Viruses Available', `${e.viruses ?? 0}/${t.fire?.burnAt ?? 6}`);
    }
    // Native 0x4bbe70: STRING 112 "Time for Stock Updating", stat slot 0x19 (shared with other
    // buildings' own countdowns); sim.market.timer already counts down in 5 Hz ticks.
    if (e.type === 20 && own && sim.market)
      slot(25, 'Time for Stock Updating', clock(sim.market.timer / 5));
    if ([22, 23, 47, 48].includes(e.type)) slot(26, 'Energy Produced', String(supply));
    if ([22, 23, 24, 47, 48].includes(e.type)) network();
    // Wind Power Plant: wind speed and one of 16 directions, STRING 116–131 (0x4bbb10).
    if (e.type === 22 && sim.wind)
      slot(
        33,
        'Wind Statistics',
        `${sim.wind.speed} ${['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][sim.wind.dir]}`,
      );
    return list;
  }
  // 0x4bc730 case 1, one routine per slot (0x4b7d70 …): a research the owner can't do shows
  // nothing; one not yet done draws disabled for anyone; done, allies see the value and others
  // a blank slot. An allied hologram has none of them; others see it as the unit it copies.
  const holo = !!e.hologram,
    energy = Math.floor(sim.energy(e)),
    max = sim.energyMax(e),
    full = energy === max,
    pct = () => percent(energy, max),
    research = (icon, tip, r, value, { all = false, tipDone = tip } = {}) => {
      if ((holo && allied) || !has(r)) return;
      if (!got(r)) slot(icon, tip, null);
      else slot(icon, tipDone, allied || all ? value() : '');
    },
    // STRING 192 "Activated" while on, 134 "Available" at a full meter, else the percentage.
    meter = (icon, tip, r, { activated = false, available = false } = {}) =>
      research(icon, tip, r, () =>
        activated && e.active ? 'Activated' : available && full ? 'Available' : pct()),
    ready = (icon, tip, r) => research(icon, tip, r, () => 'Available'),
    // Load (0x4bb3d0): allies only, never for a hologram.
    load = () => {
      if (!allied || holo) return;
      if ([1, 31].includes(e.type)) slot(e.type === 1 ? 3 : 38, 'Load', percent(e.cargo ?? 0, t.cargo));
      else slot(3, 'Load (kg)', `${sim.cargoWeight(e)}/${sim.capacity(e)}`);
    },
    // Force Field (0x4b8e90) and Extra Plating (0x4bb270) show every viewer the pool; a
    // hologram's is always 0.
    pool = (icon, tip, r, value, cap) =>
      research(icon, tip, r, () => `${holo ? 0 : value}/${cap}`, { all: true });
  switch (e.type) {
    case 0: ready(68, 'Land Mine', 28); break;
    case 1: case 31: load(); break;
    case 2:
      meter(5, 'Nitro', 30);
      // 0x4b9450: "Available" with every bomb charged.
      research(4, 'Time Bomb', 31, () =>
        (e.bombCharge ?? 0) >= (sim.wordAt(t, 0x272) & 0xff) * 100 * 65536 ? 'Available' : `${Math.floor(sim.bombCharge(e))}%`);
      break;
    case 3:
      // 0x4b8210: Domination or Incubation.
      if ((holo && allied) || (!has(37) && !has(35))) break;
      if (!got(37) && !got(35)) slot(7, 'Internal Energy', null);
      else slot(7, 'Internal Energy', allied ? `${energy}/${max}` : '');
      break;
    case 4: meter(10, 'Fast Repetition', 39, { activated: true, available: true }); break;
    case 5: meter(13, 'Napalm', 38, { activated: true }); break;
    case 6: pool(14, 'Extra Plating', 42, Math.floor((e.plating ?? 0) / 65536), sim.wordAt(t, 0x265) & 0xffff); break;
    case 7: meter(16, 'Invulnerability', 45); break;
    case 8:
      load();
      research(17, 'Airstrike', 34, () =>
        (e.airstrikeCharge ?? 0) >= 100 * 65536 ? 'Available' : percent(e.airstrikeCharge ?? 0, 100 * 65536));
      break;
    case 9: meter(11, 'Incendiary Missile', 40, { available: true }); break;
    case 10: meter(21, 'Stealth', 44); break;
    case 11: ready(23, 'Corrosive Gas', 36); break;
    case 25: ready(69, 'Freeze Devices', 107); break;
    case 26: case 51:
      // 0x4b8500: a camouflaged Raider shows others no Camouflage.
      if (e.type !== 51 || allied) meter(39, 'Camouflage', 108);
      break;
    case 27:
      // 0x4b8810: the type's steal amount (payload 0x26c) to every viewer.
      research(41, 'Energy Steal', 112, () => String(sim.wordAt(t, 0x26c) & 0xffff), { all: true });
      research(42, 'Nova', 113, () => `${energy}/${max}`, { tipDone: 'Nova Energy' });
      break;
    case 28: meter(44, 'Quad Damage', 115, { activated: true, available: true }); break;
    case 29: meter(46, 'Radioactive Cloud', 117, { available: true }); break;
    case 30: meter(49, 'Incinerator Beam', 119, { available: true }); break;
    case 32:
      load();
      research(40, 'Teleport', 111, () => `${energy}/${max}`, { tipDone: 'Teleport Energy' });
      break;
    case 34:
      research(47, 'Amplifier', 118, () => (e.active ? 'Activated' : pct()), { tipDone: 'Amplifier Energy' });
      break;
    case 35: {
      // 0x4ba850: allies see the missile reserve; a hologram's never runs out.
      const cap = sim.wordAt(t, 0x269) & 0xffff;
      if (allied) slot(50, 'Available Missiles', `${holo ? cap : Math.floor((e.missileReserve ?? 0) / 65536)}/${cap}`);
      break;
    }
  }
  if (FORCE_FIELD.has(e.type)) pool(48, 'Force Field', 136, Math.floor((e.energy ?? 0) / 65536), t.ability.max);
  // 0x4b8170 / 0x4b8040: every viewer, but a camouflaged Raider's domination only its friends.
  if (e.incubation) slot(25, 'Remaining Incubation Time', clock(e.incubation.ticks / 5));
  if (e.dominatedBy !== undefined && (e.type !== 51 || sim.isFriend(sim.player, e)))
    slot(8, 'Domination Remaining', '');
  if (own && e.orders?.length) slot(53, 'Queued Orders', String(e.orders.length));
  return list;
}

// Icon palettes (0x441010): greyscale sprites tinted by state — normal, hover, active (also the
// stat icons and every "on" toggle), and grey when disabled; text uses white or the same tints.
const TINTS = {
  hum: [
    [200, 140, 0],
    [255, 172, 0],
    [255, 255, 0],
  ],
  rob: [
    [32, 188, 200],
    [32, 240, 255],
    [172, 255, 255],
  ],
};
const GREY = [112, 108, 88],
  WHITE = [255, 255, 255],
  YELLOW = [255, 255, 0];
// "On" toggles always draw with the active palette (0x4b1a80).
const ALWAYS_ACTIVE = new Set([51, 58, 63, 92, 97, 98, 107, 110, 127, 138, 492, 494]);
// Ability tooltips set at runtime from STRING (0x5061f0); toggles show their status.
const TIPS = {
  33: 483,
  49: 488,
  50: 486,
  51: 486,
  52: 490,
  53: 492,
  54: 496,
  138: 496,
  55: 498,
  56: 494,
  127: 494,
  57: 500,
  58: 500,
  61: 502,
  62: 504,
  63: 504,
  64: 481,
  91: 510,
  92: 510,
  93: 512,
  94: 514,
  95: 516,
  97: 516,
  99: 518,
  100: 520,
  105: 522,
  106: 524,
  107: 524,
  108: 526,
  98: 526,
  112: 506,
  113: 508,
  137: 528,
  145: 531,
  151: 531,
  156: 533,
  348: 275,
};
// Tooltip (0x53f010…0x53f480): shown after 60 ticks of 1/120 s, kept 120 ticks after leaving.
const TIP_DELAY = 0.5,
  TIP_LINGER = 1;

// In-game menu (0x458620 states, 0x459530 clicks, 0x526d50 labels, 0x5263b0 panel): the left
// panel rises from CONST 0x2a to the page's top; each page lists its HOTs, button labels are
// STRING indices, titles [STRING, CONST position].
const MENU_PAGES = {
  1: { top: 0x2e, hots: [176, 177, 178, 179, 180] },
  // confirm: Delete, and the Yes / No pair that stands in for it until one is clicked.
  2: {
    top: 0x32,
    hots: [186, 187, 188, 189, 190, 191, 192, 200],
    list: 188,
    confirm: [187, 196, 197],
  },
  3: {
    top: 0x36,
    hots: [202, 203, 204, 205, 206, 207, 208, 214],
    list: 204,
    confirm: [203, 212, 213],
  },
  4: { top: 0x3a, hots: [215, 216, 217, 218, 219] },
  5: { top: 0x3e, hots: [181, 182, 183, 184] },
  6: { top: 0x42, hots: [246, 247, 248], titles: [[68, 0x94]] },
  7: { top: 0x46, hots: [220, 221, 222], titles: [[69, 0x94]] },
  8: { top: 0x4a, hots: [223, 224, 225], titles: [[70, 0x94]] },
  9: { top: 0x4e, hots: [226, 227, 228, 229, 230], titles: [[60, 0x94]] },
  10: { top: 0x52, hots: [231, 232, 233, 234, 235], titles: [[61, 0x84]] },
  11: {
    top: 0x56,
    hots: [236, 237, 238, 239, 240, 241, 242, 243, 244, 245],
    titles: [
      [62, 0x88],
      [63, 0x8c],
      [64, 0x90],
    ],
  },
  12: {
    top: 0x5a,
    hots: [249, 250, 251, 252, 253, 254, 255, 256, 257, 258],
    titles: [
      [65, 0x88],
      [66, 0x8c],
      [67, 0x90],
    ],
  },
};
const MENU_LABELS = {
  176: 40,
  186: 40,
  177: 41,
  202: 41,
  178: 42,
  179: 43,
  180: 44,
  181: 45,
  182: 46,
  183: 47,
  187: 53,
  203: 53,
  215: 48,
  216: 49,
  217: 50,
  218: 51,
  226: 54,
  227: 55,
  228: 56,
  229: 57,
  234: 57,
  196: 71,
  198: 71,
  212: 71,
  220: 71,
  223: 71,
  246: 71,
  197: 72,
  199: 72,
  213: 72,
  221: 72,
  224: 72,
  247: 72,
  ...Object.fromEntries([184, 200, 214, 219, 222, 225, 230, 235, 245, 248, 258].map(i => [i, 52])),
};
// Menu clicks: a page to go to, or an action the input layer runs.
const MENU_RUN = {
  176: { page: 2 },
  177: { page: 3 },
  178: { page: 4 },
  179: { page: 0 },
  180: { page: 5 },
  181: { page: 6 },
  182: { page: 7 },
  183: { page: 8 },
  184: { page: 1 },
  200: { page: 1 },
  214: { page: 1 },
  215: { page: 9 },
  216: { page: 10 },
  217: { page: 11 },
  218: { page: 12 },
  219: { page: 1 },
  222: { page: 5 },
  225: { page: 5 },
  248: { page: 5 },
  230: { page: 4 },
  235: { page: 4 },
  245: { page: 4 },
  258: { page: 4 },
  221: { page: 0 },
  224: { page: 0 },
  247: { page: 0 },
  229: { page: 0 },
  186: { game: 'save', page: 0 },
  202: { game: 'load', page: 0 },
  246: { game: 'restart', page: 0 },
  220: { game: 'surrender', page: 0 },
  223: { game: 'exit', page: 0 },
  234: { page: 4 },
};
// Option bars: [setting, steps, minus, bar, plus] (0x5272c0 steps; scroll keeps 1–10 as 0–5).
const MENU_BARS = [
  ['gamma', 9, 232, 233, 231],
  ['speed', 5, 237, 238, 236],
  ['mouse', 5, 240, 241, 239],
  ['scroll', 6, 243, 244, 242],
  ['voices', 17, 250, 251, 249],
  ['effects', 17, 253, 254, 252],
  ['music', 17, 256, 257, 255],
];
const toStep = (name, v, steps) =>
  name === 'scroll'
    ? Math.round(v / 2)
    : ['voices', 'effects', 'music'].includes(name)
      ? Math.round((v * (steps - 1)) / 100)
      : v;
const fromStep = (name, k, steps) =>
  name === 'scroll'
    ? Math.max(1, k * 2)
    : ['voices', 'effects', 'music'].includes(name)
      ? Math.round((k * 100) / (steps - 1))
      : k;

export function createHud({ manifest, load, researchButtons = {}, sound = () => {} }) {
  const all = [];
  let sides = {},
    res = 0,
    FRAME_W = 640,
    FRAME_H = 480,
    side = 'hum',
    strings = [],
    scale = 1,
    left = 0,
    top = 0,
    width = 0,
    height = 0,
    hover = null,
    hoverHot = null,
    pointer = null,
    buttons = [],
    hotspots = [],
    tip = { hot: null, since: 0, shown: false, left: 0 },
    budget = { open: false, y: null, at: 0 },
    menu = { page: 0, next: 0, top: null, at: 0, row: 0, first: 0, confirm: false },
    comm = { sim: null, queue: [], state: 0, y: 0, at: 0, shownAt: 0 },
    // The pause blink (0x45a040): on while running, toggled every >60 ticks of the 120 Hz timer.
    blink = { on: true, at: 0 },
    // The open research list (0x5070b0): ids, first row, thumb offset, held arrow / thumb.
    listing = { base: LAB_LIST, menu: null, done: -1, ids: [], first: 0, thumb: 0, held: null },
    minimized = false,
    buffer = null;
  const groupsOf = (s, w = FRAME_W) =>
    manifest.interfaces[`GRAPH_INT_${s.toUpperCase()}_${w}`].groups;
  async function init() {
    for (const [k, [w]] of RESOLUTIONS.entries()) {
      all[k] = {};
      for (const s of ['hum', 'rob'])
        all[k][s] = await (await fetch(`/assets/interface/hud-${s}-${w}.json`)).json();
    }
    sides = all[res];
    strings = await (await fetch('/assets/string.json')).json();
  }
  // Switches the interface set; positions that slide (menu, credits box, notices) start over.
  function setResolution(k) {
    if (!all[k] || k === res) return;
    res = k;
    [FRAME_W, FRAME_H] = RESOLUTIONS[k];
    sides = all[k];
    menu = { page: 0, next: 0, top: null, at: 0, row: 0, first: 0, confirm: false };
    budget.y = null;
    comm.state = 0;
    for (const n of comm.queue) delete n.lines;
    listing.menu = null;
    preload();
    resize(width, height);
  }
  // CONST_<side>_<width> values by the byte offset the native code reads them at.
  const L = o => sides[side].layout[o / 2];
  const sprite = o => L(o) - sides[side].spriteBase;
  const img = (s, id) => load(`/assets/interface/graph_int_${s}_${FRAME_W}-${id}.png`);
  // A sprite (by id) or miniature ('mini-<type>-<color>') in the set's atlas: { im, r: [x, y, w, h] },
  // null until the atlas has loaded.
  function piece(key) {
    const im = img(side, 'atlas'),
      r = sides[side].atlas[key];
    return r && im.complete && im.naturalWidth ? { im, r } : null;
  }
  const blit = (ctx, { im, r }, x, y) => ctx.drawImage(im, ...r, x, y, r[2], r[3]);
  // Decodes a side's bitmaps in the current set before they are first drawn.
  function preload(faction = side === 'rob' ? 1 : 0) {
    const s = faction === 1 ? 'rob' : 'hum',
      urls = [...groupsOf(s).map(g => g.id), 'atlas'];
    return Promise.all(urls.map(id => img(s, id).decode().catch(() => {})));
  }
  // The console (bitmap group 1) sits on the screen's bottom edge, centred: x 8 / 16 / 8.
  const consoleBox = () => {
    const g = groupsOf(side)[1];
    return { x: (FRAME_W - g.width) >> 1, y: FRAME_H - g.height, w: g.width, h: g.height };
  };
  // A 640×480 tile id in the current set: the same bitmap group and index (HOT tiles map so).
  function remap(id) {
    const from = groupsOf(side, 640),
      to = groupsOf(side);
    let n = id,
      k = 0;
    while (k < from.length && n >= from[k].columns * from[k].rows)
      n -= from[k].columns * from[k++].rows;
    return to.slice(0, k).reduce((sum, g) => sum + g.columns * g.rows, n);
  }
  // Tiles are numbered across the bitmap groups in order, row-major inside each group.
  function tile(id) {
    let n = id;
    for (const g of groupsOf(side)) {
      const c = g.columns * g.rows;
      if (n < c)
        return {
          g,
          sx: (n % g.columns) * g.tileWidth,
          sy: Math.floor(n / g.columns) * g.tileHeight,
        };
      n -= c;
    }
    return null;
  }
  function drawTile(ctx, id, x, y) {
    const t = id >= 0 && tile(id);
    if (!t) return;
    const im = img(side, t.g.id);
    if (im.complete && im.naturalWidth)
      ctx.drawImage(
        im,
        t.sx,
        t.sy,
        t.g.tileWidth,
        t.g.tileHeight,
        x,
        y,
        t.g.tileWidth,
        t.g.tileHeight,
      );
  }
  function drawGroup(ctx, id, x, y) {
    const im = img(side, id);
    if (im.complete && im.naturalWidth) ctx.drawImage(im, x, y);
  }
  // Whether a group's bitmap is drawn at (x, y) relative to its corner: the art's transparent
  // gaps (above the console's middle, beside the credits box) belong to the map.
  const masks = new Map();
  function opaque(id, x, y) {
    const im = img(side, id);
    x = Math.floor(x);
    y = Math.floor(y);
    if (!im.complete || x < 0 || y < 0 || x >= im.naturalWidth || y >= im.naturalHeight) return false;
    let m = masks.get(im);
    if (!m) {
      const c = document.createElement('canvas');
      c.width = im.naturalWidth;
      c.height = im.naturalHeight;
      const g = c.getContext('2d');
      g.drawImage(im, 0, 0);
      masks.set(im, (m = g.getImageData(0, 0, c.width, c.height).data));
    }
    return m[(y * im.naturalWidth + x) * 4 + 3] > 0;
  }
  const tinted = new Map();
  function drawSprite(ctx, id, x, y, rgb) {
    const p = piece(id);
    if (!p) return null;
    if (!rgb || rgb === WHITE) {
      blit(ctx, p, x, y);
      return p;
    }
    const key = `${side}${FRAME_W}:${id}:${rgb}`;
    let c = tinted.get(key);
    if (!c) {
      c = document.createElement('canvas');
      c.width = p.r[2];
      c.height = p.r[3];
      const g = c.getContext('2d');
      blit(g, p, 0, 0);
      g.globalCompositeOperation = 'multiply';
      g.fillStyle = `rgb(${rgb})`;
      g.fillRect(0, 0, c.width, c.height);
      g.globalCompositeOperation = 'destination-in';
      blit(g, p, 0, 0);
      tinted.set(key, c);
    }
    ctx.drawImage(c, x, y);
    return p;
  }
  const glyph = (f, ch) => (f.widths[ch.charCodeAt(0) - 32] ?? 4) + f.spacing;
  // FONT text; \x01 draws the next character in the highlight colour, \x03 is dropped.
  const plain = s => s.replace(/[\x01\x03]/g, '');
  function textWidth(str, font = 0) {
    const f = sides[side].fonts[font];
    let w = 0;
    for (const ch of plain(str)) w += glyph(f, ch);
    return w;
  }
  function text(ctx, str, x, y, font = 0, align = 'left', rgb = WHITE, hi = YELLOW) {
    const f = sides[side].fonts[font],
      w = textWidth(str, font);
    let cx = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x,
      lit = false;
    for (const ch of str) {
      if (ch === '\x01') {
        lit = true;
        continue;
      }
      if (ch === '\x03') continue;
      const c = ch.charCodeAt(0) - 32;
      if (c > 0 && c < 224) drawSprite(ctx, f.first + c, Math.round(cx), y, lit ? hi : rgb);
      lit = false;
      cx += glyph(f, ch);
    }
  }
  const tint = state => (state === 3 ? GREY : TINTS[side][state]);
  const hot = i => sides[side].hotspots[i];
  const within = (p, h) => p.x >= h.x && p.x < h.x + h.w && p.y >= h.y && p.y < h.y + h.h;
  // Several HOT records share a name (one per factory layout); take the first whose slot is free.
  const byName = (name, taken = new Set()) =>
    sides[side].hotspots.find(
      h => h.text === name && h.tiles[0] === remap(258) && !taken.has(h.x + ',' + h.y),
    );
  // Tooltip text of a HOT: the record's own, or the STRING it is filled from at runtime.
  // A production or build button's second line is its price ("%s\x02$%d", 0x5061f0).
  function tipOf(h, on, cost) {
    const s = TIPS[h.i] !== undefined ? strings[TIPS[h.i]] : h.tip;
    if (!s || s.startsWith('XXX')) return '';
    if (cost !== undefined) return `${s.split('\x02')[0]}\x02$${cost}`;
    return on ? s.replace('Deactivated', strings[277]) : s;
  }
  // Disarm ICBM (HOT 145): 0x481540 keeps the last chance (+0x50ea, 0 from 0x481170 at game
  // start) and rewrites the text only when it changes: an enemy ICBM in flight adds STRING 240
  // and the chance clamped to 0–100; none left clears the line unless the stored chance is 0,
  // so a "0%" line outlives its missile.
  let icbmTip = {};
  function icbmChance(sim) {
    if (icbmTip.sim !== sim) icbmTip = { sim, chance: 0, line: '' };
    if (!sim.enemyIcbm(sim.player)) {
      if (icbmTip.chance) icbmTip = { sim, chance: 0, line: '' };
    } else {
      const chance = Math.max(0, Math.min(100, sim.missionChance(sim.player, 5)));
      if (chance !== icbmTip.chance)
        icbmTip = { sim, chance, line: `\x02${strings[240]}: ${chance}%` };
    }
    return icbmTip.line;
  }
  // A command button's tooltip as 0x5061f0 fills it. Not researched yet: the name (an ability's
  // noun, the STRING after its tip) and STRING 363, or 532 on the Advanced Factory. Otherwise the
  // price, spy mission prices (intelligence +0xc34: credits, viruses for robots), the virus price
  // (+0xc4c) and ability numbers read from the unit type's payload.
  function buttonTip(sim, h, { active, cost, disabled }) {
    const i = h.i;
    if (disabled) {
      const name =
        cost !== undefined || i === 84
          ? h.tip.split('\x02')[0]
          : TIPS[i] !== undefined && strings[TIPS[i] + (i === 33 ? 2 : 1)];
      if (name) return `${name}\x02${strings[i === 84 ? 532 : 363]}`;
    }
    const w = (type, o) => {
        const d = sim.types.get(type).ability.data;
        return d[o - 0x265] | (d[o - 0x264] << 8);
      },
      intel = sim.intelInfo,
      mission = intel?.missions[i - 140]?.cost,
      value =
        i === 33 ? `$${w(0, 0x265)} ${strings[484]}`
        : i === 52 ? w(3, 0x265)
        : i === 53 ? w(3, 0x267)
        : i === 93 ? w(27, 0x269)
        : i === 105 ? w(32, 0x268) + w(32, 0x26a) * 0x10000
        : i === 156 ? `$${w(25, 0x265)}`
        : i === 152 && intel ? `$${intel.virusCost}`
        : i === 145 && mission !== undefined ? `$${mission}${icbmTip.sim === sim ? icbmTip.line : ''}`
        : i >= 140 && i <= 144 && mission !== undefined ? `$${mission}`
        : i >= 146 && i <= 151 && mission !== undefined ? `${mission} ${strings[530]}`
        : undefined;
    if (value === undefined) return tipOf(h, active, cost);
    return `${tipOf(h).split('\x02')[0]}\x02${value}`;
  }

  // The open list's visible rows (tooltip: the research description, 0x4893c0), then the arrows
  // and the thumb track when it is longer than five rows.
  function listRows(add, run) {
    const { ids, first, base } = listing;
    ids.slice(first, first + LIST_ROWS).forEach((id, k) => {
      const r = listing.sim.researchInfo.get(id);
      add(hot(base + k), run(id), null, {
        drawn: true,
        // ponytail: the help line is one row wide, so long descriptions are cut.
        tip: r.description.length > 72 ? `${r.description.slice(0, 69)}...` : r.description,
      });
    });
    if (ids.length > LIST_ROWS) {
      add(hot(base + 5), { listScroll: -1 }, null, { drawn: true });
      add(hot(base + 6), { listScroll: 1 }, null, { drawn: true });
      add(hot(base + 7), { listThumb: true }, null, { drawn: true });
    }
  }
  // Buttons for the current selection: [{hot, run, icon}] in original positions.
  function layout(state) {
    const { sim, selected, menu } = state,
      own = selected.map(id => sim.entity(id)).filter(e => e?.owner === sim.player),
      e = own[0];
    // 0x4817f0 refreshes Disarm ICBM's chance whenever one Intelligence Center (any owner) is
    // selected on panel page 0, whether or not the button shows: not choosing a target, no
    // submenu, not an own centre's Cancel Espionage (0x15) or stolen-research (0x16) page.
    const ic = selected.length === 1 ? sim.entity(selected[0]) : null;
    if (ic?.type === 21 && !state.action && !menu &&
        !(ic.owner === sim.player && ic.progress >= 1 && sim.intelInfo &&
          (ic.spy || ic.training !== undefined || ic.stolen)))
      icbmChance(sim);
    if (state.mode === 'paths' && !state.exploring) {
      const slot = state.routeSlot ?? 0, route = sim.routeList(sim.player, slot);
      return Array.from({ length: 17 }, (_, k) => {
        const i = 375 + k;
        return { h: hot(i), icon: sides[side].symbols.commands[i],
          run: i === 375 ? { routePop: true } : i === 376 ? { routeClear: true } :
            i < 380 ? { routeMode: i - 377 } : { routeSlot: i - 380 },
          active: i < 380 ? i === 377 + route.mode : i === 380 + slot };
      });
    }
    if (state.mode && state.mode !== 'info') return [];
    if (!e || state.exploring || commandPanelUnavailable(sim, selected)) return [];
    const t = sim.type(e),
      list = [],
      add = (h, run, icon, extra = {}) => {
        if (h)
          list.push({
            h,
            run,
            icon: icon ?? sides[side].symbols.commands[h.i],
            tip: buttonTip(sim, h, extra),
            ...extra,
          });
      },
      // Research gate (RESEARCH_BUTTON, 0x5061a0 / 0x506150): hidden when a required research
      // is unavailable in this game, disabled until every one is researched. This is the only
      // way a page-0 button draws disabled (0x439cb0) — an uncharged ability is clickable but
      // its command is refused at execution (e.g. 0x4ea600's "not charged" denial).
      gate = id => {
        const ids = researchButtons[id] ?? [];
        if (sim.researchInfo && ids.some(r => !sim.researchEnabled(sim.player, r))) return null;
        return { disabled: !ids.every(r => sim.researched(sim.player, r)) };
      };
    if (state.action) {
      // Page 1 (choosing a target): Cancel only.
      add(hot(158), { cancelAction: true });
      return list;
    }
    if (menu === 'advanced') {
      // Advanced Options, page 6 (HOT 342–351; 0x4c04d0 / 0x4c07e0).
      const o = state.options;
      add(hot(343), { option: ['retreat', -5] });
      add(hot(344), { option: ['retreat'] }, null, { bar: [o.retreat, 101, 273, 0x31c] });
      add(hot(342), { option: ['retreat', 5] });
      // Help range is disabled when every unit is a Builder, Gatherer, Morpher or Marauder (0x439cb0).
      const noHelp = own.every(u => NO_HELP.has(u.type));
      add(hot(346), { option: ['help', -25] }, undefined, { disabled: noHelp });
      add(hot(347), { option: ['help'] }, null, {
        bar: [o.help, 201, 274, 0x324],
        disabled: noHelp,
      });
      add(hot(345), { option: ['help', 25] }, undefined, { disabled: noHelp });
      // Holograms have no automatic special ability (0x15c removed).
      if (!own.every(u => u.hologram))
        add(hot(348), { option: ['auto'] }, undefined, { active: o.auto });
      add(hot(349), { order: 'retreatPoint' }, undefined, { active: !!o.point });
      add(hot(350), { applyOptions: true });
      add(hot(351), { menu: null });
      return list;
    }
    if (menu === 'basic' || menu === 'resource') {
      // Build pages 2 and 3 of the Builder / Morpher; the building the whole selection is
      // constructing draws with the active palette (0x4b2260 with page +0x88 non-zero).
      const building = buildType(e),
        current = own.every(u => buildType(u) === building) ? building : undefined;
      for (const id of t.buttons?.[menu === 'basic' ? 2 : 3] ?? []) {
        if (id === 158) {
          add(hot(id), { menu: null });
          continue;
        }
        const g = gate(id),
          type = [...sim.types.values()].find(k => k.name === hot(id).text)?.id;
        if (g && type !== undefined)
          add(hot(id), { build: type }, undefined, {
            ...g,
            cost: sim.types.get(type).cost,
            current: type === current,
          });
      }
      return list;
    }
    if (e.type === 20 && sim.market && e.progress >= 1) {
      // Market (0x48a080): offers in HOT 129–136, Sell Units, Cancel Sale.
      sim.market.offers.forEach((type, k) => {
        const name = sim.types.get(type).name;
        add(hot(129 + k), { buy: k }, sides[side].symbols.commands[byName(name)?.i], {
          tip: `${name}: ${sim.marketPrice(type)}`,
        });
      });
      add(hot(128), { order: 'sell' });
      if (sim.owned().some(u => u.order?.kind === 'sell' && u.order.targetId === e.id))
        add(hot(139), { cancelSales: true });
      add(hot(27), { order: 'rally' });
      return list;
    }
    if ([21, 46].includes(e.type) && sim.intelInfo && e.progress >= 1) {
      // Page 0x15 (0x481360): Cancel Espionage for a human mission, nothing while a spy trains.
      if (e.spy || e.training !== undefined) {
        if (e.spy && t.faction !== 1) add(hot(154), { cancelSpy: true });
        return list;
      }
      // Page 0x16 (0x4813c0): the stolen researches, five rows, then arrows and thumb track.
      if (e.stolen) {
        const key = e.stolen.join();
        if (listing.base !== STOLEN_LIST || listing.done !== key || listing.sim !== sim)
          listing = { base: STOLEN_LIST, done: key, sim, ids: e.stolen, first: 0, thumb: 0, held: null };
        listRows(add, id => ({ steal: id }));
        return list;
      }
    }
    if ([19, 44].includes(e.type) && e.progress >= 1 && sim.researchInfo) {
      // Laboratories only (0x50ae90): research pages, Auto-Research, and on the Tech Center
      // Self-Repair / Demolish.
      const auto = () =>
          add(hot((e.type === 44 ? 493 : 491) + (e.autoResearch ? 1 : 0)), { autoResearch: true }),
        techCenter = () => {
          if (e.type !== 44) return;
          add(hot(e.selfRepair ? 110 : 109), { selfRepair: true }, undefined, {
            active: e.selfRepair,
          });
          add(hot(111), { demolish: true });
        };
      if (e.researching) {
        techCenter();
        add(hot(327), { stopResearch: true });
        auto();
        return list;
      }
      const left = [...sim.researchInfo.values()].some(
        r => r.faction === t.faction && sim.researchEnabled(sim.player, r.id) && !sim.researched(sim.player, r.id),
      );
      if (!left) {
        techCenter();
        return list;
      }
      // Research HOTs 432–490: the active icon palette once fully researched; the tooltip's
      // second line then says so (STRING 535, 0x5061f0).
      const page = (i, run) => {
        const done = researchDone(sim, i);
        add(hot(i), run, undefined, {
          current: done,
          tip: tipOf(hot(i)).split('\x02')[0] + (done ? `\x02${strings[535]}` : ''),
        });
      };
      const [, at, from, type] = (menu ?? '').split(':').map(Number);
      if (at === 13 || at === 14) {
        // Pages 13 / 14: five rows (HOT 319–323), then the arrows and the thumb track
        // (HOT 324–326) when the list is longer. A completed row does nothing.
        const key = sim.players[sim.player].research?.length;
        if (listing.menu !== menu || listing.done !== key || listing.sim !== sim) {
          const ids = researchList(sim, t.faction, at === 13 ? type : null);
          listing = { base: LAB_LIST, menu, done: key, sim, ids, first: 0, thumb: 0, held: null };
        }
        listRows(add, id => (sim.researched(sim.player, id) ? {} : { research: id }));
        return list;
      }
      if (at >= 9 && at <= 12) {
        // Pages 9–12: a button per type whose unlocking research is in the game.
        for (const i of RESEARCH_PAGES[t.faction ? 'rob' : 'hum'][at])
          if (sim.researchEnabled(sim.player, typeResearch(hotTypes(i)[0])))
            page(i, { menu: `research:13:${at}:${hotTypes(i)[0]}` });
        techCenter();
        add(hot(495), { menu: null });
        return list;
      }
      const first = t.faction ? 436 : 432;
      for (let k = 0; k < 4; k++) page(first + k, { menu: `research:${9 + k}` });
      page(440, { menu: 'research:14' });
      auto();
      techCenter();
      return list;
    }
    // Page 0: the type's INFOTIPO list, intersected over a mixed selection (0x43a000).
    const current = currentOrder(sim, own);
    for (const id of panelIds(sim, own)) {
      const on = TOGGLES[id],
        flag = on !== undefined && toggled(id, own),
        shown = flag ? on : id,
        made = (state.factory(e) || []).find(k => sim.types.get(k).name === hot(id)?.text),
        run = made !== undefined ? { produce: made } : COMMANDS[id],
        g = gate(shown);
      if (!run || !g || !hot(shown)) continue;
      add(hot(shown), run, undefined, {
        cost: made !== undefined ? sim.types.get(made).cost : undefined,
        active: flag,
        current: shown === current,
        disabled: g.disabled,
      });
    }
    return list;
  }
  // 0x4c1650 / 0x4c1f10: original STRING labels, FONTs and CONST coordinates.
  function drawPaths(ctx, state) {
    const slot = state.routeSlot ?? 0, route = state.sim.routeList(state.sim.player, slot);
    drawFrame(ctx, false);
    text(ctx, `${strings[279]} ${String.fromCharCode(65 + slot)}`, L(0x32c), L(0x32e), 2, 'center');
    text(ctx, strings[280], L(0x330), L(0x332));
    text(ctx, strings[281], L(0x334), L(0x336));
    text(ctx, `${strings[282]} ${route.points.length}`, L(0x338), L(0x33a));
  }
  // World point labels (0x4c3640), called with the battlefield transform.
  function routeLabel(ctx, slot, index, x, y, dim) {
    text(ctx, `\x01${String.fromCharCode(65 + slot)}${String(index + 1).padStart(2, '0')}`,
      x + 24, y + 12 - (sides[side].fonts[5].height >> 1), 5, 'center',
      dim ? GREY : WHITE, dim ? YELLOW.map(c => c >> 1) : YELLOW);
  }
  // Messages console (F11; setup 0x4c3830, draw 0x4c4d00, clicks 0x4c3c30, send 0x4c42b0): a
  // 32-line chat history (0x429d30) showing five, filled from the bottom, at CONST 0x190 from
  // CONST 0x192 every CONST 0x194 px — the time in white, the text in the hover ramp, or the
  // active ramp for "<name> …" lines; frames in 0x6b2b at CONST 0x1a4 / 0x1ac; the input line
  // (HOT 273) at CONST 0x18c; Allies / Neutrals / Enemies (HOT 260–262, disabled without
  // anyone to address), scroll arrows (263 / 264) and track (265, thumb tile CONST 0x1b4); a
  // toggle per other player still in the game (HOT 266+, tile CONST 0x198 + colour +
  // (on + race·2)·8). Everyone in the game starts selected.
  const chat = { sim: null, history: [], first: -5, input: '', on: [], slots: [] };
  const CHAT_ROWS = 5,
    CHAT_KEEP = 32;
  function chatOf(sim) {
    if (chat.sim !== sim) {
      Object.assign(chat, { sim, history: [], first: -CHAT_ROWS, input: '' });
      chat.on = sim.players.map(p => !p.defeated);
      chat.slots = sim.players.filter(p => !p.defeated && p.id !== sim.player).map(p => p.id).slice(0, 7);
    }
    // 0x4c3a20: eliminated players leave their slots, deselected.
    chat.slots = chat.slots.filter(id => !sim.players[id].defeated || (chat.on[id] = false));
    return chat;
  }
  const playerName = (sim, id) => sim.players[id]?.name || `Player ${id + 1}`;
  // 0x429da0: a line is stamped with the game time, the oldest dropped past 32 (0x52bc60), and
  // the view always jumps to the newest (+0x28 = count − 5).
  function chatAdd(line, clock) {
    chat.history.push(`${[...clock].map(ch => `\x01${ch}`).join('')} ${line}`);
    if (chat.history.length > CHAT_KEEP) chat.history.shift();
    chat.first = chat.history.length - CHAT_ROWS;
  }
  function chatThumb() {
    const h = hot(265),
      span = h.h - L(0x1ba),
      total = chat.history.length;
    if (total <= CHAT_ROWS) return 0;
    if (chat.first + CHAT_ROWS >= total) return span;
    return Math.trunc((Math.trunc((Math.max(0, chat.first) * 100) / (total - CHAT_ROWS)) * span) / 100);
  }
  function drawChat(ctx, state) {
    const { sim } = state,
      c = chatOf(sim);
    for (let i = 0; i < CHAT_ROWS; i++) {
      const line = c.history[c.first + i];
      if (line)
        text(ctx, line, L(0x190), L(0x192) + i * L(0x194), 0, 'left',
          line.split(' ').slice(1).join(' ').startsWith('<') ? TINTS[side][2] : TINTS[side][1], WHITE);
    }
    text(ctx, c.input, L(0x18c), L(0x18e), 0, 'left', WHITE);
    const disabled = !c.slots.length;
    for (let i = 260; i <= 262; i++) {
      const h = hot(i),
        st = disabled ? 3 : hoverHot === i ? 1 : 0;
      drawTile(ctx, h.tiles[st], h.x, h.y);
      text(ctx, strings[0x11d - (i - 260)], h.x + h.w / 2, h.y + ((h.h - sides[side].fonts[2].height) >> 1),
        2, 'center', st === 3 ? GREY : TINTS[side][st ? 2 : 0]);
      hotspots.push({ h, text: tipOf(h) });
    }
    c.slots.forEach((id, k) => {
      const p = sim.players[id];
      drawTile(ctx, L(0x198) + ((p.color ?? id) % 8) + ((c.on[id] ? 1 : 0) + (p.faction ?? 0) * 2) * 8,
        L(0x19c) + k * L(0x1a0), L(0x19e));
      hotspots.push({ h: hot(266 + k), text: playerName(sim, id) });
    });
    for (const i of [263, 264, 265]) {
      const h = hot(i);
      drawTile(ctx, h.tiles[i < 265 && hoverHot === i ? 1 : 0], h.x, h.y);
    }
    ctx.strokeStyle = 'rgb(107,101,90)'; // RGB565 0x6b2b
    ctx.lineWidth = 1;
    for (const o of [0x1a4, 0x1ac]) ctx.strokeRect(L(o) + 0.5, L(o + 2) + 0.5, L(o + 4) - 1, L(o + 6) - 1);
    const t = hot(265);
    drawTile(ctx, L(0x1b4), t.x, t.y + chatThumb());
  }
  function chatClick(p, state) {
    const c = chatOf(state.sim),
      sim = state.sim,
      me = sim.player,
      i = [...Array(14)].map((_, k) => 260 + k).find(k => within(p, hot(k)));
    if (i === undefined) return null;
    if (i <= 262) {
      if (!c.slots.length) return {};
      const want = 2 - (i - 260); // allies 2, neutrals 1, enemies 0
      sim.players.forEach(({ id, defeated }) => {
        if (sim.relation(id, me) === want && !defeated) c.on[id] = true;
        else if (i === 260 || id !== me) c.on[id] = false;
      });
    } else if (i === 263) {
      if (c.history.length > CHAT_ROWS && c.first > 0) c.first--;
    } else if (i === 264) {
      if (c.first + CHAT_ROWS < c.history.length) c.first++;
    } else if (i === 265) {
      const h = hot(265),
        pct = Math.trunc(((p.y - h.y) * 100) / h.h);
      c.first = Math.max(0, Math.trunc(((c.history.length - CHAT_ROWS) * pct) / 100));
      if (c.history.length <= CHAT_ROWS) c.first = c.history.length - CHAT_ROWS;
    } else if (i >= 266 && i - 266 < c.slots.length) c.on[c.slots[i - 266]] = !c.on[c.slots[i - 266]];
    return { menuSound: true };
  }
  // 0x443360: "<name> text" is cut into lines that fit the message fonts 4–6 within CONST 0x284 /
  // 0x288 / 0x28c (and 127 characters), at the last space after the name, each line queued as a
  // message (sound CONST 0x3ac) and added to the history.
  function chatLines(name, msg) {
    const prefix = `<${name}> `,
      fits = s =>
        [[4, 0x284], [5, 0x288], [6, 0x28c]].every(([f, o]) => !sides[side].fonts[f] || textWidth(s, f) <= L(o));
    const out = [];
    let rest = msg;
    while (rest) {
      const all = prefix + rest;
      let n = 0;
      while (n < all.length && n + 1 + 8 <= 0x7f && fits(all.slice(0, n + 1))) n++;
      if (n < all.length && all[n] !== ' ') {
        const cut = all.lastIndexOf(' ', n - 1);
        if (cut > prefix.length - 1) n = cut;
      }
      if (n <= prefix.length) n = Math.max(n, prefix.length + 1);
      out.push(all.slice(0, n));
      rest = all.slice(n).replace(/^ /, '');
    }
    return out;
  }
  // Typing goes to the input line while the console is open; Enter sends to the selected players.
  function type(k, state) {
    const c = chatOf(state.sim);
    if (k === 'Backspace') c.input = c.input.slice(0, -1);
    else if (k === 'Enter') {
      const msg = c.input.trim();
      c.input = '';
      if (!msg) return {};
      const lines = chatLines(playerName(state.sim, state.sim.player), msg);
      for (const line of lines) chatAdd(line, state.clock);
      return { chat: lines };
    } else if (k.length === 1 && k >= ' ' && c.input.length < 0x7f - 8) c.input += k;
    else return null;
    return {};
  }
  // Diplomacy console (F12; setup 0x4c56a0, draw 0x4c6880 / 0x4c6060 / 0x4c64d0, clicks
  // 0x4c5930): a tab per other player still in the game (HOT 328+, tile CONST 0x2a0 + colour +
  // (selected + race·2)·8, the selected one marked by tile CONST 0x2ec), the player's name,
  // team, race and — allied — credits in white at CONST 0x2a4 every CONST 0x2a8 px, "Status:"
  // and the relation centred at CONST 0x2b4, the Ally / Neutral / Enemy buttons (HOT 335–337)
  // with the player's own stance marked on the right (mirrored sprite CONST 0x2d4 and "You") and
  // theirs on the left, joined to their name by a 0x6b2b line; then Transfer Credits: the
  // amount (100–10 000 in hundreds, HOT 338 / 339) and Send (HOT 340).
  const dip = { sim: null, slots: [], sel: 0, amount: 100 };
  function dipOf(sim) {
    if (dip.sim !== sim)
      Object.assign(dip, {
        sim,
        sel: 0,
        amount: 100,
        slots: sim.players.filter(p => !p.defeated && p.id !== sim.player).map(p => p.id).slice(0, 7),
      });
    // 0x4c5dc0: eliminated players leave their tabs.
    const was = dip.slots[dip.sel];
    dip.slots = dip.slots.filter(id => !sim.players[id].defeated);
    dip.sel = Math.max(0, dip.slots.indexOf(was));
    return dip;
  }
  const RGB_6B2B = 'rgb(107,101,90)';
  // 0x5319e0: a frame; two pixels thin it is a line.
  function frameRect(ctx, x, y, w, h) {
    ctx.fillStyle = ctx.strokeStyle = RGB_6B2B;
    if (w <= 2 || h <= 2) ctx.fillRect(x, y, w, h);
    else {
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    }
  }
  function drawDiplomacy(ctx, state) {
    const { sim } = state,
      d = dipOf(sim),
      me = sim.player,
      target = d.slots[d.sel];
    d.slots.forEach((id, k) => {
      const p = sim.players[id],
        h = hot(328 + k);
      drawTile(ctx, L(0x2a0) + ((p.color ?? id) % 8) + ((k === d.sel ? 1 : 0) + (p.faction ?? 0) * 2) * 8, h.x, h.y);
      hotspots.push({ h, text: sim.playerName(id) });
    });
    if (target === undefined) return;
    drawTile(ctx, L(0x2ec), L(0x2f0) + d.sel * L(0x2f8), L(0x2f2));
    frameRect(ctx, L(0x2cc), L(0x2ce), L(0x2d0), L(0x2d2));
    const theirs = sim.stance(target, me),
      mine = sim.stance(me, target),
      rel = Math.min(theirs, mine),
      p = sim.players[target],
      lines = [sim.playerName(target), strings[p.faction ? 77 : 76]];
    if (rel === 2) lines.push(`${strings[289]} ${Math.floor(p.credits)}`);
    lines.forEach((line, k) => text(ctx, line, L(0x2a4), L(0x2a6) + k * L(0x2a8), 0, 'left', WHITE));
    text(ctx, `${strings[292]}: ${strings[286 + rel]}`, L(0x2b4), L(0x2b6), 0, 'center', WHITE);
    for (const [i, label] of [[335, 288], [336, 287], [337, 286]]) {
      const h = hot(i),
        st = hoverHot === i ? 1 : 0;
      drawTile(ctx, h.tiles[st], h.x, h.y);
      text(ctx, strings[label], h.x + h.w / 2, h.y + ((h.h - sides[side].fonts[2].height) >> 1), 2, 'center',
        TINTS[side][st ? 2 : 0]);
    }
    const theirY = L(0x2da) + (2 - theirs) * L(0x2e0),
      mineY = L(0x2de) + (2 - mine) * L(0x2e0),
      nameEnd = L(0x2a4) + textWidth(sim.playerName(target)) + 2;
    drawSprite(ctx, sprite(0x2d4), L(0x2d8), theirY);
    frameRect(ctx, nameEnd, L(0x2fe), L(0x2fc) - nameEnd, 2);
    frameRect(ctx, L(0x2fc), L(0x2fe), 2, theirY - L(0x2fe) + 5);
    const arrow = piece(sprite(0x2d4));
    if (arrow) {
      ctx.save();
      ctx.translate(L(0x2dc) + arrow.r[2], mineY);
      ctx.scale(-1, 1);
      blit(ctx, arrow, 0, 0);
      ctx.restore();
    }
    text(ctx, strings[293], L(0x2e8), L(0x2ea) + (2 - mine) * L(0x2e0), 0, 'left', WHITE);
    text(ctx, strings[290], L(0x2bc), L(0x2be), 0, 'center', WHITE);
    drawTile(ctx, L(0x2b8), L(0x2c0), L(0x2c2));
    text(ctx, String(d.amount), L(0x2c8), L(0x2ca), 2, 'right', TINTS[side][1]);
    for (const i of [338, 339, 340]) {
      const h = hot(i),
        st = hoverHot === i ? 1 : 0;
      drawTile(ctx, h.tiles[st], h.x, h.y);
      if (i === 340)
        text(ctx, strings[291], h.x + h.w / 2, h.y + ((h.h - sides[side].fonts[2].height) >> 1), 2, 'center',
          TINTS[side][st ? 2 : 0]);
    }
  }
  function diplomacyClick(p, state) {
    const { sim } = state,
      d = dipOf(sim),
      me = sim.player,
      i = [...Array(13)].map((_, k) => 328 + k).find(k => within(p, hot(k)));
    if (i === undefined) return null;
    const target = d.slots[d.sel];
    if (i < 335) {
      if (i - 328 < d.slots.length) d.sel = i - 328;
    } else if (target === undefined) return null;
    else if (i <= 337) {
      const want = 337 - i; // Ally 2, Neutral 1, Enemy 0 (command 'j')
      // 0x4c5930: refused while an event locks diplomacy (+0xdce6): STRING 442, CONST 0x3a0.
      if (sim.players[me].diplomacyLocked) sim.notify('Diplomatic status changes disabled', 0x3a0);
      else if (sim.stance(me, target) !== want) sim.setStance(me, target, want, true);
    } else if (i === 338) {
      if (d.amount < 10000) d.amount += 100;
    } else if (i === 339) {
      if (d.amount > 100) d.amount -= 100;
    } else if (i === 340) {
      // Command 'i'; the sender hears CONST 0x3b8, or is told it lacks the credits.
      if (sim.transferCredits(me, target, d.amount)) sound(L(0x3b8));
      return {};
    }
    return { menuSound: true };
  }
  // F12 is disabled with nobody left to deal with (0x4c5dc0).
  const diplomacyOpen = sim => dipOf(sim).slots.length > 0;
  function drawMode(ctx, state) {
    if (state.mode === 'messages') return drawChat(ctx, state);
    drawDiplomacy(ctx, state);
  }
  // The selection frame (0x4c00d0): a 48×24 nine-slice at CONST 0x11c; wide (0x124…0x144) with
  // nothing or several types selected and on full-width pages, narrow (0x148…0x168) otherwise.
  function drawFrame(ctx, wide) {
    const b = wide ? 0x124 : 0x148,
      x0 = L(0x11c),
      y0 = L(0x11e),
      cw = L(0x120),
      ch = L(0x122),
      cols = L(b) - 1,
      rows = L(b + 2) - 1,
      [topEdge, bottomEdge, leftEdge, rightEdge, tl, bl, tr, br] = [
        4, 8, 12, 16, 20, 24, 28, 32,
      ].map(o => sprite(b + o));
    drawSprite(ctx, tl, x0, y0);
    drawSprite(ctx, bl, x0, y0 + ch * rows);
    drawSprite(ctx, tr, x0 + cw * cols, y0);
    drawSprite(ctx, br, x0 + cw * cols, y0 + ch * rows);
    for (let k = 1; k < cols; k++) {
      drawSprite(ctx, topEdge, x0 + cw * k, y0);
      drawSprite(ctx, bottomEdge, x0 + cw * k, y0 + ch * rows);
    }
    for (let k = 1; k < rows; k++) {
      drawSprite(ctx, leftEdge, x0, y0 + ch * k);
      drawSprite(ctx, rightEdge, x0 + cw * cols, y0 + ch * k);
    }
  }
  // Stat slot k: HOT 312 + k with its icon, the value at CONST 0xdc + 4k (0x4be6e0).
  // A type's small icon (queue, cargo, group slot): through the unit's team palette when its
  // SIMBOLO record asks for it (0x4b1d60 / 0x4b1de0 → 0x4b20f0), else as is; never tinted.
  function drawSmall(ctx, unit, color, x, y) {
    if (!sides[side].symbols.teamSmall?.includes(unit.type))
      return drawSprite(ctx, sides[side].symbols.small[unit.type], x, y);
    const p = piece(`small-${unit.type}-${color}`);
    if (p) blit(ctx, p, x, y);
  }
  // A building's line (0x4b4df0 / 0x4b4f10 / 0x4b5190, drawn by 0x4be6e0): "Built" while under
  // construction, "Blocked" while paralysed, else "Capacity" — the grid share of its demand (25
  // without any, 100 unpowered with none needed), at least 25 and at most the HP quarter's
  // 25/75/75/100/100; the Market 100 when powered, else 0. Power buildings show no capacity.
  // The label starts and the "%d%%" value ends half the width of "<label> 100%" off CONST 0xd0.
  function buildingLine(ctx, sim, e) {
    const at = label => L(0xd0) - (textWidth(`${label} 100%`) >> 1);
    let label, value;
    if (e.progress < 1) [label, value] = [strings[95], Math.floor(e.progress * 100)];
    else if (sim.locked(e)) return text(ctx, strings[204], L(0xd0) - (textWidth(strings[204]) >> 1), L(0xd2));
    else if ([22, 23, 24, 47, 48].includes(e.type)) return;
    else {
      const dem = e.grid === undefined ? 0 : sim.demandOf(e),
        share = dem && e.gridDemand > 0 ? Math.trunc((dem * e.gridSupply) / e.gridDemand) : 0;
      label = strings[93];
      if (e.type === 20) value = share >= 1 ? 100 : 0;
      else {
        value = dem ? Math.trunc((share * 100) / dem) : share < 1 ? 25 : 100;
        value = Math.min(Math.max(value, 25), [25, 75, 75, 100, 100][Math.floor((e.hp * 4) / e.maxHp)]);
      }
    }
    text(ctx, label, at(label), L(0xd2));
    text(ctx, `${value}%`, L(0xd0) + (L(0xd0) - at(label)), L(0xd2), 0, 'right');
  }
  function drawSlot(ctx, k, icon, value, tipText, unit = null, color = 0) {
    const h = hot(312 + k);
    drawTile(ctx, h.tiles[value === null ? 3 : 0], h.x, h.y);
    if (unit) drawSmall(ctx, unit, color, h.x, h.y);
    else if (icon !== null && icon !== undefined)
      drawSprite(ctx, icon, h.x, h.y, value === null ? GREY : TINTS[side][2]);
    if (value) text(ctx, value, L(0xdc + 4 * k), L(0xde + 4 * k));
    hotspots.push({ h, text: tipText });
  }
  // Research list pages 13 / 14 (0x509e20): headers "Select a Research", "Cost", "Time"; per
  // row a bullet, the name, the cost and time still needed — the hovered row highlighted — or,
  // once researched, the name and "Completed" in the active palette (robots: the hover one);
  // the scroll thumb in HOT 326.
  function drawResearchList(ctx, sim, e) {
    text(ctx, strings[215], L(0x248), L(0x24a));
    text(ctx, strings[216], L(0x24c), L(0x24e), 0, 'center');
    text(ctx, strings[217], L(0x250), L(0x252), 0, 'center');
    const { ids, first, base } = listing,
      step = L(0x26c),
      done = TINTS[side][side === 'hum' ? 2 : 1];
    ids.slice(first, first + LIST_ROWS).forEach((id, k) => {
      const row = researchRow(sim, e, id),
        dy = k * step;
      if (!row.researched && hover?.h.i === base + k) {
        drawTile(ctx, L(0x278), L(0x27c), L(0x27e) + dy);
        drawTile(ctx, L(0x278) + 1, L(0x280), L(0x282) + dy);
      }
      drawTile(ctx, L(0x254), L(0x258), L(0x25a) + dy);
      text(ctx, row.name, L(0x260), L(0x262) + dy, 0, 'left', row.researched ? done : WHITE);
      if (row.researched) {
        text(ctx, strings[557], L(0x268), L(0x262) + dy, 0, 'right', done);
        return;
      }
      text(ctx, row.cost, L(0x264), L(0x266) + dy, 0, 'right');
      text(ctx, row.time ?? strings[218], L(0x268), L(0x26a) + dy, 0, 'right');
    });
    drawListScroll(ctx);
  }
  // Steal Research choice (0x488c00): "Choose a research to be stolen:" (STRING 254 from an
  // ally), then per row the bullet and name, the hovered row highlighted.
  function drawStolenList(ctx, sim, e) {
    text(ctx, strings[sim.relation(e.owner, e.stolenFrom) === 2 ? 254 : 253], L(0x248), L(0x24a));
    const { ids, first, base } = listing,
      step = L(0x26c);
    ids.slice(first, first + LIST_ROWS).forEach((id, k) => {
      const dy = k * step;
      if (hover?.h.i === base + k) {
        drawTile(ctx, L(0x278), L(0x27c), L(0x27e) + dy);
        drawTile(ctx, L(0x278) + 1, L(0x280), L(0x282) + dy);
      }
      drawTile(ctx, L(0x254), L(0x258), L(0x25a) + dy);
      text(ctx, sim.researchInfo.get(id).name, L(0x260), L(0x262) + dy);
    });
    drawListScroll(ctx);
  }
  function drawListScroll(ctx) {
    const { ids, base } = listing;
    if (ids.length <= LIST_ROWS) return;
    for (const i of [base + 5, base + 6, base + 7]) {
      const h = hot(i);
      drawTile(ctx, h.tiles[listing.held?.i === i ? 2 : hover?.h.i === i ? 1 : 0], h.x, h.y);
    }
    const h = hot(base + 7);
    drawTile(ctx, L(0x270), h.x, h.y + listing.thumb);
  }
  // Arrows (0x5077c0 / 0x507690) move one row; HOT 324/325 repeat every 16 ticks of the
  // 120 Hz timer while held, firing at once on the press (0x537030 kind 2).
  function scrollList(dir) {
    const { ids, first } = listing,
      next = first + dir;
    if (ids.length <= LIST_ROWS || next < 0 || next + LIST_ROWS > ids.length) return false;
    listing.first = next;
    listing.thumb = thumbAt(next, ids.length, hot(listing.base + 7).h, L(0x276));
    return true;
  }
  // Thumb track (0x5078e0, kind 4): while held, the row under the pointer's share of the track
  // is scrolled to and the thumb centres on the pointer, kept inside the track.
  function dragThumb(y) {
    const h = hot(listing.base + 7),
      rel = Math.max(0, Math.min(h.h - 1, Math.floor(y - h.y))),
      thumb = L(0x276),
      pct = Math.floor((rel * 100) / (h.h - 1)),
      target = Math.floor(((listing.ids.length - LIST_ROWS) * pct) / 100);
    while (listing.first !== target && scrollList(listing.first < target ? 1 : -1));
    listing.thumb = Math.max(0, Math.min(h.h - thumb, rel - (thumb >> 1)));
  }
  function holdList(now) {
    const held = listing.held;
    if (!held || held.i === listing.base + 7) return;
    if (!pointer || !within(pointer, hot(held.i))) {
      listing.held = null;
      return;
    }
    while (now >= held.at) {
      scrollList(held.i === listing.base + 5 ? -1 : 1);
      held.at += 16 / 120;
    }
  }
  function release() {
    listing.held = null;
  }
  // 0x4b1750 / 0x4b1de0: its side sees a camouflaged Raider's icons as a Raider's (type 0x1a) in
  // the owner's colour; others get the Abominable through shownAs.
  const asIcon = u => (u.type === 51 ? { ...u, type: 26 } : u);
  function miniature(ctx, e, state) {
    e = asIcon(e);
    const mini = piece(`mini-${e.type}-${state.colorOf(e)}`);
    if (mini)
      blit(
        ctx,
        mini,
        L(0xc0) + Math.round((L(0xc4) - mini.r[2]) / 2),
        L(0xc2) + Math.round((L(0xc6) - mini.r[3]) / 2),
      );
  }
  // Information mode (F9): the selection panel (0x4b46f0 title, 0x4bc730 slots, 0x4be6e0 draw).
  function drawSelection(ctx, state) {
    const { sim } = state,
      ents = state.selected.map(id => sim.entity(id)).filter(Boolean),
      e = ents[0],
      wideTitle = [L(0xf8), L(0xfa)],
      narrowTitle = [L(0x100), L(0x102)];
    if (!e) {
      drawFrame(ctx, true);
      text(ctx, strings[78], ...wideTitle, 2, 'center');
      // 0x4bc730 / 0x4be6e0 case 0: the player's objectives that have a status, one per row —
      // STRING 200 + status ("In Progress!" yellow, "Completed!" green, "Failed!" red) and the text.
      const shown = (sim.players[sim.player]?.objectives ?? []).filter(o => o.status);
      shown.forEach((o, k) => {
        const dy = k * L(0x174);
        text(ctx, strings[200 + o.status] ?? '', L(0x16c), L(0x16e) + dy, 0, 'left',
          o.status === 1 ? [255, 255, 0] : o.status === 2 ? [0, 255, 0] : [255, 0, 0]);
        text(ctx, o.text, L(0x170), L(0x172) + dy);
      });
      return;
    }
    const types = [...new Set(ents.map(u => u.type))],
      // 0x4bc730: its side calls a hologram "Hologram" (STRING 90); others see what it copies. A
      // hero goes by its record's name (+0x820). A camouflaged Raider not on the player's side is
      // named and pictured as an Abominable in colour 8 (0x4b1750).
      shownAs = u => (sim.camouflaged(u) && sim.relation(u.owner, sim.player) !== 2 ? { ...u, type: 50 } : u),
      nameOf = u => (u.hologram && sim.relation(u.owner, sim.player) === 2 ? strings[90] : (shownAs(u) === u && sim.heroOf(u)?.name) || sim.type(shownAs(u)).name);
    if (ents.length > 1) {
      drawFrame(ctx, false);
      text(ctx, strings[91], ...narrowTitle, 2, 'center');
      if (types.length === 1) miniature(ctx, shownAs(e), state);
      else {
        const emblem = piece(`squad-${(sim.players[sim.player]?.color ?? 0) % 8}`);
        if (emblem) blit(ctx, emblem, L(0xc0), L(0xc2));
      }
      text(ctx, `${strings[96]} ${ents.length}`, L(0xd4), L(0xd6), 0, 'center');
      // Up to five groups by type, the rest under "Others" (HOT 317).
      const groups = types.map(t => ({ t, units: ents.filter(u => u.type === t) }));
      groups
        .slice(0, groups.length > 6 ? 5 : 6)
        .forEach(({ t, units }, k) => {
          const name = nameOf(units[0]);
          drawSlot(ctx, k, null, String(units.length), name, asIcon(shownAs(units[0])), state.colorOf(asIcon(shownAs(units[0]))));
          buttons.push({ h: hot(312 + k), run: { squadTypes: [t] }, tip: name, drawn: true });
        });
      if (groups.length > 6) {
        const rest = groups.slice(5);
        drawSlot(ctx, 5, null, String(rest.reduce((s, g) => s + g.units.length, 0)), strings[135]);
        buttons.push({
          h: hot(317),
          run: { squadTypes: rest.map(g => g.t) },
          tip: strings[135],
          drawn: true,
        });
      }
      return;
    }
    const t = sim.type(e),
      building = state.isBuilding(e),
      lab =
        [19, 44].includes(e.type) &&
        e.owner === sim.player &&
        e.progress >= 1 &&
        !e.researching &&
        !!sim.researchInfo,
      // The lists take the wide frame (0x4b3210) unless the building is paralysed; an own
      // intelligence building choosing a stolen research too.
      stealing = [21, 46].includes(e.type) && e.owner === sim.player && !!e.stolen,
      wide =
        ((lab && /^research:1[34]/.test(state.menu ?? '')) || stealing) && !sim.locked(e);
    drawFrame(ctx, wide);
    text(
      ctx,
      nameOf(e),
      ...(wide ? wideTitle : narrowTitle),
      2,
      'center',
    );
    if (wide) {
      if (stealing) drawStolenList(ctx, sim, e);
      else drawResearchList(ctx, sim, e);
      return;
    }
    miniature(ctx, shownAs(e), state);
    // 0x4b4be0: others see a camouflaged Raider at the Abominable's full HP.
    const disguisedHp = e.type === 51 && sim.relation(e.owner, sim.player) !== 2 && sim.types.get(50).hp;
    text(ctx, disguisedHp ? `${disguisedHp}/${disguisedHp}` : `${Math.ceil(e.hp)}/${e.maxHp}`, L(0xd4), L(0xd6), 0, 'center');
    if (building) buildingLine(ctx, sim, e);
    // 0x4b32d0: biological units (Vampire, Soldier, Abominable) have no Maintenance line, nor
    // a camouflaged Raider for anyone but its side.
    else if (![11, 49, 50].includes(e.type) && !disguisedHp)
      text(ctx, `${strings[92]} ${e.maint ?? 100}%`, L(0xd0), L(0xca), 0, 'center');
    if (e.progress < 1) return;
    statSlots(sim, e, building).forEach((s, k) =>
      drawSlot(ctx, k, sides[side].symbols.stats[s.icon], s.value, s.tip),
    );
    // 0x509e20: an idle laboratory with nothing left to research says so (STRING 355 / 356).
    const left = [...(sim.researchInfo?.values() ?? [])].some(
      r => r.faction === t.faction && sim.researchEnabled(sim.player, r.id) && !sim.researched(sim.player, r.id),
    );
    if (lab && !left) {
      text(ctx, strings[355], L(0x33c), L(0x33e), 0, 'center');
      text(ctx, strings[356], L(0x33c), L(0x33e) + sides[side].fonts[0].line, 0, 'center');
    }
    const own = e.owner === sim.player,
      queue = own && e.queue?.length ? e.queue : null;
    // What is being made or researched (0x4b5aa0 / 0x4b6070 → 0x4bf820): its name at CONST
    // 0x114, the bar in HOT 318 and "N% done" right-aligned at CONST 0x10c, never below 1%.
    const making = queue
      ? [sim.types.get(queue[0].type).name, Math.max(1, Math.floor(queue[0].progress * 100))]
      : own && e.researching && sim.researchInfo
        ? [
            sim.researchInfo.get(e.researching.id).name,
            Math.max(
              1,
              Math.floor(
                (Math.floor(sim.researchPaid(e.owner, e.researching.id)) * 100) /
                  sim.researchInfo.get(e.researching.id).cost,
              ),
            ),
          ]
        : [21, 46].includes(e.type) && sim.relation(e.owner, sim.player) === 2
          ? intelProgress(sim, e, strings)
          : null;
    if (making) {
      const pct = making[1];
      text(ctx, making[0], L(0x114), L(0x116));
      drawBar(ctx, hot(318), pct, 101, { capped: true, first: true });
      text(ctx, `${pct}% ${strings[105]}`, L(0x10c), L(0x10e), 0, 'right');
    }
    // Queued viruses (0x4b58e0 / 0x4bfe40): HOT 426–431 with stat icon 0x22; a click cancels one.
    if (own && e.type === 46)
      for (let k = 0; k < (e.virusQueue ?? 0); k++) {
        const h = hot(426 + k);
        drawTile(ctx, h.tiles[0], h.x, h.y);
        drawSprite(ctx, sides[side].symbols.stats[34], h.x, h.y);
        buttons.push({ h, run: { cancelVirus: k }, tip: tipOf(h), drawn: true });
      }
    // Units under repair (0x4bf950 / 0x4b3da0): HOT 392–397 with their group icons, tip
    // "Cancel <name> (<hp>%)"; a click sends them out (order 0x48, 0x4ee8f0).
    if (own && e.type === 45)
      (e.repairSlots ?? []).map(id => sim.byId(id)).filter(Boolean).forEach((u, k) => {
        const h = hot(392 + k);
        drawTile(ctx, h.tiles[0], h.x, h.y);
        drawSmall(ctx, asIcon(u), state.colorOf(asIcon(u)), h.x, h.y);
        buttons.push({ h, run: { cancelRepair: k }, tip: `${strings[133]} ${nameOf(u)} (${Math.trunc((Math.floor(u.hp) * 100) / u.maxHp)}%)`, drawn: true });
      });
    // Production queue (HOT 159–164, a click cancels that slot, 0x4bfa90) or cargo (HOT 165–170).
    const items = queue
      ? queue.map(q => ({ type: q.type, owner: e.owner }))
      : (own ? e.passengers ?? [] : []).map(id => sim.byId(id)).filter(Boolean);
    items.slice(0, 6).forEach((unit, k) => {
      const h = hot((queue ? 159 : 165) + k),
        name = sim.types.get(unit.type)?.name ?? '';
      drawTile(ctx, h.tiles[0], h.x, h.y);
      drawSmall(ctx, asIcon(unit), state.colorOf(asIcon(unit)), h.x, h.y);
      if (queue) buttons.push({ h, run: { cancelQueue: k }, tip: name, drawn: true });
      else buttons.push({ h, run: { unloadPassenger: unit.id }, tip: name, drawn: true });
    });
  }
  // Tooltip box (0x53f380 / 0x53f480): font 0 lines split at \x02, 3 px padding, white border on
  // 0x2104, centred over the hotspot and dropped below it when there is no room above.
  function drawTip(ctx, h, str) {
    const f = sides[side].fonts[0],
      lines = str
        .replace(/\x03([^\x03]*)\x03/g, (_, m) => [...m].map(c => `\x01${c}`).join(''))
        .split('\x02'),
      w = Math.max(...lines.map(s => textWidth(s))) + 6,
      lh = f.line + 2,
      bh = lines.length * lh + 4,
      right = width / scale - left - 8;
    let x = Math.max(8 - left, Math.min(h.x + (h.w >> 1) - (w >> 1), right - w)),
      y = h.y - lines.length * lh - 8;
    if (y < -top) y = h.y + h.h + 4;
    ctx.fillStyle = '#212021';
    ctx.fillRect(x, y, w, bh);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, bh - 1);
    lines.forEach((s, k) => text(ctx, s, x + 4, y + 3 + k * lh));
  }
  // Last on the screen (0x5263b0 tail): the espionage hint box (0x4822d0). The cursor itself is
  // a CSS cursor (cursorCss), which the browser moves without the canvas frame's latency.
  function drawPointer(ctx, state) {
    if (state.pointer && state.spyHint) drawSpyHint(ctx, state.spyHint, toFrame(state.pointer.x, state.pointer.y));
  }
  // One MOUSE_ANIM frame as a CSS cursor value, scaled like the interface (at most the 128 px
  // browsers allow) and drawn for the device pixel ratio; null until its bitmap has loaded.
  const cursorValues = new Map();
  function cursorCss(id, frame, dpr = 1) {
    const r = cursor(id),
      t = r && tile(r.tiles[frame]);
    if (!t) return null;
    const size = Math.min(128, Math.round(t.g.tileWidth * scale)),
      key = `${side}${FRAME_W}:${id}:${frame}:${size}:${dpr}`;
    if (cursorValues.has(key)) return cursorValues.get(key);
    const im = img(side, t.g.id);
    if (!im.complete || !im.naturalWidth) return null;
    const url = n => {
        const c = document.createElement('canvas');
        c.width = c.height = n;
        const g = c.getContext('2d');
        g.imageSmoothingEnabled = false;
        g.drawImage(im, t.sx, t.sy, t.g.tileWidth, t.g.tileHeight, 0, 0, n, n);
        return c.toDataURL();
      },
      k = size / t.g.tileWidth,
      hot = `${Math.round(r.hotX * k)} ${Math.round(r.hotY * k)}`,
      plain = `url(${url(size)}) ${hot}, auto`,
      value = dpr === 1 ? [plain] : [`image-set(url(${url(Math.round(size * dpr))}) ${dpr}x) ${hot}, auto`, plain];
    cursorValues.set(key, value);
    return value;
  }
  // 0x482210: the tooltip box centred 12 px above the cursor, below it when there is no room,
  // kept inside the view.
  function drawSpyHint(ctx, str, p) {
    const f = sides[side].fonts[0],
      w = textWidth(str) + 6,
      lh = f.line + 2,
      x0 = -left,
      x1 = width / scale - left - 1,
      y1 = height / scale - top - 1,
      px = Math.round(p.x),
      py = Math.round(p.y);
    let x = Math.max(x0, px - (w >> 1)),
      y = py - 2 * lh - 12;
    if (x + w >= x1) x = x1 - w;
    if (y < -top) y = py + 12 + lh;
    if (y + lh + 4 > y1) y = y1 - lh - 4;
    ctx.fillStyle = '#212021';
    ctx.fillRect(x, y, w, lh + 4);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, lh + 3);
    text(ctx, str, x + 4, y + 3);
  }
  // MOUSE_ANIM record (loader 0x5392a0) of the current interface set.
  const cursor = id => sides[side]?.cursors?.[id] ?? null;
  // Edge hotspots 0–11: 2 px strips along the screen's edges, the corners split off where HOT 0
  // and 9 begin; here along the window's edges.
  function edgeAt(x, y) {
    if (!sides[side]) return null;
    const p = toFrame(x, y),
      x0 = -left,
      y0 = -top,
      x1 = width / scale - left,
      y1 = height / scale - top,
      along = hot(0).x,
      down = hot(9).y;
    if (p.y < y0 + 2) return p.x < x0 + along ? 11 : p.x >= x1 - along ? 1 : 0;
    if (p.y >= y1 - 2) return p.x < x0 + along ? 7 : p.x >= x1 - along ? 5 : 6;
    if (p.x < x0 + 2) return p.y < y0 + down ? 10 : p.y >= y1 - down ? 8 : 9;
    if (p.x >= x1 - 2) return p.y < y0 + down ? 2 : p.y >= y1 - down ? 4 : 3;
    return null;
  }
  function resize(w, h) {
    width = w;
    height = h;
    scale = Math.min(w / FRAME_W, h / FRAME_H);
    left = Math.round((w / scale - FRAME_W) / 2);
    top = Math.round(h / scale - FRAME_H);
  }
  const toFrame = (x, y) => ({ x: x / scale - left, y: y / scale - top });
  // Draws at a whole multiple of the frame with nearest-neighbour pixels, then scales
  // that down smoothly, so icons and glyphs stay even at any window size.
  function draw(ctx, state) {
    side = state.faction === 1 ? 'rob' : 'hum';
    if (!sides[side]) return;
    holdList(performance.now() / 1000);
    const dpr = ctx.getTransform().a,
      k = Math.max(1, Math.ceil(scale * dpr)),
      bw = Math.ceil((width / scale) * k),
      bh = Math.ceil((height / scale) * k);
    buffer ??= document.createElement('canvas');
    if (buffer.width !== bw || buffer.height !== bh) {
      buffer.width = bw;
      buffer.height = bh;
    }
    const g = buffer.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, bw, bh);
    g.imageSmoothingEnabled = false;
    g.setTransform(k, 0, 0, k, 0, 0);
    drawFrameUnits(g, state);
    g.setTransform(k, 0, 0, k, 0, 0);
    g.translate(left, top);
    drawPointer(g, state);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(buffer, 0, 0, (bw * scale) / k, (bh * scale) / k);
    ctx.restore();
  }
  // Segmented bar (0x5272c0): 4 px segments every 6 px inside the HOT, red→yellow (robots
  // blue→cyan); segments past value / steps are drawn at a quarter of their brightness.
  // capped: the Advanced Options (0x4c0e00) and progress (0x4bf6a0) variants light the last
  // segment only at the maximum; the progress bar always lights the first; grey: a disabled bar.
  function drawBar(ctx, h, value, steps, { capped = false, first = false, grey = false } = {}) {
    const seg = ((h.h - 2) / 3) | 0,
      pitch = seg + (seg >> 1),
      n = (h.w / pitch) | 0;
    let lit = Math.floor((n * value + (steps >> 1)) / (steps - 1));
    if (first) lit = Math.max(1, lit);
    if (capped && lit >= n && value < steps - 1) lit = n - 1;
    for (let i = 0; i < n; i++) {
      const f = n > 1 ? i / (n - 1) : 1,
        g = 128 + Math.floor((i * 127) / Math.max(1, n - 1)),
        rgb = grey
          ? [g, g, g]
          : side === 'rob'
            ? [0, Math.round(f * 242), 247]
            : [255, 130 + Math.round(f * 125), 0],
        c = i < lit ? rgb : rgb.map(v => v >> 2);
      ctx.fillStyle = `rgb(${c})`;
      ctx.fillRect(h.x + (seg >> 1) + i * pitch, h.y + 2, seg, h.h - 4);
    }
  }
  // Credits display (0x42f800 / 0x42fe60): HOT 285 slides the box down CONST 0xb4 px per 1/120 s to
  // reveal the Maintenance and Research budgets (±10 arrows, bar clicks round to tens).
  const BUDGET = [
    ['maintenanceSetting', 296, 0x1e0, 0x1e8, 279, 280, 281],
    ['researchPercent', 297, 0x1e4, 0x1ec, 282, 283, 284],
  ];
  const budgetOffset = () => budget.y - L(0x1d6);
  // Frame coordinates of a point in the screen's top-right corner. The box art is flush with
  // the screen edge, its HOT records and text one pixel further than the console's margin
  // (9 px at 640×480, measured on the original screen).
  const cornerShift = () => consoleBox().x + 1;
  const boxWidth = () => groupsOf(side)[3].width;
  const corner = (x, y) => ({
    x: x / scale - (width / scale - FRAME_W) - cornerShift(),
    y: y / scale,
  });
  const shifted = i => ({ ...hot(i), y: hot(i).y + budgetOffset() });
  function drawCredits(ctx, state) {
    const now = performance.now() / 1000,
      closed = L(0x1d6),
      open = L(0x1da),
      target = budget.open ? open : closed;
    budget.y ??= closed;
    const step = Math.round((now - budget.at) * 120 * L(0xb4));
    if (budget.y !== target && step > 0) {
      budget.y += Math.sign(target - budget.y) * Math.min(step, Math.abs(target - budget.y));
      budget.at = now;
    } else if (budget.y === target) budget.at = now;
    const dx = width / scale - FRAME_W,
      off = budgetOffset(),
      p = pointer && corner((pointer.x + left) * scale, (pointer.y + top) * scale);
    ctx.save();
    ctx.translate(dx, 0);
    if (budget.y === closed) drawGroup(ctx, 4, FRAME_W - boxWidth(), 0);
    else drawGroup(ctx, 3, FRAME_W - boxWidth(), budget.y - open);
    ctx.translate(cornerShift(), 0);
    if (budget.y !== closed) {
      for (const [key, label, at, valueAt, plus, minus, bar] of BUDGET) {
        const value = state.player[key] ?? 100;
        text(ctx, strings[label], L(at), L(at + 2) + off, 2, 'left', TINTS[side][0]);
        text(ctx, `${value}%`, L(valueAt), L(valueAt + 2) + off, 2, 'right', TINTS[side][0]);
        if (budget.y !== open) continue;
        for (const i of [plus, minus]) {
          const h = shifted(i);
          drawTile(ctx, h.tiles[p && within(p, h) ? 1 : 0], h.x, h.y);
        }
        const h = shifted(bar);
        drawTile(ctx, h.tiles[0], h.x, h.y);
        drawBar(ctx, h, value, 101);
      }
    }
    // The arrow rides on the box: Open Credits Display (285) or, once open, Close (286, tile 344).
    const arrow = hot(budget.open ? 286 : 285),
      ah = shifted(285);
    if (budget.open || (p && within(p, ah)))
      drawTile(ctx, arrow.tiles[p && within(p, ah) ? 1 : 0], ah.x, ah.y);
    text(
      ctx,
      String(Math.floor(state.credits)),
      L(0x1d0),
      L(0x1d2) + off,
      2,
      'right',
      TINTS[side][1],
    );
    ctx.restore();
    for (const i of [278, 285])
      hotspots.push({
        h: shifted(i),
        corner: true,
        text: tipOf(hot(budget.open && i === 285 ? 286 : i)),
      });
  }
  function budgetClick(p) {
    if (within(p, shifted(285))) {
      budget.open = !budget.open;
      budget.at = performance.now() / 1000;
      return { budget: null };
    }
    if (budget.y !== L(0x1da)) return null;
    for (const [key, , , , plus, minus, bar] of BUDGET) {
      if (within(p, shifted(plus))) return { budget: [key, 10] };
      if (within(p, shifted(minus))) return { budget: [key, -10] };
      const h = shifted(bar);
      if (within(p, h))
        return { budget: [key, null, Math.round(((p.x - h.x) * 100) / (h.w - 1) / 10) * 10] };
    }
    return null;
  }
  // Menu panel (0x5263b0): tile 0x64 then 0x64 + 1 every CONST 0x62 px down to 0x5e, at the
  // viewport's x (the console's margin).
  const menuShift = () => menu.top - L(0x2a);
  const menuHot = i => ({ ...hot(i), y: hot(i).y + menuShift() });
  const menuReady = () =>
    menu.page && menu.page === menu.next && menu.top === L(MENU_PAGES[menu.page].top);
  // The Menu / Close tab (HOT 175 / 259) rides on the menu panel.
  const menuTab = () => (menu.page ? menuHot(259) : hot(175));
  function stepMenu() {
    const now = performance.now() / 1000,
      rest = L(0x2a),
      speed = 120 * L(0xb4);
    menu.top ??= rest;
    const target = menu.page && menu.page === menu.next ? L(MENU_PAGES[menu.page].top) : rest,
      step = Math.min(Math.floor((now - menu.at) * speed), Math.abs(target - menu.top));
    // The unspent fraction of a pixel carries to the next frame, so the slide keeps an even pace.
    if (step > 0) {
      menu.top += Math.sign(target - menu.top) * step;
      menu.at += step / speed;
    } else if (menu.top === target) menu.at = now;
    if (menu.top === rest && menu.page !== menu.next) {
      menu.page = menu.next;
      menu.row = menu.first = 0;
      menu.confirm = false;
    }
  }
  function openPage(page) {
    menu.next = page;
    if (!menu.page) menu.page = page;
    menu.at = performance.now() / 1000;
  }
  const pageHots = page =>
    menu.confirm
      ? page.hots.flatMap(i => (i === page.confirm[0] ? page.confirm.slice(1) : [i]))
      : page.hots;
  function drawMenu(ctx, state) {
    stepMenu();
    if (menu.top >= L(0x2a)) return;
    const x0 = consoleBox().x;
    let y = menu.top;
    drawTile(ctx, L(0x64), x0, y);
    for (y += L(0x62); y < L(0x5e); y += L(0x62)) drawTile(ctx, L(0x64) + 1, x0, y);
    // The page's buttons slide with the panel, cut off at its bottom edge.
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, menu.top, L(0x60), y - menu.top);
    ctx.clip();
    const page = MENU_PAGES[menu.page],
      off = menuShift();
    if (page.list) {
      for (let k = 0; k < 3; k++) drawTile(ctx, L(0x6c) + k, L(0x68), L(0x6a) + off + k * L(0x62));
      state.saves.slice(menu.first, menu.first + LIST_ROWS).forEach((name, k) => {
        const h = menuHot(page.list + k);
        if (k === menu.row) drawTile(ctx, remap(430), h.x, h.y);
        text(ctx, name, h.x + 2, h.y + 3, 0, 'left', k === menu.row ? TINTS[side][2] : WHITE);
      });
      // Past five saves, the arrows (list + 5 / + 6) and the thumb on its track (list + 7), as
      // the laboratory lists draw them. ponytail: no thumb drag or held-arrow repeat here.
      if (state.saves.length > LIST_ROWS) {
        for (const i of [page.list + 5, page.list + 6]) {
          const h = menuHot(i);
          drawTile(ctx, h.tiles[menuReady() && pointer && within(pointer, h) ? 1 : 0], h.x, h.y);
        }
        const t = menuHot(page.list + 7);
        drawTile(ctx, L(0x270), t.x, t.y + thumbAt(menu.first, state.saves.length, t.h, L(0x276)));
      }
    }
    for (const [str, at] of page.titles ?? [])
      text(ctx, strings[str], L(at), L(at + 2) + off, 2, 'center', TINTS[side][0]);
    for (const i of pageHots(page)) {
      const h = menuHot(i),
        over = menuReady() && pointer && within(pointer, h),
        // Resolutions page (0x458620 cases 0x31–0x33): the applied one draws pressed.
        st = i === 226 + res ? 2 : over ? 1 : 0;
      if (page.list && i >= page.list && i < page.list + 5) continue;
      drawTile(ctx, h.tiles[st] ?? h.tiles[0], h.x, h.y);
      if (MENU_LABELS[i] !== undefined)
        text(
          ctx,
          strings[MENU_LABELS[i]],
          h.x + h.w / 2 + (st === 2 ? 1 : 0),
          h.y + ((h.h - sides[side].fonts[2].height) >> 1) + (st === 2 ? 1 : 0),
          2,
          'center',
          st === 3 ? GREY : TINTS[side][st ? 2 : 0],
        );
    }
    for (const [name, steps, , bar] of MENU_BARS)
      if (page.hots.includes(bar))
        drawBar(ctx, menuHot(bar), toStep(name, state.settings[name], steps), steps);
    ctx.restore();
  }
  function menuClick(p, state) {
    if (minimized || within(p, hot(173))) {
      if (minimized && !within(p, hot(174))) return null;
      minimized = !minimized;
      return { menuSound: true };
    }
    if (within(p, menuTab())) {
      openPage(menu.page ? 0 : 1);
      return { menuSound: true };
    }
    if (!menuReady()) return null;
    const page = MENU_PAGES[menu.page],
      count = state.saves.length;
    if (page.list && count > LIST_ROWS)
      for (const [i, dir] of [[page.list + 5, -1], [page.list + 6, 1]])
        if (within(p, menuHot(i))) {
          menu.first = Math.max(0, Math.min(count - LIST_ROWS, menu.first + dir));
          return { menuSound: true };
        }
    for (const i of pageHots(page)) {
      const h = menuHot(i);
      if (!within(p, h)) continue;
      if (page.list && i >= page.list && i < page.list + 5) {
        if (menu.first + i - page.list < count) menu.row = i - page.list;
        return { menuSound: true };
      }
      if (page.confirm?.includes(i)) {
        menu.confirm = i === page.confirm[0];
        if (i !== page.confirm[1]) return { menuSound: true };
        const save = menu.first + menu.row;
        menu.row = menu.first = 0;
        return { menuGame: 'deleteSave', save };
      }
      for (const [name, steps, minus, bar, plus] of MENU_BARS) {
        const k = toStep(name, state.settings[name], steps);
        if (i === minus) return { setting: [name, fromStep(name, Math.max(0, k - 1), steps)] };
        if (i === plus)
          return { setting: [name, fromStep(name, Math.min(steps - 1, k + 1), steps)] };
        if (i === bar)
          return {
            setting: [
              name,
              fromStep(name, Math.round(((p.x - h.x) * (steps - 1)) / (h.w - 1)), steps),
            ],
          };
      }
      // 0x459530 cases 0xe2–0xe5: a resolution button picks, Apply switches to the pick.
      if (i >= 226 && i <= 228) {
        menu.pick = i - 226;
        return { menuSound: true };
      }
      if (i === 229) {
        openPage(0);
        return { resolution: menu.pick ?? res };
      }
      const run = MENU_RUN[i];
      if (!run) return { menuSound: true };
      if ('page' in run) openPage(run.page);
      return run.game ? { menuGame: run.game, save: menu.first + menu.row } : { menuSound: true };
    }
    const box = consoleBox();
    return within(p, { x: box.x, y: menu.top, w: L(0x60), h: FRAME_H }) &&
      !opaque(1, p.x - box.x, p.y - box.y)
      ? {}
      : null;
  }
  // Message lines (0x429910 / 0x429ae0): up to four, the newest at CONST 0x180, older ones
  // CONST 0x18a higher; each fades in over 7 steps of 4 ticks, stays 480 ticks (1/120 s) and fades
  // out, through the white shade ramps (0x2200 + 0x200·step).
  function drawMessages(ctx, messages) {
    const now = performance.now() / 1000,
      step = 4 / 120,
      hold = 480 / 120,
      life = hold + 14 * step;
    while (messages.length && now - messages[0].at > life) messages.shift();
    messages
      .slice(-4)
      .reverse()
      .forEach((m, k) => {
        const age = now - m.at,
          shade =
            age < 7 * step
              ? 7 - Math.floor(age / step)
              : age > life - 7 * step
                ? Math.ceil((age - (life - 7 * step)) / step)
                : 0,
          v = Math.round((255 * (8 - Math.min(7, shade))) / 8);
        text(
          ctx,
          m.text,
          L(0x180),
          L(0x182) - k * L(0x18a),
          0,
          'left',
          m.text.startsWith('<') ? TINTS[side][2] : [v, v, v],
        );
      });
  }
  // Communication display (queue 0x431d00, slide 0x434420, draw 0x4338e0, clicks 0x434ea0): up to
  // 16 notices, shown one at a time in the MAPA_CEL box that drops from the top of the screen
  // by CONST 0xb4 px per 1/120 s to CONST 0x1fa, with sounds CONST 0x3b4 / 0x3b0. Shown, it
  // closes itself after 150 slow ticks (0x433770). Research/building notices (STRING 299/300,
  // HOT 353–356) and Espionage Completed (STRING 302, HOT 357/356).
  const commShift = () => comm.y - L(0x1f6) - top;
  const commHot = i => ({ ...hot(i), y: hot(i).y + commShift() });
  function closeComm() {
    if (comm.state !== 3) return;
    comm.state = 5;
    comm.at = performance.now() / 1000;
    sound(L(0x3b0));
  }
  function stepComm(sim) {
    if (comm.sim !== sim) Object.assign(comm, { sim, queue: [], state: 0 });
    for (const n of sim.notices?.splice(0) ?? []) {
      // The end screen keeps only the notice on show ahead of it (0x433290).
      if (n.end) comm.queue = [...(comm.state ? comm.queue.slice(0, 1) : []), n];
      else if (comm.queue.length < 16) comm.queue.push(n);
    }
    // Starting a research at the lab withdraws its notices (order 0x21 → 0x4335e0).
    comm.queue = comm.queue.filter(
      (n, k) => (k === 0 && comm.state) || !sim.entity(n.lab)?.researching,
    );
    // An event's notice stays for its own time (0x1852).
    if (
      comm.state === 3 &&
      (sim.entity(comm.queue[0].lab)?.researching ||
        sim.time - comm.shownAt >= (comm.queue[0].ticks ?? 150) / 5)
    )
      closeComm();
    const now = performance.now() / 1000;
    if (!comm.state && comm.queue.length) {
      Object.assign(comm, { state: 2, y: L(0x1f6), at: now });
      sound(L(0x3b4));
    }
    if (comm.state !== 2 && comm.state !== 5) return;
    const step = Math.floor((now - comm.at) * 120) * L(0xb4);
    if (step <= 0) return;
    comm.at = now;
    if (comm.state === 2) {
      comm.y = Math.min(L(0x1fa), comm.y + step);
      if (comm.y === L(0x1fa)) Object.assign(comm, { state: 3, shownAt: sim.time });
    } else {
      comm.y = Math.max(L(0x1f6), comm.y - step);
      if (comm.y === L(0x1f6)) {
        comm.state = 0;
        comm.queue.shift();
      }
    }
  }
  // Text width (0x1800): CONST 0x214 for research/building notices, 0x218 for espionage ones,
  // 0x21c for event notices and the end screen (0x432ea0, 0x433290).
  const commWidth = n => L(n.kind === 'espionage' ? 0x218 : n.kind === 'event' ? 0x21c : 0x214);
  // An event's notice (0x432ea0) has Close, or Yes and No when it names a second switch.
  const eventButtons = n => (n.no ? [358, 359] : [356]);
  // Buttons (0x1804): Accept, Always Accept, Zoom into Research Building, Close; espionage
  // notices only Zoom into Espionage Building (357) and Close.
  const commButtons = n =>
    n.kind === 'event' ? eventButtons(n) : n.kind === 'espionage' ? [357, 356] : [353, 354, 355, 356];
  // "The research \x03Name\x03 has been completed. I suggest that you research \x03Next\x03. The…"
  // (0x431280), wrapped into at most five lines of CONST 0x214 px (0x431a70); \x03 highlights.
  function commLines(sim, n) {
    if (n.lines) return n.lines;
    const raw =
      n.kind === 'event' ? n.text :
      n.kind === 'espionage' ? espionageNoticeText(strings, n) : researchNoticeText(strings, sim.researchInfo, n),
      lit = raw.replace(/\x03([^\x03]*)\x03/g, (_, m) =>
        [...m].map(c => (c === ' ' ? c : `\x01${c}`)).join(''),
      ),
      lines = [];
    for (const word of lit.split(/[ \n\t\r]+/).filter(Boolean)) {
      const line = lines.at(-1);
      if (line !== undefined && textWidth(line) + textWidth(' ') + textWidth(word) < commWidth(n))
        lines[lines.length - 1] = `${line} ${word}`;
      else if (lines.length < 5) lines.push(word);
      else break;
    }
    return (n.lines = lines);
  }
  // Every line but the last is justified (0x536710): the spare width is spread over the gaps,
  // carrying the fractions.
  function justify(ctx, line, x, y, width) {
    const words = line.split(' '),
      gap =
        (width + 1 - words.reduce((w, s) => w + textWidth(s), 0)) /
        Math.max(1, words.length - 1);
    let acc = 0;
    for (const word of words) {
      text(ctx, word, x, y);
      acc += gap;
      x += textWidth(word) + Math.trunc(acc);
      acc -= Math.trunc(acc);
    }
  }
  // Steal Information's report (0x434020), from 1½ lines under the text's first line: two
  // columns, the second at 9/16 of the text width. Each ally or neutral player is its Diplomacy
  // toggle tile (CONST 0x198, "on") at HOT 360 + k, with its name and status as the tooltip.
  function drawReport(ctx, r, lh, w, d) {
    const x0 = L(0x210),
      x1 = x0 + (w >> 1) + (w >> 4);
    let y = L(0x212) + d + lh + (lh >> 1);
    text(ctx, `${strings[336]} ${r.name}`, x0, y);
    text(ctx, `${strings[337]}${r.credits}`, x1, y);
    y += lh;
    text(ctx, `${strings[338]} ${r.air}/${r.ground}`, x0, y);
    text(ctx, `${strings[339]} ${r.buildings}/${r.towers}`, x1, y);
    y += lh;
    text(ctx, r.allies.length ? strings[340] : `${strings[340]} ${strings[341]}`, x0, y);
    r.allies.forEach((a, k) => {
      const h = commHot(360 + k);
      drawTile(ctx, L(0x198) + (a.color % 8) + (1 + a.faction * 2) * 8, h.x, h.y);
      if (comm.state === 3) hotspots.push({ h, text: `${a.name}\x02${strings[a.ally ? 344 : 345]}` });
    });
  }
  function drawComm(ctx, state) {
    stepComm(state.sim);
    if (!comm.state) return;
    const n = comm.queue[0],
      d = commShift(),
      lab = state.sim.entity(n.lab),
      robot = n.kind === 'espionage' ? n.robot : (lab ? state.sim.type(lab).faction : state.faction) === 1;
    sides[side].commBox.forEach((col, c) =>
      col.forEach((id, r) => drawTile(ctx, id, c * 48, comm.y - L(0x1fe) - top + r * 24)),
    );
    // Notice icon: CONST 0x228 − 0x34 + 0x35 (research/building) or 0x36 (espionage), robots
    // 0x13 further for the three advisers (0x4338e0). An event's picture 0x34 and up is that
    // tile, 1–0x33 the miniature of type picture − 1 in the player's colour (0x4b16d0), 0 the
    // viewer's emblem (CONST 0x380 through palette 0x181 in their colour, as the squad's: 0x4338e0).
    const picture = n.kind === 'event' ? n.picture : n.kind === 'espionage' ? 0x36 : 0x35,
      mini = picture > 0 && picture < 0x34 &&
        piece(`mini-${picture - 1}-${state.colorOf({ type: picture - 1, owner: state.sim.player })}`);
    if (picture >= 0x34)
      drawTile(ctx, L(0x228) - 0x34 + picture + (robot && picture <= 0x36 ? 0x13 : 0), L(0x220), L(0x222) + d);
    else if (mini) blit(ctx, mini, L(0x220), L(0x222) + d);
    else if (picture === 0) {
      const emblem = piece(`squad-${(state.sim.players[state.sim.player]?.color ?? 0) % 8}`);
      if (emblem) blit(ctx, emblem, L(0x220), L(0x222) + d);
    }
    text(
      ctx,
      n.kind === 'event' ? n.title :
        strings[n.kind === 'espionage' ? 302 : n.kind === 'building' ? 300 : n.kind === 'notice' ? 301 : 299],
      L(0x204),
      L(0x200) + d,
      2,
      'center',
    );
    const lines = commLines(state.sim, n),
      lh = sides[side].fonts[0].line;
    lines.forEach((line, k) =>
      k < lines.length - 1
        ? justify(ctx, line, L(0x210), L(0x212) + d + k * lh, commWidth(n))
        : text(ctx, line, L(0x210), L(0x212) + d + k * lh),
    );
    if (n.report) drawReport(ctx, n.report, lh, commWidth(n), d);
    for (const i of commButtons(n)) {
      const h = commHot(i),
        off = i < 355 && !n.suggest,
        st = off ? 3 : comm.state === 3 && pointer && within(pointer, h) ? 1 : 0;
      drawTile(ctx, h.tiles[st], h.x, h.y);
      // Accept / Always Accept take the laboratory's race variant of their icon.
      const icon = sides[side].symbols.commands[i] + (robot && (i === 354 || i === 355 || i === 357) ? 1 : 0);
      drawSprite(ctx, icon, h.x + 1, h.y + 1, tint(st));
      if (comm.state === 3) hotspots.push({ h, text: tipOf(h) });
    }
  }
  const inComm = p =>
    comm.state &&
    p.x >= 0 &&
    p.y < comm.y - L(0x1fe) - top + (sides[side].commBox[Math.floor(p.x / 48)]?.length ?? 0) * 24;
  function commClick(p) {
    if (!inComm(p)) return null;
    if (comm.state !== 3) return {};
    const n = comm.queue[0],
      i = commButtons(n).find(k => within(p, commHot(k)));
    if (!i || (i < 355 && !n.suggest)) return i ? null : {};
    closeComm();
    // 0x434ea0: Close turns the notice's first switch on, if any; Yes / No their own.
    if (n.end) return { notice: 'end' };
    if (n.kind === 'event') return { notice: 'switch', sw: i === 359 ? n.no : n.yes };
    return {
      notice: { 353: 'accept', 354: 'always', 355: 'zoom', 356: 'close', 357: 'zoom' }[i],
      lab: n.lab,
      suggest: n.suggest,
    };
  }
  // Event scoreboard (0x522a70 layout, 0x5231b0 draw): a box of CONST 0x364 px columns (at least
  // three; GRAPH_SPR sprites from CONST 0x360, checked against the original) at the map view's top-left, below the communication display while it is out. Font 2
  // title "title (mm:ss)" with the timer; then per player of the counter line (the player alone
  // unless offset by player) a colour tile (CONST 0x368 + colour + race · 8), the name and
  // "%5d text" of the counter. Counter 0 shows nothing.
  function drawScoreboard(ctx, sim) {
    const sb = sim.triggers?.scoreboard;
    if (!sb?.on || sim.players[sim.player]?.defeated) return;
    const timers = sim.triggers.timers,
      clock = t => (t < 0 ? '00:00' : `${String(Math.floor(t / 300)).padStart(2, '0')}:${String(Math.floor(t / 5) % 60).padStart(2, '0')}`),
      time = sb.timer ? clock(timers[sb.timer] ?? -1) : null,
      title = sb.title ? (time ? `${sb.title} (${time})` : sb.title) : time ? `(${time})` : null,
      who = !sb.counter ? [] : !sb.relative ? [sim.player] :
        sim.players.filter(q => sb.players?.[q.id] && !q.defeated).map(q => q.id),
      rows = who.map(q => ({
        q,
        name: sim.players[q]?.name ?? '',
        value: `${String(sim.triggers.counters[sb.counter + (sb.relative ? q : 0)] ?? 0).padStart(5)} ${sb.text ?? ''}`,
      })),
      names = Math.max(0, ...rows.map(r => textWidth(r.name))),
      wide = Math.max(
        title ? textWidth(title, 2) + 2 * L(0x374) : 0,
        rows.length ? textWidth(rows[0].value) + L(0x370) + 2 * (L(0x37c) + L(0x374)) + names : 0,
      ),
      cols = Math.max(3, Math.ceil(wide / L(0x364))),
      lines = (title ? 1 : 0) + rows.length;
    if (!lines) return;
    const y0 = (comm.state ? comm.y - L(0x1f6) : 0) - top,
      band = (k, y) => {
        for (let c = 0; c < cols; c++) drawSprite(ctx, sprite(0x360) + k + (c === 0 ? 0 : c === cols - 1 ? 2 : 1), c * L(0x364), y);
      };
    band(0, y0);
    for (let i = 0; i < lines; i++) band(3, y0 + L(0x378) + i * L(0x366));
    band(6, y0 + L(0x378) + lines * L(0x366));
    let y = y0 + L(0x378);
    if (title) {
      text(ctx, title, (cols * L(0x364)) >> 1, y, 2, 'center');
      y += L(0x366);
    }
    for (const r of rows) {
      const p = sim.players[r.q];
      drawSprite(ctx, sprite(0x368) + ((p?.color ?? 0) % 8) + (p?.faction ?? 0) * 8, L(0x374), y);
      const x = L(0x374) + L(0x370) + L(0x37c);
      text(ctx, r.name, x, y);
      text(ctx, r.value, x + names + L(0x37c), y);
      y += L(0x366);
    }
  }
  function drawFrameUnits(ctx, state) {
    buttons = layout(state);
    hotspots = [];
    drawCredits(ctx, state);
    ctx.translate(left, top);
    drawMessages(ctx, state.messages);
    drawComm(ctx, state);
    drawScoreboard(ctx, state.sim);
    // Minimize Interface (0x45bd80) hides the whole console; only Maximize (HOT 174) stays.
    if (minimized) {
      const h = hot(174);
      drawTile(ctx, h.tiles[hoverHot === 174 ? 1 : 0], h.x, h.y);
      hotspots.push({ h, text: tipOf(h) });
      buttons = [];
      const shown = tooltipNow(performance.now() / 1000);
      if (shown) drawTip(ctx, shown.h, shown.text);
      return;
    }
    const box = consoleBox();
    // The menu panel slides out from behind the console.
    drawMenu(ctx, state);
    drawGroup(ctx, 1, box.x, box.y);
    // HOT 171 shows the game time, alternating with "Pause" while paused (0x526d50 case 0xab);
    // Help "?" is HOT 172.
    const now = performance.now() / 1000;
    if (!state.paused) Object.assign(blink, { on: true, at: now });
    else if ((now - blink.at) * 120 > 60) Object.assign(blink, { on: !blink.on, at: now });
    for (const [i, label] of [
      [171, state.paused && blink.on ? strings[75] : state.clock],
      [172, strings[73]],
    ]) {
      const h = hot(i),
        s = hoverHot === i ? 1 : 0;
      drawTile(ctx, h.tiles[s], h.x, h.y);
      text(
        ctx,
        label,
        h.x + h.w / 2,
        h.y + ((h.h - sides[side].fonts[2].height) >> 1),
        2,
        'center',
        TINTS[side][s ? 2 : 0],
      );
      hotspots.push({ h, text: tipOf(h) });
    }
    // The Menu / Close tab (label at CONST 0x35c) rides on the menu panel; Minimize Interface
    // (HOT 173) stays below it with the menu up, as 0x45bd80 also hides an open menu.
    const tab = menuTab(),
      overTab = pointer && within(pointer, tab);
    drawTile(ctx, tab.tiles[overTab ? 1 : 0], tab.x, tab.y);
    hotspots.push({ h: tab, text: tipOf(tab) });
    text(
      ctx,
      strings[menu.page ? 39 : 38],
      tab.x + L(0x35c),
      tab.y + L(0x35e),
      0,
      'center',
      TINTS[side][overTab ? 2 : 0],
    );
    const h173 = hot(173);
    drawTile(ctx, h173.tiles[hoverHot === 173 ? 1 : 0], h173.x, h173.y);
    hotspots.push({ h: h173, text: tipOf(h173) });
    // Minimap window (0x426cc0): CONST +0 x, y, +4 width, +8 height (128×96 at 640×480).
    if (state.minimap) ctx.drawImage(state.minimap, L(0), L(2), L(4), L(8));
    // Mode buttons (HOT 13–16, F9–F12): tiles [none, hover, pressed, disabled]; F9 by default.
    const mode = state.mode ?? 'info';
    MODES.forEach((m, k) => {
      const h = hot(13 + k);
      drawTile(ctx, h.tiles[m === 'diplomacy' && !diplomacyOpen(state.sim) ? 3 : mode === m ? 2 : hoverHot === h.i ? 1 : 0], h.x, h.y);
      hotspots.push({ h, text: tipOf(h) });
    });
    if (mode === 'info') drawSelection(ctx, state);
    else if (mode === 'paths') drawPaths(ctx, state);
    else drawMode(ctx, state);
    for (const b of buttons) {
      if (b.bar) {
        // Advanced Options bars (0x4c0e00): label and value above, lit up to value / max.
        // Both values print "%d%%"; a disabled help bar draws grey (0x4c07e0).
        const [value, max, label, at] = b.bar;
        text(ctx, strings[label], L(at), L(at + 2));
        text(ctx, `${value}%`, L(at + 4), L(at + 6), 0, 'right');
        drawBar(ctx, b.h, value, max, { capped: true, grey: b.disabled });
        continue;
      }
      if (b.label !== undefined) {
        if (b.h.tiles[0] >= 0) {
          drawTile(ctx, b.h.tiles[hover === b ? 1 : 0], b.h.x, b.h.y);
          text(ctx, b.label, b.h.x + b.h.w / 2, b.h.y + 5, 0, 'center');
        } else
          text(ctx, b.label, b.h.x + 2, b.h.y + 2, 0, 'left', hover === b ? TINTS[side][1] : WHITE);
        continue;
      }
      if (b.drawn) continue;
      const active = b.active || (state.action && b.run.order === state.action),
        s = b.disabled ? 3 : active ? 2 : hover === b ? 1 : 0;
      drawTile(ctx, b.h.tiles[s], b.h.x, b.h.y);
      if (b.icon !== undefined && b.icon !== null)
        drawSprite(
          ctx,
          b.icon,
          b.h.x + 1,
          b.h.y + 1,
          tint(s !== 3 && (b.current || ALWAYS_ACTIVE.has(b.h.i)) ? 2 : s),
        );
    }
    const shown = tooltipNow(performance.now() / 1000);
    if (shown)
      drawTip(
        ctx,
        shown.corner
          ? { ...shown.h, x: shown.h.x + width / scale - FRAME_W - left, y: shown.h.y - top }
          : shown.h,
        shown.text,
      );
  }
  // Hover tracking for the tooltip: the same hotspot for TIP_DELAY shows it; it lingers TIP_LINGER
  // after the pointer leaves, and moving straight to another hotspot swaps it at once.
  function tooltipNow(now) {
    const target = hover
      ? { h: hover.h, text: hover.tip ?? tipOf(hover.h, hover.active, hover.cost) }
      : hotspots.find(
          s =>
            pointer &&
            within(
              s.corner ? corner((pointer.x + left) * scale, (pointer.y + top) * scale) : pointer,
              s.h,
            ),
        );
    if (target?.text) {
      if (tip.hot !== target.h.i) {
        tip = {
          hot: target.h.i,
          since: tip.shown ? now - TIP_DELAY : now,
          shown: tip.shown,
          left: 0,
        };
      }
      tip.shown = now - tip.since >= TIP_DELAY;
      tip.last = target;
      tip.left = now;
      return tip.shown ? target : null;
    }
    if (tip.shown && now - tip.left < TIP_LINGER) return tip.last;
    tip = { hot: null, since: now, shown: false, left: 0 };
    return null;
  }
  // Returns true when the point belongs to the HUD (so the map ignores it).
  function inside(x, y) {
    const p = toFrame(x, y),
      box = consoleBox(),
      bx = x / scale - (width / scale - boxWidth()),
      by = budget.y ?? L(0x1d6),
      inCredits =
        within(corner(x, y), shifted(285)) ||
        (by === L(0x1d6) ? opaque(4, bx, y / scale) : opaque(3, bx, y / scale - by + L(0x1da)));
    if (inComm(p)) return true;
    if (minimized) return within(p, hot(174)) || inCredits;
    // The minimap window is a hole in the console art.
    if (opaque(1, p.x - box.x, p.y - box.y) || inMinimap(p) || within(p, menuTab())) return true;
    if (within(p, hot(173))) return true;
    if (menu.top < L(0x2a) && p.y >= menu.top && p.x >= box.x && p.x < box.x + L(0x60)) return true;
    return inCredits;
  }
  const inMinimap = p => within(p, { x: L(0), y: L(2), w: L(4), h: L(8) });
  function at(x, y) {
    const p = toFrame(x, y);
    return buttons.find(b => within(p, b.h)) || null;
  }
  function move(x, y) {
    pointer = toFrame(x, y);
    hover = at(x, y);
    if (listing.held && listing.held.i === listing.base + 7) dragThumb(pointer.y);
    hoverHot =
      (minimized ? [174] : [13, 14, 15, 16, 171, 172, 173, 175, 260, 261, 262, 263, 264, 335, 336, 337, 338, 339, 340]).find(i =>
        within(pointer, hot(i)),
      ) ?? null;
  }
  function click(x, y, state) {
    const budgetRun = budgetClick(corner(x, y));
    if (budgetRun) return budgetRun;
    const p = toFrame(x, y),
      commRun = commClick(p);
    if (commRun) return commRun;
    const menuRun = state && menuClick(p, state);
    if (menuRun) return menuRun;
    const mode = MODES.findIndex((_, k) => within(p, hot(13 + k)));
    if (mode !== -1) return MODES[mode] === 'diplomacy' && state && !diplomacyOpen(state.sim) ? {} : { mode: MODES[mode] };
    if (state?.mode === 'messages') {
      const chatRun = chatClick(p, state);
      if (chatRun) return chatRun;
    }
    if (state?.mode === 'diplomacy') {
      const dipRun = diplomacyClick(p, state);
      if (dipRun) return dipRun;
    }
    if (within(p, hot(171))) return { pause: true };
    if (inMinimap(p)) return { minimap: { x: p.x - L(0), y: p.y - L(2) } };
    const b = at(x, y);
    if (b?.bar && !b.disabled) {
      // 0x4c07e0 cases 0x158 / 0x15b: the click position sets the value in steps of 5 / 25.
      const pct = Math.floor(((p.x - b.h.x) * 100) / (b.h.w - 1));
      return {
        option: [
          b.run.option[0],
          null,
          b.h.i === 344
            ? pct + 2 - ((pct + 2) % 5)
            : Math.min(200, pct * 2 + 12 - ((pct * 2 + 12) % 25)),
        ],
      };
    }
    if (b?.run.listScroll) {
      const now = performance.now() / 1000;
      pointer = p;
      listing.held = { i: b.h.i, at: now };
      holdList(now);
      return { menuSound: true };
    }
    if (b?.run.listThumb) {
      listing.held = { i: listing.base + 7 };
      dragThumb(p.y);
      return { menuSound: true };
    }
    return b && !b.disabled ? (b.run.order ? { ...b.run, hot: b.h.i } : b.run) : null;
  }
  function key(k) {
    const b = buttons.find(
      b => b.h.hotkey?.toLowerCase() === k.toLowerCase() && b.h.hotkey.length === 1,
    );
    return b && !b.disabled ? (b.run.order ? { ...b.run, hot: b.h.i } : b.run) : null;
  }
  const toggleMenu = () => openPage(menu.page ? 0 : 1);
  const minimize = on => (minimized = on);
  // The minimap pixel under a screen point, for right-click orders.
  const minimapAt = (x, y) => {
    const p = toFrame(x, y);
    return !minimized && inMinimap(p) ? { x: p.x - L(0), y: p.y - L(2) } : null;
  };
  const minimapSize = () => ({ w: L(4), h: L(8) });
  return {
    init,
    preload,
    draw,
    resize,
    inside,
    move,
    click,
    release,
    key,
    type,
    log: (line, clock, sim) => (chatOf(sim), chatAdd(line, clock)),
    toggleMenu,
    minimize,
    minimapAt,
    minimapSize,
    setResolution,
    constant: L,
    routeLabel,
    cursor,
    cursorCss,
    edgeAt,
    string: i => strings[i],
  };
}
