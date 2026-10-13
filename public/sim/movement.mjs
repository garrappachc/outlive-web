// Map occupancy, terrain, paths, movement along MOVE timings and facing/turning.
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS, clamp, MOVE_TICKS } from './rules.mjs';
import { ring } from './pathfinding.mjs';

// Map tile word flags (native terrain layer of the cell grid, tested at 0x4c99d0 etc.).
export const TILE_WATER = 0x1000,
  TILE_CLIFF = 0x2000,
  TILE_HIGH = 0x8000;
const GROUND_BLOCKED = 1,
  HIGH_GROUND = 2;
// Native cell directions 0–7 (tables 0x55be50 / 0x55be30): north, then clockwise.
export const DIR_DX = [0, 1, 1, 1, 0, -1, -1, -1],
  DIR_DY = [-1, -1, 0, 1, 1, 1, 0, -1];

export const movement = {
  // Terrain flags per cell: water and cliffs (0x3000) block ground units; 0x8000 is high ground.
  buildTerrain() {
    const { width, height, tiles } = this.map;
    this.terrain = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i++) {
      const tile = tiles[i] ?? 0;
      if (tile & (TILE_WATER | TILE_CLIFF)) this.terrain[i] |= GROUND_BLOCKED;
      if (tile & TILE_HIGH) this.terrain[i] |= HIGH_GROUND;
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
    for (const e of this.entities) {
      if (e.hp <= 0 || (!BUILDINGS.has(e.type) && e.owner !== 8)) continue;
      for (const c of this.cells(e.type, e.x, e.y, true))
        if (this.inMap(c.x, c.y)) this.obstacles[c.y * this.map.width + c.x] = 1;
    }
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
    return e.next ? { x: e.next.x, y: e.next.y } : { x: Math.round(e.x), y: Math.round(e.y) };
  },
  // Units hold their cell in the ground (0x4000000) or air (0x8000000) occupancy bit; the
  // occupant id of a cell it is leaving moves on only when the step ends (0x4cbe70 / 0x4cbf60).
  refreshUnitCells() {
    const n = this.map.width * this.map.height;
    this.unitCells = new Map();
    this.leaving = new Map();
    // Units standing still block their cell in the path mask (0x4cbba0 when a move ends,
    // 0x4cbc60 when one starts).
    this.stillCells = new Int32Array(2 * n);
    for (const e of this.entities) {
      if (e.hp <= 0 || BUILDINGS.has(e.type) || e.carriedBy) continue;
      const c = this.cellOf(e);
      if (!e.path.length && !e.next && this.inMap(c.x, c.y))
        this.stillCells[(this.airborne(e) ? 0 : n) + c.y * this.map.width + c.x] = e.id;
      if (e.owner === 8) continue;
      const layer = this.airborne(e) ? n : 0;
      this.unitCells.set(layer + c.y * this.map.width + c.x, e.id);
      if (e.from)
        this.leaving.set(
          layer + Math.round(e.from.y) * this.map.width + Math.round(e.from.x),
          e.id,
        );
    }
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
  // 0x418a20 (repair): a unit serving an object heads for the footprint work cell with one of
  // `values` (payload 700) nearest to it by Manhattan distance, a free one if any, and has
  // arrived once it stands on one. Scan order is row by row, so ties go to the first.
  workCell(e, type, x, y, values) {
    const m = this.types.get(type)?.footprintMask,
      own = this.cellOf(e);
    let free = null,
      held = null;
    for (let r = 0; r < 8; r++)
      for (let c = 0; c < 6; c++) {
        if (!values.includes(m?.[c * 8 + r])) continue;
        const cx = Math.round(x) + c - 3,
          cy = Math.round(y) + r - 4;
        if (!this.inMap(cx, cy) || this.terrain[cy * this.map.width + cx] & GROUND_BLOCKED)
          continue;
        const d = Math.abs(cx - own.x) + Math.abs(cy - own.y),
          taken = this.blocked(cx, cy) || this.unitCells?.has(cy * this.map.width + cx);
        if (!taken && (!free || d < free.d)) free = { x: cx, y: cy, d };
        if (taken && (!held || d < held.d)) held = { x: cx, y: cy, d };
      }
    if (held?.d === 0) return { arrived: true };
    const cell = free ?? held;
    return cell && { arrived: false, x: cell.x, y: cell.y };
  },
  // Drives a unit onto a work cell; true once it stands on one (and finished its step), null
  // when the object has no such cells.
  serve(e, type, x, y, values) {
    const w = this.workCell(e, type, x, y, values);
    if (!w) return null;
    if (w.arrived) {
      if (e.next) return false;
      e.path = [];
      return true;
    }
    if (!e.path.length || e.goal?.x !== w.x || e.goal?.y !== w.y) this.pathTo(e, w);
    return false;
  },
  // Native 0x4cb170: a flood fill (diagonals first, table 0x55e89c) from the unit's cell, other
  // units counting on the first ring only, stops after 50 cells; one of them is picked at random.
  fleeCell(e) {
    const start = this.cellOf(e),
      w = this.map.width,
      seen = new Set([start.y * w + start.x]),
      queue = [start],
      found = [];
    for (let i = 0; i < queue.length && found.length < 50; i++) {
      const c = queue[i];
      for (const dir of [1, 3, 5, 7, 0, 2, 4, 6]) {
        const x = c.x + DIR_DX[dir],
          y = c.y + DIR_DY[dir];
        if (seen.has(y * w + x) || (i === 0 ? this.taken(e, x, y) : this.impassable(e, x, y)))
          continue;
        seen.add(y * w + x);
        queue.push({ x, y });
        found.push({ x, y });
      }
    }
    return found.length ? found[this.random(found.length)] : null;
  },
  // Order 0x54 ('T', 0x40d140 → case 0x18): run to a flee cell; 0x4df110 queues the interrupted
  // order again (an idle unit walks back to where it stood).
  flee(e, cell = this.fleeCell(e)) {
    if (!cell) return false;
    const home = this.cellOf(e);
    e.order = {
      kind: 'flee',
      x: cell.x,
      y: cell.y,
      resume: e.order ?? { kind: 'move', x: home.x, y: home.y },
    };
    this.pathTo(e, cell);
    return true;
  },
  // Orders set the goal (native +0x4e/+0x4f) and drop the waypoints (0x4c78e0).
  pathTo(e, target) {
    e.goal = {
      x: clamp(Math.round(target.x), 0, this.map.width - 1),
      y: clamp(Math.round(target.y), 0, this.map.height - 1),
    };
    this.route(e);
  },
  route(e) {
    e.waypoints = [];
    e.lineFresh = true;
    // A step under way is finished first; the next one is chosen on arrival.
    if (e.next) {
      e.path = [{ ...e.next }];
      return;
    }
    this.plan(e, true, 1);
  },
  // Native 0x4c7930 asks 0x4c8fa0 for a direction at every cell: `first` plans (state 0) may
  // have to wait for the node budget. `stage` 1 re-plans once the unit faces the step, 4 is a
  // plan made on arrival that the unit just follows.
  plan(e, first, stage) {
    const d = this.followWaypoints(e, first),
      c = this.cellOf(e);
    e.pathWait = d === -2;
    if (d === -2) {
      e.path = [{ x: c.x, y: c.y }];
      return;
    }
    if (d < 0) {
      e.path = [];
      return;
    }
    e.stage = stage;
    e.path = [{ x: c.x + DIR_DX[d], y: c.y + DIR_DY[d] }, ...e.waypoints, this.approach(e, e.goal)];
  },
  // Native 0x4c7930: a unit first turns to face the next cell (facing = 2 × direction),
  // reserves it, then crosses it in MOVE_TICKS[speed] ticks regardless of direction.
  travel(e) {
    // A step once started is always finished, even when the order or path changed meanwhile.
    if (e.next && (e.path[0]?.x !== e.next.x || e.path[0]?.y !== e.next.y))
      e.path.unshift({ ...e.next });
    if (!e.next && e.pathWait && e.goal) this.plan(e, true, 1);
    if (!e.path[0] || (!e.next && !this.startStep(e))) return;
    const target = e.path[0],
      cells = Math.max(Math.abs(target.x - e.from.x), Math.abs(target.y - e.from.y), 1);
    const speed =
      this.type(e).speed +
      this.researchBonus(e, 'speed') +
      this.abilitySpeed(e) +
      this.cargoSpeed(e);
    e.seg += 1 / MOVE_TICKS[Math.min(15, speed)] / cells;
    if (e.seg >= 1 - 1e-9) {
      e.x = target.x;
      e.y = target.y;
      e.path.shift();
      e.seg = 0;
      e.from = null;
      e.next = null;
      // 0x4c7930 state 4: the next direction is asked for as the step ends.
      if (e.goal) this.plan(e, false, 4);
    } else {
      e.x = e.from.x + (target.x - e.from.x) * e.seg;
      e.y = e.from.y + (target.y - e.from.y) * e.seg;
    }
  },
  // Returns true once the unit faces the next cell and may enter it. Once facing the planned
  // step (state 1) the unit plans again from a fresh line (0x4c7930 case 1); a step planned on
  // arrival is just followed unless another unit took the cell. 0x4c7930 then waits while the
  // cell's last occupant is still leaving it.
  startStep(e) {
    let target = e.path[0];
    if (e.goal && !e.pathWait) {
      const taken = this.occupiedByOther(e, target.x, target.y);
      if (taken || ((e.stage ?? 1) === 1 && e.dir === e.wantDir)) {
        e.lineFresh = true;
        this.plan(e, false, 1);
        target = e.path[0];
        if (!target || e.pathWait) return false;
        e.stage = 2;
      }
    }
    this.face(e, target.x - e.x, target.y - e.y);
    if (e.dir !== e.wantDir) {
      if (e.stage === 2) e.stage = 1;
      return false;
    }
    const key = this.cellKey(e, target.x, target.y),
      leaving = this.leaving?.get(key);
    if (leaving !== undefined && leaving !== e.id) return false;
    e.from = { x: e.x, y: e.y };
    e.next = { x: target.x, y: target.y };
    this.unitCells?.set(key, e.id);
    return true;
  },
  // 16 facings, 0 = north, 4 = east, in map-cell space (native facing = 2 × cell direction).
  // Native 0x4d8290/0x4d9830: each graphics part steps its facing one sixteenth
  // the shorter way every (flags & 0x3e0) >> 5 ticks (Explorer on nitro: (flags & 0x3c0) >> 6).
  face(e, dx, dy, key = 'wantDir') {
    if (dx || dy) e[key] = (Math.round(Math.atan2(dy, dx) / (Math.PI / 8)) + 20) % 16;
  },
  turnDelay(e, slot) {
    const f = this.type(e).graphics?.[slot]?.flags || 0;
    return Math.max(1, e.type === 2 && e.active ? (f & 0x3c0) >> 6 : (f & 0x3e0) >> 5);
  },
  turnPart(e, cur, want, wait, slot) {
    if (e[want] === undefined || e[want] === e[cur]) {
      e[wait] = 0;
      return;
    }
    if (++e[wait] < this.turnDelay(e, slot)) return;
    e[wait] = 0;
    const d = (e[want] - e[cur] + 16) % 16;
    e[cur] = (e[cur] + (d < 8 ? 1 : 15)) % 16;
  },
  turn(e) {
    this.turnPart(e, 'dir', 'wantDir', 'turnWait', 0);
    if (e.dir1 !== undefined) {
      if (e.wantDir1 === undefined) e.wantDir1 = e.wantDir;
      this.turnPart(e, 'dir1', 'wantDir1', 'turnWait1', 1);
    }
  },
};
