// Targeted and timed special abilities beyond the toggled ones in abilities.mjs: burning (Napalm,
// Incendiary Missile), Airstrike and Incubation.
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS, EXTRACTORS, PROCESSORS, SCRAPS, REFINE_DIVISOR } from './rules.mjs';
import { RECYCLE_FACILITY } from './orders.mjs';

const FIXED = 65536;
const MORPHER = 25,
  // 0x403c50 counts these with player stat 5 (0x422480).
  ROBOT_UNITS = new Set([25, 26, 27, 28, 29, 30, 31, 33, 34, 35]);
const word = (t, offset) => {
  const d = t.ability?.data ?? [],
    i = offset - 0x265;
  return (d[i] ?? 0) | ((d[i + 1] ?? 0) << 8);
};
// 0x55b724: fire damage a burning tree deals around it, row 0 calm (wind < 10), then one row
// per wind direction 0–15; each row is the 3×3 block, dy −1..1 then dx −1..1.
// prettier-ignore
const FIRE_SPREAD = [
  2, 2, 2, 2, 5, 2, 2, 2, 2,  5, 6, 5, 0, 5, 0, 0, 0, 0,  3, 6, 5, 0, 5, 2, 0, 0, 0,
  0, 5, 6, 0, 5, 5, 0, 0, 0,  0, 2, 5, 0, 5, 6, 0, 0, 3,  0, 0, 5, 0, 5, 6, 0, 0, 5,
  0, 0, 3, 0, 5, 6, 0, 2, 5,  0, 0, 0, 0, 5, 5, 0, 5, 6,  0, 0, 0, 0, 5, 2, 3, 6, 5,
  0, 0, 0, 0, 5, 0, 5, 6, 5,  0, 0, 0, 2, 5, 0, 5, 6, 3,  0, 0, 0, 5, 5, 0, 6, 5, 0,
  3, 0, 0, 6, 5, 0, 5, 2, 0,  5, 0, 0, 6, 5, 0, 5, 0, 0,  5, 2, 0, 6, 5, 0, 3, 0, 0,
  6, 5, 0, 5, 5, 0, 0, 0, 0,  5, 6, 3, 2, 5, 0, 0, 0, 0,
];
// 0x417b40: smoke (0x62–0x64) drifts by pixel per tick, x then y tables by wind direction
// for wind 10–49 (0x55b840 / 0x55b880) and 50+ (0x55b7c0 / 0x55b800).
const DRIFT = {
  light: [
    [0, 2, 3, 3, 4, 3, 3, 2, 0, -2, -3, -3, -4, -3, -3, -2],
    [-2, -2, -1, -1, 0, 1, 1, 2, 2, 2, 1, 1, 0, -1, -1, -2],
  ],
  strong: [
    [0, 3, 5, 6, 7, 6, 5, 3, 0, -3, -5, -6, -7, -6, -5, -3],
    [-3, -3, -2, -1, 0, 1, 2, 3, 3, 3, 2, 1, 0, -1, -2, -3],
  ],
};
export const LIVE_TREES = [224, 243],
  DEAD_TREES = [244, 254],
  MINE = 255,
  SMOKE = [0x62, 0x63, 0x64];
const isTree = (type, [lo, hi]) => type >= lo && type <= hi;
const ABOMINABLE = 50,
  CAMOUFLAGED_RAIDER = 51,
  VAMPIRE = 11;

// Damage sources that ignore armor (0x415270): the Chopper's shot 0x46, Corrosive Gas 0x5d, the
// Radioactive Cloud 0xa2 and a radiation leak 0xab.
export const GAS = 0x5d,
  RADIOACTIVE_CLOUD = 0xa2,
  LEAK = 0xab,
  NO_ARMOR = new Set([0x46, GAS, RADIOACTIVE_CLOUD, LEAK]);
const MINING = new Set([16, 17, 40, 41, MINE]);
export const specials = {
  // Tree fires (0x401000 states 4–8). A live tree whose HP falls below payload 0x36d burns
  // (state 5): every other slow tick it hits the 3×3 cells by FIRE_SPREAD (0x4171d0), itself
  // included, and puts flames up. Below 0x36f it becomes one of its dead tree types (0x4d5090),
  // still burning for the dead type's 0x37a ticks (6), then smoking (7) until it is out (8).
  treeTick(e) {
    const f = this.type(e).fire;
    if (!e.fire) {
      if (!isTree(e.type, LIVE_TREES) || e.hp >= f.burnAt) return;
      e.fire = 5;
      this.changePathCost(1, Math.round(e.x), Math.round(e.y), 1, 10);
      return;
    }
    const odd = this.slowCount & 1;
    if (e.fire === 5) {
      if (odd) {
        this.spreadFire(e);
        this.flame(e);
      }
      if (e.hp < f.burntAt && e.hp > 0) {
        const dead = f.deadTypes[this.random(f.deadTypes.length)] ?? DEAD_TREES[0];
        e.type = dead;
        e.fire = 6;
        e.smoulder = this.types.get(dead).fire.smoulder;
        this.refreshObstacles();
      }
    } else if (e.fire === 6 || e.fire === 7) {
      const state = e.fire;
      if (e.smoulder) e.smoulder--;
      else {
        e.fire++;
        if (state === 6) this.changePathCost(1, Math.round(e.x), Math.round(e.y), 1, -10);
      }
      if (odd) {
        if (state === 6) this.spreadFire(e);
        this.flame(e);
      }
    }
  },
  // 0x401000 states 9 / 0x18: a working building at three quarters of its HP or more puffs
  // smoke 0x62–0x64 from each chimney.
  chimneySmoke(e) {
    const t = this.type(e);
    if (Math.floor((e.hp * 4) / e.maxHp) <= 2) return;
    for (const [x, y] of t.chimneys ?? [])
      this.spawnEffect(SMOKE[this.random(3)], Math.round(e.x), Math.round(e.y), {
        px: t.drawX + x - 24,
        py: t.drawY + y - 12,
      });
  },
  // Flames / smoke 0x62–0x64 at the object's payload (0x22b, 0x22d) point.
  flame(o) {
    const t = this.type(o);
    this.spawnEffect(SMOKE[this.random(3)], Math.round(o.x), Math.round(o.y), {
      px: t.drawX + (t.fire?.x ?? 0) - 24,
      py: t.drawY + (t.fire?.y ?? 0) - 12,
    });
  },
  // 0x4171d0: every object on the 3×3 cells takes its cell's value once (armor applies, no
  // attacker); dead trees are spared, others light up unless they already burn.
  spreadFire(e) {
    const w = this.wind,
      row = !w || w.speed < 10 ? 0 : w.dir + 1,
      cx = Math.round(e.x),
      cy = Math.round(e.y),
      hit = new Set();
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const v = FIRE_SPREAD[row * 9 + (dy + 1) * 3 + dx + 1];
        if (!v) continue;
        // ponytail: scans every entity per cell; fires are few.
        for (const o of this.entities) {
          // Footprint cells lie within 4 of the centre: skip building the list for far objects.
          if (Math.abs(Math.round(o.x) - cx - dx) > 4 || Math.abs(Math.round(o.y) - cy - dy) > 4)
            continue;
          if (o.hp <= 0 || hit.has(o) || o.carriedBy || this.airborne(o) || o.type === MINE)
            continue;
          if (isTree(o.type, DEAD_TREES)) continue;
          const on =
            BUILDINGS.has(o.type) || o.owner === 8
              ? this.cells(o.type, o.x, o.y, true).some(c => c.x === cx + dx && c.y === cy + dy)
              : Math.round(o.x) === cx + dx && Math.round(o.y) === cy + dy;
          if (!on) continue;
          hit.add(o);
          this.applyDamage(o, v, null);
          if ((dx || dy) && o.fire !== 5) this.flame(o);
          this.fleeFire(o);
        }
      }
  },
  // 0x4171d0: an idle unit caught by the fire runs off (order 0x54); an attacking one only when
  // it can still hit its target from the flee cell.
  // A unit answering a call for help (order 6, kept order in `resume`) runs like an idle one.
  fleeFire(u) {
    if (
      u.hp <= 0 ||
      BUILDINGS.has(u.type) ||
      u.owner === 8 ||
      (u.order && u.order.kind !== 'attack')
    )
      return;
    const cell = this.fleeCell(u),
      target = u.order && this.entity(u.order.targetId);
    if (
      u.order &&
      !u.order.resume &&
      !(target && cell && this.inRange({ ...u, ...cell }, target, this.attackRange(u)))
    )
      return;
    this.flee(u, cell);
  },
  // 0x415270 (tail; also the invulnerable Heavy Tank, which takes nothing): a unit hit by
  // Corrosive Gas or a radiation leak runs off (order 0x54) when idle (1), answering a call (6),
  // roaming (0x11) or attacking (3) a target still in reach from the flee cell, not moving
  // (pathStatus 3) and holding command flag 8. Neutrals and aircraft too; the Radioactive
  // Cloud 0xa2 does not count (and, spawned without an attacker, provokes no reaction at all).
  fleeCloud(u) {
    const o = u.order;
    if (this.type(u).kind !== 0 || u.pathStatus === 3 || u.ordersEnabled === false || u.carriedBy ||
        u.teleportTicks !== undefined || u.hatch || u.alt > 0 ||
        (o && !['attack', 'stand', 'roam'].includes(o.kind)))
      return;
    const cell = this.fleeCell(u);
    if (!cell) return;
    if (o?.kind === 'attack' && !o.resume) {
      const target = this.entity(o.targetId);
      if (!target || !this.inRange({ ...u, ...cell }, target, this.attackRange(u))) return;
    }
    // The damage handler tests one cell, then order 0x54 rolls its own destination.
    this.flee(u);
  },
  // Smoke drift (0x417b40, every tick): calm air lifts it, wind carries it.
  driftSmoke() {
    const w = this.wind ?? { speed: 0, dir: 0 };
    for (const fx of this.effects) {
      if (!SMOKE.includes(fx.type)) continue;
      fx.px = (fx.px ?? 0) + this.random(3) - 1;
      if (w.speed < 10) fx.py = (fx.py ?? 0) + this.random(3) - 6;
      else {
        const [tx, ty] = DRIFT[w.speed < 50 ? 'light' : 'strong'];
        fx.px += tx[w.dir];
        fx.py = (fx.py ?? 0) + this.random(3) + ty[w.dir] - 1;
      }
    }
  },
  // Burning (0x4127b0 cases 0x6c / 0x70, fire object 0x4f1030): a fire on the target deals
  // attack · weight / 3000 per 5 Hz tick, ignoring armor, for the shooter's payload 0x267 ticks
  // (Napalm: attack payload 0x267, lifetime 0x269).
  // Re-igniting keeps the longer lifetime (fire spots are refreshed, not stacked).
  ignite(target, attack, shooterType, owner, allowDead = false) {
    if ((!allowDead && target.hp <= 0) || target.carriedBy) return;
    const weight = BUILDINGS.has(target.type) ? 3000 : this.type(target).weight || 3000,
      ticks = word(this.types.get(shooterType), shooterType === 5 ? 0x269 : 0x267),
      damage = Math.floor((attack * weight) / 3000);
    if (!ticks) return;
    if (target.burn) target.burn.ticks = Math.max(target.burn.ticks, ticks);
    else {
      target.burn = { damage, ticks, owner };
      if (!BUILDINGS.has(target.type)) {
        const spot = target.type === SCRAPS ? this.type(target).fire?.spots?.[0] : null;
        Object.assign(target.burn, { type: spot ? spot.type : (this.type(target).kind === 0 && (this.type(target).weight ?? 0) < 1500 ? 96 : 94) + this.random(2),
          start: this.tickCount, effectOrder: this.nextPersistentEffect(), ...(spot ? { spot, smoke: true } : {}) });
        this.burnPosition(target);
      }
    }
  },
  burnPosition(e) {
    const b = e.burn, t = this.type(e), ft = this.types.get(b.type);
    b.px = Math.round(e.x * 48 + t.drawX + (b.spot?.x ?? t.fireX) + ft.drawX);
    b.py = Math.round(e.y * 24 + t.drawY + (b.spot?.y ?? t.fireY) + (e.alt || e.hoverOffset || 0) + ft.drawY);
  },
  burnTick(e) {
    const b = e.burn;
    if (b.type) {
      // 0x4f1030 tests expiry before decrementing; the zero-counter fire remains
      // attached until the next slow pass. Fire damage has no attacking entity.
      if (e.hp <= 0 || b.ticks === 0) return delete e.burn;
      b.ticks--;
      if (b.damage) this.applyDamage(e, b.damage + this.armorOf(e), null);
      if (b.smoke) this.spawnEffect(98 + this.random(3),
        (b.px - this.types.get(b.type).drawX) / 48 - 0.5, b.py / 24 - 0.5);
      return;
    }
    if (--b.ticks <= 0) return delete e.burn;
    if (b.damage) this.applyDamage(e, b.damage + this.armorOf(e), b.owner);
    // Fire sprites: 0x5e/0x5f on heavy units (weight ≥ 1500), 0x60/0x61 on light ones,
    // smoke 0x62–0x64 over buildings.
    if (this.slowCount % 3 === 0) {
      const heavy = (this.type(e).weight ?? 0) >= 1500,
        fx = BUILDINGS.has(e.type) ? 0x62 + this.random(3) : (heavy ? 0x5e : 0x60) + this.random(2);
      this.spawnEffect(fx, e.x, e.y);
    }
  },
  // Incendiary Missile (Chopper, research 40; 0x4e86b0 / 0x4e8f20): a full meter fires 0x6c with
  // payload 0x265 attack; everything in the 3×3 cells around the impact catches fire.
  // The command (0x3a) takes a target or a cell; special-orders.mjs walks into range and fires.
  incendiary(chopperId, at, owner = this.player, queued = false) {
    const e = this.entity(chopperId);
    if (!e || e.owner !== owner || e.type !== 9 || !this.researched(owner, 40))
      return 'Select a Chopper with Incendiary Missile.';
    if ((e.energy ?? 0) < this.type(e).ability.max * FIXED)
      return 'Incendiary Missile is not charged.';
    this.issue([e.id], 'incendiary', at, owner, false, queued);
    return true;
  },
  fireIncendiary(e, at) {
    if (!this.effectSlotAvailable()) return false;
    const weapon = { ...this.type(e).weapons[0], projectile: 0x6c };
    if (!this.launch(e, at, weapon, word(this.type(e), 0x265))) return false;
    // The native missile keeps its selected aim point, but never tracks a target.
    this.projectiles[this.projectiles.length - 1].targetId = 0;
    e.energy = 0;
    return true;
  },
  // Automatic Incendiary Missile (0x4e86b0): only with a hostile ground entity listed
  // (0x4fb450), at the cell 0x4e8900 picks. Every cell in attack range but the Chopper's own is
  // scored by the ground occupants of its 3×3 cells, so aircraft never count: 10 for one that
  // can shoot the Chopper, else 5 a unit / 1 a building (or a defeated owner's), not burning
  // (+0x37) units first and burning ones breaking ties. A cell holding anything not hostile
  // scores 0; neutral objects other than an Abominable are ignored. Nothing scored: no shot.
  incendiaryCell(e) {
    const visible = v => v?.hp > 0 && !v.carriedBy && !this.hidden(v, e.owner);
    if (!e.cands?.some(id => {
      const v = this.byId(id);
      return visible(v) && !this.airborne(v) && this.hostile(e, v);
    }))
      return null;
    const g = this.slots(),
      w = this.map.width,
      h = this.map.height,
      inner = (x, y) => x > 0 && y > 0 && x < w - 1 && y < h - 1,
      at = this.cellOf(e);
    let best = 0,
      bestBurning = 0,
      cell = null;
    for (const [dx, dy] of this.disc(this.attackRange(e))) {
      const x = at.x + dx,
        y = at.y + dy;
      if (!inner(x, y) || (!dx && !dy)) continue;
      let score = 0,
        burning = 0;
      scan: for (let ox = -1; ox <= 1; ox++)
        for (let oy = -1; oy <= 1; oy++) {
          const v = inner(x + ox, y + oy) && this.byId(g[(y + oy) * w + x + ox]);
          if (!v || (v.owner === 8 && v.type !== 50)) continue;
          if (!this.hostile(e, v)) {
            score = 0;
            break scan;
          }
          if (!visible(v)) continue;
          const value =
            !this.players[v.owner]?.defeated && this.weapons(v, e).length ? 10 : this.type(v).kind === 0 ? 5 : 1;
          if (v.burn) burning += value;
          else score += value;
        }
      if (score > best || (score === best && burning > bestBurning)) {
        best = score;
        bestBurning = burning;
        cell = { x, y };
      }
    }
    return best > 0 ? cell : null;
  },
  // 0x4127b0 case 0x6c visits ground occupancy in splash order, including friendlies.
  igniteCells(cells, attackOf, p) {
    const grid = this.slots();
    for (const cell of cells) {
      if (!this.inMap(cell.x, cell.y)) continue;
      const v = this.entity(grid[cell.y * this.map.width + cell.x]);
      if (v) this.ignite(v, attackOf(cell), p.sourceType, p.owner);
    }
  },
  // Automatic Radioactive Cloud (0x4eb120): with a target acquired, at the cell 0x4eb370 picks.
  // Every cell in attack range but the Chaos's own counts the visible ground units and finished
  // towers in the radius-2 disc around it, where the ground path cost is still 1 (no cloud or
  // fire yet) and the owner is not defeated; ties go to the smallest |dx|+|dy| sum. Aircraft
  // never count, anything not hostile voids the cell, and neutrals other than an Abominable are
  // ignored. Nothing counted: no shot.
  radioactiveCell(e) {
    const g = this.slots(),
      w = this.map.width,
      h = this.map.height,
      inner = (x, y) => x > 0 && y > 0 && x < w - 1 && y < h - 1,
      at = this.cellOf(e);
    let best = 0,
      bestSpread = 0xffff,
      cell = null;
    for (const [dx, dy] of this.disc(this.attackRange(e))) {
      const x = at.x + dx,
        y = at.y + dy;
      if (!inner(x, y) || (!dx && !dy)) continue;
      let count = 0,
        spread = 0;
      for (const [ox, oy] of this.disc(2)) {
        const v = inner(x + ox, y + oy) && this.byId(g[(y + oy) * w + x + ox]);
        if (!v || (v.owner === 8 && v.type !== 50)) continue;
        if (!this.hostile(e, v)) {
          count = 0;
          break;
        }
        if (
          this.pathCost(1, x + ox, y + oy) === 1 &&
          v.hp > 0 &&
          !this.hidden(v, e.owner) &&
          !this.players[v.owner]?.defeated &&
          (!BUILDINGS.has(v.type) || ([18, 42, 43].includes(v.type) && v.progress >= 1 && !v.demolishing))
        ) {
          count++;
          spread += Math.abs(ox) + Math.abs(oy);
        }
      }
      if (count > best || (count === best && spread < bestSpread)) {
        best = count;
        bestSpread = spread;
        cell = { x, y };
      }
    }
    return best > 0 ? cell : null;
  },
  // Radioactive Cloud (Chaos, research 117; 0x4eae60): a full meter fires 0xa0 at a cell; it leaves
  // cloud 0xa2 (state 0x89) that hits everything in a radius payload 0x269 disc every 5 Hz tick for
  // payload 0x267 ticks, for payload 0x265 · weight / 3000 (0x4127b0 case 0xa2).
  // The command (0x4f) aims at a cell (a target's own cell); special-orders.mjs fires it.
  radioactiveCloud(chaosId, at, owner = this.player, queued = false) {
    const e = this.entity(chaosId);
    if (!e || e.owner !== owner || e.type !== 29 || !this.researched(owner, 117))
      return 'Select a Chaos with Radioactive Cloud.';
    if ((e.energy ?? 0) < this.type(e).ability.max * FIXED)
      return 'Radioactive Cloud is not charged.';
    const cell = at.id ? this.occupiedCell(at) : { x: Math.round(at.x), y: Math.round(at.y) };
    this.issue([e.id], 'radioactiveCloud', cell, owner, false, queued);
    return true;
  },
  fireRadioactiveCloud(e, at) {
    if (!this.effectSlotAvailable()) return false;
    const t = this.type(e), weapon = { ...t.weapons[0], projectile: 0xa0 };
    if (!this.launch(e, at, weapon, 0)) return false;
    Object.assign(this.projectiles.at(-1), { targetId: 0,
      cloud: { attack: word(t, 0x265), ticks: word(t, 0x267), radius: t.ability.data[4] } });
    e.energy = 0;
    e.cooldowns[0] = this.abilityDelay(e, this.fireDelay(e, t.weapons[0]));
    return true;
  },
  // Clouds (state 0x89, 0x401000): every 5 Hz tick they hit (0x4127b0) and count down, then fade
  // (state 0x8a, animation 2). A building or unit is hit once when any of its cells is in reach.
  cloudPathCost(c, amount) {
    for (const layer of [1, 0]) this.changePathCost(layer, c.x, c.y, c.radius ?? 1, amount);
  },
  spawnCloud(c) {
    (this.clouds ??= []).push(c);
    this.cloudPathCost(c, 10);
    return c;
  },
  // 0x402730 state 0x8a checks the transparency animation's hold bit BEFORE
  // 0x4d8390 advances it. Damage ends at the last slow pulse; costs end here.
  cloudFadeTick() {
    this.clouds = (this.clouds ?? []).filter(c => {
      if (c.fadeAnimation === undefined) return true;
      const word = c.fadeAnimation;
      if (word & 8) { this.cloudPathCost(c, -10); return false; }
      const t = this.types.get(c.leak ? LEAK : c.gas ? GAS : RADIOACTIVE_CLOUD),
        index = (word >> 4) & 127,
        next = t.animFrames[t.animStart[word & 7] + index + 1];
      if (next === 255) c.fadeAnimation = (word & 0xf80f) | 15;
      else if (next === 253) c.fadeAnimation = word | 8;
      else c.fadeAnimation = (word & 0xf80f) | (((next === 254 ? 0 : index + 1) & 127) << 4);
      return true;
    });
  },
  // 0x4127b0, type 0x5d: clockwise 3×3 cells, air before ground,
  // using occupied cells even while a unit is travelling between cells.
  gasPulse(c) {
    const grid = this.slots(), n = this.map.width * this.map.height, hit = new Set();
    const cells = [[0, 0], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
    for (const [dx, dy] of cells) {
      const x = c.x + dx, y = c.y + dy;
      if (!this.inMap(x, y)) continue;
      for (const air of [true, false]) {
        const v = this.entity(grid[(air ? n : 0) + y * this.map.width + x]);
        if (!v || hit.has(v.id) || (air && v.type === VAMPIRE) ||
            (v.type >= 0xf4 && v.type <= 0xfe)) continue;
        hit.add(v.id);
        this.applyDamage(v, c.attack, 8, null, GAS);
      }
    }
  },
  cloudTick() {
    if (!this.clouds?.length) return;
    [...this.clouds].reverse().forEach(c => {
      if (c.fadeAnimation !== undefined) return true;
      c.start ??= this.tickCount;
      if (c.gas) this.gasPulse(c);
      // 0x4127b0 case 0xa2 visits ground occupancy once per victim. Snapshot the
      // victims before damage: a killed unit must not expose its new scraps to this pulse.
      const radioactive = !c.gas && !c.leak, grid = this.slots(),
        victims = radioactive ? [...new Set(this.disc(c.radius).map(([dx, dy]) => {
          const x = c.x + dx, y = c.y + dy;
          return this.inMap(x, y) && grid[y * this.map.width + x];
        }))].map(id => this.entity(id)).filter(Boolean) : c.gas ? [] : [...this.entities];
      for (const v of victims) {
        if (v.hp <= 0 || v.carriedBy || (v.type >= 0xf4 && v.type <= 0xfe)) continue;
        const cells = BUILDINGS.has(v.type) ? this.cells(v.type, v.x, v.y, true) : [v];
        if (!radioactive && !cells.some(cell => this.inRange(c, cell, c.radius))) continue;
        if (c.leak) {
          // Radiation leak (0xab): everything in reach but the mine giving it off.
          if (v.id === c.source && v.type === MINE) continue;
          this.applyDamage(v, c.attack, c.owner, null, LEAK);
          continue;
        }
        const weight = BUILDINGS.has(v.type) ? 3000 : this.type(v).weight || 3000;
        this.applyDamage(
          v,
          Math.floor((c.attack * weight) / 3000),
          8,
          null,
          RADIOACTIVE_CLOUD,
        );
      }
      // 0xa2 and 0xab pulses reveal mines on the empty cells they cover; gas does not.
      if (!c.gas)
        for (const [dx, dy] of this.disc(c.radius ?? 1)) this.revealMine(c.x + dx, c.y + dy);
      if (--c.ticks > 0) return true;
      c.fadeAnimation = 2;
      c.fadeStart = this.tickCount;
      return true;
    });
  },
  // Radiation leak (0x4e07a0, 5 Hz, buildings and mines): a type with a leak cloud (payload
  // 0x36b — Nuclear Power Plant, Radioactive Generator, the ore buildings and mines; those of
  // the mining kind only on ore type 0) at or below HP 0x369 gives off that cloud at its cell, kept
  // at payload 0x366 pulses while it stays that damaged; above it the building lets it run out.
  leakTick(e) {
    const l = this.type(e).leak;
    if (!l?.cloud || (MINING.has(e.type) && e.oreType)) return;
    if (e.hp > l.atHp) {
      e.leaking = false;
      return;
    }
    if (this.isConstructionSite(e) || e.demolishing) { e.leaking = false; return; }
    const c = this.clouds?.findLast(c => c.leak && c.source === e.id);
    if (e.leaking) {
      if (c) c.ticks = l.pulses;
      return;
    }
    e.leaking = true;
    this.spawnCloud({
      leak: true,
      source: e.id,
      owner: e.owner,
      x: Math.round(e.x),
      y: Math.round(e.y),
      attack: l.attack,
      ticks: l.pulses,
      radius: l.radius,
      start: this.tickCount,
    });
  },
  // 0x403c50: normal deaths may leave neutral salvage; mine explosions (0x4f)
  // and removed/recycled/hologram units do not. Ground cell occupancy is checked after death.
  leaveScraps(e, sourceType) {
    const light = [0, 2, 3, 4, 5, 25, 26, 27, 28].includes(e.type),
      heavy = [1, 6, 7, 29, 30, 31].includes(e.type);
    if ((!light && !heavy) || e.hologram || e.sold || e.carriedBy) return;
    if (([1, 31].includes(e.type) && e.infiltratorId) ||
      this.random(light ? 3 : 4) >= (light ? 1 : 3) ||
      this.players[e.owner]?.noScraps || sourceType === 0x4f) {
      this.spawnEffect(0x87, e.x, e.y);
      return;
    }
    const t = this.types.get(SCRAPS), half = t.oreCapacity >> 1;
    let ore = half + this.random(half);
    while (Math.floor(ore / REFINE_DIVISOR) > this.type(e).cost) ore >>= 1;
    const cell = e.from ?? { x: Math.round(e.x), y: Math.round(e.y) };
    if (ore <= t.scrapPerHp || this.blocked(cell.x, cell.y) ||
      this.entities.some(u => u !== e && u.hp > 0 && !u.carriedBy &&
        this.type(u).kind === 0 && !this.airborne(u) &&
        ((this.cellOf(u).x === cell.x && this.cellOf(u).y === cell.y) ||
          (u.from?.x === cell.x && u.from?.y === cell.y)))) return;
    return this.add(SCRAPS, 8, cell.x, cell.y, {
      resource: ore, hp: Math.floor(ore / t.scrapPerHp), oreType: 2,
      scrapVariant: this.random(4),
    });
  },
  // Death handler 0x403c50: a Transporter's cargo dies with it unless Eject System (33) sets it
  // down (0x4e7860); a Vampire with Corrosive Gas (36) leaves gas 0x5d of payload 0x265 attack
  // for payload 0x267 pulses.
  onDeath(e, sourceType = null) {
    // 0x403c50 leaves effect 0x54 with the object's sight disc, which 0x4f1510 then closes.
    if (e.owner !== 8)
      (this.reveals ??= []).push({
        owner: e.owner, x: Math.round(e.x), y: Math.round(e.y), r: this.sight(e),
        ticks: this.types.get(84).projectile.effectDelay,
      });
    if (e.fire === 5 || e.fire === 6) {
      this.changePathCost(1, Math.round(e.x), Math.round(e.y), 1, -10);
      e.fire = 0;
    }
    // Placed neutral ones count down too, so they can take the count below zero (0x403c50).
    if (e.type === 50 && this.researchOwner(e) === 8) this.neutralAbominables--;
    this.cleanupOrder(e, true);
    this.aiRemoved(e);
    if (e.type === 45) for (const id of [...(e.repairSlots ?? [])]) this.releaseRepair(e, id);
    // 0x403c50 takes the object off its cells (0x4f5f70 per footprint cell, 0x4f4910, occupancy
    // bits) before creating scraps, restoring a mine or creating the Morpher; clearing them afterwards
    // would erase the successor's slot and hide it from acquisition.
    this.syncTargeting(e);
    this.syncUnitCells(e);
    this.leaveScraps(e, sourceType);
    if (e.type > SCRAPS) this.sceneryDeath(e);
    // Native 0x403c50 restores the neutral mine represented by a destroyed extractor or processor
    // through getPowerSupply(type 0xff, owner 8), preserving ore type and remaining richness.
    if (EXTRACTORS.has(e.type) || PROCESSORS.has(e.type)) {
      this.add(MINE, 8, Math.round(e.x), Math.round(e.y), {
        richness: e.richness ?? 25,
        oreType: e.oreType ?? 0,
      });
    }
    if (BUILDINGS.has(e.type) && this.type(e).faction === 1) this.leaveMorpher(e);
    if (e.passengers?.length) {
      const eject = e.type === 8 && this.researched(e.owner, 33);
      if (eject) this.ejectPassengers(e);
      else for (const id of [...e.passengers]) {
        const u = this.byId(id);
        if (!u) continue;
        if (!u.hologram) this.countStat(2, u);
        this.setEntityHp(u, 0);
        this.aiRemoved(u);
      }
      e.passengers = [];
      this.refreshUnitCells();
    }
    // 0x403c50: a Control Center takes every hologram of its owner with it (0x4dc7a0 effects).
    if (e.type === 36)
      for (const h of this.owned(e.owner).filter(u => u.hologram && u.hp > 0)) {
        this.spawnDeathEffects(h);
        this.setEntityHp(h, 0);
        h.sold = true;
        this.aiRemoved(h);
      }
    if (e.type === VAMPIRE && !e.hologram && this.researched(e.owner, 36)) {
      const t = this.type(e);
      this.spawnCloud({
        owner: e.owner,
        x: Math.round(e.x),
        y: Math.round(e.y),
        attack: word(t, 0x265),
        ticks: word(t, 0x267),
        gas: true,
        radius: 1,
        start: this.tickCount,
      });
    }
  },
  // 0x403c50: a destroyed or demolished robot building (also a site) turns back into a Morpher
  // with the HP it had when it morphed (work +0x14, a Morpher's full HP for buildings it never
  // was), while its owner has fewer than 100 robot units besides Twisters. The Morpher stays
  // dominated if it was (+0x16/+0x17, effect 0x59) and waits payload 0x26b ticks (state 0x52).
  // ponytail: cause 3 (an eliminated player's units burst, 0x51e490) skips this; the port has no such path.
  leaveMorpher(b) {
    const owner = b.owner;
    if (this.owned(owner).filter(u => ROBOT_UNITS.has(u.type)).length >= 100) {
      if (owner === this.player) this.notify('Vehicles limit was reached', 0x3a0);
      return;
    }
    this.refreshObstacles();
    const t = this.types.get(MORPHER),
      cell = this.spawnCell(b.x, b.y, MORPHER),
      m = this.add(MORPHER, b.morpherOwner ?? owner, cell.x, cell.y, {
        hp: b.morpherHp ?? t.hp,
        emergeTicks: t.ability?.data?.[0x26b - 0x265] ?? 0,
        ordersEnabled: false,
      });
    if (b.morpherOwner !== undefined && b.morpherOwner !== owner) {
      m.dominatedBy = owner;
      m.originalOwner = m.owner;
      m.linkStart = this.tickCount;
      this.aiTransfer(m, owner);
    }
    this.countStat(1, m);
    this.aiEvent(m.owner, 0x11, m.id, b.id);
    b.successor = m.id;
  },
  // Corrosive Gas order (';', state 0x4e): the Vampire bursts on purpose (0x417670).
  corrosiveGas(vampireId, owner = this.player) {
    const e = this.entity(vampireId);
    if (!e || e.owner !== owner || e.type !== VAMPIRE || !this.researched(owner, 36))
      return 'Select a Vampire with Corrosive Gas.';
    this.issue([e.id], 'corrosiveGas', this.occupiedCell(e), owner);
    return true;
  },
  // 0x417670 (id, destroyer, cause).
  burstVampire(e, killer = null) {
    this.countDeath(e, killer);
    this.setEntityHp(e, 0);
    this.spawnDeathEffects(e);
    this.onDeath(e);
    return true;
  },
  // Automatic Incinerator Beam (0x4ec700): at the listed hostile, visible ground entity whose
  // two weapon slots hit hardest together (0x4fa680, 0x427130 each), the higher HP on a tie,
  // the first listed on both; none if that is an invulnerable Heavy Tank.
  incineratorTarget(e) {
    const damage = v => {
      const ws = this.type(v).weapons ?? [];
      return [0, 1].reduce((sum, i) => sum + (ws[i] ? this.weaponDamage(v, ws[i]) : 0), 0) & 65535;
    };
    let best = null,
      bestDamage = 0;
    for (const id of e.cands ?? []) {
      const v = this.byId(id);
      if (!v || v.hp <= 0 || v.carriedBy || this.airborne(v) || !this.hostile(e, v) || this.hidden(v, e.owner))
        continue;
      const d = damage(v);
      if (d > bestDamage || (d === bestDamage && v.hp > (best?.hp ?? 0))) {
        best = v;
        bestDamage = d;
      }
    }
    return best && !this.invulnerable(best) ? best : null;
  },
  leechDemand() {
    return word(this.types.get(27), 0x26c);
  },
  wordAt(t, offset) {
    const d = t.ability?.data ?? [],
      i = offset - 0x265;
    return (
      ((d[i] ?? 0) | ((d[i + 1] ?? 0) << 8) | ((d[i + 2] ?? 0) << 16) | ((d[i + 3] ?? 0) << 24)) >>>
      0
    );
  },
  // Force Field (Avenger, Thunder, Apocalypse; research 136; order 0x4d, 0x4d98e0, 0x415270): the
  // shield, effect 0x92 on the Apocalypse and 0x93 otherwise linked to the unit (+0x7c), takes
  // damage from the unit's energy before its HP and drains Force Field's value per tick; it
  // collapses when energy runs out. Down, the meter recharges by payload 0x234, or by Advanced
  // Force Field's value. A manual click (order 0x4d, 0x4cf360) needs only 1% of the max charge,
  // truncated.
  toggleForceField(id, owner = this.player) {
    const e = this.entity(id);
    if (!e || e.owner !== owner || ![33, 34, 35].includes(e.type) || e.hologram || !this.researched(owner, 136))
      return 'Select a unit with Force Field.';
    if (!e.shield) {
      const have = Math.floor((e.energy ?? 0) / FIXED), max = this.type(e).ability.max;
      if (have < Math.floor(max / 100)) return 'Force Field is not charged.';
    }
    if (e.shield) this.dropShield(e);
    else this.raiseShield(e);
    e.shieldIdle = 0;
    return true;
  },
  // Automatic Force Field (0x4d99c0, 5 Hz): a unit hit since the last slow tick (flag 0x20000)
  // raises the shield with whole energy · 16 ≥ max & 0xfff0. A shield raised so (flag 0x400000)
  // drops after type byte 0x239 slow ticks without a hit (+0x7e, reset by 0x415270).
  autoForceField(e) {
    if (!this.researched(this.researchOwner(e), 136)) return;
    if (e.shield) {
      if (!e.shieldAuto) return;
      e.shieldIdle = ((e.shieldIdle ?? 0) + 1) & 255;
      if (e.shieldIdle < this.type(e).shieldTicks) return;
      this.dropShield(e);
      e.shieldAuto = false;
      return;
    }
    e.shieldAuto = false;
    const whole = Math.floor((e.energy ?? 0) / FIXED) & 0xffff;
    if (whole * 16 < (this.type(e).ability.max & 0xfff0) || !e.underFire) return;
    this.raiseShield(e);
    e.shieldIdle = 0;
    e.shieldAuto = true;
  },
  // 0x4f0ce0 links the shield effect (sound CONST 0x488); 0x4f0ec0 unlinks it (CONST 0x48c).
  raiseShield(e) {
    e.shield = true;
    this.addShieldEffect(e);
    this.sound(82, e);
  },
  addShieldEffect(e) {
    this.effects.push({
      type: e.type === 35 ? 0x92 : 0x93,
      x: e.x,
      y: e.y,
      start: this.tickCount,
      end: Infinity,
      loop: true,
      shieldOf: e.id,
    });
  },
  dropShield(e) {
    e.shield = false;
    this.effects = this.effects.filter(fx => fx.shieldOf !== e.id);
    this.sound(83, e);
  },
  // 0x4f0d70 (fast effect pass): the shield goes once its unit dies or has no energy left; a
  // hit's animation 1 (0x4f0ea0) goes back to the idle loop once it holds.
  shieldTick() {
    for (const fx of this.effects.filter(f => f.shieldOf !== undefined)) {
      const e = this.byId(fx.shieldOf);
      if (!e || e.hp <= 0 || !e.energy) {
        if (e?.shield) this.dropShield(e);
        else this.effects = this.effects.filter(f => f !== fx);
        continue;
      }
      if (fx.anim !== 1) continue;
      const t = this.types.get(fx.type);
      let length = 0;
      while (t.animFrames[t.animStart[1] + length] < 0xfd) length++;
      if (this.tickCount - fx.start >= length)
        Object.assign(fx, { anim: 0, start: this.tickCount, loop: true });
    }
  },
  forceFieldTick(e) {
    if (!this.researchInfo || !this.researched(e.owner, 136)) return;
    const t = this.type(e),
      info = this.researchInfo;
    if (e.shield) {
      const drain = info.get(136).value;
      if ((e.energy ?? 0) < drain) {
        e.energy = 0;
        this.dropShield(e);
      } else e.energy -= drain;
      return;
    }
    if (this.locked(e)) return;
    const rate = this.researched(e.owner, 137) ? info.get(137).value : t.ability.recharge;
    e.energy = Math.min(
      t.ability.max * FIXED,
      (e.energy ?? 0) + Math.floor(((e.maint ?? 100) * rate) / 100),
    );
  },
  // Extra Plating (Tank, research 42; 0x4e7dc0): a second pool of payload 0x265 (150) points,
  // refilled by payload 0x267 · maintenance% per 5 Hz tick, takes damage before HP.
  platingTick(e) {
    if (this.locked(e) || !this.researched(e.owner, 42) || !this.researchInfo) return;
    const t = this.type(e),
      cap = word(t, 0x265) * FIXED;
    e.plating = Math.min(
      cap,
      (e.plating ?? 0) + Math.floor(((e.maint ?? 100) * this.wordAt(t, 0x267)) / 100),
    );
  },
  // Damage first comes off Extra Plating, then the shield's energy (0x415270).
  shieldAbsorb(e, damage) {
    if (e.plating > 0) {
      const stored = Math.floor(e.plating / FIXED);
      if (stored >= damage) {
        e.plating -= damage * FIXED;
        return 0;
      }
      e.plating = 0;
      damage -= stored;
    }
    if (!e.shield) return damage;
    // Every hit plays the shield's animation 1 (0x4f0ea0); an emptied one goes in 0x4f0d70.
    const fx = this.effects.find(f => f.shieldOf === e.id);
    if (fx) Object.assign(fx, { anim: 1, start: this.tickCount, loop: false });
    const stored = Math.floor((e.energy ?? 0) / FIXED);
    if (stored < damage) {
      e.energy = 0;
      return damage - stored;
    }
    e.energy -= damage * FIXED;
    return 0;
  },
  // Clone and Hologram (Control Center, research 106 / 105; orders 0x49 / 0x4a, 0x4ef0d0 /
  // 0x4ef400): each use spends 100 of a charge that refills by payload 0x37d / 0x381 · building
  // efficiency / 256 per 5 Hz tick up to bytes 0x385 / 0x386 × 100 (0x4eedf0 / 0x4eef60). A copy of
  // the chosen unit appears at the exit; a hologram (flag 0x80000000) deals no damage but takes it
  // like the unit it copies.
  copyCharge(e) {
    const c = this.type(e).copies,
      eff = this.efficiency(e),
      // A new copy ready: STRING 455 / 456 with sound 431 / 433 and a green ping (0x4eeca0).
      ready = (before, after, text, sound) => {
        if (
          e.owner !== this.player ||
          Math.floor(after / (100 * FIXED)) <= Math.floor(before / (100 * FIXED))
        )
          return;
        this.notify(text, undefined, true);
        this.sound(sound);
        this.ping(e.x, e.y, true, e.id, true);
      };
    if (this.researched(e.owner, 106)) {
      const before = e.cloneCharge ?? 0;
      e.cloneCharge = Math.min(
        c.clones * 100 * FIXED,
        before + Math.floor((c.cloneRate * eff) / 256),
      );
      ready(before, e.cloneCharge, 'Clones available', 433);
    }
    if (this.researched(e.owner, 105)) {
      const before = e.hologramCharge ?? 0;
      e.hologramCharge = Math.min(
        c.holograms * 100 * FIXED,
        before + Math.floor((c.hologramRate * eff) / 256),
      );
      ready(before, e.hologramCharge, 'Holograms available', 431);
    }
  },
  makeCopy(centerId, targetId, kind, owner = this.player) {
    const c = this.entity(centerId),
      u = this.entity(targetId),
      research = kind === 'clone' ? 106 : 105,
      key = kind === 'clone' ? 'cloneCharge' : 'hologramCharge';
    if (
      !c ||
      c.owner !== owner ||
      c.type !== 36 ||
      this.isConstructionSite(c) ||
      !this.researched(owner, research)
    )
      return 'Select a Control Center.';
    if (!u || u.hp <= 0 || BUILDINGS.has(u.type) || u.owner >= 8 || !this.canSee(owner, u))
      return 'Choose a unit.';
    // 0x447500 / 0x44db60 HOT 0x71: a friendly hologram can't be cloned (STRING 378); any
    // hologram can be copied as one.
    if (kind === 'clone' && u.hologram && this.isFriend(owner, u)) return "Can't clone holograms";
    if ((c[key] ?? 0) < 100 * FIXED) return `No ${kind} ready.`;
    if (this.owned(owner).filter(e => !BUILDINGS.has(e.type)).length >= 150)
      return 'Unit limit reached.';
    const t = this.type(c),
      // A camouflaged Raider is copied as the Abominable it appears to be (0x4ef400).
      copyType = u.type === 51 ? 50 : u.type,
      spot = this.spawnCell(Math.round(c.x) + (t.spawnX || 0), Math.round(c.y) + (t.spawnY || 0), copyType);
    c[key] -= 100 * FIXED;
    const copy = this.add(copyType, owner, spot.x, spot.y, { maint: u.maint });
    // createClone 0x4ef0d0 counts the copy as made, hologram or not.
    this.countStat(1, copy);
    copy.retreatPoint = { ...(c.options?.point ?? c.retreatPoint ?? this.cellOf(c)) };
    if (c.options) this.setAdvancedOptions([copy.id], c.options, owner);
    // 0x4ef400 plays effect 0x7a on the hologram and on the unit it copies, at their height.
    if (kind === 'hologram') {
      copy.hologram = true;
      for (const v of [copy, u]) this.spawnEffect(0x7a, v.x, v.y, { py: v.alt ?? 0 });
    }
    this.queueRally(copy, c);
    return true;
  },
  // ICBM (Headquarters, research 26; order '<', 0x4d7fe0 / 0x4eeca0): while no missile of its own is
  // in flight (+0xd3) the HQ charges by payload 0x37d · efficiency / 256 per 5 Hz tick to 100.
  // Launched (every player told, CONST 0x498), the missile counts down payload 0x383 (150) 5 Hz
  // ticks (state 0x8b, 0x401000), then falls (state 0x81, projectile 0x6e) onto the target and hits
  // the ground in a radius payload 0x385 (2) disc for payload 0x381 (10000); within radius 0x38a
  // (7) aircraft take the same and the ground burns for payload 0x386 (5) a tick, 0x388 (100)
  // ticks. The falling missile gives its owner (and allies) sight of the radius-7 disc; on impact
  // it passes to an effect 0x54 that holds it 25 slow ticks before closing it like a death's
  // (0x4127b0 case 0x6e → 0x4f1510).
  icbmCharge(e) {
    if (e.icbmInFlight || !this.researched(e.owner, 26) || (e.icbmCharge ?? 0) >= 100 * FIXED)
      return;
    e.icbmCharge = Math.min(
      100 * FIXED,
      (e.icbmCharge ?? 0) + Math.floor((this.type(e).copies.cloneRate * this.efficiency(e)) / 256),
    );
    // STRING 454 with sound 429 (CONST 0x3d0) and a green ping at the HQ (0x4eeca0).
    if (e.icbmCharge >= 100 * FIXED && e.owner === this.player) {
      this.notify('ICBM available', undefined, true);
      this.sound(429);
      this.ping(e.x, e.y, true, e.id, true);
    }
  },
  // 0x507ba0 case 0x1a: completing the ICBM research fills the Headquarters at once — STRING
  // 454 (no sound, chat history) and a green ping for its owner.
  icbmResearched(owner) {
    const hq = this.owned(owner).find(e => e.type === 12 && !this.isConstructionSite(e) && !e.icbmInFlight);
    if (!hq) return;
    hq.icbmCharge = 100 * FIXED;
    if (owner !== this.player) return;
    this.notify('ICBM available', undefined, true);
    this.ping(hq.x, hq.y, true, hq.id, true);
  },
  launchIcbm(hqId, at, owner = this.player) {
    const e = this.entity(hqId);
    if (!e || e.owner !== owner || e.type !== 12 || !this.researched(owner, 26))
      return 'Select a Headquarters with ICBM.';
    if (e.icbmInFlight || (e.icbmCharge ?? 0) < 100 * FIXED) return 'The ICBM is not ready.';
    e.icbmCharge = 0;
    e.icbmInFlight = true;
    this.fireIcbm(owner, at, e);
    return true;
  },
  // 0x4d7fe0 itself; with no Headquarters (event action 32) the Headquarters type's damage,
  // radius and flight time.
  fireIcbm(owner, at, hq = null) {
    const raw = (hq ? this.type(hq) : this.types.get(12)).copies;
    const id = (this.icbmSerial = (this.icbmSerial ?? 0) + 1);
    (this.icbms ??= []).push({
      id,
      owner,
      hqId: hq?.id ?? null,
      x: Math.round(at.x),
      y: Math.round(at.y),
      ticks: raw.icbmTime,
      damage: raw.icbmDamage,
      radius: raw.icbmRadius,
      redirected: false,
    });
    // 0x4d7fe0: everyone reads "ICBM launched by <name>" (STRING 375, chat history).
    this.notify(`ICBM launched by ${this.playerName(owner)}`, undefined, true);
    this.sound(91);
    // Every player is told (0x45ca60 event 0x10).
    for (const p of this.players) if (p.id !== owner) this.aiEvent(p.id, 0x10, id);
  },
  // Missiles a player's spies can act on: not their own or an ally's (0x5000c0), not already
  // redirected (0x484800 case 5).
  enemyIcbm(owner) {
    return (this.icbms ?? []).find(m => this.relation(owner, m.owner) !== 2 && !m.redirected);
  },
  // The battle list (+0x142) fills a hole with its last entry.
  removeIcbm(m) {
    this.icbms[this.icbms.indexOf(m)] = this.icbms.at(-1);
    this.icbms.pop();
    const hq = this.entity(m.hqId);
    if (hq) hq.icbmInFlight = false;
  },
  // Redirect (robot spy, case 0xb): the missile becomes the spy's and lands on the chosen cell,
  // scattered by up to the ICBM radius.
  redirectIcbm(m, owner, at) {
    const r = m.radius;
    let x, y;
    // 0x484800 case 0xb rolls both again until the cell is inside the map's border.
    do {
      x = Math.round(at.x) + this.random(2 * r + 1) - r;
      y = Math.round(at.y) + this.random(2 * r + 1) - r;
    } while (x < 1 || y < 1 || x > this.map.width - 2 || y > this.map.height - 2);
    Object.assign(m, { owner, redirected: true, x, y });
  },
  icbmTick() {
    if (!this.icbms?.length) return;
    for (const m of [...this.icbms]) {
      if (--m.ticks > 0) continue;
      this.removeIcbm(m);
      // 0x401000 state 0x8b → 0x81: 0x4f34e0 opens the disc while the missile falls.
      (this.reveals ??= []).push({
        owner: m.owner, x: m.x, y: m.y, r: this.types.get(12).copies.icbmFireRadius, ticks: 25, icbm: m.id,
      });
      const kind = this.types.get(0x6e).projectile;
      this.projectiles.push({
        type: 0x6e,
        owner: m.owner,
        targetId: null,
        attack: m.damage,
        x: m.x,
        y: -2,
        tx: m.x,
        ty: m.y,
        dir: 8,
        speed: kind.speed,
        travelled: 0,
        start: this.tickCount,
        icbm: { radius: m.radius, id: m.id },
      });
    }
  },
  // Impact of the falling missile (0x4127b0 case 0x6e): everything in the disc, each once.
  icbmImpact(p) {
    const sight = this.reveals?.find(r => r.icbm === p.icbm.id);
    if (sight) delete sight.icbm;
    // The crater (0x86) is left only when no cell of the 3×3 around the target is water or cliff.
    let crater = true;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        if (this.inMap(p.tx + dx, p.ty + dy) && this.rough(p.tx + dx, p.ty + dy)) crater = false;
    if (crater) this.spawnEffect(0x86, p.tx, p.ty);
    this.blastDisc(p.tx, p.ty, p.icbm.radius, p.attack, p.owner);
    this.fireDisc(p.tx, p.ty, p.attack, p.owner, true);
    if (p.owner !== 8) this.refreshAround(p.tx, p.ty, p.owner);
    this.aiEvent(p.owner, 0x14, p.icbm.id, p.tx, p.ty);
  },
  // Ground occupants of the disc around the cell, each hit once (0x4127b0 cases 0x6e, 0xac, 0xbd,
  // 0xd0); `revealMines` reveals the mine of an empty mined cell (0xac, 0xbd).
  blastDisc(cx, cy, radius, attack, owner, revealMines = false) {
    const g = this.slots(),
      w = this.map.width,
      hit = new Set();
    for (const [dx, dy] of this.discOffsets(radius)) {
      const x = cx + dx,
        y = cy + dy;
      if (x <= 0 || y <= 0 || x >= w - 1 || y >= this.map.height - 1) continue;
      const v = this.byId(g[y * w + x]);
      if (!(v?.hp > 0)) {
        if (revealMines) this.revealMine(x, y);
        continue;
      }
      if (hit.has(v.id)) continue;
      hit.add(v.id);
      this.applyDamage(v, attack, owner);
    }
  },
  // The ICBM's fire disc (0x4127b0 cases 0x6e, 0xd0; Headquarters payload): aircraft take the
  // blast, ground occupants catch fire (a fire already burning only lasts longer); with
  // `revealMines` (0x6e only) empty mined cells reveal their mine.
  fireDisc(cx, cy, attack, owner, revealMines) {
    const { icbmFire, icbmFireTime, icbmFireRadius } = this.types.get(12).copies,
      g = this.slots(),
      w = this.map.width,
      n = w * this.map.height,
      live = id => {
        const v = id && this.byId(id);
        return v?.hp > 0 ? v : null;
      };
    for (const [dx, dy] of this.discOffsets(icbmFireRadius)) {
      const x = cx + dx,
        y = cy + dy;
      if (x <= 0 || y <= 0 || x >= w - 1 || y >= this.map.height - 1) continue;
      const air = live(g[n + y * w + x]);
      if (air) this.applyDamage(air, attack, owner);
      const v = live(g[y * w + x]);
      if (!v) {
        if (revealMines) for (const m of this.mines ?? []) if (m.x === x && m.y === y) m.revealed = true;
        continue;
      }
      if (v.burn) v.burn.ticks = Math.max(v.burn.ticks, icbmFireTime);
      // Native states 0x4b/0x4c belong to flags and civilian units.
      else if (!(v.type >= 54 && v.type <= 62)) v.burn = { damage: icbmFire, ticks: icbmFireTime, owner };
    }
  },
  // Scenery death (0x4dc7a0, types 0x101–0x17f): one linked to a map switch (record byte 9,
  // work +0x1d; switch +0x1e) turns it on, then the type's effect and second effect play at its
  // fire point. Effects 0xac/0xbd/0xd0 are blasts on its cell after their delay (state 0x95).
  sceneryDeath(e) {
    if (e.switch !== undefined) this.triggers.switches[e.switch] = 1;
    const t = this.type(e),
      { effect, debris, attack, radius } = t.death,
      x = e.x + (t.drawX + t.fireX) / 48 - 0.5,
      y = e.y + (t.drawY + t.fireY) / 24 - 0.5;
    if (!effect) return;
    const blast = [0xac, 0xbd, 0xd0].includes(effect) && {
      at: this.tickCount + this.types.get(effect).projectile.blastDelay,
      type: effect, x: Math.round(e.x), y: Math.round(e.y), attack, radius,
    };
    this.spawnEffect(effect, x, y, blast ? { blast } : {});
    if (debris) this.spawnDebris(debris, x, y);
  },
  // 0x402730 state 0x95 → 0x4127b0. Blasts are neutral (owner 8).
  // ponytail: pending blasts live on effects, which saves drop (as they drop novas).
  blastTick() {
    for (const f of this.effects) {
      const b = f.blast;
      if (b?.at !== this.tickCount) continue;
      this.blastDisc(b.x, b.y, b.radius, b.attack, 8, b.type !== 0xd0);
      if (b.type === 0xd0) this.fireDisc(b.x, b.y, b.attack, 8, false);
    }
  },
  // Linked scenery destroys itself once its switch is on (0x401000 cases 0x47/0x48 → 0x417670).
  linkedSceneryTick(e) {
    if (e.switch === undefined || !this.triggers.switches[e.switch]) return;
    this.burstVampire(e, 8);
    this.refreshObstacles();
  },
  // Incubation (Dominator, research 35; 0x4ea220): payload 0x267 energy fires a parasite (0x5b,
  // a tracking shot like 0x4a, state 0x82) at an Abominable; on the hit (0x4127b0) its payload
  // 0x265 ticks start (0x4ed1e0), then it bursts and a Vampire emerges for the incubating
  // player. A camouflaged Raider only loses its disguise; a hologram dies.
  // The command (0x29) walks the Dominator into range; special-orders.mjs runs the action.
  incubate(dominatorId, targetId, owner = this.player, queued = false) {
    const e = this.entity(dominatorId),
      t = this.entity(targetId);
    if (!e || e.owner !== owner || e.type !== 3 || !this.researched(owner, 35))
      return 'Select a Dominator with Incubation.';
    if (this.energy(e) < this.incubationCost(e)) return 'Incubation is not charged.';
    if (!t || t.hp <= 0) return 'Choose an Abominable.';
    if (!(t.type === 26 && t.active) && t.type !== ABOMINABLE && t.type !== CAMOUFLAGED_RAIDER)
      return 'Choose an Abominable.';
    // 0x447500 HOT 0x35: STRING 417.
    if (t.hologram && this.isFriend(owner, t)) return "Can't incubate holograms";
    if (t.incubation) return 'Already incubating.';
    this.issue([e.id], 'incubate', t, owner, false, queued);
    return true;
  },
  incubationCost(e) {
    return word(this.type(e), 0x267);
  },
  applyIncubation(e, t) {
    const parasite = { slot: 0, projectile: 0x5b, aimPart: 0 };
    // ponytail: the native claim at launch (Abominable work byte = owner) isn't kept, so a second
    // Dominator may fire at a target whose parasite is still in flight.
    if (this.launch(e, t, parasite, 0) !== false) e.energy -= this.incubationCost(e) * FIXED;
  },
  // 0x402730 state 0x82 hit: the impact (0x5c) shows unless the target is a hologram or a
  // camouflaged Raider.
  incubationHit(p) {
    const t = this.entity(p.targetId);
    if (!t || t.hp <= 0) return;
    const raider = this.camouflaged(t);
    if (!t.hologram && !raider) this.spawnEffect(this.types.get(0x5b).projectile.impact, p.tx, p.ty);
    if (t.hologram) {
      this.setEntityHp(t, 0);
      this.spawnDeathEffects(t);
      this.onDeath(t);
      this.refreshObstacles();
    } else if (raider) this.deactivate(t);
    else if (!t.incubation) t.incubation = { owner: p.owner, ticks: word(this.type(t), 0x265) };
  },
  incubationTick(t) {
    if (--t.incubation.ticks > 0) return;
    const { owner } = t.incubation,
      spot = { x: Math.round(t.x), y: Math.round(t.y) };
    delete t.incubation;
    this.countStat(2, t);
    this.setEntityHp(t, 0);
    this.aiRemoved(t);
    this.spawnDeathEffects(t);
    this.refreshUnitCells();
    this.countStat(1, this.add(VAMPIRE, owner, spot.x, spot.y));
    if (owner === this.player) this.notify('A Vampire has emerged.');
  },
};
