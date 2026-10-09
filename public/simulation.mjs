// Browser simulation. Rules marked "native" were recovered from Outlive.exe;
// see docs/MECHANICS.md for addresses. Pathfinding and AI are still new code.
import { TARGET, weaponEnabled } from './combat.mjs';
// Native clock: 120 Hz timer (0x52c2b0); default speed 2 → 8 timer units per
// simulation tick (table 0x55f788) = 15 ticks/s. Every 3rd tick also runs the
// slow update (0x401000): production, construction, economy, target scans.
export const TICKS_PER_SECOND = 15;
export const STEP_SECONDS = 1 / TICKS_PER_SECOND;
export const SLOW_EVERY = 3;
// MOVE section speed curves: ticks to cross one map cell for speed index 0–15.
export const MOVE_TICKS = [52, 48, 44, 40, 36, 32, 28, 24, 20, 16, 12, 8, 8, 8, 4, 4];
export const BUILDINGS = new Set([
  ...Array.from({ length: 13 }, (_, i) => 12 + i),
  ...Array.from({ length: 13 }, (_, i) => 36 + i),
]);
export const BUILDERS = new Set([0, 25]);
export const GATHERERS = new Set([1, 31]);
export const AIR = new Set([8, 9, 10, 11, 32, 33, 34, 35]);
export const FACTORIES = {
  12: [0, 1, 8, 50],
  13: [0, 1, 2, 3, 4, 5, 6, 7],
  14: [8, 9, 10],
  36: [25, 31, 32],
  37: [25, 26, 27, 31, 32, 33],
  38: [28, 29, 30, 34, 35],
};
export const BUILD_LIST = {
  0: [12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24],
  25: [36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48],
};
export const DEPOTS = new Set([12, 15, 36, 39]),
  EXTRACTORS = new Set([16, 40]),
  PROCESSORS = new Set([17, 41]),
  MINE = 255,
  SCRAPS = 256;
export const COLORS = [
  '#d5d5d5',
  '#ff6666',
  '#6496fa',
  '#66e3e8',
  '#7edf78',
  '#e0da60',
  '#cc76e1',
  '#ec9861',
];
export const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
// Native 0x435880: maintenance keeps 25% of a value and scales the rest.
export const maintained = (value, level) => {
  const base = Math.floor((value * 25) / 100);
  return base + Math.floor(((value - base) * level) / 100);
};
// Native 0x500260 table 0x55f070: building efficiency by HP quarter, floor 25%.
const HP_EFFICIENCY = [64, 192, 192, 256, 256];
const ORE_DIVISOR = [60, 90, 40],
  REFINE_DIVISOR = 40; // tables 0x55f79c / 0x55f7a0

export function findPath(width, height, start, end, blocked) {
  const sx = clamp(Math.round(start.x), 0, width - 1),
    sy = clamp(Math.round(start.y), 0, height - 1),
    ex = clamp(Math.round(end.x), 0, width - 1),
    ey = clamp(Math.round(end.y), 0, height - 1);
  const origin = sy * width + sx,
    target = ey * width + ex;
  if (origin === target) return [{ x: ex, y: ey }];
  const previous = new Int32Array(width * height).fill(-1),
    scores = new Float64Array(width * height).fill(Infinity),
    closed = new Uint8Array(width * height);
  const heap = [];
  function push(id, score) {
    let i = heap.length;
    heap.push({ id, score });
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p].score <= score) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  }
  function pop() {
    const first = heap[0],
      last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      while (true) {
        let c = i * 2 + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1].score < heap[c].score) c++;
        if (heap[c].score >= heap[i].score) break;
        [heap[i], heap[c]] = [heap[c], heap[i]];
        i = c;
      }
    }
    return first.id;
  }
  scores[origin] = 0;
  push(origin, 0);
  let nearest = origin,
    best = distance({ x: sx, y: sy }, { x: ex, y: ey });
  while (heap.length) {
    const id = pop();
    if (closed[id]) continue;
    closed[id] = 1;
    const x = id % width,
      y = Math.floor(id / width),
      d = Math.hypot(ex - x, ey - y);
    if (d < best) {
      best = d;
      nearest = id;
    }
    if (id === target) {
      nearest = id;
      break;
    }
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ]) {
      const nx = x + dx,
        ny = y + dy,
        n = ny * width + nx;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height || closed[n] || blocked(nx, ny)) continue;
      if (dx && dy && (blocked(x + dx, y) || blocked(x, y + dy))) continue;
      // Native cell transitions take the same time in every direction.
      const cost = scores[id] + 1;
      if (cost < scores[n]) {
        scores[n] = cost;
        previous[n] = id;
        push(n, cost + Math.max(Math.abs(ex - nx), Math.abs(ey - ny)));
      }
    }
  }
  const path = [];
  for (let n = nearest; n !== origin && n !== -1; n = previous[n])
    path.push({ x: n % width, y: Math.floor(n / width) });
  return path.reverse();
}

export class Simulation {
  // rangeMask: GUARD_MSK's first 16 KiB (mask[r][dx+16][dy+16]); circles if absent.
  constructor(map, types, { player = 0, ai = true, fog = true, rangeMask = null } = {}) {
    this.map = map;
    this.types = new Map(types.map(t => [t.id, t]));
    this.player = player;
    this.ai = ai;
    this.fog = fog;
    this.rangeMask = rangeMask;
    this.players = map.players.map(p => ({
      ...p,
      credits: p.credits ?? 10000,
      energy: 0,
      demand: 0,
      defeated: false,
      maintenance: 100,
      upkeep: 0,
    }));
    this.entities = [];
    this.nextId = 1;
    this.time = 0;
    this.tickCount = 0;
    this.slowCount = 0;
    this.accumulator = 0;
    this.events = [];
    this.effects = [];
    this.result = null;
    this.paused = false;
    this.visible = new Uint8Array(map.width * map.height);
    this.explored = new Uint8Array(map.width * map.height);
    for (const o of map.objects) {
      if (!this.types.has(o.type)) continue;
      const e = this.add(o.type, o.owner, o.x, o.y),
        hp = o.raw?.[0] + (o.raw?.[1] << 8);
      if (hp > 0) e.hp = Math.min(hp, e.maxHp);
      // Mines and the extractors/processors that replace them carry richness (raw[4]) and ore type (raw[8]).
      if (o.type === MINE || EXTRACTORS.has(o.type) || PROCESSORS.has(o.type)) {
        e.richness = o.raw?.[4] || 45;
        e.oreType = o.raw?.[8] ?? 0;
      }
      if (o.type === SCRAPS) e.resource = e.hp * (this.type(e).scrapPerHp || 200);
    }
    this.refreshObstacles();
    this.refreshFog();
    this.updatePower();
  }
  type(e) {
    return this.types.get(e.type);
  }
  airborne(e) {
    return this.type(e).ground === false;
  }
  targetClass(e) {
    return BUILDINGS.has(e.type) ? TARGET.building : this.airborne(e) ? TARGET.air : TARGET.ground;
  }
  weapons(e, target = null) {
    return (this.type(e).weapons || []).filter(
      w =>
        weaponEnabled(this.type(e), w, this.players[e.owner]?.research) &&
        (!target || (w.targetMask & this.targetClass(target)) !== 0),
    );
  }
  canAttack(e, target) {
    return (
      target &&
      target.hp > 0 &&
      target.owner < 8 &&
      target.owner !== e.owner &&
      this.weapons(e, target).length > 0
    );
  }
  // Native 0x4f81f0: cell offsets tested against the GUARD_MSK disc for r<16.
  inRange(a, b, r) {
    const dx = Math.round(b.x) - Math.round(a.x),
      dy = Math.round(b.y) - Math.round(a.y);
    if (Math.abs(dx) > r || Math.abs(dy) > r) return false;
    if (r >= 16) return true;
    return this.rangeMask
      ? this.rangeMask[r * 1024 + (dx + 16) * 32 + dy + 16] === 1
      : dx * dx + dy * dy <= (r + 0.5) ** 2;
  }
  canSee(owner, target) {
    return (
      !this.fog ||
      target.owner === owner ||
      this.owned(owner).some(e => this.inRange(e, target, this.type(e).sightRange ?? 0))
    );
  }
  add(type, owner, x, y, extra = {}) {
    const t = this.types.get(type);
    if (!t) throw new Error(`Unknown type ${type}`);
    const e = {
      id: this.nextId++,
      type,
      owner,
      x,
      y,
      hp: t.hp || 100,
      maxHp: t.hp || 100,
      dir: 0,
      order: null,
      path: [],
      seg: 0,
      queue: [],
      cooldowns: [0, 0],
      progress: 1,
      cargo: 0,
      stock: 0,
      maint: 100,
      autoTarget: null,
      ...extra,
    };
    if (type === SCRAPS) e.resource = e.hp * (t.scrapPerHp || 200);
    // Units start with a random facing (native 0x4d1870 uses its RNG; a hash of the id here).
    if (!BUILDINGS.has(type) && t.graphics?.[0]?.flags & 1 && extra.dir === undefined) {
      e.dir = (e.id * 7 + 3) % 16;
      const g1 = t.graphics[1];
      if (g1?.width && g1.flags & 1 && g1.flags & 0x20) e.dir1 = e.dir;
    }
    this.entities.push(e);
    return e;
  }
  entity(id) {
    return this.entities.find(e => e.id === id && e.hp > 0);
  }
  owned(owner = this.player) {
    return this.entities.filter(e => e.owner === owner && e.hp > 0);
  }
  notify(text) {
    this.events.push({ text, time: this.time });
    if (this.events.length > 30) this.events.shift();
  }
  // Native 0x4d3ec0: payload 700 is a 6×8 occupancy mask; mask cell (c,r) is map cell (x+c−3, y+r−4).
  cells(type, x, y) {
    const m = this.types.get(type)?.footprintMask,
      out = [];
    if (!m?.some(Boolean)) return [{ x: Math.round(x), y: Math.round(y) }];
    m.forEach((v, i) => {
      if (v) out.push({ x: Math.round(x) + Math.floor(i / 8) - 3, y: Math.round(y) + (i % 8) - 4 });
    });
    return out;
  }
  refreshObstacles() {
    this.obstacles = new Uint8Array(this.map.width * this.map.height);
    for (const e of this.entities) {
      if (e.hp <= 0 || e.type === SCRAPS || (!BUILDINGS.has(e.type) && e.owner !== 8)) continue;
      for (const c of this.cells(e.type, e.x, e.y))
        if (c.x >= 0 && c.y >= 0 && c.x < this.map.width && c.y < this.map.height)
          this.obstacles[c.y * this.map.width + c.x] = 1;
    }
  }
  blocked(x, y) {
    return (
      x < 0 ||
      y < 0 ||
      x >= this.map.width ||
      y >= this.map.height ||
      this.obstacles[y * this.map.width + x] === 1
    );
  }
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
  }
  issue(ids, kind, target, owner = this.player) {
    const selected = ids.map(id => this.entity(id)).filter(e => e && e.owner === owner);
    let accepted = 0;
    selected.forEach((e, index) => {
      if (kind === 'attack' && (!this.canAttack(e, target) || !this.canSee(owner, target))) return;
      if (kind === 'repair' && target?.progress < 1) {
        if (target.owner !== owner || !BUILD_LIST[e.type]?.includes(target.type)) return;
        const previous = this.entity(target.builderId);
        if (previous?.order?.targetId === target.id) {
          previous.order = null;
          previous.path = [];
        }
        target.builderId = e.id;
        e.order = { kind: 'build', targetId: target.id };
        this.pathTo(e, target);
        accepted++;
        return;
      }
      accepted++;
      if (kind === 'stop' || kind === 'hold') {
        e.order = kind === 'hold' ? { kind: 'hold' } : null;
        e.path = [];
        return;
      }
      if (BUILDINGS.has(e.type) && kind !== 'attack') {
        if (target) e.rally = { x: target.x, y: target.y };
        return;
      }
      e.order = {
        kind,
        targetId: target?.id ?? null,
        x: target?.x ?? e.x,
        y: target?.y ?? e.y,
        origin: { x: e.x, y: e.y },
      };
      const dest = { x: e.order.x, y: e.order.y };
      if (selected.length > 1 && !target?.id) {
        dest.x += (index % 3) - 1;
        dest.y += Math.floor(index / 3);
      }
      if (!BUILDINGS.has(e.type)) this.pathTo(e, dest);
    });
    if (kind === 'attack' && !accepted && owner === this.player)
      this.notify('No selected unit can attack that target.');
    return accepted;
  }
  canPlace(type, x, y, owner = this.player) {
    if (!BUILDINGS.has(type) || !this.players[owner]) return false;
    const mining = EXTRACTORS.has(type) || PROCESSORS.has(type),
      mine = mining ? this.mineAt({ x, y }) : null;
    if (mining && !mine) return false;
    const mineCells = mine ? this.cells(MINE, mine.x, mine.y).map(c => c.x + ',' + c.y) : [];
    return this.cells(type, mine ? mine.x : x, mine ? mine.y : y).every(
      c =>
        c.x >= 0 &&
        c.y >= 0 &&
        c.x < this.map.width &&
        c.y < this.map.height &&
        (!this.blocked(c.x, c.y) || mineCells.includes(c.x + ',' + c.y)),
    );
  }
  mineAt(p) {
    return this.nearest(p, e => e.type === MINE, 2);
  }
  // Construction pays as HP rises (native 0x4e38c0), so only affordability is checked here.
  build(builderId, type, x, y, owner = this.player) {
    const builder = this.entity(builderId),
      p = this.players[owner];
    if (!builder || builder.owner !== owner || !BUILD_LIST[builder.type]?.includes(type))
      return 'Select a Builder or Morpher.';
    if (p.credits < this.types.get(type).cost) return 'Not enough credits.';
    if (!this.canPlace(type, x, y, owner))
      return EXTRACTORS.has(type) || PROCESSORS.has(type)
        ? 'Place this building on a mine.'
        : 'Choose clear ground.';
    builder.order = { kind: 'construct', type, x: Math.round(x), y: Math.round(y) };
    this.pathTo(builder, builder.order);
    return true;
  }
  // On arrival the full cost is paid (Builder 0x4e3060, Morpher 0x4e2730) and the
  // building starts at 1/8 HP. A Morpher becomes the building, which then builds
  // itself (0x4e1210); a human building only grows while its Builder stays (0x4e38c0).
  startConstruction(builder, p) {
    const { type, x, y } = builder.order,
      t = this.types.get(type),
      robot = builder.type === 25;
    if (distance(builder, { x, y }) >= (t.footprint || 1) / 2 + 2) {
      if (!builder.path.length) this.pathTo(builder, { x, y });
      return;
    }
    if (!this.canPlace(type, x, y, builder.owner)) {
      builder.order = null;
      if (builder.owner === this.player) this.notify('Construction site is blocked.');
      return;
    }
    if (p.credits < t.cost) {
      builder.order = null;
      if (builder.owner === this.player) this.notify('Not enough credits.');
      return;
    }
    const mine = EXTRACTORS.has(type) || PROCESSORS.has(type) ? this.mineAt({ x, y }) : null;
    p.credits -= t.cost;
    const building = this.add(type, builder.owner, mine?.x ?? x, mine?.y ?? y, {
      progress: 1 / 8,
      hp: Math.max(1, Math.floor(t.hp / 8)),
      selfBuild: robot,
      builderId: robot ? null : builder.id,
      ...(mine && { richness: mine.richness, oreType: mine.oreType }),
    });
    if (mine) mine.hp = 0; // ponytail: the mine is not restored if the building is destroyed.
    if (robot) {
      builder.hp = 0;
      builder.order = null;
    } else {
      builder.order = { kind: 'build', targetId: building.id };
      builder.path = [];
    }
    this.refreshObstacles();
  }
  produce(factoryId, type, owner = this.player) {
    const f = this.entity(factoryId),
      p = this.players[owner],
      t = this.types.get(type);
    if (!f || f.owner !== owner || f.progress < 1 || !FACTORIES[f.type]?.includes(type))
      return 'Select the required factory.';
    if (p.credits < t.cost) return 'Not enough credits.';
    if (f.queue.length >= 8) return 'Production queue full.';
    p.credits -= t.cost;
    f.queue.push({ type, progress: 0, cost: t.cost });
    return true;
  }
  cancel(factoryId) {
    const f = this.entity(factoryId);
    if (f?.owner !== this.player) return;
    const item = f.queue.pop();
    if (item) this.players[this.player].credits += item.cost;
  }
  // Humans, native 0x42dd10: a building joins every grid whose building lies inside both
  // sight discs; grids merge transitively. Ratio = grid supply / grid demand.
  updatePower() {
    const done = this.entities.filter(
      e => e.hp > 0 && e.owner < 8 && e.progress >= 1 && BUILDINGS.has(e.type),
    );
    const parent = new Map(done.map(e => [e.id, e.id])),
      root = id => {
        while (parent.get(id) !== id) id = parent.get(id);
        return id;
      };
    // Robots (faction 1) share one wireless grid per player (0x42dc90, grid 0xf0+owner).
    const wireless = new Map();
    for (const e of done)
      if (this.type(e).faction === 1) {
        if (wireless.has(e.owner)) parent.set(root(e.id), root(wireless.get(e.owner)));
        else wireless.set(e.owner, e.id);
      }
    for (let i = 0; i < done.length; i++)
      for (let j = i + 1; j < done.length; j++) {
        const a = done[i],
          b = done[j];
        if (
          a.owner === b.owner &&
          this.type(a).faction !== 1 &&
          this.type(b).faction !== 1 &&
          this.inRange(a, b, Math.min(this.type(a).sightRange, this.type(b).sightRange))
        )
          parent.set(root(a.id), root(b.id));
      }
    const grids = new Map();
    for (const p of this.players) {
      p.energy = 0;
      p.demand = 0;
    }
    for (const e of done) {
      const t = this.type(e),
        g = grids.get(root(e.id)) || { supply: 0, demand: 0 };
      g.supply += t.powerSupply || 0;
      g.demand += t.powerDemand || 0;
      grids.set(root(e.id), g);
      const p = this.players[e.owner];
      if (p) {
        p.energy += t.powerSupply || 0;
        p.demand += t.powerDemand || 0;
      }
    }
    for (const e of done) {
      const g = grids.get(root(e.id));
      e.power = g.demand ? Math.max(64, Math.floor((g.supply * 256) / g.demand)) : 256;
    }
  }
  efficiency(e) {
    return Math.min(e.power ?? 256, HP_EFFICIENCY[Math.floor((e.hp * 4) / e.maxHp)]);
  }
  refreshFog() {
    this.visible.fill(this.fog ? 0 : 1);
    if (this.fog)
      for (const e of this.owned()) {
        const r = this.type(e).sightRange ?? 0,
          cx = Math.round(e.x),
          cy = Math.round(e.y);
        for (let y = Math.max(0, cy - r); y <= Math.min(this.map.height - 1, cy + r); y++)
          for (let x = Math.max(0, cx - r); x <= Math.min(this.map.width - 1, cx + r); x++)
            if (this.inRange(e, { x, y }, r)) this.visible[y * this.map.width + x] = 1;
      }
    for (let i = 0; i < this.visible.length; i++) if (this.visible[i]) this.explored[i] = 1;
  }
  seen(e) {
    return (
      e.owner === this.player ||
      !!this.visible[
        clamp(Math.round(e.y), 0, this.map.height - 1) * this.map.width +
          clamp(Math.round(e.x), 0, this.map.width - 1)
      ]
    );
  }
  nearest(e, predicate, max = Infinity) {
    let best = null;
    for (const other of this.entities) {
      if (other.hp <= 0 || !predicate(other)) continue;
      const d = distance(e, other);
      if (d < max) {
        max = d;
        best = other;
      }
    }
    return best;
  }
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
  }
  // 16 facings, 0 = north, 4 = east, measured in screen pixels (cells are 48×24).
  // Native 0x4d8290/0x4d9830: each graphics part steps its facing one sixteenth
  // the shorter way every (flags & 0x3e0) >> 5 ticks (Explorer on nitro: (flags & 0x3c0) >> 6).
  face(e, dx, dy, key = 'wantDir') {
    if (dx || dy) e[key] = (Math.round(Math.atan2(dy * 24, dx * 48) / (Math.PI / 8)) + 20) % 16;
  }
  turnDelay(e, slot) {
    const f = this.type(e).graphics?.[slot]?.flags || 0;
    return Math.max(1, e.type === 2 && e.nitro ? (f & 0x3c0) >> 6 : (f & 0x3e0) >> 5);
  }
  turnPart(e, cur, want, wait, slot) {
    if (e[want] === undefined || e[want] === e[cur]) {
      e[wait] = 0;
      return;
    }
    if (++e[wait] < this.turnDelay(e, slot)) return;
    e[wait] = 0;
    const d = (e[want] - e[cur] + 16) % 16;
    e[cur] = (e[cur] + (d < 8 ? 1 : 15)) % 16;
  }
  turn(e) {
    this.turnPart(e, 'dir', 'wantDir', 'turnWait', 0);
    if (e.dir1 !== undefined) {
      if (e.wantDir1 === undefined) e.wantDir1 = e.wantDir;
      this.turnPart(e, 'dir1', 'wantDir1', 'turnWait1', 1);
    }
  }
  // Native 0x4da650 (fire) and 0x415270 (impact): maintained damage minus
  // maintained armor, never below 1. Cooldowns count 15 Hz ticks.
  shoot(e, target, weapon) {
    if (e.cooldowns[weapon.slot] > 0) return;
    const unitScale = (x, u) => (BUILDINGS.has(u.type) ? x : maintained(x, u.maint ?? 100));
    const damage = Math.max(
      1,
      unitScale(weapon.damage, e) - unitScale(this.type(target).armor || 0, target),
    );
    target.hp -= damage;
    e.cooldowns[weapon.slot] = weapon.delayTicks;
    e.fired = { tick: this.tickCount, slot: weapon.slot };
    if (!BUILDINGS.has(e.type))
      this.face(e, target.x - e.x, target.y - e.y, e.dir1 !== undefined ? 'wantDir1' : 'wantDir');
    this.effects.push({
      x: e.x,
      y: e.y,
      tx: target.x,
      ty: target.y,
      time: 0.14,
      type: e.type,
      weaponSlot: weapon.slot,
      projectile: weapon.projectile,
    });
    if (target.hp <= 0) {
      this.effects.push({ x: target.x, y: target.y, time: 0.8, explosion: true });
      if (target.owner === this.player) this.notify(`${this.type(target).name} lost.`);
      this.refreshObstacles();
    }
  }
  step(dt) {
    if (this.paused || this.result) return;
    if (!Number.isFinite(dt) || dt <= 0) return;
    this.accumulator += Math.min(dt, 0.25);
    while (this.accumulator + 1e-9 >= STEP_SECONDS && !this.result) {
      this.accumulator = Math.max(0, this.accumulator - STEP_SECONDS);
      this.tick();
    }
  }
  tick() {
    this.time += STEP_SECONDS;
    this.tickCount++;
    this.effects = this.effects.filter(f => (f.time -= STEP_SECONDS) > 0);
    if (this.tickCount % SLOW_EVERY === 0) this.slowTick();
    if (this.ai && this.tickCount % 60 === 0) this.think();
    for (const e of this.entities) {
      if (e.hp <= 0 || e.owner === 8) continue;
      e.cooldowns = e.cooldowns.map(c => Math.max(0, c - 1));
      this.turn(e);
      if (e.progress < 1) continue;
      const t = this.type(e),
        order = e.order,
        target = order?.targetId ? this.entity(order.targetId) : null;
      let enemy = null;
      if (order?.kind === 'attack' && this.canAttack(e, target) && this.canSee(e.owner, target)) {
        enemy = target;
        order.x = target.x;
        order.y = target.y;
      } else if (
        e.autoTarget &&
        this.canAttack(e, e.autoTarget) &&
        (!order || ['hold', 'patrol', 'attackMove'].includes(order.kind))
      )
        enemy = e.autoTarget;
      if (e.dir1 !== undefined && !enemy) e.wantDir1 = e.wantDir ?? e.dir;
      if (enemy) {
        if (this.inRange(e, enemy, t.attackRange)) {
          e.path = [];
          e.seg = 0;
          e.from = null;
          for (const weapon of this.weapons(e, enemy)) {
            if (enemy.hp <= 0) break;
            this.shoot(e, enemy, weapon);
          }
          continue;
        }
        if (!BUILDINGS.has(e.type) && order?.kind !== 'hold' && !e.path.length)
          this.pathTo(e, enemy);
      }
      if (!BUILDINGS.has(e.type)) this.travel(e);
      if (order?.kind === 'patrol' && !e.path.length) {
        const end = order.origin;
        order.origin = { x: e.x, y: e.y };
        this.pathTo(e, end);
      }
      if (order && ['move', 'attackMove'].includes(order.kind) && !e.path.length) e.order = null;
      if (order?.kind === 'attack' && !target) {
        e.order = null;
        e.path = [];
      }
    }
  }
  // 5 Hz update (native 0x401000).
  slowTick() {
    const scan = this.slowCount++ & 3;
    this.updatePower();
    if (this.slowCount % 2 === 0) this.refreshFog();
    for (const e of this.entities) {
      if (e.hp <= 0 || e.owner === 8) continue;
      const t = this.type(e),
        p = this.players[e.owner];
      if (!p) continue;
      if (e.progress < 1) {
        this.construct(e, t, p);
        continue;
      }
      // Native auto-targeting runs for one quarter of the units per slow tick.
      if ((e.id & 3) === scan && this.weapons(e).length)
        e.autoTarget = this.nearest(
          e,
          n => this.canAttack(e, n) && this.inRange(e, n, t.sightRange) && this.canSee(e.owner, n),
        );
      if (e.queue.length) this.manufacture(e, t, p);
      if (DEPOTS.has(e.type) && e.stock > 0) this.refine(e, t, p);
      if (PROCESSORS.has(e.type)) this.process(e, t, p);
      if (e.order?.kind === 'construct') this.startConstruction(e, p);
      if (e.order?.kind === 'repair') this.repair(e, p);
      if (e.order?.kind === 'gather' && GATHERERS.has(e.type)) this.gather(e, t, p);
      // Unit maintenance drifts toward the player's affordable level (native 0x435360).
      if (!BUILDINGS.has(e.type)) {
        if (e.maint < p.maintenance && this.slowCount % 30 === 0) e.maint++;
        else if (e.maint > p.maintenance && this.slowCount % 6 === 0) e.maint--;
      }
    }
    this.upkeep();
    if (this.slowCount % 10 === 0) {
      for (const p of this.players) p.defeated = !this.owned(p.id).some(e => e.type < 52);
      if (this.players[this.player].defeated) this.result = 'Defeat';
      else if (this.players.filter(p => p.id !== this.player).every(p => p.defeated))
        this.result = 'Victory';
    }
  }
  // Native 0x4e38c0: HP rises by maxHP/buildTicks per slow tick; cost is paid
  // pro rata and construction pauses while the owner cannot pay.
  construct(e, t, p) {
    const builder = e.selfBuild ? null : this.entity(e.builderId);
    if (
      !e.selfBuild &&
      (builder?.order?.kind !== 'build' ||
        builder.order.targetId !== e.id ||
        distance(builder, e) >= (t.footprint || 1) / 2 + 2)
    )
      return;
    if (builder) {
      const q = (e.x >= builder.x ? 2 : 0) + (e.y >= builder.y ? 1 : 0);
      builder.wantDir = [14, 10, 2, 6][q];
      builder.craneAnim = [3, 2, 3, 2][q];
      builder.workTick = this.tickCount;
    }
    e.progress = Math.min(1, e.progress + 1 / Math.max(1, t.productionTicks));
    e.hp = Math.max(e.hp, Math.floor(e.maxHp * e.progress));
    if (e.progress === 1) {
      if (builder) {
        builder.order = null;
        builder.path = [];
      }
      if (e.owner === this.player) this.notify(`${t.name} complete.`);
    }
  }
  // Native 0x4e0900: progress += maxHP·efficiency/buildTicks; done after buildTicks slow ticks at full power.
  manufacture(e, t, p) {
    const q = e.queue[0],
      qt = this.types.get(q.type);
    q.progress = Math.min(
      1,
      q.progress + this.efficiency(e) / 256 / Math.max(1, qt.productionTicks),
    );
    if (q.progress < 1) return;
    // Units leave at the factory's exit cell (payload 0x358/0x35a, used by 0x4e0900).
    const sx = Math.round(e.x) + (t.spawnX || 0),
      sy = Math.round(e.y) + (t.spawnY || 0);
    let spawn = null;
    for (let r = 0; r <= 8 && !spawn; r++)
      for (let y = -r; y <= r && !spawn; y++)
        for (let x = -r; x <= r && !spawn; x++)
          if ((Math.abs(x) === r || Math.abs(y) === r) && !this.blocked(sx + x, sy + y))
            spawn = { x: sx + x, y: sy + y };
    if (!spawn) return;
    const unit = this.add(q.type, e.owner, spawn.x, spawn.y, { maint: p.maintenance });
    e.queue.shift();
    if (e.rally) this.issue([unit.id], 'move', e.rally, e.owner);
    if (e.owner === this.player) this.notify(`${qt.name} ready.`);
  }
  // Native 0x4ee180: oreRate·efficiency/256 ore per slow tick; 40 ore = 1 credit.
  refine(e, t, p) {
    const ore = Math.min(e.stock, Math.floor((t.oreRate * this.efficiency(e)) / 256)),
      total = (e.refineCarry || 0) + ore;
    e.stock -= ore;
    p.credits += Math.floor(total / REFINE_DIVISOR);
    e.refineCarry = total % REFINE_DIVISOR;
  }
  // Native 0x4edbb0/0x4ed6f0: oreRate·richness·efficiency/25600 ore per slow
  // tick; richness falls by 1 per `depletion` ore, never below 25.
  mine(b, t) {
    const ore = Math.floor((t.oreRate * (b.richness || 0) * this.efficiency(b)) / 25600);
    if (b.richness > 25) {
      b.mined = (b.mined || 0) + ore;
      if (b.mined >= t.depletion) {
        b.mined -= t.depletion;
        b.richness--;
      }
    }
    return { ore, oreType: b.oreType || 0 };
  }
  process(e, t, p) {
    const { ore, oreType } = this.mine(e, t),
      total = (e.oreCarry || 0) + ore,
      div = ORE_DIVISOR[oreType] ?? 60;
    p.credits += Math.floor(total / div);
    e.oreCarry = total % div;
  }
  repair(e, p) {
    const target = this.entity(e.order.targetId);
    if (!target || target.hp >= target.maxHp) {
      e.order = null;
      return;
    }
    if (distance(e, target) >= (this.type(target).footprint || 1) / 2 + 2) {
      if (!e.path.length) this.pathTo(e, target);
      return;
    }
    const tt = this.type(target),
      gain = Math.min(
        target.maxHp - target.hp,
        Math.max(1, Math.floor(target.maxHp / Math.max(1, tt.productionTicks))),
      ),
      cost = Math.floor((tt.cost * gain) / target.maxHp);
    if (cost > p.credits) return;
    p.credits -= cost;
    target.hp += gain;
  }
  // Gatherers load at the extractor, unload unloadRate ore per slow tick (native 0x4e6670 / 0x4e6a90).
  gather(e, t, p) {
    const order = e.order,
      source = this.entity(order.sourceId || order.targetId);
    if (source) order.sourceId = source.id;
    else if (e.cargo > 0) order.unloading = true;
    else {
      e.order = null;
      return;
    }
    if (e.cargo >= t.cargo || order.unloading) {
      const depot = this.nearest(
        e,
        n => n.owner === e.owner && n.progress >= 1 && DEPOTS.has(n.type),
      );
      if (!depot) return;
      if (!order.unloading) {
        order.unloading = true;
        this.pathTo(e, depot);
      }
      if (distance(e, depot) < (this.type(depot).footprint || 1) / 2 + 2) {
        const moved = Math.min(e.cargo, t.unloadRate, this.type(depot).oreCapacity - depot.stock);
        e.cargo -= moved;
        depot.stock += moved;
        depot.receivingTick = e.workTick = this.tickCount;
        if (e.cargo <= 0) {
          e.cargo = 0;
          order.unloading = false;
          if (source) this.pathTo(e, source);
          else e.order = null;
        }
      } else if (!e.path.length) this.pathTo(e, depot);
      return;
    }
    if (distance(e, source) >= (this.type(source).footprint || 1) / 2 + 2) {
      if (!e.path.length) this.pathTo(e, source);
      return;
    }
    if (source.type === SCRAPS) {
      const amount = Math.min(source.resource, t.cargo - e.cargo);
      e.cargo += amount;
      source.resource -= amount;
      if (source.resource <= 0) {
        source.hp = 0;
        this.refreshObstacles();
        order.unloading = e.cargo > 0;
      } else
        source.hp = Math.max(1, Math.ceil(source.resource / (this.type(source).scrapPerHp || 200)));
    } else if (source.owner === e.owner && source.progress >= 1 && EXTRACTORS.has(source.type)) {
      e.cargo = Math.min(t.cargo, e.cargo + this.mine(source, this.type(source)).ore);
      source.loadingTick = e.workTick = this.tickCount;
    }
    if (e.cargo >= t.cargo) order.unloading = false;
  }
  // Native 0x435360/0x4355e0: each unit costs cost·maintenance/900000 credits per
  // slow tick; when credits run short the player's maintenance level falls.
  upkeep() {
    for (const p of this.players) {
      const owed = this.owned(p.id)
        .filter(e => !BUILDINGS.has(e.type) && ![11, 49, 50].includes(e.type) && e.type < 52)
        .reduce((s, e) => s + (this.type(e).cost * 100) / 900000, 0);
      p.upkeep = (p.upkeep || 0) + owed;
      const due = Math.floor(p.upkeep);
      if (due <= p.credits) {
        p.credits -= due;
        p.upkeep -= due;
        p.maintenance = 100;
      } else {
        p.maintenance = due ? Math.floor((100 * p.credits) / due) : 100;
        p.credits = 0;
        p.upkeep = 0;
      }
    }
  }
  think() {
    for (const p of this.players) {
      if (p.id === this.player || p.defeated) continue;
      const owned = this.owned(p.id),
        robot = owned.some(e => e.type >= 25 && e.type <= 48),
        builder = owned.find(e => BUILDERS.has(e.type) && !e.order);
      const home = owned.find(e => [12, 36].includes(e.type)) || owned[0];
      if (!home) continue;
      let needed = null;
      if (!owned.some(e => e.type === (robot ? 36 : 12))) needed = robot ? 36 : 12;
      else if (p.energy < p.demand + 80) needed = robot ? 47 : 22;
      else if (!owned.some(e => e.type === (robot ? 37 : 13))) needed = robot ? 37 : 13;
      if (builder && needed !== null) {
        outer: for (let r = 5; r <= 12; r++)
          for (let dy = -r; dy <= r; dy += 2)
            for (let dx = -r; dx <= r; dx += 2)
              if (this.canPlace(needed, home.x + dx, home.y + dy, p.id)) {
                this.build(builder.id, needed, home.x + dx, home.y + dy, p.id);
                break outer;
              }
      }
      for (const f of owned.filter(e => FACTORIES[e.type] && e.queue.length < 2)) {
        const want = BUILDERS.has(builder?.type)
          ? [13, 37].includes(f.type)
            ? robot
              ? 26
              : 6
            : null
          : robot
            ? 25
            : 0;
        if (want !== null && FACTORIES[f.type].includes(want)) this.produce(f.id, want, p.id);
      }
      for (const g of owned.filter(e => GATHERERS.has(e.type) && !e.order)) {
        const source = this.nearest(
          g,
          n => (n.owner === p.id && EXTRACTORS.has(n.type) && n.progress >= 1) || n.type === SCRAPS,
        );
        if (source) this.issue([g.id], 'gather', source, p.id);
      }
      if (this.time > 45) {
        const force = owned.filter(
          e =>
            !BUILDINGS.has(e.type) &&
            !BUILDERS.has(e.type) &&
            !GATHERERS.has(e.type) &&
            this.weapons(e).length &&
            !e.order,
        );
        const target = this.nearest(home, n => n.owner === this.player);
        if (target && force.length >= 3)
          this.issue(
            force.map(e => e.id),
            'attackMove',
            target,
            p.id,
          );
      }
    }
  }
  save() {
    return JSON.stringify({
      version: 2,
      map: this.map.source.filename,
      player: this.player,
      players: this.players,
      entities: this.entities.map(({ autoTarget, ...e }) => ({
        ...e,
        autoTargetId: autoTarget?.id,
      })),
      nextId: this.nextId,
      time: this.time,
      tickCount: this.tickCount,
      slowCount: this.slowCount,
      accumulator: this.accumulator,
      ai: this.ai,
      fog: this.fog,
      explored: [...this.explored],
    });
  }
  load(value) {
    const s = typeof value === 'string' ? JSON.parse(value) : value;
    // Version 1 saves used guessed timings (seconds-based cooldowns); they are not converted.
    if (
      s.version !== 2 ||
      s.map !== this.map.source.filename ||
      !Array.isArray(s.entities) ||
      s.entities.length > 20000 ||
      s.explored.length !== this.explored.length ||
      s.players.length !== this.players.length
    )
      throw new Error('Incompatible save');
    for (const e of s.entities)
      if (
        !this.types.has(e.type) ||
        !Number.isFinite(e.hp) ||
        !Number.isFinite(e.x) ||
        !Number.isFinite(e.y) ||
        e.x < 0 ||
        e.y < 0 ||
        e.x >= this.map.width ||
        e.y >= this.map.height
      )
        throw new Error('Invalid save entity');
    for (const e of s.entities)
      if (
        !Array.isArray(e.cooldowns) ||
        e.cooldowns.length !== 2 ||
        !e.cooldowns.every(c => Number.isInteger(c) && c >= 0)
      )
        throw new Error('Invalid save cooldown');
    if (!Number.isFinite(s.accumulator) || s.accumulator < 0 || s.accumulator >= STEP_SECONDS)
      throw new Error('Invalid save clock');
    this.player = s.player;
    this.players = s.players;
    this.entities = s.entities;
    this.nextId = s.nextId;
    this.time = s.time;
    this.tickCount = s.tickCount;
    this.slowCount = s.slowCount;
    this.accumulator = s.accumulator;
    this.ai = s.ai;
    this.fog = s.fog;
    this.explored.set(s.explored);
    this.result = null;
    for (const e of this.entities) {
      e.autoTarget = this.entities.find(o => o.id === e.autoTargetId) ?? null;
      delete e.autoTargetId;
    }
    this.refreshObstacles();
    this.refreshFog();
    this.updatePower();
  }
}
