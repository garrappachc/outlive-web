// Transporter and Twister cargo (native load check 0x40c550, capacity 0x4cc650).
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { clamp } from './rules.mjs';
import { ring } from './pathfinding.mjs';
import { ORDER_ACTION, ORDER_WAIT, ORDER_MOVE, ORDER_END } from './unit-orders.mjs';

// Carrier type → research adding its value to the capacity (Extra Load, Twister Load Increase).
export const CARRIERS = { 8: 32, 32: 109 };
// 0x55eb0c/0x55eb30, relative to the dock two rows south.
const DROP_CELLS = [[0, 0], [0, -1], [-1, 0], [1, 0], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];
const EJECT_CELLS = [[0, 2], [-1, 1], [0, 1], [1, 1], [-1, 2], [1, 2], [-1, 3], [0, 3], [1, 3]];

export const transport = {
  // Payload u16 0x265 (+ research value) of weight; at most payload byte 0x267 units.
  capacity(c) {
    const d = this.type(c).ability.data,
      bonus = this.researched(this.researchOwner(c), CARRIERS[c.type])
        ? (this.researchInfo?.get(CARRIERS[c.type])?.value ?? 0)
        : 0;
    return (d[0] + (d[1] << 8) + bonus) & 0xffff;
  },
  transportWeight(u) {
    const type = this.type(u);
    return type.kind === 0 ? type.weight : 3000;
  },
  cargoWeight(c) {
    return (c.passengers ?? []).reduce((w, id) => w + this.transportWeight(this.byId(id)), 0) & 0xffff;
  },
  transportHasRoom(c, u) {
    return (c.passengers?.length ?? 0) < this.type(c).ability.data[2] &&
      this.cargoWeight(c) + this.transportWeight(u) <= this.capacity(c);
  },
  canCarry(c, u) {
    return (
      CARRIERS[c.type] !== undefined &&
      !c.hologram && c.hp > 0 && u.hp > 0 &&
      u.owner === c.owner &&
      u !== c &&
      this.type(u).kind === 0 && !(u.type >= 54 && u.type <= 62) &&
      this.type(u).ground &&
      !u.carriedBy &&
      this.transportHasRoom(c, u)
    );
  },
  // Native orders 0x14/0x41: carrier approaches two rows north of the passenger.
  pickUp(carrierId, unitId, owner = this.player) {
    const c = this.entity(carrierId), u = this.entity(unitId);
    if (!c || c.owner !== owner || CARRIERS[c.type] === undefined) return 'Select a Transporter.';
    if (!u || !this.canCarry(c, u)) return 'Not enough room.';
    this.issue([c.id], 'pickup', u, owner);
    return true;
  },
  transportDock(e, offset) {
    const cell = this.cellOf(e);
    return { x: cell.x, y: clamp(cell.y + offset, 1, this.map.height - 2) };
  },
  // Orders 0x15/0x42: passenger approaches two rows SOUTH of the carrier.
  loadUnits(carrierId, unitIds, owner = this.player) {
    const c = this.entity(carrierId);
    if (!c || c.owner !== owner || CARRIERS[c.type] === undefined) return 'Select a Transporter.';
    let accepted = 0;
    for (const id of unitIds) {
      const u = this.entity(id);
      if (!u || !this.canCarry(c, u)) continue;
      this.issue([u.id], 'board', c, owner);
      accepted++;
    }
    return accepted ? true : 'Not enough room.';
  },
  // The reciprocal command is dispatched directly by the original decision;
  // it does not repeat the user-interface selection/capability checks.
  setTransportOrder(e, kind, target) {
    this.cleanupOrder(e);
    e.order = { kind, targetId: target.id, phase: 'approach' };
    this.pathTo(e, this.transportDock(target, kind === 'board' ? 2 : -2));
  },
  // 0x40c550: cancelling either approach cancels its matching partner. A
  // passenger cannot cancel a carrier already descending or ascending.
  cleanupTransportOrder(e) {
    const order = e.order;
    if (!['pickup', 'board'].includes(order?.kind)) return;
    const target = this.byId(order.targetId);
    if (!target) return;
    const matching = target.order?.targetId === e.id &&
      target.order.kind === (order.kind === 'pickup' ? 'board' : 'pickup');
    if (matching && (order.kind === 'pickup' || !target.order.phase || target.order.phase === 'approach')) {
      order.targetId = null;
      this.stopOrder(target);
    }
  },
  // 0x419a60/0x419e10 and 0x41a270/0x41a6e0. Evaluate the raw
  // rendezvous before clamping a new movement goal. At a map edge those are
  // distinct: an unreachable dock makes the unit WAIT, never start loading.
  transportOrderDecision(e) {
    const order = e.order,
      boarding = order.kind === 'board',
      transitioning = ['lower', 'rise'].includes(order.phase);
    if (!boarding && e.type === 8 && transitioning) return ORDER_ACTION;
    const target = this.byId(order.targetId);
    if (!this.orderTargetValid(e, target)) return ORDER_END;
    const c = boarding ? target : e, u = boarding ? e : target;
    if ((!boarding && u.owner !== c.owner) || !this.transportHasRoom(c, u)) return ORDER_END;
    if (!boarding && u.carriedBy) return ORDER_END;
    if (boarding && u.carriedBy) return ORDER_WAIT;
    if (boarding) {
      if (c.order?.kind !== 'pickup' && c.ordersEnabled !== false)
        this.setTransportOrder(c, 'pickup', u);
    } else if (this.inRange(this.cellOf(c), c.goal, this.sight(c)) &&
      (u.order?.kind !== 'board' || this.byId(u.order.targetId)?.type !== c.type)) {
      this.setTransportOrder(u, 'board', c);
    }
    const at = this.cellOf(e), other = this.cellOf(target),
      dock = { x: other.x, y: other.y + (boarding ? 2 : -2) },
      radius = c.type === 32 && this.researched(this.researchOwner(c), 110) ? 1 : 0;
    if (this.inRange(at, dock, radius)) return boarding ? ORDER_WAIT : ORDER_ACTION;
    this.updateMoveGoal(e, { x: dock.x, y: boarding ? Math.min(dock.y, this.map.height - 2) : Math.max(1, dock.y) });
    return at.x === e.goal.x && at.y === e.goal.y ? ORDER_WAIT : ORDER_MOVE;
  },
  // 0x41a140 / 0x41ab40: a selected passenger must still be aboard. All
  // passengers uses target zero; completion is checked after the rise finishes.
  unloadOrderDecision(c) {
    const order = c.order;
    if (c.type === 8 && ['lower', 'rise'].includes(order.phase)) return ORDER_ACTION;
    if (order.targetId ? !c.passengers?.includes(order.targetId) : !c.passengers?.length) return ORDER_END;
    const at = this.cellOf(c), dock = this.unloadDestination(c);
    if (at.x === dock.x && at.y === dock.y) return ORDER_ACTION;
    this.updateMoveGoal(c, dock);
    return ORDER_MOVE;
  },
  // Native 0x419a60 / 0x41a270 rendezvous, followed by 0x4e6bf0 / 0x4e7460.
  // Called only for ACTION after movement stops, at 15 Hz.
  transportTick(c) {
    const order = c.order;
    if (order?.kind === 'unload') {
      if (c.type === 32) {
        this.dropPassengers(c);
        return true;
      }
      if (order.phase === 'rise') {
        if (c.alt) c.alt = Math.max(0, c.alt - 4);
        else {
          c.ordersEnabled = true;
          order.phase = 'approach';
        }
        return true;
      }
      if (!order.phase || order.phase === 'approach' || order.phase === 'ready') {
        order.phase = 'lower';
        this.sound(56, this.cellOf(c)); // CONST 0x4a4, 0x4e6f10
        c.ordersEnabled = false;
        const at = this.occupiedCell(c);
        c.unloadDock = (at.y + 2) * this.map.width + at.x;
        this.syncUnitCells(c);
        return true;
      }
      if ((c.alt ?? 0) >= 24) {
        this.dropPassengers(c);
        order.phase = 'rise';
      } else c.alt = Math.min(24, (c.alt ?? 0) + 4);
      return true;
    }
    if (order?.kind !== 'pickup') return false;
    const u = this.entity(order.targetId);
    if (order.phase === 'rise') {
      if (c.alt) c.alt = Math.max(0, c.alt - 4);
      else { order.phase = 'approach'; c.ordersEnabled = true; }
      return true;
    }
    // 0x4e6bf0 keeps the descent/ascent state machine after a passenger is
    // lost or starts moving. The zero-altitude tick restores state 0x20;
    // only its next movement decision completes an empty pickup order.
    if (order.phase === 'lower') {
      if (!this.orderTargetValid(c, u) || u.pathStatus === 3) order.phase = 'rise';
      else if ((c.alt ?? 0) >= 24) {
        this.storePassenger(c, u);
        order.targetId = null;
        order.phase = 'rise';
      } else c.alt = Math.min(24, (c.alt ?? 0) + 4);
      return true;
    }
    if (this.orderTargetValid(c, u) && u.pathStatus !== 3) {
      if (c.type === 8) {
        order.phase = 'lower';
        this.sound(54, this.cellOf(c)); // CONST 0x4a0, 0x4e6bf0
        c.ordersEnabled = u.ordersEnabled = false;
      }
      else {
        order.phase = 'loaded';
        this.storePassenger(c, u);
        order.targetId = null;
      }
    }
    return true;
  },
  storePassenger(c, u) {
    if (c.type === 32) this.spawnEffect(0x77, u.x, u.y);
    this.cleanupOrder(u);
    u.helpOrigin = this.occupiedCell(u);
    (c.passengers ??= []).push(u.id);
    u.carriedBy = c.id;
    // 0x4df770 removes the unit; 0x4e6bf0/0x4e7460 then change its
    // cell coordinates only. Pixel coordinates stay at the boarding position.
    u.carriedCell = this.occupiedCell(c);
    u.ordersEnabled = false;
    u.order = null;
    u.path = [];
    u.pathStatus = 0;
    u.waypoints = [];
    u.goal = null;
    u.mv = 0;
    u.next = null;
    u.from = null;
    this.refreshUnitCells();
    this.syncTargeting(u);
    this.aiEvent(c.owner, 0xc, c.id, 0, 0);
  },
  // Orders 0x16/0x43: choose a landing dock before releasing one passenger per cycle.
  unloadAll(carrierId, owner = this.player) {
    const c = this.entity(carrierId);
    if (!c) return 'Select a Transporter.';
    const at = this.cellOf(c);
    return this.unloadAt(carrierId, { x: at.x, y: at.y + 2 }, owner);
  },
  // 0x40d140 orders 0x16/0x43: a ground click places the carrier two
  // rows north. A cargo-panel click uses the carrier's cell at dispatch time.
  unloadAt(carrierId, at, owner = this.player, queued = false) {
    const c = this.entity(carrierId);
    if (!c || c.owner !== owner || CARRIERS[c.type] === undefined) return 'Select a Transporter.';
    if (!c.passengers?.length) return 'Nothing to unload.';
    this.issue([c.id], 'unload', at, owner, false, queued);
    return true;
  },
  // 0x44d8d0 case 0x5f (HOT 165–170): clicking cargo while already
  // unloading appends a command, even without Shift.
  unloadPassenger(carrierId, unitId, owner = this.player) {
    const c = this.entity(carrierId), u = this.entity(unitId);
    if (!c || c.owner !== owner || !u || !c.passengers?.includes(unitId)) return 'Choose a passenger.';
    this.issue([c.id], 'unload', u, owner, false, c.order?.kind === 'unload');
    return true;
  },
  // 0x41a140/0x41ab40: native aircraft dock search; the Twister upgrade
  // permits any of the nine ground cells around its southern dock.
  unloadDestination(c) {
    const { x, y } = c.order;
    if (c.type !== 32 || !this.researched(this.researchOwner(c), 110)) return this.aircraftExit(c, x, y);
    const free = (cx, cy) => {
      if (cx <= 0 || cy <= 0 || cx >= this.map.width - 1 || cy >= this.map.height - 3) return false;
      const air = this.occupants.get(this.cellKey(c, cx, cy));
      if (air !== undefined && air !== c.id) return false;
      for (let dy = 1; dy <= 3; dy++) for (let dx = -1; dx <= 1; dx++)
        if (this.groundCellFree(cx + dx, cy + dy)) return true;
      return false;
    };
    if (free(x, y)) return { x, y };
    for (let r = 1; r < 255; r++) for (const [dx, dy] of ring(r))
      if (free(x + dx, y + dy)) return { x: x + dx, y: y + dy };
    return { x, y };
  },
  // 0x4e6f10/0x4e7660: one passenger; Transporter uses the dock directly,
  // Twister scans its fixed nine-cell list. 0x4dfc40 restores all movement state.
  dropPassengers(c) {
    const index = c.order?.targetId ? c.passengers?.indexOf(c.order.targetId) : 0,
      u = index >= 0 && this.entity(c.passengers?.[index]);
    if (!u) return false;
    const at = this.occupiedCell(c),
      offset = c.type === 32 ? DROP_CELLS.find(([dx, dy]) => this.groundCellFree(at.x + dx, at.y + 2 + dy)) : [0, 0];
    if (!offset) return false;
    delete c.unloadDock;
    this.syncUnitCells(c);
    const spot = this.restoreUnit(u, at.x + offset[0], at.y + 2 + offset[1]);
    c.passengers.splice(index, 1);
    if (c.type === 32) this.spawnEffect(0x78, spot.x, spot.y);
    this.aiEvent(c.owner, 0xd, c.id, u.id, 0);
    return true;
  },
  // 0x4e7860, tables 0x55eb54/0x55eb78: Eject System scans only nine
  // southern cells, continuing from the previous passenger's position in the table.
  ejectPassengers(c) {
    const at = this.occupiedCell(c);
    let index = 0;
    for (const id of c.passengers) {
      while (index < EJECT_CELLS.length &&
        !this.groundCellFree(at.x + EJECT_CELLS[index][0], at.y + EJECT_CELLS[index][1])) index++;
      if (index === EJECT_CELLS.length) {
        const u = this.entity(id);
        if (u) {
          this.setEntityHp(u, 0);
          this.aiRemoved(u);
          u.order = null;
          u.path = [];
          u.pathStatus = 0;
          this.syncUnitCells(u);
          this.syncTargeting(u);
        }
        continue;
      }
      const u = this.entity(id);
      if (!u) continue;
      const [dx, dy] = EJECT_CELLS[index++];
      this.restoreUnit(u, at.x + dx, at.y + dy);
    }
    c.passengers = [];
  },
  // Loaded beyond half its capacity a carrier moves one MOVE step slower (0x4c7930).
  cargoSpeed(c) {
    if (c.type === 1 || c.type === 31) return c.cargo > 0 ? -1 : 0;
    return CARRIERS[c.type] !== undefined && this.cargoWeight(c) > this.capacity(c) / 2 ? -1 : 0;
  },
};
