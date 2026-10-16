// Transporter Airstrike: order 0x1b, states 0x2b/0x2c.
import { ORDER_WAIT, ORDER_MOVE, ORDER_END } from './unit-orders.mjs';
import { projectileLine } from './projectile-flight.mjs';

const FULL = 100 * 65536;

export const airstrikes = {
  // 0x407860 validates against actual cells before 0x41d9b0 shifts the
  // flight destination two rows north of the requested impact cell.
  canAirstrike(e, at) {
    const c = this.occupiedCell(e);
    return (
      e.type === 8 &&
      !e.hologram &&
      this.researched(this.researchOwner(e), 34) &&
      (e.airstrikeCharge ?? 0) >= FULL &&
      !e.order?.dropped &&
      Math.max(Math.abs(c.x - Math.round(at.x)), Math.abs(c.y - Math.round(at.y))) >= 3
    );
  },
  airstrike(id, at, owner = this.player, queued = false) {
    const e = this.entity(id);
    if (
      !e ||
      e.owner !== owner ||
      e.type !== 8 ||
      (!((queued && e.order) || e.ordersEnabled === false) && !this.canAirstrike(e, at))
    )
      return 'Choose a charged Transporter and a target at least three cells away.';
    this.issue([id], 'airstrike', at, owner, false, queued);
    return true;
  },
  // 0x4db5e0 -> 0x4e7d30, before paralysis decay at 5 Hz.
  chargeAirstrike(e) {
    if (e.hologram || this.locked(e) || !this.researched(this.researchOwner(e), 34)) return;
    const d = this.type(e).ability.data,
      rate = (d[5] | (d[6] << 8) | (d[7] << 16) | (d[8] << 24)) >>> 0;
    if ((e.airstrikeCharge ?? 0) < FULL)
      e.airstrikeCharge = Math.min(
        FULL,
        (e.airstrikeCharge ?? 0) + Math.floor(((e.maint ?? 100) * rate) / 100),
      );
  },
  // 0x40c550: cancelling a partial strike spends a still-full charge.
  cleanupAirstrike(e) {
    if (e.order?.kind !== 'airstrike') return;
    if (e.order.dropped && e.airstrikeCharge === FULL) e.airstrikeCharge = 0;
    e.order.dropped = 0;
  },
  // 0x41b0a0: flag 0x80000 is set at movement start and each curve's
  // centre checkpoint. Decisions consume it, so repeated calls cannot drop
  // another bomb until movement advances through the next checkpoint.
  airstrikeDecision(e) {
    const o = e.order,
      c = this.cellOf(e),
      actual = this.occupiedCell(e),
      arrived = o.x === c.x && o.y === c.y;
    if (o.phase === 'return') return arrived ? ORDER_END : ORDER_MOVE;
    if (o.phase !== 'outbound') return ORDER_WAIT;
    const distance = Math.max(Math.abs(o.x - actual.x), Math.abs(o.y - actual.y));
    if ((o.dropped ?? 0) < 3 && distance < 3 - (o.dropped ?? 0) && e.movementCheckpoint)
      this.dropAirstrikeBomb(e);
    e.movementCheckpoint = false;
    if (arrived && e.pathStatus === 3) return ORDER_WAIT;
    if (e.pathInterrupted && distance <= 5) e.pathInterrupted = false;
    else if (!arrived) return ORDER_MOVE;
    const origin = o.origin;
    o.origin = { x: o.x, y: o.y };
    Object.assign(o, origin, { dropped: 0, phase: 'return' });
    e.airstrikeCharge = 0;
    this.pathTo(e, o);
    return ORDER_MOVE;
  },
  // 0x4e7c40 / 0x4d53d0: each bomb flies 48 pixels south from the
  // Transporter's extent point; its impact cell is two rows south of the
  // actual ground projection, clamped at the southern map edge.
  dropAirstrikeBomb(e) {
    const o = e.order,
      t = this.type(e),
      pt = this.types.get(72),
      c = this.occupiedCell(e),
      mx = Math.round(e.x * 48 + t.drawX + t.extentX),
      my = Math.round(e.y * 24 + t.drawY + t.extentY),
      shot = {
        type: 72,
        owner: e.owner,
        sourceId: e.id,
        targetId: null,
        attack: t.ability.data[3] | (t.ability.data[4] << 8),
        tx: c.x,
        ty: Math.min(c.y + 2, this.map.height - 2),
        mx,
        my,
        gx: mx,
        gy: my + 48,
        pixelX: mx + pt.drawX,
        pixelY: my + pt.drawY,
        dir: e.dir & 15,
        speed: pt.projectile.speed,
        travelled: 0,
        start: this.tickCount,
      };
    o.dropped = ((o.dropped ?? 0) + 1) & 255;
    if (o.dropped === 3) e.airstrikeCharge = 0;
    projectileLine(shot);
    this.advanceShot(shot, t.launchStep);
    this.projectiles.push(shot);
    const p = pt.projectile;
    if (p.sound !== -1) this.sound(p.sound + this.random(p.soundVariants), e);
  },
};
