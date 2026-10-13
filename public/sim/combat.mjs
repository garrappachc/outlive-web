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
  // Native 0x4060a0 → 0x4da2a0/0x4d9d00 with the "moving" flag: a unit stepping along its route
  // fires only once the part a weapon aims with (type +0x1e7 + slot) already faces the target.
  // A turret (part 1: Tank, Tempest, Incinerator) turns toward it meanwhile; a hull (part 0) is
  // left to the route, so it fires only when the route happens to point it at the target.
  // Morpher, Raider, Electro, Chaos and Soldier never fire on the move.
  aimedOnTheMove(e, target, weapon) {
    if ([25, 26, 27, 29, 49].includes(e.type)) return false;
    if (weapon.aimPart === 0xff) return true;
    const turret = weapon.aimPart !== 0 && e.dir1 !== undefined,
      key = turret ? 'dir1' : 'dir',
      want = {};
    this.face(want, target.x - e.x, target.y - e.y, key);
    if (want[key] === undefined || want[key] === e[key]) return true;
    if (turret) e.wantDir1 = want[key];
    return false;
  },
  // Native 0x4da650: fires a weapon (cooldown in 15 Hz ticks) by launching its projectile.
  shoot(e, target, weapon, moving = false) {
    if (e.cooldowns[weapon.slot] > 0) return;
    if (e.type === 26 && e.active) this.deactivate(e);
    e.cooldowns[weapon.slot] = this.abilityDelay(e, this.fireDelay(e, weapon));
    e.fired = { tick: this.tickCount, slot: weapon.slot };
    // Native 0x4da650 updates the firing part's facing for every weapon user,
    // including defensive buildings; turret bodies keep their base facing.
    if (!moving)
      this.face(e, target.x - e.x, target.y - e.y, e.dir1 !== undefined ? 'wantDir1' : 'wantDir');
    const shot = this.firedWeapon(e, weapon);
    this.launch(e, target, shot, this.attackValue(e, target, shot));
  },
};
