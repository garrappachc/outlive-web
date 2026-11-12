// Mouse and keyboard: selection, map commands, HUD buttons and camera control.
import { BUILDINGS, BUILDERS, GATHERERS } from '../simulation.mjs';
import { $, game } from './state.mjs';
import { canvas } from './canvas.mjs';
import { pickWorld } from './hit-test.mjs';
import { routeEndpoint, routePreview } from './route-controls.mjs';
import { contextCommand, attackClickTarget } from './context-command.mjs';
import {
  toWorld,
  cellAt,
  screenOf,
  centerBase,
  zoom,
  hudState,
  minimapCell,
  fitMinimap,
  orderFeedback,
  remembered,
  visibleNow,
  onMineSite,
  screenCells,
} from './view.mjs';
import { setSetting } from './settings.mjs';
import { saves, deleteSave } from './saves.mjs';
import { notify, deny } from './feedback.mjs';
import { voice, uiSound } from './audio.mjs';
import { updateUI } from './panel.mjs';
import { regional, spyRefusal } from './spy-target.mjs';
import { pendingHot } from './cursor.mjs';

const MINE_BUILDINGS = [16, 17, 40, 41]; // must be placed on an ore mine

// { entity } or { record } (a remembered building destroyed out of sight) under a screen point.
function pick(x, y) {
  const world = toWorld(x, y);
  return pickWorld(game.sim, world.x, world.y, remembered());
}
const hitTest = (x, y) => pick(x, y)?.entity ?? null;
// 0x44b6d0 cases 10/11: the player's units of e's type in the cells on screen and within six
// cells of e (clamped to 1…size − 2), carried ones excepted.
function sameTypeAround(e) {
  const view = screenCells(),
    at = game.sim.occupiedCell(e),
    { width, height } = game.map,
    near = (v, c, size) => v >= Math.max(1, c - 6) && v <= Math.min(size - 2, c + 6);
  return game.sim
    .owned()
    .filter(u => u.type === e.type && !u.carriedBy)
    .filter(u => {
      const c = game.sim.occupiedCell(u);
      return (
        (c.x >= view.left && c.x <= view.right && c.y >= view.top && c.y <= view.bottom) ||
        (near(c.x, at.x, width) && near(c.y, at.y, height))
      );
    })
    .map(u => u.id);
}
// A refused order shows why; an accepted one is answered (0x44b200): attack-type orders aimed
// at a unit with the attack line, the rest with the order line.
// `at`: what the order was aimed at, for the order feedback (0x42c210, view.mjs).
function answer(result, kind = 'order', at = null) {
  if (result !== true) deny(result);
  else {
    voice(kind);
    if (at) orderFeedback(at.target, at.world);
  }
}
// Orders aimed at a remembered building that is gone answer from its record alone, so nothing
// reveals the loss: right-click 0x456a10 case 7, pending commands 0x447500 cases 2/3. Returns
// false for the commands those treat as aimed at the ground.
const RECORD_GROUND = new Set(['move', 'attackMove', 'patrol', 'harass', 'rally', 'unload',
  'airstrike', 'icbm', 'radioactiveCloud', 'teleport', 'retreatPoint', 'landMine', 'freezeDevices']);
const RECORD_REFUSAL = { escort: 368, dominate: 411, incubate: 415, load: 422, hologram: 380,
  clone: 377, repairUnit: 383, recycle: 384, sell: 224 };
function recordCommand(explicit, r, x, y, world, mods) {
  const sim = game.sim,
    first = sim.entity(game.selected[0]),
    own = game.selected.map(id => sim.entity(id)).filter(e => e?.owner === sim.player),
    tower = [18, 42, 43].includes(first?.type),
    scenery = (r.type > 0x100 && r.type < 0x180),
    refuse = i => {
      deny(game.hud.string(i));
      game.action = null;
      return true;
    },
    // Command 2 to the cell; the feedback flashes the record when it was a target (kind 2).
    moveThere = (units, flash) => {
      if (!units.length) return true;
      sim.issue(units.map(e => e.id), 'move', cellAt(x, y), sim.player, !!mods.alt, !!mods.shift);
      orderFeedback(null, world, flash ? r : null);
      voice('order');
      game.action = null;
      return true;
    };
  if (!explicit) {
    if (game.selected.length === 1 && first && sim.type(first).kind !== 0) return true;
    if (sim.relation(r.owner, sim.player) === 0 || (r.type > 0xdf && r.type < 0xff) || (r.type > 0x12a && r.type < 0x131)) {
      if (tower) return refuse(366);
      return moveThere(own, own.some(u => sim.weapons(u, r).length));
    }
    // Gatherers / Marauders on scraps: command 0xe gathers at the cell.
    // ponytail: with the scraps gone, the trip ends as a move.
    const haulers = own.filter(u => u.type === 1 || u.type === 31);
    if (r.type === 256 && haulers.length) return moveThere(haulers, true);
    return true;
  }
  if (RECORD_GROUND.has(explicit)) return explicit === 'attackMove' && tower ? refuse(366) : false;
  if (explicit in RECORD_REFUSAL) return refuse(RECORD_REFUSAL[explicit]);
  if (['incendiary', 'timeBomb', 'incineratorBeam'].includes(explicit)) return moveThere(own, true);
  if (explicit === 'repair') {
    if (r.owner === 8 || scenery) return refuse(398);
    return sim.types.get(r.type).faction === 1 ? refuse(399) : moveThere(own, true);
  }
  if (explicit === 'energySteal') return r.owner !== 8 && !scenery ? moveThere(own, true) : refuse(430);
  if (explicit === 'gather') {
    const robot = game.actionHot === 101;
    if (r.type === (robot ? 40 : 16)) return refuse(robot ? 407 : 405);
    return r.type === 256 ? moveThere(own, true) : refuse(robot ? 406 : 404);
  }
  return refuse(440);
}
// A tower or cannon is too close when the held cells (+0x62) lie within its minimum range
// (0x41be30, no footprint: STRING 367), out of range by 0x41bc70 (targetInReach: 366).
function towerRefusal(sim, tower, target) {
  if (![18, 42, 43].includes(tower?.type)) return null;
  if (sim.inRange(sim.cellOf(target), sim.cellOf(tower), sim.type(tower).minRange ?? 0)) return 367;
  return sim.targetInReach(tower, target) ? null : 366;
}
// 0x447500 minimap cases by pending HOT. Unit picks: the HOTs with a case, and those that end at
// the clicked cell with no id (LAB_0044922e / LAB_004492cc). Ground pick: the HOTs with a case
// and the refusals that aren't 440 (STRING 368 Escort, 398 Repair, 415 Incubation, 430 Energy
// Steal, 224, 230 spy missions that need a target).
const MINIMAP_UNIT = new Set([0x11, 0x14, 0x15, 0x18, 0x19, 0x1b, 0x1d, 0x1e, 0x2f, 0x31, 0x34, 0x35,
    0x37, 0x3b, 0x3c, 0x3d, 0x40, 0x5e, 99, 100, 0x65, 0x67, 0x68, 0x69, 0x70, 0x71, 0x7d, 0x7e, 0x80,
    0x89, 0x8c, 0x8d, 0x8e, 0x8f, 0x90, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x15d]),
  MINIMAP_CELL = new Set([0x11, 0x15, 0x19, 0x1b, 0x3c, 0x3d, 0x40, 99, 0x68, 0x69]),
  MINIMAP_GROUND = new Set([0x11, 0x14, 0x15, 0x19, 0x1b, 0x2f, 0x31, 0x37, 0x3c, 0x3d, 0x40, 99, 0x65,
    0x68, 0x69, 0x89, 0x8d, 0x90, 0x93, 0x96, 0x97, 0x15d]),
  MINIMAP_GROUND_REFUSAL = { 0x18: 368, 0x1d: 398, 0x35: 415, 0x5e: 430, 0x80: 224,
    0x8c: 230, 0x8e: 230, 0x8f: 230, 0x92: 230, 0x94: 230, 0x95: 230 };
// `mods`: Alt sends a formation move, Shift queues the order (0x44d8d0).
function command(x, y, explicit = null, mods = {}) {
  // 0x456a10 / 0x4cc7d0: no orders while an event has taken them away (+0xdcee).
  if (game.exploring || game.sim.players[game.sim.player]?.ordersLocked) return;
  // A minimap order is aimed at the minimap cell's corner (0x42c210 case 3).
  const world = mods.minimap
      ? { x: Math.floor(mods.minimap.x) * 48 + 24, y: Math.floor(mods.minimap.y) * 24 + 12 }
      : toWorld(x, y),
    aimed = target => ({ target, world }),
    record = !explicit?.startsWith('spy:') && pick(x, y)?.record;
  if (record && recordCommand(explicit, record, x, y, world, mods)) return updateUI();
  // A pending command clicked on the minimap (0x447500), by its HOT: on a unit (pick 0/1) some
  // HOTs aim at the cell instead, on the ground (pick 4) some refuse; HOTs with no case refuse
  // (440) on either.
  const hot = mods.minimap && explicit && pendingHot(),
    onUnit = hot && hitTest(x, y);
  if (hot) {
    const refusal = onUnit
      ? !MINIMAP_UNIT.has(hot) && 440
      : (MINIMAP_GROUND_REFUSAL[hot] ?? (!MINIMAP_GROUND.has(hot) && 440));
    if (refusal) return deny(game.hud.string(refusal));
  }
  const unitAt = () => (hot && MINIMAP_CELL.has(hot) ? null : hitTest(x, y));
  if (explicit === 'sell') return sellTo(unitAt());
  if (explicit === 'clone' || explicit === 'hologram') {
    const target = unitAt(),
      result = target ? game.sim.makeCopy(game.selected[0], target.id, explicit) : 'Choose a unit.';
    if (result !== true) deny(result);
    game.action = null;
    return updateUI();
  }
  if (['incineratorBeam', 'energySteal'].includes(explicit)) {
    const target = unitAt(),
      result = target ? game.sim[explicit](game.selected[0], target.id, game.sim.player, !!mods.shift) : 'Choose a target.';
    answer(result, 'attack', aimed(target));
    game.action = null;
    return updateUI();
  }
  if (['incendiary', 'airstrike', 'incubate', 'radioactiveCloud'].includes(explicit)) {
    const target = unitAt(),
      at = target ?? cellAt(x, y),
      id = game.selected[0],
      result =
        explicit === 'incubate'
          ? target
            ? game.sim.incubate(id, target.id, game.sim.player, !!mods.shift)
            : 'Choose an Abominable.'
          : game.sim[explicit](id, { x: Math.round(at.x), y: Math.round(at.y) }, game.sim.player, !!mods.shift);
    answer(result, explicit === 'incubate' ? 'attack' : 'order', aimed(target));
    game.action = null;
    return updateUI();
  }
  if (explicit === 'teleport') {
    const result = game.sim.teleport(game.selected[0], cellAt(x, y));
    if (result !== true) deny(result);
    game.action = null;
    return updateUI();
  }
  if (explicit === 'icbm') {
    const result = game.sim.launchIcbm(game.selected[0], cellAt(x, y));
    if (result !== true) deny(result);
    game.action = null;
    return updateUI();
  }
  if (explicit === 'freezeDevices' || explicit === 'landMine') {
    // 0x436740 types 0xcd / 0x4f: a refused site keeps the mode (0x456030).
    const c = cellAt(x, y),
      at = { x: Math.round(c.x), y: Math.round(c.y) };
    if (!game.sim.mineSiteCells(explicit === 'freezeDevices', at.x, at.y, game.sim.player, game.selected).ok)
      return uiSound(game.hud.constant(0x3a0));
    const result =
      explicit === 'freezeDevices'
        ? game.sim.freezeDevices(game.selected[0], at, game.sim.player, !!mods.shift)
        : game.sim.layMine(game.selected[0], at, game.sim.player, !!mods.shift);
    answer(result, 'order', aimed(null));
    game.action = null;
    return updateUI();
  }
  if (explicit === 'timeBomb') {
    const result = game.sim.plantBomb(game.selected[0], cellAt(x, y));
    answer(result, 'order', aimed(null));
    game.action = null;
    return updateUI();
  }
  if (explicit === 'dominate') {
    const target = unitAt(),
      result = target
        ? game.sim.dominate(game.selected[0], target.id, game.sim.player, !!mods.shift)
        : 'Choose an enemy unit.';
    answer(result, 'attack', aimed(target));
    game.action = null;
    return updateUI();
  }
  if (explicit === 'repairUnit' || explicit === 'recycle') {
    const target = unitAt(),
      result = target
        ? game.sim.sendToFacility([target.id], game.selected[0], explicit)
        : 'Choose a unit.';
    answer(result, 'order', aimed(target));
    game.action = null;
    return updateUI();
  }
  if (explicit === 'load') {
    const target = unitAt(),
      result = target
        ? game.sim.pickUp(game.selected[0], target.id)
        : 'Choose a unit to load.';
    answer(result, 'order', aimed(target));
    game.action = null;
    return updateUI();
  }
  if (explicit === 'unload') {
    const cell = cellAt(x, y);
    let result = 'Select a Transporter.';
    for (const id of game.selected) {
      const accepted = game.sim.unloadAt(id, cell, game.sim.player, !!mods.shift);
      if (result !== true) result = accepted;
    }
    answer(result, 'order', aimed(null));
    game.action = null;
    return updateUI();
  }
  if (explicit?.startsWith('spy:')) return spyAt(Number(explicit.slice(4)), x, y);
  if (explicit === 'retreatPoint') {
    const endpoint = routeEndpoint(game.sim, toWorld(x, y), { action: explicit }),
      cell = cellAt(x, y);
    game.hudOptions.point = endpoint ? { x: 0, y: 0,
      routeFlags: endpoint.slot | (game.sim.routeList(game.sim.player, endpoint.slot).generation << 4) |
        (endpoint.reverse ? 128 : 0) } :
      { x: Math.round(cell.x), y: Math.round(cell.y), routeFlags: 255 };
    game.action = null;
    return updateUI();
  }
  if (explicit === 'demolish') {
    const target = unitAt(),
      result = target ? game.sim.demolishWith(game.selected, target.id) : 'Choose a building.';
    answer(result, 'order', aimed(target));
    game.action = null;
    return updateUI();
  }
  let target = unitAt();
  const cell = cellAt(x, y),
    own = game.selected.map(id => game.sim.entity(id)).filter(e => e?.owner === game.sim.player);
  if (!own.length) {
    notify('Select your units first.');
    return;
  }
  const endpoint = routeEndpoint(game.sim, toWorld(x, y), { action: explicit });
  if (endpoint) {
    game.sim.issueRoute(own.map(e => e.id), explicit || 'move', endpoint.slot,
      endpoint.reverse, game.sim.player, !!mods.shift);
    game.action = null;
    voice('order');
    return updateUI();
  }
  const contextual = !explicit ? contextCommand(game.sim, game.selected, target) : null;
  if (contextual !== null) {
    if (contextual !== true) deny(contextual);
    else {
      orderFeedback(target, world);
      voice('order');
    }
    game.action = null;
    return updateUI();
  }
  // Command 2 to the clicked cell, aimed at the ground.
  const moveHere = (formation = false) => {
    game.sim.issue(own.map(e => e.id), 'move', cell, game.sim.player, formation, !!mods.shift);
    orderFeedback(null, world);
    game.action = null;
    voice('order');
    return updateUI();
  };
  let kind = explicit || 'move';
  if (!explicit && target) {
    // 0x456a10: a tower or cannon selected first refuses as on the Attack button; if no
    // selected unit can hit the target's layer, the click is a move to its cell, and a lone
    // building does nothing.
    if (attackClickTarget(game.sim, target)) {
      const refusal = towerRefusal(game.sim, own[0], target);
      if (refusal) return deny(game.hud.string(refusal));
      if (!own.some(e => game.sim.weapons(e, target).length))
        return own.length === 1 && game.sim.type(own[0]).kind !== 0 ? undefined : moveHere(!!mods.alt);
      kind = 'attack';
    } else if (
      (target.type === 256 || [16, 40].includes(target.type)) &&
      own.some(e => GATHERERS.has(e.type))
    )
      kind = 'gather';
    else if (
      target.owner === game.sim.player &&
      target.hp < target.maxHp &&
      own.some(e => BUILDERS.has(e.type))
    )
      kind = 'repair';
  }
  // Attack on the minimap (0x447500 HOT 0x14) is an attack-move to the cell, on a unit as on the
  // ground. Only a lone tower or cannon takes the unit (layer 364/365, then 367/366) and refuses
  // the ground (440).
  if (kind === 'attackMove' && mods.minimap) {
    const sim = game.sim;
    if (own.length !== 1 || ![18, 42, 43].includes(own[0].type)) target = null;
    else if (!target) return deny(game.hud.string(440));
    else {
      const refusal = !sim.weapons(own[0], target).length
        ? (sim.type(target).ground === false ? 364 : 365)
        : towerRefusal(sim, own[0], target);
      if (refusal) return deny(game.hud.string(refusal));
      kind = 'attack';
    }
  }
  // Attack on an entity of any owner (0x44db60 case 4, HOT 0x14): Boxes and the Flag are
  // invalid; some selected unit must hit its layer (0x455bc0); a lone tower checks its reach.
  // A refusal keeps the command pending. An exhausted mine (richness 25) gets a move, anything
  // else command 3 on the entity.
  if (kind === 'attackMove' && target) {
    const sim = game.sim,
      refusal =
        target.type > 53 && target.type < 63
          ? 440
          : !own.some(e => sim.weapons(e, target).length)
            ? (sim.type(target).ground === false ? 364 : 365)
            : own.length === 1 && towerRefusal(sim, own[0], target);
    if (refusal) return deny(game.hud.string(refusal));
    if (target.type === 255 && target.richness === 25) return moveHere();
    kind = 'attack';
  }
  let ids = own.map(e => e.id);
  if (kind === 'repair') ids = own.filter(e => BUILDERS.has(e.type)).map(e => e.id);
  if (kind === 'gather') ids = own.filter(e => GATHERERS.has(e.type)).map(e => e.id);
  game.sim.issue(ids, kind, target || cell, game.sim.player, !!mods.alt, !!mods.shift);
  // 0x447500 / 0x456a10 → 0x42c210: feedback on the unit or the ground the order was aimed at.
  orderFeedback(target, world);
  game.action = null;
  // Attack (command 3) and Harass aimed at a unit use the attack line; on the ground, the order line.
  voice(kind === 'attack' || (kind === 'harass' && target) ? 'attack' : 'order');
  updateUI();
}

// Market "Sell Units": the clicked vehicle drives into the selected Market.
function sellTo(target) {
  const result = target ? game.sim.sell(target.id, game.selected[0]) : 'Choose a vehicle to sell.';
  if (result !== true) deny(result);
  else voice('order');
  updateUI();
}

// Native 0x482730: a regional mission targets the clicked cell, the others the owner of the
// clicked unit or building (a building remembered under fog counts, hit-test.mjs).
function spyAt(mission, x, y) {
  const sim = game.sim,
    center = sim.entity(game.selected[0]),
    cell = cellAt(x, y),
    at = { x: Math.round(cell.x), y: Math.round(cell.y) },
    // A remembered building that is gone still names its owner and race (0x483420).
    hit = regional(mission) ? null : pick(x, y),
    target = hit?.entity ?? (hit?.record && { owner: hit.record.owner, type: hit.record.type }),
    result =
      (center && spyRefusal(sim, center, mission, target, at)) ??
      sim.startMission(game.selected[0], mission, target?.owner ?? null, regional(mission) ? at : null);
  if (result !== true) deny(result);
  game.action = null;
  updateUI();
}

function setOrder(kind, hot) {
  game.placement = null;
  game.actionHot = hot;
  if (['stop', 'hold'].includes(kind)) {
    game.sim.issue(game.selected, kind);
    game.action = null;
  } else game.action = kind;
  updateUI();
  canvas.focus();
}

// Runs the action returned by a HUD click or hotkey (see hud.mjs).
function runHud(r, shift = false) {
  if (!r) return;
  const e = game.sim.entity(game.selected[0]);
  if (r.mode) {
    game.hudMode = game.hudMode === r.mode ? null : r.mode;
    if (game.hudMode === 'paths') {
      game.action = null;
      game.placement = null;
      game.hudMenu = null;
    }
    return;
  }
  if ('routeSlot' in r) {
    game.routeSlot = r.routeSlot;
    return;
  }
  if (r.routePop || r.routeClear || 'routeMode' in r) {
    if (r.routePop) game.sim.removeRoutePoint(game.routeSlot);
    if (r.routeClear) game.sim.clearRoute(game.routeSlot);
    if ('routeMode' in r) game.sim.setRouteMode(game.routeSlot, r.routeMode);
    return;
  }
  if ('budget' in r) {
    // Credits display: Maintenance / Research budgets in steps of ten (0x430720).
    if (r.budget) {
      const [key, step, set] = r.budget,
        p = game.sim.players[game.sim.player];
      p[key] = Math.max(0, Math.min(100, set ?? (p[key] ?? 100) + step));
    }
    return;
  }
  if (r.menuSound) return;
  if (r.setting) {
    setSetting(...r.setting);
    return;
  }
  if ('resolution' in r) {
    setSetting('resolution', r.resolution);
    game.hud.setResolution(r.resolution);
    fitMinimap();
    return;
  }
  if (r.menuGame) {
    // In-game menu actions (0x459530) on the battle's DOM controls.
    // r.save: the chosen row of the Save / Load list, an index into saves.
    if (r.menuGame === 'save') $('save').click();
    else if (r.menuGame === 'load') game.loadGame(saves[r.save]?.id);
    else if (r.menuGame === 'deleteSave' && saves[r.save])
      deleteSave(saves[r.save].id).catch(e => notify(`Could not delete: ${e.message}`));
    else if (r.menuGame === 'restart') game.restart();
    else if (r.menuGame === 'surrender') game.sim.result = 'Defeat';
    else if (r.menuGame === 'exit') $('back').click();
    return;
  }
  if (r.pause) {
    $('pause').click();
    return;
  }
  if (r.menuTab) {
    $('battle').classList.toggle('menu-open');
    return;
  }
  if (r.minimap) {
    const cell = minimapCell(r.minimap.x, r.minimap.y);
    // 0x447500: a pending command is carried out on the clicked cell; the camera stays.
    if (cell && game.action && game.selected.length) {
      const p = screenOf({ x: cell.x - 0.5, y: cell.y - 0.5 });
      return command(p.x, p.y, game.action, { shift, minimap: cell });
    }
    if (cell) {
      game.camera.x = cell.x * 48;
      game.camera.y = cell.y * 24;
    }
    return;
  }
  if (r.order) setOrder(r.order, r.hot);
  if ('menu' in r) {
    game.hudMenu = r.menu;
    game.placement = null;
    if (r.menu === 'advanced') game.hudOptions = game.sim.advancedOptions(game.selected);
  }
  if (r.cancelAction) {
    game.action = null;
    updateUI();
  }
  if (r.option) {
    const [key, step] = r.option,
      o = game.hudOptions;
    if (key === 'auto') o.auto = !o.auto;
    else o[key] = Math.max(0, Math.min(key === 'help' ? 200 : 100, r.option[2] ?? o[key] + step));
  }
  if (r.applyOptions) {
    game.sim.setAdvancedOptions(game.selected, game.hudOptions);
    game.hudMenu = null;
  }
  if (r.returnOre) answer(game.sim.returnOre(game.selected));
  if ('research' in r && e) {
    const result = game.sim.startResearchGoal(e.id, r.research);
    if (result !== true) deny(result);
    game.hudMenu = null;
  }
  if (r.autoResearch && e) {
    e.autoResearch = !e.autoResearch;
    if (e.autoResearch && !e.researching) game.sim.autoResearch(e);
  }
  if (r.stopResearch && e) game.sim.stopResearch(e.id);
  // Queue slot click: order 9 cancels that slot with a refund (blocked while paralysed).
  if ('cancelQueue' in r && e && !game.sim.locked(e)) game.sim.cancel(e.id, r.cancelQueue);
  if (r.notice === 'switch') game.sim.eventSwitch(r.sw);
  // The end screen's Close leaves the battle (0x434ea0 case 0x164, kind 0xb).
  if (r.notice === 'end') document.getElementById('back').click();
  if (r.notice) {
    // Communication display (0x434ea0): Accept / Always Accept start the suggested research
    // (commands 0x6c / 0x6d, the latter with Auto-Research); Zoom selects the laboratory.
    const lab = game.sim.entity(r.lab);
    if (lab?.owner === game.sim.player && ['accept', 'always'].includes(r.notice)) {
      if (!lab.researching) game.sim.startResearchGoal(lab.id, r.suggest);
      if (r.notice === 'always') lab.autoResearch = true;
    }
    if (lab?.owner === game.sim.player && r.notice === 'zoom') {
      game.selected = [lab.id];
      game.hudMode = null;
      game.hudMenu = null;
    }
  }
  if ('buy' in r && e) {
    const result = game.sim.buy(e.id, r.buy);
    if (result !== true) deny(result);
  }
  if ('spy' in r && e) {
    const result = game.sim.startMission(e.id, r.spy, r.target);
    if (result !== true) deny(result);
    game.hudMenu = null;
  }
  if (r.cancelSpy && e) game.sim.cancelMission(e);
  if ('steal' in r && e) {
    const result = game.sim.chooseStolen(e.id, r.steal);
    if (result !== true) deny(result);
  }
  // Squad slots (0x4b3850): a click keeps only that group, Shift drops it; "Others" stands for
  // every type past the fifth. The pending command is dropped (0x3adb = 0xffff).
  if (r.squadTypes) {
    game.selected = game.selected.filter(
      id => r.squadTypes.includes(game.sim.entity(id)?.type) !== shift,
    );
    game.action = null;
    game.placement = null;
    game.hudMenu = null;
  }
  if ('cancelVirus' in r && e) game.sim.cancelVirus(e.id, r.cancelVirus);
  if (r.demolish && e) game.sim.demolish(e.id);
  if (r.corrosiveGas)
    for (const id of game.selected) if (game.sim.entity(id)?.type === 11) game.sim.corrosiveGas(id);
  if (r.forceField)
    for (const id of game.selected)
      if ([33, 34, 35].includes(game.sim.entity(id)?.type)) game.sim.toggleForceField(id);
  if (r.nova)
    for (const id of game.selected) if (game.sim.entity(id)?.type === 27) game.sim.nova(id);
  if (r.selfRepair && e) game.sim.toggleSelfRepair(e.id);
  if (r.scatter) {
    game.sim.scatter(game.selected);
    voice('order');
  }
  if (r.retreat) {
    game.sim.retreat(game.selected);
    voice('order');
  }
  if (r.explore) {
    for (const id of game.selected) {
      const u = game.sim.entity(id);
      if (u) game.sim.issue([id], 'explore', { x: u.x, y: u.y });
    }
    voice('order');
  }
  if ('unloadPassenger' in r && e) answer(game.sim.unloadPassenger(e.id, r.unloadPassenger));
  if (r.ability)
    for (const u of game.selected.map(id => game.sim.entity(id)).filter(u => u?.type === e?.type))
      if (u.active && [2, 5, 10, 26].includes(u.type)) game.sim.deactivate(u, 73); // order 0x1c: CONST 0x464
      else game.sim.activate(u);
  if (r.createVirus && e) {
    const result = game.sim.createVirus(e.id);
    if (result !== true) deny(result);
  }
  if (r.cancelSales)
    for (const u of game.sim.owned())
      if (u.order?.kind === 'sell' && u.order.targetId === e?.id) game.sim.cancelSale(u);
  if ('build' in r && e) {
    game.placement = { builder: e.id, type: r.build, at: performance.now() };
    game.hudMenu = null;
    notify(
      MINE_BUILDINGS.includes(r.build)
        ? 'Choose an ore mine. Right-click cancels.'
        : 'Choose a building site. Right-click cancels.',
    );
  }
  if ('produce' in r && e) {
    const result = game.sim.produce(e.id, r.produce);
    if (result !== true) deny(result);
  }
  updateUI();
}

export function initInput() {
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('pointerdown', e => {
    canvas.focus();
    const r = canvas.getBoundingClientRect();
    game.pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
    if (game.hud?.inside(game.pointer.x, game.pointer.y)) {
      if (e.button === 0)
        runHud(game.hud.click(game.pointer.x, game.pointer.y, hudState()), e.shiftKey);
      else if (e.button === 2) {
        // Right-click on the minimap orders the selection there, as on the map.
        const at = game.hud.minimapAt(game.pointer.x, game.pointer.y),
          cell = at && minimapCell(at.x, at.y);
        if (cell && game.selected.length) {
          const p = screenOf({ x: cell.x - 0.5, y: cell.y - 0.5 });
          command(p.x, p.y, null, { alt: e.altKey, shift: e.shiftKey, minimap: cell });
          return;
        }
        // A type's research list steps back to its category page, other pages to the first
        // (0x456a10).
        const m = /^research:13:(\d+)/.exec(game.hudMenu ?? '');
        game.hudMenu = m ? `research:${m[1]}` : null;
        game.placement = null;
        game.action = null;
        updateUI();
      }
      return;
    }
    canvas.setPointerCapture(e.pointerId);
    // 0x443xxx / 0x456640: right-click leaves the path editor.
    if (e.button === 2 && game.hudMode === 'paths') {
      game.hudMode = null;
      return;
    }
    if (e.button === 2) {
      if (game.placement || game.action) {
        game.placement = null;
        game.action = null;
        updateUI();
      } else command(game.pointer.x, game.pointer.y, null, { alt: e.altKey, shift: e.shiftKey });
      return;
    }
    game.drag = {
      x: game.pointer.x,
      y: game.pointer.y,
      lastX: game.pointer.x,
      lastY: game.pointer.y,
      button: e.button,
      moved: false,
      shift: e.shiftKey,
    };
  });
  // The original cursor is drawn over the battle (hud.mjs); it and edge scrolling stop while
  // the pointer is off the canvas.
  canvas.addEventListener('pointerleave', () => (game.pointerOut = true));
  canvas.addEventListener('pointermove', e => {
    const r = canvas.getBoundingClientRect();
    game.pointerOut = false;
    game.pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
    game.hud?.move(game.pointer.x, game.pointer.y);
    game.hovered = game.hud?.inside(game.pointer.x, game.pointer.y)
      ? null
      : hitTest(game.pointer.x, game.pointer.y)?.id;
    if (game.drag) {
      if (Math.hypot(game.pointer.x - game.drag.x, game.pointer.y - game.drag.y) > 5)
        game.drag.moved = true;
      if (game.drag.button === 1) {
        game.camera.x -= (game.pointer.x - game.drag.lastX) / game.camera.zoom;
        game.camera.y -= (game.pointer.y - game.drag.lastY) / game.camera.zoom;
      }
      game.drag.lastX = game.pointer.x;
      game.drag.lastY = game.pointer.y;
    }
  });
  canvas.addEventListener('pointerup', e => {
    game.hud?.release();
    if (!game.drag || game.drag.button !== 0) {
      game.drag = null;
      return;
    }
    // Only a click that selects answers with the select line (0x44b040); a placed building is
    // a build order (command 10 / 0x3e), answered with the order line (0x44b200).
    let selecting = false;
    if (game.hudMode === 'paths') {
      if (!game.hud?.inside(game.pointer.x, game.pointer.y)) {
        const world = toWorld(game.pointer.x, game.pointer.y),
          endpoint = routeEndpoint(game.sim, world, { editing: game.routeSlot }),
          point = routePreview(game.sim, game.routeSlot, world, endpoint);
        if (point) game.sim.appendRoutePoint(game.routeSlot, point.x, point.y);
      }
      game.drag = null;
      return;
    }
    if (game.placement) {
      const p = cellAt(game.pointer.x, game.pointer.y),
        result = !onMineSite(game.placement.type, Math.round(p.x), Math.round(p.y))
          ? 'Place this building on a mine.'
          : game.sim.build(
          game.selected.includes(game.placement.builder) ? game.selected : game.placement.builder,
          game.placement.type,
          Math.round(p.x),
          Math.round(p.y),
        );
      if (typeof result === 'string') deny(result);
      else {
        // An accepted site clicks with CONST 0x3a4 before the order line (0x44db60).
        game.placement = null;
        uiSound(game.hud.constant(0x3a4));
        voice('order');
      }
    } else if (game.action)
      command(game.pointer.x, game.pointer.y, game.action, { alt: e.altKey, shift: e.shiftKey });
    else if (game.drag.moved) {
      selecting = true;
      const x1 = Math.min(game.drag.x, game.pointer.x),
        x2 = Math.max(game.drag.x, game.pointer.x),
        y1 = Math.min(game.drag.y, game.pointer.y),
        y2 = Math.max(game.drag.y, game.pointer.y);
      const ids = game.sim
        .owned()
        .filter(e => !BUILDINGS.has(e.type))
        .filter(e => {
          const p = screenOf(e);
          return p.x >= x1 && p.x <= x2 && p.y >= y1 && p.y <= y2;
        })
        .map(e => e.id);
      game.selected = [...new Set([...(game.drag.shift ? game.selected : []), ...ids])];
    } else {
      const picked = pick(game.pointer.x, game.pointer.y),
        hit = picked?.entity ?? null;
      // 0x44d530 drops what the player can't see now (a building remembered under fog, alive or
      // not); an emptied click keeps the current selection.
      if (picked?.record || (hit && !visibleNow(hit))) {
        game.drag = null;
        return;
      }
      selecting = true;
      // 0x449fc0: the same unit clicked again within 0x3c ticks of the 120 Hz timer counts as
      // Ctrl held; Ctrl on an own unit selects its type around (case 10), Shift adds (case 11).
      const now = performance.now(),
        again = hit && game.lastClick?.id === hit.id && now - game.lastClick.at < 500;
      game.lastClick = again ? null : hit && { id: hit.id, at: now };
      if ((again || e.ctrlKey) && hit?.owner === game.sim.player && !BUILDINGS.has(hit.type)) {
        const kin = sameTypeAround(hit),
          units = game.selected.map(id => game.sim.entity(id)).filter(Boolean),
          add =
            game.drag.shift &&
            units.length &&
            units.every(u => u.owner === game.sim.player && !BUILDINGS.has(u.type));
        game.selected = add ? [...new Set([...game.selected, ...kin])] : kin;
      } else if (game.drag.shift && hit)
        game.selected = game.selected.includes(hit.id)
          ? game.selected.filter(id => id !== hit.id)
          : [...game.selected, hit.id];
      else game.selected = hit ? [hit.id] : [];
    }
    game.drag = null;
    game.hudMenu = null;
    updateUI();
    if (selecting && game.selected.length) voice('select');
  });
  canvas.addEventListener('pointercancel', () => (game.drag = null));
  canvas.addEventListener(
    'wheel',
    e => {
      e.preventDefault();
      const before = toWorld(game.pointer.x, game.pointer.y);
      zoom(e.deltaY < 0 ? 1.1 : 1 / 1.1);
      const after = toWorld(game.pointer.x, game.pointer.y);
      game.camera.x += before.x - after.x;
      game.camera.y += before.y - after.y;
    },
    { passive: false },
  );

  document.addEventListener('keydown', e => {
    if ($('battle').classList.contains('hidden') || document.querySelector('dialog[open]')) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    // While the Messages console is open, typing goes to its input line (0x4c5140 focuses HOT 273).
    if (game.hudMode === 'messages' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const r = game.hud.type(e.key, hudState());
      if (r) {
        e.preventDefault();
        for (const line of r.chat ?? []) {
          notify(line);
          uiSound(game.hud.constant(0x3ac));
        }
        return;
      }
    }
    game.keys.add(e.key);
    if (e.key.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    if (e.repeat) return;
    if (e.code === 'Space') $('pause').click();
    if (e.key === 'Home') centerBase();
    const mode = { F9: 'info', F10: 'paths', F11: 'messages', F12: 'diplomacy' }[e.key];
    if (mode) {
      e.preventDefault();
      runHud({ mode });
    }
    if (e.key === 'PageDown' || e.key === 'PageUp') game.hud?.minimize(e.key === 'PageDown');
    if (e.key === 'Escape' || (e.altKey && e.key.toLowerCase() === 'm')) {
      // ESC first cancels a pending command; otherwise it opens or closes the menu (HOT 175).
      if (e.key === 'Escape' && (game.hudMenu || game.placement || game.action)) {
        game.hudMenu = null;
        game.action = null;
        game.placement = null;
      } else game.hud?.toggleMenu();
      updateUI();
      return;
    }
    const hudRun = !e.ctrlKey && e.key.length === 1 && game.hud?.key(e.key);
    if (hudRun) {
      runHud(hudRun);
      return;
    }
    // Control groups 0–9: the HOT key map sends Ctrl+digit to HOT 0x11f + d, a digit to 0x129 + d.
    if (/^[0-9]$/.test(e.key)) {
      e.preventDefault();
      // An empty selection leaves the group as it was (0x44a002 skips to 0x44a382).
      if (e.ctrlKey) game.selected.length && game.groups.set(e.key, [...game.selected]);
      else game.selected = (game.groups.get(e.key) || []).filter(id => game.sim.entity(id));
      updateUI();
    }
    const order = { m: 'move', a: 'attackMove', s: 'stop', h: 'hold', p: 'patrol', r: 'repair' }[
      e.key.toLowerCase()
    ];
    if (order && !e.ctrlKey) setOrder(order);
  });
  document.addEventListener('keyup', e => game.keys.delete(e.key));
  window.addEventListener('blur', () => {
    game.keys.clear();
    game.drag = null;
    if (game.sim && !game.exploring && !$('battle').classList.contains('hidden')) {
      game.sim.paused = true;
      $('pause').textContent = 'Resume';
    }
  });
}
