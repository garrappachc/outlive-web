// Power grids and building efficiency.
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS, HP_EFFICIENCY } from './rules.mjs';

export const power = {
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
      const supply = (t.powerSupply || 0) + this.researchBonus(e, 'power');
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
      e.power = g.demand ? Math.max(64, Math.floor((g.supply * 256) / g.demand)) : 256;
    }
  },
  efficiency(e) {
    return Math.min(e.power ?? 256, HP_EFFICIENCY[Math.floor((e.hp * 4) / e.maxHp)]);
  },
};
