import { readText } from './metadata.mjs';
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
  return {
    name: readText(buffer, 176, 32) || filename,
    description: readText(buffer, 240, 1024),
    terrain: buffer.readUInt32LE(16) === 1 ? 'forest' : 'urban',
    // Header 0xe40 / 0xe44: the neutral Abominable spawner's cap and index into 0x55f7a4 (0x422c70).
    abominableCap: buffer.readUInt32LE(0xe40),
    abominableSpawnRate: buffer.readUInt32LE(0xe44),
    // Header 0xe48: index into 0x55f7c0, the neutral Abominables' provocation rate.
    abominableRate: buffer.readUInt32LE(0xe48),
    width,
    height,
    players,
    tiles,
    objects: objects.filter(x => !x.spawn),
    spawns: objects.filter(x => x.spawn),
    source: {
      filename,
      terrainStart,
      objectStart,
      bytes: buffer.length,
      unparsedBytes: buffer.length - objectStart - (objectCount + spawnCount) * 18,
    },
  };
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
