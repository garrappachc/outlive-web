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

// The executable's first icon group (RT_GROUP_ICON 14 → RT_ICON 3 resources) as an .ico file, or
// null when the file isn't a PE image with one (a copy-protection loader carries no icon).
export function exeIcon(buffer) {
  if (buffer.length < 0x40 || buffer.readUInt16LE(0) !== 0x5a4d) return null;
  const pe = buffer.readUInt32LE(0x3c);
  if (pe + 24 > buffer.length || buffer.readUInt32LE(pe) !== 0x4550) return null;
  const sections = buffer.readUInt16LE(pe + 6),
    opt = pe + 24,
    table = opt + buffer.readUInt16LE(pe + 20),
    // PE32 keeps its data directories at +96, PE32+ at +112; the resource one is the third.
    rsrc = buffer.readUInt32LE(opt + (buffer.readUInt16LE(opt) === 0x20b ? 112 : 96) + 16);
  const offset = rva => {
    for (let i = 0; i < sections; i++) {
      const s = table + i * 40,
        va = buffer.readUInt32LE(s + 12),
        size = Math.max(buffer.readUInt32LE(s + 8), buffer.readUInt32LE(s + 16));
      if (rva >= va && rva < va + size) return buffer.readUInt32LE(s + 20) + rva - va;
    }
    return -1;
  };
  const base = offset(rsrc);
  if (!rsrc || base < 0) return null;
  // One directory level: the entry with this id (or the first, for id null).
  const entry = (dir, id) => {
    const named = buffer.readUInt16LE(base + dir + 12),
      count = named + buffer.readUInt16LE(base + dir + 14);
    for (let i = 0; i < count; i++) {
      const e = base + dir + 16 + i * 8;
      if (id === null || (i >= named && buffer.readUInt32LE(e) === id))
        return buffer.readUInt32LE(e + 4);
    }
    return null;
  };
  // Type → name → first language → the data entry's bytes.
  const resource = (type, id) => {
    let e = entry(0, type);
    if (e === null || !(e & 0x80000000)) return null;
    e = entry(e & 0x7fffffff, id);
    if (e === null || !(e & 0x80000000)) return null;
    e = entry(e & 0x7fffffff, null);
    if (e === null || e & 0x80000000) return null;
    const at = offset(buffer.readUInt32LE(base + e));
    return at < 0 ? null : buffer.subarray(at, at + buffer.readUInt32LE(base + e + 4));
  };
  const group = resource(14, null);
  if (!group || group.length < 6) return null;
  const count = group.readUInt16LE(4),
    images = [];
  for (let i = 0; i < count; i++) {
    const image = resource(3, group.readUInt16LE(6 + i * 14 + 12));
    if (!image) return null;
    images.push(image);
  }
  // .ico entries match the group's, with a file offset in place of the resource id.
  const ico = Buffer.alloc(6 + count * 16);
  group.copy(ico, 0, 0, 6);
  let at = ico.length;
  for (let i = 0; i < count; i++) {
    group.copy(ico, 6 + i * 16, 6 + i * 14, 6 + i * 14 + 12);
    ico.writeUInt32LE(at, 6 + i * 16 + 12);
    at += images[i].length;
  }
  return Buffer.concat([ico, ...images]);
}
