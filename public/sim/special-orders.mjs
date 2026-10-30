// Targeted special orders (0x40b1a0 decisions, 0x40d140 setup): Domination 0x27 / 0x56 (state
// 0x35), Incubation 0x29 / 0x57 (0x37), Incendiary Missile 0x3a / 0x55 (0x38), Corrosive Gas
// 0x3b (0x4e) and Radioactive Cloud 0x4f / 0x58 (0x42). The unit walks into attack range, then
// its action runs; the automatic variants (0x55–0x58) first queue the interrupted order (0x4df110).
import { ORDER_ACTION, ORDER_MOVE, ORDER_END } from './unit-orders.mjs';

export const SPECIAL_ORDERS = new Set(['dominate', 'incubate', 'incendiary', 'corrosiveGas', 'radioactiveCloud']);
// 0x4e9920 / 0x4e9d80 / 0x4ea220 count player stat 5 (0x422480) per faction.
const HUMAN_UNITS = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 49, 50]),
  ROBOT_UNITS = new Set([25, 26, 27, 28, 29, 30, 31, 33, 34, 35]);

export const specialOrders = {
  // Humans stop at 150 units (0x95 <), robots at 100 besides Twisters.
  unitLimitReached(owner, faction) {
    const [set, max] = faction === 1 ? [ROBOT_UNITS, 100] : [HUMAN_UNITS, 150];
    return this.owned(owner).filter(u => set.has(u.type)).length >= max;
  },
  // An automatic cast replaces the order after serializing it (0x4df110), as Beam does.
  autoSpecialOrder(e, kind, target) {
    const saved = this.helping(e) ? { ...e, order: e.order.resume, goal: e.order.resume } : e;
    const pending = [...this.incineratorContinuation(saved).map(c => ({ ...c, syncOnly: true })), ...(e.pending ?? [])];
    this.cleanupOrder(e);
    e.pathInterrupted = false;
    e.movementCheckpoint = false;
    e.order = target.id
      ? { kind, targetId: target.id, ...this.occupiedCell(target) }
      : { kind, targetId: null, x: Math.round(target.x), y: Math.round(target.y) };
    this.pathTo(e, e.order);
    e.order.automatic = true;
    e.pending = pending;
  },
  // 0x41ce50 / 0x41d170 / 0x41b7e0 / 0x41c320 / 0x41bf40.
  specialOrderDecision(e) {
    const o = e.order,
      own = this.cellOf(e),
      min = this.type(e).minRange ?? 0,
      target = o.targetId ? this.entity(o.targetId) : null;
    if (o.kind === 'corrosiveGas' && !o.targetId) return own.x === o.x && own.y === o.y ? ORDER_ACTION : ORDER_MOVE;
    // Incendiary and Radioactive Cloud end once the meter is no longer full.
    if (['incendiary', 'radioactiveCloud'].includes(o.kind) && Math.floor(this.energy(e)) < this.energyMax(e)) return ORDER_END;
    if (o.targetId && !target) return ORDER_END;
    if (!target) {
      if (this.inRange(o, own, min)) return ORDER_END;
      return this.inRange(o, own, this.attackRange(e)) ? ORDER_ACTION : ORDER_MOVE;
    }
    if (o.kind === 'incendiary' && this.inRange(this.cellOf(target), own, min)) return ORDER_END;
    if (!this.orderTargetValid(e, target)) return ORDER_END;
    if (o.kind === 'dominate' && this.dominationLinked(e, target)) return ORDER_END;
    if (o.kind === 'incubate' && target.incubation) return ORDER_END;
    if (this.targetInReach(e, target)) return ORDER_ACTION;
    const at = this.cellOf(target);
    Object.assign(o, at);
    this.updateMoveGoal(e, at);
    return ORDER_MOVE;
  },
  specialOrderAction(e) {
    const o = e.order;
    if (!SPECIAL_ORDERS.has(o?.kind)) return;
    if (o.kind === 'dominate') return this.dominateAction(e);
    if (o.kind === 'incubate') return this.incubateAction(e);
    if (o.kind === 'corrosiveGas') return this.burstVampire(e);
    // 0x4e8f20 / 0x4eae60: fire once the meter is exactly full and the hull faces the cell
    // (or the target); the next decision ends the order.
    if (Math.floor(this.energy(e)) !== this.energyMax(e)) return;
    const target = o.targetId ? this.entity(o.targetId) : { x: o.x, y: o.y };
    if (!target || !this.aimed(e, target, this.type(e).weapons[0], false)) return;
    const at = { x: e.aimPoint.x, y: e.aimPoint.y };
    if (o.kind === 'incendiary') this.fireIncendiary(e, target);
    else this.fireRadioactiveCloud(e, at);
  },
  // A linked target ends the order, except a camouflaged Raider not allied to the Dominator
  // (0x500010), which can still be unmasked.
  dominationLinked(e, u) {
    return u.dominatedBy !== undefined && (!this.camouflaged(u) || this.alliedEntities(e, u));
  },
  // 0x4e9d80: refused at the unit limit of the target's faction; spent once aimed.
  dominateAction(e) {
    const u = this.entity(e.order.targetId);
    if (u && this.unitLimitReached(e.owner, this.type(u).faction)) {
      if (e.owner === this.player) this.notify('Vehicles limit was reached', 0x3a0);
      this.stopOrder(e);
      return;
    }
    if (!u || Math.floor(this.energy(e)) < this.energyMax(e) || this.dominationLinked(e, u)) {
      this.stopOrder(e);
      return;
    }
    if (!this.aimed(e, u, this.type(e).weapons[0], false)) return;
    this.applyDomination(e, u);
    this.stopOrder(e);
  },
  // 0x4ea220: refused at the human unit limit unless the target is already the caster's.
  incubateAction(e) {
    const t = this.entity(e.order.targetId);
    if (t && t.owner !== e.owner && this.unitLimitReached(e.owner, 0)) {
      if (e.owner === this.player) this.notify('Vehicles limit was reached', 0x3a0);
      this.stopOrder(e);
      return;
    }
    if (t && !t.incubation && Math.floor(this.energy(e)) >= this.incubationCost(e)) {
      if (!this.aimed(e, t, this.type(e).weapons[0], false)) return;
      this.applyIncubation(e, t);
    }
    this.stopOrder(e);
  },
};
