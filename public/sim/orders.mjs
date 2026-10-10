// Building actions (Demolish, Self-Repair, Recycle Facility service) and the extra unit orders
// (Scatter, Retreat, Escort, Harass, Explore). Rates follow repair 0x4e20d0: maxHP / build ticks
// per 5 Hz tick, credits in proportion to the HP.
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS, distance } from './rules.mjs';

export const RECYCLE_FACILITY = 45;

export const orders = {
  hpStep(e) {
    return Math.max(1, Math.floor(e.maxHp / this.buildTicks(e)));
  },
  // Demolish: the building loses HP at the repair rate and returns its cost in proportion.
  demolish(id, owner = this.player) {
    const b = this.entity(id);
    if (!b || b.owner !== owner || !BUILDINGS.has(b.type)) return 'Select a building.';
    b.demolishing = true;
    return true;
  },
  // Self-Repair (robot buildings, 0x4db5e0 → 0x4e20d0 on itself).
  toggleSelfRepair(id, owner = this.player) {
    const b = this.entity(id);
    if (!b || b.owner !== owner || !BUILDINGS.has(b.type) || this.type(b).faction !== 1) return;
    b.selfRepair = !b.selfRepair;
  },
  // 5 Hz building upkeep for the actions above.
  serviceBuilding(b, p) {
    if (b.demolishing) {
      const loss = Math.min(b.hp, this.hpStep(b));
      b.hp -= loss;
      this.refund(b, p, loss);
      if (b.hp <= 0) {
        b.sold = true;
        this.refreshObstacles();
      }
      return;
    }
    if (b.selfRepair && b.hp < b.maxHp) this.restore(b, p);
    if (b.type === RECYCLE_FACILITY) this.serviceVisitors(b, p);
  },
  // Credits for lost HP, keeping the fraction for the next tick.
  refund(e, p, loss) {
    const total = (e.refundCarry ?? 0) + (this.type(e).cost * loss) / e.maxHp,
      whole = Math.floor(total);
    p.credits += whole;
    e.refundCarry = total - whole;
  },
  // Restores HP at the repair rate for credits ∝ HP (stalls without credits).
  restore(e, p, speed = 1, price = 1) {
    const gain = Math.min(e.maxHp - e.hp, Math.floor(this.hpStep(e) * speed)),
      cost = Math.floor((this.type(e).cost * gain * price) / e.maxHp);
    if (cost > p.credits) return;
    p.credits -= cost;
    e.hp += gain;
  },
  // Units sent to a Recycle Facility are repaired (robots) or recycled for credits.
  sendToFacility(unitIds, facilityId, kind, owner = this.player) {
    const f = this.entity(facilityId);
    if (!f || f.owner !== owner || f.type !== RECYCLE_FACILITY) return 'Select a Recycle Facility.';
    let n = 0;
    for (const id of unitIds) {
      const u = this.entity(id);
      if (!u || u.owner !== owner || BUILDINGS.has(u.type)) continue;
      u.order = { kind, targetId: f.id, x: f.x, y: f.y };
      this.pathTo(u, f);
      n++;
    }
    return n ? true : 'Choose a unit.';
  },
  serviceVisitors(f, p) {
    for (const u of this.entities) {
      if (u.hp <= 0 || u.order?.targetId !== f.id || distance(u, f) > 3) continue;
      if (u.order.kind === 'recycle') {
        const loss = Math.min(u.hp, this.hpStep(u));
        u.hp -= loss;
        this.refund(u, p, loss);
        if (u.hp <= 0) u.sold = true;
      } else if (u.order.kind === 'repairUnit') {
        // Faster Repair (122) shortens the time by value / 16, Cheaper Repair (121) costs value
        // 8 instead of the Recycle Facility's 12 (0x4ee180).
        if (u.hp >= u.maxHp) u.order = null;
        else {
          const faster = this.researchInfo && this.researched(f.owner, 122) ? 16 / this.researchInfo.get(122).value : 1,
            cheaper = this.researchInfo && this.researched(f.owner, 121) ? this.researchInfo.get(121).value / 12 : 1;
          this.restore(u, p, faster, cheaper);
        }
      }
    }
  },
  // Unit orders (HOT 22–26).
  scatter(ids, owner = this.player) {
    for (const id of ids) {
      const u = this.entity(id);
      if (!u || u.owner !== owner || BUILDINGS.has(u.type)) continue;
      const dx = this.random(7) - 3,
        dy = this.random(7) - 3;
      this.issue([id], 'move', { x: u.x + dx, y: u.y + dy }, owner);
    }
  },
  // Retreat goes to the retreat point (Advanced Options) or the main base.
  retreat(ids, owner = this.player) {
    const p = this.players[owner],
      home = p.retreatPoint ?? this.owned(owner).find(e => BUILDINGS.has(e.type)) ?? p;
    this.issue(ids, 'move', { x: home.x, y: home.y }, owner);
  },
  // Called from the 5 Hz update for units with an ongoing escort, harass or explore order.
  followOrder(e) {
    const o = e.order;
    if (o.kind === 'escort') {
      const leader = this.entity(o.targetId);
      if (!leader) return (e.order = null);
      if (distance(e, leader) > 2.5 && !e.path.length) this.pathTo(e, leader);
    } else if (o.kind === 'harass') {
      if (e.path.length) return;
      const back = o.returning;
      o.returning = !back;
      this.pathTo(e, back ? { x: o.x, y: o.y } : o.origin);
    } else if (o.kind === 'explore') {
      if (e.path.length) return;
      const w = this.map.width,
        h = this.map.height;
      for (let k = 0; k < 20; k++) {
        const x = this.random(w),
          y = this.random(h);
        if (!this.explored[y * w + x] && !this.blocked(x, y)) return this.pathTo(e, { x, y });
      }
      e.order = null;
    }
  },
};
