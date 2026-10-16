// Electro Energy Steal: order 0x51, approach 0x43, attached 0x44.
import { ORDER_ACTION, ORDER_MOVE, ORDER_END } from './unit-orders.mjs';
import { HP_EFFICIENCY } from './rules.mjs';

const FACING = [14, 10, 2, 6]; // 0x55eb9c, indexed by the target quadrant.

export const energySteal = {
  canEnergySteal(e, b) {
    return (
      e.type === 27 &&
      !e.hologram &&
      this.researched(this.researchOwner(e), 112) &&
      b &&
      this.type(b).kind === 1 &&
      b.type !== 63 &&
      !(b.type > 256 && b.type < 384) &&
      !(e.order?.kind === 'energySteal' && e.order.targetId === b.id)
    );
  },
  energySteal(id, targetId, owner = this.player, queued = false) {
    const e = this.entity(id),
      b = this.entity(targetId);
    if (
      !e ||
      e.owner !== owner ||
      e.type !== 27 ||
      !b ||
      (!((queued && e.order) || e.ordersEnabled === false) && !this.canEnergySteal(e, b))
    )
      return 'Select an Electro with Energy Steal and a building.';
    this.issue([id], 'energySteal', b, owner, false, queued);
    return true;
  },
  // 0x418d40: invalid targets end either phase. Only approach chooses a
  // footprint work cell; an attached Electro stays on its action state.
  energyStealDecision(e) {
    const b = this.entity(e.order.targetId);
    if (!this.orderTargetValid(e, b) || this.isConstructionSite(b) || b.demolishing)
      return ORDER_END;
    if (e.plugged) return ORDER_ACTION;
    const c = this.occupiedCell(b),
      work = this.workCell(e, b.type, c.x, c.y, [2, 3, 4]);
    if (!work) return ORDER_END;
    if (work.arrived) return ORDER_ACTION;
    Object.assign(e.order, { x: work.x, y: work.y });
    this.updateMoveGoal(e, work);
    return ORDER_MOVE;
  },
  // 0x4eba40 runs at 15 Hz only after movement completes.
  energyStealArrival(e) {
    if (e.order?.kind !== 'energySteal' || e.plugged) return;
    const b = this.entity(e.order.targetId),
      c = this.occupiedCell(e),
      at = this.occupiedCell(b),
      facing = FACING[(c.x <= at.x ? 2 : 0) + (c.y <= at.y ? 1 : 0)];
    if (e.dir !== facing) {
      e.wantDir = facing;
      return;
    }
    e.plugged = b.id;
    b.leeches = ((b.leeches ?? 0) + 1) & 255;
    this.addLeechEffect(e, true);
    this.updateLeechDemand(b);
  },
  // The native effect 0xa4 persists until cleanup removes it; it uses the
  // source extent point and quadrant animation for both graphics parts.
  addLeechEffect(e, sound = false) {
    const t = this.type(e),
      fx = this.types.get(164),
      anim = e.dir >> 2,
      start = fx.animStart[anim];
    let length = 0;
    while (fx.animFrames[start + length] < 0xfd) length++;
    const at = {
      x: e.x + (t.drawX + t.extentX) / 48 - 0.5,
      y: e.y + (t.drawY + t.extentY) / 24 - 0.5,
    };
    e.leechStart ??= this.tickCount;
    this.effects.push({
      type: 164,
      ...at,
      anim,
      start: e.leechStart,
      end: Infinity,
      loop: fx.animFrames[start + length] === 0xfe,
      leechSource: e.id,
    });
    if (sound && fx.projectile.sound !== -1)
      this.sound(fx.projectile.sound + this.random(fx.projectile.soundVariants), e);
  },
  // 0x40c550 removes the effect and decrements the target's leech count.
  // Native grid demand catches up on the building's next slow tick.
  unplug(e) {
    if (!e.plugged) return;
    const b = this.byId(e.plugged);
    if (b) b.leeches = ((b.leeches ?? 1) - 1) & 255;
    this.effects = this.effects.filter(fx => fx.leechSource !== e.id);
    delete e.plugged;
    delete e.leechStart;
  },
  // 0x4e06b0 changes this building's existing grid demand immediately.
  updateLeechDemand(b) {
    if (b.hp <= 0 || this.isConstructionSite(b) || b.demolishing) return;
    const G = this.grids(),
      g = G.of[b.id];
    if (!g) return;
    const demand = this.demandOf(b),
      delta = demand - G.dem[b.id];
    if (!delta) return;
    G.demand[g] += delta;
    G.dem[b.id] = demand;
    if (g < 0xf0) this.players[this.researchOwner(b)].demand += delta;
    else this.players[b.owner].demand = G.demand[g]; // Robot HUD reads its wireless grid total.
    for (const e of this.entities) if (G.of[e.id] === g) this.refreshGridPower(e);
  },
  // 0x4ebb40: the building's received power is capped by its HP efficiency.
  // Stealing adds demand even without Nova; only Nova unlocks the energy gain.
  energyStealTick(e) {
    if (!e.plugged) return;
    const b = this.byId(e.plugged);
    if (!b) return;
    if (this.researched(this.researchOwner(e), 113)) {
      const G = this.grids(),
        g = G.of[b.id],
        demand = g ? G.dem[b.id] : 0,
        received =
          g && G.demand[g] > 0 ? Math.trunc(Math.imul(demand, G.supply[g]) / G.demand[g]) : 0,
        max = this.type(e).ability.max * 65536,
        ratio = demand ? Math.trunc((received << 8) / demand) : 256,
        efficiency =
          ratio < 64
            ? 64
            : Math.min(ratio, HP_EFFICIENCY[Math.floor((Math.max(0, b.hp) * 4) / b.maxHp)]),
        gain = Math.imul(this.wordAt(this.type(e), 0x26e), efficiency) >>> 8;
      if (Math.floor((e.energy ?? 0) / 65536) < this.type(e).ability.max)
        e.energy = Math.min(max, (e.energy ?? 0) + gain);
    }
    b.hit = true;
    if (
      b.owner !== e.owner &&
      this.relation(b.owner, e.owner) !== 2 &&
      this.relation(b.owner, this.player) === 2
    ) {
      this.ping(b.x, b.y, false, b.id);
      const own = b.owner === this.player,
        key = own ? 'baseAlertAt' : 'alliedBaseAlertAt';
      if (this.tickCount >= (this[key] ?? 0)) {
        this.notify(own ? 'Base under attack' : 'Allied Base under attack');
        this.sound(own ? 439 : 441);
        this[key] = this.tickCount + 300;
      }
    }
  },
};
