// Targeting, weapon ranges and firing.
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS, maintained } from './rules.mjs';
import { TARGET, weaponEnabled } from './weapons.mjs';

export const combat = {
  targetClass(e) {
    return BUILDINGS.has(e.type) ? TARGET.building : this.airborne(e) ? TARGET.air : TARGET.ground;
  },
  weapons(e, target = null) {
    return (this.type(e).weapons || []).filter(
      w =>
        weaponEnabled(this.type(e), w, this.players[e.owner]?.research) &&
        (!target || (w.targetMask & this.targetClass(target)) !== 0),
    );
  },
  canAttack(e, target) {
    return (
      target &&
      target.hp > 0 &&
      target.owner < 8 &&
      target.owner !== e.owner &&
      this.weapons(e, target).length > 0
    );
  },
  // Native 0x4f81f0: cell offsets tested against the GUARD_MSK disc for r<16.
  inRange(a, b, r) {
    const dx = Math.round(b.x) - Math.round(a.x),
      dy = Math.round(b.y) - Math.round(a.y);
    if (Math.abs(dx) > r || Math.abs(dy) > r) return false;
    if (r >= 16) return true;
    return this.rangeMask
      ? this.rangeMask[r * 1024 + (dx + 16) * 32 + dy + 16] === 1
      : dx * dx + dy * dy <= (r + 0.5) ** 2;
  },
  // Native 0x4da650 (fire) and 0x415270 (impact): maintained damage minus
  // maintained armor, never below 1. Cooldowns count 15 Hz ticks.
  shoot(e, target, weapon) {
    if (e.cooldowns[weapon.slot] > 0) return;
    const unitScale = (x, u) => (BUILDINGS.has(u.type) ? x : maintained(x, u.maint ?? 100));
    let attack = unitScale(weapon.damage, e);
    // Native 0x4da650: ground fire from low ground at a ground target on high ground loses 25%.
    if (!this.airborne(e) && !this.airborne(target) && this.highGround(target.x, target.y) && !this.highGround(e.x, e.y))
      attack -= attack >> 2;
    const damage = Math.max(1, attack - unitScale(this.type(target).armor || 0, target));
    target.hp -= damage;
    e.cooldowns[weapon.slot] = weapon.delayTicks;
    e.fired = { tick: this.tickCount, slot: weapon.slot };
    if (!BUILDINGS.has(e.type))
      this.face(e, target.x - e.x, target.y - e.y, e.dir1 !== undefined ? 'wantDir1' : 'wantDir');
    this.effects.push({
      x: e.x,
      y: e.y,
      tx: target.x,
      ty: target.y,
      time: 0.14,
      type: e.type,
      weaponSlot: weapon.slot,
      projectile: weapon.projectile,
    });
    if (target.hp <= 0) {
      this.effects.push({ x: target.x, y: target.y, time: 0.8, explosion: true });
      if (target.owner === this.player) this.notify(`${this.type(target).name} lost.`);
      this.refreshObstacles();
    }
  },
};
