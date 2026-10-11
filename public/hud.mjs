// Original in-game interface, drawn from GRAPH_INT tiles/sprites with the
// HOT (hotspots), SIMBOLO (icons) and FONT layouts (tools/interface-images.mjs).
const FRAME_W = 640,
  FRAME_H = 480;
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
  60: { unload: true },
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
  104: { unload: true },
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
  140: { menu: 'spy:0' },
  141: { order: 'spy:1' },
  142: { menu: 'spy:2' },
  143: { menu: 'spy:3' },
  144: { order: 'spy:4' },
  145: { spy: 5, target: null },
  146: { menu: 'spy:0' },
  147: { order: 'spy:1' },
  148: { menu: 'spy:2' },
  149: { menu: 'spy:3' },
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
// Charges a button waits for (full energy, a bomb, a missile, a copy).
function ready(sim, id, own, on) {
  const e = own[0],
    full = u => sim.energy(u) >= sim.energyMax(u);
  if (TOGGLES[id] !== undefined && id !== 109)
    return (
      on ||
      own.some(u => (id === 106 ? (u.energy ?? 0) >= sim.type(u).ability.max * 65536 : full(u)))
    );
  if ([52, 55, 99, 100].includes(id)) return own.some(full);
  if (id === 93) return own.some(u => sim.energy(u) >= 200);
  if (id === 49) return own.some(u => sim.bombCharge(u) >= 100);
  if (id === 64) return (e.icbmCharge ?? 0) >= 100 * 65536;
  if (id === 112) return (e.hologramCharge ?? 0) >= 100 * 65536;
  if (id === 113) return (e.cloneCharge ?? 0) >= 100 * 65536;
  if (id === 145 || id === 151) return !!sim.enemyIcbm(sim.player);
  if (id === 60 || id === 104) return !!e.passengers?.length;
  return true;
}
// Builder / Morpher menus (help 20–21, 66–67).
export const BUILDING_GROUPS = {
  basic: [12, 13, 14, 18, 19, 20, 21, 36, 37, 38, 42, 43, 44, 45, 46],
  resource: [15, 16, 17, 22, 23, 24, 39, 40, 41, 47, 48],
};

// Laboratory research menus (HOT 432–440): records grouped by their first listed type.
const AIRCRAFT = new Set([8, 9, 10, 11, 32, 33, 34, 35]),
  ADVANCED_VEHICLES = new Set([28, 29, 30, 34, 35]);
function researchGroup(r) {
  const t = r.types[0];
  if (BUILDING_GROUPS.resource.includes(t)) return 'resource';
  if (BUILDING_GROUPS.basic.includes(t)) return 'basic';
  if (r.faction === 1) return ADVANCED_VEHICLES.has(t) ? 'advanced' : 'vehicles';
  return AIRCRAFT.has(t) ? 'aircraft' : 'vehicles';
}
const RESEARCH_MENUS = {
  hum: { 432: 'basic', 433: 'resource', 434: 'vehicles', 435: 'aircraft' },
  rob: { 436: 'basic', 437: 'resource', 438: 'vehicles', 439: 'advanced' },
};
const LIST_ROWS = 4;
export const MODES = ['info', 'paths', 'messages', 'diplomacy'];

export function createHud({ manifest, load, researchButtons = {} }) {
  const sides = {};
  let side = 'hum',
    scale = 1,
    left = 0,
    top = 0,
    width = 0,
    height = 0,
    hover = null,
    modeHover = -1,
    buttons = [],
    tooltip = '';
  const groupsOf = s => manifest.interfaces[`GRAPH_INT_${s.toUpperCase()}_640`].groups;
  async function init() {
    for (const s of ['hum', 'rob'])
      sides[s] = await (await fetch(`/assets/interface/hud-${s}.json`)).json();
  }
  const img = (s, kind, id) => load(`/assets/interface/graph_int_${s}_640-${kind}${id}.png`);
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
    const t = tile(id);
    if (!t) return;
    const im = img(side, '', t.g.id);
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
    const im = img(side, '', id);
    if (im.complete && im.naturalWidth) ctx.drawImage(im, x, y);
  }
  function drawSprite(ctx, id, x, y, tint) {
    const im = img(side, 'sprite-', id);
    if (!im.complete || !im.naturalWidth) return null;
    if (!tint) {
      ctx.drawImage(im, x, y);
      return im;
    }
    const key = id + tint,
      c = tinted.get(key) || document.createElement('canvas');
    if (!tinted.has(key)) {
      c.width = im.width;
      c.height = im.height;
      const g = c.getContext('2d');
      g.drawImage(im, 0, 0);
      g.globalCompositeOperation = 'multiply';
      g.fillStyle = tint;
      g.fillRect(0, 0, c.width, c.height);
      g.globalCompositeOperation = 'destination-in';
      g.drawImage(im, 0, 0);
      tinted.set(key, c);
    }
    ctx.drawImage(c, x, y);
    return im;
  }
  const tinted = new Map();
  function text(ctx, str, x, y, font = 0, align = 'left') {
    const f = sides[side].fonts[font];
    let w = 0;
    for (const ch of str) {
      const c = ch.charCodeAt(0) - 32;
      w += (f.widths[c] ?? 4) + 1;
    }
    let cx = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
    for (const ch of str) {
      const c = ch.charCodeAt(0) - 32;
      if (c > 0 && c < 224) drawSprite(ctx, f.first + c, Math.round(cx), y);
      cx += (f.widths[c] ?? 4) + 1;
    }
  }
  const hot = i => sides[side].hotspots[i];
  const modeAt = p =>
    MODES.findIndex((_, k) => {
      const h = hot(13 + k);
      return p.x >= h.x && p.x < h.x + h.w && p.y >= h.y && p.y < h.y + h.h;
    });
  // Several HOT records share a name (one per factory layout); take the first whose slot is free.
  const byName = (name, taken = new Set()) =>
    sides[side].hotspots.find(
      h => h.text === name && h.tiles[0] === 258 && !taken.has(h.x + ',' + h.y),
    );
  const tint = () => (side === 'rob' ? '#3cc4d4' : '#eeaa18'); // sampled from original screenshots
  // Buttons for the current selection: [{hot, run, icon}] in original positions.
  function layout(state) {
    const { sim, selected, menu } = state,
      own = selected.map(id => sim.entity(id)).filter(e => e?.owner === sim.player),
      e = own[0];
    if (!e || state.exploring) return [];
    const t = sim.type(e),
      list = [],
      add = (h, run, icon, extra = {}) => {
        if (h) list.push({ h, run, icon: icon ?? sides[side].symbols.commands[h.i], ...extra });
      },
      // Research gate (RESEARCH_BUTTON, 0x5061a0 / 0x506150): hidden when a required research
      // is unavailable in this game, disabled until every one is researched.
      gate = id => {
        const ids = researchButtons[id] ?? [];
        if (sim.researchInfo && ids.some(r => !sim.researchInfo.get(r)?.available)) return null;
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
      add(hot(343), { option: ['retreat', -5] }, null, { label: '-' });
      add(hot(344), {}, null, { label: `Retreat ${o.retreat}%` });
      add(hot(342), { option: ['retreat', 5] }, null, { label: '+' });
      add(hot(346), { option: ['help', -25] }, null, { label: '-' });
      add(hot(347), {}, null, { label: `Help ${o.help}` });
      add(hot(345), { option: ['help', 25] }, null, { label: '+' });
      // Holograms have no automatic special ability (0x15c removed).
      if (!own.every(u => u.hologram))
        add(hot(348), { option: ['auto'] }, undefined, { active: o.auto });
      add(hot(349), { order: 'retreatPoint' }, undefined, { active: !!o.point });
      add(hot(350), { applyOptions: true });
      add(hot(351), { menu: null });
      return list;
    }
    if (menu === 'basic' || menu === 'resource') {
      // Build pages 2 and 3 of the Builder / Morpher.
      for (const id of t.buttons?.[menu === 'basic' ? 2 : 3] ?? []) {
        if (id === 158) {
          add(hot(id), { menu: null });
          continue;
        }
        const g = gate(id),
          type = [...sim.types.values()].find(k => k.name === hot(id).text)?.id;
        if (g && type !== undefined) add(hot(id), { build: type }, undefined, g);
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
      if (menu?.startsWith('spy:')) {
        // The player a mission targets (HOT 159…).
        const mission = Number(menu.slice(4));
        sim.players.forEach((p, k) => {
          if (k === sim.player || p.defeated) return;
          add({ ...hot(159), i: 159, x: hot(159).x + k * 23 }, { spy: mission, target: k }, null, {
            label: String(k + 1),
            tip: `${p.name || `Player ${k + 1}`}: ${sim.missionChance(sim.player, mission, k)}%`,
          });
        });
        add(hot(155), { menu: null });
        return list;
      }
      if (e.spy) {
        add(hot(154), { cancelSpy: true });
        return list;
      }
    }
    if ([19, 44].includes(e.type) && e.progress >= 1 && sim.researchInfo) {
      // Laboratories only (0x50ae90): research lists, Auto-Research, and on the Tech Center
      // Self-Repair / Demolish.
      const options = sim.researchOptions(e);
      if (menu?.startsWith('research')) {
        const group = menu.slice(9),
          items = options.filter(
            r => sim.researchable(sim.player, r.id) && (!group || researchGroup(r) === group),
          ),
          first = Math.min(state.scroll, Math.max(0, items.length - LIST_ROWS));
        items.slice(first, first + LIST_ROWS).forEach((r, k) =>
          add(hot(320 + k), { research: r.id }, null, {
            label: `${r.name} (${r.cost})`,
            // ponytail: the help line is one row wide, so long descriptions are cut.
            tip: r.description.length > 72 ? `${r.description.slice(0, 69)}...` : r.description,
          }),
        );
        if (first > 0) add(hot(324), { scroll: -1 }, null);
        if (first + LIST_ROWS < items.length) add(hot(325), { scroll: 1 }, null);
        add(hot(495), { menu: null });
        return list;
      }
      for (const [i, group] of Object.entries(RESEARCH_MENUS[side]))
        add(hot(Number(i)), { menu: `research:${group}` });
      add(hot(440), { menu: 'research:' });
      add(hot(491), { autoResearch: true }, undefined, { active: e.autoResearch });
      if (e.researching) add(hot(327), { stopResearch: true });
      if (e.type === 44) {
        add(hot(e.selfRepair ? 110 : 109), { selfRepair: true }, undefined, {
          active: e.selfRepair,
        });
        add(hot(111), { demolish: true });
      }
      return list;
    }
    // Page 0: the type's INFOTIPO list, intersected over a mixed selection (0x43a000).
    for (const id of panelIds(sim, own)) {
      const on = TOGGLES[id],
        flag = on !== undefined && toggled(id, own),
        shown = flag ? on : id,
        made = (state.factory(e) || []).find(k => sim.types.get(k).name === hot(id)?.text),
        run = made !== undefined ? { produce: made } : COMMANDS[id],
        g = gate(shown);
      if (!run || !g || !hot(shown)) continue;
      add(hot(shown), run, undefined, {
        active: flag,
        disabled: g.disabled || !ready(sim, id, own, flag),
      });
    }
    return list;
  }
  // Information (F9), Messages (F11) and Diplomacy (F12) panels in the console's centre.
  function drawMode(ctx, state) {
    const { sim } = state,
      p = sim.players[sim.player],
      lines = [];
    if (state.mode === 'info') {
      const own = sim.owned();
      lines.push(
        'Information',
        `Credits ${Math.floor(p.credits)}   Energy ${p.energy} / ${p.demand}`,
        `Units ${own.filter(e => !state.isBuilding(e)).length}   Buildings ${own.filter(e => state.isBuilding(e)).length}`,
        `Researches ${p.research?.length ?? 0}   Maintenance ${p.maintenance ?? 100}%`,
      );
    } else if (state.mode === 'messages') {
      lines.push('Messages', ...sim.events.slice(-5).map(m => m.text.slice(0, 48)));
    } else if (state.mode === 'diplomacy') {
      lines.push('Diplomacy');
      for (const o of sim.players)
        lines.push(
          `${o.name || `Player ${o.id + 1}`}  ${o.id === sim.player ? 'You' : o.defeated ? 'Eliminated' : 'Enemy'}`,
        );
    }
    lines.forEach((line, k) =>
      text(ctx, line, k ? 280 : 401, 366 + k * 16, 0, k ? 'left' : 'center'),
    );
  }
  function resize(w, h) {
    width = w;
    height = h;
    scale = Math.min(w / FRAME_W, h / FRAME_H);
    left = Math.round((w / scale - FRAME_W) / 2);
    top = Math.round(h / scale - FRAME_H);
  }
  const toFrame = (x, y) => ({ x: x / scale - left, y: y / scale - top });
  function draw(ctx, state) {
    side = state.faction === 1 ? 'rob' : 'hum';
    if (!sides[side]) return;
    buttons = layout(state);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.scale(scale, scale);
    // Credits box (group 4) anchored to the screen's top-right corner.
    const right = width / scale;
    drawGroup(ctx, 4, right - 192, 0);
    text(ctx, Math.floor(state.credits).toLocaleString('en-US'), right - 14, 7, 0, 'right');
    ctx.translate(left, top);
    drawGroup(ctx, 1, 8, 312);
    // Minimize Interface (HOT 173, tile 265) and the Open Menu plate (HOT 175, tile 269).
    drawTile(ctx, 265, 8, 314);
    drawTile(ctx, 269, 34, 314);
    text(ctx, 'Menu', 58, 316, 0, 'center');
    // Minimap window: console-local (12,60), 128×96.
    if (state.minimap) ctx.drawImage(state.minimap, 20, 372, 128, 96);
    const v = state.view;
    if (v) {
      ctx.strokeStyle = '#f2edbd';
      ctx.lineWidth = 1 / scale;
      ctx.strokeRect(20 + v.x * 128, 372 + v.y * 96, v.w * 128, v.h * 96);
    }
    text(ctx, state.clock, 28, 348);
    // Mode buttons (HOT 13–16, F9–F12): tiles are [background, normal, pressed, disabled].
    MODES.forEach((mode, k) => {
      const h = hot(13 + k);
      drawTile(ctx, h.tiles[state.mode === mode || modeHover === k ? 2 : 1], h.x, h.y);
    });
    // Selection panel, or the Information / Messages / Diplomacy display.
    const e = state.selected.map(id => state.sim.entity(id)).find(Boolean);
    if (state.mode && state.mode !== 'paths') drawMode(ctx, state);
    else if (e) {
      const t = state.sim.type(e);
      text(
        ctx,
        state.selected.length > 1 ? `${state.selected.length} units` : t.name,
        290,
        366,
        0,
        'center',
      );
      // Miniature: the SIMBOLO type icon in the owner's team palette (extracted as mini-*.png).
      const mini = load(`/assets/interface/mini-${side}-${e.type}-${state.colorOf(e)}.png`);
      if (mini.complete && mini.naturalWidth)
        ctx.drawImage(mini, 186 + Math.round((60 - mini.width) / 2), 376);
      text(ctx, `${Math.ceil(e.hp)}/${e.maxHp}`, 216, 440, 0, 'center');
      if (!state.isBuilding(e)) text(ctx, `Maintenance ${e.maint ?? 100}%`, 186, 452);
      if (state.sim.ability?.(e)) {
        ctx.fillStyle = '#1a2a40';
        ctx.fillRect(186, 446, 60, 3);
        ctx.fillStyle = '#5aa0f0';
        ctx.fillRect(186, 446, (60 * state.sim.energy(e)) / state.sim.energyMax(e), 3);
      }
      if (e.progress < 1) text(ctx, `${Math.floor(e.progress * 100)}%`, 290, 426, 0, 'center');
      if (e.spy) {
        const left = 100 - Math.floor(e.spy.progress / 256);
        text(ctx, `Espionage Time Remaining ${left}%`, 290, 382, 0, 'center');
      }
      if (e.type === 46) text(ctx, `Viruses Available ${e.viruses ?? 0}`, 290, 394, 0, 'center');
      if (e.researching) {
        const r = state.sim.researchInfo.get(e.researching.id),
          done = state.sim.researchPaid(e.owner, r.id) / r.cost;
        text(ctx, `${r.name} ${Math.floor(done * 100)}%`, 290, 382, 0, 'center');
        ctx.fillStyle = '#58c048';
        ctx.fillRect(250, 396, 80 * done, 2);
      }
      e.passengers?.forEach((id, k) => {
        const u = state.sim.entities.find(c => c.id === id),
          ic = u && sides[side].symbols.commands[byName(state.sim.types.get(u.type).name)?.i];
        if (ic !== undefined)
          drawSprite(ctx, ic, 284 + (k % 4) * 28, 380 + Math.floor(k / 4) * 28, tint());
      });
      e.queue?.forEach((q, k) => {
        const ic = sides[side].symbols.commands[byName(state.sim.types.get(q.type).name)?.i];
        if (ic !== undefined)
          drawSprite(ctx, ic, 284 + (k % 4) * 28, 380 + Math.floor(k / 4) * 28, tint());
        if (k === 0) {
          ctx.fillStyle = '#58c048';
          ctx.fillRect(284, 408, 26 * q.progress, 2);
        }
      });
    }
    for (const b of buttons) {
      if (b.label !== undefined) {
        if (hover === b) {
          ctx.fillStyle = '#ffffff22';
          ctx.fillRect(b.h.x, b.h.y, b.h.w, b.h.h);
        }
        if (b.h.tiles[0] >= 0) {
          drawTile(ctx, b.h.tiles[hover === b ? 1 : 0], b.h.x, b.h.y);
          text(ctx, b.label, b.h.x + b.h.w / 2, b.h.y + 5, 0, 'center');
        } else text(ctx, b.label, b.h.x + 2, b.h.y + 2);
        continue;
      }
      const active = b.active || (state.action && b.run.order === state.action),
        id = b.h.tiles[b.disabled ? 3 : active ? 2 : hover === b ? 1 : 0];
      drawTile(ctx, id, b.h.x, b.h.y);
      if (b.icon === undefined || b.icon === null) continue;
      const im = img(side, 'sprite-', b.icon);
      if (im.complete)
        drawSprite(
          ctx,
          b.icon,
          b.h.x + Math.round((b.h.w - im.width) / 2),
          b.h.y + Math.round((b.h.h - im.height) / 2),
          tint(),
        );
    }
    if (tooltip) text(ctx, tooltip, 290, 466, 0, 'center');
    ctx.restore();
  }
  // Returns true when the point belongs to the HUD (so the map ignores it).
  function inside(x, y) {
    const p = toFrame(x, y),
      r = width / scale - left;
    if (p.y >= 312 && p.x >= 8 && p.x < 632) return true;
    if (p.y >= 296 && p.y < 312 && p.x >= 8 && p.x < 80) return true;
    return x / scale >= width / scale - 192 && y / scale < 24;
  }
  function at(x, y) {
    const p = toFrame(x, y);
    return (
      buttons.find(
        b => p.x >= b.h.x && p.x < b.h.x + b.h.w && p.y >= b.h.y && p.y < b.h.y + b.h.h,
      ) || null
    );
  }
  function move(x, y) {
    modeHover = modeAt(toFrame(x, y));
    hover = at(x, y);
    tooltip = hover?.tip ?? hover?.h.text ?? '';
  }
  function click(x, y) {
    const p = toFrame(x, y);
    const mode = modeAt(p);
    if (mode !== -1) return { mode: MODES[mode] };
    if (p.y >= 314 && p.y < 332 && p.x >= 8 && p.x < 86) return { menuTab: true };
    if (p.x >= 20 && p.x < 148 && p.y >= 372 && p.y < 468)
      return { minimap: { x: (p.x - 20) / 128, y: (p.y - 372) / 96 } };
    const b = at(x, y);
    return b && !b.disabled ? b.run : null;
  }
  function key(k) {
    const b = buttons.find(
      b => b.h.hotkey?.toLowerCase() === k.toLowerCase() && b.h.hotkey.length === 1,
    );
    return b && !b.disabled ? b.run : null;
  }
  return { init, draw, resize, inside, move, click, key };
}
