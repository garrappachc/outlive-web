// Native path search (movement object DAT_00596eb8, 0x4c75c0–0x4cc300). Cells are indexed
// x·256 + y like the original. Searches are bucketed Dijkstra (256 buckets on cost & 0xff, a
// 4095-node pool) over two layers (0 air, 1 ground): a step costs the cell's path cost (1, +10
// near fires and clouds) plus, for unit routes, a direction bias toward the target (0x55e75c).
// Past the first step only the static blocking mask counts — terrain, buildings and units
// standing still; units on the move are seen only next to the searcher. Searches share a node
// budget of 0x800 per tick. Methods of Simulation (mixed into its prototype in simulation.mjs).
import { DIR_DX, DIR_DY } from './movement.mjs';

const N = 0x10000,
  POOL = 0x1000,
  BUDGET = 0x800;
// Expansion order (0x55e71c / 0x55e85c): diagonals first.
const ORDER = [1, 3, 5, 7, 0, 2, 4, 6],
  // Trace-back order (0x55e8f4) and the mode-6 walk back (0x55e878 downwards).
  BACK = [0, 2, 4, 6, 1, 3, 5, 7],
  DOWN = [6, 4, 2, 0, 7, 5, 3, 1];
// 0x55e75c: extra cost per direction; row = (|dy| < |dx|) + ((ty < y) + (tx < x)·2)·2.
const BIAS = [
  5, 5, 2, 0, 0, 0, 2, 5, 2, 0, 0, 0, 2, 5, 5, 5, 0, 0, 2, 5, 5, 5, 2, 0, 2, 0, 0, 0, 2, 5, 5, 5,
  5, 5, 2, 0, 0, 0, 2, 5, 2, 5, 5, 5, 2, 0, 0, 0, 0, 0, 2, 5, 5, 5, 2, 0, 2, 5, 5, 5, 2, 0, 0, 0,
];
// Straight-line steps (0x55e6ec on error < 0, 0x55e6f4 otherwise) by quadrant
// (dx > 0)·4 + (dy > 0)·2 + (|dy| < |dx|).
const AXIS = [0, 6, 4, 6, 0, 2, 4, 2],
  DIAGONAL = [7, 7, 5, 5, 1, 1, 3, 3];
// Ring r around a cell (0x4c9380 / 0x4cb630 / 0x4fc800): clockwise from (−r, −r).
export function* ring(r) {
  for (let d = -r; d < r; d++) yield [d, -r];
  for (let d = -r; d < r; d++) yield [r, d];
  for (let d = r; d > -r; d--) yield [d, r];
  for (let d = r; d > -r; d--) yield [-r, d];
}
const biasRow = (x, y, tx, ty) =>
  (Math.abs(y - ty) < Math.abs(x - tx) ? 1 : 0) + ((ty < y ? 1 : 0) + (tx < x ? 2 : 0)) * 2;

export const pathfinding = {
  pf() {
    return (this.pfState ??= {
      dist: new Uint16Array(N),
      dir: new Uint16Array(N),
      next: new Uint16Array(POOL),
      px: new Uint8Array(POOL),
      py: new Uint8Array(POOL),
      buckets: new Uint16Array(256),
      quads: new Uint8Array(1024),
      free: 1,
      open: 0,
      cursor: 0,
      cur: 0,
    });
  },
  layer(e) {
    return e && this.airborne(e) ? 0 : 1;
  },
  // Live occupancy (bits 0x4000000 / 0x8000000 and terrain 0x3000): what the first step sees.
  liveBlocked(layer, x, y) {
    if (!this.inMap(x, y) || this.edge(x, y)) return true;
    const i = y * this.map.width + x;
    if (layer === 0) return this.unitCells?.has(this.map.width * this.map.height + i) ?? false;
    return this.blocked(x, y) || (this.unitCells?.has(i) ?? false);
  },
  // Static direction byte (+0xb00): updated when blockers are added/removed.
  staticBlocked(layer, x, y, direction) {
    return !!(this.staticDirections[layer * N + x * 256 + y] & (1 << direction));
  },
  // Path cost (+0x20b00): 1, +10 within radius 1 of a burning tree (ground) and within the radius
  // of a gas, radioactive or leak cloud (both layers), at most 250 (0x4cba00 / 0x4cbad0).
  // Apply each event separately: saturation deliberately loses excess increments.
  changePathCost(layer, x, y, radius, amount) {
    const w = this.map.width, h = this.map.height;
    for (const [dx, dy] of this.disc(radius)) {
      const cx = x + dx, cy = y + dy;
      if (!this.inMap(cx, cy)) continue;
      const i = layer * w * h + cy * w + cx;
      this.pathCosts[i] = Math.max(1, Math.min(250, this.pathCosts[i] + amount));
    }
  },
  // Only for older saves, which did not store the native cost arrays.
  restoreLegacyPathCosts() {
    this.pathCosts.fill(1);
    for (const e of this.entities)
      if (e.hp > 0 && (e.fire === 5 || e.fire === 6))
        this.changePathCost(1, Math.round(e.x), Math.round(e.y), 1, 10);
    for (const c of this.clouds) this.cloudPathCost(c, 10);
  },
  pathCost(layer, x, y) {
    if (!this.inMap(x, y)) return 1;
    return this.pathCosts?.[layer * this.map.width * this.map.height + y * this.map.width + x] ?? 1;
  },
  // GUARD_MSK disc lists (fog object +0x68226): cells of the radius-r disc in mask order.
  disc(r) {
    this.discs ??= [];
    if (!this.discs[r]) {
      const cells = [];
      for (let dx = -16; dx < 16; dx++)
        for (let dy = -16; dy < 16; dy++) if (this.inRange({ x: 0, y: 0 }, { x: dx, y: dy }, r)) cells.push([dx, dy]);
      this.discs[r] = cells;
    }
    return this.discs[r];
  },

  // ---- bucket queue ------------------------------------------------------------------------------
  pfReset(sx, sy) {
    const P = this.pf();
    P.dist.fill(0xffff);
    P.dir.fill(0xffff);
    P.dist[sx * 256 + sy] = 0;
    P.cur = 0;
    P.open = 0;
    P.cursor = 0;
    P.free = 1;
    P.buckets.fill(0);
    for (let i = 1; i < POOL - 1; i++) P.next[i] = i + 1;
    P.next[POOL - 1] = 0;
  },
  pfPush(x, y, b) {
    const P = this.pf(),
      node = P.free;
    // ponytail: an exhausted pool drops the node; the original reuses node 0 and corrupts a bucket.
    if (!node) return;
    P.free = P.next[node];
    P.next[node] = P.buckets[b];
    P.px[node] = x;
    P.py[node] = y;
    P.buckets[b] = node;
    P.open++;
  },
  pfPop() {
    const P = this.pf();
    while (!P.buckets[P.cursor]) P.cursor = (P.cursor + 1) & 0xff;
    const node = P.buckets[P.cursor];
    P.buckets[P.cursor] = P.next[node];
    P.next[node] = P.free;
    P.free = node;
    P.open--;
    return node;
  },

  // ---- unit routes (0x4c8fa0) --------------------------------------------------------------------
  // 0x4c9c70: search from the unit's cell until (tx, ty) is reached.
  searchPath(e, tx, ty) {
    const P = this.pf(),
      layer = this.layer(e),
      flat = e.order?.kind === 'airstrike',
      { x: sx, y: sy } = this.cellOf(e);
    this.pfReset(sx, sy);
    let found = false,
      row = biasRow(sx, sy, tx, ty);
    for (const d of ORDER) {
      const x = sx + DIR_DX[d],
        y = sy + DIR_DY[d];
      if (this.liveBlocked(layer, x, y)) continue;
      const w = BIAS[row * 8 + d] + (flat ? 1 : this.pathCost(layer, x, y));
      P.dist[x * 256 + y] = w;
      P.dir[x * 256 + y] = d;
      this.pfPush(x, y, (P.cursor + w) & 0xff);
      P.cur = w;
      if (x === tx && y === ty) found = true;
    }
    P.cursor = 1;
    while (P.open > 0 && !found) {
      const node = this.pfPop(),
        x = P.px[node],
        y = P.py[node];
      P.cur = P.dist[x * 256 + y];
      const first = P.dir[x * 256 + y] & 0xff;
      row = biasRow(x, y, tx, ty);
      for (const d of ORDER) {
        const nx = x + DIR_DX[d],
          ny = y + DIR_DY[d];
        if (this.staticBlocked(layer, x, y, d)) continue;
        const w = BIAS[row * 8 + d] + (flat ? 1 : this.pathCost(layer, nx, ny)) + P.cur;
        if (w >= P.dist[nx * 256 + ny]) continue;
        P.dist[nx * 256 + ny] = w;
        P.dir[nx * 256 + ny] = first;
        this.pfPush(nx, ny, (P.cursor - P.cur + w) & 0xff);
        if (nx === tx && ny === ty) found = true;
      }
      this.pathBudget = (this.pathBudget ?? 0) + 1;
    }
    return found;
  },
  // 0x4cbd20: walk back from (tx, ty) along falling costs of the same first step, leaving a
  // waypoint every ninth cell; returns that first step.
  traceBack(e, tx, ty) {
    const P = this.pf(),
      start = this.cellOf(e),
      first = P.dir[tx * 256 + ty];
    P.dir[start.x * 256 + start.y] = first & 0xff;
    let x = tx,
      y = ty,
      k = 0;
    while (x !== start.x || y !== start.y) {
      if (++k > 8) {
        k = 0;
        e.waypoints.unshift({ x, y });
      }
      let best = P.dist[x * 256 + y],
        nx = -1,
        ny = -1;
      for (const d of BACK) {
        const cx = x + DIR_DX[d],
          cy = y + DIR_DY[d];
        if (!this.inMap(cx, cy)) continue;
        const v = P.dist[cx * 256 + cy];
        if (v < best && P.dir[cx * 256 + cy] === first) {
          best = v;
          nx = cx;
          ny = cy;
        }
      }
      if (nx < 0) break;
      x = nx;
      y = ny;
    }
    return first;
  },
  // 0x4cb630: the searched cell nearest (x, y) by ring, ties to the one nearest (fx, fy).
  nearestReached(x, y, fx, fy) {
    const P = this.pf(),
      w = this.map.width,
      h = this.map.height;
    for (let r = 1; r < 256; r++) {
      let best = null;
      for (const [dx, dy] of ring(r)) {
        const cx = x + dx,
          cy = y + dy;
        if (cx <= 0 || cy <= 0 || cx >= w - 1 || cy >= h - 1 || P.dist[cx * 256 + cy] === 0xffff) continue;
        const m = Math.abs(dx) + Math.abs(dy),
          d = Math.abs(cx - fx) + Math.abs(cy - fy);
        if (!best || m < best.m || (m === best.m && d < best.d)) best = { x: cx, y: cy, m, d };
      }
      if (best) return best;
    }
    return { x: fx, y: fy };
  },
  // 0x4c99d0: the Bresenham line (state kept on the unit, restarted when e.lineFresh) to (tx, ty);
  // the first step must be free right now, later ones of static blockers and extra path cost.
  traceClear(e, tx, ty) {
    const c = this.cellOf(e),
      layer = this.layer(e),
      flat = e.order?.kind === 'airstrike';
    if (e.lineFresh || !e.line) {
      e.lineFresh = false;
      let q = 0,
        major = tx - c.x;
      if (major < 1) major = Math.abs(major);
      else q = 4;
      let minor = ty - c.y;
      if (minor < 1) minor = Math.abs(minor);
      else q += 2;
      if (minor < major) q += 1;
      else [major, minor] = [minor, major];
      e.line = { a: AXIS[q], b: DIAGONAL[q], err: minor * 2 - major, incB: (minor - major) * 2, incA: minor * 2 };
    }
    const L = e.line,
      err0 = L.err;
    let err = err0,
      x = c.x,
      y = c.y;
    for (let k = 0; ; k++) {
      const d = err < 0 ? L.a : L.b;
      err += err < 0 ? L.incA : L.incB;
      const nx = x + DIR_DX[d],
        ny = y + DIR_DY[d];
      const stop = k === 0 ? this.liveBlocked(layer, nx, ny) : this.staticBlocked(layer, x, y, d);
      x = nx;
      y = ny;
      // A stale line can pass beside its target and leave the map; natively the unclamped
      // cell reads then hit neighbouring memory and block it, so off the map is blocked.
      if ((!flat && this.pathCost(layer, x, y) > 1) || stop || !this.inMap(x, y)) return -1;
      if (x === tx && y === ty) {
        L.err = err0 + (err0 < 0 ? L.incA : L.incB);
        return err0 < 0 ? L.a : L.b;
      }
    }
  },
  // 0x4c8fa0: the next step toward the head waypoint (else the goal): −1 none (there, or no
  // way), −2 wait for the node budget (first plans only), else a direction 0–7.
  followWaypoints(e, first) {
    e.waypoints ??= [];
    const c = this.cellOf(e);
    let t = e.waypoints[0] ?? e.goal;
    if (t.x === c.x && t.y === c.y) {
      e.waypoints.shift();
      t = e.waypoints[0] ?? e.goal;
    }
    t = this.approach(e, t);
    if (t.x === c.x && t.y === c.y) return -1;
    let d = this.traceClear(e, t.x, t.y);
    if (d >= 0) return d;
    if (first && (this.pathBudget ?? 0) > BUDGET) return -2;
    const found = this.searchPath(e, t.x, t.y);
    if (!this.pf().cur) return -1;
    if (!found) {
      t = this.nearestReached(e.goal.x, e.goal.y, c.x, c.y);
      if (t.x === c.x && t.y === c.y) return -1;
      e.waypoints = [{ x: t.x, y: t.y }];
    }
    e.lineFresh = true;
    return this.traceBack(e, t.x, t.y);
  },
  // Start of each 15 Hz tick: the shared budget recovers 0x800 nodes.
  pathTick() {
    this.pathBudget = Math.max(0, (this.pathBudget ?? 0) - BUDGET);
  },

  // 0x4cb170: the same cost buckets as the area search, without the direction bias.
  // The 50 limit counts enqueues (including improved distances), not candidate cells.
  // Finish expanding the current node before checking it. Only cost-1 cells can be chosen;
  // expensive cells may be crossed to find an exit from a fire/cloud.
  fleeCell(e) {
    const P = this.pf(),
      layer = this.layer(e),
      { x: sx, y: sy } = this.cellOf(e),
      candidates = [];
    this.pfReset(sx, sy);
    let enqueued = 0;
    const push = (x, y, distance) => {
      this.pfPush(x, y, (P.cursor - P.cur + distance) & 0xff);
      enqueued++;
      if (this.pathCost(layer, x, y) === 1) candidates.push({ x, y });
    };
    for (const d of ORDER) {
      const x = sx + DIR_DX[d], y = sy + DIR_DY[d];
      if (this.liveBlocked(layer, x, y)) continue;
      const cost = this.pathCost(layer, x, y);
      P.dist[x * 256 + y] = cost;
      push(x, y, cost);
    }
    P.cursor = 1;
    while (P.open && enqueued < 50) {
      const node = this.pfPop(), x = P.px[node], y = P.py[node];
      P.cur = P.dist[x * 256 + y];
      for (const d of ORDER) {
        const nx = x + DIR_DX[d], ny = y + DIR_DY[d];
        if (!this.inMap(nx, ny)) continue;
        const distance = P.cur + this.pathCost(layer, nx, ny), i = nx * 256 + ny;
        if (distance >= P.dist[i]) continue;
        if (!this.staticBlocked(layer, x, y, d)) push(nx, ny, distance);
        P.dist[i] = distance;
      }
      this.pathBudget = (this.pathBudget ?? 0) + 1;
    }
    return candidates.length ? candidates[this.random(candidates.length)] : null;
  },

  // ---- area searches (0x4ca1a0) -------------------------------------------------------------------
  // Modes 0 (humans: Refinery, HQ) and 1 (robots: Purification Plant, Control Center): the
  // gatherer's depot, found on the cells next to those the search reaches. Score = ore stock
  // (twice for the HQ / Control Center) + capacity · distance / 32, lowest wins; the search
  // stops once something is found and it has spread past cost 23. 2 reach (x, y) — the goal adjusted like a gatherer's — returning the cost there;
  // 4 reach (x, y) from a cell (the target adjusted toward it); 5 mark the quads reached from a
  // cell (start moved to free ground); 6 reach (x, y) without crossing a quad of known enemy
  // ground fire. A negative limit makes every step cost 1 and bounds the search by it.
  // Returns 0 when it fails.
  pathSearch(e, mode, tx = 0, ty = 0, limit = 0, sx = 0, sy = 0) {
    const P = this.pf(),
      layer = this.layer(e);
    if (mode <= 1 && !this.typeCount(mode ? 39 : 15, e.owner) && !this.typeCount(mode ? 36 : 12, e.owner)) return 0;
    if (mode === 2 || mode === 6) {
      const at = this.occupiedCell(e);
      if (at.x === tx && at.y === ty) return 1;
      ({ x: tx, y: ty } = this.approach(e, { x: tx, y: ty }, true));
      if (at.x === tx && at.y === ty) return 1;
    } else if (mode === 3) {
      // 0x4ca1a0: unit reachability used by the computer, deferred over budget.
      if ((this.pathBudget ?? 0) > BUDGET) return 0;
      P.quads.fill(layer === 0 ? 1 : 0);
      if (layer === 0) return 1;
      const at = this.occupiedCell(e);
      P.quads[(at.x >> 3) * 32 + (at.y >> 3)] = 1;
    } else if (mode === 4) {
      if (sx === tx && sy === ty) return 1;
      ({ x: tx, y: ty } = this.gatherSpot(tx, ty, sx, sy));
      if (sx === tx && sy === ty) return 1;
    } else if (mode === 5) {
      ({ x: sx, y: sy } = this.freeGround(sx, sy));
      P.quads.fill(0);
      // 0x4ca414 writes unshifted cell coordinates, unlike mode 3. Preserve the
      // original write, including its spill into the adjacent air direction grid.
      const i = sx * 32 + sy;
      if (i < 1024) P.quads[i] = 1;
      else this.staticDirections[i - 1024] = 1;
    }
    if (e) ({ x: sx, y: sy } = this.cellOf(e));
    let best = 0,
      bestScore = 0x7fffffff;
    const depot = (x, y, d) => {
      const o = this.entity(this.footprintIds?.[y * this.map.width + x]),
        types = mode ? [39, 36] : [15, 12];
      if (!o || o.hp <= 0 || !types.includes(o.type) || o.owner !== e.owner || this.isConstructionSite(o) || o.demolishing || this.locked(o)) return;
      const v = ((o.stock ?? 0) * (o.type === types[1] ? 2 : 1) + (Math.imul(this.type(o).oreCapacity, d) >>> 5)) >>> 0;
      if (v < bestScore) {
        bestScore = v;
        best = o.id;
      }
    };
    const unit = limit < 0,
      bound = Math.abs(limit),
      area = mode === 3 || mode === 5,
      cost = (x, y) => (unit ? 1 : this.pathCost(layer, x, y)),
      mark = (x, y) => (P.quads[(x >> 3) * 32 + (y >> 3)] = 1);
    this.pfReset(sx, sy);
    for (const d of ORDER) {
      const x = sx + DIR_DX[d],
        y = sy + DIR_DY[d],
        c = cost(x, y);
      if (mode <= 1) {
        if (this.inMap(x, y)) depot(x, y, c);
      } else if (!area && x === tx && y === ty) return 1;
      if (this.liveBlocked(layer, x, y)) continue;
      if (area) mark(x, y);
      P.dist[x * 256 + y] = c;
      this.pfPush(x, y, (P.cursor + c) & 0xff);
    }
    P.cursor = 1;
    while (P.open > 0) {
      const node = this.pfPop(),
        x = P.px[node],
        y = P.py[node];
      P.cur = P.dist[x * 256 + y];
      for (const d of ORDER) {
        const nx = x + DIR_DX[d],
          ny = y + DIR_DY[d],
          w = cost(nx, ny) + P.cur;
        if (P.dist[nx * 256 + ny] <= w) continue;
        const open = !this.staticBlocked(layer, x, y, d);
        if (mode <= 1) {
          if (this.inMap(nx, ny)) depot(nx, ny, w);
          if (best && P.cur > 0x17) return best;
        } else if (area) {
          if (open) mark(nx, ny);
          if (bound && bound <= P.cur) return 1;
        } else if (nx === tx && ny === ty) {
          return mode === 6 ? this.safeWalk(e, tx, ty, sx, sy) : P.cur;
        } else if (bound && bound <= P.cur) return 0;
        if (open) this.pfPush(nx, ny, (P.cursor - P.cur + w) & 0xff);
        P.dist[nx * 256 + ny] = w;
      }
      this.pathBudget = (this.pathBudget ?? 0) + 1;
    }
    return mode <= 1 ? best : area ? 1 : 0;
  },
  // Mode 6 (0x4cae0f): walking back from the target, a step into a quad other than the start's
  // and the target's where the owner knows enemy ground fire fails the route.
  safeWalk(e, tx, ty, sx, sy) {
    const P = this.pf(),
      k = this.know(e.owner),
      cur = P.cur;
    let x = tx,
      y = ty;
    while (x !== sx || y !== sy) {
      let best = 0xffff,
        lx = x,
        ly = y;
      for (const d of DOWN) {
        const v = P.dist[(x + DIR_DX[d]) * 256 + y + DIR_DY[d]];
        if (v < best) {
          best = v;
          lx = x + DIR_DX[d];
          ly = y + DIR_DY[d];
        }
      }
      const away = q => (lx >> 3) !== (q.x >> 3) || (ly >> 3) !== (q.y >> 3);
      if (away({ x: sx, y: sy }) && away({ x: tx, y: ty }) && k.quads[(lx >> 3) * 32 + (ly >> 3)].eDpsG) return 0;
      if (lx === x && ly === y) break;
      x = lx;
      y = ly;
    }
    return cur;
  },
  // 0x4cb080: after a mode-5 search, a quad counts as reached when it was marked, holds more
  // than 47 free ground cells and the search got to every one of them. Cells past the map edge
  // read as free terrain the search never reached (the cell grid is zero-filled beyond the map),
  // so a quad straddling the edge fails.
  quadReached(qx, qy) {
    const P = this.pf();
    if (!P.quads[qx * 32 + qy]) return false;
    let n = 0;
    for (let x = qx * 8; x < qx * 8 + 8; x++)
      for (let y = qy * 8; y < qy * 8 + 8; y++) {
        if (!this.inMap(x, y)) return false;
        if (this.rough(x, y) || this.liveBlocked(1, x, y)) continue;
        if (P.dist[x * 256 + y] === 0xffff) return false;
        n++;
      }
    return n > 0x2f;
  },
  // 0x4fc800: the first cell, ring by ring, with no object, no water/cliff and not held.
  freeGround(x, y) {
    if (this.groundCellFree(x, y)) return { x, y };
    for (let r = 1; r < 0xff; r++)
      for (const [dx, dy] of ring(r)) {
        const cx = x + dx,
          cy = y + dy;
        if (this.groundCellFree(cx, cy))
          return { x: cx, y: cy };
      }
    return { x, y };
  },
  // 0x4fd170: the ground occupant id and reservation both matter; aircraft do not.
  groundCellFree(x, y) {
    return !this.liveBlocked(1, x, y) && !this.occupants.has(y * this.map.width + x);
  },
  // 0x4fc660: aircraft placement ignores ground occupants and single terrain flags.
  freeAir(x, y) {
    const free = (cx, cy) => !this.liveBlocked(0, cx, cy) &&
      !(this.terrain[cy * this.map.width + cx] & 4) &&
      !this.occupants.has(this.map.width * this.map.height + cy * this.map.width + cx);
    if (free(x, y)) return { x, y };
    for (let r = 1; r < 255; r++) for (const [dx, dy] of ring(r))
      if (free(x + dx, y + dy)) return { x: x + dx, y: y + dy };
    return { x, y };
  },
  // 0x4c9700: a held target moves to the nearest ring cell that is free, holds scraps or a tree,
  // or is the unit's own cell (ties to the one nearest (fx, fy)).
  gatherSpot(x, y, fx, fy) {
    const ok = (cx, cy) => this.clearable(cx, cy) || !this.liveBlocked(1, cx, cy);
    if (ok(x, y)) return { x, y };
    for (let r = 1; r < 256; r++) {
      let best = null;
      for (const [dx, dy] of ring(r)) {
        const cx = x + dx,
          cy = y + dy;
        if (cx <= 0 || cy <= 0 || cx >= this.map.width - 1 || cy >= this.map.height - 1) continue;
        if (!ok(cx, cy) && (cx !== fx || cy !== fy)) continue;
        const m = Math.abs(dx) + Math.abs(dy),
          d = Math.abs(cx - fx) + Math.abs(cy - fy);
        if (!best || m < best.m || (m === best.m && d < best.d)) best = { x: cx, y: cy, m, d };
      }
      if (best) return best;
    }
    return { x, y };
  },
  // Scraps (0x100) or a tree (0xe0–0xfe) on the cell: gatherers and builders may target it.
  clearable(x, y) {
    const e = this.entityAt(x, y);
    return !!e && (e.type === 0x100 || (e.type >= 0xe0 && e.type <= 0xfe));
  },
  // Actual ground occupant, including blocking footprint cells (occupancy id bits 0xfff).
  entityAt(x, y) {
    const i = y * this.map.width + x;
    return this.entity(this.occupants?.get(i) ?? this.footprintIds?.[i]) ?? null;
  },
};
