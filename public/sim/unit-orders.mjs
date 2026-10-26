// The movement/order boundary: 0x40b1a0, called by 0x405700 and by 0x4c7930
// after turning, on entering a cell, and after reaching its centre. Search waypoints
// belong to an order destination; they cannot survive a change to that destination.
// 0x405700 consumes all four values. Curves (0x4c7930) only continue for MOVE;
// END must be handled by the outer dispatcher, never while crossing a cell.
import { SPECIAL_ORDERS } from './special-orders.mjs';

export const ORDER_ACTION = 0,
  ORDER_WAIT = 1,
  ORDER_MOVE = 2,
  ORDER_END = 3;

export const unitOrders = {
  // 0x40c550 precedes replacement commands and the lethal-damage order 4.
  cleanupOrder(e, dying = false) {
    this.cleanupWorkerOrder(e);
    this.cleanupTransportOrder(e);
    this.cleanupMineOrder(e, dying);
    this.cleanupFreezeOrder(e, dying);
    this.cleanupAirstrike(e);
    this.unplug(e);
  },
  targetInReach(e, target, from = this.cellOf(e)) {
    return this.reaches(
      target,
      this.occupiedCell(target),
      from.x,
      from.y,
      this.attackRange(e),
      this.type(e).minRange ?? 0,
    );
  },
  updateMoveGoal(e, cell) {
    const x = Math.round(cell.x),
      y = Math.round(cell.y);
    if (e.goal?.x === x && e.goal?.y === y) return;
    e.goal = { x, y };
    e.waypoints = [];
    e.lineFresh = true;
    e.path = [e.next ? { ...e.next } : { x, y }];
  },
  // Order 6 restores its saved order (0x405700); Scatter restores the queued order
  // (0x4df110). Reinstall its destination as well, not just the order object.
  resumeOrder(e) {
    this.cleanupOrder(e);
    e.helpOrigin ??= e.order?.helpOrigin;
    e.order = e.order?.resume ?? null;
    e.waypoints = [];
    e.lineFresh = true;
    e.path = [];
    e.goal = null;
    if (e.order && Number.isFinite(e.order.x) && Number.isFinite(e.order.y))
      this.updateMoveGoal(e, e.order);
    else if (!e.order) this.stopOrder(e);
  },
  // 0x405700 END / handleOrder(1): Stop keeps the reserved cell as its
  // destination. An active curve must finish through 0x4060a0 on a later tick.
  stopOrder(e, hold = false) {
    this.cleanupOrder(e);
    e.movementCheckpoint = false;
    e.pathInterrupted = false;
    e.order = hold ? { kind: 'hold' } : null;
    this.pathTo(e, this.cellOf(e));
  },
  // 0x405fd0 runs after every outer dispatch. The help origin outlives order 6:
  // retain it while returning nearby, clear it on arrival or after leaving its
  // helpRadius+1 disc. Repeated calls must not move the leash origin forward.
  finishOrderDispatch(e) {
    const origin = e.helpOrigin ?? e.order?.helpOrigin;
    if (!origin || (!origin.x && !origin.y) || (e.order?.kind === 'attack' && e.order.resume))
      return;
    const reserved = this.cellOf(e),
      actual = this.occupiedCell(e),
      simple =
        !e.order || ['move', 'attackMove', 'stand'].includes(e.order.kind) || e.order.fleeComplete;
    if (
      (origin.x !== reserved.x || origin.y !== reserved.y) &&
      this.inRange(origin, actual, this.helpRadius(e) + 1) &&
      !(simple && e.pathStatus === 0 && e.goal?.x === actual.x && e.goal?.y === actual.y)
    )
      return;
    delete e.helpOrigin;
    if (e.order) delete e.order.helpOrigin;
  },
  movementDecision(e) {
    return this.orderDecision(e) === ORDER_MOVE;
  },
  // 0x40b1a0. ACTION invokes the current state's action, WAIT runs stationary
  // acquisition, MOVE advances movement, END restores help or dispatches Stop.
  orderDecision(e) {
    const order = e.order;
    if (e.paralysis) return ORDER_WAIT;
    if (order?.kind === 'stand') this.updateMoveGoal(e, order);
    if (order?.kind === 'attack') return this.attackDecision(e);
    if (!order || ['move', 'attackMove', 'stand', 'flee', 'hold'].includes(order.kind)) {
      if (!order && !e.path.length) return ORDER_WAIT;
      if (order?.kind === 'hold') return ORDER_WAIT;
      if (!this.destinationReached(e)) return ORDER_MOVE;
      if (order && this.advanceRoute(e, [0, 1, 2])) return ORDER_MOVE;
      if (order && (order.routeFlags ?? 255) === 255) {
        Object.assign(order, this.cellOf(e));
        this.updateMoveGoal(e, order);
        if (order.kind === 'flee') order.fleeComplete = true;
      }
      return ORDER_WAIT;
    }
    if (order.kind === 'retreat') {
      if ((e.options?.point ?? e.retreatPoint)?.routeFlags === 254) return ORDER_END;
      if (!this.destinationReached(e)) return ORDER_MOVE;
      return this.advanceRoute(e, [0, 0, 0]) ? ORDER_MOVE : ORDER_END;
    }
    if (order.kind === 'escort') {
      const target = this.entity(order.targetId);
      if (!this.orderTargetValid(e, target)) return ORDER_END;
      if (this.inRange(this.cellOf(e), this.cellOf(target), 4)) return ORDER_WAIT;
      Object.assign(order, this.cellOf(target));
      this.updateMoveGoal(e, order);
      if (!e.path.length) e.path = [{ ...e.goal }];
      return ORDER_MOVE;
    }
    if (order.kind === 'repairUnit' || order.kind === 'recycle') {
      const facility = this.entity(order.targetId);
      if (
        !this.orderTargetValid(e, facility) ||
        this.isConstructionSite(facility) ||
        facility.demolishing
      )
        return ORDER_END;
      const work = this.workCell(e, facility.type, facility.x, facility.y, [2, 3, 4], true);
      if (!work) return ORDER_END;
      if (work.arrived) return ORDER_ACTION;
      Object.assign(order, { x: work.x, y: work.y });
      this.updateMoveGoal(e, work);
      if (!e.path.length) e.path = [{ ...e.goal }];
      return ORDER_MOVE;
    }
    if (order.kind === 'patrol') return this.patrolOrderDecision(e);
    if (order.kind === 'harass') return this.harassOrderDecision(e);
    if (order.kind === 'explore') return this.exploreDecision(e) ? ORDER_MOVE : ORDER_WAIT;
    if (order.kind === 'construct') return this.constructionDecision(e);
    if (['build', 'repair', 'demolish'].includes(order.kind)) return this.builderOrderDecision(e);
    if (order.kind === 'gather') return this.gatherOrderDecision(e);
    if (order.kind === 'layMine') return this.mineOrderDecision(e);
    if (order.kind === 'freezeDevices') return this.freezeDecision(e);
    if (order.kind === 'airstrike') return this.airstrikeDecision(e);
    if (order.kind === 'incineratorBeam') return this.incineratorDecision(e);
    if (order.kind === 'energySteal') return this.energyStealDecision(e);
    if (SPECIAL_ORDERS.has(order.kind)) return this.specialOrderDecision(e);
    if (order.kind === 'board' || order.kind === 'pickup') return this.transportOrderDecision(e);
    if (order.kind === 'unload') return this.unloadOrderDecision(e);
    // These action state machines still live in their worker/ability modules.
    const moves =
      order.kind === 'plantBomb' ? this.bombDecision(e) : this.specialMovementDecision(e);
    return moves ? ORDER_MOVE : e.order !== order ? ORDER_WAIT : ORDER_ACTION;
  },
  orderTargetValid(e, target) {
    return (
      !!target &&
      target.hp > 0 &&
      !target.carriedBy &&
      target.teleportTicks === undefined &&
      !this.hidden(target, e.owner)
    );
  },
  attackDecision(e) {
    const order = e.order,
      target = this.byId(order.targetId);
    if (order.resume) {
      if (
        !target ||
        !this.helpInReach(e, target) ||
        e.abState === 0x1c ||
        (e.type === 10 && e.active) ||
        this.disguised(e, -1)
      )
        return ORDER_END;
      const ownActual = this.occupiedCell(e),
        targetActual = this.occupiedCell(target);
      if (ownActual.x === targetActual.x && ownActual.y === targetActual.y) return ORDER_END;
      if (!this.orderTargetValid(e, target) || !this.hostile(e, target)) {
        const replacement = e.pathStatus === 3 ? this.moveTarget(e) : this.listTarget(e);
        if (!replacement) return ORDER_END;
        order.targetId = replacement.id;
        return ORDER_WAIT;
      }
      const moving = e.pathStatus === 3,
        pick = moving
          ? e.autoTarget || (this.targetInReach(e, target) ? target : null)
          : this.listTarget(e);
      if (
        pick &&
        (!this.armedAgainst(target, e) ||
          this.armedAgainst(pick, e) ||
          (!moving && this.targetInReach(e, target)))
      )
        return ORDER_WAIT;
    } else {
      if (!this.orderTargetValid(e, target) || (target.type === 255 && target.richness === 25))
        return ORDER_END;
      if (this.targetInReach(e, target)) return ORDER_ACTION;
      if ([18, 42, 43].includes(e.type)) return ORDER_END;
    }
    const own = this.cellOf(e),
      at = this.cellOf(target),
      min = this.type(e).minRange ?? 0;
    if (this.inRange(own, at, min)) {
      this.flee(e);
      return ORDER_WAIT;
    }
    Object.assign(order, at);
    this.updateMoveGoal(e, at);
    if (!e.path.length) e.path = [{ ...e.goal }];
    return ORDER_MOVE;
  },
  // 0x418210 / 0x417eb0. Solid cells validate the site, independently of the
  // work-cell search. A temporary occupant makes an arrived worker wait. Only
  // invalid terrain / excluded cells end the order. Morphers enter the centre
  // of ordinary buildings; mining Morphers and Builders use work cells.
  constructionDecision(e) {
    const order = e.order,
      { type, x, y } = order,
      robot = e.type === 25,
      mining = robot ? type === 40 || type === 41 : type === 16 || type === 17,
      own = this.cellOf(e),
      started = this.entityAt(x, y);
    if (
      !robot &&
      started?.type === type &&
      started.owner === e.owner &&
      this.occupiedCell(started).x === x &&
      this.occupiedCell(started).y === y
    ) {
      e.order = { kind: 'build', type, targetId: started.id, workSite: { x, y } };
      this.pathTo(e, { x, y });
      return ORDER_WAIT;
    }
    const mask = this.types.get(type).footprintMask;
    let blocked = false,
      selfOnFootprint = false,
      free = null,
      held = null;
    for (let r = 0; r < 8; r++)
      for (let c = 0; c < 6; c++) {
        const value = mask[c * 8 + r],
          cx = x + c - 3,
          cy = y + r - 4,
          i = cy * this.map.width + cx,
          occupant = this.entityAt(cx, cy),
          reserved = this.edge(cx, cy) || !!this.obstacles[i] || this.unitCells.has(i),
          rough = this.rough(cx, cy);
        if (value === 1) {
          if (mining) {
            if (robot ? occupant && occupant.type !== 255 : occupant?.type !== 255) blocked = true;
          } else {
            if (rough || this.constructionExclusions[i]) return ORDER_END;
            if (robot) {
              if (
                (reserved && (cx !== own.x || cy !== own.y)) ||
                (occupant && occupant.id !== e.id)
              )
                blocked = true;
            } else {
              if (reserved || occupant) blocked = true;
              if (occupant?.id === e.id) selfOnFootprint = true;
            }
          }
        } else if (value >= 2 && value <= 4 && (robot || !rough)) {
          const d = Math.abs(cx - own.x) + Math.abs(cy - own.y),
            cell = { x: cx, y: cy, d };
          if (reserved || (robot && rough)) {
            if (!held || d < held.d) held = cell;
          } else if (!free || d < free.d) free = cell;
        }
      }
    if (robot && !mining) {
      if (own.x !== x || own.y !== y) return ORDER_MOVE;
    } else if (held?.d !== 0) {
      if (!free && !held) return ORDER_END;
      if (!robot && !free && selfOnFootprint) {
        this.flee(e);
        return ORDER_WAIT;
      }
      this.updateMoveGoal(e, free ?? held);
      if (!e.path.length) e.path = [{ ...e.goal }];
      return ORDER_MOVE;
    }
    if (!blocked) return ORDER_ACTION;
    this.aiEvent(e.owner, robot ? 9 : 5, type, x, y);
    return ORDER_WAIT;
  },
  // 0x418670 (order 0x0b: assist construction/repair) and 0x418a20
  // (order 0x0c: Builder demolition). +0xa0/+0xa1 retain the site's coordinates;
  // +0x4e/+0x4f are the current work-cell destination. Docked workers only
  // validate their target; they do not search for a new entrance every tick.
  builderOrderDecision(e) {
    const order = e.order,
      target = this.byId(order.targetId);
    if (!this.orderTargetValid(e, target)) return ORDER_END;
    if (order.constructing)
      return this.isConstructionSite(target) && !target.demolishing ? ORDER_ACTION : ORDER_END;
    if (order.kind !== 'demolish' && (target.hp === target.maxHp || target.demolishing))
      return ORDER_END;
    if (order.working) return ORDER_ACTION;
    const site = (order.workSite ??= this.occupiedCell(target)),
      cell = this.workCell(e, target.type, site.x, site.y, [2, 3, 4]);
    if (!cell) return ORDER_END;
    if (cell.arrived) return ORDER_ACTION;
    this.updateMoveGoal(e, cell);
    if (!e.path.length) e.path = [{ ...e.goal }];
    return ORDER_MOVE;
  },
  // 0x4e6790: search the original sight disc around the commanded cell. Scraps
  // take priority over either faction's extractor. Rank occupied footprint cells
  // by Manhattan distance from the worker's actual cell, preserving disc order.
  gatherSource(e, at) {
    const own = this.occupiedCell(e),
      extractorType = this.type(e).faction === 1 ? 40 : 16;
    let scraps = null,
      extractor = null,
      scrapDistance = 0xfffff,
      extractorDistance = 0xfffff;
    for (const [dx, dy] of this.discOffsets(this.type(e).sightRange)) {
      const x = at.x + dx,
        y = at.y + dy;
      if (this.edge(x, y)) continue;
      const target = this.entityAt(x, y);
      if (!target) continue;
      const distance = Math.abs(x - own.x) + Math.abs(y - own.y);
      if (target.type === 256 && distance < scrapDistance) {
        scraps = target;
        scrapDistance = distance;
      }
      if (
        target.type === extractorType &&
        target.owner === e.owner &&
        !this.isConstructionSite(target) &&
        !target.demolishing &&
        !target.paralysis &&
        distance < extractorDistance
      ) {
        extractor = target;
        extractorDistance = distance;
      }
    }
    return scraps ?? extractor;
  },
  // 0x4190c0 / 0x4195f0. Loading, searching for a depot, and unloading are
  // separate states; work-cell arrival permits the 15 Hz docking action only.
  gatherOrderDecision(e) {
    const order = e.order,
      sourceId = order.sourceId ?? order.targetId ?? 0,
      source = this.byId(sourceId),
      target = order.unloading ? this.byId(order.depotId) : source;
    const resetDock = () => {
      order.working = false;
      delete e.docked;
    };
    if (!order.unloading && e.cargo === this.type(e).cargo && sourceId) {
      order.unloading = true;
      order.depotId = 0;
      order.depotWait = 0;
      order.sourceId = sourceId;
      resetDock();
      return ORDER_WAIT;
    }
    if (order.unloading) {
      if (e.cargo === 0) {
        if (!sourceId) return ORDER_END;
        order.unloading = false;
        order.returning = false;
        order.targetId = sourceId;
        resetDock();
        if (source) this.updateMoveGoal(e, this.occupiedCell(source));
        return ORDER_WAIT;
      }
      if (!order.depotId) return ORDER_WAIT;
      if (
        !this.orderTargetValid(e, target) ||
        this.isConstructionSite(target) ||
        target.demolishing ||
        target.paralysis
      ) {
        order.depotId = 0;
        order.depotWait = 0;
        resetDock();
        return ORDER_WAIT;
      }
    } else {
      if (!sourceId) {
        const at = e.goal ?? order;
        if (!this.inRange(at, this.cellOf(e), this.type(e).sightRange)) return ORDER_MOVE;
        const found = this.gatherSource(e, at);
        resetDock();
        if (found) {
          order.targetId = order.sourceId = found.id;
          this.updateMoveGoal(e, this.occupiedCell(found));
        } else if (e.cargo) {
          order.unloading = true;
          order.depotId = 0;
          order.depotWait = 0;
        } else this.stopOrder(e);
        return ORDER_WAIT;
      }
      if (
        !this.orderTargetValid(e, source) ||
        this.isConstructionSite(source) ||
        source.demolishing
      ) {
        if (source) this.updateMoveGoal(e, this.occupiedCell(source));
        order.targetId = order.sourceId = 0;
        resetDock();
        return ORDER_WAIT;
      }
      order.sourceId = sourceId;
    }
    if (order.working) return ORDER_ACTION;
    const at = this.occupiedCell(target),
      cell = this.workCell(e, target.type, at.x, at.y, [3]);
    if (!cell) return ORDER_END;
    if (cell.arrived) return ORDER_ACTION;
    this.updateMoveGoal(e, cell);
    if (!e.path.length) e.path = [{ ...e.goal }];
    return ORDER_MOVE;
  },
  specialMovementDecision(e) {
    const order = e.order;
    if (!e.goal || !e.path.length) return false;
    const at = this.cellOf(e);
    if (at.x === e.goal.x && at.y === e.goal.y) return false;
    // 0x4ded30: an adjacent occupied destination completes simple movement orders.
    if (
      (!order || ['move', 'attackMove', 'flee', 'roam', 'stand'].includes(order.kind)) &&
      this.inRange(at, e.goal, 1) &&
      this.taken(e, e.goal.x, e.goal.y)
    ) {
      e.goal = { ...at };
      if (order) Object.assign(order, at);
      return false;
    }
    return true;
  },
  // 0x4ded30: reaching a simple destination also includes an occupied adjacent cell.
  destinationReached(e) {
    const at = this.cellOf(e),
      goal = e.goal;
    return (
      goal &&
      ((at.x === goal.x && at.y === goal.y) ||
        (this.inRange(at, goal, 1) &&
          (this.liveBlocked(this.layer(e), goal.x, goal.y) ||
            (this.airborne(e) && this.terrain[goal.y * this.map.width + goal.x] & 4))))
    );
  },
  swapOrderEnds(e) {
    const o = e.order,
      next = o.origin;
    o.origin = { x: o.x, y: o.y };
    Object.assign(o, next);
    this.pathTo(e, o);
  },
  // 0x41ac50: direct endpoints or a route list (all non-loop modes reflect).
  patrolOrderDecision(e) {
    if (e.order.routeFlags === 254) return ORDER_END;
    if ((e.order.routeFlags ?? 255) !== 255) {
      if (this.destinationReached(e) && !this.advanceRoute(e, [1, 1, 2])) {
        e.order.routeFlags = 254;
        return ORDER_END;
      }
      return ORDER_MOVE;
    }
    const at = this.cellOf(e),
      arrived = at.x === e.goal?.x && at.y === e.goal?.y;
    if (arrived && e.pathStatus === 3) return ORDER_WAIT;
    if (arrived || e.pathInterrupted) {
      e.pathInterrupted = false;
      this.swapOrderEnds(e);
    }
    return ORDER_MOVE;
  },
  // 0x41ad50: the action handler advances Harass phases only after movement ends.
  harassOrderDecision(e) {
    const phase = e.order.phase ?? 'advance';
    if (phase === 'engage' || phase === 'recover') return ORDER_WAIT;
    if (phase === 'advance' && e.autoTarget) return ORDER_ACTION;
    if (e.pathInterrupted) {
      e.pathInterrupted = false;
      return ORDER_ACTION;
    }
    if (!this.destinationReached(e)) return ORDER_MOVE;
    const flags = e.order.routeFlags ?? 255;
    if (flags !== 255 && !this.orderRoute(e)) return ORDER_END;
    if (this.advanceRoute(e, [0, 0, 0])) return ORDER_MOVE;
    e.order.routeFlags = flags;
    return ORDER_ACTION;
  },
  harassDecision(e) {
    return this.harassOrderDecision(e) === ORDER_MOVE;
  },
  // 0x4de950 runs only after the current movement finishes. The timer uses 5 Hz ticks.
  harassArrived(e) {
    const o = e.order;
    if (o?.kind !== 'harass' || this.stepping(e) || e.path.length) return false;
    if (!o.phase || o.phase === 'advance') {
      o.phase = 'engage';
      o.ticks = 10;
    } else if (o.phase === 'withdraw') {
      o.phase = 'recover';
      o.ticks = 50;
    } else return false;
    e.pathInterrupted = false;
    if (e.type === 10 && e.active) {
      this.deactivate(e);
      this.holdFire(e);
    }
    return true;
  },
  // 0x4dea80: leave the firing phase after a shot or ten ticks; at home wait
  // fifty ticks and for acquisition to clear before the next outward leg.
  harassSlowTick(e) {
    const o = e.order;
    if (!['engage', 'recover'].includes(o.phase)) return;
    if (o.ticks) o.ticks--;
    if (o.phase === 'engage') {
      if (!o.fired && o.ticks) return;
      o.phase = 'withdraw';
    } else {
      if (o.ticks || this.listTarget(e)) return;
      o.phase = 'advance';
      o.fired = false;
      e.autoTarget = null;
    }
    if ((o.routeFlags ?? 255) === 255) this.swapOrderEnds(e);
    else {
      // 0x4dea80 reverses the route before advancing one finite step. Keep
      // its packed reference even when an endpoint has no further point.
      o.routeFlags ^= 128;
      if (!this.orderRoute(e)) {
        this.resumeOrder(e);
        return;
      }
      const flags = o.routeFlags;
      this.advanceRoute(e, [0, 0, 0]);
      o.routeFlags = flags;
    }
  },
  // 0x41b250: approach, vacate/plant, return. The bomb occupies the Explorer's
  // actual planting cell only after its ground occupant slot is empty.
  bombDecision(e) {
    const o = e.order,
      at = this.cellOf(e),
      occupied = this.occupiedCell(e);
    if (o.phase === 'return') {
      if (at.x === e.goal.x && at.y === e.goal.y) {
        this.resumeOrder(e);
        return false;
      }
      return true;
    }
    if (o.phase === 'vacate') {
      if (!this.entityAt(o.site.x, o.site.y)) {
        this.placeTimeBomb(e, o.site);
        o.phase = 'return';
        return true;
      }
      if (occupied.x === o.site.x && occupied.y === o.site.y) return true;
      const oldSite = o.site;
      o.origin = { ...e.goal };
      o.phase = 'approach';
      const target = this.entity(o.targetId);
      this.updateMoveGoal(e, target ? this.occupiedCell(target) : oldSite);
      return true;
    }
    const target = this.entity(o.targetId),
      valid =
        !o.targetId ||
        (target &&
          target.hp > 0 &&
          !target.carriedBy &&
          target.teleportTicks === undefined &&
          !this.hidden(target, e.owner)),
      reached = target
        ? [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ].some(([dx, dy]) => this.entityAt(at.x + dx, at.y + dy)?.id === target.id)
        : at.x === e.goal.x && at.y === e.goal.y;
    if (valid && reached) {
      if (e.pathStatus === 3) return false;
      let away = { ...o.origin };
      if (this.inRange(occupied, away, 1))
        away = {
          x: (away.x * 2 - occupied.x) & 255,
          y: (away.y * 2 - occupied.y) & 255,
        };
      o.site = occupied;
      o.phase = 'vacate';
      this.updateMoveGoal(e, away);
      return true;
    }
    if (!valid || (e.pathStatus === 2 && this.inRange(occupied, e.goal, 1))) {
      o.phase = 'return';
      this.updateMoveGoal(e, o.origin);
      return false;
    }
    return true;
  },
  // 0x420580: preserve the original's repeated use of the candidate quad
  // inside its neighbour loop, including the x-vs-height bound.
  explorationScore(e, qx, qy) {
    const q = this.know(e.owner).quads[qx * 32 + qy];
    if (q.flags & 1) return 0;
    let score = this.random(300);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        if (qx + dx >= 0 && qy + dy >= 0 && qx + dx < this.quadsW() && qx + dx < this.quadsH())
          score += 100 - 100 * (this.airborne(e) ? q.eDpsA : q.eDpsG);
    const home = this.players[e.owner],
      at = this.occupiedCell(e),
      baseDistance = Math.max(Math.abs((home.x >> 3) - qx), Math.abs((home.y >> 3) - qy)),
      distance = Math.max(Math.abs(at.x - qx * 8 - 4), Math.abs(at.y - qy * 8 - 4));
    return score + (this.quadsW() - baseDistance) * 300 + (this.map.width - distance) * 10;
  },
  // 0x41aec0: search reachable quads for up to 24 unit-cost steps, score
  // unexplored destinations, then 0x4caf80 picks a reached cell in that quad.
  exploreDecision(e) {
    const at = this.cellOf(e);
    if (!e.goal || (at.x === e.goal.x && at.y === e.goal.y) || e.pathStatus === 2) {
      if (!this.pathSearch(e, 3, 0, 0, -24)) return e.pathStatus === 2;
      let qx = this.random(this.quadsW()),
        qy = this.random(this.quadsH()),
        best = 0;
      const P = this.pf();
      for (let x = 0; x < this.quadsW(); x++)
        for (let y = 0; y < this.quadsH(); y++) {
          if (!P.quads[x * 32 + y]) continue;
          const score = this.explorationScore(e, x, y);
          if (score > best) {
            best = score;
            qx = x;
            qy = y;
          }
        }
      let cell;
      if (this.airborne(e)) cell = { x: qx * 8 + this.random(8), y: qy * 8 + this.random(8) };
      else {
        const reached = [];
        for (let x = qx * 8; x < qx * 8 + 8; x++)
          for (let y = qy * 8; y < qy * 8 + 8; y++)
            if (P.dist[x * 256 + y] !== 0xffff) reached.push({ x, y });
        cell = reached[this.random(reached.length)] ?? { x: qx * 8 + 4, y: qy * 8 + 4 };
      }
      Object.assign(e.order, cell);
      this.updateMoveGoal(e, cell);
    }
    if (!e.path.length) e.path = [{ ...e.goal }];
    return true;
  },
};
