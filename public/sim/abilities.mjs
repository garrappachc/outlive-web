// Toggled unit abilities and their energy (native 0x4db5e0 recharge/drain at 5 Hz, activation
// routines 0x4e7f90, 0x4e8420, 0x4e9240, 0x4e9540, 0x4eaa30, 0x4ecaf0).
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS } from './rules.mjs';

const FIXED = 65536;
// Per type: unlocking research, the payload offset of the drain per tick (16.16), and whether it
// only drains while moving. Amplifier keeps its own 0–100 meter (0x4eca10).
// Native table 0x55b4ac: five 11×11 damage multipliers (rows = y), one per wave step.
const NOVA_RINGS = [
  '0000000000000000000000000000000000000000000000006660000000060600000000666000000000000000000000000000000000000000000000000',
  '0000000000000000000000000000000000000555000000050005000000500050000005000500000005550000000000000000000000000000000000000',
  '0000000000000000000000000044400000004000400000400000400004000004000040000040000040004000000044400000000000000000000000000',
  '0000000000000003330000003300033000030000030003000000030030000000300300000003000300000300003300033000000333000000000000000',
  '0002222200002220002220020000000202200000002220000000002200000000022000000000222000000022020000000200222000222000022222000',
];

export const ABILITIES = {
  2: { name: 'Nitro', research: 30, drain: 0x266, moving: true },
  3: { name: 'Domination', research: 37, drain: 0, targeted: true },
  4: { name: 'Fast Repetition', research: 39, drain: 0x266 },
  26: { name: 'Camouflage', research: 108, drain: 0x265 },
  27: { name: 'Nova', research: 113, drain: 0, targeted: true },
  29: { name: 'Radioactive Cloud', research: 117, drain: 0, targeted: true },
  30: { name: 'Incinerator Beam', research: 119, drain: 0, targeted: true },
  32: { name: 'Teleport', research: 111, drain: 0, targeted: true },
  5: { name: 'Napalm', research: 38, drain: 0x26b },
  7: { name: 'Invulnerability', research: 45, drain: 0x265 },
  9: { name: 'Incendiary Missile', research: 40, drain: 0, targeted: true },
  10: { name: 'Stealth', research: 44, drain: 0x265 },
  28: { name: 'Quad Damage', research: 115, drain: 0x265 },
  34: { name: 'Amplifier', research: 118, drain: 0x269, meter: true },
};
const ON_SOUND = { 7: 78, 10: 77 }, // CONST 0x478 / 0x474; others use 0x460 on, 0x464 off
  OFF_SOUND = { 7: 77, 10: 77 };

const u32 = (t, offset) => {
  const d = t.ability?.data ?? [],
    i = offset - 0x265;
  return (d[i] | (d[i + 1] << 8) | (d[i + 2] << 16) | (d[i + 3] << 24)) >>> 0;
};
const byte = (t, offset) => t.ability?.data?.[offset - 0x265] ?? 0;

export const abilities = {
  ability(e) {
    const a = ABILITIES[e.type];
    return a && this.researched(e.owner, a.research) ? a : null;
  },
  // Energy in ability units (the meter for Amplifier, 0–100).
  // Amplifier keeps its own meter (+0xa1); everything else uses the unit energy (+0x5c).
  energyKey(e) {
    return ABILITIES[e.type]?.meter ? 'meter' : 'energy';
  },
  energy(e) {
    return (e[this.energyKey(e)] ?? 0) / FIXED;
  },
  // Automatic special ability (computer players; Advanced Options flag 0x100000): used in
  // combat once charged (0x4dc1d0).
  autoAbility(u) {
    if (!this.ability(u)) return;
    const owner = u.owner;
    if ([3, 9, 29, 30].includes(u.type) && !this.castingState(u)) return;
    if (u.type === 3) this.dominate(u.id, u.autoTarget.id, owner);
    else if (u.type === 27) this.nova(u.id, owner);
    else if (u.type === 9) {
      const at = this.incendiaryCell(u);
      if (at) this.incendiary(u.id, at, owner);
    }
    else if (u.type === 29) {
      const at = this.radioactiveCell(u);
      if (at) this.radioactiveCloud(u.id, at, owner);
    }
    if ([33, 34, 35].includes(u.type) && !u.shield) this.toggleForceField(u.id, owner);
    else if (u.type === 30) {
      const t = this.incineratorTarget(u);
      if (t) this.incineratorBeam(u.id, t.id, owner);
    }
    else this.activate(u);
  },
  // The targeted auto abilities (0x4e9920, 0x4e86b0, 0x4eb120, 0x4ec700) need state +0x45 1 (idle,
  // Stop, Hold, Move, attack-move), 0x1f (Patrol) or 0x49 / 0x4a (between Harass legs), and
  // pathStatus +0x59 ≠ 3 (not in transit). An attack order on a target (state 2), Escort,
  // Explore, Retreat and the work orders never cast; a helper (order 6) keeps the state of the
  // order it interrupted.
  castingState(e) {
    if (e.mv > 0) return false;
    const o = this.helping(e) ? e.order.resume : e.order;
    // ponytail: Harass turns straight round here, without the 10 / 50-tick pauses 0x4de950 adds;
    // standing between legs stands in for them.
    if (o?.kind === 'harass') return !e.path.length;
    return !o || ['move', 'attackMove', 'hold', 'patrol'].includes(o.kind);
  },
  energyMax(e) {
    return ABILITIES[e.type]?.meter ? 100 : (this.type(e).ability?.max ?? 0);
  },
  // Activation needs a full meter (0x4e7f90 / 0x4e9240).
  activate(e) {
    const a = this.ability(e);
    if (!a || a.targeted || e.active || this.energy(e) < this.energyMax(e)) return false;
    e.active = true;
    this.sound(ON_SOUND[e.type] ?? 72, e);
    return true;
  },
  deactivate(e) {
    if (!e.active) return;
    e.active = false;
    this.sound(OFF_SOUND[e.type] ?? 73, e);
  },
  // 5 Hz: recharge by payload 0x234 · maintenance% (or the Amplifier meter by payload 0x265),
  // drain the active ability; it switches off when the meter runs out.
  chargeAbility(e) {
    const a = this.ability(e);
    if (!a) return;
    const t = this.type(e),
      maint = BUILDINGS.has(e.type) ? 100 : (e.maint ?? 100);
    if (e.active) {
      if (a.moving && !e.path?.length) return;
      const drain = u32(t, a.drain);
      if ((e[this.energyKey(e)] ?? 0) < drain) {
        e[this.energyKey(e)] = 0;
        this.deactivate(e);
      } else e[this.energyKey(e)] -= drain;
      return;
    }
    const rate = a.meter ? u32(t, 0x265) : t.ability.recharge;
    e[this.energyKey(e)] = Math.min(
      this.energyMax(e) * FIXED,
      (e[this.energyKey(e)] ?? 0) + Math.floor((maint * rate) / 100),
    );
  },
  // Nitro adds payload byte 0x265 to the MOVE speed index (0x4c7930, at most 15).
  abilitySpeed(e) {
    return e.type === 2 && e.active ? byte(this.type(e), 0x265) : 0;
  },
  // Fast Repetition: fire delay · payload byte 0x265 / 16 (0x4da650).
  abilityDelay(e, delay) {
    return e.type === 4 && e.active ? (delay * byte(this.type(e), 0x265)) >> 4 : delay;
  },
  // Quad Damage (projectile 140) and Amplifier (169) multiply by their research value / 256.
  abilityDamage(e, projectile) {
    if (!e.active) return 1;
    if (projectile === 140) return this.researchInfo.get(115).value / 256;
    if (projectile === 169) return this.researchInfo.get(118).value / 256;
    return 1;
  },
  // Invulnerable Heavy Tanks take no damage (0x415270); stealthed Fighters are hidden from
  // other players (0x4fc1c0).
  invulnerable(e) {
    return e.type === 7 && !!e.active;
  },
  // Domination (0x4e9920 / 0x4e9d80): a Dominator with Domination researched and a full meter
  // takes control of an enemy unit in range (not a building; refused at 150 units, 0x4dcd70)
  // until the dominating or the original player is eliminated (case 0x88, 0x4f0c60): the effect's
  // payload 0x16d (150) is stored at attach (0x4f0af0) but never counted down, only zeroed.
  dominate(dominatorId, targetId, owner = this.player) {
    const d = this.entity(dominatorId),
      u = this.entity(targetId);
    if (!d || d.owner !== owner || d.type !== 3 || !this.researched(owner, 37))
      return 'Select a Dominator with Domination.';
    if (this.energy(d) < this.energyMax(d)) return 'Domination is not charged.';
    if (!u || u.owner === owner || u.owner >= 8 || BUILDINGS.has(u.type) || u.dominatedBy !== undefined)
      return 'Choose an enemy unit.';
    if (!this.inRange(d, u, this.attackRange(d))) return 'Out of range.';
    if (this.owned(owner).filter(e => !BUILDINGS.has(e.type)).length >= 150) return 'Unit limit reached.';
    d.energy = 0;
    u.dominatedBy = owner;
    u.originalOwner = u.owner;
    this.aiTransfer(u, owner);
    u.order = null;
    u.path = [];
    u.autoTarget = null;
    this.sound(72, u);
    return true;
  },
  releaseDomination(u) {
    if (u.dominatedBy === undefined) return;
    if (!this.players[u.dominatedBy]?.defeated && !this.players[u.originalOwner]?.defeated) return;
    this.aiTransfer(u, u.originalOwner);
    delete u.dominatedBy;
    delete u.originalOwner;
    u.order = null;
    u.path = [];
    u.autoTarget = null;
  },
  // Time Bomb (Explorer, research 31): a separate charge (0x4e8260) of payload byte 0x272 bombs
  // ×100, recharged by payload 0x26e · maintenance% per tick. A planted bomb (type 63) detonates
  // after its fuse (payload 0x26c) into 0x4e: payload 0x26a damage to everything in the 3×3 cells.
  bombCharge(e) {
    return (e.bombCharge ?? 0) / FIXED;
  },
  chargeBombs(e) {
    if (e.type !== 2 || !this.researched(e.owner, 31)) return;
    const t = this.type(e),
      cap = byte(t, 0x272) * 100 * FIXED;
    e.bombCharge = Math.min(cap, (e.bombCharge ?? 0) + Math.floor(((e.maint ?? 100) * u32(t, 0x26e)) / 100));
  },
  plantBomb(explorerId, at, owner = this.player) {
    const e = this.entity(explorerId);
    if (!e || e.owner !== owner || e.type !== 2 || !this.researched(owner, 31))
      return 'Select an Explorer with Time Bomb.';
    if (this.bombCharge(e) < 100) return 'No Time Bomb ready.';
    e.order = { kind: 'plantBomb', x: Math.round(at.x), y: Math.round(at.y) };
    this.pathTo(e, e.order);
    return true;
  },
  // 5 Hz: an Explorer at its bomb site plants; planted bombs count down.
  bombTick(e) {
    if (e.order?.kind === 'plantBomb') {
      if (Math.max(Math.abs(e.x - e.order.x), Math.abs(e.y - e.order.y)) > 1.5) {
        if (!e.path.length) this.pathTo(e, e.order);
        return;
      }
      if (this.bombCharge(e) < 100) return (e.order = null);
      e.bombCharge -= 100 * FIXED;
      const t = this.type(e),
        cell = this.freeCellNear(e.x, e.y) ?? { x: Math.round(e.x), y: Math.round(e.y) },
        bomb = this.add(63, e.owner, cell.x, cell.y);
      // The fuse (+0xbf) counts down once per 5 Hz tick (0x41b250 sets it, 0x4e8300 runs it).
      bomb.fuse = byte(t, 0x26c) | (byte(t, 0x26d) << 8);
      bomb.blast = byte(t, 0x26a) | (byte(t, 0x26b) << 8);
      e.order = null;
      return;
    }
    if (e.type === 63 && e.fuse !== undefined && --e.fuse <= 0) {
      const hit = new Set();
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++)
          for (const v of this.entities)
            if (v !== e && !hit.has(v) && v.hp > 0 && !this.airborne(v) && this.cells(v.type, v.x, v.y).some(c => c.x === Math.round(e.x) + dx && c.y === Math.round(e.y) + dy)) {
              hit.add(v);
              this.applyDamage(v, e.blast, e.owner);
            }
      this.spawnEffect(118, e.x, e.y);
      e.hp = 0;
      e.sold = true;
      this.aiRemoved(e);
    }
  },
  // Land Mines (Builder, research 28; 0x4e5bf0 lay, 0x4f24e0 trigger): the Builder pays payload
  // 0x265 credits and lays a mine on its cell over payload 0x267 ticks. Mines are hidden from
  // other players until revealed by fire on their cell; an enemy ground unit on the cell sets
  // one off for payload 0x269 damage.
  layMine(builderId, at, owner = this.player) {
    const e = this.entity(builderId);
    if (!e || e.owner !== owner || e.type !== 0 || !this.researched(owner, 28))
      return 'Select a Builder with Land Mine.';
    e.order = { kind: 'layMine', x: Math.round(at.x), y: Math.round(at.y), progress: 0 };
    this.pathTo(e, e.order);
    return true;
  },
  mineTick(e) {
    const o = e.order,
      t = this.type(e);
    if (Math.round(e.x) !== o.x || Math.round(e.y) !== o.y) {
      if (!e.path.length) this.pathTo(e, o);
      return;
    }
    const p = this.players[e.owner],
      cost = byte(t, 0x265) | (byte(t, 0x266) << 8);
    if (this.mines?.some(m => m.x === o.x && m.y === o.y) || this.mineCount(e.owner) >= 100)
      return (e.order = null);
    if (o.progress === 0) {
      if (p.credits < cost) return (e.order = null);
      p.credits -= cost;
    }
    // One step per 5 Hz tick up to payload 0x267, shortened by Builder Improvement (0x4e5bf0).
    const steps = byte(t, 0x267) | (byte(t, 0x268) << 8),
      improved = this.researchInfo && this.researched(e.owner, 27);
    o.progress += 1;
    if (o.progress < (improved ? (steps * this.researchInfo.get(27).value) >> 4 : steps)) return;
    (this.mines ??= []).push({ owner: e.owner, x: o.x, y: o.y, damage: byte(t, 0x269) | (byte(t, 0x26a) << 8) });
    e.order = null;
  },
  // Each player may own at most 100 mines (player record +0xdcb2).
  mineCount(owner) {
    return (this.mines ?? []).filter(m => m.owner === owner).length;
  },
  // Freeze Devices (Morpher, research 107; order 0x5c, 0x4e6160): the Morpher goes to the cell and
  // turns into up to five devices on the cross around it (table 0x55eacc), skipping buildings,
  // blocked and already mined cells.
  freezeDevices(morpherId, at, owner = this.player) {
    const e = this.entity(morpherId);
    if (!e || e.owner !== owner || e.type !== 25 || !this.researched(owner, 107))
      return 'Select a Morpher with Freeze Device.';
    e.order = { kind: 'freezeDevices', x: Math.round(at.x), y: Math.round(at.y) };
    this.pathTo(e, e.order);
    return true;
  },
  freezeTick(e) {
    const o = e.order;
    if (Math.round(e.x) !== o.x || Math.round(e.y) !== o.y) {
      if (!e.path.length) this.pathTo(e, o);
      return;
    }
    for (const [dx, dy] of [[0, 0], [0, -1], [1, 0], [0, 1], [-1, 0]]) {
      const x = o.x + dx,
        y = o.y + dy;
      if (this.blocked(x, y) || this.mines?.some(m => m.x === x && m.y === y)) continue;
      if (this.mineCount(e.owner) >= 100) break;
      (this.mines ??= []).push({ owner: e.owner, x, y, freeze: true });
    }
    e.hp = 0;
    e.sold = true;
    this.aiRemoved(e);
    this.refreshUnitCells();
  },
  checkMines() {
    if (!this.mines?.length) return;
    this.mines = this.mines.filter(m => {
      const victims = this.entities.filter(
        v => v.hp > 0 && !v.carriedBy && !BUILDINGS.has(v.type) && !this.airborne(v) && Math.round(v.x) === m.x && Math.round(v.y) === m.y,
      );
      const enemy = victims.find(v => v.owner !== m.owner && v.owner < 8);
      if (!enemy) return true;
      if (m.freeze) {
        // Freeze Device (0x4f2940): paralyses the unit for research 107's value, no damage.
        enemy.lockedUntil = this.tickCount + this.researchInfo.get(107).value * 3;
        if (enemy.type === 26 && enemy.active) this.deactivate(enemy);
        if (enemy.type === 50) this.provoke(enemy);
        this.spawnEffect(0xce, m.x, m.y);
        this.sound(70, m);
        return false;
      }
      for (const v of victims) this.applyDamage(v, m.damage, m.owner);
      this.spawnEffect(82, m.x, m.y);
      return false;
    });
  },
  mineVisible(m, viewer) {
    return m.owner === viewer || !!m.revealed;
  },
  // Teleport (Twister, research 111; 0x4e7350 / 0x4e7150): costs payload 0x268 energy, moves
  // the Twister and its cargo, with effect 0x90 at both ends.
  teleport(twisterId, at, owner = this.player) {
    const e = this.entity(twisterId);
    if (!e || e.owner !== owner || e.type !== 32 || !this.researched(owner, 111))
      return 'Select a Twister with Teleport.';
    const cost = u32(this.type(e), 0x268);
    if (this.energy(e) < cost) return 'Teleport is not charged.';
    const spot = this.freeCellNear(at.x, at.y);
    if (!spot) return 'No room there.';
    e.energy -= cost * FIXED;
    this.spawnEffect(0x90, e.x, e.y);
    Object.assign(e, { x: spot.x, y: spot.y, path: [], seg: 0, from: null, next: null, order: null });
    this.spawnEffect(0x90, e.x, e.y);
    this.refreshUnitCells();
    return true;
  },
  // Camouflage (Raider, research 108): other players see an Abominable and their units ignore it;
  // attacking or being attacked ends it.
  disguised(e, viewer) {
    return e.type === 26 && !!e.active && e.owner !== viewer;
  },
  // Nova (Electro, research 113; 0x4eb8c0): costs payload 0x269 energy and sends a wave (32 rays,
  // types 0xbe–0xc0) that hits the ring cells of NOVA_RINGS around the Electro for multiplier ×
  // payload 0x265 attack, one ring per 48 px of travel (0x4127b0).
  nova(electroId, owner = this.player) {
    const e = this.entity(electroId);
    if (!e || e.owner !== owner || e.type !== 27 || !this.researched(owner, 113))
      return 'Select an Electro with Nova.';
    const t = this.type(e),
      cost = byte(t, 0x269) | (byte(t, 0x26a) << 8);
    if (this.energy(e) < cost) return 'Nova is not charged.';
    e.energy -= cost * FIXED;
    const step = Math.ceil(48 / (this.types.get(0xbe).projectile.speed / 2));
    (this.novas ??= []).push({
      owner,
      x: Math.round(e.x),
      y: Math.round(e.y),
      attack: byte(t, 0x265) | (byte(t, 0x266) << 8),
      ring: 0,
      next: this.tickCount + step,
      step,
    });
    this.spawnEffect(0xbe, e.x, e.y);
    this.sound(65, e);
    return true;
  },
  novaTick() {
    if (!this.novas?.length) return;
    this.novas = this.novas.filter(n => {
      if (this.tickCount < n.next) return true;
      const mask = NOVA_RINGS[n.ring];
      for (const v of this.entities) {
        if (v.hp <= 0 || v.carriedBy || (v.owner === n.owner && v.owner < 8)) continue;
        const dx = Math.round(v.x) - n.x + 5,
          dy = Math.round(v.y) - n.y + 5;
        const mul = dx >= 0 && dx < 11 && dy >= 0 && dy < 11 ? Number(mask[dy * 11 + dx]) : 0;
        if (mul) this.applyDamage(v, mul * n.attack, n.owner);
      }
      n.next += n.step;
      return ++n.ring < NOVA_RINGS.length;
    });
  },
  hidden(e, viewer) {
    // State 0x41 (0x407860, draw-list filtering) lasts only while the repair order and its
    // facility live: the admission marker alone must not hide a unit the order no longer holds.
    const repairing =
      !!e.repairFacility &&
      e.order?.kind === 'repairUnit' &&
      e.order.targetId === e.repairFacility &&
      !!this.entity(e.repairFacility);
    return repairing || (e.type === 10 && !!e.active && e.owner !== viewer);
  },
};
