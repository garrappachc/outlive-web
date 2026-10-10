// Transporter and Twister cargo (native load check 0x40c550, capacity 0x4cc650).
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS, distance } from './rules.mjs';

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
      u.owner === c.owner &&
      u !== c &&
      !BUILDINGS.has(u.type) &&
      !this.airborne(u) &&
      !u.carriedBy &&
      (c.passengers?.length ?? 0) < this.type(c).ability.data[2] &&
      this.cargoWeight(c) + (this.type(u).weight ?? 0) <= this.capacity(c)
    );
  },
  // Units walk to the carrier and board it.
  loadUnits(carrierId, unitIds, owner = this.player) {
    const c = this.entity(carrierId);
    if (!c || c.owner !== owner || CARRIERS[c.type] === undefined) return 'Select a Transporter.';
    let accepted = 0;
    for (const id of unitIds) {
      const u = this.entity(id);
      if (!u || !this.canCarry(c, u)) continue;
      u.order = { kind: 'board', targetId: c.id, x: c.x, y: c.y };
      this.pathTo(u, c);
      accepted++;
    }
    return accepted ? true : 'Not enough room.';
  },
  board(u) {
    const c = this.entity(u.order.targetId);
    if (!c || !this.canCarry(c, u)) return (u.order = null);
    // A Twister without Twister Improvement (110) takes units only at the cell two rows above it
    // (0x41a270); otherwise any cell next to the carrier will do.
    const dock =
      c.type === 32 && !this.researched(c.owner, 110) ? { x: Math.round(c.x), y: Math.round(c.y) - 2 } : null;
    if (dock ? Math.round(u.x) !== dock.x || Math.round(u.y) !== dock.y : distance(u, c) > 1.5) {
      if (!u.path.length) this.pathTo(u, dock ?? c);
      return;
    }
    (c.passengers ??= []).push(u.id);
    u.carriedBy = c.id;
    u.order = null;
    u.path = [];
    this.refreshUnitCells();
  },
  // Cargo leaves on free ground around the carrier.
  unloadAll(carrierId, owner = this.player) {
    const c = this.entity(carrierId);
    if (!c || c.owner !== owner || !c.passengers?.length) return 'Nothing to unload.';
    for (const id of [...c.passengers]) {
      const u = this.entities.find(e => e.id === id),
        spot = this.freeCellNear(Math.round(c.x), Math.round(c.y));
      if (!spot) break;
      c.passengers.splice(c.passengers.indexOf(id), 1);
      delete u.carriedBy;
      u.x = spot.x;
      u.y = spot.y;
      this.refreshUnitCells();
    }
    return c.passengers.length ? 'No room to unload everything.' : true;
  },
  // Loaded beyond half its capacity a carrier moves one MOVE step slower (0x4c7930).
  cargoSpeed(c) {
    return CARRIERS[c.type] !== undefined && this.cargoWeight(c) > this.capacity(c) / 2 ? -1 : 0;
  },
};
