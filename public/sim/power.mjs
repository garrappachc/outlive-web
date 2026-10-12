// Power grids and building efficiency.
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS, HP_EFFICIENCY } from './rules.mjs';

export const WIND_PLANT = 22,
  SOLAR = 47;

export const power = {
  // Wind (0x412650, every 5 Hz tick): direction 0–15 and speed 0–99, each stepping by one toward
  // a target. A reached direction picks a new target 20% of the time and waits 10–49 ticks; a
  // reached speed waits 10–49 ticks 80% of the time, else picks a new target; speed steps wait 0–4.
  windTick() {
    if (!this.wind) {
      const dir = this.random(16),
        speed = this.random(100);
      this.wind = { dir, speed, dirTarget: dir, speedTarget: speed, dirWait: 0, speedWait: 0 };
    }
    const w = this.wind;
    if (w.dirWait) w.dirWait--;
    else {
      if (w.dir === w.dirTarget) {
        if (this.random(1000) < 200) w.dirTarget = this.random(16);
      } else if (w.dirTarget < w.dir)
        w.dir = (w.dir - w.dirTarget < 8 ? w.dir - 1 : w.dir + 1) & 15;
      else w.dir = (w.dirTarget - w.dir < 8 ? w.dir + 1 : w.dir - 1) & 15;
      w.dirWait = this.random(40) + 10;
    }
    if (w.speedWait) {
      w.speedWait--;
      return;
    }
    if (w.speed === w.speedTarget) {
      if (this.random(1000) >= 200) {
        w.speedWait = this.random(40) + 10;
        return;
      }
      w.speedTarget = this.random(100);
    } else w.speed += w.speedTarget < w.speed ? -1 : 1;
    w.speedWait = this.random(5);
  },
  // 0x478360: the Wind Power Plant adds wind speed − 50; on high ground (terrain flag 0x8000)
  // it adds research 12's value and the Solar Collector research 92's.
  windSupply(e) {
    const high = { [WIND_PLANT]: 12, [SOLAR]: 92 }[e.type],
      bonus =
        high && this.highGround(Math.round(e.x), Math.round(e.y))
          ? (this.researchInfo?.get(high)?.value ?? 0)
          : 0;
    return (e.type === WIND_PLANT ? (this.wind?.speed ?? 50) - 50 : 0) + bonus;
  },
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
    // Human grid links, kept for the grid display (0x42f050 draws one line per link).
    this.powerLinks = [];
    for (let i = 0; i < done.length; i++)
      for (let j = i + 1; j < done.length; j++) {
        const a = done[i],
          b = done[j];
        if (
          a.owner === b.owner &&
          this.type(a).faction !== 1 &&
          this.type(b).faction !== 1 &&
          this.inRange(a, b, Math.min(this.type(a).sightRange, this.type(b).sightRange))
        ) {
          parent.set(root(a.id), root(b.id));
          this.powerLinks.push([a.id, b.id]);
        }
      }
    const grids = new Map();
    for (const p of this.players) {
      p.energy = 0;
      p.demand = 0;
    }
    for (const e of done) {
      const t = this.type(e),
        g = grids.get(root(e.id)) || { supply: 0, demand: 0 };
      const supply = (t.powerSupply || 0) + this.researchBonus(e, 'power') + this.windSupply(e);
      g.supply += supply;
      // Each plugged-in Electro adds its u16 payload 0x26c (500) of demand (0x4e06b0).
      const demand = (t.powerDemand || 0) + (e.leeches ?? 0) * this.leechDemand();
      g.demand += demand;
      grids.set(root(e.id), g);
      const p = this.players[e.owner];
      if (p) {
        p.energy += supply;
        p.demand += demand;
      }
    }
    for (const e of done) {
      const g = grids.get(root(e.id));
      e.grid = root(e.id);
      e.gridSupply = g.supply;
      e.gridDemand = g.demand;
      e.power = g.demand ? Math.max(64, Math.floor((g.supply * 256) / g.demand)) : 256;
    }
  },
  // 0x42d710 (every slow tick, at most once per 900 ticks): "Insufficient Energy" with sound 427
  // (CONST 0x3cc). Humans also get a green ping per short grid, at the mean cell of its consumers
  // (0x42e750: power plants and substations excluded, defences only if nothing else).
  powerAlert() {
    const p = this.players[this.player];
    if (!p || this.tickCount < (this.powerAlertAt ?? 0)) return;
    if (p.faction === 1 && p.energy >= p.demand) return;
    if (p.faction !== 1) {
      const grids = new Map();
      for (const e of this.owned())
        if (e.grid !== undefined && BUILDINGS.has(e.type) && ![22, 23, 24].includes(e.type))
          (grids.get(e.grid) ?? grids.set(e.grid, []).get(e.grid)).push(e);
      let short = false;
      for (const members of grids.values()) {
        if ((members[0].power ?? 256) >= 256) continue;
        const main = members.filter(e => e.type !== 18),
          at = main.length ? main : members;
        short = true;
        this.ping(
          Math.round(at.reduce((s, e) => s + e.x, 0) / at.length),
          Math.round(at.reduce((s, e) => s + e.y, 0) / at.length),
          true,
          null,
          true,
        );
      }
      if (!short) return;
    }
    this.notify('Insufficient Energy');
    this.sound(427);
    this.powerAlertAt = this.tickCount + 900;
  },
  efficiency(e) {
    return Math.min(e.power ?? 256, HP_EFFICIENCY[Math.floor((e.hp * 4) / e.maxHp)]);
  },
};
