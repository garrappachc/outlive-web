import { decodeSprite } from './archive.mjs';

export function parseSubpalettes(buffer) {
  const count = buffer.readUInt32LE(0),
    size = buffer.readUInt32LE(4),
    base = 8 + count * 16;
  if (base + size !== buffer.length) throw new Error('Invalid subpalette table');
  return Array.from({ length: count }, (_, i) => {
    const p = 8 + i * 16,
      offset = buffer.readUInt32LE(p),
      id = buffer.readUInt32LE(p + 4),
      colors = buffer.readUInt32LE(p + 8),
      variants = buffer.readUInt32LE(p + 12);
    if (offset + colors * variants * 512 > size) throw new Error('Subpalette outside section');
    return {
      id,
      colors,
      variants,
      bytes: buffer.subarray(base + offset, base + offset + colors * variants * 512),
    };
  });
}

// Nine directional frames cover north → east → south; 9–15 are mirrored at draw time.
export function spriteFacing(direction = 0) {
  if (!Number.isFinite(direction)) throw new Error('Invalid sprite direction');
  const facing = ((Math.round(direction) % 16) + 16) % 16;
  return { frame: facing > 8 ? 16 - facing : facing, mirror: facing > 8 };
}

// Number of sprites in a run starting at `sprite`, up to the next sprite any record references.
export function spriteSpans(units, spriteCount) {
  const starts = new Set([spriteCount]);
  for (const u of units) {
    for (const g of u.graphics) if (g.width && g.sprite) starts.add(g.sprite);
    for (const f of u.construction) if (f.sprite && f.sprite !== 65535) starts.add(f.sprite);
  }
  const sorted = [...starts].sort((a, b) => a - b);
  return s => {
    const i = sorted.indexOf(s);
    return i < 0 ? 1 : Math.max(1, sorted[i + 1] - s);
  };
}

const GRID_X = 144,
  GRID_Y = 96; // grid cell (3,4) is the object's own map cell (native 0x4d3ec0)
// The camouflaged Raider (51) shares the Abominable's 18-colour palette (0x440940).
export const paletteOf = (palettes, id) => palettes.find(p => p.id === (id === 51 ? 50 : id));
const bankFor = (unit, palettes, color, variant = 0) => {
  const p = paletteOf(palettes, unit.id);
  return p
    ? p.bytes.subarray(
        ((color % p.colors) * p.variants + variant) * 512,
        ((color % p.colors) * p.variants + variant) * 512 + 512,
      )
    : null;
};
const hasGrid = u => u.construction.some(f => f.sprite && f.sprite !== 65535 && f.grid);

function blit(rgba, width, height, pixels, sprite, ox, oy, mirror = false, shadow = false) {
  for (let y = 0; y < sprite.height; y++)
    for (let x = 0; x < sprite.width; x++) {
      const dx = ox + (mirror ? sprite.width - 1 - x : x),
        dy = oy + y,
        src = (y * sprite.width + x) * 4;
      if (pixels[src + 3] && dx >= 0 && dy >= 0 && dx < width && dy < height) {
        const d = (dy * width + dx) * 4;
        if (shadow) {
          if (!rgba[d + 3]) rgba.set([0, 0, 0, 96], d);
        } else rgba.set(pixels.subarray(src, src + 4), d);
      }
    }
}

// Graphics parts (slots 0–4, shadow slot 5) as sprite strips. The native
// renderer (0x4d8810) draws part sprite = base + animation offset (+ facing 0–8
// when flags bit 0), at pixel position + record (x,y); 16 cells per atlas row.
const MAX_SPRITES = 200,
  COLS = 16;
function composeParts(unit, graphics, bank, span, { building = false, indices = false, paletteVariant = 0 } = {}) {
  const list = [];
  unit.graphics.forEach((g, slot) => {
    if (!g.width || !g.height || !g.sprite || !graphics.sprites[g.sprite]) return;
    const shadow = slot === 5,
      // Scraps interleave four size parts in each of four appearance variants (0x4d8590).
      count = unit.id === 256 ? 13 : Math.min(MAX_SPRITES, span(g.sprite));
    // Shadows take their facing from part 0 or the shadow-source part (0x4d8cb0, at draw time).
    const directional = !!(g.flags & 1);
    let cw = 1,
      ch = 1;
    for (let k = 0; k < count; k++) {
      const sp = graphics.sprites[g.sprite + k];
      if (sp) {
        cw = Math.max(cw, sp.width);
        ch = Math.max(ch, sp.height);
      }
    }
    list.push({
      slot,
      x: g.x,
      y: g.y,
      sprite: g.sprite,
      count,
      cw,
      ch,
      directional,
      shadow,
      visible: building || shadow || !!(g.flags & 0x20),
    });
  });
  if (!list.length) return null;
  const width = Math.max(...list.map(p => p.cw * Math.min(COLS, p.count)));
  let height = 0;
  for (const p of list) {
    p.top = height;
    p.cols = COLS;
    height += p.ch * Math.ceil(p.count / COLS);
  }
  if (width * height > 16e6) throw new Error(`Atlas too large for ${unit.id}`);
  const rgba = new Uint8Array(width * height * 4);
  for (const p of list)
    for (let k = 0; k < p.count; k++) {
      const sp = graphics.sprites[p.sprite + k];
      if (sp)
        blit(
          rgba,
          width,
          height,
          decodeSprite(graphics.data, sp, paletteVariant, bank, indices),
          sp,
          (k % COLS) * p.cw,
          p.top + Math.floor(k / COLS) * p.ch,
          false,
          p.shadow,
        );
    }
  return { width, height, rgba, meta: list.map(({ sprite, ...p }) => p) };
}

// Buildings and scenery: one row per grid state (0–6 construction, 7 intact,
// 8–9 damage; native 0x4fd570), each with its matching shadow grid (state+10). Origin = grid origin.
function composeGrid(unit, graphics, bank, paletteVariant = 0) {
  const W = 288,
    H = 192,
    states = [];
  for (let st = 0; st < 10; st++) {
    const f = unit.construction[st];
    if (!f?.sprite || f.sprite === 65535 || !f.grid) {
      states.push(null);
      continue;
    }
    const rgba = new Uint8Array(W * H * 4);
    for (const [frame, shadow] of [
      [unit.construction[st + 10], true],
      [f, false],
    ]) {
      if (!frame?.sprite || frame.sprite === 65535 || !frame.grid) continue;
      for (let i = 0; i < 48; i++) {
        if (frame.grid[i] === 255) continue;
        const s = graphics.sprites[frame.sprite + frame.grid[i]];
        if (!s || s.width !== 48 || s.height !== 24)
          throw new Error(`Invalid building tile ${unit.id}`);
        blit(
          rgba,
          W,
          H,
          decodeSprite(graphics.data, s, paletteVariant, bank),
          s,
          Math.floor(i / 8) * 48,
          (i % 8) * 24,
          false,
          shadow,
        );
      }
    }
    states.push(rgba);
  }
  const fallback = states[7] || states.find(Boolean);
  if (!fallback) return null;
  const filled = states.map(s => s || fallback);
  let x0 = W,
    y0 = H,
    x1 = 0,
    y1 = 0;
  for (const s of filled)
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++)
        if (s[(y * W + x) * 4 + 3]) {
          x0 = Math.min(x0, x);
          y0 = Math.min(y0, y);
          x1 = Math.max(x1, x + 1);
          y1 = Math.max(y1, y + 1);
        }
  const cw = x1 - x0,
    ch = y1 - y0,
    width = cw,
    height = ch * 10,
    rgba = new Uint8Array(width * height * 4);
  filled.forEach((s, st) => {
    for (let y = 0; y < ch; y++)
      rgba.set(
        s.subarray(((y + y0) * W + x0) * 4, ((y + y0) * W + x1) * 4),
        (st * ch + y) * width * 4,
      );
  });
  return {
    width,
    height,
    rgba,
    meta: {
      kind: 'building',
      cw,
      ch,
      ox: x0 - GRID_X,
      oy: y0 - GRID_Y,
      states: 10,
      intact: states[7] ? 7 : filled.indexOf(fallback),
    },
  };
}

export function composeAtlas(unit, graphics, palettes, color, span, paletteVariant = 0) {
  const bank = bankFor(unit, palettes, color, paletteVariant),
    grid = hasGrid(unit);
  return {
    body: grid ? composeGrid(unit, graphics, bank, paletteVariant) : null,
    parts: composeParts(unit, graphics, bank, span, { building: grid, paletteVariant }),
    masks: unit.renderMode >= 2 && unit.renderMode <= 4 && color === 0
      ? composeParts(unit, graphics, bank, span, { indices: true }) : null,
  };
}

// Representative team colour per palette bank: the entry that varies most across banks.
export function teamColors(palettes, id = 12) {
  const p = palettes.find(p => p.id === id),
    rgb = (c, i) => {
      const v = p.bytes.readUInt16LE((c % p.colors) * p.variants * 512 + i * 2);
      return [((v >> 11) * 255) / 31, (((v >> 5) & 63) * 255) / 63, ((v & 31) * 255) / 31].map(
        Math.round,
      );
    };
  let best = 0,
    score = -1;
  for (let i = 1; i < 256; i++) {
    const cs = Array.from({ length: p.colors }, (_, c) => rgb(c, i));
    const sat = cs.reduce((s, [r, g, b]) => s + Math.max(r, g, b) - Math.min(r, g, b), 0),
      spread = new Set(cs.map(String)).size;
    if (spread === p.colors && sat > score) {
      score = sat;
      best = i;
    }
  }
  return Array.from(
    { length: p.colors },
    (_, c) =>
      '#' +
      rgb(c, best)
        .map(v => v.toString(16).padStart(2, '0'))
        .join(''),
  );
}
