import { createHash } from 'node:crypto';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function parseArchive(buffer) {
  if (buffer.length < 4) throw new Error('Truncated archive');
  const count = buffer.readUInt32LE(0);
  if (count < 1 || count > 10000 || 4 + count * 36 > buffer.length)
    throw new Error('Invalid archive directory');
  const entries = [];
  for (let i = 0; i < count; i++) {
    const p = 4 + i * 36;
    const name = buffer
      .subarray(p, p + 32)
      .toString('ascii')
      .split('\0')[0];
    const offset = buffer.readUInt32LE(p + 32);
    const end = i + 1 < count ? buffer.readUInt32LE(p + 68) : buffer.length;
    if (
      !/^\[[A-Z0-9_]+\]$/.test(name) ||
      offset < 4 + count * 36 ||
      end < offset ||
      end > buffer.length
    )
      throw new Error(`Invalid archive entry ${i}`);
    entries.push({ name, offset, length: end - offset, bytes: buffer.subarray(offset, end) });
  }
  return entries;
}

export function rgb565(color) {
  const r = color >>> 11,
    g = (color >>> 5) & 63,
    b = color & 31;
  return [(r << 3) | (r >>> 2), (g << 2) | (g >>> 4), (b << 3) | (b >>> 2), 255];
}

export function parseSprites(section) {
  if (section.length < 20) throw new Error('Truncated sprite section');
  const count = section.readUInt32LE(12),
    size = section.readUInt32LE(16),
    dataStart = 20 + count * 20;
  if (
    section.readUInt32LE(4) !== 0 ||
    section.readUInt32LE(8) !== 0 ||
    dataStart + size !== section.length
  )
    throw new Error('Unsupported sprite section layout');
  const data = section.subarray(dataStart),
    sprites = [];
  for (let i = 0; i < count; i++) {
    const p = 20 + i * 20;
    const [offset, palette, width, height, paletteCount] = [0, 4, 8, 12, 16].map(o =>
      section.readUInt32LE(p + o),
    );
    if (
      !width ||
      !height ||
      width > 4096 ||
      height > 4096 ||
      offset >= size ||
      palette + 512 > size
    )
      throw new Error(`Invalid sprite ${i}`);
    sprites.push({ id: i, offset, palette, width, height, paletteCount });
  }
  return { data, sprites };
}

export function decodeSprite(data, sprite, paletteVariant = 0, externalPalette = null, indices = false) {
  const { width, height, palette, paletteCount } = sprite;
  if (paletteVariant >= paletteCount) paletteVariant = 0;
  const colors = Array.from({ length: 256 }, (_, i) =>
    rgb565(
      externalPalette
        ? externalPalette.readUInt16LE(i * 2)
        : data.readUInt16LE(palette + paletteVariant * 512 + i * 2),
    ),
  );
  const rgba = new Uint8Array(width * height * 4);
  let p = sprite.offset,
    x = 0,
    y = 0,
    terminated = false;
  while (p + 5 <= data.length) {
    const dy = data.readInt16LE(p),
      dx = data.readInt16LE(p + 2),
      count = data[p + 4];
    p += 5;
    if (dy === -1 && dx === -1) {
      terminated = true;
      break;
    }
    if (dx % 2 || p + count > data.length) throw new Error(`Invalid sprite run ${sprite.id}`);
    y += dy;
    x += dx / 2;
    if (x < 0 || y < 0 || x + count > width || y >= height)
      throw new Error(`Sprite ${sprite.id} run outside ${width}x${height}: ${x},${y},${count}`);
    for (let i = 0; i < count; i++) {
      const index = data[p++];
      rgba.set(indices ? [index, 0, 0, 255] : colors[index], (y * width + x++) * 4);
    }
  }
  if (!terminated) throw new Error(`Unterminated sprite ${sprite.id}`);
  return rgba;
}

export function parsePictures(section) {
  const count = section.readUInt32LE(0),
    size = section.readUInt32LE(4),
    depth = section.readUInt32LE(8);
  if (depth !== 16 || 12 + count * 12 + size !== section.length)
    throw new Error('Unsupported picture layout');
  const base = 12 + count * 12;
  return Array.from({ length: count }, (_, id) => {
    const p = 12 + id * 12,
      offset = section.readUInt32LE(p),
      width = section.readUInt32LE(p + 4),
      height = section.readUInt32LE(p + 8);
    if (base + offset + width * height * 2 > section.length)
      throw new Error('Picture out of bounds');
    const rgba = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++)
      rgba.set(rgb565(section.readUInt16LE(base + offset + i * 2)), i * 4);
    return { id, width, height, rgba };
  });
}

export function wav(pcm, { channels = 1, rate = 22050, bits = 16 } = {}) {
  const h = Buffer.alloc(44);
  h.write('RIFF');
  h.writeUInt32LE(pcm.length + 36, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE((rate * channels * bits) / 8, 28);
  h.writeUInt16LE((channels * bits) / 8, 32);
  h.writeUInt16LE(bits, 34);
  h.write('data', 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
