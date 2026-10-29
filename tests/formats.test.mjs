import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  parseArchive,
  parseSprites,
  decodeSprite,
  parsePictures,
  exeIcon,
} from '../tools/archive.mjs';
import { parseMap, parseTerrain } from '../tools/maps.mjs';
import { parseStringTable, parseUnitMetadata } from '../tools/metadata.mjs';
import { parseSubpalettes, composeAtlas, spriteSpans } from '../tools/unit-images.mjs';
import { parseMenu } from '../tools/interface-images.mjs';
const assets = new URL('../public/assets/', import.meta.url);
const raw = name => fs.readFileSync(new URL(`raw/${name}.bin`, assets));
const available = fs.existsSync(new URL('manifest.json', assets));
test('archive rejects corrupt directory offsets', () => {
  assert.throws(() => parseArchive(Buffer.alloc(3)));
  const b = Buffer.alloc(44);
  b.writeUInt32LE(1);
  b.write('[TEST]', 4);
  b.writeUInt32LE(500, 36);
  assert.throws(() => parseArchive(b), /Invalid archive entry/);
});
test('every original sprite decodes inside its declared bounds', { skip: !available }, () => {
  const { data, sprites } = parseSprites(raw('GRAPH_SPR'));
  assert.equal(sprites.length, 13121);
  for (const s of sprites) assert.equal(decodeSprite(data, s).length, s.width * s.height * 4);
  const corrupt = Buffer.from(data);
  corrupt.writeInt16LE(-30000, sprites[1].offset + 2);
  assert.throws(() => decodeSprite(corrupt, sprites[1]), /outside/);
});
test('original string and unit identities survive decoding', { skip: !available }, () => {
  const strings = parseStringTable(raw('HELP'));
  assert.match(strings[25], /Ore Extractors/);
  const units = parseUnitMetadata(raw('INFOTIPO'));
  assert.equal(units.length, 331);
  assert.equal(units.find(u => u.id === 6).name, 'Tank');
  assert.equal(units.find(u => u.id === 6).hp, 500);
  assert.equal(units.find(u => u.id === 255).name, 'Mine');
  assert.equal(units.find(u => u.id === 36).cost, 1250);
});
test('both terrain sets and all original maps remain consistent', { skip: !available }, () => {
  const manifest = JSON.parse(fs.readFileSync(new URL('manifest.json', assets)));
  assert.equal(manifest.maps.length, 39);
  const terrain = {
    forest: parseTerrain(raw('TERRAIN_FOREST')),
    urban: parseTerrain(raw('TERRAIN_URBAN')),
  };
  assert.equal(terrain.forest.count, 2373);
  assert.equal(terrain.urban.count, 1584);
  for (const entry of manifest.maps) {
    const decoded = JSON.parse(fs.readFileSync(new URL(`maps/${entry.id}.json`, assets)));
    const original = fs.readFileSync(new URL(`original-maps/${decoded.source.filename}`, assets));
    const map = parseMap(original, decoded.source.filename);
    assert.deepEqual(map, decoded);
    for (const t of map.tiles) assert.ok((t & 4095) < terrain[map.terrain].count);
    for (const o of [...map.objects, ...map.spawns]) {
      assert.ok(o.x < map.width);
      assert.ok(o.y < map.height);
      assert.ok(o.owner <= 8);
    }
  }
});
test('menu screens keep their MENU_INFO frames and the Custom Map list icons', { skip: !available }, () => {
  const menu = parseMenu(raw('HOT_MENU'), raw('FONT_MENU'), raw('CONST_MENU'), raw('MENU_INFO'), raw('MOUSE_ANIM_MENU'));
  const single = menu.screens[3],
    config = menu.screens[6];
  assert.equal(single.name, 'Single Player');
  assert.deepEqual([single.background, ...single.title], [1, 265, 84]);
  assert.equal(config.name, 'Game Configuration');
  assert.equal(single.frame.filter(t => t >= 0).length + single.shade.filter(t => t >= 0).length, 179);
  assert.deepEqual(menu.backgrounds[1], { tile: 300, level: 3 });
  assert.equal(menu.hotspots[22].tip, 'Custom \x01Map');
  assert.deepEqual(menu.hotspots[22].tiles, [2549, 2549, 2550, 2549]);
  const manifest = JSON.parse(fs.readFileSync(new URL('manifest.json', assets)));
  const humans = id => manifest.maps.find(m => m.id === id).humans;
  assert.deepEqual(['help-request-map', '3-islands-map', 'radar-map'].map(humans), [2, 3, 8]);
});
test(
  'weapon slots, masks, ranges and movement layer match original records',
  { skip: !available },
  () => {
    const units = new Map(parseUnitMetadata(raw('INFOTIPO')).map(t => [t.id, t]));
    assert.deepEqual(units.get(6).weapons[0], {
      slot: 0,
      delayTicks: 21,
      projectile: 66,
      targetMask: 5,
      damage: 50,
      aimPart: 1,
    });
    assert.equal(units.get(6).attackRange, 5);
    assert.equal(units.get(6).sightRange, 6);
    assert.equal(units.get(6).ground, true);
    assert.equal(units.get(43).weapons[0].targetMask, 2);
    assert.equal(units.get(43).weapons[0].delayTicks, 5);
    assert.deepEqual(units.get(10).weapons[1], {
      slot: 1,
      delayTicks: 15,
      projectile: 74,
      targetMask: 2,
      damage: 40,
      aimPart: 0,
    });
    assert.equal(units.get(10).ground, false);
    assert.equal(units.get(12).weapons[0].targetMask, 0);
    const generated = JSON.parse(fs.readFileSync(new URL('units.json', assets)));
    for (const t of generated)
      assert.deepEqual(t, units.get(t.id), 'Regenerate assets after changing the decoder');
  },
);
test(
  'headquarters composites use original tile layout and team palettes',
  { skip: !available },
  () => {
    const graphics = parseSprites(raw('GRAPH_SPR')),
      units = parseUnitMetadata(raw('INFOTIPO')),
      palettes = parseSubpalettes(raw('SUBPALETA'));
    const unit = units.find(u => u.id === 12),
      span = spriteSpans(units, graphics.sprites.length),
      green = composeAtlas(unit, graphics, palettes, 4, span).body,
      red = composeAtlas(unit, graphics, palettes, 1, span).body;
    assert.ok(green.meta.cw > 180);
    assert.equal(green.meta.states, 10);
    assert.equal(green.meta.intact, 7);
    assert.equal(green.width, red.width);
    assert.notDeepEqual(green.rgba, red.rgba);
    const tank = composeAtlas(
      units.find(u => u.id === 6),
      graphics,
      palettes,
      4,
      span,
    ).parts.meta;
    assert.deepEqual(
      tank.map(p => p.slot),
      [0, 1, 5],
    );
    assert.equal(tank[0].directional, true);
    assert.equal(tank[0].count, 45);
    assert.equal(parsePictures(raw('PICT_MAIN_640'))[0].width, 640);
  },
);

test('Electro bolt and impact retain the native alpha-mask indices and both layers', () => {
  const units = parseUnitMetadata(raw('INFOTIPO')), graphics = parseSprites(raw('GRAPH_SPR')),
    palettes = parseSubpalettes(raw('SUBPALETA')), span = spriteSpans(units, graphics.sprites.length);
  for (const id of [138, 139]) {
    const unit = units.find(t => t.id === id);
    assert.equal(unit.renderMode, 2);
    assert.equal(unit.renderColor, 0x7eff);
    const { parts, masks } = composeAtlas(unit, graphics, palettes, 0, span);
    assert.equal(parts.meta.length, 2);
    assert.deepEqual(masks.meta, parts.meta);
    const indices = decodeSprite(graphics.data, graphics.sprites[unit.graphics[0].sprite], 0, null, true);
    assert.ok(indices.some((v, i) => i % 4 === 3 && v === 255));
    assert.ok(indices.every((v, i) => i % 4 !== 1 && i % 4 !== 2 || v === 0));
    for (let y = 0; y < unit.graphics[0].height; y++)
      assert.deepEqual(masks.rgba.slice(y * masks.width * 4, (y * masks.width + unit.graphics[0].width) * 4),
        indices.slice(y * unit.graphics[0].width * 4, (y + 1) * unit.graphics[0].width * 4));
  }
});

test('cloud atlas extraction selects the original pre-scaled transparency palettes', () => {
  const units = parseUnitMetadata(raw('INFOTIPO')), graphics = parseSprites(raw('GRAPH_SPR')),
    palettes = parseSubpalettes(raw('SUBPALETA')), span = spriteSpans(units, graphics.sprites.length),
    unit = units.find(t => t.id === 162), sprite = graphics.sprites[unit.graphics[0].sprite];
  assert.equal(sprite.paletteCount, 8);
  assert.equal(graphics.data.readUInt16LE(sprite.palette + 4 * 512 + 100 * 2), 0x6201);
  for (const level of [4, 7]) {
    const { parts } = composeAtlas(unit, graphics, palettes, 0, span, level),
      expected = decodeSprite(graphics.data, sprite, level);
    for (let y = 0; y < sprite.height; y++)
      assert.deepEqual(parts.rgba.slice(y * parts.width * 4, (y * parts.width + sprite.width) * 4),
        expected.slice(y * sprite.width * 4, (y + 1) * sprite.width * 4));
  }
});

test('fog atlases use native dim palettes for team buildings and neutral scenery', () => {
  const units = parseUnitMetadata(raw('INFOTIPO')), graphics = parseSprites(raw('GRAPH_SPR')),
    palettes = parseSubpalettes(raw('SUBPALETA')), span = spriteSpans(units, graphics.sprites.length);
  for (const id of [12, 16, 224, 255, 256]) {
    const unit = units.find(t => t.id === id), variant = unit.paletteVariants === 2 ? 1 : 4,
      normal = composeAtlas(unit, graphics, palettes, 1, span),
      fog = composeAtlas(unit, graphics, palettes, 1, span, variant);
    for (const key of ['body', 'parts']) {
      if (!normal[key]) continue;
      assert.deepEqual(normal[key].meta, fog[key].meta);
      assert.notDeepEqual(normal[key].rgba, fog[key].rgba);
      assert.deepEqual(normal[key].rgba.filter((_, i) => i % 4 === 3),
        fog[key].rgba.filter((_, i) => i % 4 === 3), 'fog darkens colors without making sprites transparent');
    }
    const part = fog.parts.meta.find(p => !p.shadow), sprite = graphics.sprites[unit.graphics[part.slot].sprite],
      palette = palettes.find(p => p.id === id), bank = palette?.bytes.subarray(
        (palette.variants + variant) * 512, (palette.variants + variant + 1) * 512),
      expected = decodeSprite(graphics.data, sprite, variant, bank);
    for (let y = 0; y < sprite.height; y++)
      assert.deepEqual(fog.parts.rgba.slice(((part.top + y) * fog.parts.width) * 4,
        ((part.top + y) * fog.parts.width + sprite.width) * 4),
      expected.slice(y * sprite.width * 4, (y + 1) * sprite.width * 4));
  }
});
test('the favicon is the executable icon group; non-PE files have none', () => {
  assert.equal(exeIcon(Buffer.alloc(0)), null);
  assert.equal(exeIcon(Buffer.from('MZ' + '\0'.repeat(100))), null);
  const ico = new URL('favicon.ico', assets);
  if (!fs.existsSync(ico)) return;
  const b = fs.readFileSync(ico);
  // One 32×32 16-colour image, its bitmap right after the 22-byte header.
  assert.deepEqual([b.readUInt16LE(2), b.readUInt16LE(4), b[6], b[7], b.readUInt16LE(12)], [1, 1, 32, 32, 4]);
  assert.equal(b.readUInt32LE(18), 22);
  assert.equal(b.length, 22 + b.readUInt32LE(14));
});

test('a map sound directory (header +0x36, 0x5027b0) lists names, lengths and offsets', () => {
  const manifest = JSON.parse(fs.readFileSync(new URL('manifest.json', assets))),
    { source } = JSON.parse(fs.readFileSync(new URL(`maps/${manifest.maps[0].id}.json`, assets))),
    original = fs.readFileSync(new URL(`original-maps/${source.filename}`, assets)),
    at = original.readUInt32LE(0x36),
    pcm = Buffer.from([0x80, 0x90, 0x70]),
    entry = Buffer.alloc(0xb8);
  entry.write('Hello.wav', 0x2c);
  entry.writeUInt32LE(pcm.length, 0xb0);
  entry.writeUInt32LE(at, 0xb4);
  // The sound data takes the old directory's place; the new directory follows it.
  const map = Buffer.concat([original.subarray(0, at), pcm, Buffer.from([1, 0, 0, 0]), entry]);
  map.writeUInt32LE(at + pcm.length, 0x36);
  assert.deepEqual(parseMap(map, source.filename).sounds, [{ name: 'Hello.wav', length: 3, offset: at }]);
});
