// Transporter and Twister cargo (native load check 0x40c550, capacity 0x4cc650).
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS, clamp } from './rules.mjs';

// Carrier type → research adding its value to the capacity (Extra Load, Twister Load Increase).
export const CARRIERS = { 8: 32, 32: 109 };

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
    // 0x419e10 / 0x41a6e0 asks an available carrier to meet the boarding unit.
    if (c.order?.kind !== 'pickup') this.pickUp(c.id, u.id, u.owner);
    const dock = this.transportDock(c, 2),
      radius = c.type === 32 && this.researched(c.owner, 110) ? 1 : 0;
    if (this.inRange(this.cellOf(u), dock, radius)) {
      if (!this.stepping(u)) u.path = [];
    } else if (!u.path.length || u.goal?.x !== dock.x || u.goal?.y !== dock.y) this.pathTo(u, dock);
  },
  // Native 0x419a60 / 0x41a270 rendezvous, followed by 0x4e6bf0 / 0x4e7460.
  // Called at 15 Hz; returns true while the carrier's loading transition owns the tick.
  transportTick(c) {
    const order = c.order;
    if (order?.kind === 'board') { this.board(c); return false; }
    if (order?.kind === 'unload') {
      if (order.phase === 'rise') {
        c.alt = Math.max(0, (c.alt ?? 0) - 4);
        if (!c.alt) c.order = null;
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
      c.alt = Math.max(0, (c.alt ?? 0) - 4);
      if (!c.alt) c.order = null;
      return true;
    }
    if (!u || !this.canCarry(c, u)) {
      c.order = null;
      c.path = [];
      return false;
    }
    if (order.phase === 'lower') {
      if ((c.alt ?? 0) >= 24) {
        this.storePassenger(c, u);
        order.phase = 'rise';
      } else c.alt = Math.min(24, (c.alt ?? 0) + 4);
      return true;
    }
    const dock = this.transportDock(u, -2);
    if (this.inRange(this.cellOf(c), dock, this.type(c).sightRange) && u.order?.kind !== 'board')
      this.loadUnits(c.id, [u.id], c.owner);
    const radius = c.type === 32 && this.researched(c.owner, 110) ? 1 : 0;
    // 0x419a60 / 0x419e10 report arrival once the cells both hold line up, even mid-step: each
    // stops at the centre of its held cell, and loading starts once both are at rest.
    if (this.inRange(this.cellOf(c), { x: this.cellOf(u).x, y: this.cellOf(u).y - 2 }, radius) && !(c.alt > 0)) {
      c.path = [];
      u.path = [];
      if (this.stepping(c) || this.stepping(u)) return false;
      if (c.type === 8) order.phase = 'lower';
      else {
        this.storePassenger(c, u);
        c.order = null;
      }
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
  // Order 0x16: a Transporter lowers to unload (mirroring pickup's alt phases, 0x4e7460) before
  // rising again; a Twister, already grounded, drops its cargo at once.
  unloadAll(carrierId, owner = this.player) {
    const c = this.entity(carrierId);
    if (!c || c.owner !== owner || CARRIERS[c.type] === undefined) return 'Select a Transporter.';
    if (!c.passengers?.length) return 'Nothing to unload.';
    if (c.type === 8) c.order = { kind: 'unload' };
    else this.dropPassengers(c);
    return true;
  },
  // Cargo leaves on free ground around the carrier, with the same loading flash (119) pickup uses.
  dropPassengers(c) {
    for (const id of [...(c.passengers ?? [])]) {
      const u = this.entities.find(e => e.id === id),
        spot = this.freeCellNear(Math.round(c.x), Math.round(c.y));
      if (!spot) break;
      c.passengers.splice(c.passengers.indexOf(id), 1);
      delete u.carriedBy;
      u.x = spot.x;
      u.y = spot.y;
      this.spawnEffect(119, spot.x, spot.y);
      this.refreshUnitCells();
    }
    if (c.passengers.length && c.owner === this.player) this.notify('No room to unload everything.');
  },
  // Loaded beyond half its capacity a carrier moves one MOVE step slower (0x4c7930).
  cargoSpeed(c) {
    return CARRIERS[c.type] !== undefined && this.cargoWeight(c) > this.capacity(c) / 2 ? -1 : 0;
  },
};
