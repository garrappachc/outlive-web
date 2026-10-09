// Map occupancy, paths, movement along MOVE timings and facing/turning.
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS, SCRAPS, clamp, MOVE_TICKS } from './rules.mjs';
import { findPath } from './pathfinding.mjs';

export const movement = {
  // Native 0x4d3ec0: payload 700 is a 6×8 occupancy mask; mask cell (c,r) is map cell (x+c−3, y+r−4).
  cells(type, x, y) {
    const m = this.types.get(type)?.footprintMask,
      out = [];
    if (!m?.some(Boolean)) return [{ x: Math.round(x), y: Math.round(y) }];
    m.forEach((v, i) => {
      if (v) out.push({ x: Math.round(x) + Math.floor(i / 8) - 3, y: Math.round(y) + (i % 8) - 4 });
    });
    return out;
  },
  refreshObstacles() {
    this.obstacles = new Uint8Array(this.map.width * this.map.height);
    for (const e of this.entities) {
      if (e.hp <= 0 || e.type === SCRAPS || (!BUILDINGS.has(e.type) && e.owner !== 8)) continue;
      for (const c of this.cells(e.type, e.x, e.y))
        if (c.x >= 0 && c.y >= 0 && c.x < this.map.width && c.y < this.map.height)
          this.obstacles[c.y * this.map.width + c.x] = 1;
    }
  },
  blocked(x, y) {
    return (
      x < 0 ||
      y < 0 ||
      x >= this.map.width ||
      y >= this.map.height ||
      this.obstacles[y * this.map.width + x] === 1
    );
  },
  pathTo(e, target) {
    e.seg = 0;
    if (this.airborne(e)) {
      e.path = [
        {
          x: clamp(Math.round(target.x), 0, this.map.width - 1),
          y: clamp(Math.round(target.y), 0, this.map.height - 1),
        },
      ];
      return;
    }
    e.path = findPath(this.map.width, this.map.height, e, target, (x, y) => this.blocked(x, y));
  },
  // Each map-cell transition takes MOVE_TICKS[speed] ticks regardless of direction (MOVE 0x4c7930).
  travel(e) {
    const target = e.path[0];
    if (!target) return;
    if (!e.from || e.seg === 0) e.from = { x: e.x, y: e.y };
    const cells = Math.max(
      1,
      Math.max(Math.abs(target.x - e.from.x), Math.abs(target.y - e.from.y)),
    );
    e.seg += 1 / (MOVE_TICKS[this.type(e).speed] ?? 16) / cells;
    this.face(e, target.x - e.from.x, target.y - e.from.y);
    if (e.seg >= 1 - 1e-9) {
      e.x = target.x;
      e.y = target.y;
      e.path.shift();
      e.seg = 0;
      e.from = null;
    } else {
      e.x = e.from.x + (target.x - e.from.x) * e.seg;
      e.y = e.from.y + (target.y - e.from.y) * e.seg;
    }
  },
  // 16 facings, 0 = north, 4 = east, measured in screen pixels (cells are 48×24).
  // Native 0x4d8290/0x4d9830: each graphics part steps its facing one sixteenth
  // the shorter way every (flags & 0x3e0) >> 5 ticks (Explorer on nitro: (flags & 0x3c0) >> 6).
  face(e, dx, dy, key = 'wantDir') {
    if (dx || dy) e[key] = (Math.round(Math.atan2(dy * 24, dx * 48) / (Math.PI / 8)) + 20) % 16;
  },
  turnDelay(e, slot) {
    const f = this.type(e).graphics?.[slot]?.flags || 0;
    return Math.max(1, e.type === 2 && e.nitro ? (f & 0x3c0) >> 6 : (f & 0x3e0) >> 5);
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
