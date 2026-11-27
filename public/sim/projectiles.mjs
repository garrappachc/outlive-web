// Projectiles, impacts and visual effects (native 0x4d53d0 spawn, 0x4f1c30 flight,
// 0x4127b0 impact). Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS, INERT_SCENERY, MINE, maintained } from './rules.mjs';
import { GAS, LEAK, NO_ARMOR } from './specials.mjs';
import { projectileLine, advanceProjectile } from './projectile-flight.mjs';
import { movementFacing } from './movement.mjs';
import { CARRIED } from './triggers.mjs';

const BEAM = 165,
  MISSILE = 0xa8,
  SONIC = 0xa9,
  AMPLIFIED_SONIC = 0xaa,
  HEAVY_TANK_SHELL = 81,
  AIRSTRIKE_BOMB = 0x48,
  INCENDIARY = 0x6c,
  FLAMES = 112;
// 0x4d53d0: ordinary flight state 0x81 and Fighter tracking state 0x82. Sprites are centred using
// their hit dimensions; the remaining types use their INFOTIPO draw origin.
const CENTRED_SHOTS = new Set([0x4a, 0x5b, 0x42, 0x44, 0x80, 0x8c, 0x94, 0x95, 0x97, 0xa0, 0x6c, 0x8a]),
  LINE_SHOTS = new Set([...CENTRED_SHOTS, 0x46, 0x68, 0x7e, 0xa6, 0x48, 0x6a, 0x82, 0x84, 0xae, 0xb0]);
// Homing missile 0xa8 (0x4f2090): 32 headings, north first, as 8.8 steps (0x55ee30 / 0x55eeb0);
// the heading wanted for an offset, by octant and slope bucket (0x55ee08); line steps
// (0x4f1b30: axis 0x55eca0, diagonal 0x55eca8 by octant) over unit vectors 0x55edb0 / 0x55edd0.
const HEAD_DX = [0, 50, 98, 142, 181, 213, 237, 251, 256, 251, 237, 213, 181, 142, 98, 50,
    0, -50, -98, -142, -181, -213, -237, -251, -256, -251, -237, -213, -181, -142, -98, -50],
  HEAD_DY = [-128, -126, -118, -106, -91, -71, -49, -25, 0, 25, 49, 71, 91, 106, 118, 126,
    128, 126, 118, 106, 91, 71, 49, 25, 0, -25, -49, -71, -91, -106, -118, -126],
  HEADING = [0, 31, 30, 29, 28, 24, 25, 26, 27, 28, 16, 17, 18, 19, 20, 24, 23, 22, 21, 20,
    0, 1, 2, 3, 4, 8, 7, 6, 5, 4, 16, 15, 14, 13, 12, 8, 9, 10, 11, 12],
  AXIS_STEP = [0, 6, 4, 6, 0, 2, 4, 2],
  DIAGONAL_STEP = [7, 7, 5, 5, 1, 1, 3, 3],
  STEP_DX = [0, 1, 1, 1, 0, -1, -1, -1],
  STEP_DY = [-1, -1, 0, 1, 1, 1, 0, -1];
// Sonic wave cones (0x55b2c8): 11×11 multipliers in eighths around the shooter's cell for
// the wave's facings 0–3, rows north first; the other facings turn or mirror them (0x4127b0).
const SONIC_CONE = [
  [0,0,0,5,8,8,8,5,0,0,0, 0,0,0,7,8,8,8,7,0,0,0, 0,0,0,2,8,8,8,2,0,0,0, 0,0,0,0,6,8,6,0,0,0,0,
    0,0,0,0,1,8,1,0,0,0,0],
  [0,0,0,0,2,8,8,8,1,0,0, 0,0,0,0,1,8,8,8,8,2,0, 0,0,0,0,0,8,8,8,8,3,0, 0,0,0,0,0,7,8,8,2,0,0,
    0,0,0,0,0,6,6,0,0,0,0],
  [0,0,0,0,0,0,1,5,1,0,0, 0,0,0,0,0,0,4,8,8,8,0, 0,0,0,0,0,0,6,8,8,8,1, 0,0,0,0,0,0,8,8,8,8,5,
    0,0,0,0,0,2,8,8,6,4,1, 0,0,0,0,0,0,2,0,0,0,0],
  [0,0,0,0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0,3,2,0, 0,0,0,0,0,0,0,2,8,8,1, 0,0,0,0,0,0,0,8,8,8,8,
    0,0,0,0,0,0,6,8,8,8,8, 0,0,0,0,0,0,6,7,8,8,8, 0,0,0,0,0,0,0,0,0,1,2],
];
function sonicCone(facing, row, col) {
  const k = facing & 3,
    at = (r, c) => SONIC_CONE[k][r * 11 + c] ?? 0;
  if (facing < 4) return at(row, col);
  if (facing < 8) return at(10 - col, row);
  if (facing < 12) return at(10 - row, 10 - col);
  return at(col, 10 - row);
}
// Splash cells around an impact: centre first (tables 0x55b040 / 0x55b064).
const AROUND_DX = [0, 0, 1, 1, 1, 0, -1, -1, -1],
  AROUND_DY = [0, -1, -1, 0, 1, 1, 1, 0, -1];
// Flamethrower cone per attacker facing: 3 cells and a damage multiplier ×½ each
// (tables 0x55b088, 0x55b148, 0x55b208).
const CONE_STRAIGHT = { dx: [2, 1, 0], mul: [2, 2, 0] },
  CONE_DIAGONAL = { mul: [2, 1, 1] };
const CONE_DX = [
    [0, 0, 0],
    [1, 1, 0],
    [2, 1, 0],
    [2, 1, 1],
    [2, 1, 0],
    [2, 1, 1],
    [2, 1, 0],
    [1, 1, 0],
    [0, 0, 0],
    [-1, -1, 0],
    [-2, -1, 0],
    [-2, -1, -1],
    [-2, -1, 0],
    [-2, -1, -1],
    [-2, -1, 0],
    [-1, -1, 0],
  ],
  CONE_DY = [
    [-2, -1, 0],
    [-2, -1, -1],
    [-2, -1, 0],
    [-1, -1, 0],
    [0, 0, 0],
    [1, 1, 0],
    [2, 1, 0],
    [2, 1, 1],
    [2, 1, 0],
    [2, 1, 1],
    [2, 1, 0],
    [1, 1, 0],
    [0, 0, 0],
    [-1, -1, 0],
    [-2, -1, 0],
    [-2, -1, -1],
  ],
  CONE_MUL = Array.from({ length: 16 }, (_, d) => (d % 2 ? CONE_DIAGONAL.mul : CONE_STRAIGHT.mul));

export const projectiles = {
  // Native 0x427130: weapon damage with research and ability factors, maintained for units.
  weaponDamage(e, weapon) {
    const base = Math.floor(
      weapon.damage *
        this.damageFactor(e, weapon.projectile) *
        this.abilityDamage(e, weapon.projectile),
    );
    return BUILDINGS.has(e.type) ? base : maintained(base, e.maint ?? 100);
  },
  // Native 0x4da650: maintained weapon damage; ground fire uphill loses 25%.
  attackValue(e, target, weapon) {
    let attack = this.weaponDamage(e, weapon);
    if (
      !this.airborne(e) &&
      !this.airborne(target) &&
      this.highGround(target.x, target.y) &&
      !this.highGround(e.x, e.y)
    )
      attack -= attack >> 2;
    return attack;
  },
  // Native 0x415270: damage = attack − maintained armor, never below 1.
  applyDamage(target, attack, by = null, sourceId = null, sourceType = null) {
    // 0x415270 leaves Boxes and Flags (states 0x4c / 0x4b) and inert scenery (0x46 / 0x57) alone.
    if (target.hp <= 0 || CARRIED.has(target.type) || INERT_SCENERY.has(target.type)) return;
    // 0x415270 flags the victim early (0x20000, before any per-type no-damage branch): hit
    // since the last slow tick, which is what the automatic Invulnerability reacts to.
    target.underFire = true;
    target.shieldIdle = 0;
    if (this.invulnerable(target)) {
      if (sourceType === GAS || sourceType === LEAK) this.fleeCloud(target);
      return;
    }
    // Hit flag for the minimap blink (0x4281d0 from 0x415270); the client clears it.
    target.hit = true;
    // 0x415270: a red ping at the player's attacked unit (not a Time Bomb), and for a building
    // "Base under attack" with sound 439 (CONST 0x3e4) at most once per 300 ticks (0x4287e0).
    if (target.owner === this.player && target.type !== 63 && by !== null) {
      this.ping(target.x, target.y, false, target.id);
      // A radiation leak pings but raises no alarm.
      if (
        BUILDINGS.has(target.type) &&
        sourceType !== LEAK &&
        this.tickCount >= (this.baseAlertAt ?? 0)
      ) {
        this.notify('Base under attack');
        this.sound(439);
        this.baseAlertAt = this.tickCount + 300;
      }
    } else if (
      // Otherwise an ally's building (relation 2, 0x422870) pings and raises "Allied Base under
      // attack" (0x4287e0 with 0: sound 441, its own 300-tick timer); a leak does neither.
      BUILDINGS.has(target.type) &&
      target.type !== 63 &&
      by !== null &&
      sourceType !== LEAK &&
      this.relation(target.owner, this.player) === 2
    ) {
      this.ping(target.x, target.y, false, target.id);
      if (this.tickCount >= (this.alliedBaseAlertAt ?? 0)) {
        this.notify('Allied Base under attack');
        this.sound(441);
        this.alliedBaseAlertAt = this.tickCount + 300;
      }
    }
    if (target.type === 26 && target.active && by !== target.owner) this.deactivate(target);
    // State 0x4f remains vulnerable to existing impacts during teleport recovery.
    if (target.teleportTicks !== undefined) attack *= 10;
    // So does a robot building site (state 0xc) or one demolishing itself (0x11).
    if (BUILDINGS.has(target.type) && this.type(target).faction === 1 &&
      (this.isConstructionSite(target) || target.demolishing)) attack *= 10;
    const armor = NO_ARMOR.has(sourceType) ? 0 : this.armorOf(target);
    const damage = this.shieldAbsorb(target, Math.max(1, attack - armor));
    // 0x415270 guards both HP subtraction and the death branch with typeId != 0xff: an ore
    // mine keeps its HP through any blast, including the ICBM that kills the extractor
    // built on it (the death handler then recreates it, 0x403c50). Above richness 25 the blast
    // counts as mined ore instead: scrapPerHp per point, one richness per depletion.
    if (target.type === MINE) {
      if (target.richness > 25) {
        const t = this.type(target);
        target.mined = (target.mined || 0) + damage * t.scrapPerHp;
        if (target.mined >= t.depletion) {
          target.richness--;
          target.mined = target.richness === 25 ? 0 : target.mined - t.depletion;
        }
      }
      return;
    }
    this.setEntityHp(target, target.hp - damage);
    // 0x415270: damaging scraps destroys the corresponding ore, too.
    if (target.type === 256)
      target.resource = Math.max(0, target.resource - damage * this.type(target).scrapPerHp);
    // 0x415270: a victim of a hostile attacker calls for help unless already
    // fighting an armed target (pathStatus 1). Moving victims call too.
    const source = sourceId !== null && this.byId(sourceId);
    if (target.hp > 0 && target.type === 50 && !target.hatch) this.abominableHit(target, source);
    if (target.hp > 0 && source && this.hostile(target, source)) {
      if (target.pathStatus !== 1) this.callForHelp(target, source);
      this.fleeAttack(target, source);
    }
    if (target.hp > 0) {
      this.checkRetreat(target);
      if (sourceType === GAS || sourceType === LEAK) this.fleeCloud(target);
      return;
    }
    // Native statistics (0x421bd0) feed the scientist's research priorities.
    target.killedBy = by;
    this.countDeath(target, by);
    // Player +0xdd36: who destroyed this player's last building (computer attack choice 0x46ca60).
    if (BUILDINGS.has(target.type) && by !== null && this.players[target.owner])
      this.players[target.owner].lastKiller = by;
    // Native death order 4 creates the explosion (0x4dc7a0) before
    // 0x403c50 rolls for salvage. Sound variants use that same RNG stream.
    this.spawnDeathEffects(target);
    this.onDeath(target, sourceType);
    if (target.owner === this.player) this.notify(`${this.type(target).name} lost.`);
    this.refreshObstacles();
  },
  // Native 0x4dc7a0: explosion effects by kind and faction (robots use the +0x26 variants).
  deathEffects(e) {
    const t = this.type(e),
      robot = t.faction === 1 ? 0x26 : 0;
    if (e.type === 256) return [0x55];
    // Scenery plays its own (sceneryDeath, from onDeath).
    if (e.type > 256) return [];
    if (e.type >= 224 && e.type <= 254) return [0x58];
    if (!BUILDINGS.has(e.type)) {
      if (e.hologram) return [0x7a];
      if (e.type === 11) return [0x74];
      if (e.type === 49) return [0xc4];
      if (e.type === 50) return [0x71];
      return [(this.airborne(e) ? 0x56 : 0x55) + robot];
    }
    if ([18, 24, 42, 43].includes(e.type)) return [0x8e + (t.faction === 1 ? 1 : 0), 0x87];
    return [0x57 + robot, 0x86];
  },
  spawnDeathEffects(e) {
    const [effect, debris] = this.deathEffects(e);
    if (effect) this.spawnEffect(effect, e.x, e.y);
    if (debris) this.spawnDebris(debris, e.x, e.y);
  },
  // Tail of 0x4dc7a0: after a second effect 0x86 (0x87), debris 0xc5–0xc8 lands inside a 60 (20) px
  // disc, y halved. The count is re-rolled on every pass: while (i < random(6) + 4), or random(3) + 1.
  spawnDebris(type, x, y) {
    this.spawnEffect(type, x, y);
    if (type !== 0x86 && type !== 0x87) return;
    const [r, n, min] = type === 0x86 ? [60, 6, 4] : [20, 3, 1];
    for (let i = 0; i < this.random(n) + min; i++) {
      let dx, dy;
      do {
        dx = this.random(2 * r) - r;
        dy = this.random(2 * r) - r;
      } while (dx * dx + dy * dy > r * r);
      this.spawnEffect(0xc5 + this.random(4), x + dx / 48, y + (dy >> 1) / 24);
    }
  },
  // 0x4d15e0/0x4d16a0: 4094 usable slots, with zero and the free-tail
  // sentinel reserved. Units and effects share this allocation limit; a Domination link holds one.
  effectSlotAvailable() {
    return this.entities.filter(e => e.hp > 0).length + this.projectiles.length +
      this.entities.filter(e => e.linkStart !== undefined).length +
      this.beams.filter(b => !b.flame).length + this.effects.length +
      [...this.idMap.values()].filter(e => e.burn?.type).length + (this.clouds?.length ?? 0) +
      (this.mines?.length ?? 0) < 4094;
  },
  // Spawns the weapon's projectile; instant weapons hit now.
  launch(e, target, weapon, attack) {
    if (weapon.projectile === 166 && !this.effectSlotAvailable()) return false;
    const aim = e.aimPoint?.targetId === target.id && e.aimPoint.slot === weapon.slot ? e.aimPoint : null,
      kind = (weapon.projectile && this.types.get(weapon.projectile)?.projectile) || {
        speed: 0,
      },
      shot = {
        type: weapon.projectile,
        owner: e.owner,
        sourceId: e.id,
        sourceType: e.type,
        hologram: !!e.hologram,
        targetId: target.id,
        attack,
        x: e.x,
        y: e.y,
        tx: aim?.x ?? Math.round(target.x),
        ty: aim?.y ?? Math.round(target.y),
        dir: weapon.aimPart === 1 ? e.dir1 ?? 0 : e.dir ?? 0,
        speed: kind.speed,
        travelled: 0,
        trailIn: kind.trailEvery,
        start: this.tickCount,
      };
    // Native 0x4d53d0 plays the spawned type's sound (+ random variant) at its position.
    if (weapon.projectile && weapon.projectile !== MISSILE && kind.sound >= 0)
      this.sound(kind.sound + this.random(kind.soundVariants), e);
    if (weapon.projectile === MISSILE) return this.launchMissiles(e, target, shot);
    if (LINE_SHOTS.has(shot.type)) {
      const st = this.type(e), pt = this.types.get(shot.type);
      Object.assign(shot, {
        mx: Math.round(e.x * 48 + st.drawX + st.extentX),
        my: Math.round(e.y * 24 + st.drawY + st.extentY),
        gx: aim?.px ?? shot.tx * 48 + 24, gy: aim?.py ?? shot.ty * 24 + 12,
      });
      shot.pixelX = shot.mx + (CENTRED_SHOTS.has(shot.type) ? -(kind.hitW >> 1) : pt.drawX);
      shot.pixelY = shot.my + (CENTRED_SHOTS.has(shot.type) ? -(kind.hitH >> 1) : pt.drawY);
      projectileLine(shot);
      // 0x4d5ff9 advances by the shooter's launch step; the return is ignored.
      this.advanceShot(shot, st.launchStep);
    }
    // Sonic wave 0xa9 (0xaa with the Amplifier on; 0x4da650 / 0x4d53d0 state 0x94):
    // travel starts at the shooter's pixel position plus (24,12), independently of
    // the occupied cell saved for cone damage. Payload 0x22f supplies the launch step.
    if (weapon.projectile === SONIC) {
      const t = this.type(e),
        f = e.dir ?? 0,
        cell = this.occupiedCell(e),
        w = {
          ...shot,
          type: e.active ? AMPLIFIED_SONIC : SONIC,
          wave: true,
          facing: f,
          heading: 2 * f,
          sx: Math.round(e.x * 48) + 24,
          sy: Math.round(e.y * 24) + 12,
          cx: cell.x,
          cy: cell.y,
          reach: this.attackRange(e) * 48,
          travelled: 0,
        };
      this.rollWave(w, t.launchStep ?? 0);
      return void this.projectiles.push(w);
    }
    // 0x4d53d0 creates state 0x80 for these non-travelling shots. The
    // effect pass has already run, so impact occurs on the next fast tick.
    if ([64, HEAVY_TANK_SHELL, 202].includes(shot.type)) {
      this.projectiles.push({ ...shot, pendingImpact: true });
      return true;
    }
    if (kind.speed) { this.projectiles.push(shot); return true; }
    // Beam 0xa5 (0x4d53d0, states 0x92): it lasts the shooter's payload 0x265 slow ticks, each
    // hitting for attack / that (0x4da650), drawn in the colour at the Incinerator's payload 0x267.
    // Flames 0x70 (state 0x8c) share that 5 Hz pass, hitting the cone in front of the shooter.
    if (weapon.projectile === BEAM || weapon.projectile === FLAMES) {
      const d = this.type(e).ability?.data ?? [],
        n = d[0] | (d[1] << 8) || 1;
      if (weapon.projectile === FLAMES) {
        // 0x4d53d0 anchors the flame at the shooter's extent point.
        const st = this.type(e);
        this.spawnEffect(FLAMES, e.x + (st.drawX + st.extentX) / 48 - 0.5,
          e.y + (st.drawY + st.extentY) / 24 - 0.5, { dir: shot.dir, flameOf: e.id }, false);
        const flame = { ...shot, effectOrder: this.nextPersistentEffect(), attack: Math.floor(attack / n), left: n, flame: true,
          end: this.effects[this.effects.length - 1].end };
        this.flamePosition(flame, e);
        return void this.beams.push(flame);
      }
      const c = this.types.get(30).ability?.data ?? [];
      const beam = { ...shot, effectOrder: this.nextPersistentEffect(), attack: Math.floor(attack / n), left: n, color: c[2] | (c[3] << 8) };
      this.beamEndpoints(beam, e, target);
      this.beams.push(beam);
      return;
    }
    if (weapon.projectile && !kind.impact) {
      const at = weapon.projectile === 165 ? target : e;
      // The projectile launch above already consumed its sound draw.
      this.spawnEffect(weapon.projectile, at.x, at.y, { dir: shot.dir }, false);
    }
    this.impact(shot);
  },
  advanceShot(p, speed) {
    // 0x4f1c30 releases a dead target before advancing the existing trajectory.
    if (p.targetId && !this.entity(p.targetId)) p.targetId = 0;
    const kind = this.types.get(p.type).projectile,
      hit = advanceProjectile(p, speed, kind.hitW, kind.hitH, () => {
        if ([0x8c, 0x94].includes(p.type) && kind.trailEvery <= p.travelled) {
          p.travelled -= kind.trailEvery;
          if (kind.trail) this.spawnEffect(kind.trail, p.mx / 48 - 0.5, p.my / 24 - 0.5);
        }
      });
    p.x = p.mx / 48 - 0.5; p.y = p.my / 24 - 0.5;
    return hit;
  },
  // 0x4ec970: a separate 16.16 reserve, independent of Force Field energy.
  chargeMissiles(e) {
    if (e.paralysis) return;
    const data = this.type(e).ability.data,
      rate = (data[0] | data[1] << 8 | data[2] << 16 | data[3] << 24) >>> 0,
      maximum = (data[4] | data[5] << 8) * 65536;
    e.missileReserve = Math.min(maximum, (e.missileReserve ?? 0) + Math.floor((e.maint ?? 100) * rate / 100));
  },
  // 0x4da650 case 0xa8: five missiles leave the shooter's extent point at headings 2f − 12,
  // −7, 0, +7 and +12 (f its aiming part's facing), each moving out by its payload 0x22f (0x4d53d0).
  launchMissiles(e, target, shot) {
    const t = this.type(e),
      tt = this.type(target),
      f = 2 * (e.dir ?? 0);
    for (const turn of [-12, -7, 0, 7, 12]) {
      const kind = this.types.get(MISSILE).projectile;
      if (kind.sound >= 0) this.sound(kind.sound + this.random(kind.soundVariants), e);
      const m = {
        ...shot,
        homing: true,
        heading: (f + turn) & 31,
        wait: this.types.get(MISSILE).turnDelay ?? 0,
        trailIn: this.types.get(MISSILE).projectile.trailEvery,
        mx: e.x * 48 + t.drawX + t.extentX,
        my: e.y * 24 + t.drawY + t.extentY,
        gx: target.x * 48 + tt.drawX + tt.fireX,
        gy: target.y * 24 + tt.drawY + tt.fireY,
      };
      this.steer(m, t.launchStep ?? 0);
      this.projectiles.push(m);
    }
  },
  // Native 0x4f2090: a lost target is replaced by the shooter's pick within its sight (0x4fb7b0);
  // the missile then turns one heading toward its target's fire point per payload 0x169 ticks,
  // flying `speed` along its heading meanwhile, or — facing it — down the line (0x4f1c30).
  // True once the target point is inside its hit box.
  steer(m, speed) {
    let target = this.entity(m.targetId);
    if (!(target?.hp > 0) || target.carriedBy || this.hidden(target, m.owner)) {
      const shooter = this.entity(m.sourceId);
      target = shooter?.hp > 0 ? this.discPick(shooter, this.cellOf(shooter), this.sight(shooter)) : null;
      m.targetId = target?.id ?? null;
    }
    if (target) {
      const tt = this.type(target);
      const cell = this.occupiedCell(target);
      [m.tx, m.ty] = [cell.x, cell.y];
      [m.gx, m.gy] = [target.x * 48 + tt.drawX + tt.fireX, target.y * 24 + tt.drawY + tt.fireY];
    }
    const k = this.types.get(m.type),
      inside = () =>
        m.mx + k.drawX < m.gx && m.gx < m.mx + k.drawX + k.projectile.hitW &&
        m.my + k.drawY < m.gy && m.gy < m.my + k.drawY + k.projectile.hitH;
    if (inside()) return true;
    const dx = m.gx - m.mx,
      dy = (m.gy - m.my) * 2,
      a = Math.abs(dx),
      b = Math.abs(dy),
      slope = b < a ? Math.trunc((b * 256) / a) : Math.trunc((a * 256) / b),
      row = (b < a ? 1 : 0) + ((dy > 0 ? 1 : 0) + (dx > 0 ? 2 : 0)) * 2,
      want = HEADING[row * 5 + (slope < 0x1a ? 0 : slope < 0x4f ? 1 : slope < 0x8a ? 2 : slope < 0xd3 ? 3 : 4)];
    if (m.wait > 0) m.wait--;
    else if (m.heading !== want) {
      m.wait = k.turnDelay ?? 0;
      const up = want > m.heading ? want - m.heading < 16 : m.heading - want >= 16;
      m.heading = (m.heading + (up ? 1 : 31)) & 31;
    }
    if (m.heading === want) return this.flyLine(m, speed, inside);
    m.mx += Math.floor((HEAD_DX[m.heading] * speed) / 256);
    m.my += Math.floor((HEAD_DY[m.heading] * speed) / 256);
    return inside();
  },
  // Native 0x4f1b30 / 0x4f1c30: pixel steps along the line to the target point, an E/W step
  // costing 1 of the speed budget, any other 2.
  flyLine(m, speed, inside) {
    let dx = m.gx - m.mx,
      dy = m.gy - m.my,
      oct = 0;
    if (dx < 1) dx = -dx;
    else oct = 4;
    if (dy < 1) dy = -dy;
    else oct += 2;
    let minor = dx,
      major = dy;
    if (dy < dx) {
      oct++;
      [minor, major] = [dy, dx];
    }
    let err = 2 * minor - major;
    while (speed >= 1) {
      let d;
      if (err < 0) {
        err += 2 * minor;
        d = AXIS_STEP[oct];
        speed -= STEP_DY[d] ? 2 : 1;
      } else {
        err += 2 * (minor - major);
        d = DIAGONAL_STEP[oct];
        speed -= 2;
      }
      m.mx += STEP_DX[d];
      m.my += STEP_DY[d];
      if (inside()) return true;
    }
    return false;
  },
  // Native 0x4f1bb0: true once the wave has rolled past its reach.
  rollWave(w, speed) {
    w.travelled += speed;
    const mx = w.sx + Math.floor((HEAD_DX[w.heading] * w.travelled) / 256),
      my = w.sy + Math.floor((HEAD_DY[w.heading] * w.travelled) / 256);
    [w.x, w.y] = [mx / 48 - 0.5, my / 24 - 0.5];
    return w.reach < w.travelled;
  },
  // 0x4127b0 case 0xa9: each ground occupant of the cone, enemy, neutral or the target, takes
  // multiplier · attack / 8 once, at its highest multiplier; an empty mined cell reveals the mine.
  sonicImpact(w) {
    const g = this.slots(),
      best = new Map();
    for (let row = 0; row < 11; row++)
      for (let col = 0; col < 11; col++) {
        const mul = sonicCone(w.facing, row, col),
          x = w.cx - 5 + col,
          y = w.cy - 5 + row;
        if (!mul || x <= 0 || y <= 0 || x > this.map.width - 2 || y > this.map.height - 2) continue;
        const v = this.byId(g[y * this.map.width + x]);
        if (!v) {
          if (!w.hologram) for (const m of this.mines ?? []) if (m.x === x && m.y === y) m.revealed = true;
          continue;
        }
        const shooter = this.entity(w.sourceId);
        if (v.id !== w.targetId && v.owner !== 8 && !(shooter ? this.hostile(shooter, v) : v.owner !== w.owner))
          continue;
        const had = best.get(v.id) ?? 0;
        if (mul <= had) continue;
        best.set(v.id, mul);
        if (!w.hologram)
          this.applyDamage(v, ((mul * w.attack) >> 3) - ((had * w.attack) >> 3), w.owner, w.sourceId, w.type);
      }
  },
  // Native stores the endpoint pixels during the effect pass, before units move.
  beamEndpoints(b, source, target) {
    const st = this.type(source), tt = this.type(target);
    b.sx = Math.round(source.x * 48 + st.drawX + st.extentX);
    b.sy = Math.round(source.y * 24 + st.drawY + st.extentY);
    b.ex = Math.round(target.x * 48 + tt.drawX + tt.fireX);
    b.ey = Math.round(target.y * 24 + tt.drawY + tt.fireY);
  },
  // State 0x8c caches the source cell, facing, and extent point before units move.
  // The following slow pass uses this cached cell even if the shooter has died.
  flamePosition(b, source) {
    const st = this.type(source), t = this.types.get(b.type), cell = this.occupiedCell(source);
    b.tx = cell.x; b.ty = cell.y; b.dir = source.dir;
    b.sx = Math.round(source.x * 48 + st.drawX + st.extentX + t.drawX);
    b.sy = Math.round(source.y * 24 + st.drawY + st.extentY + t.drawY);
  },
  // Fast pass: beams end after their pulses; flames end with their animation.
  beamTick() {
    this.beams = this.beams.filter(b => {
      const target = this.entity(b.targetId);
      if (b.flame) {
        this.flamePosition(b, this.byId(b.sourceId));
        const fx = this.effects.find(f => f.flameOf === b.sourceId && f.start === b.start);
        if (fx) {
          const t = this.types.get(b.type);
          fx.x = (b.sx - t.drawX) / 48 - 0.5;
          fx.y = (b.sy - t.drawY) / 24 - 0.5;
          fx.dir = b.dir;
        }
        return b.end !== undefined ? b.end > this.tickCount : b.left > 0;
      }
      if (!b.left || !(target?.hp > 0) || target.carriedBy || this.hidden(target, b.owner)) return false;
      this.beamEndpoints(b, this.byId(b.sourceId), target);
      [b.tx, b.ty] = [Math.round(target.x), Math.round(target.y)];
      return true;
    });
  },
  nextPersistentEffect() {
    return this.persistentEffectSerial = (this.persistentEffectSerial ?? 0) + 1;
  },
  // Native slow effects share one newest-first list. New fires wait for the next pass.
  beamHits() {
    const effects = this.beams.map(b => ({ order: b.effectOrder ?? b.start ?? 0, beam: b }));
    for (const e of this.idMap.values()) if (e.burn?.type)
      effects.push({ order: e.burn.effectOrder, burning: e });
    for (const f of effects.sort((a,b) => b.order - a.order)) {
      if (f.burning) this.burnTick(f.burning);
      else if (f.beam.left > 0) { this.impact(f.beam); f.beam.left--; }
    }
  },
  // Native 0x4f1c30: speed is spent in half pixels per tick along the pixel line.
  moveProjectiles() {
    // Native effects are inserted at the list head (0x4d16a0), so the
    // newest projectile resolves first when multiple impacts share a tick.
    const current = this.projectiles;
    this.projectiles = [];
    const surviving = current.slice().reverse().filter(p => {
      if (p.pendingImpact) { this.impact(p); return false; }
      // State 0x93: steer; a hit spawns the impact at the target point, otherwise a trail
      // (payload 0x170) is left every payload 0x16f ticks.
      if (p.wave) {
        if (!this.rollWave(p, this.types.get(p.type).projectile.speed)) return true;
        this.sonicImpact(p);
        return false;
      }
      if (p.homing) {
        const k = this.types.get(p.type).projectile;
        if (this.steer(p, k.speed)) {
          if (k.impact) this.spawnEffect(k.impact, p.gx / 48 - 0.5, p.gy / 24 - 0.5);
          this.impact(p);
          return false;
        }
        if (k.trail && --p.trailIn <= 0) {
          p.trailIn = k.trailEvery;
          this.spawnEffect(k.trail, p.mx / 48 - 0.5, p.my / 24 - 0.5);
        }
        [p.x, p.y] = [p.mx / 48 - 0.5, p.my / 24 - 0.5];
        return true;
      }
      if (p.line) {
        // 0x4f1e80 (state 0x82) retargets before ordinary line flight.
        if ((p.type === 0x4a || p.type === 0x5b) && p.targetId) {
          const target = this.entity(p.targetId);
          if (!target || this.type(target).kind !== 0 || target.carriedBy ||
              target.teleportTicks !== undefined || this.hidden(target, p.owner)) p.targetId = 0;
          else {
            const t = this.type(target), cell = this.occupiedCell(target);
            p.tx = cell.x; p.ty = cell.y;
            p.gx = Math.round(target.x * 48 + t.drawX + t.fireX);
            p.gy = Math.round(target.y * 24 + t.drawY + t.fireY);
            const dx = p.gx - p.mx, dy = (p.gy - p.my) * 2;
            if (dx || dy) {
              p.dir = movementFacing(dx, dy);
              projectileLine(p);
            }
          }
        }
        if (this.advanceShot(p, p.speed)) {
          this.impact(p);
          return false;
        }
        const kind = this.types.get(p.type).projectile;
        // 0x402730 counts ordinary trails once per fast tick after flight.
        // Types 0x8c/0x94 emit theirs inside the flight routine instead.
        if (kind.trail && ![0x8c, 0x94].includes(p.type)) {
          p.trailIn = (p.trailIn ?? kind.trailEvery) - 1;
          if (p.trailIn === 0) {
            p.trailIn = kind.trailEvery;
            this.spawnEffect(kind.trail, p.mx / 48 - 0.5, p.my / 24 - 0.5, { dir: p.dir });
          }
        }
        return true;
      }
      const dx = (p.tx - p.x) * 48,
        dy = (p.ty - p.y) * 24,
        dist = Math.hypot(dx, dy),
        step = p.speed / 2;
      if (dist <= step) {
        p.x = p.tx;
        p.y = p.ty;
        this.impact(p);
        return false;
      }
      p.x += (dx / dist) * (step / 48);
      p.y += (dy / dist) * (step / 24);
      const kind = this.types.get(p.type)?.projectile;
      p.travelled += p.speed;
      if (kind?.trail && kind.trailEvery && p.travelled >= kind.trailEvery * 2) {
        p.travelled = 0;
        if (p.type === 140 || p.type === 148) this.spawnEffect(kind.trail, p.x, p.y);
      }
      return true;
    }).reverse();
    this.projectiles = [...surviving, ...this.projectiles];
  },
  // Native 0x4127b0: most shots hit only what is in the impact cell; some splash.
  // Armor + research plating, maintained for units (0x415270).
  armorOf(target) {
    const armor = (this.heroOf(target)?.armor ?? (this.type(target).armor || 0)) + this.researchBonus(target, 'armor');
    return BUILDINGS.has(target.type) ? armor : maintained(armor, target.maint ?? 100);
  },
  impact(p) {
    // 0x402730 spawns the impact effect before 0x4127b0 applies damage.
    // Its sound RNG draw must precede death/salvage randomness.
    if (p.type === 0x5b) return this.incubationHit(p);
    const effect = this.types.get(p.type)?.projectile?.impact;
    if (effect && !p.homing) this.spawnEffect(effect, p.tx, p.ty);
    // Holograms fire harmless shots.
    if (p.hologram) {
      return;
    }
    // 0x4127b0 cases 0xa5/0xa8 hit their retained target directly. A missile
    // without a target bursts harmlessly; it must not hit replacement scraps.
    if (p.type === MISSILE || p.type === BEAM) {
      const target = this.entity(p.targetId);
      if (target) this.applyDamage(target, p.attack, p.owner, p.sourceId, p.type);
      return;
    }
    const target = this.entity(p.targetId),
      hit = new Set(),
      damage = (cell, attack, ignite = null) => {
        for (const v of this.victimsAt(cell.x, cell.y, p, target)) {
          if (hit.has(v.id)) continue;
          hit.add(v.id);
          this.applyDamage(v, attack, p.owner, p.sourceId, p.type);
          if (ignite) ignite(v);
        }
      };
    const around = AROUND_DX.map((dx, i) => ({
      x: p.tx + dx,
      y: p.ty + AROUND_DY[i],
      centre: i === 0,
    }));
    // 0x48, 0x51 and 0x6c reveal mines on all nine cells, the rest only on the impact cell.
    const splash = [AIRSTRIKE_BOMB, HEAVY_TANK_SHELL, INCENDIARY].includes(p.type);
    if (p.type === AIRSTRIKE_BOMB)
      // 0x48: centre full, the other eight cells half.
      around.forEach(c => damage(c, c.centre ? p.attack : p.attack >> 1));
    else if (p.type === INCENDIARY) this.igniteCells(around, () => p.attack, p);
    else if (p.icbm) this.icbmImpact(p);
    else if (p.cloud)
      this.spawnCloud({ owner: p.owner, x: p.tx, y: p.ty, attack: p.attack, start: this.tickCount, ...p.cloud });
    else if (p.type === HEAVY_TANK_SHELL)
      AROUND_DX.forEach((dx, i) =>
        damage({ x: p.tx + dx, y: p.ty + AROUND_DY[i] }, i ? p.attack >> 2 : p.attack),
      );
    else if (p.type === FLAMES) {
      const src = this.byId(p.sourceId) ?? p;
      for (let k = 0; k < 3; k++)
        if (CONE_MUL[p.dir][k]) {
          const cell = {
              x: p.tx + CONE_DX[p.dir][k],
              y: p.ty + CONE_DY[p.dir][k],
            },
            attack = (CONE_MUL[p.dir][k] * p.attack) >> 1;
          // Ignite the hit occupant, not a fresh lookup after damage spawns scraps.
          damage(cell, attack, src.type === 5 && src.active ? v => {
            const d = this.types.get(5).ability?.data ?? [];
            this.ignite(v, d[2] | (d[3] << 8), 5, p.owner, true);
          } : null);
        }
    } else damage({ x: p.tx, y: p.ty }, p.attack);
    if (p.type === 0x97) this.scatterChaosShot(p);
    // Fire on an empty mined cell reveals the mine (0x4151b0 sets 0x40000000);
    // shots at aircraft check the air slot, so never reveal.
    if (!p.cloud && !p.icbm && !(target && this.airborne(target)))
      for (const c of splash ? around : around.slice(0, 1)) this.revealMine(c.x, c.y);
  },
  revealMine(x, y) {
    const w = this.map.width;
    if (x <= 0 || y <= 0 || x > w - 2 || y > this.map.height - 2 || this.slots()[y * w + x]) return;
    for (const m of this.mines ?? []) if (m.x === x && m.y === y) m.revealed = true;
  },
  // Entities in a cell that a shot can hurt: the intended target, enemies and neutrals.
  // 0x4127b0 case 0x97: unique scatter cells, then variant and pixel jitter per shard.
  scatterChaosShot(p) {
    const packed = this.types.get(p.type).projectile.effectDelay, offsets = this.disc(packed >> 5), used = new Set();
    for (let i = 0; i < (packed & 31); i++) {
      let n = this.random(offsets.length);
      while (used.has(n) || (!offsets[n][0] && !offsets[n][1])) n = (n + 1) % offsets.length;
      used.add(n);
      const tx = p.tx + offsets[n][0], ty = p.ty + offsets[n][1];
      if (!this.inMap(tx, ty) || this.edge(tx, ty)) continue;
      const type = 0x99 + 2 * this.random(3), t = this.types.get(type), k = t.projectile,
        gx = tx * 48 + 12 + this.random(24), gy = ty * 24 + 6 + this.random(12),
        shot = { type, owner: p.owner, sourceId: p.sourceId, sourceType: p.sourceType,
          targetId: p.targetId, attack: p.attack >> 1, tx, ty, mx: p.gx, my: p.gy, gx, gy,
          pixelX: p.gx + t.drawX, pixelY: p.gy + t.drawY,
          dir: movementFacing(gx - p.gx, 2 * (gy - p.gy)), speed: k.speed, travelled: 0,
          trailIn: k.trailEvery, start: this.tickCount };
      projectileLine(shot);
      if (k.sound >= 0) this.sound(k.sound + this.random(k.soundVariants), { x: p.tx, y: p.ty });
      this.projectiles.push(shot);
    }
  },
  victimsAt(x, y, p, target) {
    const air = target ? this.airborne(target) : false;
    if (!this.inMap(x, y)) return [];
    // 0x4127b0 reads the actual ground/air occupancy slot, not the visual
    // footprint. Scraps only occupy their centre; movement may reserve another cell.
    const n = this.map.width * this.map.height,
      v = this.entity(this.slots()[(air ? n : 0) + y * this.map.width + x]);
    return v && (v === target || v.owner === 8 || v.owner !== p.owner) ? [v] : [];
  },
  // Effects play animation 0 of their type once (until the table's hold/stop marker).
  spawnEffect(type, x, y, extra = {}, playSound = true) {
    const t = this.types.get(type);
    if (!t?.animFrames) return;
    if (playSound && t.projectile?.sound >= 0)
      this.sound(t.projectile.sound + this.random(t.projectile.soundVariants), { x, y });
    let length = 0;
    for (
      let i = t.animStart[extra.anim ?? 0];
      i < t.animFrames.length && t.animFrames[i] < 0xfd;
      i++
    )
      length++;
    this.effects.push({
      type,
      x,
      y,
      start: this.tickCount,
      // Trail/flame animation reaches its stop marker before the following effect
      // pass removes it (0x402730 states 0x84/0x8c/0x9f).
      end: this.tickCount + Math.max(1, length) + ([98, 99, 100, 101, 102, 112, 159].includes(type) ? 1 : 0),
      ...extra,
    });
  },
};
