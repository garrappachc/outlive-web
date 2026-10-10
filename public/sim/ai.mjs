// Computer opponent, organised like the native AI (0x45c7a0–0x480c50): one computer player is
// served per AI tick in turn (0x45cc90), and each runs modules whose period divides its own tick
// count (module table +0x1c0a, period byte +0x12, dispatcher 0x4704c0). The modules' decisions
// here are our own heuristics; see docs/MECHANICS.md ("AI") for what is native.
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import {
  AIR,
  BUILDERS,
  BUILDINGS,
  EXTRACTORS,
  FACTORIES,
  GATHERERS,
  MINE,
  SCRAPS,
  distance,
} from './rules.mjs';
import { INTEL_CENTERS } from './intelligence.mjs';

const AI_EVERY = 10; // simulation ticks per AI tick (one computer player each)
// Per faction: HQ, power plant, refinery, extractor, factory list, laboratory, intelligence.
const PLAN = [
  { hq: 12, power: 22, refinery: 15, extractor: 16, factories: [13, 14], lab: 19, intel: 21 },
  { hq: 36, power: 47, refinery: 39, extractor: 40, factories: [37, 38], lab: 44, intel: 46 },
];
// Module → period in AI ticks.
const MODULES = [
  ['economy', 2],
  ['research', 3],
  ['production', 2],
  ['recon', 6],
  ['defence', 1],
  ['attack', 4],
  ['espionage', 12],
];

export const ai = {
  think() {
    const players = this.players.filter(p => p.id !== this.player && !p.defeated);
    if (!players.length) return;
    this.aiTurn = ((this.aiTurn ?? -1) + 1) % players.length;
    const p = players[this.aiTurn],
      owned = this.owned(p.id).filter(e => !e.carriedBy),
      home = owned.find(e => e.type === PLAN[0].hq || e.type === PLAN[1].hq) ?? owned[0];
    if (!home) return;
    p.aiTicks = (p.aiTicks ?? 0) + 1;
    const ctx = { p, owned, home, plan: PLAN[p.faction === 1 ? 1 : 0] };
    for (const [module, period] of MODULES) if (p.aiTicks % period === 0) this[`ai_${module}`](ctx);
  },
  aiStructure(ctx, type, near = ctx.home) {
    const builder = ctx.owned.find(e => BUILDERS.has(e.type) && !e.order);
    if (!builder || this.players[ctx.p.id].credits < this.types.get(type).cost) return false;
    if (!this.unlocked(ctx.p.id, type)) return false;
    for (let r = 4; r <= 14; r++)
      for (let dy = -r; dy <= r; dy += 2)
        for (let dx = -r; dx <= r; dx += 2)
          if (this.canPlace(type, near.x + dx, near.y + dy, ctx.p.id))
            return this.build(builder.id, type, near.x + dx, near.y + dy, ctx.p.id) === true;
    return false;
  },
  count(ctx, type) {
    return ctx.owned.filter(e => e.type === type).length;
  },
  // Base and economy: HQ, power ahead of demand, extractors on the nearest mines, gatherers and
  // builders, a laboratory and a second factory once the base runs.
  ai_economy(ctx) {
    const { p, plan, owned, home } = ctx,
      extractors = this.count(ctx, plan.extractor),
      builders = owned.filter(e => BUILDERS.has(e.type)).length,
      gatherers = owned.filter(e => GATHERERS.has(e.type)).length;
    // Workers first: builders (Morphers are used up by building) and two gatherers per extractor.
    for (const f of owned.filter(e => e.type === plan.hq && e.progress >= 1 && e.queue.length < 2)) {
      const kind = builders < 2 ? BUILDERS : gatherers < 2 * extractors + 1 ? GATHERERS : null,
        want = kind && FACTORIES[f.type].find(t => kind.has(t));
      if (want !== undefined && want !== null) this.produce(f.id, want, p.id);
    }
    for (const g of owned.filter(e => GATHERERS.has(e.type) && !e.order)) {
      const source = this.nearest(
        g,
        n => (n.owner === p.id && EXTRACTORS.has(n.type) && n.progress >= 1) || n.type === SCRAPS,
      );
      if (source) this.issue([g.id], 'gather', source, p.id);
    }
    // Then one structure per turn, in order of need.
    if (!this.count(ctx, plan.hq)) return this.aiStructure(ctx, plan.hq);
    if (p.energy < p.demand + 100 && this.aiStructure(ctx, plan.power)) return;
    if (extractors < 2) {
      const mine = this.nearest(home, n => n.type === MINE && n.hp > 0 && !this.mineTaken(n), 40);
      if (mine && this.aiStructure(ctx, plan.extractor, mine)) return;
    }
    for (const type of [plan.factories[0], plan.refinery, plan.lab])
      if (!this.count(ctx, type)) {
        if (this.aiStructure(ctx, type)) return;
      }
    if (p.credits > 4000 && !this.count(ctx, plan.factories[1]) && this.aiStructure(ctx, plan.factories[1]))
      return;
    if (p.credits > 6000 && !this.count(ctx, plan.intel)) this.aiStructure(ctx, plan.intel);
  },
  mineTaken(mine) {
    return this.entities.some(e => e.hp > 0 && EXTRACTORS.has(e.type) && distance(e, mine) < 2);
  },
  // Research module (native "Modulo de Pesquisa"): idle laboratories and self-upgrading
  // buildings take the next research in tree order.
  ai_research(ctx) {
    const { p, owned } = ctx;
    for (const b of owned.filter(e => BUILDINGS.has(e.type) && !e.researching)) {
      const options = this.researchOptions(b).filter(r => this.researchable(p.id, r.id)),
        units = options.filter(r => (r.category & 0xff) === 1);
      // Unit unlocks first, at any cost; other research keeps a reserve (native commitCred).
      const next = units[0] ?? (p.credits >= 1500 ? options[0] : null);
      if (next) this.startResearch(b.id, next.id, p.id);
    }
  },
  // Production: the strongest unlocked unit, anti-aircraft when the enemy fields mostly aircraft
  // (the native AI tracks ground/air damage and HP per player: damTer/damAer/hpTer/hpAer).
  ai_production(ctx) {
    const { p, owned } = ctx,
      enemies = this.entities.filter(e => e.hp > 0 && e.owner < 8 && e.owner !== p.id && !BUILDINGS.has(e.type)),
      airShare = enemies.length ? enemies.filter(e => AIR.has(e.type)).length / enemies.length : 0;
    for (const f of owned.filter(e => FACTORIES[e.type] && e.progress >= 1 && e.queue.length < 2)) {
      if (ctx.plan.hq === f.type) continue;
      const army = FACTORIES[f.type].filter(
        t => !BUILDERS.has(t) && !GATHERERS.has(t) && this.unlocked(p.id, t) && this.types.get(t).weapons?.some(w => w.damage),
      );
      const antiAir = army.filter(t => this.types.get(t).weapons.some(w => w.targetMask & 2)),
        pick = airShare > 0.4 && antiAir.length ? antiAir : army;
      if (pick.length) this.produce(f.id, pick[this.random(Math.min(3, pick.length)) + Math.max(0, pick.length - 3)], p.id);
    }
  },
  // Reconnaissance (native "Modulo de Reconhecimento", 8×8-cell explored mask 0x41ded0): a fast
  // unit scouts toward the enemy's start until it has been seen.
  ai_recon(ctx) {
    const { p, owned } = ctx;
    if (p.enemySeen) return;
    const scout = owned.find(e => (e.type === 2 || AIR.has(e.type)) && !e.order);
    const enemy = this.players.find(o => o.id !== p.id && !o.defeated && o.x !== undefined);
    if (scout && enemy) this.issue([scout.id], 'move', { x: enemy.x, y: enemy.y }, p.id);
    if (enemy && owned.some(e => distance(e, enemy) < 12)) p.enemySeen = true;
  },
  // Defence: units near home answer an attack on the base.
  ai_defence(ctx) {
    const { p, owned, home } = ctx,
      hit = p.attackedAt;
    if (!hit || this.tickCount - hit.tick > 150 || distance(hit, home) > 20) return;
    const guards = owned.filter(
      e => !BUILDINGS.has(e.type) && this.weapons(e).length && !BUILDERS.has(e.type) && !GATHERERS.has(e.type) && distance(e, home) < 25 && e.order?.kind !== 'attackMove',
    );
    if (guards.length) this.issue(guards.map(e => e.id), 'attackMove', hit, p.id);
  },
  // Attack waves: once the army reaches the wave size (growing over time), it moves on the
  // nearest known enemy building; abilities are used in combat when full.
  ai_attack(ctx) {
    const { p, owned, home } = ctx;
    for (const u of owned) {
      if (!u.autoTarget || !this.ability(u)) continue;
      if (u.type === 3) this.dominate(u.id, u.autoTarget.id, p.id);
      else if (u.type === 27) this.nova(u.id, p.id);
      else if (u.type === 9) this.incendiary(u.id, u.autoTarget, p.id);
      else if (u.type === 29) this.radioactiveCloud(u.id, u.autoTarget, p.id);
      if ([33, 34, 35].includes(u.type) && !u.shield) this.toggleForceField(u.id, p.id);
      else if (u.type === 30) this.incineratorBeam(u.id, u.autoTarget.id, p.id);
      else this.activate(u);
    }
    const force = owned.filter(
      e => !BUILDINGS.has(e.type) && !BUILDERS.has(e.type) && !GATHERERS.has(e.type) && this.weapons(e).length && !e.order,
    );
    for (const hq of owned.filter(e => e.type === 12 && (e.icbmCharge ?? 0) >= 100 * 65536)) {
      const site = this.nearest(hq, n => n.owner < 8 && n.owner !== p.id && BUILDINGS.has(n.type));
      if (site) this.launchIcbm(hq.id, site, p.id);
    }
    const wave = 4 + Math.min(12, Math.floor(this.time / 180));
    if (this.time < 90 || force.length < wave) return;
    const target =
      this.nearest(home, n => n.owner < 8 && n.owner !== p.id && BUILDINGS.has(n.type)) ??
      this.nearest(home, n => n.owner < 8 && n.owner !== p.id);
    if (target) this.issue(force.map(e => e.id), 'attackMove', target, p.id);
  },
  // Espionage (native "Modulo de Inteligencia"): steal research from the strongest same-race
  // player, otherwise monitor an enemy.
  ai_espionage(ctx) {
    const { p, owned } = ctx,
      center = owned.find(e => INTEL_CENTERS.includes(e.type) && e.progress >= 1 && !e.spy);
    if (!center || !this.intelInfo) return;
    const rivals = this.players.filter(o => o.id !== p.id && !o.defeated);
    if (!rivals.length) return;
    const target = rivals[this.random(rivals.length)].id;
    if (center.type === 46 && (center.viruses ?? 0) < 3) this.createVirus(center.id, p.id);
    const mission = this.players[target].faction === p.faction ? 2 : 3;
    this.startMission(center.id, mission, target, null, p.id);
  },
};

export { AI_EVERY };
