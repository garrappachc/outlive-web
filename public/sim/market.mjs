// The vehicle Market shared by all players (native 0x489580–0x48ae30, data section MARKET).
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS, clamp, distance } from './rules.mjs';

export const MARKET = 20;
const UNIT_CAP = 150; // 0x48ae30 refuses purchases at 150 units

// Gaussian (Box–Muller, native 0x48b390) from the simulation's seeded generator.
function gaussian(sim) {
  let u, v, s;
  do {
    u = sim.random(1_000_000) * 2e-6 - 1;
    v = sim.random(1_000_000) * 2e-6 - 1;
    s = u * u + v * v;
  } while (s >= 1 || s === 0);
  return u * Math.sqrt((-2 * Math.log(s)) / s);
}

export const market = {
  initMarket(data) {
    // 0x489800: "Map defaults" takes level, offers and weights from the map header.
    this.marketInfo = !this.gameType && this.map.market ? { ...data, ...this.map.market } : data;
    this.market ??= {
      demand: Array(11).fill(0),
      selling: Array(11).fill(0),
      noise: Array(11).fill(0),
      offers: [],
      count: this.marketInfo.offers,
      timer: 0,
      growTimer: 0,
      decayTimer: 0,
    };
  },
  // Price curve step for a demand offset (centre = neutral, negative = scarcer = dearer).
  marketStep(offset) {
    const centre = this.marketInfo.prices.length >> 1;
    return clamp(centre + offset, 0, centre * 2);
  },
  // Native 0x489e20: curve price + noise, clamped to the curve's ends.
  marketPrice(type) {
    const { prices } = this.marketInfo,
      cost = this.types.get(type).cost,
      percent = p => Math.trunc((p * cost) / 100);
    return clamp(
      percent(prices[this.marketStep(this.market.demand[type])]) + this.market.noise[type],
      percent(prices.at(-1)),
      percent(prices[0]),
    );
  },
  // Native 0x489c20: quoted when the vehicle is sent, by HP (at least 10%) and pending sales.
  sellPrice(e) {
    const { prices, sellMargin } = this.marketInfo,
      cost = this.type(e).cost,
      hp = Math.max(10, Math.floor((e.hp * 100) / e.maxHp)),
      step = this.marketStep(this.market.demand[e.type] + this.market.selling[e.type]),
      price =
        Math.trunc(((prices[step] - sellMargin) * hp * cost) / 10000) + this.market.noise[e.type];
    return clamp(
      price,
      Math.trunc(((prices.at(-1) - sellMargin) * cost) / 100),
      Math.trunc(((prices[0] - sellMargin) * cost) / 100),
    );
  },
  // Native 0x4899b0 (5 Hz): every period..2·period ticks the offers are redrawn from the
  // weighted pool of vehicles some player can build; offers grow back and demand decays.
  marketTick() {
    const m = this.market,
      d = this.marketInfo,
      level = d.level;
    if (--m.timer > 0) return;
    m.timer = d.period[level] + this.random(d.period[level] + 1);
    const pool = [];
    d.weights.forEach((w, type) => {
      if (this.players.some(p => this.unlocked(p.id, type)))
        for (let k = 0; k < w; k++) pool.push(type);
    });
    if (--m.growTimer < 1) {
      m.growTimer = d.growEvery[level];
      m.count = Math.min(d.offers, m.count + d.grow[level]);
    }
    if (--m.decayTimer < 1) {
      m.decayTimer = d.decayEvery[level];
      m.demand = m.demand.map(v => v - Math.sign(v));
    }
    m.offers = pool.length
      ? Array.from({ length: m.count }, () => pool[this.random(pool.length)]).sort((a, b) => a - b)
      : [];
    m.noise = m.noise.map((_, type) => {
      const base = (d.prices[this.marketStep(m.demand[type])] * this.types.get(type).cost) / 100;
      return Math.trunc(gaussian(this) * Math.trunc((base * d.noise) / 100));
    });
  },
  // Native 0x48ae30: buy an offered vehicle; it appears at the Market's exit.
  buy(marketId, slot, owner = this.player) {
    const b = this.entity(marketId),
      p = this.players[owner],
      m = this.market,
      type = m?.offers[slot];
    if (!b || b.owner !== owner || b.type !== MARKET || this.isConstructionSite(b) || type === undefined)
      return 'Select a Market.';
    const price = this.marketPrice(type);
    if (p.credits < price) return 'Not enough credits.';
    if (this.owned(owner).filter(e => !BUILDINGS.has(e.type)).length >= UNIT_CAP)
      return 'Unit limit reached.';
    const t = this.type(b),
      spawn = this.spawnCell(Math.round(b.x) + (t.spawnX || 0), Math.round(b.y) + (t.spawnY || 0), type);
    this.spend(p.id, price, 0);
    m.demand[type] = Math.max(-(this.marketInfo.prices.length >> 1), m.demand[type] - 1);
    m.offers.splice(slot, 1);
    m.count--;
    const unit = this.add(type, owner, spawn.x, spawn.y, { maint: p.maintenance });
    this.countStat(0, unit);
    unit.retreatPoint = { ...(b.options?.point ?? b.retreatPoint ?? this.cellOf(b)) };
    // The vehicle takes the Market's Advanced Options, heads for its rally point (order 0x83)
    // and, for the player, answers with its ready voice (payload 0x23f).
    if (b.options) this.setAdvancedOptions([unit.id], b.options, owner);
    this.queueRally(unit, b);
    if (owner === this.player) this.sound(this.types.get(type).voice?.ready);
    return true;
  },
  // Native 0x48ad20 / 0x48ad40: the vehicle drives into the Market and is paid the price quoted
  // when it was sent.
  sell(unitId, marketId, owner = this.player) {
    const e = this.entity(unitId),
      b = this.entity(marketId);
    if (!e || e.owner !== owner || !b || b.type !== MARKET || b.owner !== owner)
      return 'Select a Market.';
    if (!this.marketInfo || e.type > 10 || BUILDINGS.has(e.type)) return 'The Market buys vehicles only.';
    if (e.order?.kind === 'sell') return 'This unit is already going to the market';
    const t = this.type(b),
      exit = { x: Math.round(b.x) + (t.spawnX || 0), y: Math.round(b.y) + (t.spawnY || 0) };
    this.cleanupOrder(e);
    e.order = { kind: 'sell', targetId: b.id, price: this.sellPrice(e), ...exit };
    this.market.selling[e.type]++;
    this.pathTo(e, exit);
    return true;
  },
  cancelSale(e) {
    if (e.order?.kind !== 'sell') return;
    this.market.selling[e.type]--;
    e.order = null;
    e.path = [];
  },
  // Called from the 5 Hz update for vehicles on their way to the Market.
  deliver(e) {
    const b = this.entity(e.order.targetId);
    if (!b) return this.cancelSale(e);
    if (distance(e, e.order) > 1.5) {
      if (!e.path.length) this.pathTo(e, e.order);
      return;
    }
    const m = this.market;
    m.selling[e.type]--;
    m.demand[e.type] = Math.min(this.marketInfo.prices.length >> 1, m.demand[e.type] + 1);
    this.earn(e.owner, e.order.price, 0);
    this.countStat(4, e);
    this.setEntityHp(e, 0);
    e.sold = true;
    // Order 4: the death handler 0x403c50 (cause 0, no salvage) also takes a Transporter's cargo.
    this.onDeath(e);
    e.order = null;
    this.refreshUnitCells();
  },
};
