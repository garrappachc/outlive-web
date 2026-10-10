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
      nextId: this.nextId,
      time: this.time,
      tickCount: this.tickCount,
      slowCount: this.slowCount,
      accumulator: this.accumulator,
      ai: this.ai,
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
    if (!Number.isFinite(s.accumulator) || s.accumulator < 0 || s.accumulator >= STEP_SECONDS)
      throw new Error('Invalid save clock');
    this.player = s.player;
    this.players = s.players;
    this.entities = s.entities;
    this.projectiles = shots;
    this.effects = [];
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
    this.buildTerrain();
    this.refreshObstacles();
    this.refreshFog();
    this.updatePower();
  },
};
