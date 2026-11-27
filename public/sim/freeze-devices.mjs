// Morpher order 0x5c: 0x41c7c0, 0x4e5e90, 0x4e6160 and 0x40c550.
import { ORDER_ACTION, ORDER_MOVE, ORDER_END } from './unit-orders.mjs';

// Tables 0x55eacc/0x55eae0, in deployment order.
const CELLS = [
  [0, 0],
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

export const freezeDevices = {
  freezeDevices(morpherId, at, owner = this.player, queued = false) {
    const e = this.entity(morpherId);
    if (!e || e.owner !== owner || e.type !== 25 || !this.researched(owner, 107))
      return 'Select a Morpher with Freeze Device.';
    this.issue([e.id], 'freezeDevices', at, owner, false, queued);
    return true;
  },
  freezeDecision(e) {
    if (this.mineCount(e.owner) >= 100) return ORDER_END;
    const at = this.cellOf(e);
    return at.x === e.goal.x && at.y === e.goal.y ? ORDER_ACTION : ORDER_MOVE;
  },
  freezeAtDestination(e) {
    const at = this.occupiedCell(e);
    return e.pathStatus !== 3 && at.x === e.goal?.x && at.y === e.goal?.y;
  },
  // Native 0x4e5e90 at 5 Hz. Turning precedes payment; animation 2 must
  // finish before counting work. Animation 4 follows the final work tick.
  freezeTick(e) {
    if (e.paralysis || !this.freezeAtDestination(e)) return;
    const o = e.order,
      state = o.freezeState ?? 0x53;
    if (state === 0x53) {
      if (e.dir !== 6) {
        e.wantDir = 6;
        return;
      }
      const data = this.type(e).ability.data,
        cost = data[0] | (data[1] << 8),
        p = this.players[e.owner];
      if (p.credits < cost) {
        if (e.owner === this.player) {
          this.notify('Insufficient credits', 0x3a0);
        }
        this.stopOrder(e);
        return;
      }
      this.spend(p.id, cost, 1);
      o.freezeState = 0x54;
      o.animation = 2;
    } else if (state === 0x55) {
      o.progress = ((o.progress ?? 0) + 1) & 0xffff;
      if (o.progress >= this.mineDuration(e)) {
        o.progress = 0;
        o.freezeState = 0x56;
        o.animation = 4;
      }
    }
  },
  // Native 0x4e6160 at 15 Hz after the movement decision. Any land mine
  // in the cross is revealed and delays deployment, including Freeze Devices.
  freezeAction(e) {
    const o = e.order;
    if (o?.kind !== 'freezeDevices' || !this.freezeAtDestination(e)) return;
    if (!(o.animation & 8)) return;
    if (o.freezeState === 0x54) {
      o.freezeState = 0x55;
      o.progress = 0;
      o.animation = 3;
    } else if (o.freezeState === 0x56) {
      const at = this.occupiedCell(e),
        cells = CELLS.map(([dx, dy]) => ({ x: at.x + dx, y: at.y + dy }));
      let mined = false;
      for (const m of this.mines ?? [])
        if (!m.cellCleared && cells.some(c => c.x === m.x && c.y === m.y)) {
          m.revealed = true;
          mined = true;
        }
      if (mined) return;
      for (const { x, y } of cells) {
        if (!this.inMap(x, y)) continue;
        const k = y * this.map.width + x,
          occupant = this.entityAt(x, y);
        if (
          (occupant && this.type(occupant).kind === 1) ||
          this.rough(x, y) ||
          this.constructionExclusions[k] ||
          this.mineCount(e.owner) >= 100
        )
          continue;
        this.spawnMine({ owner: e.owner, x, y, freeze: true });
      }
      this.countStat(6, e);
      this.setEntityHp(e, 0);
      e.sold = true;
      e.order = null;
      this.aiRemoved(e);
      this.syncUnitCells(e);
      this.syncTargeting(e);
    }
  },
  // The part-1 animation controls gameplay, so advance it in simulation,
  // independently of visibility or rendering. 0x4d8390's packed frame word.
  freezeAnimationTick(e) {
    const o = e.order;
    if (o?.kind !== 'freezeDevices' || o.animation === undefined || e.paralysis) return;
    const word = o.animation;
    if ((word & 15) === 15) return;
    const t = this.type(e),
      start = t.animStart[word & 7],
      index = (word >> 4) & 127,
      next = t.animFrames[start + index + 1];
    if (next === 255) o.animation = (word & 0xf80f) | 15;
    else if (next === 253) o.animation = word | 8;
    else o.animation = (word & 0xf80f) | (((next === 254 ? 0 : index + 1) & 127) << 4);
  },
  cleanupFreezeOrder(e, dying = false) {
    const o = e.order;
    if (o?.kind !== 'freezeDevices') return;
    if (!dying && (o.freezeState === 0x54 || o.freezeState === 0x55)) {
      const data = this.type(e).ability.data;
      this.earn(e.owner, data[0] | (data[1] << 8), 1);
      o.progress = 0;
    }
    o.freezeState = 0x53;
    delete o.animation;
  },
  // 0x4f2940 runs in the fast effect pass, before units move. A driving
  // unit (path status 3, movement phase 2..6) cannot trigger the device;
  // a stationary or turning non-ally can. A building removes it harmlessly.
  triggerFreezeDevice(m) {
    const u = this.entityAt(m.x, m.y),
      building = u && this.type(u).kind === 1,
      trigger =
        u && !building && !this.alliedEntities(m, u) && !(u.pathStatus === 3 && u.mv && u.mv !== 1);
    if (!building && !trigger && !this.mineCellRevealed(m.x, m.y)) return true;
    this.leaveMineSight(m);
    this.clearMineCell(m.x, m.y);
    if (!building) {
      this.spawnEffect(this.types.get(205).projectile.impact, m.x, m.y);
      // Native states 0x4b/0x4c belong to flags and civilian units.
      if (trigger && !(u.type >= 54 && u.type <= 62)) {
        this.setParalysis(u, this.researchInfo.get(107).value);
        if (u.type === 26 && u.active) this.deactivate(u);
        if (u.type === 50) this.provoke(u);
        this.sound(70, u);
      }
    }
    return false;
  },
  checkFreezeDevices() {
    // The original effect list inserts at its head.
    for (let i = (this.mines?.length ?? 0) - 1; i >= 0; i--)
      if (this.mines[i].freeze && !this.triggerFreezeDevice(this.mines[i])) this.mines.splice(i, 1);
  },
  leaveMineSight(m) {
    const radius = m.radar ?? (this.researchInfo.get(29).value & 255),
      duration = this.types.get(84).projectile.effectDelay;
    (this.reveals ??= []).push({ owner: m.owner, x: m.x, y: m.y, r: radius, ticks: duration });
  },
  // 0x4f1510: effect 0x54 shrinks its sight disc by one every payload
  // 0x169 slow ticks; radius zero (or 255) is removed on its next expiry. A falling ICBM's disc
  // holds until impact; an event's waits for its switch (state 0x9a), then expires next.
  tickFadingReveals() {
    this.reveals = (this.reveals ?? []).filter(r => {
      if (r.switch !== undefined) {
        if (!this.triggers.switches[r.switch]) return true;
        delete r.switch;
        r.ticks = 1;
      }
      if (r.ticks === undefined || r.icbm !== undefined || --r.ticks > 0) return true;
      r.ticks = this.types.get(84).projectile.effectDelay;
      if (r.r === 0 || r.r === 255) return false;
      r.r--;
      return true;
    });
  },
};
