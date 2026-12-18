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
import { unitOrders, ORDER_ACTION, ORDER_WAIT, ORDER_MOVE, ORDER_END } from './sim/unit-orders.mjs';
import { routes } from './sim/routes.mjs';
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
import { freezeDevices } from './sim/freeze-devices.mjs';
import { airstrikes } from './sim/airstrike.mjs';
import { energySteal } from './sim/energy-steal.mjs';
import { incinerator } from './sim/incinerator.mjs';
import { specialOrders, SPECIAL_ORDERS } from './sim/special-orders.mjs';
import { paralysis } from './sim/paralysis.mjs';
import { transport } from './sim/transport.mjs';
import { specials } from './sim/specials.mjs';
import { orders } from './sim/orders.mjs';
import { creatures } from './sim/creatures.mjs';
import { intelligence, INTEL_CENTERS } from './sim/intelligence.mjs';
import { diplomacy } from './sim/diplomacy.mjs';
import { triggers, CARRIED } from './sim/triggers.mjs';

export * from './sim/rules.mjs';

// Work and special-ability orders 0x407860 refuses a hologram (gather 0x0e, repair 0x0b, loading
// 0x14–0x16 / 0x41–0x43, Land Mine 0x1e, Airstrike 0x1b, Corrosive Gas 0x3b, Energy Steal 0x51,
// Freeze Device 0x5c, …): only moving, fighting and the escort / harass / explore orders remain.
const HOLOGRAM_REFUSED = new Set(['gather', 'repair', 'pickup', 'board', 'unload', 'layMine',
  'freezeDevices', 'airstrike', 'energySteal', 'corrosiveGas']);

export class Simulation {
  // rangeMask: GUARD_MSK's first 16 KiB (mask[r][dx+16][dy+16]).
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
      onEntityRemoved = null,
      // Per-player knob overrides (ai-tuning.mjs), for tools/tune.mjs.
      aiParams = null,
      seed = 1,
      // Game Configuration's game type: 0 map defaults, 1 conquest, 2 free for all, 3 deathmatch.
      gameType = 0,
    } = {},
  ) {
    this.map = map;
    this.constructionExclusions = new Uint8Array(map.width * map.height);
    this.types = new Map(types.map(t => [t.id, t]));
    this.player = player;
    this.ai = ai;
    this.onEntityRemoved = onEntityRemoved;
    // Computer difficulty 0 easy, 1 normal, 2 hard (native byte 0x593c33), 3 trained (port only).
    this.difficulty = difficulty;
    this.aiParams = aiParams;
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
    // `entities` holds the live ones, and the recently dead (see pruneDead); `idMap` keeps every
    // entity ever added, by id, for byId and the save.
    this.entities = [];
    this.idMap = new Map();
    this.nextId = 1;
    this.time = 0;
    this.tickCount = 0;
    this.slowCount = 0;
    this.accumulator = 0;
    this.events = [];
    this.effects = [];
    this.pathCosts = new Uint8Array(2 * map.width * map.height).fill(1);
    this.projectiles = [];
    this.beams = [];
    this.sounds = [];
    this.result = null;
    this.paused = false;
    this.gameType = gameType;
    if (gameType) this.gameTypePlayers();
    this.initStances();
    this.visible = new Uint8Array(map.width * map.height);
    this.explored = new Uint8Array(map.width * map.height);
    for (const o of map.objects) {
      if (!this.types.has(o.type)) continue;
      // 0x423140: record byte 0x11 holds the group (low nibble) and hero slot (high), 15 none.
      // Only units go through createEntity (0x4d1870), which gives a hero its record's maximum
      // HP; buildings are placed without either.
      const unit = o.type < 0x34 && o.raw && this.types.get(o.type).kind !== 1,
        tag = {},
        g = o.raw?.[12] & 15,
        h = o.raw?.[12] >> 4,
        hero = unit && h !== 15 && map.heroes?.[h];
      if (unit && g !== 15) tag.group = g;
      if (hero) Object.assign(tag, { hero: h, hp: hero.maxHp, maxHp: hero.maxHp });
      const e = this.add(o.type, o.owner, o.x, o.y, tag),
        hp = o.raw?.[0] + (o.raw?.[1] << 8);
      this.countStat(1, e);
      // 0x423140 books what the player starts with as spent (0 vehicles, 1 buildings).
      if (o.type < 0x34 && o.owner < 8) this.book(o.owner, this.type(e).kind === 1 ? 1 : 0, this.type(e).cost);
      if (hp > 0) e.hp = Math.min(hp, e.hp);
      // Mines and the extractors/processors that replace them carry richness (raw[4]) and ore type (raw[8]).
      if (o.type === MINE || EXTRACTORS.has(o.type) || PROCESSORS.has(o.type)) {
        e.richness = o.raw?.[4] || 45;
        e.oreType = o.raw?.[8] ?? 0;
      }
      // 0x423140: a scenery record's byte 9 links the object to the map switch in its byte 0xd.
      if (o.type > SCRAPS && o.type < 0x180 && o.raw?.[4]) e.switch = o.raw[8];
      if (o.type === SCRAPS) {
        // Native map loader 0x423140 passes raw[4..7] as ore and raw[8] as appearance.
        e.resource = o.raw ? new DataView(Uint8Array.from(o.raw).buffer).getUint32(4, true) :
          e.hp * (this.type(e).scrapPerHp || 200);
        e.hp = Math.min(e.hp, Math.floor(e.resource / this.type(e).scrapPerHp));
        e.oreType = 2;
        e.scrapVariant = (o.raw?.[8] ?? 0) & 3;
      }
    }
    // 0x422c70 zeroes the spawner's count after the map's objects, so placed ones are not counted.
    this.neutralAbominables = 0;
    if (research) this.initResearch(research);
    if (market) this.initMarket(market);
    if (intelligence) this.initIntelligence(intelligence);
    this.initTriggers(gameType);
    this.buildTerrain();
    this.refreshObstacles();
    this.refreshUnitCells();
    this.refreshFog();
    this.updatePower();
  }
  type(e) {
    return this.types.get(e.type);
  }
  // A hero's record (map +0x820 + slot · 0x44) replaces its type's name, maximum HP, plating,
  // attack range and sight.
  heroOf(e) {
    return e.hero === undefined ? null : (this.map.heroes?.[e.hero] ?? null);
  }
  sight(e) {
    return this.heroOf(e)?.sight ?? this.type(e).sightRange ?? 0;
  }
  airborne(e) {
    return this.type(e).ground === false;
  }
  // `own` lets a caller checking many targets pass owned(owner) once.
  canSee(owner, target, own = null) {
    if (this.hidden(target, owner)) return false;
    return (
      !this.fog ||
      target.owner === owner ||
      (own ?? this.owned(owner)).some(e => this.inRange(e, target, this.sight(e)))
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
      pathStatus: 0,
      seg: 0,
      queue: [],
      cooldowns: [0, 0],
      progress: 1,
      cargo: 0,
      stock: 0,
      retreatPoint: { x, y }, // 0x4d1870: the default retreat point is the creation cell.
      // Gatherer cargo / depot stock per ore type (+0xa0… / +0xbd…); cargo and stock are the totals.
      ores: [0, 0, 0],
      maint: 100,
      autoTarget: null,
      ...extra,
    };
    if (BUILDINGS.has(type)) {
      e.rally ??= this.defaultRally(e);
      if (!extra.retreatPoint) e.retreatPoint = { x: (x + t.spawnX) & 255, y: (y + t.spawnY) & 255 };
    }
    if (type === SCRAPS) e.resource = extra.resource ?? e.hp * (t.scrapPerHp || 200);
    // Native 0x4d1870 creates aircraft on the ground (+0x3f = 48 px, the Vampire 24) to rise.
    if (AIR.has(type) && extra.alt === undefined) e.alt = type === 11 ? 24 : 48;
    e.takingOff ??= !!e.alt;
    e.ordersEnabled ??= !e.takingOff;
    // Unit facing uses the simulation RNG (0x4d1870), shared by hull and turret.
    if (!BUILDINGS.has(type) && t.graphics?.[0]?.flags & 1 && extra.dir === undefined) {
      e.dir = this.random(16);
    }
    const g1 = t.graphics?.[1];
    if (g1?.width && g1.flags & 1 && (g1.flags & 0x20 || type === 7) && extra.dir1 === undefined) e.dir1 = e.dir;
    // createEntity starts an Abominable hatching (state 0x3a); it is not provoked (+0xa1).
    if (type === 50) {
      e.hatch = this.hatchTicks(t);
      e.ordersEnabled = false;
      e.aggro = 0;
      if (owner === 8) this.neutralAbominables++;
    }
    this.entities.push(e);
    this.idMap.set(e.id, e);
    if (type === 187) this.excludeConstruction(x, y);
    this.syncUnitCells(e);
    // createEntity (0x4d1870) registers it and enters it in the lists around it.
    this.syncTargeting(e);
    if (owner < 8) this.aiEvent(owner, 0x13, e.id);
    return e;
  }
  entity(id) {
    const e = this.idMap.get(id);
    return e?.hp > 0 ? e : undefined;
  }
  setEntityHp(e, hp) {
    const removed = e.hp > 0 && hp <= 0;
    e.hp = hp;
    if (removed) this.onEntityRemoved?.(e.id);
  }
  owned(owner = this.player) {
    return this.entities.filter(e => e.owner === owner && e.hp > 0);
  }
  // Sound events for the client: SOUND id (+ random variant), positional when `at` is given.
  sound(id, at = null, variants = 1) {
    if (id === undefined || id < 0 || this.sounds.length >= 64) return;
    this.sounds.push({ id, variants, x: at?.x, y: at?.y });
  }
  // 0x52b950: state = (16307 * state) mod 2147483647, then integer remainder n.
  // Both constants are doubles at 0x5639b0/0x5639b8. With an integer state the
  // product fits exactly in JS's 53-bit significand, as it does in native x87.
  random(n) {
    if (!n) return 0;
    this.randomCalls = (this.randomCalls ?? 0) + 1;
    this.seed = (16307 * this.seed) % 2147483647;
    return this.seed % n;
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
  // (0x429da0), or is a history line of its own when `text` is null.
  notify(text, sound, chat = false) {
    this.events.push({ text, time: this.time, sound, chat: chat === true ? text : chat || null });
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
      if (e.hologram && HOLOGRAM_REFUSED.has(kind)) return;
      if (e.order?.kind === 'sell') this.cancelSale(e);
      // No sight test: 0x407860 case 3 takes any target, so a building remembered under fog
      // (picked by 0x444090 → 0x42b6e0) can be attacked.
      if (kind === 'attack' && !this.canAttack(e, target, true)) {
        // 0x40d140 case 3: a unit whose weapons cannot hit the target's layer gets the
        // target's actual cell with no id instead, an attack-move (order 1, flag 0x4000).
        if (this.type(e).kind === 0 && this.canAttack(e, target, true, false))
          accepted += this.issue([e.id], 'attackMove', this.occupiedCell(target), owner, false, queued);
        return;
      }
      // A move is command 2: every unit gets the same goal, which each moves off occupied cells
      // (0x4c9380). Only with Alt held (0x44d8d0) it is command 5, which keeps each unit's offset
      // from the centre of the selection's bounding box, clamped inside the map edge (0x4ce680).
      let at =
        kind === 'move' && formation && box
          ? {
              x: clamp(Math.round(e.x) - box.x + Math.round(target.x), 1, this.map.width - 2),
              y: clamp(Math.round(e.y) - box.y + Math.round(target.y), 1, this.map.height - 2),
            }
          : target;
      // 0x407780/0x4d08a0/0x4d0be0: flag 8 gates dispatch. Commands received
      // during loading, takeoff or recovery wait; an unshifted one replaces
      // the queue and may interrupt as soon as flag 8 returns.
      if (!BUILDINGS.has(e.type) && ((queued && e.order) || e.ordersEnabled === false)) {
        if (!queued) e.pending = [];
        (e.pending ??= []).push({ kind, id: at?.id ?? null, x: at?.x, y: at?.y,
          routeFlags: at?.routeFlags, waitForIdle: queued });
        accepted++;
        return;
      }
      if (kind === 'airstrike' && !this.canAirstrike(e, target)) return;
      if (kind === 'incineratorBeam' && !this.canIncineratorBeam(e, target)) return;
      if (kind === 'energySteal' && !this.canEnergySteal(e, target)) return;
      if (BUILDINGS.has(e.type) && !['attack', 'stop', 'hold'].includes(kind)) {
        // Command 0x0d stores bytes without resolving the route on the building.
        if (at) e.rally = { x: at.x ?? e.x, y: at.y ?? e.y, routeFlags: at.routeFlags ?? 255 };
        e.pending = [];
        accepted++;
        return;
      }
      if (kind === 'repair' && this.isConstructionSite(target) &&
          (target.owner !== owner || !BUILD_LIST[e.type]?.includes(target.type))) return;
      if (kind === 'retreat') at = e.options?.point ?? e.retreatPoint ?? this.cellOf(e);
      const routeOrder = { routeFlags: at?.routeFlags },
        validRoute = this.startRoute(e, routeOrder),
        orderKind = !validRoute && ['patrol', 'harass'].includes(kind) ? 'attackMove' : !validRoute && kind === 'retreat' ? 'move' : kind;
      if (!validRoute) Object.assign(routeOrder, this.cellOf(e), { routeFlags: 255 });
      e.pending = [];
      e.pathInterrupted = false;
      if (kind === 'retreat') this.queueRetreatRepair(e, at);
      this.cleanupOrder(e);
      e.movementCheckpoint = false;
      if (SPECIAL_ORDERS.has(kind) && !at?.id) {
        e.order = { kind, targetId: null, x: Math.round(at.x), y: Math.round(at.y) };
        this.pathTo(e, e.order);
        accepted++;
        return;
      }
      if (kind === 'energySteal' || kind === 'incineratorBeam' || SPECIAL_ORDERS.has(kind)) {
        e.order = { kind, targetId: target.id, ...this.occupiedCell(target) };
        this.pathTo(e, e.order);
        accepted++;
        return;
      }
      if (kind === 'airstrike') {
        const c = at.id ? this.occupiedCell(at) : at;
        e.order = { kind, phase: 'outbound', dropped: 0, origin: this.occupiedCell(e),
          x: Math.round(c.x), y: clamp(Math.round(c.y) - 2, 1, this.map.height - 2) };
        this.pathTo(e, e.order);
        accepted++;
        return;
      }
      if (kind === 'layMine' || kind === 'freezeDevices') {
        e.order = { kind, x: Math.round(at.x), y: Math.round(at.y), progress: 0, index: 0 };
        if (kind === 'freezeDevices') e.order.freezeState = 0x53;
        this.pathTo(e, e.order);
        accepted++;
        return;
      }
      if (kind === 'pickup' || kind === 'board') {
        if (target) this.setTransportOrder(e, kind, target);
        accepted++;
        return;
      }
      if (kind === 'unload') {
        const dock = target?.id ? this.cellOf(e) :
          { x: Math.round(target.x), y: Math.max(1, Math.round(target.y) - 2) };
        e.order = { kind, targetId: target?.id ?? 0, phase: 'approach', ...dock };
        this.pathTo(e, dock);
        accepted++;
        return;
      }
      if (kind === 'repair' && this.isConstructionSite(target)) {
        // Builders sent to an unfinished site help build it (0x401000 state 0xe → 0xb).
        e.order = { kind: 'build', targetId: target.id };
        this.pathTo(e, target);
        accepted++;
        return;
      }
      accepted++;
      if (kind === 'stop' || kind === 'hold') {
        this.stopOrder(e, kind === 'hold');
        return;
      }
      e.order = {
        kind: orderKind,
        targetId: at?.id ?? null,
        x: at?.x ?? e.x,
        y: at?.y ?? e.y,
        origin: { x: e.x, y: e.y },
        ...(at?.routeFlags === undefined ? {} : routeOrder),
      };
      if (kind === 'harass') {
        e.autoTarget = null;
        if (at?.returnLeg) {
          e.order.phase = 'withdraw';
          if ((e.order.routeFlags ?? 255) === 255) {
            e.order.origin = { x: e.order.x, y: e.order.y };
            Object.assign(e.order, this.occupiedCell(e));
          } else e.order.routeFlags ^= 128;
        }
      }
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
        const r = this.sight(e),
          cx = Math.round(e.x),
          cy = Math.round(e.y);
        for (let y = Math.max(0, cy - r); y <= Math.min(this.map.height - 1, cy + r); y++)
          for (let x = Math.max(0, cx - r); x <= Math.min(this.map.width - 1, cx + r); x++)
            if (this.inRange(e, { x, y }, r)) this.visible[y * this.map.width + x] = 1;
      }
    // Every vision source uses the GUARD_MSK discs (0x4f3400 → 0x4f34e0).
    if (this.fog)
      for (const c of this.intelVision(this.player))
        for (const [dx, dy] of this.discOffsets(c.r)) {
          const x = Math.round(c.x) + dx, y = Math.round(c.y) + dy;
          if (this.inMap(x, y)) this.visible[y * this.map.width + x] = 1;
        }
    if (this.fog) this.sweepVision(this.player, this.visible);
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
    // The events run once as the battle loop starts (0x43c920), then as scheduler task 0x68.
    if (!this.triggers.passes) this.runTriggers();
    // The AI task runs before the simulation step (scheduler 0x55e958). Deaths from the last step
    // reach it first: natively 0x4664d0 runs as the object is destroyed, before the planner can
    // pick it again.
    if (this.ai) this.aiRemovals();
    if (this.ai) this.aiTick();
    if (this.triggersDue()) this.runTriggers();
    // Every player's quad picture is engine bookkeeping, AI or not (0x41ded0, 0x4cc1xx).
    this.knowledgeTick();
    this.time += STEP_SECONDS;
    this.tickCount++;
    this.effects = this.effects.filter(f => f.end > this.tickCount);
    // runMainLoop (0x43c920) dispatches the 5 Hz pass before the whole 15 Hz
    // pass, including projectile impacts. A hit on a sync tick must not receive
    // regeneration or other slow maintenance until the next slow pass.
    this.refreshUnitCells();
    if (this.tickCount % SLOW_EVERY === 0) {
      // 0x407780 dispatches saved commands before the native slow pass.
      for (const e of this.entities) {
        if (e.hp <= 0 || e.ordersEnabled === false || !e.pending?.[0]?.syncOnly ||
            (e.order && !e.order.fleeComplete)) continue;
        const [p, ...rest] = e.pending;
        e.pending = [];
        const target = p.id ? this.entity(p.id) : { x: p.x, y: p.y, routeFlags: p.routeFlags };
        if (target) this.issue([e.id], p.kind, target, e.owner);
        e.pending = [...(e.pending ?? []), ...rest];
      }
      this.slowTick();
    }
    this.pathTick();
    this.moveProjectiles();
    this.beamTick();
    this.driftSmoke();
    this.novaTick();
    this.blastTick();
    this.refreshUnitCells();
    this.cloudFadeTick();
    this.shieldTick();
    this.checkMines();
    this.carryTick();
    // 0x4d1650 inserts at the head; 0x402730 walks newest entities first.
    for (let i = this.entities.length - 1; i >= 0; i--) {
      const e = this.entities[i];
      if (e.hp <= 0) continue;
      if (e.dominatedBy !== undefined) this.releaseDomination(e);
      if (e.carriedBy) continue;
      e.cooldowns = e.cooldowns.map(c => Math.max(0, c - 1));
      // 0x402730 decrements cooldowns, then skips all mobile state work,
      // movement and graphics turning while the paralysis counter is nonzero.
      if (this.type(e).kind === 0 && this.locked(e)) continue;
      if (e.type === 28) this.autoTrack(e);
      if (e.owner === 8 && e.type !== 50) {
        if (e.path.length) this.travel(e);
        continue;
      }
      if (e.teleportTicks !== undefined) { this.turn(e); continue; }
      if (e.type === 50) {
        if (this.abominableTick(e)) continue;
        if ([0x1a, 0x1b, 0x1c].includes(e.abState)) this.abominableState(e);
      }
      if (e.ordersEnabled !== false && e.pending?.length && !e.pending[0].syncOnly && (!e.order || e.pending[0].waitForIdle === false)) {
        const [p, ...rest] = e.pending;
        e.pending = [];
        const target = p.id
          ? p.kind === 'incineratorBeam' ? this.byId(p.id) : this.entity(p.id)
          : { x: p.x, y: p.y, routeFlags: p.routeFlags, returnLeg: p.returnLeg };
        this.issue([e.id], p.kind, target, e.owner);
        e.pending = [...(e.pending ?? []), ...rest];
      }
      if (e.aiQueue) this.aiQueueTick(e);
      // Aircraft take off first (state 0x27): +0x3f lowers their parts, 2 px per tick.
      const transportTransition = ['pickup', 'unload'].includes(e.order?.kind) &&
        ['lower', 'rise'].includes(e.order.phase);
      if (e.takingOff || (e.alt > 0 && !transportTransition)) {
        if (e.alt > 0) e.alt = Math.max(0, e.alt - 2);
        else { e.takingOff = false; e.ordersEnabled = true; }
        this.turn(e);
        continue;
      }
      if (this.isConstructionSite(e) || this.locked(e)) continue;
      const movementWasActive = e.pathStatus === 3,
        previousOrder = e.order, previousPathStatus = e.pathStatus,
        decision = this.orderDecision(e);
      // 0x405700 handles END before invoking movement or an action. A curve only
      // observes the decision; it must not discard a help order at a cell boundary.
      if (decision === ORDER_END) {
        this.resumeOrder(e);
        this.finishOrderDispatch(e);
        this.turn(e);
        continue;
      }
      if (!BUILDINGS.has(e.type)) {
        if (!movementWasActive && decision !== ORDER_MOVE && e.order === previousOrder &&
            !this.stepping(e) && (e.path.length || e.mv || e.pathStatus === 3 || e.pathStatus === 2))
          this.restMove(e, true);
        if (decision === ORDER_MOVE || movementWasActive) this.travel(e);
      }
      const actionReady = decision === ORDER_ACTION && !movementWasActive && !this.stepping(e);
      if (actionReady) this.finishOrderDispatch(e);
      if (actionReady && this.transportTick(e)) {
        this.movementStatus(e, 0);
        this.turn(e);
        continue;
      }
      if (actionReady) this.gatherArrived(e);
      if (actionReady) this.builderArrived(e);
      if (actionReady) this.energyStealArrival(e);
      if (actionReady) this.incineratorAction(e);
      if (actionReady) {
        this.specialOrderAction(e);
        if (e.hp <= 0) continue;
      }
      if (actionReady) {
        this.freezeAction(e);
        if (e.hp <= 0) continue;
      }
      if (actionReady && e.order?.kind === 'construct') {
        this.startConstruction(e, this.players[e.owner]);
        if (e.hp <= 0) continue;
      }
      if (actionReady && this.facilityArrival(e)) {
        this.turn(e);
        continue;
      }
      const order = e.order,
        target = order?.targetId ? this.entity(order.targetId) : null,
        harassEntered = actionReady && this.harassArrived(e);
      let enemy = null;
      if (actionReady) {
        this.movementStatus(e, 0);
        if (order?.kind === 'attack' && !order.resume && this.orderTargetValid(e, target))
          enemy = target;
      } else if (decision === ORDER_WAIT && !movementWasActive && !this.stepping(e)) {
        // 0x405700: a blocked waiter returns to idle first. A newly acquired
        // target enters state 1/4; only an already fighting unit fires this tick.
        if (previousPathStatus === 2) this.movementStatus(e, 0);
        else if (this.eligible(e, e.autoTarget)) {
          const wasFighting = previousPathStatus === 1 || previousPathStatus === 4;
          this.movementStatus(e, this.armedAgainst(e.autoTarget, e) ? 1 : 4);
          if (wasFighting) enemy = e.autoTarget;
        } else if (previousPathStatus === 0) {
          if (e.type === 50 || e.type === 51 || (e.type === 26 && e.active)) this.idleWander(e);
          else this.idleLook(e);
        } else if (e.pathStatus === 1 || e.pathStatus === 4) this.movementStatus(e, 0);
      }
      // 0x4060a0 fires the moving acquisition target after the movement step,
      // independent of the order. The completed movement tick does not fire.
      if (e.pathStatus === 3 && (movementWasActive || previousPathStatus === 2)) {
        if (!this.eligible(e, e.autoTarget)) e.autoTarget = null;
        enemy = e.autoTarget;
      }
      // A moving tick that comes to rest only registers the stationary acquisition
      // list; 0x405700 evaluates it (or the explicit attack) on the following tick.
      if (movementWasActive && e.pathStatus !== 3) enemy = null;
      if (harassEntered) enemy = null;
      if (enemy) {
        if (e.pathStatus === 3 || this.targetInReach(e, enemy)) {
          // Native 0x405700/0x4060a0 fire without stopping a unit already travelling, each weapon
          // once its aiming part faces the target (aimed). An attack order whose target is in
          // range does not start a move (0x40b1a0 returns 0).
          if (order?.kind === 'attack' && !e.mv) e.path = [];
          const moving = e.pathStatus === 3 || this.stepping(e);
          for (const weapon of this.weapons(e, enemy)) {
            if (enemy.hp <= 0) break;
            if (this.aimed(e, enemy, weapon, moving)) this.shoot(e, enemy, weapon);
          }
        }
        if (e.pathStatus === 3) this.callForHelp(e, enemy);
      }
      if (!actionReady) this.finishOrderDispatch(e);
      if (e.order === order && order && ['move', 'attackMove', 'retreat'].includes(order.kind) &&
          (order.routeFlags ?? 255) === 255 && !e.path.length && !this.stepping(e)) e.order = null;
      // After fleeing (order 0x54) the queued order resumes (0x4df110).
      if (e.order === order && order?.kind === 'flee' && !e.path.length && !this.stepping(e)) {
        this.resumeOrder(e);
      }
      // 0x402730 turns graphics after order/movement/firing, so an aiming request
      // takes effect on this tick and firing observes that facing on the next.
      // 0x402730 alternates idle hover displacement in staggered two-tick slots.
      if (this.tickCount % 2 === 0 && (e.id & 15) === ((this.tickCount / 2) & 15) &&
          e.pathStatus !== 3 && !e.takingOff && [8,9,10,30,31,32,33,34,35].includes(e.type))
        e.hoverOffset = e.hoverOffset ? 0 : 1;
      this.turn(e);
      this.freezeAnimationTick(e);
    }
    for (const e of this.idMap.values()) if (e.burn?.type && this.type(e).kind === 0) this.burnPosition(e);
    this.targetingSweep();
    this.pruneDead();
  }
  // Like the native slot release (0x401000 state 3 → 0x4d16f0), the dead leave the active list
  // after a delay: the next tick's AI and knowledge passes and one slow tick still see them.
  // They stay in idMap, so byId and the save keep them.
  pruneDead() {
    let dead = false;
    for (const e of this.entities)
      if (e.hp <= 0 && this.tickCount - (e.deadAt ??= this.tickCount) >= SLOW_EVERY) dead = true;
    if (dead) this.entities = this.entities.filter(e => e.hp > 0 || this.tickCount - e.deadAt < SLOW_EVERY);
  }
  // 5 Hz update (native 0x401000).
  slowTick() {
    const scan = this.slowCount++ & 3;
    this.tickFadingReveals();
    // 0x401000 (5 Hz) runs the sweep's states 0x97-0x99.
    this.sweepTick();
    this.windTick();
    // 0x401000 updates leech demand in active-list order, on each building.
    this.updatePower(true);
    this.powerAlert();
    if (this.slowCount % 2 === 0) this.refreshFog();
    if (this.researchInfo) for (const p of this.players) this.rememberMines(p.id);
    this.cloudTick();
    this.mineBlinkTick();
    this.beamHits();
    this.icbmTick();
    // 0x401000 refreshes the market just before the Abominable spawner (0x41d8c0).
    if (this.marketInfo) this.marketTick();
    this.spawnAbominable();
    for (const p of this.players) this.reconTick(p.id);
    this.statsTick();
    // 0x401000 walks the native active list in the same newest-first order.
    for (let i = this.entities.length - 1; i >= 0; i--) {
      const e = this.entities[i];
      if (this.needsMaintenance(e)) {
        const level = this.players[e.owner]?.maintenance ?? 100;
        if (e.maint < level && this.slowCount % 30 === 0) e.maint++;
        else if (e.maint > level && this.slowCount % 6 === 0) e.maint--;
      }
      if (e.hp <= 0) {
        e.underFire = false;
        continue;
      }
      const t = this.type(e),
        p = this.players[e.owner];
      // 0x401000: a Gatherer's or Marauder's pickup delay counts down; a Box or Flag on the
      // ground looks for a ride (triggers.mjs).
      if (e.pickupDelay) e.pickupDelay--;
      if (CARRIED.has(e.type) && !e.carriedBy) this.takeLoad(e);
      // 0x4db5e0 precedes paralysis decay. Active abilities still drain;
      // recharging and building self-repair test the counter before decay.
      if (p && e.owner !== 8 && !e.carriedBy && !this.isConstructionSite(e) &&
          !e.demolishing && !(BUILDINGS.has(e.type) && this.locked(e))) {
        if (ABILITIES[e.type]) this.chargeAbility(e);
        if (e.type >= 33 && e.type <= 35) this.forceFieldTick(e);
        if (e.type === 36 && this.researchInfo) this.copyCharge(e);
        if (e.type === 12 && this.researchInfo) this.icbmCharge(e);
        if (e.type === 6) this.platingTick(e);
        if (e.type === 2) this.chargeBombs(e);
        if (e.type === 8) this.chargeAirstrike(e);
        if (e.type === 35) this.chargeMissiles(e);
        if (BUILDINGS.has(e.type) && e.selfRepair) this.selfRepairTick(e, p);
      }
      this.paralysisTick(e);
      if (BUILDINGS.has(e.type)) this.updateLeechDemand(e);
      if (e.hp > 0 && e.burn && !e.burn.type) this.burnTick(e);
      if (e.hp > 0 && e.incubation) this.incubationTick(e);
      if (e.hp > 0 && e.type === 50) this.calmAbominable(e);
      if (e.hp > 0 && e.owner === 8 && t.fire && e.type >= 224 && e.type <= 254)
        this.treeTick(e);
      if (e.hp > 0 && (BUILDINGS.has(e.type) || e.type === 255)) this.leakTick(e);
      if (e.hp > 0 && e.switch !== undefined) this.linkedSceneryTick(e);
      if (e.hp <= 0 || e.owner === 8 || e.carriedBy) {
        e.underFire = false;
        continue;
      }
      if (!p) continue;
      // Native regeneration and retreat rearming continue during paralysis.
      if (!BUILDINGS.has(e.type)) {
        this.regenerate(e, t);
        this.resetRetreat(e);
      }
      if (this.locked(e)) continue;
      // 0x401000 state 0x4f: decrement at 5 Hz, leave recovery on the following zero tick.
      if (e.teleportTicks !== undefined) {
        if (e.teleportTicks) e.teleportTicks--;
        else { delete e.teleportTicks; e.ordersEnabled = true; }
      }
      // State 0x52 (a Morpher leaving its building, leaveMorpher) shares that case.
      if (e.emergeTicks !== undefined) {
        if (e.emergeTicks) e.emergeTicks--;
        else { delete e.emergeTicks; e.ordersEnabled = true; }
      }
      if (e.demolishing && BUILDINGS.has(e.type)) {
        this.serviceBuilding(e, p);
        continue;
      }
      if (this.isConstructionSite(e)) {
        if (e.selfBuild) this.construct(e, t, p);
        continue;
      }
      if (e.type === 30 && (e.options?.auto ?? true) && !e.hologram && !p.defeated)
        this.autoIncinerator(e);
      // A quarter of the units re-pick from their acquisition list per slow tick (0x4f8250); a
      // find calls the unit's allies for help (0x406aa0). Moving units keep +0x6d.
      if ((e.id & 3) === scan && this.weapons(e).length && e.watch) {
        e.autoTarget = this.listTarget(e);
        if (e.autoTarget) this.callForHelp(e, e.autoTarget);
      }
      if (BUILDINGS.has(e.type)) this.serviceBuilding(e, p);
      if (['escort', 'harass', 'explore'].includes(e.order?.kind)) this.followOrder(e);
      if (e.queue.length) this.manufacture(e, t, p);
      if (e.researching && this.researchInfo) this.advanceResearch(e, p);
      if (e.order?.kind === 'sell') this.deliver(e);
      if (e.type === 63 || e.order?.kind === 'plantBomb') this.bombTick(e);
      if (e.order?.kind === 'layMine') this.mineTick(e);
      if (e.order?.kind === 'freezeDevices') this.freezeTick(e);
      if (e.order?.kind === 'energySteal') this.energyStealTick(e);
      if (INTEL_CENTERS.includes(e.type) && this.intelInfo) this.advanceIntelligence(e);
      if (DEPOTS.has(e.type) && e.stock > 0) this.refine(e, t, p);
      if (PROCESSORS.has(e.type)) this.process(e, t, p);
      const workTarget = e.order?.working && ['build', 'repair'].includes(e.order.kind)
        ? this.entity(e.order.targetId) : null;
      if (workTarget && this.isConstructionSite(workTarget))
        this.construct(workTarget, this.type(workTarget), p, e);
      else if (e.order?.kind === 'repair') this.repair(e, p);
      if (e.order?.kind === 'gather' && GATHERERS.has(e.type)) this.gather(e, t, p);
      if (e.order?.kind === 'demolish') this.demolishTick(e, p);
      // The automatic special ability (0x4dc1d0) reacts to being hit since the last slow tick
      // for a Heavy Tank (0x4e9240's 0x20000 gate); Beam runs at its earlier native dispatch point.
      // Force Field follows the Thunder's Amplifier in the same dispatch (0x4d99c0).
      if ((e.options?.auto ?? true) && e.type !== 30 && !e.hologram) {
        if (e.type === 2) this.autoNitro(e);
        else if (e.type === 10) this.autoStealth(e);
        else if (e.type === 7 ? e.underFire : e.autoTarget) this.autoAbility(e);
        if (e.type >= 33 && e.type <= 35) this.autoForceField(e);
      }
      e.underFire = false;
    }
    this.upkeep();
    this.economyAlert();
    this.countDownTimers();
  }
}

Object.assign(
  Simulation.prototype,
  movement,
  pathfinding,
  unitOrders,
  routes,
  combat,
  projectiles,
  research,
  market,
  abilities,
  freezeDevices,
  airstrikes,
  energySteal,
  incinerator,
  specialOrders,
  paralysis,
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
  triggers,
  save,
);
