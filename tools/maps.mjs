import { readText } from './metadata.mjs';
// Header +0x36 (0x422c70 → 0x5027b0): the map's own sound directory, a u32 count then 0xb8-byte
// entries: name +0x2c, length +0xb0, data offset from the file start +0xb4. The data is 8-bit mono
// PCM at 22050 Hz (stream channel 0x17f8). Every installed map has an empty one.
function parseSounds(buffer) {
  const at = buffer.readUInt32LE(0x36);
  if (!at || at + 4 > buffer.length) return [];
  return Array.from({ length: buffer.readUInt32LE(at) }, (_, i) => {
    const p = at + 4 + i * 0xb8;
    return { name: readText(buffer, p + 0x2c, 0x84), length: buffer.readUInt32LE(p + 0xb0),
      offset: buffer.readUInt32LE(p + 0xb4) };
  });
}
export function parseMap(buffer, filename = '') {
  if (buffer.length < 3776 || buffer.readUInt32LE(0) !== 0x4d4f)
    throw new Error('Invalid Outlive map');
  const width = buffer.readUInt32LE(20),
    height = buffer.readUInt32LE(24),
    playerCount = buffer.readUInt32LE(28),
    objectCount = buffer.readUInt32LE(32),
    spawnCount = buffer.readUInt32LE(36);
  if (!width || !height || width > 512 || height > 512 || playerCount > 8)
    throw new Error('Unsupported map dimensions');
  const terrainStart = 3776 + playerCount * 2188,
    objectStart = terrainStart + width * height * 2 + 544;
  if (objectStart + (objectCount + spawnCount) * 18 > buffer.length)
    throw new Error('Truncated map payload');
  const players = Array.from({ length: playerCount }, (_, id) => {
    const p = 3776 + id * 2188;
    return {
      id,
      // +0: the slot is the computer's alone, never offered to a person (0x48c160).
      computer: buffer.readUInt32LE(p) !== 0,
      faction: buffer.readUInt32LE(p + 4),
      color: buffer.readUInt32LE(p + 8),
      credits: buffer.readUInt32LE(p + 16),
      x: buffer.readUInt32LE(p + 20),
      y: buffer.readUInt32LE(p + 24),
      // +0x44: the stance it declares toward each player (0 enemy, 1 neutral, 2 ally); +0x4c: per
      // research record 0 available, 1 researched, 255 not available. Only "Map defaults" reads
      // them (0x41dc40, 0x506040).
      stances: [...buffer.subarray(p + 0x44, p + 0x4c)],
      researchState: [...buffer.subarray(p + 0x4c, p + 0x4c + 152)],
      name: readText(buffer, p + 2124, 32),
    };
  });
  const tiles = Array.from({ length: width * height }, (_, i) =>
    buffer.readUInt16LE(terrainStart + i * 2),
  );
  const objects = Array.from({ length: objectCount + spawnCount }, (_, i) => {
    const p = objectStart + i * 18;
    return {
      owner: buffer[p],
      type: buffer.readUInt16LE(p + 1),
      x: buffer[p + 3],
      y: buffer[p + 4],
      raw: [...buffer.subarray(p + 5, p + 18)],
      spawn: i >= objectCount,
    };
  });
  // 0x51a910: 0x220 bytes after the terrain, eight hero records of 0x44 bytes (+0x20, the hero's
  // object, is filled in at load). Voices index the map's own sounds.
  const heroes = Array.from({ length: 8 }, (_, i) => {
    const p = terrainStart + width * height * 2 + i * 0x44,
      list = (at, n) => [...buffer.subarray(p + at, p + at + Math.min(8, buffer[p + n]))];
    return {
      name: readText(buffer, p, 32),
      maxHp: buffer.readUInt16LE(p + 0x22),
      icon: buffer[p + 0x24],
      armor: buffer[p + 0x25],
      range: buffer[p + 0x26],
      sight: buffer[p + 0x27],
      color: buffer[p + 0x28],
      voices: [list(0x29, 0x41), list(0x31, 0x42), list(0x39, 0x43)],
    };
  });
  const { locations, events } = parseEvents(buffer, objectStart + (objectCount + spawnCount) * 18);
  return {
    name: readText(buffer, 176, 32) || filename,
    description: readText(buffer, 240, 1024),
    terrain: buffer.readUInt32LE(16) === 1 ? 'forest' : 'urban',
    // Header 0xe40 / 0xe44: the neutral Abominable spawner's cap and index into 0x55f7a4 (0x422c70).
    abominableCap: buffer.readUInt32LE(0xe40),
    abominableSpawnRate: buffer.readUInt32LE(0xe44),
    // Header 0xe48: index into 0x55f7c0, the neutral Abominables' provocation rate.
    abominableRate: buffer.readUInt32LE(0xe48),
    // Header 0xe4c: the Market's activity level, offer count and offer weights of types 0–10,
    // which "Map defaults" uses instead of the MARKET section's (0x489800).
    market: {
      level: buffer.readInt32LE(0xe4c),
      offers: buffer.readInt32LE(0xe50),
      weights: Array.from({ length: 11 }, (_, i) => buffer.readInt32LE(0xe54 + i * 4)),
    },
    width,
    height,
    players,
    tiles,
    objects: objects.filter(x => !x.spawn),
    spawns: objects.filter(x => x.spawn),
    heroes,
    locations,
    events,
    sounds: parseSounds(buffer),
    source: {
      filename,
      terrainStart,
      objectStart,
      bytes: buffer.length,
      unparsedBytes: buffer.length - objectStart - (objectCount + spawnCount) * 18,
    },
  };
}

// The map's locations (0x521220) and events (0x51a6a0), read after the objects; "Map defaults"
// runs these events (public/sim/triggers.mjs). Locations: u32 unused, count, list head, free
// head, 128 u32 next links, then count × (id, left, top, right, bottom) in pixels; the live ones
// are those linked from the head (0x521440). Events: u32 count, records, string bytes, then
// per event a 0x8b-byte record (name, +0x86 player mask, +0x89 conditions, +0x8a actions) and
// its 0x1d-byte condition then action records, each followed by a u32-sized string.
function parseEvents(buffer, start) {
  if (start >= buffer.length) return { locations: [], events: [] };
  try {
    let p = start + 4;
    const count = buffer.readUInt32LE(p),
      head = buffer.readInt32LE(p + 4),
      next = Array.from({ length: 128 }, (_, i) => buffer.readInt32LE(p + 12 + i * 4)),
      rects = new Map();
    p += 12 + 512;
    for (let i = 0; i < count; i++, p += 20) {
      const r = k => buffer.readInt32LE(p + 4 + k * 4);
      rects.set(buffer.readInt32LE(p), {
        x0: Math.trunc(r(0) / 48),
        y0: Math.trunc(r(1) / 24),
        x1: Math.trunc(r(2) / 48),
        y1: Math.trunc(r(3) / 24),
      });
    }
    const locations = [];
    for (let id = head, n = 0; id > 0 && id < 128 && n < 128; id = next[id], n++)
      if (rects.has(id)) locations.push({ id, ...rects.get(id) });
    const total = buffer.readUInt32LE(p);
    p += 12;
    const events = [];
    for (let i = 0; i < total; i++) {
      const conditions = buffer[p + 0x89],
        actions = buffer[p + 0x8a],
        event = {
          name: readText(buffer, p, 0x80),
          players: buffer.readUInt16LE(p + 0x86),
          conditions: [],
          actions: [],
        };
      p += 0x8b;
      for (let k = 0; k < conditions + actions; k++) {
        const r = p,
          size = buffer.readUInt32LE(r + 0x1d);
        p += 0x1d + 4 + size;
        (k < conditions ? event.conditions : event.actions).push({
          type: buffer[r + 4] & 0x7f,
          player: buffer.readUInt16LE(r + 5),
          player2: buffer.readUInt16LE(r + 7),
          unit: buffer.readUInt16LE(r + 9),
          location: buffer[r + 0xb],
          location2: buffer[r + 0xc],
          research: buffer[r + 0xd],
          value: buffer[r + 0xe],
          mode: buffer[r + 0xf],
          minutes: buffer[r + 0x10],
          seconds: buffer[r + 0x11],
          compare: buffer[r + 0x12],
          counter: buffer[r + 0x13],
          relative: buffer[r + 0x14],
          number: buffer.readInt32LE(r + 0x15),
          text: readText(buffer, r + 0x21, size),
        });
      }
      events.push(event);
    }
    return { locations, events };
  } catch {
    throw new Error('Truncated map events');
  }
}

export function parseTerrain(buffer) {
  const count = buffer.readUInt32LE(0),
    paletteCount = buffer.readUInt32LE(4),
    pixelBytes = buffer.readUInt32LE(8),
    paletteBase = 12 + count * 16,
    pixelBase = paletteBase + paletteCount * 768;
  if (count > 10000 || pixelBase + pixelBytes !== buffer.length)
    throw new Error('Invalid terrain section');
  const tiles = Array.from({ length: count }, (_, id) => {
    const p = 12 + id * 16,
      offset = buffer.readUInt32LE(p),
      palette = buffer.readUInt32LE(p + 4);
    if (offset + 1152 > pixelBytes || palette >= paletteCount)
      throw new Error('Invalid terrain tile');
    const rgba = new Uint8Array(48 * 24 * 4);
    for (let j = 0; j < 1152; j++) {
      const c = paletteBase + palette * 768 + buffer[pixelBase + offset + j] * 3;
      rgba.set([buffer[c], buffer[c + 1], buffer[c + 2], 255], j * 4);
    }
    return { id, width: 48, height: 24, rgba, metadata: [...buffer.subarray(p + 8, p + 16)] };
  });
  return { count, paletteCount, tiles };
}
