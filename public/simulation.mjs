// Skirmish simulation: entity bookkeeping and the 15 Hz / 5 Hz update loop.
// Rules recovered from Outlive.exe are documented in docs/MECHANICS.md; each concern
// lives in ./sim/*.mjs and is mixed into the Simulation prototype below.
import {
  AIR,
  BUILDINGS,
  BUILD_LIST,
  GATHERERS,
  DEPOTS,
  EXTRACTORS,
  PROCESSORS,
  MINE,
  SCRAPS,
  STEP_SECONDS,
  SLOW_EVERY,
  clamp,
  distance,
} from './sim/rules.mjs';
import { movement } from './sim/movement.mjs';
import { pathfinding } from './sim/pathfinding.mjs';
import { combat } from './sim/combat.mjs';
import { power } from './sim/power.mjs';
import { economy } from './sim/economy.mjs';
import { ai } from './sim/ai.mjs';
import { knowledge } from './sim/ai-knowledge.mjs';
import { aiModules } from './sim/ai-modules.mjs';
import { aiDefence } from './sim/ai-defence.mjs';
import { aiAttack } from './sim/ai-attack.mjs';
import { save } from './sim/save.mjs';
import { projectiles } from './sim/projectiles.mjs';
import { research } from './sim/research.mjs';
import { market } from './sim/market.mjs';
import { abilities, ABILITIES } from './sim/abilities.mjs';
import { transport } from './sim/transport.mjs';
import { specials } from './sim/specials.mjs';
import { orders } from './sim/orders.mjs';
import { creatures } from './sim/creatures.mjs';
import { intelligence, INTEL_CENTERS } from './sim/intelligence.mjs';
import { diplomacy } from './sim/diplomacy.mjs';

export * from './sim/rules.mjs';

export class Simulation {
  // rangeMask: GUARD_MSK's first 16 KiB (mask[r][dx+16][dy+16]); circles if absent.
  constructor(
    map,
    types,
    {
      player = 0,
      ai = true,
      difficulty = 1,
      fog = true,
      rangeMask = null,
      move = null,
      research = null,
      market = null,
      intelligence = null,
      seed = 1,
    } = {},
  ) {
    this.map = map;
    this.types = new Map(types.map(t => [t.id, t]));
    this.player = player;
    this.ai = ai;
    // Computer difficulty 0 easy, 1 normal, 2 hard (native byte 0x593c33).
    this.difficulty = difficulty;
    this.fog = fog;
    this.rangeMask = rangeMask;
    // MOVE section bytes (curves and speed rows, 0x4c7670); straight-only stand-ins without it.
    this.moveData = move;
    this.seed = seed >>> 0 || 1;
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
    this.projectiles = [];
    this.beams = [];
    this.sounds = [];
    this.result = null;
    this.paused = false;
    this.initStances();
    this.visible = new Uint8Array(map.width * map.height);
    this.explored = new Uint8Array(map.width * map.height);
    for (const o of map.objects) {
      if (!this.types.has(o.type)) continue;
      const e = this.add(o.type, o.owner, o.x, o.y),
        hp = o.raw?.[0] + (o.raw?.[1] << 8);
      if (hp > 0) e.hp = Math.min(hp, e.hp);
      // Mines and the extractors/processors that replace them carry richness (raw[4]) and ore type (raw[8]).
      if (o.type === MINE || EXTRACTORS.has(o.type) || PROCESSORS.has(o.type)) {
        e.richness = o.raw?.[4] || 45;
        e.oreType = o.raw?.[8] ?? 0;
      }
      if (o.type === SCRAPS) {
        // Native map loader 0x423140 passes raw[4..7] as ore and raw[8] as appearance.
        e.resource = o.raw ? new DataView(Uint8Array.from(o.raw).buffer).getUint32(4, true) :
          e.hp * (this.type(e).scrapPerHp || 200);
        e.hp = Math.min(e.hp, Math.floor(e.resource / this.type(e).scrapPerHp));
        e.oreType = 2;
        e.scrapVariant = (o.raw?.[8] ?? 0) & 3;
      }
    }
    if (research) this.initResearch(research);
    if (market) this.initMarket(market);
    if (intelligence) this.initIntelligence(intelligence);
    this.buildTerrain();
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
  canSee(owner, target) {
    if (this.hidden(target, owner)) return false;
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
      hp: type >= 244 && type <= 254 ? t.fire.burntAt : t.hp || 100,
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
      // Gatherer cargo / depot stock per ore type (+0xa0… / +0xbd…); cargo and stock are the totals.
      ores: [0, 0, 0],
      maint: 100,
      autoTarget: null,
      ...extra,
    };
    if (type === SCRAPS) e.resource = extra.resource ?? e.hp * (t.scrapPerHp || 200);
    // Native 0x4d1870 creates aircraft on the ground (+0x3f = 48 px, the Vampire 24) to rise.
    if (AIR.has(type) && extra.alt === undefined) e.alt = type === 11 ? 24 : 48;
    // Units start with a random facing (native 0x4d1870 uses its RNG; a hash of the id here).
    if (!BUILDINGS.has(type) && t.graphics?.[0]?.flags & 1 && extra.dir === undefined) {
      e.dir = (e.id * 7 + 3) % 16;
      const g1 = t.graphics[1];
      if (g1?.width && g1.flags & 1 && g1.flags & 0x20) e.dir1 = e.dir;
    }
    // createEntity starts an Abominable hatching (state 0x3a); it is not provoked (+0xa1).
    if (type === 50) {
      e.hatch = this.hatchTicks(t);
      e.aggro = 0;
    }
    this.entities.push(e);
    // createEntity (0x4d1870) registers it and enters it in the lists around it; a unit holds its
    // cell at once, so nothing reserves it before the next occupancy refresh.
    if (!BUILDINGS.has(type) && owner !== 8 && !e.carriedBy) this.unitCells?.set(this.cellKey(e, Math.round(x), Math.round(y)), e.id);
    this.syncTargeting(e);
    if (owner < 8) this.aiEvent(owner, 0x13, e.id);
    return e;
  }
  // Entities are append-only in id order (add, save/load), so a binary search finds one.
  entity(id) {
    const a = this.entities;
    if (!Number.isInteger(id)) return undefined;
    let lo = 0,
      hi = a.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (a[mid].id < id) lo = mid + 1;
      else if (a[mid].id > id) hi = mid - 1;
      else return a[mid].hp > 0 ? a[mid] : undefined;
    }
    return undefined;
  }
  owned(owner = this.player) {
    return this.entities.filter(e => e.owner === owner && e.hp > 0);
  }
  // Sound events for the client: SOUND id (+ random variant), positional when `at` is given.
  sound(id, at = null, variants = 1) {
    if (id === undefined || id < 0 || this.sounds.length >= 64) return;
    this.sounds.push({ id, variants, x: at?.x, y: at?.y });
  }
  // Deterministic generator (mulberry32) for native random rolls; returns 0 … n−1.
  random(n) {
    let t = (this.seed = (this.seed + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  }
  // Native 0x4de810 (5 Hz, units only): non-robot units heal payload 0x261 · maintenance / 100
  // HP in 16.16 fixed point up to their maximum; holograms do not.
  regenerate(e, t) {
    if (!e.maint || e.hp >= e.maxHp || t.faction === 1 || e.hologram || !t.regen) return;
    const total = Math.min(
      e.maxHp * 65536,
      Math.floor(e.hp) * 65536 + (e.hpFrac ?? 0) + Math.floor((t.regen * e.maint) / 100),
    );
    e.hp = Math.floor(total / 65536);
    e.hpFrac = total % 65536;
  }
  // A message line (none when null); `sound` is a CONST offset the client plays with it
  // (queueMessage 0x429760, playVoice 0x502200); `chat` also logs it in the Messages history
  // (0x429da0).
  notify(text, sound, chat = false) {
    this.events.push({ text, time: this.time, sound, chat });
    if (this.events.length > 30) this.events.shift();
  }
  // Minimap ping (0x4288b0) for the player: red marks an attacked unit, green good news at a
  // place; the client keeps the native slots and animation and drains this queue.
  ping(x, y, green, unit = null, force = false) {
    (this.pings ??= []).push({ x, y, green, unit, force });
    if (this.pings.length > 32) this.pings.shift();
  }
  // `queued` is Shift (command bit 0x80, 0x44d8d0): the order waits in the unit's queue
  // (0x4d08a0 appends) until its current one is done; any other order clears that queue
  // (0x4d0b30). Each 15 Hz tick a unit takes its first queued order once idle (0x407780 →
  // 0x4d0be0, flag 0x2000).
  issue(ids, kind, target, owner = this.player, formation = false, queued = false) {
    const selected = ids.map(id => this.entity(id)).filter(e => e && e.owner === owner),
      xs = selected.map(e => Math.round(e.x)),
      ys = selected.map(e => Math.round(e.y)),
      mid = v => Math.min(...v) + ((Math.max(...v) - Math.min(...v)) >> 1),
      box = selected.length && { x: mid(xs), y: mid(ys) };
    let accepted = 0;
    selected.forEach(e => {
      if (e.order?.kind === 'sell') this.cancelSale(e);
      if (kind === 'attack' && (!this.canAttack(e, target, true) || !this.canSee(owner, target))) return;
      // A move is command 2: every unit gets the same goal, which each moves off occupied cells
      // (0x4c9380). Only with Alt held (0x44d8d0) it is command 5, which keeps each unit's offset
      // from the centre of the selection's bounding box, clamped inside the map edge (0x4ce680).
      const at =
        kind === 'move' && formation && box
          ? {
              x: clamp(Math.round(e.x) - box.x + Math.round(target.x), 1, this.map.width - 2),
              y: clamp(Math.round(e.y) - box.y + Math.round(target.y), 1, this.map.height - 2),
            }
          : target;
      if (queued && e.order && !BUILDINGS.has(e.type)) {
        (e.pending ??= []).push({ kind, id: at?.id ?? null, x: at?.x, y: at?.y });
        accepted++;
        return;
      }
      e.pending = [];
      if (kind === 'repair' && target?.progress < 1) {
        // Builders sent to an unfinished site help build it (0x401000 state 0xe → 0xb).
        if (target.owner !== owner || !BUILD_LIST[e.type]?.includes(target.type)) return;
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
        targetId: at?.id ?? null,
        x: at?.x ?? e.x,
        y: at?.y ?? e.y,
        origin: { x: e.x, y: e.y },
      };
      if (!BUILDINGS.has(e.type)) this.pathTo(e, e.order);
    });
    if (kind === 'attack' && !accepted && owner === this.player)
      this.notify('No selected unit can attack that target.');
    return accepted;
  }
  refreshFog() {
    this.visible.fill(this.fog ? 0 : 1);
    if (this.fog)
      // Allies share vision (0x4f3830 / 0x4f3e40 keep a per-player count of whose sight counts).
      for (const e of this.entities.filter(
        u => u.hp > 0 && !u.carriedBy && u.owner < 8 && this.relation(u.owner, this.player) === 2,
      )) {
        const r = this.type(e).sightRange ?? 0,
          cx = Math.round(e.x),
          cy = Math.round(e.y);
        for (let y = Math.max(0, cy - r); y <= Math.min(this.map.height - 1, cy + r); y++)
          for (let x = Math.max(0, cx - r); x <= Math.min(this.map.width - 1, cx + r); x++)
            if (this.inRange(e, { x, y }, r)) this.visible[y * this.map.width + x] = 1;
      }
    if (this.fog && this.intelInfo)
      for (const c of this.intelVision(this.player))
        for (
          let y = Math.max(0, Math.round(c.y - c.r));
          y <= Math.min(this.map.height - 1, c.y + c.r);
          y++
        )
          for (
            let x = Math.max(0, Math.round(c.x - c.r));
            x <= Math.min(this.map.width - 1, c.x + c.r);
            x++
          )
            if ((x - c.x) ** 2 + (y - c.y) ** 2 <= c.r * c.r)
              this.visible[y * this.map.width + x] = 1;
    for (let i = 0; i < this.visible.length; i++) if (this.visible[i]) this.explored[i] = 1;
  }
  seen(e) {
    if (e.carriedBy) return false;
    if (this.hidden(e, this.player)) return false;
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
    // The AI task runs before the simulation step (scheduler 0x55e958). Deaths from the last step
    // reach it first: natively 0x4664d0 runs as the object is destroyed, before the planner can
    // pick it again.
    if (this.ai) this.aiRemovals();
    if (this.ai) this.aiTick();
    // Every player's quad picture is engine bookkeeping, AI or not (0x41ded0, 0x4cc1xx).
    this.knowledgeTick();
    this.time += STEP_SECONDS;
    this.tickCount++;
    this.effects = this.effects.filter(f => f.end > this.tickCount);
    this.moveProjectiles();
    this.beamTick();
    this.driftSmoke();
    this.novaTick();
    this.pathTick();
    this.refreshUnitCells();
    if (this.tickCount % SLOW_EVERY === 0) this.slowTick();
    for (const e of this.entities) {
      if (e.hp <= 0 || e.carriedBy) continue;
      if (e.owner === 8 && e.type !== 50) {
        if (e.path.length) this.travel(e);
        continue;
      }
      e.cooldowns = e.cooldowns.map(c => Math.max(0, c - 1));
      if (e.type === 50) {
        if (this.abominableTick(e)) continue;
        if ([0x1a, 0x1b, 0x1c].includes(e.abState)) this.abominableState(e);
      }
      // An idle Abominable or camouflaged Raider standing with nothing listed (0x405700 → 0x4ec220).
      if ((e.type === 50 || (e.type === 26 && e.active)) && e.watch && (!e.order || e.roamFight))
        this.idleWander(e);
      else if (e.type !== 50 && !(e.type === 26 && e.active)) this.idleLook(e);
      if (e.order?.kind === 'explore' && !this.locked(e)) this.exploreTick(e);
      if (!e.order && e.pending?.length) {
        const [p, ...rest] = e.pending;
        this.issue([e.id], p.kind, p.id ? this.entity(p.id) : { x: p.x, y: p.y }, e.owner);
        e.pending = rest;
      }
      if (e.aiQueue) this.aiQueueTick(e);
      this.turn(e);
      if (!this.locked(e) && this.transportTick(e)) continue;
      if (e.order?.kind === 'board') this.board(e);
      // Aircraft take off first (state 0x27): +0x3f lowers their parts, 2 px per tick.
      if (e.alt > 0) {
        e.alt = Math.max(0, e.alt - 2);
        continue;
      }
      if (e.progress < 1 || this.locked(e)) continue;
      const t = this.type(e),
        order = e.order,
        target = order?.targetId ? this.entity(order.targetId) : null;
      let enemy = null,
        fightsOwn = false;
      // Order 6 (0x40b1a0) only steers the helper: it stays (1) and fights what it has acquired
      // (+0x6d) unless the unit it was called against can shoot back and that acquisition cannot;
      // staying, it neither moves nor plans a route.
      const own = e.autoTarget;
      if (
        this.helping(e) &&
        this.eligible(e, own) &&
        this.inRange(e, own, this.attackRange(e)) &&
        (!target || !this.weapons(target, e).length || this.weapons(own, e).length)
      ) {
        enemy = own;
        fightsOwn = true;
        e.path = [];
      } else if (order?.kind === 'attack' && this.canAttack(e, target, true) && this.canSee(e.owner, target)) {
        enemy = target;
        order.x = target.x;
        order.y = target.y;
      } else if (
        this.eligible(e, e.autoTarget) &&
        (['roam', 'stand'].includes(order?.kind)
          ? e.roamFight
          : !order ||
            ['hold', 'patrol', 'attackMove', 'escort', 'harass', 'explore'].includes(order.kind))
      )
        enemy = e.autoTarget;
      // On the move (0x4060a0 states 3/4) a unit fires at +0x6d, whatever its order, and calls
      // for help (0x406aa0) every tick it has one.
      if (!e.watch && e.mv > 0) {
        if (!this.eligible(e, e.autoTarget)) e.autoTarget = null;
        enemy = e.autoTarget;
        if (enemy) this.callForHelp(e, enemy);
      }
      // A free turret follows the hull on the move; standing, it keeps its facing (idle units look
      // around with it, 0x405700).
      if (e.dir1 !== undefined && !enemy && (e.mv > 0 || e.path.length)) e.wantDir1 = e.wantDir ?? e.dir;
      // 0x40b1a0 (orders 3 and 6, asked at rest and at every cell edge): the attack target in
      // reach of the cell the unit holds by 0x4f8060 — which leaves out the target's own blocking
      // cells — ends the move at that cell's centre; a unit on the target's cell (its min-range
      // disc) scatters first (order 0x54) and comes back. On the move this is asked whatever +0x6d
      // holds (0x4c7930 state 4), so the unit stops at the first cell in reach.
      if (!fightsOwn && order?.kind === 'attack' && this.canAttack(e, target, true) && this.canSee(e.owner, target) && !BUILDINGS.has(e.type)) {
        const c = this.cellOf(e),
          at = this.cellOf(target);
        if (this.reaches(target, at, c.x, c.y, this.attackRange(e))) e.path = [];
        else if (c.x === at.x && c.y === at.y && !this.stepping(e) && this.flee(e)) enemy = null;
      }
      if (enemy) {
        if (this.inRange(e, enemy, this.attackRange(e))) {
          // Native 0x405700/0x4060a0 fire without stopping a unit already travelling, each weapon
          // once its aiming part faces the target (aimed). An attack order whose target is in
          // range does not start a move (0x40b1a0 returns 0).
          if (order?.kind === 'attack' && !e.mv) e.path = [];
          const moving = e.path.length > 0 || this.stepping(e);
          for (const weapon of this.weapons(e, enemy)) {
            if (enemy.hp <= 0) break;
            if (this.aimed(e, enemy, weapon, moving)) this.shoot(e, enemy, weapon);
          }
        } else if (!BUILDINGS.has(e.type) && !['hold', 'roam', 'stand'].includes(order?.kind) && !e.path.length)
          this.pathTo(e, enemy);
      }
      if (!BUILDINGS.has(e.type)) this.travel(e);
      if (order?.kind === 'patrol' && !e.path.length) {
        const end = order.origin;
        order.origin = { x: e.x, y: e.y };
        this.pathTo(e, end);
      }
      if (order && ['move', 'attackMove'].includes(order.kind) && !e.path.length) e.order = null;
      // After fleeing (order 0x54) the queued order resumes (0x4df110).
      if (order?.kind === 'flee' && !e.path.length) {
        e.order = order.resume;
        if (e.order.kind === 'move') this.pathTo(e, e.order);
      }
      // 0x40b1a0 order 6 ends (3) once its target is out of attack range + help radius of the
      // helper's home cell — saves from before this was kept use the cell it stands on.
      const leash =
        this.helping(e) &&
        target &&
        !this.inRange((order.home ??= this.cellOf(e)), this.cellOf(target), this.attackRange(e) + this.helpRadius(e));
      if (order?.kind === 'attack' && (!target || leash)) {
        // A unit called for help takes back its previous order (saved by 0x406aa0).
        e.order = order.resume ?? null;
        e.path = [];
        if (e.order) this.pathTo(e, e.order);
      }
    }
    this.targetingSweep();
  }
  // 5 Hz update (native 0x401000).
  slowTick() {
    const scan = this.slowCount++ & 3;
    this.windTick();
    this.updatePower();
    this.powerAlert();
    if (this.slowCount % 2 === 0) this.refreshFog();
    if (this.researchInfo) for (const p of this.players) this.rememberMines(p.id);
    this.cloudTick();
    this.beamHits();
    for (const e of this.entities)
      if (e.hp > 0 && (BUILDINGS.has(e.type) || e.type === 255)) this.leakTick(e);
    this.icbmTick();
    for (const p of this.players) this.reconTick(p.id);
    if (this.ai) this.statsTick();
    // Fires and incubations run on every entity, neutral creatures included.
    for (const e of this.entities) {
      if (e.hp > 0 && e.burn) this.burnTick(e);
      if (e.hp > 0 && e.incubation) this.incubationTick(e);
      if (e.hp > 0 && e.type === 50) this.calmAbominable(e);
      if (e.hp > 0 && e.owner === 8 && this.type(e).fire && e.type >= 224 && e.type <= 254)
        this.treeTick(e);
    }
    for (const e of this.entities) {
      if (this.needsMaintenance(e)) {
        const level = this.players[e.owner]?.maintenance ?? 100;
        if (e.maint < level && this.slowCount % 30 === 0) e.maint++;
        else if (e.maint > level && this.slowCount % 6 === 0) e.maint--;
      }
      if (e.hp <= 0 || e.owner === 8 || e.carriedBy) continue;
      const t = this.type(e),
        p = this.players[e.owner];
      if (!p) continue;
      if (e.progress < 1) {
        this.construct(e, t, p);
        continue;
      }
      // A quarter of the units re-pick from their acquisition list per slow tick (0x4f8250); a
      // find calls the unit's allies for help (0x406aa0). Moving units keep +0x6d.
      if ((e.id & 3) === scan && this.weapons(e).length && e.watch) {
        e.autoTarget = this.listTarget(e);
        if (e.autoTarget) this.callForHelp(e, e.autoTarget);
      }
      if (BUILDINGS.has(e.type) && this.locked(e)) continue;
      if (BUILDINGS.has(e.type)) this.serviceBuilding(e, p);
      if (['escort', 'harass'].includes(e.order?.kind)) this.followOrder(e);
      if (e.queue.length) this.manufacture(e, t, p);
      if (e.researching && this.researchInfo) this.advanceResearch(e, p);
      if (e.order?.kind === 'sell') this.deliver(e);
      if (ABILITIES[e.type]) this.chargeAbility(e);
      if (e.type >= 33 && e.type <= 35) this.forceFieldTick(e);
      if (e.type === 36 && e.progress >= 1 && this.researchInfo) this.copyCharge(e);
      if (e.type === 12 && e.progress >= 1 && this.researchInfo) this.icbmCharge(e);
      if (e.type === 6) this.platingTick(e);
      if (e.dominatedBy !== undefined) this.releaseDomination(e);
      if (e.type === 2) this.chargeBombs(e);
      if (e.type === 63 || e.order?.kind === 'plantBomb') this.bombTick(e);
      if (e.order?.kind === 'layMine') this.mineTick(e);
      if (e.order?.kind === 'freezeDevices') this.freezeTick(e);
      if (e.order?.kind === 'airstrike') this.airstrikeTick(e);
      if (e.order?.kind === 'energySteal') this.energyStealTick(e);
      else if (e.plugged) this.unplug(e);
      if (INTEL_CENTERS.includes(e.type) && this.intelInfo) this.advanceIntelligence(e);
      if (DEPOTS.has(e.type) && e.stock > 0) this.refine(e, t, p);
      if (PROCESSORS.has(e.type)) this.process(e, t, p);
      if (e.order?.kind === 'construct') this.startConstruction(e, p);
      if (e.order?.kind === 'repair') this.repair(e, p);
      if (e.order?.kind === 'gather' && GATHERERS.has(e.type)) this.gather(e, t, p);
      if (e.order?.kind === 'demolish') this.demolishTick(e, p);
      if ((e.options?.auto ?? true) && e.autoTarget && !e.hologram) this.autoAbility(e);
      if (!BUILDINGS.has(e.type)) {
        this.regenerate(e, t);
      }
    }
    this.upkeep();
    this.checkMines();
    if (this.marketInfo) this.marketTick();
    if (this.slowCount % 10 === 0) {
      for (const p of this.players) p.defeated = !this.owned(p.id).some(e => e.type < 52);
      if (this.players[this.player].defeated) this.result = 'Defeat';
      else if (this.players.filter(p => p.id !== this.player).every(p => p.defeated))
        this.result = 'Victory';
    }
  }
}

Object.assign(
  Simulation.prototype,
  movement,
  pathfinding,
  combat,
  projectiles,
  research,
  market,
  abilities,
  transport,
  specials,
  orders,
  creatures,
  intelligence,
  power,
  economy,
  knowledge,
  ai,
  aiModules,
  aiDefence,
  aiAttack,
  diplomacy,
  save,
);
