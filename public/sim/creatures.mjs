// Abominables: hatching, the neutral ones' roaming / provoked / fleeing states (0x1a / 0x1b / 0x1c,
// 0x4ece20) and their order 0x11 (0x41d770), and the idle wander of Abominables and camouflaged
// Raiders (0x405700 → 0x4ec220). Provocation itself (+0xa1) lives in combat.mjs.
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { clamp } from './rules.mjs';

// 0x55f7c0: per-tick chance (in 1 000 000) that a roaming neutral Abominable turns hostile, by the
// map header's index at 0xe48 (event action 35 can change it).
export const PROVOKE_RATE = [0, 37, 56, 111, 556, 1667, 1000000, 0];
// 0x55f7a4: chance per slow tick (in 1 000 000) of spawning a neutral Abominable, by the map
// header's index at 0xe44 (event action 34 can change it).
export const SPAWN_RATE = [0, 667, 1667, 3333, 10000, 20000, 1000000];
export const ROAM = 0x1a,
  PROVOKED = 0x1b,
  FLEEING = 0x1c;

export const creatures = {
  // 0x41d8c0 (5 Hz): below the cap (header 0xe40), a neutral Abominable hatches at a random cell
  // of the rectangle 0x422c70 sets up (the map less its edge, or an event's location), moved to
  // free ground by createEntity. Settings in this.abominable (triggers.mjs).
  spawnAbominable() {
    const s = this.abominable,
      area = s.area ?? { x: 1, y: 1, w: this.map.width - 2, h: this.map.height - 2 };
    if (this.neutralAbominables >= s.cap) return;
    if (this.random(1000000) >= (SPAWN_RATE[s.spawnRate] ?? 0)) return;
    const x = area.x + this.random(area.w),
      y = area.y + this.random(area.h),
      c = this.freeGround(x, y),
      e = this.add(50, 8, c.x, c.y);
    this.sound(this.type(e).voice?.ready, e);
  },
  // createEntity (0x4d1870) starts an Abominable in state 0x3a playing part 1's animation 2;
  // 0x4ed110 hatches it on the 15 Hz pass after that animation reaches its 0xfd hold.
  hatchTicks(t) {
    let n = 0;
    while (t.animFrames[t.animStart[2] + n] !== 0xfd && n < 255) n++;
    return n + 1;
  },
  // 0x4ed110: a neutral one roams (state 0x1a, order 0x11, +0x47 = 0x40), others stand (order 1).
  hatch(e) {
    e.ordersEnabled = true;
    e.aggro = 0;
    if (e.owner !== 8) return;
    e.abState = ROAM;
    e.abWait = 0x40;
    e.order = { kind: 'roam', x: Math.round(e.x), y: Math.round(e.y) };
  },
  // 15 Hz, before firing. Returns true while the Abominable still hatches.
  abominableTick(e) {
    if (e.hatch > 0 && --e.hatch > 0) return true;
    if (e.hatch === 0) {
      delete e.hatch;
      this.hatch(e);
    }
    e.roamFight = false;
    if (e.owner !== 8) return false;
    // A neutral one left without an order stands at its cell (order 1).
    if (!e.order) {
      const c = this.cellOf(e);
      e.order = { kind: 'stand', x: c.x, y: c.y };
    }
    const order = e.order;
    if (order?.kind === 'roam') {
      // 0x41d770: the provocation roll, while part 0 still animates (bit 0x2000; an idle
      // animation from 0x4ec220 clears it for good).
      if (this.random(1000000) < (PROVOKE_RATE[this.abominable.provokeRate] ?? 0) && !e.idleAnim) {
        e.abState = PROVOKED;
        this.provoke(e);
      }
    }
    // Order 0x11 and order 1 (0x417ca0) walk to their order cell (+0x4e) and stand there.
    if (order && order.kind !== 'roam' && order.kind !== 'stand') return false;
    const c = this.cellOf(e);
    if (c.x !== order.x || c.y !== order.y) {
      if (!e.goal || e.goal.x !== order.x || e.goal.y !== order.y || (!e.path.length && !e.mv))
        this.pathTo(e, order);
      return false;
    }
    // At the cell order 1 fights from where it stands; order 0x11 only when provoked.
    e.roamFight = order.kind === 'stand' || e.abState === PROVOKED;
    return false;
  },
  // 0x4ece20, 15 Hz after the order: the neutral states.
  abominableState(e) {
    const order = e.order;
    if (e.abState === ROAM) {
      if (e.hp < e.maxHp >> 2) {
        e.abState = FLEEING;
        this.provoke(e);
        return;
      }
      const wait = e.abWait ?? 0;
      e.abWait = (wait - 1) & 0xff;
      if (wait) return;
      if (this.random(4) === 0) {
        e.abWait = 0x80;
        this.abominableTurn(e);
        return;
      }
      e.abWait = this.random(64) + 64;
      const friend = this.abominableFriend(e),
        c = friend ? { x: Math.round(friend.x), y: Math.round(friend.y) } : this.cellOf(e),
        spread = friend ? 2 : 4,
        x = clamp(c.x + this.random(spread * 2 + 1) - spread, 1, this.map.width - 2),
        y = clamp(c.y + this.random(spread * 2 + 1) - spread, 1, this.map.height - 2);
      if (order) Object.assign(order, this.freeGround(x, y));
    } else if (e.abState === PROVOKED) {
      if (!e.aggro) e.abState = ROAM;
    } else if (e.abState === FLEEING) {
      if (e.hp > e.maxHp >> 1) {
        e.abState = ROAM;
        e.aggro = 0;
        return;
      }
      // Something it could hit within sight: run to anywhere on the map.
      if (this.discPick(e, this.cellOf(e), this.sight(e)) && order) {
        order.x = this.random(this.map.width - 2) + 1;
        order.y = this.random(this.map.height - 2) + 1;
      }
    }
  },
  // 0x4ed260: within sight, on the ground layer in disc order, the nearest (Manhattan, first on a
  // tie) camouflaged Raider, else the nearest other Abominable, of any owner.
  abominableFriend(e) {
    const g = this.slots(),
      w = this.map.width,
      x = Math.round(e.x),
      y = Math.round(e.y);
    let best = null,
      near = 0xfffff,
      raider = false;
    for (const [dx, dy] of this.discOffsets(this.sight(e))) {
      const cx = x + dx,
        cy = y + dy;
      if (cx <= 0 || cy <= 0 || cx >= w - 1 || cy >= this.map.height - 1) continue;
      const o = this.byId(g[cy * w + cx]);
      if (!o || o.hp <= 0) continue;
      const camo = o.type === 26 && !!o.active,
        d = Math.abs(dx) + Math.abs(dy);
      if (camo && !raider) {
        raider = true;
        near = d;
        best = o;
      } else if ((camo || (!raider && o.type === 50 && o !== e)) && d < near) {
        near = d;
        best = o;
      }
    }
    return best;
  },
  // 0x4ec220 with param 0: turn to a random facing (1 in 5) or the diagonal of its quadrant; when
  // that is its facing already it plays an idle animation instead, which clears part 0's bit 0x2000.
  abominableTurn(e) {
    const f = this.random(5) === 0 ? this.random(16) : (e.dir & 0xc) + 2;
    if (f !== e.dir) e.wantDir = f;
    else e.idleAnim = true;
  },
  // 0x405700, the same cadence with id & 15 == slot: an idle unit (no order, Hold) or a built
  // Defense Tower / Cannon / Anti-Aircraft Cannon standing with nothing listed gets a random wanted
  // facing for its look-around part (towers part 0, units payload 0x25e) and turns to it.
  idleLook(e) {
    if (this.tickCount % 32 || (e.id & 15) !== ((this.tickCount >> 5) & 15)) return;
    if (e.mv > 0 || e.path?.length || e.autoTarget || this.locked(e)) return;
    const tower = [18, 42, 43].includes(e.type);
    if (tower ? this.isConstructionSite(e) || e.demolishing : this.type(e).kind !== 0) return;
    const part = tower ? 0 : this.type(e).idlePart;
    if (part === 0) e.wantDir = this.random(16);
    // Native still writes the unused part's wanted facing (e.g. Flamethrower).
    else if (part === 1) e.wantDir1 = this.random(16);
  },
  // 0x405700 → 0x4ec220(…, 1): every 32 ticks, when (id ^ slot) & 7 == 0 (slot = 32-tick count & 15),
  // an Abominable or camouflaged Raider standing idle (order 1) with nothing listed walks to a
  // random cell within two (not its own) half the time, else turns as above.
  idleWander(e) {
    if (this.tickCount % 32 || ((e.id ^ (this.tickCount >> 5)) & 7) || e.mv > 0 || e.autoTarget)
      return;
    const idle = !e.order || e.order.kind === 'stand';
    if (idle && this.random(2) === 0) {
      const c = this.cellOf(e);
      let x, y;
      do {
        x = c.x + this.random(5) - 2;
        y = c.y + this.random(5) - 2;
      } while (x === c.x && y === c.y);
      const to = { x: clamp(x, 1, this.map.width - 2), y: clamp(y, 1, this.map.height - 2) };
      if (e.order) Object.assign(e.order, to);
      else this.pathTo(e, to);
      return;
    }
    this.abominableTurn(e);
  },
  // 0x415270 after the hit (a hatched Abominable): provoked; a neutral one hit by anything but an
  // Abominable drops an attack (to order 1) and flees below a quarter of its HP, or goes from
  // roaming to provoked; hit by an Abominable it attacks that one.
  abominableHit(e, source) {
    this.provoke(e);
    if (e.owner !== 8) return;
    if (!source || source.type !== 50) {
      if (e.order?.kind === 'attack') {
        const c = this.cellOf(e);
        e.order = { kind: 'stand', x: c.x, y: c.y };
        e.abState = 1;
      }
      if (e.hp < e.maxHp >> 2) e.abState = FLEEING;
      else if (e.abState === ROAM) e.abState = PROVOKED;
    } else if (!(e.order?.kind === 'attack' && e.order.targetId === source.id)) {
      e.order = { kind: 'attack', targetId: source.id, x: source.x, y: source.y };
      e.abState = 2;
      this.pathTo(e, e.order);
    }
  },
};
