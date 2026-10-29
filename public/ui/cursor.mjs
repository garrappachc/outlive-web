// The battle's mouse cursor: what the pointer is over (0x444090 / 0x444ad0), which MOUSE_ANIM
// record that shows (0x444e80) and its animation (0x539340 / 0x5393b0).
import { game } from './state.mjs';
import { canvas } from './canvas.mjs';
import { pickWorld } from './hit-test.mjs';
import { routeEndpoint } from './route-controls.mjs';
import { toWorld, remembered, minimapCell } from './view.mjs';
import { SCROLL, cursorFor, animateCursor, hostile } from './cursor-choice.mjs';

// Table 0x55c9a0: arrow keys (left + 2·down + 4·right + 8·up) act as edge hotspot n (0x444090).
const KEY_EDGE = [null, 9, 6, 8, 3, null, 5, 6, 0, 11, null, 9, 1];

// HOT id of the pending command, as 0x3adb holds it. Placement (0x21–0x2e, 0x4f–0x5a, 0x60,
// 0x9c) reaches no case of 0x444e80, so any of those ids stands for it.
const ORDER_HOT = { move: 17, attackMove: 20, patrol: 21, repair: 29 };
export function pendingHot() {
  if (game.placement) return 0x21;
  if (!game.action) return 0xffff;
  return game.actionHot ?? ORDER_HOT[game.action] ?? 0xffff;
}

// Which view limits are reached, as the bits of table 0x55ca58.
function limits() {
  const c = game.camera,
    W = game.map.width * 48,
    H = game.map.height * 24;
  return (c.y >= H) | ((c.x >= W) << 1) | ((c.y <= 0) << 2) | ((c.x <= 0) << 3);
}
const ARROWS = ['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp'];
// Live entity, remembered object or nothing under a minimap point (0x444ad0): the nine cells
// around it, each in sight (live occupant), fogged (remembered object) or unexplored (skipped).
function minimapHover(sim, at) {
  const cell = minimapCell(at.x, at.y);
  if (!cell) return { region: 1, category: 4 };
  const cx = Math.floor(cell.x),
    cy = Math.floor(cell.y),
    W = game.map.width,
    ghosts = remembered();
  for (const [dx, dy] of [[0, 0], [0, 1], [1, 0], [-1, 0], [1, 1], [-1, 1], [1, -1], [0, -1], [-1, -1]]) {
    const x = cx + dx,
      y = cy + dy;
    if (x < 1 || y < 1 || x > W - 2 || y > game.map.height - 2) continue;
    const k = y * W + x;
    if (sim.fog && !sim.explored[k]) continue;
    if (!sim.fog || sim.visible[k]) {
      const e = sim.entityAt(x, y);
      if (e?.hp > 0 && !e.carriedBy && sim.seen(e))
        return { region: 1, category: hostile(sim, e) ? 1 : 0, entity: e };
      continue;
    }
    const r = ghosts.find(r => sim.cells(r.type, r.x, r.y).some(c => c.x === x && c.y === y));
    if (!r) continue;
    const live = sim.entity(r.id);
    if (live?.hp > 0) return { region: 1, category: hostile(sim, live) ? 1 : 0, entity: live };
    return { region: 1, category: sim.relation(r.owner, sim.player) === 0 ? 3 : 2, owner: r.owner, type: r.type };
  }
  return { region: 1, category: 4 };
}
// What the pointer is over (0x444090 → DAT_00596edc +0x44 region).
export function hover() {
  const { sim, hud, pointer } = game;
  if (game.drag?.button === 0 && game.drag.moved && !game.placement && !game.action && game.hudMode !== 'paths')
    return { drag: true };
  const edge = hud.edgeAt(pointer.x, pointer.y);
  if (edge !== null) return { region: 2, edge, limits: limits() };
  if (!hud.inside(pointer.x, pointer.y)) {
    const keys = ARROWS.reduce((n, k, i) => n | (game.keys.has(k) << i), 0),
      key = KEY_EDGE[keys] ?? null;
    if (key !== null) return { region: 2, edge: key, limits: limits() };
  }
  const at = hud.minimapAt(pointer.x, pointer.y);
  if (at) return minimapHover(sim, at);
  if (hud.inside(pointer.x, pointer.y)) return { region: 2, edge: null };
  const world = toWorld(pointer.x, pointer.y),
    editing = game.hudMode === 'paths' ? game.routeSlot : -1;
  if (routeEndpoint(sim, world, { editing, action: game.action })) return { region: 8 };
  const hit = pickWorld(sim, world.x, world.y, remembered()),
    e = hit?.entity,
    r = hit?.record;
  if (e) return { region: hostile(sim, e) ? 5 : 4, entity: e };
  // A remembered object whose entity is gone: regions 6 / 7 by its owner's relation (0x422870).
  if (r) return { region: sim.relation(r.owner, sim.player) === 0 ? 7 : 6, owner: r.owner, type: r.type, record: r };
  return { region: 3 };
}

// The battle cursor this frame: { id, frame, hover }, or null while the pointer is off the canvas.
let last = null;
export function currentCursor() {
  if (!game.pointer || game.pointerOut || !game.hud?.cursor) return (last = null);
  const h = hover(),
    id = cursorFor(game.sim, pendingHot(), h),
    record = game.hud.cursor(id);
  if (!record) return (last = null);
  return (last = { id, frame: animateCursor(id, record, (performance.now() * 120) / 1000), hover: h });
}
// Mouse edge scrolling: the arrow the cursor shows over an edge hotspot.
export function edgeScroll() {
  if (!last || last.id > 7 || !game.pointer || game.pointerOut) return null;
  return game.hud.edgeAt(game.pointer.x, game.pointer.y) === null ? null : SCROLL[last.id];
}

// Shows the cursor as the canvas's CSS cursor (hud.cursorCss); the first value the browser
// accepts wins (image-set for high-DPI screens, then a plain image).
let shown = '';
export function showCursor(c) {
  const values = (c && game.hud.cursorCss(c.id, c.frame, devicePixelRatio || 1)) ?? ['none'],
    key = values[0];
  if (key === shown) return;
  shown = key;
  for (const v of values) {
    canvas.style.cursor = v;
    if (canvas.style.cursor) return;
  }
}
