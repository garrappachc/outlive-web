// Drawing units and buildings from their atlases, plus outlines and thumbnails.
import { BUILDINGS, BUILDERS } from '../simulation.mjs';
import { game } from './state.mjs';
import { ctx } from './canvas.mjs';
import { atlas, paletteColor } from './assets.mjs';
import { drawTintedSprite, drawTranslucentSprite, drawDisplacedSprite, cloudTransparency } from './effect-blend.mjs';
import { PART1_SHOWN, animate, offsetOf, fadeLevel } from './animation.mjs';

// Native 0x4fd570: construction stage from percent (table 0x55f000), then 7 intact,
// 8–9 damage by HP quarter (table 0x55f068).
const BUILD_STAGE = p =>
  p < 25 ? 0 : p < 38 ? 1 : p < 50 ? 2 : p < 63 ? 3 : p < 75 ? 4 : p < 88 ? 5 : 6;
export function stageOf(e, info) {
  if (e.progress < 1) return BUILD_STAGE(Math.floor(e.progress * 100));
  if (e.owner === 8 || info.intact !== 7) return info.intact;
  return [9, 8, 8, 7, 7][Math.floor((e.hp * 4) / e.maxHp)];
}
// Parts a building hides while below three quarters of its HP (0x4fd570, HP quarter < 3). The
// Defense Tower and both cannons (18/42/43) share that function's case 0x12, which has no such
// check — their turret part stays visible on the damaged grids, aiming as usual.
const DAMAGED_HIDE = {
  12: [0, 1],
  16: [0],
  21: [0],
  23: [0],
  24: [0],
  37: [1],
  40: [2, 3],
  41: [0],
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
// Native draw origin (0x4d3ce0): cell·(48,24) + INFOTIPO offset; parts add their record (x,y)
// and the takeoff height +0x3f (0x4d8810), shadows do not (0x4d8cb0). `only` picks the shadow
// or the body, which aircraft draw in separate lists.
export function drawParts(e, t, info, color, { alt = 0, dir = 0, state, partDir = {}, only, transparency = 0, fog = false, column, hologram = false, suffix } = {}) {
  if (!info.parts?.length) return;
  const im = atlas(e.type, color, suffix ? `-p${suffix}` : fog && t.paletteVariants ? '-p-fog' : transparency ? `-p${transparency}` : '-p');
  if (!im?.complete || !im.naturalWidth) return;
  const st = state ?? (e.id ? animate(e, t, info) : { parts: {} }),
    single = singlePart(e),
    fade = e.type === 10 ? fadeLevel(t, st) : 0,
    transforming = e.order?.kind === 'freezeDevices' && e.order.animation !== undefined,
    craning =
      BUILDERS.has(e.type) && e.craneAnim !== undefined && st.parts[1]?.anim === e.craneAnim,
    damaged = BUILDINGS.has(e.type) && Math.floor((e.hp * 4) / e.maxHp) < 3,
    // Creation (native 0x4d1870) shows part 0, plus part 1 for the game.types below; while
    // building, the Builder hides its body and shows the crane part instead (0x4e3060). The
    // Heavy Tank's part 1 is its invulnerability glow, visible only while active (0x4fd570).
    shown = slot =>
      transforming ? slot === 1 : single !== undefined
        ? slot === single
        : [138, 139, 169, 170].includes(e.type)
          ? slot < 2
        : BUILDINGS.has(e.type) || (e.owner === 8 && info.kind === 'building')
          ? info.parts.some(p => p.slot === slot && p.visible) &&
            !(damaged && DAMAGED_HIDE[e.type]?.includes(slot))
          : (slot === 0 && !craning) ||
            (slot === 1 && (PART1_SHOWN.has(e.type) || craning || (e.type === 7 && e.active))),
    // 0x4fd570 links the Heavy Tank glow's displayed facing to part 0.
    facing = slot => partDir[slot] ?? (slot === 1 && e.type !== 7 && e.dir1 !== undefined ? e.dir1 : dir);
  for (const part of [...info.parts].sort((a, b) => b.shadow - a.shadow)) {
    if (only && (only === 'shadow') !== !!part.shadow) continue;
    let off, d, col;
    if (part.shadow) {
      // 0x4d8cb0: shadow source 255 → part 0's facing alone; else the source part's frame and,
      // when that part is directional, its facing (mirrored past south).
      const src = transforming ? 255 : (t.shadowPart ?? 255);
      if (src === 255) {
        off = 0;
        d = dir;
        col = d > 8 ? 16 - d : d;
      } else {
        const sp = info.parts.find(p => p.slot === src);
        if (!sp || !shown(src)) continue;
        off = offsetOf(t, st.parts[src]);
        d = sp.directional ? facing(src) : 0;
        col = d > 8 ? 16 - d : d;
      }
    } else {
      if (!shown(part.slot)) continue;
      off = offsetOf(t, st.parts[part.slot]);
      d = facing(part.slot);
      col = column ?? (part.directional ? (d > 8 ? 16 - d : d) : 0);
    }
    if (e.type === 256) off = (e.scrapVariant ?? 0) * 4;
    if (off === 0xfc) continue;
    const k = off + col;
    if (k >= part.count) continue;
    const x = e.x * 48 + t.drawX + part.x,
      y = e.y * 24 + t.drawY + part.y + (part.shadow ? 0 : alt),
      mirror = d > 8; // 0x4d8810 mirrors every part past south, directional or not
    // 0x4d8cb0: a shadow takes level (source part level >> 1) + 4 (8 hides both), so 4 for a
    // solid unit and 6 for a hologram its side sees (also from slot 5 alone).
    // ponytail: shadows are baked at level 4, so a lighter one scales its alpha.
    if (fade >= 8) continue;
    const shade = hologram ? 6 : (fade >> 1) + 4;
    ctx.save();
    if (part.shadow && shade > 4) ctx.globalAlpha *= (8 - shade) / 4;
    ctx.translate(mirror ? x + part.cw : x, y);
    if (mirror) ctx.scale(-1, 1);
    // Render modes (0x4d8810): 2 tints part 0 with payload 0x166; 3 and 4 refract behind part 0;
    // 4 tints the other parts with payload 0x166.
    const mode = t.renderMode,
      refract = (mode === 3 || mode === 4) && part.slot === 0,
      tint = (mode === 2 && part.slot === 0) || (mode === 4 && part.slot !== 0),
      mask = refract || tint ? atlas(e.type, 0, '-mask') : null;
    if (mask?.complete && mask.naturalWidth) {
      (refract ? drawDisplacedSprite : drawTintedSprite)(ctx, mask, (k % part.cols) * part.cw,
        part.top + Math.floor(k / part.cols) * part.ch, part.cw, part.ch, t.renderColor);
    } else if ((hologram || fade) && !part.shadow) {
      // 0x4d8810: a hologram its side sees takes level ((part flags >> 2) & 7) + 4, a stealthed
      // Fighter its fade level, and that level's palette bank (bank 1 for two-bank palettes),
      // blended like clouds (0x5344d0).
      const level = hologram ? (((t.graphics[part.slot].flags & 0xff) >> 2) & 7) + 4 : fade,
        bank = t.paletteVariants === 2 ? 1 : level,
        holo = atlas(e.type, color, `-p-b${bank}`);
      if (level < 8 && holo?.complete && holo.naturalWidth)
        drawTranslucentSprite(ctx, holo, (k % part.cols) * part.cw,
          part.top + Math.floor(k / part.cols) * part.ch, part.cw, part.ch, level);
    } else if (transparency) {
      drawTranslucentSprite(ctx, im, (k % part.cols) * part.cw,
        part.top + Math.floor(k / part.cols) * part.ch, part.cw, part.ch, transparency);
    } else ctx.drawImage(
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
export function drawObject(
  e,
  { color = paletteColor(e), alpha = 1, stage, only, state, fog = false, suffix } = {},
) {
  const info = game.manifest.unitImages[e.type],
    t = game.sim.types.get(e.type);
  if (!info || !t) return null;
  ctx.globalAlpha = alpha;
  let rect = null;
  if (info.kind === 'building') {
    // `suffix` picks another extracted palette bank (e.g. '-b6').
    const im = atlas(e.type, color, suffix ?? (fog && t.paletteVariants ? '-fog' : ''));
    if (!im?.complete || !im.naturalWidth) {
      ctx.globalAlpha = 1;
      return null;
    }
    const x = e.x * 48 + info.ox,
      y = e.y * 24 + info.oy,
      st = stage ?? stageOf(e, info);
    ctx.drawImage(im, 0, st * info.ch, info.cw, info.ch, x, y, info.cw, info.ch);
    rect = { x, y, w: info.cw, h: info.ch };
    // The HQ radar (part 0) points into the wind (0x4fd570 case 0xc); the Defense Tower,
    // Defense Cannon and Anti-Aircraft Cannon turn part 0 to aim, same as a unit's hull.
    const partDir = e.type === 12 ? { 0: game.sim.wind?.dir ?? 0 } : {};
    // Parts stay on the damaged grids (8–9) too; DAMAGED_HIDE drops the broken ones.
    if (e.progress >= 1 && st >= info.intact)
      drawParts(e, t, info, color, { partDir, dir: e.dir || 0, state, fog, suffix });
  } else {
    const p = info.parts[0];
    if (!p) {
      ctx.globalAlpha = 1;
      return null;
    }
    const alt = e.alt ?? 0;
    // Only its own side sees a hologram as one (0x4d8810: relation to the viewer 2).
    const hologram = !!e.hologram && game.sim.relation(e.owner, game.sim.player) === 2;
    drawParts(e, t, info, color, { alt, dir: e.dir || 0, only, state, fog, hologram });
    rect = { x: e.x * 48 + t.drawX + p.x, y: e.y * 24 + t.drawY + p.y + alt, w: p.cw, h: p.ch };
  }
  ctx.globalAlpha = 1;
  return rect;
}
// Effects and projectiles are centred on their cell and play animation 0 (projectiles loop it).
function drawFlying(o, idx, anim = 0, column) {
  const info = game.manifest.unitImages[o.type],
    t = game.sim.types.get(o.type);
  if (!info?.parts?.length || !t?.animFrames) return;
  const state = { parts: Object.fromEntries(info.parts.map(p => [p.slot, { anim, idx }])) };
  const x = o.x + 0.5 + (o.px ?? 0) / 48,
    y = o.y + 0.5 + (o.py ?? 0) / 24;
  const transparency = [93, 162, 171].includes(o.type)
    ? cloudTransparency(t, game.sim.tickCount - (o.opacityStart ?? o.start), !!o.fading) : 0;
  drawParts({ type: o.type, x, y }, t, info, 0, { dir: o.dir ?? 0, state, transparency, column });
}
export function drawEffect(fx) {
  const t = game.sim.types.get(fx.type),
    anim = fx.anim ?? 0,
    start = t?.animStart?.[anim] ?? 0;
  let length = 0;
  while ((t?.animFrames?.[start + length] ?? 0xff) < 0xfd) length++;
  const age = game.sim.tickCount - fx.start;
  drawFlying(fx, fx.loop ? age % Math.max(1, length) : age, anim);
}
// RGB565 as a CSS colour, low bits replicated.
const css565 = c => {
  const r = (c >> 11) & 31,
    g = (c >> 5) & 63,
    b = c & 31;
  return `rgb(${(r << 3) | (r >> 2)},${(g << 2) | (g >> 4)},${(b << 3) | (b >> 2)})`;
};
// Beam 0xa5 (0x5241d0 item kind 3 → 0x531d00, top list): a line from the shooter's extent point
// (payload 0x227/0x229) to the target's fire point (0x22b/0x22d) in the beam colour over a dark
// 0x4208 one a pixel lower, and the beam's own sprite animating at the target's end.
export function drawBeam(b) {
  const sh = game.sim.byId(b.sourceId),
    tg = game.sim.entity(b.targetId);
  if (!sh || !tg) return;
  const st = game.sim.type(sh),
    tt = game.sim.type(tg),
    // Use effect-pass coordinates; both units may have moved later in this tick.
    // The fallback also supports older saves without stored beam endpoints.
    sx = b.sx ?? sh.x * 48 + st.drawX + st.extentX,
    sy = b.sy ?? sh.y * 24 + st.drawY + st.extentY,
    ex = b.ex ?? tg.x * 48 + tt.drawX + tt.fireX,
    ey = b.ey ?? tg.y * 24 + tt.drawY + tt.fireY;
  ctx.lineWidth = 1;
  for (const [color, dy] of [
    [css565(0x4208), 1],
    [css565(b.color), 0],
  ]) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(sx + 0.5, sy + 0.5 + dy);
    ctx.lineTo(ex + 0.5, ey + 0.5 + dy);
    ctx.stroke();
  }
  drawEffect({ type: b.type, x: ex / 48 - 0.5, y: ey / 24 - 0.5, start: b.start, loop: true });
}
export function drawProjectile(p) {
  const t = game.sim.types.get(p.type),
    frames = t?.animFrames ?? [],
    start = t?.animStart?.[0] ?? 0;
  let length = 0;
  while (frames[start + length] !== undefined && frames[start + length] < 0xfd) length++;
  const idx = (game.sim.tickCount - p.start) % Math.max(1, length);
  // A homing missile has 17 sprites per frame for its 32 headings, north through south; past
  // south it is mirrored (0x4f2090 sets part facing 4 or 12).
  // A sonic wave shows both parts at facing zero (0x4d53d0 case 0xa9).
  if (p.wave) return drawFlying({ ...p, dir: 0 }, idx);
  if (p.homing)
    return drawFlying({ ...p, dir: p.heading > 16 ? 12 : 4 }, idx, 0, p.heading > 16 ? 32 - p.heading : p.heading);
  if (p.line)
    return drawFlying({ ...p, x: (p.pixelX - t.drawX) / 48 - 0.5,
      y: (p.pixelY - t.drawY) / 24 - 0.5, dir: p.type === 0x8a ? 0 : p.dir }, idx);
  // 0x4d53d0 leaves both Electro effect parts at facing zero.
  const dir = p.type === 138 ? 0 : (Math.round(Math.atan2(p.ty - p.y, p.tx - p.x) / (Math.PI / 8)) + 20) % 16;
  drawFlying({ ...p, dir }, idx);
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
