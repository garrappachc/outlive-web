// Incinerator Beam: commands 0x52 / 0x59, state 0x45.
import { ORDER_ACTION, ORDER_MOVE, ORDER_END } from './unit-orders.mjs';

export const incinerator = {
  canIncineratorBeam(e, target) {
    return (
      e.type === 30 &&
      !e.hologram &&
      !!target &&
      this.researched(this.researchOwner(e), 119) &&
      Math.floor((e.energy ?? 0) / 65536) >= this.type(e).ability.max
    );
  },
  incineratorBeam(id, targetId, owner = this.player, queued = false) {
    const e = this.entity(id),
      target = this.byId(targetId);
    if (
      !e ||
      e.owner !== owner ||
      e.type !== 30 ||
      !target ||
      (!((queued && e.order) || e.ordersEnabled === false) && !this.canIncineratorBeam(e, target))
    )
      return 'Select a charged Incinerator with Incinerator Beam and a target.';
    this.issue([id], 'incineratorBeam', target, owner, false, queued);
    return true;
  },
  // 0x41d4a0 uses the reserved source cell and target footprint for reach,
  // but follows the target's reserved cell when still out of reach.
  incineratorDecision(e) {
    const target = this.entity(e.order.targetId);
    if (!this.orderTargetValid(e, target)) return ORDER_END;
    if (this.targetInReach(e, target)) return ORDER_ACTION;
    const at = this.cellOf(target);
    Object.assign(e.order, at);
    this.updateMoveGoal(e, at);
    return ORDER_MOVE;
  },
  // 0x4ec410 does not wait for the normal weapon cooldown. It waits for
  // primary-weapon aiming, attempts one allocation, then dispatches Stop.
  incineratorAction(e) {
    if (e.order?.kind !== 'incineratorBeam') return;
    const target = this.entity(e.order.targetId),
      weapon = this.type(e).weapons[0];
    if (!this.canIncineratorBeam(e, target)) {
      this.stopOrder(e);
      return;
    }
    if (!this.aimed(e, target, weapon, false)) return;
    if (
      this.launch(
        e,
        target,
        { ...weapon, projectile: 166, aimPart: 1 },
        this.wordAt(this.type(e), 0x269) & 65535,
      )
    ) {
      e.energy = 0;
      e.fired = { tick: this.tickCount, slot: 0 };
      e.cooldowns[0] = weapon.delayTicks;
    }
    this.stopOrder(e);
  },
  autoIncinerator(e) {
    if (
      this.locked(e) ||
      !this.castingState(e) ||
      !this.researched(this.researchOwner(e), 119) ||
      Math.floor((e.energy ?? 0) / 65536) < this.type(e).ability.max
    )
      return;
    const target = this.incineratorTarget(e);
    if (!target) return;
    const pending = [...this.incineratorContinuation(e), ...(e.pending ?? [])];
    this.cleanupOrder(e);
    e.pathInterrupted = false;
    e.movementCheckpoint = false;
    e.order = { kind: 'incineratorBeam', targetId: target.id, ...this.occupiedCell(target) };
    this.pathTo(e, e.order);
    e.pending = pending;
  },
  // 0x4df110 serializes commands; it does not retain a movement state snapshot.
  // Helpers/Hold queue no continuation. Harass restarts with command target=1.
  incineratorContinuation(e) {
    const o = e.order,
      result = [],
      command = (kind, at, extra = {}) => ({
        kind,
        x: at.x,
        y: at.y,
        routeFlags: 255,
        waitForIdle: true,
        ...extra,
      });
    if (o?.resume || o?.kind === 'hold') return result;
    if (!o || ['move', 'attackMove'].includes(o.kind)) {
      const kind = !o || o.kind === 'attackMove' ? 'attackMove' : 'move';
      result.push(command(kind, e.goal ?? this.cellOf(e)));
      result.push(...this.continueRouteCommands(e, kind, kind, [0, 1, 2]));
    } else if (o.kind === 'attack') {
      result.push(command('attack', o, { id: o.targetId }));
    } else if (o.kind === 'patrol') {
      result.push(command('attackMove', o));
      if ((o.routeFlags ?? 255) === 255) result.push(command('patrol', o.origin));
      else result.push(...this.continueRouteCommands(e, 'attackMove', 'patrol', [1, 1, 2]));
    } else if (o.kind === 'harass') {
      if (o.phase === 'engage') {
        if ((o.routeFlags ?? 255) === 255) result.push(command('move', o.origin));
        else
          result.push(
            ...this.continueRouteCommands(e, 'move', 'move', [0, 0, 0], o.routeFlags ^ 128),
          );
        result.push(command('harass', o, { routeFlags: o.routeFlags ?? 255, returnLeg: true }));
      } else if (o.phase === 'recover')
        result.push(
          command('harass', o.origin, {
            routeFlags: (o.routeFlags ?? 255) === 255 ? 255 : o.routeFlags ^ 128,
            returnLeg: true,
          }),
        );
    }
    return result;
  },
  // 0x4df420 expands the unvisited route points before its reflected/wrapped
  // continuation. A route command starts at an endpoint when later dispatched.
  continueRouteCommands(e, kind, repeatKind, behaviors, flags = e.order?.routeFlags ?? 255) {
    const o = { ...e.order, routeFlags: flags },
      route = this.orderRoute(e, o);
    if (!route) return [];
    const result = [],
      reverse = !!(flags & 128),
      behavior = behaviors[route.mode === 0 ? 0 : route.mode === 1 ? 1 : 2],
      end = reverse ? (behavior === 1 ? 1 : 0) : route.points.length - (behavior === 1 ? 2 : 1),
      first = reverse ? Math.min(o.routeIndex, route.points.length) - 1 : o.routeIndex + 1;
    for (let i = first; reverse ? i >= end : i <= end; i += reverse ? -1 : 1)
      result.push({ kind, ...route.points[i], routeFlags: 255, waitForIdle: true });
    if (behavior)
      result.push({
        kind: repeatKind,
        x: 0,
        y: 0,
        routeFlags: behavior === 1 ? flags ^ 128 : flags,
        waitForIdle: true,
      });
    return result;
  },
};
