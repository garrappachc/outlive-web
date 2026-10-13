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
  // Native 0x4f8250 picks from the candidates in reach: first one with an enabled weapon that
  // can hit the scanner's layer, else any other (unarmed units, plain buildings), else an
  // invulnerable Heavy Tank; within each, the lowest HP, the first listed on a tie. A
  // Flamethrower ranks burning targets (+0x37 fire) with the second group. A unit dominated away
  // from the scanner's side (+0x35 link, researchOwner allied) counts the link's strength
  // (effect payload 0x16d, 150 for 0x59/0x5a) instead of HP.
  // ponytail: ties go to entity order; native lists candidates in the order they came in range
  // (0x4f5730 → 0x4f2e90). The neutral Abominable's hurt state 0x1c (second group) is not modelled.
  acquireTarget(e, candidates) {
    const best = [null, null, null],
      low = [Infinity, Infinity, Infinity];
    for (const n of candidates) {
      const tier = this.invulnerable(n)
          ? 2
          : this.weapons(n, e).length && !(e.type === 5 && n.burn)
            ? 0
            : 1,
        hp = n.dominatedBy !== undefined && this.relation(n.originalOwner, e.owner) === 2 ? 150 : n.hp;
      if (hp < low[tier]) {
        low[tier] = hp;
        best[tier] = n;
      }
    }
    return best[0] ?? best[1] ?? best[2];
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
  // Native 0x4d9d00: a weapon fires only once the part it aims with (type +0x1e7 + slot; 0xff
  // none) faces the target, and until then that part is turned toward it — except, on the move
  // (0x4060a0), a hull (part 0), which is left to the route: only turrets (part 1: Tank, Tempest,
  // Incinerator) turn to fire while travelling. The Apocalypse's beam (projectile 0xa8) fires
  // either way. On the move (0x4da2a0) Morpher, Raider, Electro, Chaos and Soldier never fire.
  // An Abominable neither fires nor turns while its first part plays its fire animation.
  aimed(e, target, weapon, moving) {
    if (moving && [25, 26, 27, 29, 49].includes(e.type)) return false;
    if (weapon.aimPart === 0xff) return true;
    if (e.type === 50 && this.tickCount < (e.fireAnimEnd ?? 0)) return false;
    const key = weapon.aimPart && e.dir1 !== undefined ? 'dir1' : 'dir',
      want = {};
    this.face(want, target.x - e.x, target.y - e.y, key);
    if (want[key] === undefined || want[key] === e[key]) return true;
    if (!moving || key === 'dir1') e[key === 'dir1' ? 'wantDir1' : 'wantDir'] = want[key];
    return weapon.projectile === 0xa8;
  },
  // Native 0x4da650 starts the first part's fire animation (type +0x1d8); 0x4d8390 advances it
  // one frame-table entry per tick until 0xff stops it (0xfd holds it, which also leaves the
  // id), so the Abominable's 13 entries end 13 ticks after the shot.
  startFireAnim(e) {
    const t = this.type(e),
      at = t.animStart[t.animGroups[12]];
    let n = 0;
    while (![0xff, 0xfd, 0xfe, undefined].includes(t.animFrames[at + n])) n++;
    e.fireAnimEnd = this.tickCount + n;
  },
  // Native 0x4da650: fires a weapon (cooldown in 15 Hz ticks) by launching its projectile.
  shoot(e, target, weapon) {
    if (e.cooldowns[weapon.slot] > 0) return;
    if (e.type === 26 && e.active) this.deactivate(e);
    e.cooldowns[weapon.slot] = this.abilityDelay(e, this.fireDelay(e, weapon));
    e.fired = { tick: this.tickCount, slot: weapon.slot };
    if (e.type === 50) this.startFireAnim(e);
    const shot = this.firedWeapon(e, weapon);
    this.launch(e, target, shot, this.attackValue(e, target, shot));
  },
};
