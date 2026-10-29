const textDecoder = new TextDecoder('windows-1252');
export const readText = (buffer, offset, length) =>
  textDecoder.decode(buffer.subarray(offset, offset + length)).split('\0')[0];
export function parseStringTable(buffer) {
  if (buffer.length < 8) throw new Error('Truncated string table');
  const count = buffer.readUInt32LE(0),
    size = buffer.readUInt32LE(4),
    base = 8 + 4 * count;
  if (base + size !== buffer.length) throw new Error('Invalid string table size');
  return Array.from({ length: count }, (_, i) => {
    const offset = buffer.readUInt32LE(8 + i * 4);
    if (offset >= size) throw new Error('String offset outside table');
    return readText(buffer, base + offset, size - offset);
  });
}
// Native Editor.exe loader 0x40fbc0: u32 ID followed by 907-byte record.
// Numeric field meanings are data inferences, pending runtime equivalence tests.
export function parseUnitMetadata(buffer) {
  const count = buffer.readUInt32LE(0);
  if (4 + count * 911 > buffer.length) throw new Error('Truncated unit table');
  const blobStart = 4 + count * 911,
    gridStart = blobStart + 4 + buffer.readUInt32LE(blobStart),
    gridCount = buffer.readUInt32LE(gridStart);
  if (gridStart + 4 + gridCount * 48 !== buffer.length) throw new Error('Invalid unit grid table');
  return Array.from({ length: count }, (_, i) => {
    const p = 4 + i * 911;
    // 0x444090 / 0x42b6e0: inclusive left/right hit spans for each pixel row,
    // relative to the entity draw origin. Empty rows have left > right.
    const hitOffset = buffer.readUInt32LE(p + 4 + 0x215),
      hitHeight = buffer[p + 4 + 0x164];
    if (hitOffset + hitHeight * 2 > buffer.readUInt32LE(blobStart))
      throw new Error('Unit hit mask outside blob');
    const graphics = Array.from({ length: 6 }, (_, g) => {
      const a = p + 4 + g * 14;
      return {
        x: buffer.readInt16LE(a + 4),
        y: buffer.readInt16LE(a + 6),
        width: buffer[a + 8],
        height: buffer[a + 9],
        sprite: buffer.readUInt16LE(a + 10),
        flags: buffer.readUInt16LE(a + 12),
      };
    });
    return {
      id: buffer.readUInt32LE(p),
      name: readText(buffer, p + 503, 32),
      sprite: graphics[0].sprite,
      graphics,
      kind: buffer[p + 4 + 0x160],
      paletteVariants: buffer[p + 4 + 0x1e4],
      // 0x4d8810: palette, constant-colour alpha mask, refraction, or both.
      renderMode: buffer[p + 4 + 0x165],
      renderColor: buffer.readUInt16LE(p + 4 + 0x166),
      hitMask: [...buffer.subarray(blobStart + 4 + hitOffset, blobStart + 4 + hitOffset + hitHeight * 2)],
      hp: buffer.readUInt16LE(p + 546),
      armor: buffer[p + 550],
      damage: buffer.readUInt16LE(p + 499),
      cost: buffer.readUInt16LE(p + 564),
      productionTicks: buffer.readUInt16LE(p + 566),
      faction: buffer[p + 572],
      weapons: Array.from({ length: 2 }, (_, slot) => ({
        slot,
        delayTicks: buffer[p + 489 + slot],
        projectile: buffer.readUInt16LE(p + 493 + slot * 2),
        targetMask: buffer[p + 497 + slot],
        damage: buffer.readUInt16LE(p + 499 + slot * 2),
        // 0x4d9d00: graphics part the weapon aims with (payload 0x1e7 + slot; 0xff none).
        aimPart: buffer[p + 4 + 0x1e7 + slot],
      })),
      attackRange: buffer[p + 551],
      // 0x40b1a0 / 0x4f8060: excluded inner GUARD_MSK disc (payload 0x224).
      minRange: buffer[p + 552],
      sightRange: buffer[p + 553],
      ground: buffer[p + 554] !== 0,
      // Unit size fields inferred from multiple records; retained unmodified.
      extentX: buffer.readUInt16LE(p + 555),
      extentY: buffer.readUInt16LE(p + 557),
      // Fire point from the draw origin (payload 0x22b / 0x22d; beam 0xa5, 0x4d53d0).
      fireX: buffer.readInt16LE(p + 559),
      fireY: buffer.readInt16LE(p + 561),
      footprint: buffer[p + 574],
      // Gameplay fields located in Outlive.exe; see docs/MECHANICS.md for the code sites.
      footprintMask: [...buffer.subarray(p + 704, p + 752)],
      // Animation (native 0x4d8810/0x4d8390): start index per anim id, frame table (sprite offsets;
      // 0xfe loop, 0xff stop, 0xfd hold), per-action anim ids per part in groups of 6 (idle, move, fire 0, fire 1…).
      // Projectile/effect fields (native 0x4f1c30 flight, 0x4127b0 impact): speed in half-pixels
      // per tick, trail effect every N, trail/impact effect types, hit box, firing sound id.
      projectile: {
        // Mine blink timer and reveal-effect lifetime (0x4d53d0, payload 0x169).
        effectDelay: buffer[p + 4 + 0x169],
        speed: buffer[p + 370],
        trailEvery: buffer[p + 371],
        trail: buffer.readUInt16LE(p + 372),
        impact: buffer.readUInt16LE(p + 374),
        hitW: buffer[p + 359],
        hitH: buffer[p + 360],
        sound: buffer.readInt16LE(p + 366),
        soundVariants: buffer[p + 368],
        // Ticks a blast effect (0xac, 0xbd, 0xd0; state 0x95) waits before it hits (payload 0x174,
        // 0x4d53d0 → 0x402730).
        blastDelay: buffer[p + 4 + 0x174],
      },
      // Scenery death (0x4dc7a0, types 0x101–0x17f): an effect (0 none), then a second one, both
      // at the fire point; a blast effect carries the damage and disc radius (payload 0x370–0x376).
      death: {
        effect: buffer.readUInt16LE(p + 4 + 0x370),
        debris: buffer.readUInt16LE(p + 4 + 0x372),
        attack: buffer.readUInt16LE(p + 4 + 0x374),
        radius: buffer[p + 4 + 0x376],
      },
      // Control Center charges (0x4eedf0 / 0x4eef60): clone and hologram recharge per 5 Hz tick
      // (payload 0x37d / 0x381, 16.16) and capacity in uses (bytes 0x385 / 0x386, ×100).
      copies: {
        cloneRate: buffer.readInt32LE(p + 4 + 0x37d),
        hologramRate: buffer.readInt32LE(p + 4 + 0x381),
        clones: buffer[p + 4 + 0x385],
        holograms: buffer[p + 4 + 0x386],
        // On the Headquarters the same block holds the ICBM (0x4d7fe0): damage, flight, radius;
        // then the fire it sets (damage per tick, ticks) and the radius of that fire and of the
        // sight it leaves (0x4127b0 case 0x6e).
        icbmDamage: buffer.readUInt16LE(p + 4 + 0x381),
        icbmTime: buffer.readUInt16LE(p + 4 + 0x383),
        icbmRadius: buffer[p + 4 + 0x385],
        icbmFire: buffer.readUInt16LE(p + 4 + 0x386),
        icbmFireTime: buffer.readUInt16LE(p + 4 + 0x388),
        icbmFireRadius: buffer[p + 4 + 0x38a],
      },
      // Command panel pages (0x43a000): HOT button ids, 12 per page at payload 0x168 + 24·page,
      // counts at 0x1c8 + page. Page 0 is the main panel, 1 target selection, 2–3 build menus.
      buttons: [0, 1, 2, 3].map(m =>
        Array.from({ length: buffer[p + 4 + 0x1c8 + m] }, (_, k) =>
          buffer.readUInt16LE(p + 4 + 0x168 + m * 24 + k * 2),
        ),
      ),
      // Trees (0x401000 states 4–8): burn below u16 0x36d, turn into one of the u16 types at 0x371
      // (count 0x379) below 0x36f, then smoulder 0x37a ticks; flames sit at (0x22b, 0x22d).
      fire: {
        // Attached-fire anchors (0x4127b0): count +0x350, five-byte records +0x33c.
        spots: Array.from({ length: Math.min(4, buffer[p + 4 + 0x350]) }, (_, k) => ({
          x: buffer[p + 4 + 0x33c + k * 5], y: buffer[p + 4 + 0x33d + k * 5],
          always: !!buffer[p + 4 + 0x33e + k * 5], type: buffer.readUInt16LE(p + 4 + 0x33f + k * 5),
        })),
        burnAt: buffer.readUInt16LE(p + 4 + 0x36d),
        burntAt: buffer.readUInt16LE(p + 4 + 0x36f),
        deadTypes: Array.from({ length: Math.min(4, buffer[p + 4 + 0x379]) }, (_, k) =>
          buffer.readUInt16LE(p + 4 + 0x371 + k * 2),
        ),
        smoulder: buffer[p + 4 + 0x37a],
        x: buffer.readInt16LE(p + 4 + 0x22b),
        y: buffer.readInt16LE(p + 4 + 0x22d),
      },
      // Chimneys (payload 0x35c/0x35e and 0x35d/0x35f, bytes from the draw origin; 0 none):
      // smoke while producing or refining (0x401000 states 9 / 0x18).
      chimneys: [
        [buffer[p + 4 + 0x35c], buffer[p + 4 + 0x35e]],
        [buffer[p + 4 + 0x35d], buffer[p + 4 + 0x35f]],
      ].filter(([x, y]) => x || y),
      // Radiation leak (0x4e07a0): cloud type (payload 0x36b, 0 none), its attack (0x364), pulses
      // (0x366) and radius (0x368), spawned at or below HP 0x369.
      leak: {
        cloud: buffer.readUInt16LE(p + 4 + 0x36b),
        attack: buffer.readUInt16LE(p + 4 + 0x364),
        pulses: buffer.readUInt16LE(p + 4 + 0x366),
        radius: buffer[p + 4 + 0x368],
        atHp: buffer.readUInt16LE(p + 4 + 0x369),
      },
      // HP regeneration per 5 Hz tick, 16.16 at full maintenance (payload 0x261, 0x4de810).
      regen: buffer.readInt32LE(p + 4 + 0x261),
      // Slow ticks an automatically raised Force Field lasts without a hit (byte 0x239, 0x4d99c0).
      shieldTicks: buffer[p + 4 + 0x239],
      // Transport weight of a unit (payload 0x25f, native load check 0x40c550).
      weight: buffer.readUInt16LE(p + 4 + 0x25f),
      // Ability energy (native 0x4db5e0, 16.16 fixed point): maximum (payload 0x220), recharge
      // per 5 Hz tick (0x234), and the type's ability bytes (payload 0x265–0x272: drains,
      // speed boost, fire delay factor; meanings depend on the ability).
      ability: {
        max: buffer.readUInt16LE(p + 548),
        recharge: buffer.readInt32LE(p + 568),
        data: [...buffer.subarray(p + 4 + 0x265, p + 4 + 0x273)],
      },
      // Voices (native 0x44b040 select, 0x44b200 order, 0x456200 attack, 0x4e0900 ready):
      // SOUND id = base + sequence[i], cycling i through each sequence's count.
      voice: {
        base: buffer.readInt16LE(p + 577),
        ready: buffer.readInt16LE(p + 579),
        select: [...buffer.subarray(p + 581, p + 581 + buffer[p + 605])],
        order: [...buffer.subarray(p + 589, p + 589 + buffer[p + 606])],
        attack: [...buffer.subarray(p + 597, p + 597 + buffer[p + 607])],
      },
      parts: buffer[p + 357],
      // Shadow source (payload 0x162 → entity +0x40, 0x4d8cb0): 255 draws slot 5 at part 0's
      // facing only; otherwise slot 5 follows that part's animation frame and facing.
      shadowPart: buffer[p + 4 + 0x162],
      // Part an idle unit turns now and then to look around (payload 0x25e, 0x405700).
      idlePart: buffer[p + 4 + 0x25e],
      // Draw list of effects and projectiles (payload 0x168, 0x5241d0): 0 under everything,
      // 1 with ground ellipses, 4 between air shadows and aircraft, 9 on top. (On units and
      // buildings the same bytes hold the command buttons.)
      drawLayer: buffer[p + 4 + 0x168],
      // Ticks a homing missile waits between steering steps (payload 0x169, 0x4f2090).
      turnDelay: buffer[p + 4 + 0x169],
      // How far a shooter's homing missiles move out on launch (payload 0x22f, 0x4d53d0).
      launchStep: buffer[p + 4 + 0x22f],
      animStart: [...buffer.subarray(p + 88, p + 96)],
      animFrames: [...buffer.subarray(p + 96, p + 356)],
      animGroups: [...buffer.subarray(p + 464, p + 500)],
      spawnX: buffer.readInt16LE(p + 860),
      spawnY: buffer.readInt16LE(p + 862),
      speed: buffer[p + 608],
      drawX: buffer.readInt16LE(p + 352),
      drawY: buffer.readInt16LE(p + 354),
      // INFOTIPO payload 0x20f…0x21d (p + 4): selection ellipse sprite and its offset from the draw origin (0x4d9c60), and the HP bar's
      // offset and size class 0–2 (255: none; 0x527e30).
      marker: {
        sprite: buffer.readUInt16LE(p + 4 + 0x20f),
        x: buffer.readInt16LE(p + 4 + 0x211),
        y: buffer.readInt16LE(p + 4 + 0x213),
      },
      // Minimap dot class (payload 0x23a, 0x427bc0): 1–2 small, 3–4 medium, 5 large, −1 none.
      minimap: buffer.readInt8(p + 4 + 0x23a),
      // Dot colour (RGB565) for objects without a player colour (payload 0x23b, 0x428280).
      minimapColor: buffer.readUInt16LE(p + 4 + 0x23b),
      // Power-grid disc under suppliers while their grid is shown (payload 0x355, 0x42eef0).
      disc: buffer.readUInt16LE(p + 4 + 0x355),
      bar: {
        x: buffer.readInt16LE(p + 4 + 0x219),
        y: buffer.readInt16LE(p + 4 + 0x21b),
        size: buffer[p + 4 + 0x21d],
      },
      powerSupply: buffer.readUInt16LE(p + 868),
      powerDemand: buffer.readUInt16LE(p + 870),
      unloadRate: buffer.readInt32LE(p + 617),
      cargo: buffer.readInt32LE(p + 621),
      oreRate: buffer.readInt32LE(p + 881),
      oreCapacity: buffer.readInt32LE(p + 885),
      scrapPerHp: buffer.readInt32LE(p + 889),
      depletion: buffer.readInt32LE(p + 893),
      construction: Array.from({ length: 20 }, (_, i) => {
        const sprite = buffer.readUInt16LE(p + 752 + i * 4),
          offset = buffer.readUInt16LE(p + 754 + i * 4);
        if (sprite && offset >= gridCount) throw new Error('Invalid composition grid');
        return {
          sprite,
          offset,
          grid: sprite
            ? [...buffer.subarray(gridStart + 4 + offset * 48, gridStart + 4 + (offset + 1) * 48)]
            : null,
        };
      }),
      source: { section: 'INFOTIPO', offset: p, length: 911, numericSemantics: 'inferred' },
    };
  });
}
// Native loader 0x505ee0: u32 count, count 75-byte records, u32 blob size, string blob.
// Record: +0/+4/+8 blob offsets (name, description with \x02 line breaks, help), +12 u16 cost,
// +14 u32 time (5 Hz ticks), +18 u32 prerequisite count, +22 prerequisite ids (bytes),
// +42 u16 research priority (0x508700), +44 i32 effect value, +48 category, +49 faction, +50 u32 type count,
// +54 u16 types, +74 default state (bit 0 available, bit 1 researched; 0x506040).
export function parseResearch(buffer) {
  const count = buffer.readUInt32LE(0),
    base = 4 + count * 75;
  if (base + 4 > buffer.length) throw new Error('Truncated research table');
  const blob = buffer.subarray(base + 4, base + 4 + buffer.readUInt32LE(base)),
    text = o => readText(blob, o, blob.length - o);
  return Array.from({ length: count }, (_, id) => {
    const r = buffer.subarray(4 + id * 75, 4 + id * 75 + 75),
      prereqs = r.readUInt32LE(18),
      types = r.readUInt32LE(50);
    return {
      id,
      name: text(r.readUInt32LE(0)),
      description: text(r.readUInt32LE(4)).replace(/[\x02\x03]/g, m => (m === '\x02' ? ' ' : '')),
      // Appended to the scientist's suggestion (". The …", 0x431280).
      help: text(r.readUInt32LE(8)),
      cost: r.readUInt16LE(12),
      time: r.readUInt32LE(14),
      prerequisites: [...r.subarray(22, 22 + Math.min(prereqs, 20))],
      icon: r.readUInt16LE(42),
      priority: r.readUInt16LE(42),
      value: r.readInt32LE(44),
      category: r[48],
      faction: r[49],
      types: Array.from({ length: Math.min(types, 10) }, (_, k) => r.readUInt16LE(54 + k * 2)),
      available: (r[74] & 1) === 1,
      researched: (r[74] & 3) === 3,
    };
  }).filter(r => r.name !== 'Pesquisa 0');
}
// Native loader 0x489580: 13 header ints (activity level, offer slots, offer weights for types
// 0–10), the price curve (percent of cost by demand step, centre = neutral), the sell margin and
// noise percent, then per activity level: refresh period, offer growth interval and amount,
// demand decay interval (5 Hz ticks / refreshes).
export function parseMarket(buffer) {
  const ints = i => buffer.readInt32LE(i * 4),
    steps = ints(13),
    levels = ints(16 + steps),
    table = k => Array.from({ length: levels }, (_, i) => ints(17 + steps + k * levels + i));
  return {
    level: ints(0),
    offers: ints(1),
    weights: Array.from({ length: 11 }, (_, type) => ints(2 + type)),
    prices: Array.from({ length: steps }, (_, i) => ints(14 + i)),
    sellMargin: ints(14 + steps),
    noise: ints(15 + steps),
    period: table(0),
    growEvery: table(1),
    grow: table(2),
    decayEvery: table(3),
  };
}
// Native loader 0x480fc0: spy retraining time, building lock time, monitor time, virus build
// time, virus cost, lock radius, sight radius, capture chance (%), then per mission (human 0–5,
// robot 6–11: steal information, open sight, steal research, monitor, lock buildings, ICBM)
// the spy time, the cost (credits for humans, viruses for robots) and the base success (%).
export function parseIntelligence(buffer) {
  const ints = i => buffer.readInt32LE(i * 4),
    count = ints(8),
    table = k => Array.from({ length: count }, (_, i) => ints(9 + k * count + i));
  const [time, cost, chance] = [table(0), table(1), table(2)];
  return {
    virusTime: ints(0),
    virusCost: ints(1),
    trainingTime: ints(2),
    lockTime: ints(3),
    monitorTime: ints(4),
    lockRadius: ints(5),
    sightRadius: ints(6),
    captureChance: ints(7),
    missions: time.map((t, i) => ({ time: t, cost: cost[i], chance: chance[i] })),
  };
}

// RESEARCH_BUTTON (0x506150 / 0x5061a0): up to four research ids per HOT button index. A button
// is disabled until all are researched and hidden when one is unavailable in the game.
export function parseResearchButtons(buffer) {
  const count = buffer.readUInt32LE(0),
    out = {};
  for (let i = 0; i < count; i++) {
    const ids = [0, 1, 2, 3].map(k => buffer.readInt32LE(4 + i * 16 + k * 4)).filter(id => id >= 0);
    if (ids.length) out[i] = ids;
  }
  return out;
}
