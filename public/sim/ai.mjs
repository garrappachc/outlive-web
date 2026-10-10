// Computer opponent. New heuristic code, not the original AI.
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS, BUILDERS, GATHERERS, FACTORIES, EXTRACTORS, SCRAPS } from './rules.mjs';

export const ai = {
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
      // Idle laboratories take the first research they can start (records are in tree order).
      for (const lab of owned.filter(e => !e.researching)) this.autoResearch(lab);
      for (const f of owned.filter(e => FACTORIES[e.type] && e.queue.length < 2)) {
        // The strongest unlocked combat unit (factory lists are ordered weakest first).
        const army = FACTORIES[f.type].filter(
            t => !BUILDERS.has(t) && !GATHERERS.has(t) && this.unlocked(p.id, t),
          ),
          want = BUILDERS.has(builder?.type)
            ? [13, 37].includes(f.type)
              ? (army.at(-1) ?? null)
              : null
            : robot
              ? 25
              : 0;
        if (want !== null && FACTORIES[f.type].includes(want)) this.produce(f.id, want, p.id);
      }
      // Abilities are used in combat once their meter is full (native auto mode 0x4dc1d0).
      for (const u of owned) if (u.autoTarget && this.ability(u)) this.activate(u);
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
  },
};
