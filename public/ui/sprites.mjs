// Drawing units and buildings from their atlases, plus outlines and thumbnails.
import { BUILDINGS, BUILDERS } from '../simulation.mjs';
import { game } from './state.mjs';
import { ctx } from './canvas.mjs';
import { atlas } from './assets.mjs';
import { PART1_SHOWN, animate, offsetOf } from './animation.mjs';

// Native 0x4fd570: construction stage from percent (table 0x55f000), then 7 intact,
// 8–9 damage by HP quarter (table 0x55f068).
const BUILD_STAGE = p =>
  p < 25 ? 0 : p < 38 ? 1 : p < 50 ? 2 : p < 63 ? 3 : p < 75 ? 4 : p < 88 ? 5 : 6;
export function stageOf(e, info) {
  if (e.progress < 1) return BUILD_STAGE(Math.floor(e.progress * 100));
  if (e.owner === 8 || info.intact !== 7) return info.intact;
  return [9, 8, 8, 7, 7][Math.floor((e.hp * 4) / e.maxHp)];
}
// Parts a building hides while below three quarters of its HP (0x4fd570, HP quarter < 3).
const DAMAGED_HIDE = {
  12: [0, 1],
  16: [0],
  21: [0],
  23: [0],
  24: [0],
  37: [1],
  40: [2, 3],
  41: [0],
  42: [0],
  43: [0],
  44: [0],
  45: [0],
  48: [1, 2],
};
// Objects that show exactly one part (0x4fd570): trees only their flames while burning, a mine
// its richness (> 25) and ore type, scraps their remaining quarter.
function singlePart(e) {
  if (e.type >= 224 && e.type <= 254) return e.fire === 5 || e.fire === 6 ? undefined : -1;
  if (e.type === 255) return (e.richness > 25 ? 1 : 0) + (e.oreType ? 2 : 0);
  if (e.type === 256 && e.maxHp) {
    const q = e.hp / e.maxHp;
    return q > 0.75 ? 0 : q > 0.5 ? 1 : q > 0.25 ? 2 : 3;
  }
}
// Native draw origin (0x4d3ce0): cell·(48,24) + INFOTIPO offset; parts add their record (x,y).
export function drawParts(e, t, info, color, { bob = 0, dir = 0, state, partDir = {} } = {}) {
  if (!info.parts?.length) return;
  const im = atlas(e.type, color, '-p');
  if (!im?.complete || !im.naturalWidth) return;
  const st = state ?? (e.id ? animate(e, t, info) : { parts: {} }),
    body = info.parts[0],
    only = singlePart(e);
  for (const part of [...info.parts].sort((a, b) => b.shadow - a.shadow)) {
    // Creation (native 0x4d1870) shows part 0, plus part 1 for the game.types below; while
    // building, the Builder hides its body and shows the crane part instead (0x4e3060).
    const craning = BUILDERS.has(e.type) && e.craneAnim !== undefined && st.parts[1]?.anim === e.craneAnim,
      damaged = BUILDINGS.has(e.type) && Math.floor((e.hp * 4) / e.maxHp) < 3,
      shown =
        BUILDINGS.has(e.type) || e.owner === 8
          ? part.visible && !(damaged && DAMAGED_HIDE[e.type]?.includes(part.slot))
          : part.shadow ||
            (part.slot === 0 && !craning) ||
            (part.slot === 1 && (PART1_SHOWN.has(e.type) || craning));
    if (only !== undefined ? part.slot !== only : !shown) continue;
    const a = part.shadow && part.count === body.count ? st.parts[body.slot] : st.parts[part.slot],
      off = offsetOf(t, a);
    if (off === 0xfc) continue;
    const d = partDir[part.slot] ?? (part.slot === 1 && e.dir1 !== undefined ? e.dir1 : dir),
      col = d > 8 ? 16 - d : d,
      k = off + (part.directional ? col : 0);
    if (k >= part.count) continue;
    const x = e.x * 48 + t.drawX + part.x,
      y = e.y * 24 + t.drawY + part.y + (part.shadow ? 0 : bob),
      mirror = d > 8; // 0x4d8810 mirrors every part past south, directional or not
    ctx.save();
    ctx.translate(mirror ? x + part.cw : x, y);
    if (mirror) ctx.scale(-1, 1);
    ctx.drawImage(
      im,
      (k % part.cols) * part.cw,
      part.top + Math.floor(k / part.cols) * part.ch,
      part.cw,
      part.ch,
      0,
      0,
      part.cw,
      part.ch,
    );
    ctx.restore();
  }
}
export function drawObject(e, { color = game.sim.players[e.owner]?.color ?? 0, alpha = 1, stage } = {}) {
  const info = game.manifest.unitImages[e.type],
    t = game.sim.types.get(e.type);
  if (!info || !t) return null;
  ctx.globalAlpha = alpha;
  let rect = null;
  if (info.kind === 'building') {
    const im = atlas(e.type, color);
    if (!im?.complete || !im.naturalWidth) {
      ctx.globalAlpha = 1;
      return null;
    }
    const x = e.x * 48 + info.ox,
      y = e.y * 24 + info.oy,
      st = stage ?? stageOf(e, info);
    ctx.drawImage(im, 0, st * info.ch, info.cw, info.ch, x, y, info.cw, info.ch);
    rect = { x, y, w: info.cw, h: info.ch };
    // The HQ radar (part 0) points into the wind (0x4fd570 case 0xc).
    const partDir = e.type === 12 ? { 0: game.sim.wind?.dir ?? 0 } : {};
    // Parts stay on the damaged grids (8–9) too; DAMAGED_HIDE drops the broken ones.
    if (e.progress >= 1 && st >= info.intact) drawParts(e, t, info, color, { partDir });
  } else {
    const p = info.parts[0];
    if (!p) {
      ctx.globalAlpha = 1;
      return null;
    }
    const bob = game.sim.airborne?.(e) ? Math.round(Math.sin(game.sim.time * 2.5 + e.id) * 2) : 0;
    drawParts(e, t, info, color, { bob, dir: e.dir || 0 });
    rect = { x: e.x * 48 + t.drawX + p.x, y: e.y * 24 + t.drawY + p.y + bob, w: p.cw, h: p.ch };
  }
  ctx.globalAlpha = 1;
  return rect;
}
// Effects and projectiles are centred on their cell and play animation 0 (projectiles loop it).
function drawFlying(o, idx) {
  const info = game.manifest.unitImages[o.type],
    t = game.sim.types.get(o.type);
  if (!info?.parts?.length || !t?.animFrames) return;
  const state = { parts: { 0: { anim: 0, idx } } };
  const x = o.x + 0.5 + (o.px ?? 0) / 48,
    y = o.y + 0.5 + (o.py ?? 0) / 24;
  drawParts({ type: o.type, x, y }, t, info, 0, { dir: o.dir ?? 0, state });
}
export function drawEffect(fx) {
  drawFlying(fx, game.sim.tickCount - fx.start);
}
export function drawProjectile(p) {
  const t = game.sim.types.get(p.type),
    frames = t?.animFrames ?? [],
    start = t?.animStart?.[0] ?? 0;
  let length = 0;
  while (frames[start + length] !== undefined && frames[start + length] < 0xfd) length++;
  const dir = (Math.round(Math.atan2(p.ty - p.y, p.tx - p.x) / (Math.PI / 8)) + 20) % 16;
  drawFlying({ ...p, dir }, (game.sim.tickCount - p.start) % Math.max(1, length));
}
// Selection centre and radii: unit cell centre, or the building's footprint (payload 700 mask).
export function outline(e) {
  const t = game.sim.type(e);
  if (BUILDINGS.has(e.type) && t.footprintMask) {
    let c0 = 6,
      c1 = 0,
      r0 = 8,
      r1 = 0;
    t.footprintMask.forEach((v, i) => {
      if (!v) return;
      const c = Math.floor(i / 8),
        r = i % 8;
      c0 = Math.min(c0, c);
      c1 = Math.max(c1, c);
      r0 = Math.min(r0, r);
      r1 = Math.max(r1, r);
    });
    return {
      x: (e.x + (c0 + c1 + 1) / 2 - 3) * 48,
      y: (e.y + (r0 + r1 + 1) / 2 - 4) * 24,
      rx: (c1 - c0 + 1) * 30,
      ry: (r1 - r0 + 1) * 15,
    };
  }
  const r = Math.max(14, (t.extentX || 24) / 2);
  return { x: e.x * 48 + 24, y: e.y * 24 + 12, rx: r, ry: r / 2 };
}
// One representative frame on a small canvas (portraits, buttons, reference cards).
export function thumbnail(type, color, size = 64) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const info = game.manifest.unitImages[type],
    building = info?.kind === 'building',
    im = atlas(type, color, building ? '' : '-p');
  if (!info || !im) return c;
  const paint = () => {
    const g = c.getContext('2d'),
      p = info.parts?.[0],
      cw = building ? info.cw : p.cw,
      ch = building ? info.ch : p.ch,
      sx = building ? 0 : (p.directional ? 6 : 0) * p.cw,
      sy = building ? info.intact * info.ch : p.top,
      k = Math.min(size / cw, size / ch, 1.5);
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, size, size);
    g.drawImage(im, sx, sy, cw, ch, (size - cw * k) / 2, (size - ch * k) / 2, cw * k, ch * k);
  };
  if (im.complete && im.naturalWidth) paint();
  else im.addEventListener('load', paint, { once: true });
  return c;
}
