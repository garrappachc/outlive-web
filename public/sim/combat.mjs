// Targeting, weapon ranges and firing.
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS } from './rules.mjs';
import { TARGET, weaponEnabled } from './weapons.mjs';

export const combat = {
  targetClass(e) {
    return this.type(e).kind === 1 ? TARGET.building : this.airborne(e) ? TARGET.air : TARGET.ground;
  },
  weapons(e, target = null) {
    return (this.type(e).weapons || []).filter(
      w =>
        weaponEnabled(this.type(e), w, this.players[e.owner]?.research) &&
        (!target || (w.targetMask & this.targetClass(target)) !== 0),
    );
  },
  canAttack(e, target, direct = false) {
    return (
      target &&
      target.hp > 0 &&
      !target.carriedBy &&
      (target.owner < 8 || (direct && target.type >= 224 && target.type <= 254)) &&
      target.owner !== e.owner &&
      !this.disguised(target, e.owner) &&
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
  // Native 0x4da650: fires a weapon (cooldown in 15 Hz ticks) by launching its projectile.
  shoot(e, target, weapon) {
    if (e.cooldowns[weapon.slot] > 0) return;
    if (e.type === 26 && e.active) this.deactivate(e);
    e.cooldowns[weapon.slot] = this.abilityDelay(e, this.fireDelay(e, weapon));
    e.fired = { tick: this.tickCount, slot: weapon.slot };
    // Native 0x4da650 updates the firing part's facing for every weapon user,
    // including defensive buildings; turret bodies keep their base facing.
    this.face(e, target.x - e.x, target.y - e.y, e.dir1 !== undefined ? 'wantDir1' : 'wantDir');
    const shot = this.firedWeapon(e, weapon);
    this.launch(e, target, shot, this.attackValue(e, target, shot));
  },
};
