// Reject unsupported state instead of silently omitting it from the native adapter.
function object(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`${label}: expected object`);
  for (const key of Object.keys(value))
    if (!keys.includes(key)) throw new Error(`${label}: unsupported field ${key}`);
}
function integer(value, min, max, label) {
  if (!Number.isInteger(value) || value < min || value > max)
    throw new Error(`${label}: expected integer ${min}..${max}`);
}
export function validateFixture(f) {
  object(
    f,
    [
      'name',
      'width',
      'height',
      'seed',
      'startTick',
      'ticks',
      'wind',
      'walls',
      'units',
      'commands',
      'guidedMissiles',
      'napalm',
      'incendiary',
      'radioactiveCloud',
      'corrosiveGas',
    ],
    'fixture',
  );
  if (f.name !== undefined && typeof f.name !== 'string') throw new Error('name must be a string');
  const width = f.width ?? 32,
    height = f.height ?? 32,
    start = f.startTick ?? 0,
    ticks = f.ticks ?? 1;
  integer(width, 8, 256, 'width');
  integer(height, 8, 256, 'height');
  integer(start, 0, 95, 'startTick');
  integer(ticks, 0, 10000, 'ticks');
  integer(f.seed ?? 1, 1, 2147483646, 'seed');
  const point = (p, label) => {
    if (!Array.isArray(p) || p.length !== 2) throw new Error(`${label}: expected [x,y]`);
    integer(p[0], 1, width - 2, `${label}.x`);
    integer(p[1], 1, height - 2, `${label}.y`);
  };
  if (f.wind !== undefined) {
    object(f.wind, ['dir', 'speed', 'dirTarget', 'speedTarget', 'dirWait', 'speedWait'], 'wind');
    for (const [key, value] of Object.entries(f.wind))
      integer(value, 0, key.includes('Wait') ? 49 : key.startsWith('dir') ? 15 : 99, `wind.${key}`);
  }
  for (const key of ['walls', 'units', 'commands'])
    if (f[key] !== undefined && !Array.isArray(f[key])) throw new Error(`${key}: expected array`);
  const walls = new Set();
  for (const p of f.walls ?? []) {
    point(p, 'wall');
    walls.add(p.join(','));
  }
  if ((f.units?.length ?? 0) > 32) throw new Error('At most 32 units are supported');
  if (f.guidedMissiles !== undefined) {
    if (!Array.isArray(f.guidedMissiles)) throw new Error('guidedMissiles: expected owner IDs');
    for (const owner of f.guidedMissiles) integer(owner, 0, 1, 'guidedMissiles owner');
  }
  if (f.napalm !== undefined) {
    if (!Array.isArray(f.napalm)) throw new Error('napalm: expected owner IDs');
    for (const owner of f.napalm) integer(owner, 0, 1, 'napalm owner');
  }
  if (f.incendiary !== undefined) {
    if (!Array.isArray(f.incendiary)) throw new Error('incendiary: expected owner IDs');
    for (const owner of f.incendiary) integer(owner, 0, 1, 'incendiary owner');
  }
  if (f.corrosiveGas !== undefined) {
    if (!Array.isArray(f.corrosiveGas)) throw new Error('corrosiveGas: expected owner IDs');
    for (const owner of f.corrosiveGas) integer(owner, 0, 1, 'corrosiveGas owner');
  }
  if (f.radioactiveCloud !== undefined) {
    if (!Array.isArray(f.radioactiveCloud)) throw new Error('radioactiveCloud: expected owner IDs');
    for (const owner of f.radioactiveCloud) integer(owner, 0, 1, 'radioactiveCloud owner');
  }
  const occupied = new Set();
  for (const u of f.units ?? []) {
    object(u, ['type', 'owner', 'x', 'y', 'dir', 'state', 'move'], 'unit');
    if (![0, 4, 5, 6, 7, 9, 10, 11, 29, 30, 34, 35].includes(u.type ?? 6))
      throw new Error(
        'Supported units: Builder (0), Rocket Launcher (4), Flamethrower (5), Tank (6), Heavy Tank (7), Chopper (9), Fighter (10), Vampire (11), Chaos (29), Incinerator (30), Thunder (34), Apocalypse (35)',
      );
    integer(u.owner ?? 0, 0, 1, 'owner');
    point([u.x, u.y], 'unit');
    integer(u.dir ?? 0, 0, 15, 'dir');
    const key = [u.x, u.y].join(',');
    if (occupied.has(key) || walls.has(key))
      throw new Error('Units must start on distinct clear cells');
    occupied.add(key);
    if (u.move !== undefined) point(u.move, 'move');
    if (u.state !== undefined) {
      object(
        u.state,
        [
          'hp',
          'hpFrac',
          'dir1',
          'wantDir',
          'wantDir1',
          'turnWait',
          'turnWait1',
          'paralysis',
          'cooldowns',
          'missileReserve',
          'active',
          'energy',
          'auto',
        ],
        'state',
      );
      for (const [k, v] of Object.entries(u.state)) {
        if (k === 'auto') {
          if (![9, 29].includes(u.type) || typeof v !== 'boolean')
            throw new Error('auto requires a Chopper or Chaos and a boolean');
        } else if (k === 'active' || k === 'energy') {
          if (k === 'energy' && u.type === 29 && f.radioactiveCloud?.includes(u.owner ?? 0)) {
            integer(v, 0, 210 * 65536, k);
            continue;
          }
          if (k === 'energy' && u.type === 9 && f.incendiary?.includes(u.owner ?? 0)) {
            integer(v, 0, 100 * 65536, k);
            continue;
          }
          if (u.type !== 5 || !f.napalm?.includes(u.owner ?? 0))
            throw new Error('Napalm state requires a researched Flamethrower');
          if (k === 'active') {
            if (typeof v !== 'boolean') throw new Error('active: expected boolean');
          } else integer(v, 0, 300 * 65536, k);
        } else if (k === 'missileReserve') {
          if (u.type !== 35) throw new Error('missileReserve is only supported for Apocalypse');
          integer(v, 0, 10 * 65536, k);
        } else if (k === 'cooldowns') {
          if (!Array.isArray(v) || v.length !== 2)
            throw new Error('cooldowns: expected two counters');
          v.forEach(n => integer(n, 0, 255, k));
        } else
          integer(
            v,
            k === 'hp' ? 1 : 0,
            k === 'hp' || k === 'hpFrac' || k === 'paralysis'
              ? 65535
              : k.startsWith('turn')
                ? 31
                : 15,
            k,
          );
      }
    }
  }
  for (const c of f.commands ?? []) {
    object(c, ['tick', 'id', 'kind', 'x', 'y', 'targetId'], 'command');
    integer(c.tick, start + 1, start + ticks, 'command.tick');
    integer(c.id, 1, f.units?.length ?? 0, 'command.id');
    if (
      !['move', 'stop', 'attack', 'incendiary', 'radioactiveCloud', 'corrosiveGas'].includes(c.kind)
    )
      throw new Error(
        'Only move, stop, attack, incendiary, radioactiveCloud and corrosiveGas commands are supported',
      );
    if (
      c.kind === 'incendiary' &&
      (f.units[c.id - 1].type !== 9 || !f.incendiary?.includes(f.units[c.id - 1].owner ?? 0))
    )
      throw new Error('incendiary requires a researched Chopper');
    if (
      c.kind === 'radioactiveCloud' &&
      (f.units[c.id - 1].type !== 29 || !f.radioactiveCloud?.includes(f.units[c.id - 1].owner ?? 0))
    )
      throw new Error('radioactiveCloud requires a researched Chaos');
    if (
      c.kind === 'corrosiveGas' &&
      (f.units[c.id - 1].type !== 11 || !f.corrosiveGas?.includes(f.units[c.id - 1].owner ?? 0))
    )
      throw new Error('corrosiveGas requires a researched Vampire');
    if (c.kind === 'attack' || (c.kind === 'incendiary' && c.targetId !== undefined)) {
      integer(c.targetId, 1, f.units?.length ?? 0, 'command.targetId');
      if (c.targetId === c.id) throw new Error('Cannot attack self');
      if (
        f.units[c.id - 1].type === 4 &&
        ![9, 10, 11, 34, 35].includes(f.units[c.targetId - 1].type)
      )
        throw new Error('Rocket Launchers can attack only aircraft');
      if ((f.units[c.id - 1].owner ?? 0) === (f.units[c.targetId - 1].owner ?? 0))
        throw new Error('Attack target must belong to the opposing player');
    } else if (c.targetId !== undefined) throw new Error('Only attack takes targetId');
    if (
      c.kind === 'move' ||
      c.kind === 'radioactiveCloud' ||
      (c.kind === 'incendiary' && c.targetId === undefined)
    )
      point([c.x, c.y], 'command');
    else if (c.x !== undefined || c.y !== undefined)
      throw new Error('Stop, attack and corrosiveGas do not take coordinates');
  }
  return f;
}
