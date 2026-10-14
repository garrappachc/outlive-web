// Transporter and Twister cargo (native load check 0x40c550, capacity 0x4cc650).
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS, clamp } from './rules.mjs';

// Carrier type → research adding its value to the capacity (Extra Load, Twister Load Increase).
export const CARRIERS = { 8: 32, 32: 109 };
// The Transporter's load and unload sounds (CONST 0x4a0 / 0x4a4).
const LOAD_SOUND = 54,
  UNLOAD_SOUND = 56;
// A Twister sets a passenger down on the first free of these cells around the one two rows
// below it (0x55eb0c / 0x55eb30).
const DROP_CELLS = [[0, 0], [0, -1], [-1, 0], [1, 0], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];

export const transport = {
  // Payload u16 0x265 (+ research value) of weight; at most payload byte 0x267 units.
  capacity(c) {
    const d = this.type(c).ability.data,
      bonus = this.researched(c.owner, CARRIERS[c.type])
        ? (this.researchInfo?.get(CARRIERS[c.type])?.value ?? 0)
        : 0;
    return d[0] + (d[1] << 8) + bonus;
  },
  cargoWeight(c) {
    return (c.passengers ?? []).reduce((w, id) => w + (this.type(this.entities.find(e => e.id === id))?.weight ?? 0), 0);
  },
  canCarry(c, u) {
    return (
      CARRIERS[c.type] !== undefined &&
      !c.hologram && c.hp > 0 && u.hp > 0 &&
      u.owner === c.owner &&
      u !== c &&
      !BUILDINGS.has(u.type) &&
      this.type(u).ground &&
      !u.carriedBy &&
      (c.passengers?.length ?? 0) < this.type(c).ability.data[2] &&
      this.cargoWeight(c) + (this.type(u).weight ?? 0) <= this.capacity(c)
    );
  },
  // Native orders 0x14/0x41: carrier approaches two rows north of the passenger.
  pickUp(carrierId, unitId, owner = this.player) {
    const c = this.entity(carrierId), u = this.entity(unitId);
    if (!c || c.owner !== owner || CARRIERS[c.type] === undefined) return 'Select a Transporter.';
    if (!u || !this.canCarry(c, u)) return 'Not enough room.';
    c.order = { kind: 'pickup', targetId: u.id };
    this.pathTo(c, this.transportDock(u, -2));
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
      u.order = { kind: 'board', targetId: c.id };
      this.pathTo(u, this.transportDock(c, 2));
      accepted++;
    }
    return accepted ? true : 'Not enough room.';
  },
  board(u) {
    const c = this.entity(u.order.targetId);
    if (!c || !this.canCarry(c, u)) return (u.order = null);
    // 0x419e10 / 0x41a6e0 asks an available carrier (flag 8: not lowering or rising) to meet the
    // boarding unit.
    if (c.order?.kind !== 'pickup' && !c.order?.phase) this.pickUp(c.id, u.id, u.owner);
    const dock = this.transportDock(c, 2),
      radius = c.type === 32 && this.researched(c.owner, 110) ? 1 : 0;
    // 0x419e10 / 0x41a6e0 also run at each cell edge (0x4c7930 state 4): once the cell the
    // passenger holds is its dock it stops at that cell's centre, even mid-step.
    if (this.inRange(this.cellOf(u), dock, radius)) u.path = [];
    else if (!u.path.length || u.goal?.x !== dock.x || u.goal?.y !== dock.y) this.pathTo(u, dock);
  },
  // Native 0x419a60 / 0x41a270 rendezvous, followed by 0x4e6bf0 / 0x4e7460.
  // Called at 15 Hz; returns true while the carrier's loading transition owns the tick.
  transportTick(c) {
    const order = c.order;
    if (order?.kind === 'board') { this.board(c); return false; }
    if (order?.kind === 'unload') return this.unloadTick(c, order);
    if (order?.kind !== 'pickup') return false;
    // State 0x22: back up 4 px a tick, then the rendezvous runs again (and ends, cargo stored).
    if (order.phase === 'rise') {
      if (c.alt) c.alt = Math.max(0, c.alt - 4);
      else order.phase = undefined;
      return true;
    }
    const u = order.targetId ? this.entity(order.targetId) : null;
    // State 0x21: down 4 px a tick to 24; the tick after, the passenger is aboard. A passenger
    // gone or stepping sends the Transporter back up to try again.
    if (order.phase === 'lower') {
      if (!(u?.hp > 0) || u.carriedBy || this.stepping(u)) order.phase = 'rise';
      else if (c.alt >= 24) {
        this.storePassenger(c, u);
        order.targetId = null;
        order.phase = 'rise';
      } else c.alt = Math.min(24, c.alt + 4);
      return true;
    }
    if (!u || !this.canCarry(c, u)) {
      c.order = null;
      c.path = [];
      return false;
    }
    const dock = this.transportDock(u, -2);
    if (this.inRange(this.cellOf(c), dock, this.type(c).sightRange) && u.order?.kind !== 'board')
      this.loadUnits(c.id, [u.id], c.owner);
    const radius = c.type === 32 && this.researched(c.owner, 110) ? 1 : 0;
    // 0x419a60 / 0x41a270 (and the passenger's 0x419e10 / 0x41a6e0) report arrival once the cells
    // both hold line up, even mid-step: each stops at the centre of its held cell.
    if (this.inRange(this.cellOf(c), { x: this.cellOf(u).x, y: this.cellOf(u).y - 2 }, radius) && !(c.alt > 0)) {
      c.path = [];
      u.path = [];
      if (this.stepping(c)) return false;
      if (c.type === 8) {
        order.phase = 'lower';
        this.sound(LOAD_SOUND, this.cellOf(c));
        return true;
      }
      // 0x4e7460: a Twister takes a passenger at rest at once, effect 0x77 where it stood.
      if (this.stepping(u)) return false;
      this.spawnEffect(119, u.x, u.y);
      this.storePassenger(c, u);
      order.targetId = null;
      return true;
    }
    if (!c.path.length || c.goal?.x !== dock.x || c.goal?.y !== dock.y) this.pathTo(c, dock);
    return false;
  },
  storePassenger(c, u) {
    (c.passengers ??= []).push(u.id);
    u.carriedBy = c.id;
    u.order = null;
    u.path = [];
    u.x = c.x;
    u.y = c.y;
    this.refreshUnitCells();
  },
  // Orders 0x16 / 0x43 (HOT 60 / 104, aimed at a cell; 0x40d158): the carrier sets its cargo down
  // on the cell two rows below itself, so it heads two rows north of the one clicked.
  unload(carrierId, at, owner = this.player) {
    const c = this.entity(carrierId);
    if (!c || c.owner !== owner || CARRIERS[c.type] === undefined) return 'Select a Transporter.';
    if (!c.passengers?.length) return 'There are no vehicles to unload'; // STRING 423
    c.order = { kind: 'unload', dest: { x: Math.round(at.x), y: Math.max(1, Math.round(at.y) - 2) } };
    return true;
  },
  // 0x4fcd60 / 0x4fce80: the order's cell or the first on rings around it (inside the map, above
  // its last three rows) with no other aircraft and free ground two rows below. With Twister
  // Improvement (0x4fcf00 / 0x4fd060) free ground in the three rows below, a column either side,
  // will do.
  dropSpot(c) {
    const { x, y } = c.order.dest,
      own = this.cellOf(c),
      wide = c.type === 32 && this.researched(c.owner, 110),
      below = wide
        ? (x, y) => [1, 2, 3].some(dy => [-1, 0, 1].some(dx => this.groundFree(x + dx, y + dy)))
        : (x, y) => this.groundFree(x, y + 2);
    return (
      this.ringSearch(x, y, (x, y) =>
        !this.edge(x, y) && y < this.map.height - 3 &&
        ((x === own.x && y === own.y) || this.airFree(x, y)) &&
        below(x, y),
      ) ?? { x, y }
    );
  },
  // Native 0x41a140 / 0x41ab40, then 0x4e6f10 (Transporter) / 0x4e7660 (Twister). While cargo
  // remains, the carrier heads for its drop spot, searched again each tick as cells fill up.
  unloadTick(c, order) {
    // State 0x26: back up 4 px a tick, then on to the next spot.
    if (order.phase === 'rise') {
      if (c.alt) c.alt = Math.max(0, c.alt - 4);
      else order.phase = undefined;
      return true;
    }
    // State 0x25: down 4 px a tick to 24, then one passenger leaves on the reserved cell.
    if (order.phase === 'lower') {
      if (c.alt < 24) c.alt = Math.min(24, c.alt + 4);
      else {
        const at = order.drop;
        delete order.drop;
        this.refreshUnitCells();
        if (c.passengers.length) this.setDown(c, c.passengers[0], at);
        order.phase = 'rise';
      }
      return true;
    }
    if (!c.passengers?.length) {
      c.order = null;
      c.path = [];
      return false;
    }
    const spot = this.dropSpot(c),
      cell = this.cellOf(c);
    if (spot.x !== cell.x || spot.y !== cell.y) {
      if (order.to?.x !== spot.x || order.to?.y !== spot.y || !c.path.length) {
        order.to = spot;
        this.pathTo(c, spot);
      }
      return false;
    }
    c.path = [];
    if (this.stepping(c) || c.alt > 0) return false;
    // State 0x24 → 0x25: the cell two rows below is reserved (0x4000000) until the drop.
    if (c.type === 8) {
      order.phase = 'lower';
      order.drop = { x: cell.x, y: cell.y + 2 };
      this.sound(UNLOAD_SOUND, cell);
      this.refreshUnitCells();
      return true;
    }
    // 0x4e7660: a Twister sets one passenger down a tick, effect 0x78 where it lands.
    const at = DROP_CELLS.map(([dx, dy]) => ({ x: cell.x + dx, y: cell.y + 2 + dy })).find(p =>
      this.groundFree(p.x, p.y),
    );
    if (at) {
      const u = this.setDown(c, c.passengers[0], at);
      this.spawnEffect(120, u.x, u.y);
    }
    return true;
  },
  // 0x4dfc40: the passenger leaves idle on the cell, or the nearest free one (0x4fc800).
  setDown(c, id, at) {
    const u = this.entities.find(e => e.id === id);
    c.passengers.splice(c.passengers.indexOf(id), 1);
    delete u.carriedBy;
    Object.assign(u, this.spawnCell(at.x, at.y, u.type), { path: [], order: null });
    this.refreshUnitCells();
    return u;
  },
  // Loaded beyond half its capacity a carrier moves one MOVE step slower (0x4c7930).
  cargoSpeed(c) {
    return CARRIERS[c.type] !== undefined && this.cargoWeight(c) > this.capacity(c) / 2 ? -1 : 0;
  },
};
