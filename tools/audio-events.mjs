// Native audio routing from Outlive.exe and INFOTIPO. See docs/AUDIO.md.
// Offsets here include the u32 record ID (native structures exclude it).
export function parseAudioEvents(buffer, { soundCount = 489 } = {}) {
  if (buffer.length < 4) throw new Error('Truncated audio unit table');
  const count = buffer.readUInt32LE(0);
  if (count > 4096 || 4 + count * 911 > buffer.length)
    throw new Error('Truncated audio unit table');
  const units = {},
    effects = {};
  const check = id => {
    if (!Number.isInteger(id) || id < 0 || id >= soundCount)
      throw new Error(`Audio ID outside SOUND: ${id}`);
    return id;
  };
  for (let i = 0; i < count; i++) {
    const p = 4 + i * 911,
      id = buffer.readUInt32LE(p),
      category = buffer[p + 356];
    if (category === 2) {
      const base = buffer.readUInt16LE(p + 366),
        size = buffer[p + 368];
      effects[id] = {
        spawn: base === 65535 ? [] : Array.from({ length: size }, (_, j) => check(base + j)),
        impactType: buffer.readUInt16LE(p + 374) || null,
        source: { section: 'INFOTIPO', offset: p + 366, length: 10 },
      };
    } else if (id < 52) {
      const base = buffer.readUInt16LE(p + 577),
        ready = buffer.readUInt16LE(p + 579);
      const lists = {};
      for (const [slot, name] of ['select', 'order', 'attackOrder'].entries()) {
        const size = buffer[p + 605 + slot];
        if (size > 8) throw new Error(`Invalid ${name} sound count for type ${id}`);
        lists[name] =
          base === 65535
            ? []
            : Array.from({ length: size }, (_, j) => check(base + buffer[p + 581 + slot * 8 + j]));
      }
      units[id] = {
        ...lists,
        ready: ready === 65535 ? [] : [check(ready)],
        source: { section: 'INFOTIPO', offset: p + 577, length: 31 },
      };
    }
  }
  return {
    version: 1,
    units,
    effects,
    source: {
      section: 'INFOTIPO',
      native: 'Outlive.exe',
      evidence:
        'Static x86 disassembly: select 0x44b14e; order 0x44b2b8; attackOrder 0x45624f; effect spawn 0x4d7d1a; ready 0x4e0ec0',
      limitations: [
        'Spatial attenuation and mixer priorities are browser approximations.',
        'Unit death effect selection is not yet recovered.',
      ],
    },
  };
}
