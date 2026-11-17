import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseArchive,
  parseSprites,
  decodeSprite,
  parsePictures,
  wav,
  sha256,
  exeIcon,
} from './archive.mjs';
import { parseMap, parseTerrain } from './maps.mjs';
import {
  parseStringTable,
  parseUnitMetadata,
  parseResearch,
  parseMarket,
  parseResearchButtons,
  parseIntelligence,
} from './metadata.mjs';
import { encodePNG } from './png.mjs';
import { parseSubpalettes, composeAtlas, spriteSpans, teamColors, paletteOf } from './unit-images.mjs';
import {
  extractInterfaces,
  parseHud,
  parseMenu,
  parseInterface,
  packAtlas,
} from './interface-images.mjs';

const workspace = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.resolve(
  process.argv[2] || '/path/to/Outlive',
);
const dest = path.join(workspace, 'public/assets');
await fs.mkdir(dest, { recursive: true });
async function write(name, bytes) {
  const target = path.join(dest, name);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, bytes);
}
const json = (name, value) => write(name, JSON.stringify(value));
const raw = await fs.readFile(path.join(source, 'Outlive.dat'));
const entries = parseArchive(raw),
  byName = new Map(entries.map(e => [e.name, e.bytes]));
const manifest = {
  source: { name: 'Outlive.dat', sha256: sha256(raw), bytes: raw.length },
  sections: entries.map(({ name, offset, length, bytes }) => ({
    name,
    offset,
    length,
    sha256: sha256(bytes),
  })),
  sprites: [],
  maps: [],
  pictures: {},
  audio: [],
  music: [],
  terrain: {},
  version: 1,
};

// Archive every section losslessly, including formats not yet interpreted.
for (const e of entries) await write(`raw/${e.name.slice(1, -1)}.bin`, e.bytes);
console.log(`Archived ${entries.length} sections`);
manifest.interfaces = await extractInterfaces(byName, write);
// One interface set per resolution, as the native 0x441010 loads them.
const RESOLUTIONS = [640, 800, 1024];
const hudOf = (side, res) =>
  parseHud(
    byName.get(`[HOT_${side}_${res}]`),
    byName.get(`[SIMBOLO_${side}_${res}]`),
    byName.get(`[FONT_${side}_${res}]`),
    byName.get(`[CONST_${side}_${res}]`),
    byName.get(`[MAPA_CEL_${side}_${res}]`),
    byName.get(`[MOUSE_ANIM_${side}_${res}]`),
  );

const units = parseUnitMetadata(byName.get('[INFOTIPO]'));
await json('units.json', units);
await json('research.json', parseResearch(byName.get('[RESEARCH]')));
await json('market.json', parseMarket(byName.get('[MARKET]')));
await json('research_button.json', parseResearchButtons(byName.get('[RESEARCH_BUTTON]')));
await json('intelligence.json', parseIntelligence(byName.get('[INTELLIGENCE]')));
for (const name of ['STRING', 'HELP', 'HELP_KEY', 'STRING_MENU', 'MAPED_STRING'])
  await json(`${name.toLowerCase()}.json`, parseStringTable(byName.get(`[${name}]`)));

const { data, sprites } = parseSprites(byName.get('[GRAPH_SPR]'));
const palettes = parseSubpalettes(byName.get('[SUBPALETA]'));
manifest.unitImages = {};
manifest.teamColors = teamColors(palettes);
const span = spriteSpans(units, sprites.length);
// One atlas per interface set: its sprites by id, plus the selection-panel miniatures
// ('mini-<type>-<color>': SIMBOLO type icons drawn with the unit's team palette).
for (const side of ['HUM', 'ROB'])
  for (const res of RESOLUTIONS) {
    const hud = hudOf(side, res),
      gi = parseInterface(byName.get(`[GRAPH_INT_${side}_${res}]`)),
      images = [];
    // ponytail: some interface sprites use a non-RLE encoding (not yet recovered); skip them.
    for (const s of gi.sprites)
      try {
        images.push([s.id, s.width, s.height, decodeSprite(gi.data, s)]);
      } catch {}
    // Small icons (queue, cargo, group slots) take the same team palette (0x4b1d60 / 0x4b1de0).
    const icons = [
      ...Object.entries(hud.symbols.types).map(([type, icon]) => ['mini', type, icon]),
      ...hud.symbols.teamSmall.map(type => ['small', type, hud.symbols.small[type]]),
    ];
    for (const [kind, type, icon] of icons) {
      const s = gi.sprites[icon],
        pal = palettes.find(p => p.id === Number(type));
      if (!s) continue;
      for (let color = 0; color < (pal ? 9 : 1); color++) {
        const bank = pal
          ? pal.bytes.subarray(
              (color % pal.colors) * pal.variants * 512,
              (color % pal.colors) * pal.variants * 512 + 512,
            )
          : null;
        images.push([`${kind}-${type}-${color}`, s.width, s.height, decodeSprite(gi.data, s, 0, bank)]);
      }
    }
    // The squad emblem (CONST 0x380) takes SUBPALETA 0x181 in the viewer's colour (0x4be6e0).
    const emblem = gi.sprites[hud.layout[0x380 / 2] - hud.spriteBase],
      squadPal = palettes.find(p => p.id === 0x181);
    for (let color = 0; color < 8; color++)
      images.push([
        `squad-${color}`,
        emblem.width,
        emblem.height,
        decodeSprite(gi.data, emblem, 0, squadPal.bytes.subarray(color * 512, color * 512 + 512)),
      ]);
    const packed = packAtlas(images);
    await write(
      `interface/graph_int_${side.toLowerCase()}_${res}-atlas.png`,
      encodePNG(packed.width, packed.height, packed.rgba),
    );
    await json(`interface/hud-${side.toLowerCase()}-${res}.json`, { ...hud, atlas: packed.rects });
  }
// The menu screens (public/ui/menu.mjs): GRAPH_MENU sprites in one atlas, with the HOT/FONT/
// CONST/MOUSE_ANIM_MENU layouts and the MENU_INFO frames.
{
  const gm = parseInterface(byName.get('[GRAPH_MENU]')),
    images = [];
  for (const s of gm.sprites)
    try {
      images.push([s.id, s.width, s.height, decodeSprite(gm.data, s)]);
    } catch {}
  const packed = packAtlas(images);
  await write('interface/graph_menu-atlas.png', encodePNG(packed.width, packed.height, packed.rgba));
  const menu = parseMenu(
    byName.get('[HOT_MENU]'),
    byName.get('[FONT_MENU]'),
    byName.get('[CONST_MENU]'),
    byName.get('[MENU_INFO]'),
    byName.get('[MOUSE_ANIM_MENU]'),
  );
  await json('interface/menu.json', { ...menu, atlas: packed.rects });
}
for (const u of units) {
  // 8 is the neutral colour, 9 a paralysed Abominable's (0x4d8810); only 18-colour banks have 9.
  // A camouflaged Raider seen by its own side takes the team colour + 10 (10–17).
  const pal = paletteOf(palettes, u.id),
    colors = !pal ? 1 : u.id === 51 ? pal.colors : pal.colors > 9 ? 10 : 9;
  for (let color = 0; color < colors; color++) {
    const { body, parts, masks } = composeAtlas(u, { data, sprites }, palettes, color, span);
    if (!body && !parts) break;
    if (color === 0)
      manifest.unitImages[u.id] = {
        ...(body?.meta || { kind: 'unit' }),
        colors,
        parts: parts?.meta || [],
      };
    if (body)
      await write(`units/${u.id}-${color}.png`, encodePNG(body.width, body.height, body.rgba));
    // Clouds use pre-scaled palette banks plus the matching background fraction (0x5344d0).
    if (color === 0 && [93, 162, 171].includes(u.id))
      for (let variant = 1; variant <= 7; variant++) {
        const { parts: cloud } = composeAtlas(u, { data, sprites }, palettes, color, span, variant);
        await write(`units/${u.id}-0-p${variant}.png`, encodePNG(cloud.width, cloud.height, cloud.rgba));
      }
    if (masks)
      await write(`units/${u.id}-0-mask.png`, encodePNG(masks.width, masks.height, masks.rgba));
    if (parts)
      await write(`units/${u.id}-${color}-p.png`, encodePNG(parts.width, parts.height, parts.rgba));
    // Holograms seen by their side draw each part at level ((flags >> 2) & 7) + 4 (0x4d8810):
    // two-bank palettes use bank 1 from level 4, eight-bank palettes the level's own bank.
    if (u.kind === 0 && u.paletteVariants >= 2) {
      const banks = new Set(
        u.graphics.slice(0, 5).filter(g => g.width).map(g => {
          const level = (((g.flags & 0xff) >> 2) & 7) + 4;
          return u.paletteVariants === 2 ? (level > 3 ? 1 : 0) : level;
        }),
      );
      // A stealthed Fighter fades its part 0 through levels 0–8 (0x4fd570 case 10), one bank each.
      if (u.id === 10) for (let bank = 1; bank <= 7; bank++) banks.add(bank);
      for (const bank of banks) {
        const { parts: holo } = composeAtlas(u, { data, sprites }, palettes, color, span, bank);
        if (holo) await write(`units/${u.id}-${color}-p-b${bank}.png`, encodePNG(holo.width, holo.height, holo.rgba));
      }
    }
    // 0x525460: fog shifts two-bank palettes by one bank, eight-bank palettes by four.
    if (u.kind === 1 && u.paletteVariants) {
      const fog = composeAtlas(u, { data, sprites }, palettes, color, span, u.paletteVariants === 2 ? 1 : 4);
      for (const [suffix, sheet] of [['-fog', fog.body], ['-p-fog', fog.parts]])
        if (sheet) await write(`units/${u.id}-${color}${suffix}.png`, encodePNG(sheet.width, sheet.height, sheet.rgba));
    }
    // Mining buildings' placement silhouettes over mines alternate palette banks 4 (the fog
    // atlas) and 6 (0x4375e0).
    if ([16, 17, 40, 41].includes(u.id)) {
      const hint = composeAtlas(u, { data, sprites }, palettes, color, span, 6);
      for (const [suffix, sheet] of [['-b6', hint.body], ['-p-b6', hint.parts]])
        if (sheet) await write(`units/${u.id}-${color}${suffix}.png`, encodePNG(sheet.width, sheet.height, sheet.rgba));
    }
  }
}
console.log(`Composed ${Object.keys(manifest.unitImages).length} unit and scenery types`);
let page = 0,
  x = 0,
  y = 0,
  rowHeight = 0,
  atlas = new Uint8Array(2048 * 2048 * 4);
async function flush() {
  await write(`sprites/${page}.png`, encodePNG(2048, 2048, atlas));
  page++;
  atlas = new Uint8Array(2048 * 2048 * 4);
  x = 0;
  y = 0;
  rowHeight = 0;
}
for (const s of sprites) {
  if (x + s.width > 2048) {
    x = 0;
    y += rowHeight;
    rowHeight = 0;
  }
  if (y + s.height > 2048) await flush();
  const rgba = decodeSprite(data, s);
  for (let dy = 0; dy < s.height; dy++)
    atlas.set(rgba.subarray(dy * s.width * 4, (dy + 1) * s.width * 4), ((y + dy) * 2048 + x) * 4);
  manifest.sprites.push({
    id: s.id,
    page,
    x,
    y,
    width: s.width,
    height: s.height,
    palettes: s.paletteCount,
  });
  x += s.width + 1;
  rowHeight = Math.max(rowHeight, s.height + 1);
}
await flush();
console.log(`Decoded ${sprites.length} sprites into ${page} atlases`);

// Also preserve faction palette variants without changing original pixel data: unit sprites, the
// selection ellipses 8023–8070 (one palette per player colour) the HP / charge bars 9049–9154 and route point 9157.
const worldMarks = s => (s.id >= 8023 && s.id <= 8070) || (s.id >= 9049 && s.id <= 9154) || s.id === 9157;
for (const s of sprites.filter(
  s => s.paletteCount > 1 && (units.some(u => u.sprite === s.id) || worldMarks(s)),
)) {
  for (let color = 1; color < s.paletteCount; color++)
    await write(
      `colors/${s.id}-${color}.png`,
      encodePNG(s.width, s.height, decodeSprite(data, s, color)),
    );
}

for (const theme of ['forest', 'urban']) {
  const terrain = parseTerrain(byName.get(`[TERRAIN_${theme.toUpperCase()}]`));
  const cols = 32,
    rows = Math.ceil(terrain.count / cols),
    rgba = new Uint8Array(cols * 48 * rows * 24 * 4);
  for (const t of terrain.tiles) {
    const tx = (t.id % cols) * 48,
      ty = Math.floor(t.id / cols) * 24;
    for (let dy = 0; dy < 24; dy++)
      rgba.set(t.rgba.subarray(dy * 48 * 4, (dy + 1) * 48 * 4), ((ty + dy) * cols * 48 + tx) * 4);
  }
  await write(`terrain/${theme}.png`, encodePNG(cols * 48, rows * 24, rgba));
  manifest.terrain[theme] = {
    count: terrain.count,
    columns: cols,
    width: 48,
    height: 24,
    metadata: terrain.tiles.map(t => t.metadata),
  };
}
const mapFiles = await fs.readdir(path.join(source, 'Maps'), { recursive: true });
for (const filename of mapFiles.filter(f => f.toLowerCase().endsWith('.map')).sort()) {
  const bytes = await fs.readFile(path.join(source, 'Maps', filename));
  const map = parseMap(bytes, filename),
    slug = filename.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();
  const count = manifest.terrain[map.terrain].count;
  if (map.tiles.some(t => (t & 4095) >= count))
    throw new Error(`Tile out of bounds in ${filename}`);
  for (const [i, s] of map.sounds.entries()) {
    s.url = `maps/${slug}-sound-${i}.wav`;
    await write(s.url, wav(bytes.subarray(s.offset, s.offset + s.length), { rate: 22050, bits: 8 }));
  }
  await json(`maps/${slug}.json`, map);
  await write(`original-maps/${filename}`, bytes);
  manifest.maps.push({
    id: slug,
    // Path under Maps/: the Custom Map list shows folders and file names (0x48eb90).
    file: filename,
    name: map.name,
    width: map.width,
    height: map.height,
    terrain: map.terrain,
    players: map.players.length,
    // The Custom Map list's icon: slots a person may take (0x48c160 → header copy +0x1548).
    humans: map.players.filter(p => !p.computer).length,
    description: map.description,
    sha256: sha256(bytes),
  });
}
console.log(`Decoded ${manifest.maps.length} maps and both terrain sets`);

for (const section of ['PICT_INIT', 'PICT_MAIN_640', 'PICT_HUMAN_640', 'PICT_ROBOT_640']) {
  const pictures = parsePictures(byName.get(`[${section}]`));
  manifest.pictures[section] = [];
  for (const p of pictures) {
    const name = `pictures/${section.toLowerCase()}-${p.id}.png`;
    await write(name, encodePNG(p.width, p.height, p.rgba));
    manifest.pictures[section].push({ id: p.id, width: p.width, height: p.height, url: name });
  }
}

for (const section of ['SOUND', 'SOUND_MENU']) {
  const b = byName.get(`[${section}]`),
    count = b.readUInt32LE(0),
    // Native loader 0x541860: the second header word counts sample groups; every buffer is created
    // as mono PCM (WAVEFORMATEX 0x10001) at the header's rate and bit depth.
    channels = 1,
    rate = b.readUInt32LE(8),
    bits = b.readUInt32LE(12);
  const records = Array.from({ length: count }, (_, id) => {
    // 20-byte header, then 32-byte records: +8 PCM length, +20 data pointer, +0x1c priority
    // (the mixer 0x501f40 drops lower-priority sounds when 16 are queued in a frame).
    const p = 20 + id * 32;
    return {
      id,
      length: b.readUInt32LE(p + 8),
      offset: b.readUInt32LE(p + 20),
      priority: b[p + 0x1c],
      raw: [...Array(8)].map((_, i) => b.readUInt32LE(p + i * 4)),
    };
  });
  const total = records.reduce((n, r) => n + r.length, 0),
    base = b.length - total,
    relocation = records[0].offset - base;
  let cursor = base;
  for (const r of records) {
    const start = r.offset - relocation;
    if (start !== cursor || start + r.length > b.length)
      throw new Error('Noncontiguous sound data');
    cursor += r.length;
    const url = `audio/${section.toLowerCase()}-${r.id}.wav`;
    await write(url, wav(b.subarray(start, start + r.length), { channels, rate, bits }));
    manifest.audio.push({
      id: r.id,
      section,
      url,
      channels,
      rate,
      bits,
      duration: r.length / ((rate * channels * bits) / 8),
      priority: r.priority,
      raw: r.raw,
    });
  }
}
const musicBytes = await fs.readFile(path.join(source, 'Music/Music.dat')),
  music = parseArchive(musicBytes)[0].bytes;
const musicCount = music.readUInt32LE(0),
  musicBase = 4 + musicCount * 8;
for (let id = 0; id < musicCount; id++) {
  const p = 4 + id * 8,
    start = musicBase + music.readUInt32LE(p),
    length = music.readUInt32LE(p + 4);
  if (start + length > music.length) throw new Error('Music outside archive');
  const url = `music/${id}.wav`;
  await write(
    url,
    wav(music.subarray(start, start + length), { channels: 2, rate: 22050, bits: 16 }),
  );
  manifest.music.push({
    id,
    url,
    duration: length / 88200,
    format: 'PCM stereo 22050Hz 16-bit (inferred)',
  });
}
await write('raw/Music.dat', musicBytes);
for (const file of await fs.readdir(path.join(source, 'Video')))
  await write(`video/${file}`, await fs.readFile(path.join(source, 'Video', file)));
// The favicon: the game's icon. A patched install keeps the original executable as
// OUTLIVE.BAK.EXE; its Outlive.exe then carries a generic CD icon.
for (const file of ['OUTLIVE.BAK.EXE', 'Outlive.exe']) {
  const icon = exeIcon(await fs.readFile(path.join(source, file)).catch(() => Buffer.alloc(0)));
  if (!icon) continue;
  await write('favicon.ico', icon);
  break;
}
await json('manifest.json', manifest);
console.log(
  `Extracted ${manifest.audio.length} effects and ${manifest.music.length} music tracks. Assets: ${dest}`,
);
