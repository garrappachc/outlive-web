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
      entities: this.entities.map(({ autoTarget, ...e }) => ({
        ...e,
        autoTargetId: autoTarget?.id,
      })),
      projectiles: this.projectiles,
      beams: this.beams,
      stances: this.stances,
      mines: this.mines ?? [],
      icbms: this.icbms ?? [],
      clouds: this.clouds ?? [],
      wind: this.wind,
      market: this.market,
      seed: this.seed,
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
      icbmSerial: this.icbmSerial ?? 0,
      powerGrid: this.powerGrid ?? null,
      pathBudget: this.pathBudget ?? 0,
      // The air-layer mask residue (0x4cb980) is part of the saved movement object natively.
      staleAir: [...(this.staleAir ?? [])],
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
    if (
      !Array.isArray(shots) ||
      !shots.every(
        p =>
          this.types.has(p.type) &&
          ['x', 'y', 'tx', 'ty', 'speed', 'attack'].every(k => Number.isFinite(p[k])) &&
          p.speed > 0,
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
    this.player = s.player;
    this.players = s.players;
    this.entities = s.entities;
    this.projectiles = shots;
    if (
      Array.isArray(s.stances) &&
      s.stances.length === this.players.length &&
      s.stances.every(r => Array.isArray(r) && r.length === this.players.length && r.every(v => [0, 1, 2].includes(v)))
    )
      this.stances = s.stances;
    else this.initStances();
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
    if (s.market && this.marketInfo) this.market = s.market;
    if (Number.isInteger(s.seed)) this.seed = s.seed;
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
    this.icbmSerial = s.icbmSerial ?? 0;
    // Saves without grid state connect every finished building afresh.
    this.powerGrid = s.powerGrid ?? null;
    this.pathBudget = s.pathBudget ?? 0;
    this.staleAir = new Set(Array.isArray(s.staleAir) ? s.staleAir.filter(Number.isInteger) : []);
    this.fog = s.fog;
    this.explored.set(s.explored);
    this.result = null;
    for (const e of this.entities) {
      // ponytail: saves without per-type ore keep it as ore type 0.
      e.ores ??= [(e.cargo || 0) + (e.stock || 0), 0, 0];
      e.autoTarget = this.entities.find(o => o.id === e.autoTargetId) ?? null;
      delete e.autoTargetId;
    }
    // Occupancy slots and watchers are rebuilt from the entities' own records.
    this.slotGrid = null;
    this.idMapSize = -1;
    this.buildTerrain();
    this.refreshObstacles();
    this.refreshFog();
    this.updatePower();
  },
};
