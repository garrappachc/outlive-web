// Map occupancy, terrain, paths, movement along MOVE timings and facing/turning.
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS, clamp } from './rules.mjs';
import { ring } from './pathfinding.mjs';

// Map tile word flags (native terrain layer of the cell grid, tested at 0x4c99d0 etc.).
export const TILE_WATER = 0x1000,
  TILE_CLIFF = 0x2000,
  TILE_HIGH = 0x8000;
const GROUND_BLOCKED = 1,
  HIGH_GROUND = 2,
  WATER_AND_CLIFF = 4;
// Native cell directions 0–7 (tables 0x55be50 / 0x55be30): north, then clockwise.
export const DIR_DX = [0, 1, 1, 1, 0, -1, -1, -1],
  DIR_DY = [-1, -1, 0, 1, 1, 1, 0, -1];
// 0x4d9d00, table 0x55e9d4: integer slope thresholds 0x34 and 0xac.
const FACING = [0, 15, 14, 12, 13, 14, 8, 9, 10, 12, 11, 10,
  0, 1, 2, 4, 3, 2, 8, 7, 6, 4, 5, 6];
export function movementFacing(dx, dy) {
  if (!dx && !dy) return 0;
  const x = Math.abs(dx), y = Math.abs(dy),
    slope = Math.trunc(Math.min(x, y) * 256 / Math.max(x, y)),
    row = (y < x ? 1 : 0) + ((dy > 0 ? 1 : 0) + (dx > 0 ? 2 : 0)) * 2;
  return FACING[row * 3 + (slope < 0x34 ? 0 : slope < 0xac ? 1 : 2)];
}

export const movement = {
  // Terrain flags per cell: water and cliffs (0x3000) block ground units; 0x8000 is high ground.
  buildTerrain() {
    const { width, height, tiles } = this.map;
    this.terrain = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i++) {
      const tile = tiles[i] ?? 0;
      if (tile & (TILE_WATER | TILE_CLIFF)) this.terrain[i] |= GROUND_BLOCKED;
      if (tile & TILE_HIGH) this.terrain[i] |= HIGH_GROUND;
      if ((tile & 0x3000) === 0x3000) this.terrain[i] |= WATER_AND_CLIFF;
    }
  },
  highGround(x, y) {
    const cx = Math.round(x),
      cy = Math.round(y);
    return this.inMap(cx, cy) && (this.terrain[cy * this.map.width + cx] & HIGH_GROUND) !== 0;
  },
  inMap(x, y) {
    return x >= 0 && y >= 0 && x < this.map.width && y < this.map.height;
  },
  // Native 0x4d3ec0: payload 700 is a 6×8 occupancy mask; mask cell (c,r) is map cell (x+c−3, y+r−4).
  // Footprint (payload 700, 6×8 bytes): 1 blocks (0x4cbc60); 2–4 are walkable work cells, e.g.
  // the Ore Extractor's four corner outputs (3) the gatherers dock on.
  cells(type, x, y, blocking = false) {
    const m = this.types.get(type)?.footprintMask,
      out = [];
    if (!m?.some(Boolean)) return [{ x: Math.round(x), y: Math.round(y) }];
    m.forEach((v, i) => {
      if (blocking ? v === 1 : v)
        out.push({ x: Math.round(x) + Math.floor(i / 8) - 3, y: Math.round(y) + (i % 8) - 4 });
    });
    return out;
  },
  // Static obstacles: buildings and neutral objects, scraps included (their centre is a value-1
  // cell; gatherers load from the four work cells around it, 0x4190c0).
  refreshObstacles() {
    this.obstacles = new Uint8Array(this.map.width * this.map.height);
    // Object id on its blocking cells (occupancy bits 0xfff, 0x4d3ce0).
    this.footprintIds = new Int32Array(this.map.width * this.map.height);
    for (const e of this.entities) {
      if (e.hp <= 0 || this.type(e).kind === 0) continue;
      for (const c of this.cells(e.type, e.x, e.y, true))
        if (this.inMap(c.x, c.y)) {
          this.obstacles[c.y * this.map.width + c.x] = 1;
          this.footprintIds[c.y * this.map.width + c.x] = e.id;
        }
    }
    if (this.unitCells) this.refreshUnitCells();
  },
  // Native 0x440b60 marks the map's outer ring occupied for ground and air units alike.
  edge(x, y) {
    return x <= 0 || y <= 0 || x >= this.map.width - 1 || y >= this.map.height - 1;
  },
  // Water and cliffs only (tile bits 0x3000).
  rough(x, y) {
    return (this.terrain[y * this.map.width + x] & GROUND_BLOCKED) !== 0;
  },
  // True when a ground unit cannot enter the cell (map edge, terrain or a static obstacle).
  blocked(x, y) {
    if (!this.inMap(x, y) || this.edge(x, y)) return true;
    const i = y * this.map.width + x;
    return this.obstacles[i] === 1 || (this.terrain[i] & GROUND_BLOCKED) !== 0;
  },
  // Static passability for the unit's layer: aircraft only stop at the map edge.
  impassable(e, x, y) {
    return this.airborne(e) ? !this.inMap(x, y) || this.edge(x, y) : this.blocked(x, y);
  },
  // The cell a unit holds (native +0x62): the one it is entering, else the one it stands on.
  cellOf(e) {
    if (e.carriedBy && e.carriedCell) return { ...e.carriedCell };
    if (e.next) return { x: e.next.x, y: e.next.y };
    return e.mv >= 2 && e.at ? { ...e.at } : { x: Math.round(e.x), y: Math.round(e.y) };
  },
  // Native +0x60/+0x61: actual occupancy, distinct from the reserved destination.
  occupiedCell(e) {
    if (e.carriedBy && e.carriedCell) return { ...e.carriedCell };
    return this.stepping(e) && e.occ ? { ...e.occ } : { x: Math.round(e.x), y: Math.round(e.y) };
  },
  // Between cells (0x4c7930 states 2–6): reserved ahead, or on the way to a cell centre.
  stepping(e) {
    return !!e.next || e.mv >= 2;
  },
  // Units hold their cell in the ground (0x4000000) or air (0x8000000) occupancy bit; the
  // occupant id of a cell it is leaving moves on only when the step ends (0x4cbe70 / 0x4cbf60).
  refreshUnitCells() {
    this.unitCells ??= new Map();
    this.occupants ??= new Map();
    this.stillCells ??= new Int32Array(2 * this.map.width * this.map.height);
    this.unitCellRecords ??= new Map();
    for (const e of this.entities) this.syncUnitCells(e);
    if (!this.staticDirections) this.initStaticDirections();
  },
  // 0x4cb810: two x-major direction grids, initially 0xff outside the map's interior.
  // Subsequent 0x4cb930/0x4cb980 writes are individual bit operations, not a refcount.
  initStaticDirections() {
    this.staticDirections = new Uint8Array(0x20000).fill(0xff);
    this.staticRecords = new Map();
    const cells = new Uint8Array(0x20000);
    for (const e of this.entities) {
      const record = this.staticRecord(e);
      if (!record) continue;
      this.staticRecords.set(e.id, record);
      for (const c of record.cells) cells[record.layer * 0x10000 + c.x * 256 + c.y] = 1;
    }
    for (let layer = 0; layer < 2; layer++)
      for (let x = 1; x < this.map.width - 1; x++)
        for (let y = 1; y < this.map.height - 1; y++) {
          let mask = 0;
          for (let d = 0; d < 8; d++) {
            const nx = x + DIR_DX[d], ny = y + DIR_DY[d];
            if (this.edge(nx, ny) || cells[layer * 0x10000 + nx * 256 + ny] || (layer && this.rough(nx, ny)))
              mask |= 1 << d;
          }
          this.staticDirections[layer * 0x10000 + x * 256 + y] = mask;
        }
  },
  staticRecord(e) {
    if (e.hp <= 0 || e.carriedBy) return null;
    const mobile = this.type(e).kind === 0;
    if (mobile && (e.pathStatus === 3 || e.mv)) return null;
    const c = this.occupiedCell(e), layer = this.layer(e);
    return {
      key: `${layer}:${e.type}:${c.x}:${c.y}`,
      layer,
      cells: mobile ? [c] : this.cells(e.type, c.x, c.y, true),
    };
  },
  changeStaticCell(layer, x, y, blocked) {
    // Table 0x55e8ec: ground retains either terrain flag; air retains their combination.
    const terrain = this.terrain[y * this.map.width + x];
    if (!blocked && (terrain & (layer ? GROUND_BLOCKED : WATER_AND_CLIFF))) return;
    for (let d = 0; d < 8; d++) {
      const i = layer * 0x10000 + (x + DIR_DX[d]) * 256 + y + DIR_DY[d],
        bit = 1 << ((d + 4) & 7);
      if (blocked) this.staticDirections[i] |= bit;
      else this.staticDirections[i] &= ~bit;
    }
  },
  syncStaticCells(e) {
    if (!this.staticDirections) return;
    const old = this.staticRecords.get(e.id), now = this.staticRecord(e);
    if (old?.key === now?.key) return;
    if (old) for (const c of old.cells) this.changeStaticCell(old.layer, c.x, c.y, false);
    if (now) {
      for (const c of now.cells) this.changeStaticCell(now.layer, c.x, c.y, true);
      this.staticRecords.set(e.id, now);
    } else this.staticRecords.delete(e.id);
  },
  // Reconcile creation/death/transport/teleport, preserving native slot overwrites.
  // Rebuilding all slots each tick resurrects overwritten occupants at factory exits.
  syncUnitCells(e) {
    if (!this.unitCellRecords) return;
    this.syncStaticCells(e);
    const old = this.unitCellRecords.get(e.id) ?? {}, now = {},
      live = e.hp > 0 && this.type(e).kind === 0 && !e.carriedBy;
    if (live) {
      const c = this.cellOf(e),
        o = this.stepping(e) && e.occ ? e.occ : c;
      now.reserved = this.cellKey(e, c.x, c.y);
      now.occupied = this.cellKey(e, o.x, o.y);
      if (e.unloadDock !== undefined && e.order?.kind === 'unload') now.dock = e.unloadDock;
      if (e.pathStatus !== 3 && !e.mv)
        now.still = this.layer(e) * this.map.width * this.map.height + c.y * this.map.width + c.x;
    }
    for (const [field, cells] of [['reserved', this.unitCells], ['occupied', this.occupants], ['dock', this.unitCells]]) {
      if (old[field] === now[field]) continue;
      // Native cells have one bit/slot, not a refcount (0x4cbe70/0x4cbf60).
      if (old[field] !== undefined) cells.delete(old[field]);
      if (now[field] !== undefined) cells.set(now[field], e.id);
    }
    if (old.still !== now.still) {
      if (old.still !== undefined) this.stillCells[old.still] = 0;
      if (now.still !== undefined) this.stillCells[now.still] = e.id;
    }
    if (live) this.unitCellRecords.set(e.id, now);
    else this.unitCellRecords.delete(e.id);
  },
  cellKey(e, x, y) {
    return (this.airborne(e) ? this.map.width * this.map.height : 0) + y * this.map.width + x;
  },
  occupiedByOther(e, x, y) {
    const id = this.unitCells?.get(this.cellKey(e, x, y));
    return id !== undefined && id !== e.id;
  },
  // A cell the unit may not plan to stop on or step into first: impassable or held by another unit.
  taken(e, x, y) {
    return this.impassable(e, x, y) || this.occupiedByOther(e, x, y);
  },
  // Native 0x4c9380: an occupied goal moves to the nearest free cell of the smallest ring
  // around it with the least |dx|+|dy|, ties going to the cell nearest the unit (Manhattan);
  // the unit's own cell counts as free, and for `gather` scraps and trees too. Rings are walked
  // clockwise from the top-left corner.
  approach(e, goal, gather = false) {
    const own = this.cellOf(e),
      free = (x, y) =>
        (x === own.x && y === own.y) ||
        !this.taken(e, x, y) ||
        (gather && !this.airborne(e) && this.clearable(x, y));
    if (free(goal.x, goal.y)) return goal;
    for (let r = 1; r < Math.max(this.map.width, this.map.height); r++) {
      let best = null;
      for (const [dx, dy] of ring(r)) {
        const x = goal.x + dx,
          y = goal.y + dy;
        if (this.edge(x, y) || !free(x, y)) continue;
        const m = Math.abs(dx) + Math.abs(dy),
          d = Math.abs(x - own.x) + Math.abs(y - own.y);
        if (!best || m < best.m || (m === best.m && d < best.d)) best = { x, y, m, d };
      }
      if (best) return { x: best.x, y: best.y };
    }
    return own;
  },
  // Native 0x4190c0 (gather), 0x4195f0 (unload), 0x418210 (build site), 0x418670 (help build),
  // 0x418a20 (demolition): a unit serving an object heads for the footprint work cell with one of
  // `values` (payload 700) nearest to it by Manhattan distance, a free one if any, and has
  // arrived once it stands on one. Scan order is row by row, so ties go to the first.
  workCell(e, type, x, y, values, freeArrival = false) {
    const m = this.types.get(type)?.footprintMask,
      own = this.cellOf(e);
    let free = null,
      held = null;
    for (let r = 0; r < 8; r++)
      for (let c = 0; c < 6; c++) {
        if (!values.includes(m?.[c * 8 + r])) continue;
        const cx = Math.round(x) + c - 3,
          cy = Math.round(y) + r - 4;
        if (!this.inMap(cx, cy)) continue;
        const d = Math.abs(cx - own.x) + Math.abs(cy - own.y),
          taken = this.liveBlocked(this.layer(e), cx, cy) ||
            (this.airborne(e) && !!(this.terrain[cy * this.map.width + cx] & WATER_AND_CLIFF));
        if (!taken && (!free || d < free.d)) free = { x: cx, y: cy, d };
        if (taken && (!held || d < held.d)) held = { x: cx, y: cy, d };
      }
    if (held?.d === 0 || (freeArrival && free?.d === 0)) return { arrived: true };
    const cell = free ?? held;
    return cell && { arrived: false, x: cell.x, y: cell.y };
  },
  // Drives a unit onto a work cell; true once it stands on one (and finished its step), null
  // when the object has no such cells.
  serve(e, type, x, y, values) {
    const w = this.workCell(e, type, x, y, values);
    if (!w) return null;
    if (w.arrived) {
      if (this.stepping(e)) return false;
      e.path = [];
      return true;
    }
    if (!e.path.length || e.goal?.x !== w.x || e.goal?.y !== w.y) this.pathTo(e, w);
    return false;
  },
  // Order 0x54 ('T', 0x40d140 → case 0x18): run to a flee cell; 0x4df110 queues the interrupted
  // order again only when flag 0x2000 is clear; an idle unit stays at the flee cell.
  // Saved movement/attack orders dispatch at the next sync boundary once the goal is reached.
  flee(e, cell) {
    // handleOrder(0x54) does nothing while order 0x18 is already active.
    if (e.order?.kind === 'flee' && !e.order.fleeComplete) return false;
    if (cell === undefined) cell = this.fleeCell(e);
    if (!cell) return false;
    const pending = e.order && !e.order.fleeComplete
      ? this.incineratorContinuation(e).map(c => ({ ...c, syncOnly: true })) : [];
    this.cleanupOrder(e);
    e.pending = [...pending, ...(e.pending ?? [])];
    e.order = {
      kind: 'flee',
      x: cell.x,
      y: cell.y,
      resume: pending.length ? null : e.order ?? null,
    };
    this.pathTo(e, cell);
    return true;
  },
  // 0x4fcd60 / 0x4fce80: aircraft leaving a Recycle Facility need an air
  // slot and a clear ground cell two rows below it. Scan rings clockwise.
  aircraftExit(e, x, y) {
    const n = this.map.width * this.map.height, w = this.map.width,
      free = (cx, cy) => {
        if (cx <= 0 || cy <= 0 || cx >= w - 1 || cy >= this.map.height - 3) return false;
        const air = n + cy * w + cx, ground = (cy + 2) * w + cx;
        return ((!this.unitCells.has(air) && !this.occupants.has(air)) || this.occupants.get(air) === e.id) &&
          !this.unitCells.has(ground) && !this.occupants.has(ground) && !this.blocked(cx, cy + 2);
      };
    if (free(x, y)) return { x, y };
    for (let r = 1; r < 255; r++) for (const [dx, dy] of ring(r))
      if (free(x + dx, y + dy)) return { x: x + dx, y: y + dy };
    return { x, y };
  },
  // 0x4dfc40: a removed unit is reinserted at a native free cell with all movement
  // coordinates reset. Used by unloading and teleport, not by new-unit production.
  restoreUnit(e, x, y) {
    const spot = this.airborne(e) ? this.freeAir(x, y) : this.freeGround(x, y);
    delete e.carriedBy;
    delete e.carriedCell;
    Object.assign(e, { x: spot.x, y: spot.y, px: spot.x * 48, py: spot.y * 24,
      order: null, goal: null, path: [], waypoints: [], lineFresh: true,
      mv: 0, next: null, from: null, stopAt: false, alt: 0, autoTarget: null,
      takingOff: false, ordersEnabled: true,
      at: { ...spot }, occ: { ...spot } });
    this.movementStatus(e, 0);
    if (e.owner !== 8) this.refreshQuad(spot.x >> 3, spot.y >> 3, e.owner);
    return spot;
  },
  // Orders set the goal (native +0x4e/+0x4f) and drop the waypoints (0x4c78e0).
  pathTo(e, target) {
    e.goal = {
      x: clamp(Math.round(target.x), 0, this.map.width - 1),
      y: clamp(Math.round(target.y), 0, this.map.height - 1),
    };
    this.route(e);
  },
  // A new goal takes effect at the next cell: a resting unit plans on its next movement tick
  // (0x4c7930 state 0), a moving one when it crosses into its next cell (state 4).
  route(e) {
    // Starting from rest (0x4c7770) replaces an Abominable's fire animation with its move one.
    if (!e.mv) delete e.fireAnimEnd;
    e.waypoints = [];
    e.lineFresh = true;
    e.path = [e.next ? { ...e.next } : { ...e.goal }];
  },
  // 0x4c7770 / 0x4060a0: changing the route is separate from registering a moving unit.
  movementStatus(e, status) {
    e.pathStatus = status;
    this.syncUnitCells(e);
    this.syncTargeting(e);
  },
  // The predicted route (drawn by the client): the step, the waypoints, the goal.
  preview(e, d) {
    const c = this.cellOf(e);
    e.path = [{ x: c.x + DIR_DX[d], y: c.y + DIR_DY[d] }, ...e.waypoints, this.approach(e, e.goal)];
  },
  // Native 0x4c7930, one call per 15 Hz tick. A unit at rest plans (state 0), turns in place
  // to its step (state 1, the facing turned by 0x4d8290), plans again and reserves the next
  // cell; MOVE curves then carry it boundary to boundary through cell centres. A curve's pixel
  // steps (6-bit dx, 6-bit dy, 4-bit facing delta) advance by the speed row's increment per tick,
  // the row chosen by the curve (rowSel), so every cell takes the same time. A resting unit
  // starts its straight curve halfway (centre → edge) and waits while the cell's occupant is
  // still there (state 2). On each boundary (state 4) the occupant id moves on and the unit asks
  // for its next direction: it turns along the curve for (facing, new direction), or with no
  // direction goes on to the cell centre and stops.
  travel(e) {
    const M = this.moveTables();
    // Moved by something else (unloading, teleport…): the move starts over from the new cell.
    if (e.mv >= 2 && (e.x * 48 !== e.px || e.y * 24 !== e.py)) this.restMove(e);
    switch (e.mv ?? 0) {
      case 0: {
        if (!e.goal) return;
        // MOVE starts from the native destination, even if an intervening ACTION
        // cleared the UI route preview (for example between unload cycles).
        if (!e.path.length) e.path = [{ ...e.goal }];
        // 0x4060a0: blocked units get one retry per 32 ticks, staggered by id.
        if (e.pathStatus === 2 && (e.id & 15) * 2 !== (this.tickCount & 31)) return;
        if (e.pathStatus !== 2 && e.pathStatus !== 3) {
          // 0x405700 starts movement with 0x4c7770 and returns; planning is next tick.
          e.stuck = 0;
          this.movementStatus(e, 3);
          return;
        }
        e.lineFresh = true;
        const d = this.followWaypoints(e, true);
        if (d < 0) return this.stuck(e, d);
        this.preview(e, d);
        e.wantDir = d * 2;
        e.mv = 1;
        // 0x405700 → 0x4f4910 / 0x4c7770: a move drops the acquisition list and +0x6d.
        this.movementStatus(e, 3);
        return;
      }
      case 1: {
        if (e.dir !== e.wantDir) return;
        if (!this.movementDecision(e)) return this.restMove(e, true);
        e.lineFresh = true;
        const d = this.followWaypoints(e, false);
        if (d < 0) {
          e.mv = 0;
          return this.stuck(e, d);
        }
        this.preview(e, d);
        if (d * 2 !== e.dir) {
          e.wantDir = d * 2;
          return;
        }
        e.at = this.cellOf(e);
        e.occ = { ...e.at };
        e.px = e.at.x * 48;
        e.py = e.at.y * 24;
        this.reserve(e, d);
        this.setCurve(e, d, d);
        e.prog = M.speed[e.row][1] >> 1;
        e.movementCheckpoint = true;
        e.mv = 2;
        return;
      }
      case 2:
        if (!e.stopAt) {
          const id = this.occupants?.get(this.cellKey(e, e.next.x, e.next.y));
          if (id !== undefined) return;
          e.mv = 3;
          this.advanceCurve(e, true);
          return;
        }
        e.stopAt = false;
        if (this.movementDecision(e)) {
          e.next = null;
          e.mv = 0;
          return;
        }
        return this.restMove(e, true);
      case 3:
        this.advanceCurve(e, true);
        if (e.prog >= M.speed[e.row][1]) e.mv = 4;
        return;
      case 4: {
        // 0x4cbf60: the occupant id moves into the cell entered.
        const previous = e.occ;
        e.occ = { ...e.next };
        this.syncUnitCells(e);
        const cur = (e.dir >> 1) & 7;
        e.at = { ...e.next };
        // 0x4cbf60 moves the unit in the acquisition lists, then 0x4fb7b0 picks +0x6d.
        this.syncTargeting(e);
        if (e.owner !== 8 && previous && ((previous.x >> 3) !== (e.occ.x >> 3) || (previous.y >> 3) !== (e.occ.y >> 3)))
          this.refreshQuad(e.occ.x >> 3, e.occ.y >> 3, e.owner);
        e.autoTarget = this.moveTarget(e);
        const continuing = this.movementDecision(e),
          d = continuing ? this.followWaypoints(e, false) : -1;
        // A land mine on the cell entered (flag 0x20000000) stops the unit at its centre.
        if (d >= 0 && M.paths[cur * 8 + d] && !this.mineOn(e.at)) {
          this.reserve(e, d);
          this.setCurve(e, cur, d);
          this.preview(e, d);
          e.mv = 5;
        } else {
          // No step (or no curve for it): on to the centre, then stop (5) or plan from rest (6).
          e.from = null;
          this.setCurve(e, cur, cur);
          if (continuing) e.mv = 6;
          else {
            e.stopAt = true;
            e.mv = 5;
          }
        }
        // 0x4c8c2f–0x4c8c93 applies facing deltas on this increment too.
        e.prog = M.speed[e.row][0];
        for (let i = 0; i < e.prog >> 8; i++) this.curveStep(e, i, true);
        // 0x4060a0 return 4: only a boundary step aligns a free turret,
        // using the hull's current facing before graphics turning.
        if (e.dir1 !== undefined && !e.autoTarget) e.wantDir1 = e.dir;
        return;
      }
      case 5:
      case 6:
        this.advanceCurve(e, true);
        if (e.prog >= M.speed[e.row][1] >> 1) {
          e.movementCheckpoint = true;
          e.mv = e.mv === 5 ? 2 : 0;
        }
    }
  },
  // 0x4060a0 on no step (−1) or a budget wait (−2): at the goal the move is over; otherwise the
  // unit retries in its 32-tick slot, and after 7 failures (+0x6f, not counted for gathering, boarding,
  // exploring, harassing or answering a call for help) it is given Stop. Neutral Abominables
  // give up at once.
  stuck(e, d) {
    const c = this.cellOf(e);
    if (d === -1 && c.x === e.goal.x && c.y === e.goal.y) return this.restMove(e, true);
    // The first failed moving plan changes pathStatus 3 → 2, restores acquisition and
    // the static block, and clears the counter. It is not one of the seven failed retries.
    if (e.pathStatus === 3) {
      e.mv = 0;
      e.stuck = 0;
      e.pathInterrupted = true;
      e.waypoints = [];
      this.movementStatus(e, 2);
      return;
    }
    const kind = e.order?.kind,
      exempt = ['gather', 'board', 'explore', 'harass'].includes(kind) || (kind === 'attack' && e.order.resume);
    if (d === -1 && !exempt) e.stuck = (e.stuck ?? 0) + 1;
    if ((e.stuck ?? 0) < 7 && !(e.type === 50 && e.owner === 8)) return;
    e.stuck = 0;
    // A neutral Abominable keeps its order and tries again (0x4060a0 only cleans up).
    this.cleanupOrder(e);
    if (!(e.type === 50 && e.owner === 8)) e.order = null;
    e.goal = null;
    this.restMove(e, true);
  },
  mineOn(c) {
    return this.minedCell(c.x, c.y);
  },
  // 0x4cbe70: hold the next cell (occupancy bit 0x4000000 / 0x8000000) from now on.
  reserve(e, d) {
    e.from = { ...e.at };
    e.next = { x: e.at.x + DIR_DX[d], y: e.at.y + DIR_DY[d] };
    this.syncUnitCells(e);
  },
  // Curve (facing a → direction b) and its speed row at the unit's speed index.
  setCurve(e, a, b) {
    const M = this.moveTables(),
      speed = Math.min(
        15,
        this.type(e).speed + this.researchBonus(e, 'speed') + this.abilitySpeed(e) + this.cargoSpeed(e),
      );
    e.curve = a * 8 + b;
    e.row = M.rows[e.curve] * 16 + speed;
  },
  advanceCurve(e, turn) {
    const M = this.moveTables(),
      from = e.prog >> 8;
    e.prog = (e.prog + M.speed[e.row][0]) & 0xffff;
    for (let i = from; i < e.prog >> 8; i++) this.curveStep(e, i, turn);
  },
  curveStep(e, i, turn) {
    const [dx, dy, df] = this.moveTables().step(e.curve, i);
    e.px += dx;
    e.py += dy;
    e.x = e.px / 48;
    e.y = e.py / 24;
    if (turn && df) e.dir = e.wantDir = (e.dir + df) & 15;
  },
  // Movement over (state 0): `done` drops the route, else (a budget wait) it is kept.
  restMove(e, done = false) {
    // Arriving (0x4060a0) sets the idle animation, ending a fire animation too.
    if (done) delete e.fireAnimEnd;
    if (e.at && e.mv >= 2) {
      e.x = Math.round(e.x);
      e.y = Math.round(e.y);
    }
    e.mv = 0;
    e.next = e.from = null;
    e.stopAt = false;
    if (done) e.path = [];
    e.occ = { x: Math.round(e.x), y: Math.round(e.y) };
    e.at = { ...e.occ };

    // 0x4060a0 registers a unit that comes to rest (0x4f4800).
    this.movementStatus(e, 0);
  },
  // MOVE section (loader 0x4c7670): `u32 blobSize; i32 path[4][8][8]; u8 rowSel[4][8][8];
  // {u16 inc, u16 len}[8][16]; blob` — only terrain class 0 has curves.
  moveTables() {
    if (this.moveCache) return this.moveCache;
    if (!this.moveData) throw new Error('Original MOVE data is required for unit movement');
    const bytes = this.moveData,
      v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
      blob = 4 + 0x700;
    return (this.moveCache = {
      paths: Array.from({ length: 64 }, (_, i) => v.getInt32(4 + i * 4, true)),
      rows: Array.from(bytes.subarray(4 + 0x400, 4 + 0x440)),
      speed: Array.from({ length: 128 }, (_, i) => [v.getUint16(4 + 0x500 + i * 4, true), v.getUint16(4 + 0x502 + i * 4, true)]),
      step: (c, i) => {
        const o = blob + v.getInt32(4 + c * 4, true) + i * 2;
        if (o + 2 > bytes.byteLength) return [0, 0, 0];
        const w = v.getUint16(o, true);
        return [((w & 0x3f) ^ 0x20) - 0x20, (((w >> 6) & 0x3f) ^ 0x20) - 0x20, ((w >> 12) ^ 8) - 8];
      },
    });
  },
  // 16 facings, 0 = north, 4 = east, in map-cell space (native facing = 2 × cell direction).
  // Native 0x4d8290/0x4d9830: each graphics part steps its facing one sixteenth
  // the shorter way every (flags & 0x3e0) >> 5 ticks (Explorer on nitro: (flags & 0x3c0) >> 6).
  face(e, dx, dy, key = 'wantDir') {
    if (dx || dy) e[key] = movementFacing(dx, dy);
  },
  turnDelay(e, slot) {
    const f = this.type(e).graphics?.[slot]?.flags || 0;
    return e.type === 2 && e.active ? (f & 0x3c0) >> 6 : (f & 0x3e0) >> 5;
  },
  turnPart(e, cur, want, wait, slot) {
    if (e[want] === undefined || e[want] === e[cur]) return;
    e[wait] = ((e[wait] ?? 0) + 1) & 31;
    if (e[wait] < this.turnDelay(e, slot)) return;
    e[wait] = 0;
    // 0x4d8290 resolves an exact half turn by the numeric facing order.
    const delta = e[want] - e[cur], step = delta < 0 ? (delta <= -8 ? 1 : -1) : (delta >= 8 ? -1 : 1);
    e[cur] = (e[cur] + step) & 15;
  },
  turn(e) {
    this.turnPart(e, 'dir', 'wantDir', 'turnWait', 0);
    if (e.dir1 !== undefined) {
      if (e.wantDir1 === undefined) e.wantDir1 = e.dir1;
      // Heavy Tank part 1 starts without the native independent-turn flag.
      if (e.type !== 7) this.turnPart(e, 'dir1', 'wantDir1', 'turnWait1', 1);
    }
  },
};
