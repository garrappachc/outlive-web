// Toggled unit abilities and their energy (native 0x4db5e0 recharge/drain at 5 Hz, activation
// routines 0x4e7f90, 0x4e8420, 0x4e9240, 0x4e9540, 0x4eaa30, 0x4ecaf0).
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS } from './rules.mjs';

const FIXED = 65536;
// Per type: unlocking research, the payload offset of the drain per tick (16.16), and whether it
// only drains while moving. Amplifier keeps its own 0–100 meter (0x4eca10).
export const ABILITIES = {
  2: { name: 'Nitro', research: 30, drain: 0x266, moving: true },
  3: { name: 'Domination', research: 37, drain: 0, targeted: true },
  4: { name: 'Fast Repetition', research: 39, drain: 0x266 },
  7: { name: 'Invulnerability', research: 45, drain: 0x265 },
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
  energy(e) {
    return (e.energy ?? 0) / FIXED;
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
      if ((e.energy ?? 0) < drain) {
        e.energy = 0;
        this.deactivate(e);
      } else e.energy -= drain;
      return;
    }
    const rate = a.meter ? u32(t, 0x265) : t.ability.recharge;
    e.energy = Math.min(
      this.energyMax(e) * FIXED,
      (e.energy ?? 0) + Math.floor((maint * rate) / 100),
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
  // for the effect's payload 0x16d ticks (150; 0x4f0af0 attach, 0x4f0c60 release).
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
    u.owner = owner;
    u.dominatedUntil = this.slowCount + 150;
    u.order = null;
    u.path = [];
    u.autoTarget = null;
    this.sound(72, u);
    return true;
  },
  releaseDomination(u) {
    if (u.dominatedBy === undefined || this.slowCount < u.dominatedUntil) return;
    u.owner = u.originalOwner;
    delete u.dominatedBy;
    delete u.originalOwner;
    delete u.dominatedUntil;
    u.order = null;
    u.path = [];
    u.autoTarget = null;
  },
  hidden(e, viewer) {
    return e.type === 10 && !!e.active && e.owner !== viewer;
  },
};
