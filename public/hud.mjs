// Original in-game interface, drawn from GRAPH_INT tiles/sprites with the
// HOT (hotspots), SIMBOLO (icons) and FONT layouts (tools/interface-images.mjs).
const FRAME_W = 640,
  FRAME_H = 480;
const ORDERS = {
  17: 'move',
  18: 'stop',
  19: 'hold',
  20: 'attackMove',
  21: 'patrol',
  29: 'repair',
  47: 'gather',
  101: 'gather',
};
const CATEGORY = { 31: 'basic', 32: 'resource', 77: 'basic', 78: 'resource' };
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

export function createHud({ manifest, load }) {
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
      taken = new Set(),
      add = (h, run, icon, extra = {}) => {
        if (h) {
          taken.add(h.x + ',' + h.y);
          list.push({ h, run, icon: icon ?? sides[side].symbols.commands[h.i], ...extra });
        }
      },
      // Native button gate (RESEARCH_BUTTON): locked types show a disabled button.
      locked = type => !sim.unlocked(sim.player, type);
    if (menu && state.buildList(e)) {
      for (const type of state.buildList(e).filter(id => BUILDING_GROUPS[menu].includes(id)))
        add(byName(sim.types.get(type).name, taken), { build: type }, undefined, {
          disabled: locked(type),
        });
      return list;
    }
    if (state.factory(e)) {
      for (const type of state.factory(e))
        add(byName(sim.types.get(type).name, taken), { produce: type }, undefined, {
          disabled: locked(type),
        });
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
      return list;
    }
    if ([21, 46].includes(e.type) && sim.intelInfo && e.progress >= 1) {
      // Intelligence (HOT 140–145 human spies, 146–151 robot viruses; players 159…).
      const first = side === 'rob' ? 146 : 140;
      if (menu?.startsWith('spy:')) {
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
      if (e.spy) add(hot(154), { cancelSpy: true });
      else
        for (let m = 0; m < 5; m++)
          add(hot(first + m), [1, 4].includes(m) ? { order: `spy:${m}` } : { menu: `spy:${m}` });
      // Disarm (145) / Redirect (151) ICBM while an enemy missile flies.
      if (!e.spy && sim.enemyIcbm(sim.player))
        add(hot(first + 5), side === 'rob' ? { order: 'spy:5' } : { spy: 5, target: null });
      if (e.type === 46 && !e.spy) add(hot(152), { createVirus: true });
      add({ ...hot(440), x: 482, y: 400 }, { menu: 'research:' });
      add(hot(491), { autoResearch: true }, undefined, { active: e.autoResearch });
      return list;
    }
    // Control Center: Hologram (112) / Clone (113).
    if (e.type === 36 && e.progress >= 1) {
      if (sim.researched(sim.player, 105))
        add(hot(112), { order: 'hologram' }, undefined, {
          disabled: (e.hologramCharge ?? 0) < 100 * 65536,
        });
      if (sim.researched(sim.player, 106))
        add(hot(113), { order: 'clone' }, undefined, {
          disabled: (e.cloneCharge ?? 0) < 100 * 65536,
        });
    }
    // Headquarters: ICBM (HOT 61).
    if (e.type === 12 && e.progress >= 1 && sim.researched(sim.player, 26))
      add(hot(61), { order: 'icbm' }, undefined, { disabled: (e.icbmCharge ?? 0) < 100 * 65536 });
    // Recycle Facility: Repair Unit / Recycle Unit (HOT 125–126).
    if (e.type === 45 && e.progress >= 1) {
      add(hot(125), { order: 'repairUnit' });
      add(hot(126), { order: 'recycle' });
    }
    const options = sim.researchOptions(e);
    if (options.length) {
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
      if ([19, 44].includes(e.type))
        for (const [i, group] of Object.entries(RESEARCH_MENUS[side]))
          add(hot(Number(i)), { menu: `research:${group}` });
      add(hot(440), { menu: 'research:' });
      add(hot(491), { autoResearch: true }, undefined, { active: e.autoResearch });
      if (e.researching) add(hot(327), { stopResearch: true });
      return list;
    }
    if (state.isBuilding(e)) {
      // Demolish (HOT 111); robot buildings repair themselves (HOT 109 on / 110 off).
      if (e.progress >= 1 && sim.type(e).faction === 1)
        add(hot(e.selfRepair ? 110 : 109), { selfRepair: true });
      add(hot(111), { demolish: true });
      return list;
    }
    // Toggled abilities (0x4db5e0): Nitro, Invulnerability, Stealth, Quad Damage, Amplifier,
    // Fast Repetition; usable with a full meter.
    // Freeze Devices (HOT 50 on the robot console) for Morphers.
    if (e.type === 25 && sim.researched(sim.player, 107)) add(hot(50), { order: 'freezeDevices' });
    // Corrosive Gas (HOT 56) for Vampires.
    if (e.type === 11 && sim.researched(sim.player, 36)) add(hot(56), { corrosiveGas: true });
    // Land Mine (HOT 50) for Builders.
    if (e.type === 0 && sim.researched(sim.player, 28)) add(hot(50), { order: 'landMine' });
    // Time Bomb (HOT 49) needs a charged bomb.
    if (e.type === 2 && sim.researched(sim.player, 31))
      add(hot(49), { order: 'timeBomb' }, undefined, { disabled: sim.bombCharge(e) < 100 });
    // Domination (HOT 52) picks a target.
    if (e.type === 3 && sim.ability(e))
      add(hot(52), { order: 'dominate' }, undefined, {
        disabled: sim.energy(e) < sim.energyMax(e),
      });
    if (e.type === 32 && sim.ability(e)) add(hot(105), { order: 'teleport' });
    if (e.type === 27 && sim.ability(e))
      add(hot(93), { nova: true }, undefined, { disabled: sim.energy(e) < 200 });
    // Incendiary Missile (54), Airstrike (62), Incubation (53) take a target.
    if (e.type === 9 && sim.ability(e))
      add(hot(54), { order: 'incendiary' }, undefined, {
        disabled: sim.energy(e) < sim.energyMax(e),
      });
    if (e.type === 8 && sim.researched(sim.player, 34)) add(hot(62), { order: 'airstrike' });
    // Radioactive Cloud (99), Incinerator Beam (100), Energy Steal (94).
    if (e.type === 29 && sim.ability(e))
      add(hot(99), { order: 'radioactiveCloud' }, undefined, {
        disabled: sim.energy(e) < sim.energyMax(e),
      });
    if (e.type === 30 && sim.ability(e))
      add(hot(100), { order: 'incineratorBeam' }, undefined, {
        disabled: sim.energy(e) < sim.energyMax(e),
      });
    if (e.type === 27 && sim.researched(sim.player, 112)) add(hot(94), { order: 'energySteal' });
    // Force Field on (HOT 107) / off (108).
    if ([33, 34, 35].includes(e.type) && sim.researched(sim.player, 136))
      add(hot(107), { forceField: true }, undefined, {
        active: e.shield,
        disabled: !e.shield && (e.energy ?? 0) < sim.type(e).ability.max * 65536,
      });
    if (e.type === 3 && sim.researched(sim.player, 35)) add(hot(53), { order: 'incubate' });
    const ability = { 2: 51, 4: 138, 5: 55, 7: 58, 10: 63, 26: 91, 28: 97, 34: 98 }[e.type];
    if (ability && sim.ability(e))
      add(hot(ability), { ability: true }, undefined, {
        active: e.active,
        disabled: !e.active && sim.energy(e) < sim.energyMax(e),
      });
    // Transporter / Twister (HOT 59–60 human, 103–104 robot).
    if ([8, 32].includes(e.type)) {
      add(hot(e.type === 8 ? 59 : 103), { order: 'load' });
      if (e.passengers?.length) add(hot(e.type === 8 ? 60 : 104), { unload: true });
    }
    for (const i of [17, 18, 19, 20, 21])
      if (i !== 20 || own.some(u => sim.weapons(u).length)) add(hot(i), { order: ORDERS[i] });
    // Scatter, Retreat, Escort, Harass, Explore (HOT 22–26).
    add(hot(22), { scatter: true });
    add(hot(23), { retreat: true });
    add(hot(24), { order: 'escort' });
    if (own.some(u => sim.weapons(u).length)) add(hot(25), { order: 'harass' });
    add(hot(26), { explore: true });
    if (state.buildList(e)) {
      const robot = e.type === 25;
      add(hot(robot ? 77 : 31), { menu: 'basic' });
      add(hot(robot ? 78 : 32), { menu: 'resource' });
      if (!robot) add(hot(29), { order: 'repair' });
    }
    if (state.gatherer(e)) add(hot(side === 'rob' ? 101 : 47), { order: 'gather' });
    return list.filter((b, i, a) => a.findIndex(o => o.h.x === b.h.x && o.h.y === b.h.y) === i);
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
    drawTile(ctx, 265, 8, 296);
    text(ctx, 'Menu', 32, 299);
    drawGroup(ctx, 1, 8, 312);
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
    if (p.y >= 296 && p.y < 312 && p.x >= 8 && p.x < 80) return { menuTab: true };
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
