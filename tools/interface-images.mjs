import { decodeSprite, rgb565 } from './archive.mjs';
import { encodePNG } from './png.mjs';

// GRAPH_INT/GRAPH_MENU: header, inline RGB565 bitmap groups, sprite descriptors,
// then the same indexed RLE payload used by GRAPH_SPR.
export function parseInterface(buffer) {
  if (buffer.length < 20 || buffer.readUInt32LE(0) !== 1)
    throw new Error('Invalid interface header');
  const groupCount = buffer.readUInt32LE(4),
    tileCount = buffer.readUInt32LE(8),
    spriteCount = buffer.readUInt32LE(12),
    size = buffer.readUInt32LE(16);
  if (groupCount > 10000 || spriteCount > 100000) throw new Error('Invalid interface counts');
  let p = 20,
    tiles = 0;
  const groups = [];
  for (let id = 0; id < groupCount; id++) {
    if (p + 20 > buffer.length) throw new Error('Truncated interface group');
    const [tileWidth, tileHeight, columns, rows, format] = Array.from({ length: 5 }, (_, i) =>
      buffer.readUInt32LE(p + i * 4),
    );
    p += 20;
    const count = columns * rows,
      width = tileWidth * columns,
      height = tileHeight * rows,
      bytes = count * tileWidth * tileHeight * 2;
    if (
      !width ||
      !height ||
      width > 8192 ||
      height > 8192 ||
      format !== 1 ||
      p + bytes > buffer.length
    )
      throw new Error('Invalid interface bitmap');
    const rgba = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const color = buffer.readUInt16LE(p + i * 2);
      // 0xf81f (magenta) and 0x07ff (cyan) are both colour keys in the interface bitmaps.
      if (color !== 0xf81f && color !== 0x07ff) rgba.set(rgb565(color), i * 4);
    }
    groups.push({ id, tileWidth, tileHeight, columns, rows, width, height, rgba });
    p += bytes;
    tiles += count;
  }
  // Full-screen TELA sections carry no sprites and a stale size field.
  const end = spriteCount ? p + spriteCount * 20 + size : p;
  if (tiles !== tileCount || end !== buffer.length)
    throw new Error('Invalid interface payload size');
  const sprites = Array.from({ length: spriteCount }, (_, id) => {
    const a = p + id * 20,
      [offset, palette, width, height, paletteCount] = Array.from({ length: 5 }, (_, i) =>
        buffer.readUInt32LE(a + i * 4),
      );
    if (
      !width ||
      !height ||
      width > 4096 ||
      height > 4096 ||
      offset >= size ||
      palette + 512 > size
    )
      throw new Error('Invalid interface sprite');
    return { id, offset, palette, width, height, paletteCount };
  });
  return { groups, sprites, data: buffer.subarray(p + spriteCount * 20) };
}

export async function extractInterfaces(byName, write) {
  const result = {};
  const screens = Array.from({ length: 19 }, (_, i) => `GRAPH_MENU_TELA_${i + 1}`);
  const graphInt = ['HUM', 'ROB'].flatMap(s => [640, 800, 1024].map(r => `GRAPH_INT_${s}_${r}`));
  for (const key of [...graphInt, 'GRAPH_MENU', ...screens]) {
    const bytes = byName.get(`[${key}]`);
    if (!bytes) continue;
    let parsed;
    try {
      parsed = parseInterface(bytes);
    } catch (e) {
      result[key] = { error: e.message };
      continue;
    }
    const { groups, sprites, data } = parsed,
      name = key.toLowerCase();
    result[key] = { groups: [], sprites: [] };
    for (const { rgba, ...g } of groups) {
      const url = `interface/${name}-${g.id}.png`;
      await write(url, encodePNG(g.width, g.height, rgba));
      result[key].groups.push({ ...g, url });
    }
    // GRAPH_INT sprites ship packed per set (extract.mjs → packAtlas), not one file each.
    if (key.startsWith('GRAPH_INT')) continue;
    // ponytail: some interface sprites use a non-RLE encoding (not yet recovered); skip them.
    for (const s of sprites) {
      let pixels;
      try {
        pixels = decodeSprite(data, s);
      } catch {
        result[key].skipped = (result[key].skipped || 0) + 1;
        continue;
      }
      const url = `interface/${name}-sprite-${s.id}.png`;
      await write(url, encodePNG(s.width, s.height, pixels));
      result[key].sprites.push({ id: s.id, width: s.width, height: s.height, url });
    }
  }
  return result;
}

// Shelf-packs [key, width, height, rgba] images, tallest first with a 1px gap, onto one
// 2048-wide page: { width, height, rgba, rects: { key: [x, y, w, h] } }.
// ponytail: one page; split into pages if a set ever outgrows 2048×8192.
export function packAtlas(images, width = 2048) {
  const rects = {};
  let x = 0,
    y = 0,
    row = 0;
  for (const [key, w, h] of [...images].sort((a, b) => b[2] - a[2])) {
    if (x + w > width) [x, y, row] = [0, y + row, 0];
    rects[key] = [x, y, w, h];
    x += w + 1;
    row = Math.max(row, h + 1);
  }
  const height = y + row;
  if (height > 8192) throw new Error('Interface atlas too tall');
  const rgba = new Uint8Array(width * height * 4);
  for (const [key, w, h, pixels] of images) {
    const [ax, ay] = rects[key];
    for (let dy = 0; dy < h; dy++)
      rgba.set(pixels.subarray(dy * w * 4, (dy + 1) * w * 4), ((ay + dy) * width + ax) * 4);
  }
  return { width, height, rgba, rects };
}

// Original HUD layout (decoded from the loaders in Outlive.exe):
// HOT 0x536dd0: u32 count, u32 blobSize, count×57-byte records, blob, 256×256 id map.
//   Record: +0x0d blob offset of tooltip text (\x01 precedes the hotkey letter),
//   +0x19 four i32 tile ids (states), +0x29 i32 x, y, w, h in 640×480 screen space.
// SIMBOLO 0x4b1580: u32 count, 19-byte records {u8, i32 typeIcon, u16 typeId, i32 commandIcon, i32 hotIndex, i32}.
//   Icon ids continue GRAPH_SPR numbering, so GRAPH_INT sprite = id − 13121.
// FONT 0x536020: u32 count, 244-byte records {u32 firstSprite, u8 height, u8 line, u8 glyphs, u8 spacing, 12 runtime bytes, u8 widths[224]} for chars 32–255; a glyph advances width + spacing (0x536250).
// CONST 0x52bef0: u32 count, count × i32 — screen positions (i16 pairs), sizes and sprite ids
//   the interface code reads at fixed byte offsets (kept as raw i16s, `layout[offset / 2]`).
// MAPA_CEL (loader 0x4401d0): u32, then four 21×32 column-major i16 tile grids (−1 empty);
//   the second is the communication display (0x4338e0), drawn at column·48, row·24.
// MOUSE_ANIM (loader 0x5392a0): u32 count, count × 148-byte records {i32 hotX, hotY, frames,
//   pingPong, delay (1/120 s ticks), i32 tiles[32]}; tiles are GRAPH_INT tile ids (group 0).
function parseHotspots(hot) {
  const n = hot.readUInt32LE(0),
    blobSize = hot.readUInt32LE(4),
    blob = hot.subarray(8 + n * 57, 8 + n * 57 + blobSize);
  const text = o => {
    const end = blob.indexOf(0, o);
    return blob.toString('latin1', o, end < 0 ? blob.length : end);
  };
  return Array.from({ length: n }, (_, i) => {
    const r = hot.subarray(8 + i * 57, 8 + i * 57 + 57);
    const t = text(r.readInt32LE(13)),
      k = t.indexOf('\x01');
    return {
      i,
      x: r.readInt32LE(41),
      y: r.readInt32LE(45),
      w: r.readInt32LE(49),
      h: r.readInt32LE(53),
      tiles: [0, 1, 2, 3].map(j => r.readInt32LE(25 + j * 4)),
      text: t.replace(/[\x01]/g, '').split('\x02')[0],
      // Raw tooltip: \x01 marks the hotkey letter, \x02 breaks lines, \x03 brackets highlights.
      tip: t,
      hotkey: k >= 0 ? t[k + 1] : null,
    };
  });
}
const parseFonts = (font, spriteBase) =>
  Array.from({ length: font.readUInt32LE(0) }, (_, i) => {
    const p = 4 + i * 244;
    return {
      first: font.readUInt32LE(p) - spriteBase,
      height: font[p + 4],
      line: font[p + 5],
      spacing: font[p + 7],
      widths: [...font.subarray(p + 20, p + 244)],
    };
  });
const parseConsts = layout =>
  Array.from({ length: layout.readUInt32LE(0) * 2 }, (_, i) => layout.readInt16LE(4 + i * 2));
const parseCursors = mouse =>
  Array.from({ length: mouse.readUInt32LE(0) }, (_, i) => {
    const [hotX, hotY, frames, pingPong, delay] = Array.from({ length: 5 }, (_, k) =>
      mouse.readInt32LE(4 + i * 148 + k * 4),
    );
    return {
      hotX,
      hotY,
      pingPong: !!pingPong,
      delay,
      tiles: Array.from({ length: frames }, (_, k) => mouse.readInt32LE(4 + i * 148 + 20 + k * 4)),
    };
  });
export function parseHud(hot, simbolo, font, layout, mapaCel, mouse, spriteBase = 13121) {
  const hotspots = parseHotspots(hot);
  // stats: the selection panel's stat icons by record index (0x4b1ce0); small: a type's 20×20
  // icon in the same field of its record (group slots, 0x4b1de0); teamSmall: those drawn with the
  // type's team palette, the record's first byte being 0 (0x4b1d60 → 0x4b20f0).
  const symbols = { types: {}, commands: {}, stats: [], small: {}, teamSmall: [] },
    m = simbolo.readUInt32LE(0);
  for (let i = 0; i < m; i++) {
    const p = 4 + i * 19,
      typeIcon = simbolo.readInt32LE(p + 1),
      type = simbolo.readUInt16LE(p + 5),
      cmdIcon = simbolo.readInt32LE(p + 7),
      cmd = simbolo.readInt32LE(p + 11);
    if (typeIcon >= 0) symbols.types[type] = typeIcon - spriteBase;
    if (cmdIcon >= 0) symbols.commands[cmd] = cmdIcon - spriteBase;
    const stat = simbolo.readInt32LE(p + 15);
    symbols.stats[i] = stat >= 0 ? stat - spriteBase : null;
    if (typeIcon >= 0 && stat >= 0) {
      symbols.small[type] = stat - spriteBase;
      if (!simbolo[p] && !symbols.teamSmall.includes(type)) symbols.teamSmall.push(type);
    }
  }
  const fonts = parseFonts(font, spriteBase),
    consts = parseConsts(layout);
  const commBox = Array.from({ length: 21 }, (_, c) =>
    Array.from({ length: 32 }, (_, r) => mapaCel.readInt16LE(4 + 0x540 + c * 64 + r * 2)),
  )
    .map(col => col.slice(0, col.indexOf(-1) < 0 ? 32 : col.indexOf(-1)))
    .filter(col => col.length);
  const cursors = parseCursors(mouse);
  return { hotspots, symbols, fonts, layout: consts, commBox, cursors, spriteBase };
}

// MENU_INFO (loader 0x4946c0): u32 animations, u32 screens, animations × 300 bytes, screens ×
// 0x9cc bytes. An animation record names a looping PAF over a background; the first six are the
// backgrounds GRAPH_MENU groups 0–5 show, with their first tile at +0x124 and the blend level of
// the frame's shading tiles at +0x128 (0x495460). A screen record: its title at +0 (NUL-ended,
// up to 0x60 bytes), two 20×15 column-major i32 tile layers at +0x60 (the frame, drawn opaque)
// and +0x510 (shading, drawn through that level, 0x495460), then background, title centre x
// and title y at +0x9c0 (set by 0x494ab0, drawn by 0x495460; x −1: no title).
// Tile ids continue GRAPH_SPR numbering (GRAPH_MENU sprite = id − 13121).
export function parseMenu(hot, font, layout, info, mouse, spriteBase = 13121) {
  const animations = info.readUInt32LE(0),
    screens = info.readUInt32LE(4),
    base = 8 + animations * 300;
  const backgrounds = Array.from({ length: Math.min(6, animations) }, (_, i) => ({
    tile: info.readInt32LE(8 + i * 300 + 0x124),
    level: info.readInt32LE(8 + i * 300 + 0x128),
  }));
  const layer = (p, o) =>
    Array.from({ length: 300 }, (_, k) => {
      const v = info.readInt32LE(p + o + k * 4);
      return v < 0 ? -1 : v - spriteBase;
    });
  return {
    hotspots: parseHotspots(hot).map(h => ({
      ...h,
      tiles: h.tiles.map(t => (t < 0 ? -1 : t - spriteBase)),
    })),
    fonts: parseFonts(font, spriteBase),
    layout: parseConsts(layout),
    cursors: parseCursors(mouse).map(c => ({ ...c, tiles: c.tiles.map(t => t - spriteBase) })),
    backgrounds,
    screens: Array.from({ length: screens }, (_, i) => {
      const p = base + i * 0x9cc,
        end = info.indexOf(0, p);
      return {
        name: info.toString('latin1', p, Math.min(end, p + 0x60)),
        frame: layer(p, 0x60),
        shade: layer(p, 0x510),
        background: info.readInt32LE(p + 0x9c0),
        title: [info.readInt32LE(p + 0x9c4), info.readInt32LE(p + 0x9c8)],
      };
    }),
  };
}
