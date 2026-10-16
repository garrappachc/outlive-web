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
  // Native grid store (DAT_005959a8): grid ids 1… (count at +0x8e80, at most 0xf0 human grids),
  // robots' wireless grid 0xf0 + owner; per grid supply/demand totals, per building its own
  // supply/demand, and the links between human buildings within each other's sight discs.
  grids() {
    return (this.powerGrid ??= {
      count: 1,
      of: {},
      sup: {},
      dem: {},
      links: {},
      supply: Array(256).fill(0),
      demand: Array(256).fill(0),
    });
  },
  // 0x4e0450 / 0x5001d0: a plant's supply, a quarter of it lost below 3/4 HP, three quarters
  // below 1/4.
  supplyOf(e) {
    const t = this.type(e),
      full = (t.powerSupply || 0) + this.researchBonus(e, 'power') + this.windSupply(e),
      q = Math.floor((e.hp * 4) / e.maxHp);
    return (q === 0 ? full >> 2 : q < 3 ? full - (full >> 2) : full) & 0xffff;
  },
  demandOf(e) {
    // Each plugged-in Electro adds its u16 payload 0x26c (500) of demand (0x4e06b0).
    return ((this.type(e).powerDemand || 0) + (e.leeches ?? 0) * this.leechDemand()) & 0xffff;
  },
  // 0x42dd10: a human building links to every grid building whose anchor lies in its sight disc
  // and that has it in its own; their grids merge (0x42e090) and it joins the result, else a new
  // grid. Robots join their owner's wireless grid (0x42dc90).
  connectGrid(e) {
    const G = this.grids(),
      id = e.id,
      sup = this.supplyOf(e),
      dem = this.demandOf(e);
    let g = 0;
    if (this.type(e).faction === 1) g = 0xf0 + e.owner;
    else {
      const x = Math.round(e.x),
        y = Math.round(e.y);
      for (const [dx, dy] of this.disc(this.type(e).sightRange)) {
        const cx = x + dx,
          cy = y + dy;
        if (cx <= 0 || cy <= 0 || cx >= this.map.width - 1 || cy >= this.map.height - 1) continue;
        const o = this.gridAnchors.get(cy * this.map.width + cx),
          og = o && G.of[o.id];
        if (!og || og >= 0xf0 || !this.inRange(o, e, this.type(o).sightRange)) continue;
        g = !g ? og : g !== og ? this.mergeGrids(g, og) : g;
        (G.links[id] ??= []).unshift(o.id);
        (G.links[o.id] ??= []).unshift(id);
      }
      if (!g) {
        if (G.count === 0xf0) return;
        g = G.count++;
      }
    }
    G.of[id] = g;
    G.sup[id] = sup;
    G.dem[id] = dem;
    G.supply[g] += sup;
    G.demand[g] += dem;
  },
  // 0x42e090: b joins a; the last grid id moves into b's slot. Returns the merged grid's id.
  mergeGrids(a, b) {
    const G = this.grids(),
      last = G.count - 1;
    for (const id in G.of) {
      if (G.of[id] === b) G.of[id] = a;
      if (G.of[id] === last) G.of[id] = b;
    }
    G.supply[a] += G.supply[b];
    G.demand[a] += G.demand[b];
    G.supply[b] = G.supply[last];
    G.demand[b] = G.demand[last];
    G.count--;
    G.supply[G.count] = G.demand[G.count] = 0;
    return a !== G.count ? a : b;
  },
  // 0x42e230: a building leaves its grid; the rest is flooded again over the links, the first
  // part keeping the id and each further part getting a new one.
  disconnectGrid(id) {
    const G = this.grids(),
      g = G.of[id];
    if (!g) return;
    delete G.of[id];
    if (g >= 0xf0) {
      G.supply[g] -= G.sup[id];
      G.demand[g] -= G.dem[id];
      delete G.sup[id];
      delete G.dem[id];
      return;
    }
    delete G.sup[id];
    delete G.dem[id];
    G.supply[g] = G.demand[g] = 0;
    const links = G.links[id] ?? [];
    delete G.links[id];
    if (!links.length) {
      const last = G.count - 1;
      for (const o in G.of) if (G.of[o] === last) G.of[o] = g;
      G.supply[g] = G.supply[last];
      G.demand[g] = G.demand[last];
      G.count--;
      G.supply[G.count] = G.demand[G.count] = 0;
      return;
    }
    const seen = new Set([id]);
    let grid = g,
      first = true;
    const flood = o => {
      seen.add(o);
      G.of[o] = grid;
      G.supply[grid] += G.sup[o];
      G.demand[grid] += G.dem[o];
      for (const n of G.links[o] ?? []) if (!seen.has(n)) flood(n);
    };
    for (const o of links) {
      if (seen.has(o)) continue;
      if (!first && G.count < 0x100) grid = G.count++;
      first = false;
      flood(o);
    }
    for (const o of links) G.links[o] = G.links[o].filter(n => n !== id);
  },
  // Buildings join a grid when finished (0x4e38c0 / 0x4e1210) and leave it when destroyed,
  // locked (0x486ab0), demolished or taken over; supply and demand follow wind, research, HP and
  // plugged Electros. Ratio = ⌊⌊demand · supply / grid demand⌋ · 256 / demand⌋ (0x42e690).
  updatePower(deferLeechDemand = false) {
    const G = this.grids(),
      members = this.entities.filter(
        e => e.hp > 0 && e.owner < 8 && !this.isConstructionSite(e) && !e.demolishing && BUILDINGS.has(e.type) && !this.locked(e),
      ),
      ids = new Set(members.map(e => e.id));
    this.gridAnchors = new Map();
    for (const e of members) this.gridAnchors.set(Math.round(e.y) * this.map.width + Math.round(e.x), e);
    for (const id of Object.keys(G.of).map(Number)) {
      const e = this.entity(id);
      // A building taken over leaves and joins again (0x4dcd70).
      if (!ids.has(id) || (G.of[id] >= 0xf0 ? G.of[id] !== 0xf0 + e.owner : this.type(e).faction === 1))
        this.disconnectGrid(id);
    }
    for (const e of members) if (!G.of[e.id]) this.connectGrid(e);
    for (const e of members) {
      const g = G.of[e.id];
      if (!g) continue;
      const sup = this.supplyOf(e),
        dem = deferLeechDemand ? G.dem[e.id] : this.demandOf(e);
      G.supply[g] += sup - G.sup[e.id];
      G.demand[g] += dem - G.dem[e.id];
      G.sup[e.id] = sup;
      G.dem[e.id] = dem;
    }
    for (const p of this.players) {
      p.energy = 0;
      p.demand = 0;
    }
    // Human links, kept for the grid display (0x42f050 draws one line per link).
    this.powerLinks = [];
    for (const [id, links] of Object.entries(G.links))
      for (const o of links) if (Number(id) < o) this.powerLinks.push([Number(id), o]);
    for (const e of this.entities) {
      if (!BUILDINGS.has(e.type)) continue;
      const g = G.of[e.id];
      if (!g) {
        e.grid = undefined;
        e.power = 256;
        continue;
      }
      const sup = G.sup[e.id], dem = G.dem[e.id], p = this.players[e.owner];
      this.refreshGridPower(e);
      if (p) {
        p.energy += sup;
        p.demand += dem;
      }
    }
  },
  // 0x42e690 reads the grid at the moment a consumer requests its share.
  refreshGridPower(e) {
    const G = this.grids(), g = G.of[e.id], dem = G.dem[e.id], total = G.demand[g];
    e.grid = g;
    e.gridSupply = G.supply[g];
    e.gridDemand = total;
    const share = total > 0 ? Math.trunc(Math.imul(dem, G.supply[g]) / total) : 0;
    e.power = dem ? Math.max(64, Math.trunc((share << 8) / dem)) : 256;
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
