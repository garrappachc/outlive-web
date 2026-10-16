// User route lists, separate from the pathfinder's temporary waypoints.
// 0x43bb00–0x43bca0: twelve lists per player, 99 byte-coordinate points,
// mode byte and three-bit generation. Clearing the last point invalidates orders.
export const routes = {
  routeList(owner, slot) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= 12) return null;
    return (((this.routes ??= [])[owner] ??= [])[slot] ??= { points: [], mode: 0, generation: 0 });
  },
  appendRoutePoint(slot, x, y, owner = this.player) {
    const route = this.routeList(owner, slot);
    if (!route || route.points.length >= 99) return false;
    route.points.push({ x: x & 255, y: y & 255 });
    return true;
  },
  removeRoutePoint(slot, owner = this.player) {
    const route = this.routeList(owner, slot);
    if (!route?.points.length) return;
    route.points.pop();
    if (!route.points.length) route.generation = (route.generation + 1) & 7;
  },
  clearRoute(slot, owner = this.player) {
    const route = this.routeList(owner, slot);
    if (!route?.points.length) return;
    route.points = [];
    route.generation = (route.generation + 1) & 7;
  },
  setRouteMode(slot, mode, owner = this.player) {
    const route = this.routeList(owner, slot);
    if (route) route.mode = mode & 255;
  },
  // 0x4debe0: the generation is captured by the command, not followed by reference.
  orderRoute(e, order = e.order) {
    const flags = order?.routeFlags ?? 255,
      route = this.routes?.[e.owner]?.[flags & 15];
    return flags !== 255 && route?.points.length && route.generation === ((flags >> 4) & 7)
      ? route
      : null;
  },
  // 0x4dec50 mutates the incoming command's destination and the unit's route index.
  startRoute(e, order) {
    if ((order.routeFlags ?? 255) === 255) return true;
    const route = this.orderRoute(e, order);
    if (!route) return false;
    order.routeIndex = order.routeFlags & 128 ? route.points.length - 1 : 0;
    Object.assign(order, route.points[order.routeIndex]);
    return true;
  },
  issueRoute(ids, kind, slot, reverse = false, owner = this.player, queued = false) {
    if (!['move', 'attackMove', 'patrol', 'harass', 'rally'].includes(kind)) return 0;
    const route = this.routeList(owner, slot);
    if (!route?.points.length) return 0;
    return this.issue(
      ids,
      kind,
      {
        x: 0,
        y: 0, // 0x454xxx endpoint commands carry zero coordinates until dispatch.
        routeFlags: slot | (route.generation << 4) | (reverse ? 128 : 0),
      },
      owner,
      false,
      queued,
    );
  },
  // 0x4dee00: behavior 0 ends, 1 reflects, 2 wraps. The order supplies one
  // behavior for each route mode. An identical next point still updates index
  // and direction, but returns zero without resetting pathfinder waypoints.
  advanceRoute(e, behaviors) {
    const o = e.order;
    if ((o.routeFlags ?? 255) === 255) return false;
    const route = this.orderRoute(e);
    if (!route) {
      o.routeFlags = 255;
      return false;
    }
    const count = route.points.length,
      reverse = !!(o.routeFlags & 128),
      behavior = behaviors[route.mode === 0 ? 0 : route.mode === 1 ? 1 : 2];
    let index = o.routeIndex + (reverse ? -1 : 1);
    if (behavior === 0) {
      if (reverse ? index < 0 : index >= count) {
        o.routeFlags = 255;
        return false;
      }
      if (reverse && index >= count) index = count - 1;
    } else if (behavior === 1) {
      if (reverse ? index < 0 : index >= count) {
        index = reverse ? 1 : count - 2;
        o.routeFlags ^= 128;
      }
      index = reverse ? Math.min(index, count - 1) : Math.max(index, 0);
    } else if (behavior === 2) {
      if (reverse ? index < 0 : index >= count) index = reverse ? count - 1 : 0;
      if (reverse && index >= count) index = count - 1;
    }
    o.routeIndex = index;
    const point = route.points[index];
    if (o.x === point.x && o.y === point.y) return false;
    Object.assign(o, point);
    this.updateMoveGoal(e, point);
    return true;
  },
};
