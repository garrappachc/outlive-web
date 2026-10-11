// Map occupancy, terrain, paths, movement along MOVE timings and facing/turning.
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS, SCRAPS, clamp, MOVE_TICKS } from './rules.mjs';
import { findPath } from './pathfinding.mjs';

// Map tile word flags (native terrain layer of the cell grid, tested at 0x4c99d0 etc.).
export const TILE_WATER = 0x1000,
  TILE_CLIFF = 0x2000,
  TILE_HIGH = 0x8000;
const GROUND_BLOCKED = 1,
  HIGH_GROUND = 2;
// Native cell directions 0–7 (tables 0x55be50 / 0x55be30): north, then clockwise.
export const DIR_DX = [0, 1, 1, 1, 0, -1, -1, -1],
  DIR_DY = [-1, -1, 0, 1, 1, 1, 0, -1];
// Ground units wait this many ticks behind another unit before repathing around it.
const BLOCKED_PATIENCE = 15;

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
      if (blocking ? v === 1 : v) out.push({ x: Math.round(x) + Math.floor(i / 8) - 3, y: Math.round(y) + (i % 8) - 4 });
    });
    return out;
  },
  // Static obstacles: buildings and neutral scenery (not scraps).
  refreshObstacles() {
    this.obstacles = new Uint8Array(this.map.width * this.map.height);
    for (const e of this.entities) {
      if (e.hp <= 0 || e.type === SCRAPS || (!BUILDINGS.has(e.type) && e.owner !== 8)) continue;
      for (const c of this.cells(e.type, e.x, e.y, true))
        if (this.inMap(c.x, c.y)) this.obstacles[c.y * this.map.width + c.x] = 1;
    }
  },
  // True when a ground unit cannot enter the cell (map edge, terrain or a static obstacle).
  blocked(x, y) {
    if (!this.inMap(x, y)) return true;
    const i = y * this.map.width + x;
    return this.obstacles[i] === 1 || (this.terrain[i] & GROUND_BLOCKED) !== 0;
  },
  // Cells held by ground units: the cell each stands in and the one it is entering.
  refreshUnitCells() {
    this.unitCells = new Map();
    for (const e of this.entities) {
      if (e.hp <= 0 || BUILDINGS.has(e.type) || e.owner === 8 || e.carriedBy || this.airborne(e))
        continue;
      this.unitCells.set(Math.round(e.y) * this.map.width + Math.round(e.x), e.id);
      if (e.next) this.unitCells.set(e.next.y * this.map.width + e.next.x, e.id);
    }
  },
  occupiedByOther(e, x, y) {
    const id = this.unitCells?.get(y * this.map.width + x);
    return id !== undefined && id !== e.id;
  },
  pathTo(e, target, { avoidUnits = false } = {}) {
    e.seg = 0;
    e.waited = 0;
    const goal = {
      x: clamp(Math.round(target.x), 0, this.map.width - 1),
      y: clamp(Math.round(target.y), 0, this.map.height - 1),
    };
    if (this.airborne(e)) {
      e.path = [goal];
      return;
    }
    // A blocked goal (a building, a tree) is approached at the nearest open cell around it,
    // skipping cells other units stand on.
    if (this.blocked(goal.x, goal.y)) {
      let best = null;
      for (let r = 1; r <= 6 && !best; r++)
        for (let dy = -r; dy <= r; dy++)
          for (let dx = -r; dx <= r; dx++) {
            const x = goal.x + dx,
              y = goal.y + dy;
            if ((Math.abs(dx) !== r && Math.abs(dy) !== r) || this.blocked(x, y)) continue;
            if (this.occupiedByOther(e, x, y)) continue;
            const d = (x - e.x) ** 2 + (y - e.y) ** 2;
            if (!best || d < best.d) best = { x, y, d };
          }
      if (best) Object.assign(goal, { x: best.x, y: best.y });
    }
    const blocked = avoidUnits
      ? (x, y) =>
          this.blocked(x, y) || ((x !== goal.x || y !== goal.y) && this.occupiedByOther(e, x, y))
      : (x, y) => this.blocked(x, y);
    // Native 0x4c99d0: walk the straight (Bresenham) line when it is clear; search otherwise.
    e.path = this.straightLine(e, goal, blocked) ?? findPath(this.map.width, this.map.height, e, goal, blocked);
  },
  straightLine(from, goal, blocked) {
    let x = Math.round(from.x),
      y = Math.round(from.y);
    const dx = Math.abs(goal.x - x),
      dy = Math.abs(goal.y - y),
      sx = Math.sign(goal.x - x),
      sy = Math.sign(goal.y - y),
      path = [];
    let err = dx - dy;
    while (x !== goal.x || y !== goal.y) {
      const e2 = 2 * err;
      if (e2 > -dy) {
        err -= dy;
        x += sx;
      }
      if (e2 < dx) {
        err += dx;
        y += sy;
      }
      if (blocked(x, y)) return null;
      path.push({ x, y });
    }
    return path;
  },
  // Native 0x4c7930: a unit first turns to face the next cell (facing = 2 × direction),
  // reserves it, then crosses it in MOVE_TICKS[speed] ticks regardless of direction.
  travel(e) {
    const target = e.path[0];
    if (!target) return;
    if (e.seg === 0) {
      if (!this.startStep(e, target)) return;
    }
    const cells = Math.max(Math.abs(target.x - e.from.x), Math.abs(target.y - e.from.y), 1);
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
    } else {
      e.x = e.from.x + (target.x - e.from.x) * e.seg;
      e.y = e.from.y + (target.y - e.from.y) * e.seg;
    }
  },
  // Returns true once the unit faces the next cell and may enter it.
  startStep(e, target) {
    this.face(e, target.x - e.x, target.y - e.y);
    if (e.dir !== e.wantDir) return false;
    if (!this.airborne(e) && this.occupiedByOther(e, target.x, target.y)) {
      // Wait behind the unit in the way; after a while, route around it.
      if (++e.waited > BLOCKED_PATIENCE) {
        const goal = e.path.at(-1);
        this.pathTo(e, goal, { avoidUnits: true });
        if (!e.path.length) e.order = e.order?.kind === 'move' ? null : e.order;
      }
      return false;
    }
    e.waited = 0;
    e.from = { x: e.x, y: e.y };
    if (!this.airborne(e)) {
      e.next = { x: target.x, y: target.y };
      this.unitCells?.set(target.y * this.map.width + target.x, e.id);
    }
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
