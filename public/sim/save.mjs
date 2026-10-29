// Browser save format (version 2).
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { STEP_SECONDS } from './rules.mjs';

export const save = {
  save() {
    return JSON.stringify({
      version: 2,
      map: this.map.source.filename,
      player: this.player,
      players: this.players,
      entities: [...this.idMap.values()].map(({ autoTarget, ...e }) => ({
        ...e,
        autoTargetId: autoTarget?.id,
      })),
      routes: this.routes ?? [],
      projectiles: this.projectiles,
      beams: this.beams,
      persistentEffectSerial: this.persistentEffectSerial ?? 0,
      stances: this.stances,
      mines: this.mines ?? [],
      reveals: this.reveals ?? [],
      icbms: this.icbms ?? [],
      clouds: this.clouds ?? [],
      wind: this.wind,
      market: this.market,
      seed: this.seed,
      randomCalls: this.randomCalls ?? 0,
      nextId: this.nextId,
      time: this.time,
      tickCount: this.tickCount,
      slowCount: this.slowCount,
      accumulator: this.accumulator,
      ai: this.ai,
      difficulty: this.difficulty,
      aiState: this.aiState ?? null,
      knowledge: this.knowledge ?? null,
      statsClock: this.statsClock ?? 0,
      economyAlertAt: this.economyAlertAt ?? 300,
      icbmSerial: this.icbmSerial ?? 0,
      neutralAbominables: this.neutralAbominables,
      gameType: this.gameType,
      triggers: this.triggers,
      stats: this.stats ?? {},
      abominable: this.abominable,
      resultText: this.resultText ?? null,
      powerGrid: this.powerGrid ?? null,
      pathBudget: this.pathBudget ?? 0,
      pathCosts: [...this.pathCosts],
      movementCells: this.unitCells && {
        reserved: [...this.unitCells], occupied: [...this.occupants],
        still: [...this.stillCells.entries()].filter(([, id]) => id),
      },
      targetingCells: this.slotGrid && [...this.slotGrid.entries()].filter(([, id]) => id),
      staticDirections: [...this.staticDirections],
      constructionExclusions: [...this.constructionExclusions],
      fog: this.fog,
      explored: [...this.explored],
    });
  },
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
    const shots = s.projectiles ?? [];
    if (s.constructionExclusions &&
        (!Array.isArray(s.constructionExclusions) || s.constructionExclusions.length !== this.map.width * this.map.height ||
         !s.constructionExclusions.every(v => v === 0 || v === 1)))
      throw new Error('Invalid construction exclusions');
    if (
      !Array.isArray(shots) ||
      !shots.every(
        p =>
          this.types.has(p.type) &&
          ['x', 'y', 'tx', 'ty', 'speed', 'attack'].every(k => Number.isFinite(p[k])) &&
          (p.pendingImpact === true
            ? [64, 81].includes(p.type) && p.speed === 0
            : p.pendingImpact === undefined && p.speed > 0) &&
          (!p.line || (['mx', 'my', 'gx', 'gy', 'pixelX', 'pixelY', 'travelled'].every(k => Number.isInteger(p[k])) &&
            ['error', 'axisError', 'diagonalError'].every(k => Number.isInteger(p.line[k])) &&
            ['axis', 'diagonal'].every(k => Number.isInteger(p.line[k]) && p.line[k] >= 0 && p.line[k] < 8))),
      )
    )
      throw new Error('Invalid save projectile');
    const m = s.market;
    if (
      m &&
      !(
        ['demand', 'selling', 'noise'].every(k => Array.isArray(m[k]) && m[k].length === 11) &&
        Array.isArray(m.offers) &&
        m.offers.every(t => this.types.has(t))
      )
    )
      throw new Error('Invalid save market');
    if (!Number.isFinite(s.accumulator) || s.accumulator < 0 || s.accumulator >= STEP_SECONDS)
      throw new Error('Invalid save clock');
    const cellCount = 2 * this.map.width * this.map.height,
      ids = new Set(s.entities.map(e => e.id)),
      validCells = cells => Array.isArray(cells) && cells.length <= cellCount && cells.every(
        c => Array.isArray(c) && c.length === 2 && Number.isInteger(c[0]) &&
          c[0] >= 0 && c[0] < cellCount && ids.has(c[1]),
      ) && new Set(cells.map(c => c[0])).size === cells.length;
    if (s.movementCells && !['reserved', 'occupied', 'still'].every(k => validCells(s.movementCells[k])))
      throw new Error('Invalid save movement cells');
    if (s.targetingCells && !validCells(s.targetingCells)) throw new Error('Invalid save targeting cells');
    if (s.staticDirections && (!Array.isArray(s.staticDirections) || s.staticDirections.length !== 0x20000 ||
      !s.staticDirections.every(v => Number.isInteger(v) && v >= 0 && v <= 255)))
      throw new Error('Invalid save static directions');
    if (s.routes && (!Array.isArray(s.routes) || s.routes.length > 9 || !s.routes.every(player =>
      player == null || (Array.isArray(player) && player.length <= 12 && player.every(route =>
        route == null || (Array.isArray(route.points) && route.points.length <= 99 &&
          Number.isInteger(route.generation) && route.generation >= 0 && route.generation <= 7 &&
          Number.isInteger(route.mode) && route.mode >= 0 && route.mode <= 255 &&
          route.points.every(p => p && ['x', 'y'].every(k => Number.isInteger(p[k]) && p[k] >= 0 && p[k] <= 255))))))))
      throw new Error('Invalid save routes');
    if (s.pathCosts !== undefined && (!Array.isArray(s.pathCosts) || s.pathCosts.length !== cellCount ||
        !s.pathCosts.every(v => Number.isInteger(v) && v >= 1 && v <= 250)))
      throw new Error('Invalid save path costs');
    this.player = s.player;
    this.players = s.players;
    this.idMap = new Map(s.entities.map(e => [e.id, e]));
    this.entities = s.entities; // the next tick's pruneDead drops the long dead
    this.routes = s.routes ?? [];
    this.projectiles = shots;
    if (
      Array.isArray(s.stances) &&
      s.stances.length === this.players.length &&
      s.stances.every(r => Array.isArray(r) && r.length === this.players.length && r.every(v => [0, 1, 2].includes(v)))
    )
      this.stances = s.stances;
    else this.initStances();
    this.persistentEffectSerial = s.persistentEffectSerial ?? 0;
    this.beams = Array.isArray(s.beams)
      ? s.beams.filter(b => ['tx', 'ty', 'attack', 'left'].every(k => Number.isFinite(b?.[k])))
      : [];
    if (s.wind && Number.isFinite(s.wind.dir) && Number.isFinite(s.wind.speed)) this.wind = s.wind;
    this.icbms = Array.isArray(s.icbms) ? s.icbms.filter(m => Number.isFinite(m.ticks)) : [];
    this.clouds = Array.isArray(s.clouds)
      ? s.clouds.filter(c => ['x', 'y', 'attack', 'ticks'].every(k => Number.isFinite(c?.[k])))
      : [];
    this.mines = Array.isArray(s.mines)
      ? s.mines.filter(m => Number.isInteger(m.x) && Number.isInteger(m.y))
      : [];
    // Saves from before the blink timer: start each mine's countdown afresh.
    for (const m of this.mines) if (m.timer === undefined && m.blink === undefined) m.timer = 1;
    this.reveals = Array.isArray(s.reveals) ? s.reveals : [];
    if (s.market && this.marketInfo) this.market = s.market;
    if (Number.isInteger(s.seed)) this.seed = s.seed;
    this.randomCalls = s.randomCalls ?? 0;
    this.effects = [];
    this.nextId = s.nextId;
    this.time = s.time;
    this.tickCount = s.tickCount;
    this.slowCount = s.slowCount;
    this.accumulator = s.accumulator;
    this.ai = s.ai;
    this.difficulty = s.difficulty ?? 1;
    // Saves without computer-player state start it afresh.
    this.aiState = s.aiState ?? null;
    this.knowledge = s.knowledge ?? null;
    this.knowledgeReady = !!s.knowledge;
    this.statsClock = s.statsClock ?? 0;
    this.economyAlertAt = s.economyAlertAt ?? this.tickCount + 300;
    this.icbmSerial = s.icbmSerial ?? 0;
    this.neutralAbominables = s.neutralAbominables ?? 0;
    // Saves from before the events start them afresh, opening pass included.
    this.initTriggers(s.gameType ?? 0);
    if (s.triggers?.fired?.length === this.triggerEvents.length) this.triggers = s.triggers;
    if (s.abominable) this.abominable = s.abominable;
    this.stats = s.stats ?? {};
    this.applyTriggerMarket();
    // Saves without grid state connect every finished building afresh.
    this.powerGrid = s.powerGrid ?? null;
    this.pathBudget = s.pathBudget ?? 0;
    if (s.pathCosts !== undefined) this.pathCosts = Uint8Array.from(s.pathCosts);
    else this.restoreLegacyPathCosts();
    this.fog = s.fog;
    this.explored.set(s.explored);
    this.result = null;
    this.resultText = s.resultText ?? null;
    let migratedRepair = false;
    for (const e of this.entities) {
      // Version-2 saves used an absolute fast-tick deadline. Convert the
      // remaining duration once; new saves retain the native slow counter.
      if (e.lockedUntil !== undefined) {
        e.paralysis ??= Math.min(0xffff, Math.max(0, Math.ceil((e.lockedUntil - this.tickCount) / 3)));
        delete e.lockedUntil;
      }
      e.pathStatus ??= e.mv > 0 ? 3 : 0;
      if (e.plugged) this.addLeechEffect(e);
      if (e.shield) this.addShieldEffect(e);
      // Old Airstrike saves contain no departure cell or charge. Stop the
      // unsupported order rather than inventing the missing return destination.
      if (e.order?.kind === 'airstrike' && !e.order.phase) this.stopOrder(e);
      if (e.order?.kind === 'build' && e.order.working) e.order.constructing ??= true;
      // Earlier version-2 saves kept repair occupants on the map and located
      // them by repairFacility. Preserve those admissions in the six-slot model.
      if (e.repairFacility && !e.carriedBy) {
        const f = this.entities.find(f => f.id === e.repairFacility && f.hp > 0);
        if (f && e.order?.kind === 'repairUnit' && e.order.targetId === f.id) {
          if (!(f.repairSlots ??= []).includes(e.id)) f.repairSlots.push(e.id);
          e.carriedBy = f.id;
          e.ordersEnabled = false;
          e.order = null;
          e.path = [];
          e.slotKeys = [];
          e.watch = null;
          e.cands = [];
          e.x = f.x;
          e.y = f.y;
          migratedRepair = true;
        } else delete e.repairFacility;
      }
      const loading = ['pickup', 'unload'].includes(e.order?.kind) && ['lower', 'rise'].includes(e.order.phase);
      e.takingOff ??= this.airborne(e) && e.alt > 0 && !loading;
      e.ordersEnabled ??= !e.carriedBy && !e.hatch && e.teleportTicks === undefined && !e.takingOff && !loading;
      // ponytail: saves without per-type ore keep it as ore type 0.
      e.ores ??= [(e.cargo || 0) + (e.stock || 0), 0, 0];
      e.autoTarget = this.byId(e.autoTargetId) ?? null;
      delete e.autoTargetId;
    }
    for (const c of this.entities)
      if (c.order?.kind === 'pickup' && c.order.phase === 'lower') {
        const u = this.byId(c.order.targetId);
        if (u) u.ordersEnabled = false;
      }
    // Occupancy slots and watchers are rebuilt from the entities' own records.
    this.slotGrid = null;
    this.buildingCache = null;
    this.unitCells = this.occupants = this.stillCells = this.unitCellRecords = null;
    this.staticDirections = this.staticRecords = null;
    this.constructionExclusions = new Uint8Array(this.map.width * this.map.height);
    if (s.constructionExclusions) this.constructionExclusions.set(s.constructionExclusions);
    else for (const e of this.entities) if (e.type === 187) this.excludeConstruction(e.x, e.y);
    this.buildTerrain();
    this.refreshObstacles();
    this.refreshUnitCells();
    if (s.staticDirections && !migratedRepair) this.staticDirections.set(s.staticDirections);
    else if (Array.isArray(s.staleAir)) for (const k of s.staleAir) {
      if (Number.isInteger(k) && k >= 0 && k < this.map.width * this.map.height)
        this.changeStaticCell(0, k % this.map.width, Math.floor(k / this.map.width), true);
    }
    if (s.movementCells && !migratedRepair) {
      this.unitCells = new Map(s.movementCells.reserved);
      this.occupants = new Map(s.movementCells.occupied);
      this.stillCells.fill(0);
      for (const [key, id] of s.movementCells.still) this.stillCells[key] = id;
    }
    if (s.targetingCells && !migratedRepair) {
      this.slots().fill(0);
      for (const [key, id] of s.targetingCells) this.slotGrid[key] = id;
    }
    this.refreshFog();
    this.updatePower(true);
  },
};
