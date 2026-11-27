// Camera, battlefield rendering (terrain, fog, units, effects) and the minimap.
import { BUILDINGS, BUILD_LIST, FACTORIES, GATHERERS, MINE } from '../simulation.mjs';
import { $, game } from './state.mjs';
import { canvas, ctx } from './canvas.mjs';
import { teamColor, paletteColor, loadImage, track } from './assets.mjs';
import { drawBeam, drawEffect, drawObject, drawProjectile } from './sprites.mjs';
import { anims } from './animation.mjs';
import { routeEndpoint, routePreview } from './route-controls.mjs';
import { settings } from './settings.mjs';
import { currentCursor, showCursor } from './cursor.mjs';
import { spyHint } from './spy-target.mjs';
import { saves, clock } from './saves.mjs';
import { inSight as entityInSight, visibleNow as entityVisibleNow, pruneSelection } from './visibility.mjs';

// The minimap is drawn offscreen and copied into the HUD's minimap window (sized by fitMinimap).
const minimap = document.createElement('canvas');
// The fog pass reads it back every refresh; CPU-backed contexts (here and the terrain image) keep
// that from waiting on the GPU.
const mini = minimap.getContext('2d', { willReadFrequently: true });

export function toWorld(x, y) {
  return {
    x: (x - game.width / 2) / game.camera.zoom + game.camera.x,
    y: (y - game.height / 2) / game.camera.zoom + game.camera.y,
  };
}
export function cellAt(x, y) {
  const p = toWorld(x, y);
  return { x: p.x / 48 - 0.5, y: p.y / 24 - 0.5 };
}
export function screenOf(e) {
  return {
    x: ((e.x + 0.5) * 48 - game.camera.x) * game.camera.zoom + game.width / 2,
    y: ((e.y + 0.5) * 24 - game.camera.y) * game.camera.zoom + game.height / 2,
  };
}
export function centerBase() {
  const p = game.sim.players[game.sim.player];
  game.camera.x = (p.x + 0.5) * 48;
  game.camera.y = (p.y + 0.5) * 24;
}
export function resize() {
  const r = $('viewport').getBoundingClientRect();
  game.width = Math.round(r.width);
  game.height = Math.round(r.height);
  const dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = game.width * dpr;
  canvas.height = game.height * dpr;
  game.hud?.resize(game.width, game.height);
  // Native has no zoom (no WM_MOUSEWHEEL; 0x538cb0's DirectInput mouse read ignores lZ): the world is
  // drawn 1:1 with the 640×480 screen, so it scales with the HUD's fit.
  game.camera.zoom = Math.min(game.width / 640, game.height / 480);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = false;
}

export function watchViewportSize() {
  new ResizeObserver(resize).observe($('viewport'));
}

// Native minimap (0x426cc0 layout, 0x427530 terrain, 0x427880 dots, 0x427e50 view frame): the
// map fitted into the HUD's window (128×96 at 640×480) keeping its aspect, each cell one colour (the terrain tile's RGB565 at
// record +8), then dots in layers — buildings, aircraft, ground units —
// sized by the type's class (payload 0x23a) from the map-size tables at 0x55bd44…, which hold
// [width, height] by map size for each resolution (byte [resolution + 3 · size]).
const rgb565 = c =>
  `rgb(${((c >> 11) * 8.23) | 0},${(((c >> 5) & 63) * 4.05) | 0},${((c & 31) * 8.23) | 0})`;
const DOTS = [
  {
    small: [
      [2, 2, 1, 1, 1, 1, 1],
      [2, 2, 1, 1, 1, 1, 1],
    ],
    medium: [
      [6, 4, 3, 3, 2, 2, 2],
      [5, 3, 2, 2, 2, 2, 2],
    ],
    large: [
      [10, 7, 5, 4, 4, 3, 3],
      [7, 5, 4, 3, 3, 2, 2],
    ],
    frame: [
      [27, 20, 15, 13, 11, 10, 9],
      [22, 15, 12, 9, 8, 7, 7],
    ],
  },
  {
    small: [
      [3, 2, 2, 1, 1, 1, 1],
      [3, 2, 2, 1, 1, 1, 1],
    ],
    medium: [
      [7, 5, 4, 3, 2, 2, 2],
      [6, 4, 3, 2, 2, 2, 2],
    ],
    large: [
      [13, 9, 6, 5, 4, 3, 3],
      [9, 7, 5, 4, 3, 2, 2],
    ],
    frame: [
      [40, 28, 23, 20, 16, 14, 13],
      [33, 24, 18, 15, 13, 11, 11],
    ],
  },
  {
    small: [
      [4, 3, 2, 2, 1, 1, 1],
      [4, 3, 2, 2, 1, 1, 1],
    ],
    medium: [
      [10, 6, 5, 4, 3, 3, 2],
      [10, 5, 4, 3, 2, 2, 2],
    ],
    large: [
      [16, 13, 9, 6, 5, 5, 4],
      [14, 7, 6, 5, 4, 3, 3],
    ],
    frame: [
      [66, 48, 36, 29, 25, 22, 19],
      [54, 37, 28, 24, 20, 17, 15],
    ],
  },
];
// The dots are rebuilt once per 15 simulation ticks (scheduler 0x55e958, task 0x65). A hit on one
// of the player's units (0x4281d0) blinks its dot red on the 1st and 3rd rebuild after it, normal
// on the 2nd; an order aimed at a unit (any owner) blinks it the same way in its own colour at ¾
// brightness. A new trigger restarts the count; a red blink stays red (0x428280).
const blinks = new Map();
function startBlink(id, dim) {
  const b = blinks.get(id);
  blinks.set(id, { n: 0, dim: b && !b.dim ? false : dim });
}
// Order feedback (0x42c210 adds, 0x42ca30 animates on the 1/120 s clock, at most 32): an order
// aimed at the ground plays sprites CONST 0x230 + 0…CONST 0x234 − 1 through the player's
// palette at the clicked point (0x42d4c0), one frame per 60 / count ticks. One aimed at a unit
// (not the one selected unit) blinks its minimap dot and draws its selection ellipse in palette
// bank 8 → 0 → 8, a step per 60/18 ticks, three times (0x42d260); bank n is the owner's colour at
// (8 − n)/8, bank 8 already the next player's. One aimed at a remembered object whose entity is
// gone (kind 2) flashes the record's ellipse the same way (0x42d380) until the record changes
// or is forgotten. A repeated target keeps its running feedback.
let feedback = [];
const ticks = () => (performance.now() * 120) / 1000;
export function orderFeedback(target, world, record = null) {
  if (feedback.length >= 32) return;
  const one = game.selected.length === 1 && game.sim.entity(game.selected[0]);
  if (record) {
    if (!feedback.some(f => f.id === record.id)) feedback.push({ id: record.id, record: true, at: ticks() });
    return;
  }
  if (target) {
    if (one?.id === target.id || feedback.some(f => f.id === target.id)) return;
    startBlink(target.id, true);
    feedback.push({ id: target.id, at: ticks() });
    return;
  }
  const x = Math.floor(world.x) - 24,
    y = Math.floor(world.y) - 12;
  if (one && Math.round(one.x) === Math.floor(world.x / 48) && Math.round(one.y) === Math.floor(world.y / 24)) return;
  if (!feedback.some(f => f.x === x && f.y === y)) feedback.push({ x, y, at: ticks() });
}
// 0x42c8b0 (event action 51): the same blink on a unit, whether selected or not.
export function blinkUnit(id) {
  if (feedback.length >= 32 || feedback.some(f => f.id === id)) return;
  startBlink(id, true);
  feedback.push({ id, at: ticks() });
}
// The running feedback's frame (ground) or ellipse bank (unit), null once it has ended.
function feedbackStep(f, now) {
  const t = now - f.at;
  if (f.id === undefined) {
    const n = game.hud.constant(0x234),
      frame = Math.floor((t * n) / 60);
    return frame < n ? frame : null;
  }
  const cycle = Math.floor(t / 53); // 16 steps of 60/18 ticks
  const live = game.sim.entity(f.id)?.hp > 0;
  if (cycle >= 3 || (f.record ? live || !memory.has(f.id) : !live)) return null;
  let step = 0;
  while (step < 15 && Math.floor(((step + 1) * 60) / 18) <= t - cycle * 53) step++;
  return step <= 8 ? 8 - step : step - 8;
}
const flashes = new Map();
function updateFeedback() {
  const now = ticks();
  flashes.clear();
  feedback = feedback.filter(f => {
    f.step = feedbackStep(f, now);
    if (f.step !== null && f.id !== undefined) flashes.set(f.id, f.step);
    return f.step !== null;
  });
}
function drawGroundFeedback() {
  spriteImage(game.hud.constant(0x230)); // loads its atlas before the first, half-second ring
  for (const f of feedback) {
    if (f.id !== undefined) continue;
    const c = tintedSprite(game.hud.constant(0x230) + f.step, teamColor(game.sim.player));
    if (c) ctx.drawImage(c, f.x, f.y);
  }
}
let dotList = [],
  dotRound = -1;
// Remembered stationary objects (records 0x42a630 / 0x42b320): kind 1 covers buildings and
// neutral scenery alike (mines, scraps, trees). While any cell of another player's object is
// in sight (0x4d8ef0) its look is copied — the entity with its grid stage and part frames.
// Out of sight the map draws that copy (0x42c070) and the minimap its dot (0x42abe0); a
// destroyed one is forgotten only once its area is seen again (0x42bb50).
const memory = new Map();
function inSight(r) {
  return entityInSight(game.sim, r);
}
function remember() {
  const { sim } = game;
  for (const e of sim.entities)
    if (e.hp > 0 && sim.type(e).kind === 1 && e.owner !== sim.player && inSight(e))
      // The copy drops the live target reference: it can lead back to the building (a cycle the
      // browser save cannot serialize), and a remembered look never fires anyway.
      memory.set(e.id, { ...e, autoTarget: null, anim: structuredClone(anims.get(e.id) ?? { parts: {} }) });
  for (const [id, r] of memory) if (!sim.entity(id) && inSight(r)) memory.delete(id);
}
export const remembered = () => [...memory.values()].filter(r => !inSight(r));
// Saved with the game (the browser save keeps the client's copies next to the simulation).
export const savedMemory = () => [...memory.values()];
export function restoreMemory(list) {
  memory.clear();
  if (!Array.isArray(list)) return;
  for (const r of list)
    if (
      r &&
      game.sim.types.has(r.type) &&
      game.sim.type(r).kind === 1 &&
      Number.isFinite(r.x) &&
      Number.isFinite(r.y) &&
      game.sim.inMap(Math.round(r.x), Math.round(r.y))
    )
      memory.set(r.id, { ...r, anim: r.anim?.parts ? r.anim : { parts: {} } });
}
// Other players' buildings and neutral scenery (mines, scraps, trees) draw live only while any
// of their cells is in sight; the player's own are drawn whenever merely explored.
export const visibleNow = e =>
  entityVisibleNow(game.sim, e);
function rebuildDots() {
  const { sim } = game,
    f = game.minimapFit,
    W = game.map.width,
    H = game.map.height,
    cx = x => f.x + Math.floor((x * f.w) / W),
    cy = y => f.y + Math.floor((y * f.h) / H),
    layer = e => (BUILDINGS.has(e.type) ? 0 : sim.airborne(e) ? 1 : 2);
  for (const e of sim.entities)
    if (e.hit) {
      e.hit = false;
      if (e.owner === sim.player) startBlink(e.id, false);
    }
  for (const [id, b] of blinks)
    if (b.n >= 3 || !sim.entity(id)) blinks.delete(id);
    else b.n++;
  remember();
  const shown = sim.entities.filter(
    e => e.hp > 0 && !e.carriedBy && sim.type(e).minimap > 0 && visibleNow(e),
  );
  dotList = [...shown, ...remembered().filter(r => sim.types.get(r.type).minimap > 0)]
    .sort((a, b) => layer(a) - layer(b))
    .map(e => {
      const cls = sim.type(e).minimap,
        dots = DOTS[f.res],
        [size, back] = cls >= 5 ? [dots.large, 2] : cls >= 3 ? [dots.medium, 1] : [dots.small, 0];
      return {
        x: cx(Math.round(e.x) - back),
        y: cy(Math.round(e.y) - back),
        w: size[0][f.k],
        h: size[1][f.k],
        color:
          blinks.get(e.id)?.n % 2 === 1 && !blinks.get(e.id).dim
            ? '#f00'
            : e.owner < 8
              ? teamColor(e.owner)
              : rgb565(sim.type(e).minimapColor),
        dim: blinks.get(e.id)?.n % 2 === 1 && blinks.get(e.id).dim,
        cx: cx(Math.round(e.x) - back) + (size[0][f.k] >> 1),
        cy: cy(Math.round(e.y) - back) + (size[1][f.k] >> 1),
        id: e.id,
      };
    });
}
// A wider map spans the window's width, a taller one its height; a square one fills it.
export function fitMinimap() {
  const { width: W, height: H } = game.map,
    { w: mw, h: mh } = game.hud.minimapSize(),
    big = Math.max(W, H),
    fit =
      W > H
        ? { w: mw, h: Math.floor((mw * H) / W) }
        : W < H
          ? { w: Math.floor((mh * W) / H), h: mh }
          : { w: mw, h: mh };
  minimap.width = mw;
  minimap.height = mh;
  fit.x = (mw - fit.w) >> 1;
  fit.y = (mh - fit.h) >> 1;
  fit.k = Math.max(0, Math.min(6, Math.floor(big / 32) - 2));
  fit.res = settings.resolution;
  game.minimapFit = fit;
  dotRound = -1;
}
export async function makeMinimap() {
  const { width: W, height: H } = game.map;
  fitMinimap();
  blinks.clear();
  memory.clear();
  pings = [];
  const raw = new DataView(
    await (await track(fetch(`/assets/raw/TERRAIN_${game.map.terrain.toUpperCase()}.bin`))).arrayBuffer(),
  );
  game.minimapImage = document.createElement('canvas');
  game.minimapImage.width = W;
  game.minimapImage.height = H;
  const c = game.minimapImage.getContext('2d', { willReadFrequently: true });
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const tile = game.map.tiles[y * W + x] & 4095;
      c.fillStyle = rgb565(raw.getUint16(12 + tile * 16 + 8, true));
      c.fillRect(x, y, 1, 1);
    }
}
// Minimap pixel → map cell, or null outside the fitted map.
export function minimapCell(px, py) {
  const f = game.minimapFit;
  if (!f || px < f.x || py < f.y || px >= f.x + f.w || py >= f.y + f.h) return null;
  return { x: ((px - f.x) * game.map.width) / f.w, y: ((py - f.y) * game.map.height) / f.h };
}
// Pings (0x4288b0 add, 0x428ba0 animate, 0x428cd0 draw): 8 slots; the GRAPH_SPR ring at
// CONST 0x238 (9212) plays its 0x240 (46) frames, one per 0x244 (8) ticks of 1/120 s, once,
// tinted red 0xf800 or green 0x7e0 and centred (0x23c × 0x23e = 47 × 47) on the unit's dot or
// the cell. A ping for a unit already pinged, or within 5 cells of one, is dropped unless forced;
// a forced ping into full slots replaces the least advanced one.
const PING = { first: 9212, frames: 46, ticks: 8, size: 47 };
let pings = [];
function drawPings(f, cx, cy) {
  const { sim } = game,
    now = performance.now() / 1000;
  for (const p of sim.pings?.splice(0) ?? []) {
    if (
      !p.force &&
      pings.some(
        q =>
          (p.unit && q.unit === p.unit) ||
          (Math.abs(q.cell.x - p.x) <= 5 && Math.abs(q.cell.y - p.y) <= 5),
      )
    )
      continue;
    if (pings.length >= 8) {
      if (!p.force) continue;
      pings.splice(pings.indexOf(pings.reduce((a, b) => (b.start > a.start ? b : a))), 1);
    }
    const dot = p.unit && dotList.find(d => d.id === p.unit);
    pings.push({
      cell: { x: p.x, y: p.y },
      unit: p.unit,
      at: dot ? { x: dot.cx, y: dot.cy } : { x: cx(p.x), y: cy(p.y) },
      color: p.green ? '#0f0' : '#f00',
      start: now,
    });
  }
  pings = pings.filter(p => {
    const frame = Math.floor(((now - p.start) * 120) / PING.ticks);
    if (frame >= PING.frames) return false;
    const c = tintedSprite(PING.first + frame, p.color);
    if (c) mini.drawImage(c, p.at.x - (PING.size >> 1), p.at.y - (PING.size >> 1));
    return true;
  });
}
export function drawMinimap() {
  const f = game.minimapFit,
    { sim } = game,
    W = game.map.width,
    H = game.map.height,
    cx = x => f.x + Math.floor((x * f.w) / W),
    cy = y => f.y + Math.floor((y * f.h) / H);
  mini.fillStyle = '#000';
  mini.fillRect(0, 0, minimap.width, minimap.height);
  mini.imageSmoothingEnabled = false;
  mini.drawImage(game.minimapImage, f.x, f.y, f.w, f.h);
  const round = Math.floor(sim.tickCount / 15);
  if (round !== dotRound) {
    dotRound = round;
    rebuildDots();
  }
  for (const d of dotList) {
    mini.fillStyle = d.color;
    mini.fillRect(d.x, d.y, d.w, d.h);
    if (d.dim) {
      mini.fillStyle = 'rgba(0,0,0,0.25)';
      mini.fillRect(d.x, d.y, d.w, d.h);
    }
  }
  // Fog pass (0x4276b0, unless fog is off, 0x3f61): over terrain and dots alike, each pixel's
  // cell blacks it out when unexplored and halves it (RGB565 c >> 1 & 0x7bef) when explored but
  // out of sight (fog of war, 0x3f65, on by default).
  if (sim.fog) {
    const img = mini.getImageData(f.x, f.y, f.w, f.h),
      p = img.data,
      half = (v, k) => (((Math.round(v / k) >> 1) * k) | 0);
    for (let py = 0; py < f.h; py++)
      for (let px = 0; px < f.w; px++) {
        const cell = Math.floor((py * H) / f.h) * W + Math.floor((px * W) / f.w),
          i = (py * f.w + px) * 4;
        if (sim.visible[cell]) continue;
        const seen = sim.explored[cell];
        p[i] = seen ? half(p[i], 8.23) : 0;
        p[i + 1] = seen ? half(p[i + 1], 4.05) : 0;
        p[i + 2] = seen ? half(p[i + 2], 8.23) : 0;
      }
    mini.putImageData(img, f.x, f.y);
  }
  drawPings(f, cx, cy);
  // View frame (0x427e50): a fixed box per map size (0x55bd14 / 0x55bd2c) one pixel left of the
  // view's cell, in the side's highlight colour (0x3a00: 0xfd60 humans, 0x279f robots). The box
  // fits the native view at the chosen resolution, so it is centred on ours.
  const human = sim.players[sim.player].faction !== 1,
    fw = DOTS[f.res].frame[0][f.k],
    fh = DOTS[f.res].frame[1][f.k],
    x0 = cx(game.camera.x / 48) - (fw >> 1),
    y0 = cy(game.camera.y / 24) - (fh >> 1);
  mini.strokeStyle = human ? 'rgb(255,174,0)' : 'rgb(33,243,255)';
  mini.lineWidth = 1;
  mini.strokeRect(x0 - 1 + 0.5, y0 + 0.5, fw - 1, fh - 1);
}

// Selected units, and the one under the pointer (0x5243xx: flag 2, or the hovered id).
const marked = e => game.selected.includes(e.id) || game.hovered === e.id;
function spriteImage(id, palette = 0) {
  const s = game.manifest.sprites[id];
  if (!s) return null;
  if (palette) {
    const im = loadImage(`/assets/colors/${id}-${palette}.png`);
    return im.complete && im.naturalWidth ? { im, sx: 0, sy: 0, w: s.width, h: s.height } : null;
  }
  const im = loadImage(`/assets/sprites/${s.page}.png`);
  return im.complete && im.naturalWidth ? { im, sx: s.x, sy: s.y, w: s.width, h: s.height } : null;
}
const dimmed = (hex, k) =>
  '#' + [1, 3, 5].map(i => Math.floor(parseInt(hex.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('');
// A greyscale sprite through a player's colour (the native remaps it with the owner's palette).
const tintedMarks = new Map();
function tintedSprite(id, color) {
  const key = `${id}:${color}`;
  let c = tintedMarks.get(key);
  if (c) return c;
  const sp = spriteImage(id);
  if (!sp) return null;
  c = document.createElement('canvas');
  c.width = sp.w;
  c.height = sp.h;
  const g = c.getContext('2d');
  g.drawImage(sp.im, sp.sx, sp.sy, sp.w, sp.h, 0, 0, sp.w, sp.h);
  g.globalCompositeOperation = 'multiply';
  g.fillStyle = color;
  g.fillRect(0, 0, sp.w, sp.h);
  g.globalCompositeOperation = 'destination-in';
  g.drawImage(sp.im, sp.sx, sp.sy, sp.w, sp.h, 0, 0, sp.w, sp.h);
  tintedMarks.set(key, c);
  return c;
}
// Power grid display (0x44cc30): placing a human building shows all of the player's grids; one
// selected human building that supplies power, or a Transmission Substation, shows its grid.
// Suppliers get a disc (payload 0x355, 0x42eef0) and each link a line in the owner's colour over
// a dark 0x4208 one, between cell centres (0x42f050).
function shownGrids() {
  const { sim } = game,
    human = type => sim.types.get(type)?.faction === 0;
  if (game.placement && human(game.placement.type))
    return new Set(
      sim
        .owned()
        .filter(e => e.grid !== undefined)
        .map(e => e.grid),
    );
  const e = game.selected.length === 1 && sim.entity(game.selected[0]);
  if (!e || e.grid === undefined || !BUILDINGS.has(e.type) || !human(e.type)) return null;
  const t = sim.type(e);
  return (t.powerSupply || 0) + sim.researchBonus(e, 'power') + sim.windSupply(e) || e.type === 24
    ? new Set([e.grid])
    : null;
}
function drawGrid(grids, sorted) {
  const { sim } = game;
  for (const e of sorted) {
    const t = sim.type(e);
    if (!grids.has(e.grid) || !(t.powerSupply || e.type === 24) || !t.disc) continue;
    const c = tintedSprite(t.disc, teamColor(e.owner));
    if (c) ctx.drawImage(c, e.x * 48 + t.drawX + t.marker.x, e.y * 24 + t.drawY + t.marker.y);
  }
  ctx.lineWidth = 1;
  for (const [a, b] of sim.powerLinks ?? []) {
    const p = sim.entity(a),
      q = sim.entity(b);
    if (!p || !q || !grids.has(p.grid)) continue;
    for (const [color, dy] of [
      ['#424142', 1],
      [teamColor(p.owner), 0],
    ]) {
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(p.x * 48 + 24, p.y * 24 + 12 + dy);
      ctx.lineTo(q.x * 48 + 24, q.y * 24 + 12 + dy);
      ctx.stroke();
    }
  }
}
// Ellipse sprite (INFOTIPO 0x20f; +2 + digit inside a control group) through the owner's colour.
// `bank`: an order-feedback flash (orderFeedback), drawn in that palette bank.
function drawMarker(e, bank) {
  const t = game.sim.type(e),
    m = t.marker;
  if (!m?.sprite) return;
  if (bank === 8 && e.owner >= 7) return; // past the player palette table
  const group = [...game.groups].findLast(([, ids]) => ids.includes(e.id))?.[0],
    color = bank === undefined ? teamColor(e.owner) : bank === 8 ? teamColor(e.owner + 1) : dimmed(teamColor(e.owner), (8 - bank) / 8),
    c = tintedSprite(m.sprite + (group !== undefined ? 2 + (Number(group) % 10) : 0), color);
  if (!c) return;
  ctx.globalAlpha = bank !== undefined || game.selected.includes(e.id) ? 1 : 0.6;
  ctx.drawImage(c, e.x * 48 + t.drawX + m.x, e.y * 24 + t.drawY + m.y + (e.alt ?? 0)); // 0x4d9c60 adds +0x3f
  ctx.globalAlpha = 1;
}
// HP bar (0x5275f0 / 0x527e30): sprite CONST 0x10 + class offset + lit segments, lit = hp·(N−1)/max
// + 1; a charge bar (CONST 0x14) 3 px below for own meters; the hovered unit uses palette 1.
const BAR_SEGMENTS = [8, 12, 30],
  BAR_OFFSET = [0, 9, 22],
  HP_BAR = 9049,
  CHARGE_BAR = 9102;
function charge(e) {
  const sim = game.sim,
    t = sim.type(e);
  if (e.owner !== sim.player) return null;
  if (GATHERERS.has(e.type)) return t.cargo ? (e.cargo ?? 0) / t.cargo : null;
  if (e.queue?.length) return e.queue[0].progress;
  if (e.researching)
    return (
      sim.researchPaid(e.owner, e.researching.id) / sim.researchInfo.get(e.researching.id).cost
    );
  if (e.spy) return Math.min(1, e.spy.progress / 25600);
  return sim.ability?.(e) && sim.energyMax(e) ? sim.energy(e) / sim.energyMax(e) : null;
}
function drawBars(e) {
  const t = game.sim.type(e),
    b = t.bar;
  if (!b || b.size > 2) return;
  const n = BAR_SEGMENTS[b.size],
    palette = game.selected.includes(e.id) ? 0 : 1,
    x = e.x * 48 + t.drawX + b.x,
    y = e.y * 24 + t.drawY + b.y + (e.alt ?? 0),
    lit = Math.floor((Math.max(0, e.hp) * (n - 1)) / e.maxHp) + 1,
    hp = spriteImage(HP_BAR + BAR_OFFSET[b.size] + lit, palette);
  if (hp) ctx.drawImage(hp.im, hp.sx, hp.sy, hp.w, hp.h, x, y, hp.w, hp.h);
  const c = charge(e);
  if (c === null) return;
  const bar = spriteImage(
    CHARGE_BAR + BAR_OFFSET[b.size] + Math.min(n, Math.floor(c * n)),
    palette,
  );
  if (bar) ctx.drawImage(bar.im, bar.sx, bar.sy, bar.w, bar.h, x, y + 3, bar.w, bar.h);
}

// Objects are listed at their anchor cell: a moving unit keeps the one it is leaving until the
// step ends (the occupant id moves in 0x4cbf60).
const anchor = e =>
  e.from
    ? { x: Math.round(e.from.x), y: Math.round(e.from.y) }
    : { x: Math.round(e.x), y: Math.round(e.y) };
// The map cells on screen.
export function screenCells() {
  return {
    left: Math.max(0, Math.floor((game.camera.x - game.width / 2 / game.camera.zoom) / 48)),
    right: Math.min(game.map.width - 1, Math.ceil((game.camera.x + game.width / 2 / game.camera.zoom) / 48)),
    top: Math.max(0, Math.floor((game.camera.y - game.height / 2 / game.camera.zoom) / 24)),
    bottom: Math.min(game.map.height - 1, Math.ceil((game.camera.y + game.height / 2 / game.camera.zoom) / 24)),
  };
}
// 0x437440: where a mining building may go — up to 32 mines from the remembered-object records
// (explored, live or remembered) in the rows and columns on screen, one cell beyond on each side.
const MINING = new Set([16, 17, 40, 41]);
export function mineSites() {
  const sim = game.sim,
    { left, right, top, bottom } = screenCells(),
    explored = m => !sim.fog || sim.cells(MINE, m.x, m.y).some(c => sim.inMap(c.x, c.y) && sim.explored[c.y * game.map.width + c.x]),
    sites = new Map();
  for (const r of remembered()) if (r.type === MINE && !(sim.entity(r.id)?.hp > 0)) sites.set(r.id, r);
  for (const e of sim.entities) if (e.type === MINE && e.hp > 0 && explored(e)) sites.set(e.id, e);
  return [...sites.values()]
    .filter(
      m =>
        m.x >= Math.max(1, left - 1) &&
        m.x <= Math.min(game.map.width - 2, right) &&
        m.y >= Math.max(1, top - 1) &&
        m.y <= Math.min(game.map.height - 2, bottom),
    )
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .slice(0, 32);
}
// 0x436740: a mining building's cell must be one of those mines exactly.
export const onMineSite = (type, x, y) =>
  !MINING.has(type) || mineSites().some(m => Math.round(m.x) === x && Math.round(m.y) === y);
export function render() {
  // A site selected after its Morpher's hand-off (pruneSelection) gets panel page 0 with no
  // buttons, and the pending command is dropped (0x43a0d0: 0x3adb = 0xffff).
  if (game.selected.length === 1 && game.sim.byId(game.selected[0])?.morphedInto)
    game.hudMenu = game.action = game.placement = null;
  game.selected = pruneSelection(game.sim, game.selected);
  ctx.fillStyle = '#050906';
  ctx.fillRect(0, 0, game.width, game.height);
  const { left, right, top, bottom } = screenCells();
  // Terrain is drawn in screen space with whole-pixel tile edges; scaled
  // fractional edges leave visible seams between the 48×24 tiles.
  const sx = x => Math.round((x * 48 - game.camera.x) * game.camera.zoom + game.width / 2),
    sy = y => Math.round((y * 24 - game.camera.y) * game.camera.zoom + game.height / 2);
  for (let y = top; y <= bottom; y++)
    for (let x = left; x <= right; x++) {
      const i = y * game.map.width + x;
      const raw = game.map.tiles[i],
        tile = raw & 4095,
        x0 = sx(x),
        y0 = sy(y),
        w = sx(x + 1) - x0,
        h = sy(y + 1) - y0;
      // Editor.exe 0x42c75a branches to the reversed blitter 0x42d7a0.
      if (raw & 0x4000) {
        ctx.save();
        ctx.translate(x0 + w, y0);
        ctx.scale(-1, 1);
        ctx.drawImage(
          game.terrainImage,
          (tile % 32) * 48,
          Math.floor(tile / 32) * 24,
          48,
          24,
          0,
          0,
          w,
          h,
        );
        ctx.restore();
      } else
        ctx.drawImage(
          game.terrainImage,
          (tile % 32) * 48,
          Math.floor(tile / 32) * 24,
          48,
          24,
          x0,
          y0,
          w,
          h,
        );
    }
  // Fog: one alpha pixel per cell, scaled with smoothing for the original's soft edges.
  if (game.sim.fog) {
    if (game.fogCanvas?.width !== game.map.width) {
      game.fogCanvas = document.createElement('canvas');
      game.fogCanvas.width = game.map.width;
      game.fogCanvas.height = game.map.height;
    }
    const fc = game.fogCanvas.getContext('2d'),
      img = fc.createImageData(game.map.width, game.map.height);
    for (let i = 0; i < game.sim.visible.length; i++)
      img.data[i * 4 + 3] = game.sim.visible[i] ? 0 : game.sim.explored[i] ? 150 : 255;
    fc.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(
      game.fogCanvas,
      sx(0),
      sy(0),
      sx(game.map.width) - sx(0),
      sy(game.map.height) - sy(0),
    );
    ctx.imageSmoothingEnabled = false;
  }
  ctx.save();
  ctx.translate(game.width / 2, game.height / 2);
  ctx.scale(game.camera.zoom, game.camera.zoom);
  ctx.translate(-game.camera.x, -game.camera.y);
  remember();
  const inView = e => e.x >= left - 6 && e.x <= right + 6 && e.y >= top - 12 && e.y <= bottom + 12,
    ghosts = remembered().filter(inView);
  // 0x4d8ef0 does not check Stealth: another side's cloaked Fighter is drawn in sight, fading
  // out to level 8 (animation.mjs), though nothing may select or target it.
  const cloaked = e => e.type === 10 && e.active && game.sim.seen({ owner: 8, x: e.x, y: e.y });
  const sorted = [
    ...game.sim.entities.filter(e => e.hp > 0 && (visibleNow(e) || cloaked(e)) && inView(e)),
    ...ghosts,
  ].sort((a, b) => {
    const p = anchor(a),
      q = anchor(b);
    return p.y - q.y || p.x - q.x;
  });
  updateFeedback();
  const grids = shownGrids();
  if (grids) drawGrid(grids, sorted);
  // Native draw lists (0x5241d0), each filled row by row and cell by cell: 0 mines, 1 ground
  // ellipses, 2 ground objects (bars, shadow, body), 3 air shadows, 7 air ellipses, 8 aircraft
  // (bars, body). Effects and projectiles go first into the list of their type (payload 0x168).
  const lists = Array.from({ length: 10 }, () => []),
    seen = o => game.sim.seen({ owner: 8, x: o.x, y: o.y }),
    layer = type => game.sim.types.get(type)?.drawLayer ?? 9;
  const attachedFires = [...game.sim.idMap.values()].filter(e => e.hp > 0 && e.burn?.type).map(e => {
    const b = e.burn, t = game.sim.types.get(b.type);
    return { type: b.type, start: b.start, loop: true,
      x: (b.px - t.drawX) / 48 - 0.5, y: (b.py - t.drawY) / 24 - 0.5 };
  });
  // A Domination link (0x4d53d0 case 0x59/0x5a, state 0x88) loops on its unit's fire point, lifted
  // with the unit's altitude +0x3f (0x4f0b80), and hides while the unit is carried.
  const links = game.sim.entities.filter(e => e.hp > 0 && e.linkStart !== undefined && !e.carriedBy).map(e => {
    const t = game.sim.type(e);
    return { type: t.ground === false ? 0x5a : 0x59, start: e.linkStart, loop: true,
      x: e.x + (t.drawX + t.fireX) / 48 - 0.5, y: e.y + (t.drawY + t.fireY + (e.alt ?? 0)) / 24 - 0.5 };
  });
  for (let fx of [...game.sim.effects, ...attachedFires, ...links]) {
    // A shield sits on its unit's fire point plus its own draw offset (0x4f0dd0).
    const u = fx.shieldOf !== undefined && game.sim.entity(fx.shieldOf);
    if (u) {
      const t = game.sim.type(u);
      fx = { ...fx, x: u.x + (t.drawX + t.fireX) / 48 - 0.5, y: u.y + (t.drawY + t.fireY) / 24 - 0.5 };
    }
    if (seen(fx)) lists[Math.min(9, layer(fx.type))].push(() => drawEffect(fx));
  }
  // Own and allied shots draw over fog too (0x52abc0 → 0x4d8ef0), e.g. a falling ICBM.
  for (const p of game.sim.projectiles)
    if (!p.pendingImpact && (game.sim.relation(p.owner, game.sim.player) === 2 || seen(p)))
      lists[Math.min(9, layer(p.type))].push(() => drawProjectile(p));
  // A beam is drawn while the player sees the target end (0x4d8ef0 on the beam entity there).
  for (const b of game.sim.beams ?? []) {
    const tg = game.sim.entity(b.targetId);
    if (!b.flame && tg && seen(tg)) lists[9].push(() => drawBeam(b));
  }
  // Land Mines and Freeze Devices as the viewer sees them (sim mineFrame).
  for (const m of game.sim.mines ?? []) {
    const f = game.sim.mineFrame(m, game.sim.player), type = m.freeze ? 205 : 79;
    if (f) lists[Math.min(9, layer(type))].push(() =>
      drawEffect({ type, x: m.x, y: m.y, anim: f.anim, start: game.sim.tickCount - f.idx }));
  }
  // Cloud bodies loop animation 0; their separate transparency sequence fades in (state 0x89).
  for (const c of game.sim.clouds ?? []) {
    const type = c.leak ? 0xab : c.gas ? 0x5d : 0xa2;
    if (seen(c)) lists[Math.min(9, layer(type))].push(() =>
      drawEffect({ type, x: c.x, y: c.y, start: c.start ?? game.sim.tickCount, loop: true,
        fading: c.fadeAnimation !== undefined, opacityStart: c.fadeStart }));
  }
  for (const e of sorted) {
    if (ghosts.includes(e)) {
      if (flashes.has(e.id)) lists[1].push(() => drawMarker(e, flashes.get(e.id)));
      lists[2].push(() => drawObject(e, { state: e.anim, fog: true }));
      continue;
    }
    // A camouflaged Raider is drawn as type 51, an Abominable in its side's colours (0x4d8810).
    const shown = game.sim.camouflaged(e) ? { ...e, type: 51 } : e,
      air = game.sim.airborne(e),
      mark = marked(e);
    // A flashing order target draws only its flash ellipse (0x5241d0 → 0x42d260).
    if (flashes.has(e.id)) lists[air ? 7 : 1].push(() => drawMarker(e, flashes.get(e.id)));
    else if (mark) lists[air ? 7 : 1].push(() => drawMarker(e));
    if (mark) lists[air ? 8 : 2].push(() => drawBars(e));
    if (air) {
      lists[3].push(() => drawObject(shown, { only: 'shadow' }));
      lists[8].push(() => drawObject(shown, { only: 'body' }));
    } else lists[e.type === MINE ? 0 : 2].push(() => drawObject(shown));
  }
  for (const list of lists) for (const draw of list) draw();
  drawGroundFeedback();
  drawRoutes();
  if (game.placement) {
    const p = cellAt(game.pointer.x, game.pointer.y),
      x = Math.round(p.x),
      y = Math.round(p.y),
      ok =
        onMineSite(game.placement.type, x, y) &&
        game.sim.canPlace(game.placement.type, x, y, game.sim.player, game.selected),
      t = game.sim.types.get(game.placement.type),
      ghost = { x, y, type: game.placement.type, owner: game.sim.player, progress: 1, hp: 1, maxHp: 1, id: 0 };
    // 0x4375e0: a mining building's silhouette stands on each of those mines, its palette
    // switching between banks 4 and 6 every CONST 0x39c ticks of 1/120 s (0x435d80).
    if (MINING.has(ghost.type)) {
      const ticks = ((performance.now() - (game.placement.at ?? 0)) * 120) / 1000,
        dim = Math.floor(ticks / game.hud.constant(0x39c)) % 2 === 1;
      for (const m of mineSites())
        drawObject(
          { ...ghost, x: Math.round(m.x), y: Math.round(m.y) },
          dim ? { suffix: '-b6' } : { fog: true },
        );
    }
    // The ghost itself is drawn opaque, intact (stage 7), under the cell marks (0x435f60).
    drawObject(ghost, { stage: game.manifest.unitImages[ghost.type]?.intact });
    // Only the building cells (footprint 1) are marked; work cells stay clear (0x436740).
    ctx.fillStyle = ok ? '#94c75566' : '#f06b5566';
    (t.footprintMask || []).forEach((v, i) => {
      if (v === 1) ctx.fillRect((x + Math.floor(i / 8) - 3) * 48, (y + (i % 8) - 4) * 24, 48, 24);
    });
    // A human ghost links to up to 32 grid buildings within its sight range whose own sight
    // range reaches the cursor cell (0x42d850), drawn like the grid links (0x42f240).
    if (t.faction === 0) {
      const sim = game.sim,
        cell = { x, y };
      sim.entities
        .filter(
          e =>
            e.hp > 0 &&
            e.grid !== undefined &&
            sim.type(e).faction === 0 &&
            sim.seen(e) &&
            sim.inRange(cell, e, t.sightRange) &&
            sim.inRange(e, cell, sim.sight(e)),
        )
        .slice(0, 32)
        .forEach(e => {
          for (const [color, dy] of [
            ['#424142', 1],
            [teamColor(e.owner), 0],
          ]) {
            ctx.strokeStyle = color;
            ctx.beginPath();
            ctx.moveTo(e.x * 48 + 24, e.y * 24 + 12 + dy);
            ctx.lineTo(x * 48 + 24, y * 24 + 12 + dy);
            ctx.stroke();
          }
        });
    }
  }
  // Land Mine / Freeze Device targeting reuses the ghost (0x435f60 types 0x4f / 0xcd): the
  // device on every site cell, then each cell's own mark, all red when the site is refused.
  if (game.action === 'landMine' || game.action === 'freezeDevices') {
    const p = cellAt(game.pointer.x, game.pointer.y),
      type = game.action === 'landMine' ? 79 : 205,
      site = game.sim.mineSiteCells(type === 205, Math.round(p.x), Math.round(p.y), game.sim.player, game.selected);
    for (const c of site.cells) {
      drawObject({ x: c.x, y: c.y, type, owner: game.sim.player, progress: 1, hp: 1, maxHp: 1, id: 0 });
      ctx.fillStyle = c.ok && site.ok ? '#94c75566' : '#f06b5566';
      ctx.fillRect(c.x * 48, c.y * 24, 48, 24);
    }
  }
  ctx.restore();
  if (game.drag?.button === 0 && game.drag.moved && !game.placement) {
    const x = Math.min(game.drag.x, game.pointer.x),
      y = Math.min(game.drag.y, game.pointer.y);
    ctx.fillStyle = '#a6c97818';
    ctx.strokeStyle = '#c4de9b';
    ctx.fillRect(
      x,
      y,
      Math.abs(game.pointer.x - game.drag.x),
      Math.abs(game.pointer.y - game.drag.y),
    );
    ctx.strokeRect(
      x,
      y,
      Math.abs(game.pointer.x - game.drag.x),
      Math.abs(game.pointer.y - game.drag.y),
    );
  }
  const hud = hudState();
  game.hud?.draw(ctx, hud);
  showCursor(hud.cursor);
}

// 0x4c3070–0x4c3640: dim endpoints, hovered route, then the edited route
// and its pending point. These lists are independent of temporary unit waypoints.
function drawRoutes() {
  const sim = game.sim, editing = game.hudMode === 'paths' ? game.routeSlot : -1,
    world = toWorld(game.pointer.x, game.pointer.y),
    inside = game.hud?.inside(game.pointer.x, game.pointer.y),
    hit = inside ? null : routeEndpoint(sim, world, { editing, action: game.action }),
    lists = sim.routes?.[sim.player] ?? [];
  const marker = (p, slot, index, dim = false) => {
    const sp = spriteImage(game.hud.constant(0x340), dim ? 4 : 0);
    if (sp) ctx.drawImage(sp.im, sp.sx, sp.sy, sp.w, sp.h, p.x * 48, p.y * 24, sp.w, sp.h);
    game.hud.routeLabel(ctx, slot, index, p.x * 48, p.y * 24, dim);
  };
  const line = (a, b, selected) => {
    ctx.strokeStyle = selected ? '#ffffff' : '#848284'; // RGB565 0xffff / 0x8410
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(a.x * 48 + 24, a.y * 24 + 12);
    ctx.lineTo(b.x * 48 + 24, b.y * 24 + 12);
    ctx.stroke();
  };
  const full = (slot, preview = null) => {
    const points = lists[slot]?.points ?? [];
    for (let i = 1; i < points.length; i++) line(points[i - 1], points[i], slot === editing);
    if (preview && points.length) line(points.at(-1), preview, true);
    points.forEach((p, i) => marker(p, slot, i));
    if (preview) marker(preview, slot, points.length);
  };
  for (let slot = 11; slot >= 0; slot--) {
    const points = lists[slot]?.points;
    if (slot === editing || slot === hit?.slot || !points || points.length < 2) continue;
    marker(points[0], slot, 0, true);
    marker(points.at(-1), slot, points.length - 1, true);
  }
  if (hit) full(hit.slot);
  if (editing >= 0) full(editing, inside ? null : routePreview(sim, editing, world, hit));
}

// Everything the HUD needs to draw one frame (see hud.mjs).
export function hudState() {
  const p = game.sim.players[game.sim.player],
    cursor = currentCursor(),
    w = game.map.width * 48,
    h = game.map.height * 24;
  return {
    sim: game.sim,
    selected: game.selected,
    menu: game.hudMenu,
    options: game.hudOptions,
    mode: game.hudMode,
    routeSlot: game.routeSlot,
    color: p.color,
    maintenance: p.maintenance ?? 100,
    action: game.action,
    exploring: game.exploring,
    faction: p.faction,
    credits: p.credits,
    player: p,
    paused: game.sim.paused,
    messages: game.messages,
    settings,
    saves: saves.map(s => s.name),
    clock: clock(game.sim.time),
    minimap,
    pointer: cursor && game.pointer,
    cursor,
    spyHint: cursor && spyHint(cursor.hover),
    view: {
      x: (game.camera.x - game.width / 2 / game.camera.zoom) / w,
      y: (game.camera.y - game.height / 2 / game.camera.zoom) / h,
      w: game.width / game.camera.zoom / w,
      h: game.height / game.camera.zoom / h,
    },
    colorOf: e =>
      game.manifest.unitImages[e.type]?.colors > 1 ? paletteColor(e) : 0,
    buildList: e => BUILD_LIST[e.type],
    factory: e => e.progress >= 1 && FACTORIES[e.type],
    isBuilding: e => BUILDINGS.has(e.type),
    gatherer: e => GATHERERS.has(e.type),
  };
}
