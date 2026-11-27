// Map events, the battle's triggers (0x51a200–0x5222b0). An event names its players (a mask) and
// lists conditions and actions (0x1d-byte records). Before the first tick and then on fast ticks
// 5 and 13 of every 15 (scheduler 0x55e958, task 0x68, before the simulation step) 0x51ae00
// tests each event's conditions for each of its players that it has not yet fired for, then runs
// the actions of those that held and marks the event fired for that player unless an action
// preserves it, then settles victory and defeat (0x51dce0). "Map defaults" (game type 0) runs
// the map's own events and locations; the other game types build fixed events (0x51f630,
// 0x51fd40, 0x51f100). Timers count down at 5 Hz (0x51e8f0) and fire at zero for one pass.
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS } from './rules.mjs';

const CURRENT = 0x100,
  // 0x562828: the editor's order list (Move, Attack, Patrol, Harass, …) as command codes.
  ORDERS = [2, 3, 0x13, 0x19, 0x1b, 0x3a, 0x1d, 0x4f, 0xe, 0, 0];
// Player statistics (0x421bd0 / 0x422480): per row — a type below 0x34 (a camouflaged Raider as
// Raider), 0x34 ground units, 0x35 aircraft, 0x36 buildings, 0x37 all, 0x38+ groups, 0x40+ heroes
// — units bought, manufactured, lost, destroyed (credited to the destroyer), sold and in total.
// Event kinds: 0 bought, 1 made, 2 lost, 3 destroyed, 4 sold, 6 gone otherwise.
const STAT_DELTA = {
  0: [1, 1, 0, 0, 0, 1],
  1: [0, 1, 0, 0, 0, 1],
  2: [0, 0, 1, 0, 0, -1],
  3: [0, 0, 0, 1, 0, 0],
  4: [0, -1, 0, 0, 1, -1],
  6: [0, -1, 0, 0, 0, -1],
};
// ponytail: category 5 reads typeCount (living objects), as the AI does, not the table's total,
// which leaves out a human building until it is finished.
const STAT_LIVING = 5;

// Boxes 1–8 (types 0x36–0x3d, neutral) and the Flag (0x3e): stand still (states 0x4c / 0x4b),
// take no damage, and ride on a Gatherer or Marauder that comes next to them.
export const CARRIED = new Set([54, 55, 56, 57, 58, 59, 60, 61, 62]);
const FLAG = 62,
  CARRIERS = new Set([1, 31]),
  // 0x55e9ec / 0x55ea0c: the eight neighbours a pickup looks at, in order.
  AROUND = [[0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [1, 1], [-1, 1], [-1, -1]];

// STRING 446, given to everyone still playing when somebody wins (0x51dce0).
const MISSION_FAILED = 'The objectives have not been accomplished. Mission failed!';

// A record as the builders leave it: every field zero but the type, players "current".
const record = (type, fields = {}) => ({
  type, player: CURRENT, player2: 0, unit: 0, location: 0, location2: 0, research: 0, value: 0,
  mode: 0, minutes: 0, seconds: 0, compare: 0, counter: 0, relative: 0, number: 0, text: '',
  ...fields,
});

// Conquest (1, 0x51f630), Free for all (2, 0x51fd40, which also locks diplomacy) and Deathmatch
// (3, 0x51f100), for every player still in. End reason 0x34; objective 1 opens, succeeds or fails.
export function gameTypeEvents(gameType, players, starts = [], locations = {}) {
  const event = (conditions, actions) => ({ players, conditions, actions }),
    objective = value => record(10, { number: 1, value }),
    end = (type, text) => record(type, { mode: 0x34, text }),
    nothingLeft = record(3, { unit: 0x37, compare: 1 }),
    abominables = event([record(8, { number: 1 })], [record(0x23, { value: 3 })]);
  // Capture the flag (4, 0x520490): a Flag for each player once timer 1 (10 min) runs out, on a
  // cell next to the start; its 3×3 around the start is the player's flag location (action 0x28).
  // Locations come from 0x521390 in order, ids 1, 2, …
  if (gameType === 4) {
    let id = 0;
    return [
      event([record(0x18)], [end(0x13, 'All the enemy Flags have been captured!'), objective(2)]),
      event([nothingLeft], [end(3, 'All your units have been destroyed!'), objective(3)]),
      event([record(0xe)], [
        record(4, { number: 1, minutes: 10 }),
        record(0x14, { text: 'Time to the Flag' }),
        record(0x15, { number: 1 }),
        record(9, { number: 1, text: 'Capture all enemy Flags' }),
        objective(1),
      ]),
      event([record(8, { number: 1 })], [record(0x17), record(0x23, { value: 3 })]),
      ...starts.map(p => {
        const x = Math.max(1, p.x - 1),
          y = Math.max(1, p.y - 1),
          area = ++id,
          spot = ++id;
        locations[area] = { id: area, x0: x, y0: y, x1: x + 3, y1: y + 3 };
        locations[spot] = { id: spot, x0: x + 1, y0: y + 1, x1: x + 2, y1: y + 2 };
        return {
          players: 1 << p.id,
          conditions: [record(8, { number: 1 })],
          actions: [record(0x28, { location: area }), record(2, { location: spot, unit: 0x50, number: 1 })],
        };
      }),
    ];
  }
  if (gameType === 3)
    return [
      event([record(0x18)], [end(0x13, 'All your enemies have been eliminated!'), objective(2)]),
      event([nothingLeft], [end(3, 'All your units have been destroyed!'), objective(3)]),
      event([record(0xe)], [
        record(4, { number: 1, minutes: 10 }),
        record(9, { number: 1, text: 'Eliminate your enemies' }),
        objective(1),
      ]),
      abominables,
    ];
  return [
    event([record(0x18)], [end(0x13, 'All enemy buildings have been destroyed!'), objective(2)]),
    event([record(3, { unit: 0x36, compare: 1 }), record(0x13, { minutes: 5 })], [
      end(3, 'All your buildings have been destroyed!'),
      objective(3),
    ]),
    event([nothingLeft], [end(3, 'All your units have been destroyed!'), objective(3)]),
    event([record(0xe)], [
      ...(gameType === 2 ? [record(0x27)] : []),
      record(4, { number: 1, minutes: 10 }),
      record(9, { number: 1, text: 'Destroy all enemy buildings' }),
      objective(1),
    ]),
    abominables,
  ];
}

export const triggers = {
  // 0x41dc40 (game types 1–4, before the map's objects): colours shuffled with the game's RNG —
  // all eight for eight players, else 0–5, 7, 6 over seven slots — and 5000 credits each.
  gameTypePlayers() {
    const n = this.players.length === 8 ? 8 : 7,
      colors = n === 8 ? [0, 1, 2, 3, 4, 5, 6, 7] : [0, 1, 2, 3, 4, 5, 7, 6];
    for (let i = 0; i < n; i++) {
      const j = this.random(n);
      [colors[i], colors[j]] = [colors[j], colors[i]];
    }
    this.players.forEach((p, i) => Object.assign(p, { color: colors[i], credits: 5000 }));
  },
  initTriggers(gameType = 0) {
    this.gameType = gameType;
    const all = this.players.reduce((m, p) => m | (1 << p.id), 0),
      built = {};
    this.triggerEvents = gameType ? gameTypeEvents(gameType, all, this.players, built) : (this.map.events ?? []);
    this.triggers = {
      passes: 0,
      fired: this.triggerEvents.map(() => 0),
      timers: Array(32).fill(-1),
      counters: Array(32).fill(0),
      switches: Array(256).fill(0),
      // 0x521220: only "Map defaults" reads the map's locations. Action 0x29 moves them.
      locations: gameType ? built : Object.fromEntries((this.map.locations ?? []).map(l => [l.id, { ...l }])),
    };
    // 0x422c70: the neutral Abominable spawner from the map header, or cap 5, rate index 3 and
    // provocation index 0 for the other game types; triggers 0x21–0x23 change it.
    this.abominable = gameType
      ? { cap: 5, spawnRate: 3, provokeRate: 0, area: null }
      : {
          cap: this.map.abominableCap ?? 0,
          spawnRate: this.map.abominableSpawnRate ?? 0,
          provokeRate: this.map.abominableRate ?? 0,
          area: null,
        };
  },
  // Scheduler task 0x68.
  triggersDue() {
    const slot = this.tickCount % 15;
    return slot === 5 || slot === 13;
  },
  // 0x51e8f0 (5 Hz, after the slow tick).
  countDownTimers() {
    const t = this.triggers.timers;
    for (let i = 0; i < t.length; i++) if (t[i] > 0) t[i]--;
  },
  // 0x51ae00.
  runTriggers() {
    const T = this.triggers,
      n = this.players.length,
      result = (this.triggerResult = Array(8).fill(2));
    T.passes++;
    // 0x5211c0(-1): location tallies are kept for the rest of the pass.
    this.locationTallies = new Map();
    this.mapTally = null;
    this.flagCaptures(result);
    const met = this.triggerEvents.map((ev, i) => {
      const players = this.triggerPlayers(ev.players, 0);
      return Array.from({ length: n }, (_, p) =>
        players[p] && !((T.fired[i] >> p) & 1) && ev.conditions.every(c => this.condition(c, p)));
    });
    this.triggerEvents.forEach((ev, i) => {
      for (let p = 0; p < n; p++) {
        if (!met[i][p] || this.players[p].defeated || result[p] !== 2) continue;
        let keep = false;
        for (const a of ev.actions) keep = this.action(a, p, ev) || keep;
        if (!keep) T.fired[i] |= 1 << p;
      }
    });
    this.settleTriggers(result);
    T.timers = T.timers.map(t => (t === 0 ? -1 : t));
  },
  // 0x51dce0: result 0 won, 1 lost, 2 still playing. Once anybody wins, everyone still playing
  // loses. A decided player leaves the game (+0xdcd6, AI event 1 with level 0) and pays no
  // more upkeep (+0xdcea); on a game type other than "Map defaults" a loser's units stop.
  settleTriggers(result) {
    const n = this.players.length,
      won = result.slice(0, n).includes(0);
    if (won)
      for (let p = 0; p < n; p++)
        if (result[p] === 2) {
          result[p] = 1;
          this.players[p].endText = MISSION_FAILED;
        }
    for (let p = 0; p < n; p++) {
      const P = this.players[p];
      if (P.defeated || result[p] === 2) continue;
      P.defeated = true;
      P.outcome = result[p] === 0 ? 'won' : 'lost';
      P.noUpkeep = true;
      this.aiLevel(p, 0);
      if (result[p] === 1) {
        if (this.gameType)
          for (const e of this.owned(p)) if (!BUILDINGS.has(e.type)) this.issue([e.id], 'stop', null, p);
        // "<name> was eliminated!" (CONST 0x3ac, chat history), while nobody has won.
        // ponytail: not on the opening pass, where map slots without units drop out.
        if (!won && this.triggers.passes > 1)
          this.notify(`${this.playerName(p)} was eliminated!`, 0x3ac, true);
      }
      if (p === this.player) {
        this.result = result[p] === 0 ? 'Victory' : 'Defeat';
        this.resultText = P.endText ?? null;
        // 0x433290: the end screen is notice kind 0xb — STRING 303/304, the end picture
        // (+0xdcae) and text, no timeout, Close leaves the battle.
        (this.notices ??= []).push({ kind: 'event', end: true, title: this.result,
          picture: P.endScreen ?? 0, text: P.endText ?? '', ticks: 0xffff, yes: 0, no: 0 });
      }
    }
  },

  // 0x51e490: in a player's flag location, an enemy Flag on the ground, or one of its Gatherers or
  // Marauders carrying another player's Flag, captures it: with no switch the Flag's owner loses
  // (STRING 447) and the Flag is destroyed (on the ground) or set down (carried, Map defaults
  // only); otherwise the switch turns on. On Capture the flag a captured player's units burst.
  flagCaptures(result) {
    const T = this.triggers,
      n = this.players.length,
      by = [];
    for (let p = 0; p < n; p++) {
      const f = T.flags?.[p];
      if (this.players[p].defeated || !f?.location) continue;
      const lose = (q, then) => {
        if (f.switch) return (T.switches[f.switch] = 1);
        result[q] = 1;
        by[q] = p;
        this.players[q].endText = 'Your Flag has been captured!';
        this.players[q].endScreen = 0x34;
        then();
      };
      for (const e of this.locationObjects(f.location)) {
        if (e.hp <= 0) continue;
        if (e.type === FLAG && e.owner !== p && this.relation(p, e.owner) === 0)
          lose(e.owner, () => this.burstVampire(e, p));
        const b = CARRIERS.has(e.type) && e.carrying && this.byId(e.carrying);
        if (b?.type === FLAG && b.owner !== p && e.owner === p)
          lose(b.owner, () => this.dropCarried(b, !this.gameType));
      }
    }
    if (this.gameType !== 4) return;
    for (let p = 0; p < n; p++)
      if (!this.players[p].defeated && result[p] === 1)
        for (const e of this.owned(p)) this.burstVampire(e, by[p]);
  },
  // 0x4e0120 (Flag) / 0x4e0360 (Box), 5 Hz: the first neighbouring Gatherer or Marauder that
  // carries nothing, isn't a hologram and has no pickup delay takes it — for a Flag, only an
  // enemy of its owner, announced to everyone (STRING 438/439, CONST 0x400 for the owner, 0x404
  // for the others, chat history).
  takeLoad(e) {
    const c = this.cellOf(e),
      w = this.map.width,
      grid = this.slots();
    for (const [dx, dy] of AROUND) {
      if (!this.inMap(c.x + dx, c.y + dy)) continue;
      const u = this.byId(grid[(c.y + dy) * w + c.x + dx]);
      if (!u || u.hp <= 0 || !CARRIERS.has(u.type) || u.carrying || u.hologram || u.pickupDelay) continue;
      if (e.type === FLAG && this.relation(e.owner, u.owner) !== 0) continue;
      this.cleanupOrder(e);
      Object.assign(e, { carriedBy: u.id, order: null, path: [], mv: 0, next: null, from: null });
      u.carrying = e.id;
      this.refreshUnitCells();
      this.syncTargeting(e);
      if (e.type === FLAG)
        this.notify(`The Flag of ${this.playerName(e.owner)} has been captured!`,
          e.owner === this.player ? 0x400 : 0x404, true);
      return;
    }
  },
  // State 0x96 (15 Hz): a load is set down where its carrier is when the carrier dies, or for a
  // Flag when the carrier is no longer its owner's enemy.
  carryTick() {
    for (const b of this.entities) {
      if (!CARRIED.has(b.type) || !b.carriedBy || b.hp <= 0) continue;
      const u = this.byId(b.carriedBy);
      if (!u || u.hp <= 0 || (b.type === FLAG && this.relation(b.owner, u.owner) !== 0)) this.dropCarried(b, true);
    }
  },
  // 0x4f07a0: the carrier is free again after 25 slow ticks; its sight lingers (effect 0x54) at
  // the spot. The load is put back there, or destroyed.
  dropCarried(b, restore) {
    const u = this.byId(b.carriedBy),
      at = u ? this.cellOf(u) : this.cellOf(b);
    if (u) {
      delete u.carrying;
      if (u.hp > 0) u.pickupDelay = 25;
      (this.reveals ??= []).push({ owner: b.owner, x: at.x, y: at.y, r: this.sight(u),
        ticks: this.types.get(84).projectile.effectDelay });
    }
    if (!restore) {
      delete b.carriedBy;
      this.setEntityHp(b, 0);
      return;
    }
    this.restoreUnit(b, at.x, at.y);
    this.refreshUnitCells();
  },

  // ---- players, locations and objects ----------------------------------------------------------
  // 0x51b090: the players a mask names — bits 0–7, 0x100 the current one, 0x1000 everyone; the
  // allies/neutrals/enemies bits name nobody. Players out of the game are left out.
  triggerPlayers(mask, cur) {
    const n = this.players.length,
      out = Array(n).fill(false),
      add = p => {
        if (p < n && !this.players[p].defeated) out[p] = true;
      };
    for (let bit = 0; bit <= 12; bit++) {
      if (!((mask >> bit) & 1)) continue;
      if (bit === 8) add(cur);
      else if (bit === 12) for (let p = 0; p < n; p++) add(p);
      else add(bit);
    }
    return out;
  },
  // 0x51b1b0: the current player for 0x100, else the first player of bits 0–7 still in; 8 none.
  triggerPlayer(mask, cur) {
    if (mask & CURRENT) return cur;
    for (let p = 0; p < 8 && p < this.players.length; p++)
      if ((mask >> p) & 1 && !this.players[p].defeated) return p;
    return 8;
  },
  // 0x521440: location 0, or one not on the map's list, is the whole map.
  triggerLocation(id) {
    return (id && this.triggers.locations[id]) || null;
  },
  // 0x521660: the centre cell.
  locationCentre(id) {
    const l = this.triggerLocation(id);
    return l
      ? { x: (l.x0 + l.x1) >> 1, y: (l.y0 + l.y1) >> 1 }
      : { x: this.map.width >> 1, y: this.map.height >> 1 };
  },
  // 0x5216e0: a random cell, inside the map's edge for the whole map.
  locationPoint(id) {
    const l = this.triggerLocation(id);
    if (!l) return { x: 1 + this.random(this.map.width - 2), y: 1 + this.random(this.map.height - 2) };
    const x = l.x0 + this.random(l.x1 - l.x0);
    return { x, y: l.y0 + this.random(l.y1 - l.y0) };
  },
  // 0x5217b0.
  locationRect(id) {
    return this.triggerLocation(id) ?? { x0: 1, y0: 1, x1: this.map.width - 1, y1: this.map.height - 1 };
  },
  // 0x521490 / 0x521500: a location's objects row by row, each cell's aircraft before its ground
  // occupant (a building once per blocking cell); for the whole map every object, newest first.
  locationObjects(id) {
    const l = this.triggerLocation(id);
    if (!l) return this.entities.filter(e => e.hp > 0).reverse();
    const grid = this.slots(),
      w = this.map.width,
      n = w * this.map.height,
      out = [];
    for (let y = l.y0; y < l.y1; y++)
      for (let x = l.x0; x < l.x1; x++)
        for (const k of [n + y * w + x, y * w + x]) {
          const e = grid[k] && this.byId(grid[k]);
          if (e?.hp > 0) out.push(e);
        }
    return out;
  },
  // 0x51ee30: whether an object answers to the record's unit field for player p. Types below
  // 0x34 by id; 0x34 ground units, 0x35 aircraft, 0x36 buildings, 0x37 all of them; 0x38–0x3f
  // groups and 0x40–0x47 heroes of any owner; 0x48–0x4f a Gatherer or Marauder carrying box
  // 1–8, 0x50 one carrying p's Flag — those answer with the carried object.
  triggerMatch(e, unit, p) {
    if (!e || e.hp <= 0) return false;
    if (unit >= 0x48 && unit <= 0x50) {
      const b = CARRIERS.has(e.type) && e.carrying && this.byId(e.carrying);
      if (!b) return false;
      return (unit === 0x50 ? b.type === FLAG && b.owner === p : b.type === unit - 0x12) && b;
    }
    const kind = this.type(e).kind,
      own = e.owner !== 8 && e.type < 0x34 && e.owner === p;
    if (unit === 0x34) return own && kind === 0 && !this.airborne(e);
    if (unit === 0x35) return own && kind === 0 && this.airborne(e);
    if (unit === 0x36) return own && kind === 1;
    if (unit === 0x37) return own;
    if (unit >= 0x38 && unit < 0x40) return kind === 0 && e.group === unit - 0x38;
    if (unit >= 0x40 && unit < 0x48) return kind === 0 && e.hero === unit - 0x40;
    return own && e.type === unit;
  },
  // 0x521840: how many of a player's objects answer to `unit` in a location — per cell, so a
  // building counts once per blocking cell and only when finished; 0x51 counts neutral
  // Abominables. Tallied once per location per pass.
  locationCount(id, unit, p) {
    if (!this.triggerLocation(id)) return this.mapCount(unit, p);
    let tally = this.locationTallies.get(id);
    if (!tally) {
      tally = new Map();
      const add = (owner, key) => tally.set(owner * 0x100 + key, (tally.get(owner * 0x100 + key) ?? 0) + 1),
        sides = (e, base) => {
          for (const key of base) add(e.owner, key);
          if (e.group !== undefined) add(e.owner, 0x38 + e.group);
          if (e.hero !== undefined) add(e.owner, 0x40 + e.hero);
        },
        l = this.triggerLocation(id),
        grid = this.slots(),
        w = this.map.width,
        n = w * this.map.height;
      for (let y = l.y0; y < l.y1; y++)
        for (let x = l.x0; x < l.x1; x++) {
          const air = this.byId(grid[n + y * w + x]),
            g = this.byId(grid[y * w + x]);
          if (air?.hp > 0 && air.type < 0x34 && air.owner < this.players.length)
            sides(air, [air.type, 0x35, 0x37]);
          if (!(g?.hp > 0) || g.type >= 0x34) continue;
          if (g.owner === 8) {
            if (g.type === 50) add(0, 0x51);
          } else if (this.type(g).kind === 0) sides(g, [g.type, 0x34, 0x37, ...this.carriedRow(g)]);
          else if (!this.isConstructionSite(g)) for (const key of [g.type, 0x36, 0x37]) add(g.owner, key);
        }
      this.locationTallies.set(id, tally);
    }
    return tally.get((unit === 0x51 ? 0 : p) * 0x100 + unit) ?? 0;
  },
  // A carrier's row for what it carries: 0x48 + box, 0x50 the Flag (whoever's).
  carriedRow(e) {
    const b = CARRIERS.has(e.type) && e.carrying && this.byId(e.carrying);
    return b ? [b.type === FLAG ? 0x50 : b.type + 0x12] : [];
  },
  // 0x521e60: on the whole map, types and categories come from player statistic 5; groups,
  // heroes and neutral Abominables are tallied once per pass.
  mapCount(unit, p) {
    if (unit < 0x38 || unit > 0x51) return this.typeCount(unit, p);
    if (!this.mapTally) {
      const tally = (this.mapTally = new Map()),
        add = key => tally.set(key, (tally.get(key) ?? 0) + 1);
      for (const e of this.entities) {
        if (e.hp <= 0) continue;
        if (e.type === 50 && e.owner === 8) add(0x51);
        if (e.owner >= this.players.length || this.type(e).kind !== 0) continue;
        if (e.group !== undefined) add(e.owner * 0x100 + 0x38 + e.group);
        if (e.hero !== undefined) add(e.owner * 0x100 + 0x40 + e.hero);
        for (const row of this.carriedRow(e)) add(e.owner * 0x100 + row);
      }
    }
    return this.mapTally.get((unit === 0x51 ? 0 : p * 0x100) + unit) ?? 0;
  },
  // 0x422480.
  unitStat(kind, unit, p) {
    return kind === STAT_LIVING ? this.typeCount(unit, p) : (this.stats?.[p]?.[unit]?.[kind] ?? 0);
  },
  // 0x421bd0: nothing once the player is out of the game, and no credit for destroying one's own.
  // Group and hero rows count units only, and not purchases.
  countStat(kind, e, killer = null) {
    const type = e.type === 51 ? 26 : e.type,
      p = kind === 3 ? killer : e.owner;
    if (type >= 0x34 || p === null || p === undefined || (kind === 3 && p === e.owner) ||
      p >= this.players.length || this.players[p].defeated) return;
    const unit = this.type(e).kind !== 1,
      rows = [type, 0x37, unit ? (this.airborne(e) ? 0x35 : 0x34) : 0x36];
    if (unit && kind !== 0) {
      if (e.group !== undefined) rows.push(0x38 + e.group);
      if (e.hero !== undefined) rows.push(0x40 + e.hero);
    }
    const table = ((this.stats ??= {})[p] ??= {});
    for (const r of rows) {
      const row = (table[r] ??= [0, 0, 0, 0, 0, 0]);
      STAT_DELTA[kind].forEach((d, i) => (row[i] += d));
    }
  },
  // 0x42f4e0 / 0x42f430: credits spent or refunded, booked by category in player +0xdcb6 (0
  // vehicles, 1 buildings, 2 upkeep, 3 intelligence, 4 research) and in all (5); category 6 books
  // mined income instead; null books nothing.
  spend(p, amount, category = null) {
    this.players[p].credits -= amount;
    this.book(p, category, category === 6 ? -amount : amount);
  },
  earn(p, amount, category = null) {
    this.players[p].credits += amount;
    this.book(p, category, category === 6 ? amount : -amount);
  },
  book(p, category, amount) {
    if (category === null || !this.players[p]) return;
    const ledger = (this.players[p].ledger ??= [0, 0, 0, 0, 0, 0, 0]);
    ledger[category] += amount;
    if (category !== 6) ledger[5] += amount;
  },
  // 0x415270 / 0x417670: a death counts as lost, but not a hologram's or a human building's
  // still being built or demolished.
  countDeath(e, killer = null) {
    if (killer !== null) this.countStat(3, e, killer);
    if (!e.hologram && !(BUILDINGS.has(e.type) && this.type(e).faction === 0 &&
      (this.isConstructionSite(e) || e.demolishing))) this.countStat(2, e);
  },
  // 0x42f3f0.
  creditsOf(p) {
    return Math.floor(this.players[p].credits);
  },
  // Counter index (+0x13), offset by the player when +0x14 is set.
  counterIndex(r, p) {
    return r.counter + (r.relative ? p : 0);
  },

  // ---- conditions (0x51b220) -------------------------------------------------------------------
  condition(c, p) {
    const T = this.triggers,
      n = this.players.length,
      // +0x12: 0 at least, 1 at most, 2 exactly the record's number.
      compare = actual => (c.compare === 2 ? c.number === actual : c.compare === 0 ? c.number <= actual : actual <= c.number),
      first = this.triggerPlayer(c.player, p),
      rivals = q => [...Array(n).keys()].filter(o => o !== q && !this.players[o].defeated),
      // Conditions 4/5, 9/12 and 10/13: q has at least (most) or at most (least) every rival's.
      ranks = (most, of) => {
        if (first === 8) return false;
        const mine = of(first);
        return rivals(first).every(o => (most ? mine >= of(o) : mine <= of(o)));
      },
      each = f => this.triggerPlayers(c.player, p).every((on, q) => !on || f(q));
    switch (c.type) {
      case 1:
        return first !== 8 && compare(this.creditsOf(first));
      case 2: {
        const q = this.triggerPlayer(c.player2, p);
        return first !== 8 && q !== 8 && this.stance(q, first) === c.value;
      }
      case 3:
        return each(q => compare(this.locationCount(c.location, c.unit, q)));
      case 4:
      case 5:
        return ranks(c.type === 4, q => this.locationCount(c.location, c.unit, q));
      case 6:
        return first !== 8 && compare(this.unitStat(0, c.unit, first));
      case 7:
        return compare(T.counters[this.counterIndex(c, p)] ?? 0);
      case 8:
        return T.timers[c.number] === 0;
      case 9:
      case 0xc:
        return ranks(c.type === 9, q => this.creditsOf(q));
      case 0xa:
      case 0xd:
        return ranks(c.type === 0xa, q => this.unitStat(3, c.unit, q));
      case 0xb:
        return first !== 8 && compare(this.unitStat(3, c.unit, first));
      case 0xe:
        return true;
      case 0xf:
        return first !== 8 && compare(rivals(first).length);
      case 0x10:
        return each(q => compare(this.unitStat(2, c.unit, q)));
      case 0x11:
        return first !== 8 && this.researched(first, c.research);
      case 0x12:
        return T.switches[c.number] === c.value;
      case 0x13: {
        // The battle clock (0x429f50) against minutes and seconds.
        const s = Math.floor(this.tickCount / 15),
          minutes = Math.floor(s / 60);
        return c.minutes < minutes || (c.minutes === minutes && c.seconds <= s % 60);
      }
      case 0x14: {
        // Player record +0x24: credits sent to the other player (0x4ce290).
        const to = this.triggerPlayer(c.player2, p);
        return first !== 8 && to !== 8 && compare(this.players[first].creditsSent?.[to] ?? 0);
      }
      case 0x15:
        return first !== 8 && compare(this.unitStat(4, c.unit, first));
      case 0x16:
        // 0x422980: the controller, 0 a person, 1 the computer (and neutral).
        return first !== 8 && (first === this.player ? 0 : 1) === c.value;
      case 0x17: {
        const a = T.counters[c.number] ?? 0,
          b = T.counters[c.counter] ?? 0;
        return [a < b, b < a, a <= b, b <= a, a === b][c.value] ?? false;
      }
      case 0x18: {
        // Every two players still in are allies (value 0) or at least neutral.
        const alive = [...Array(n).keys()].filter(q => !this.players[q].defeated);
        return alive.every((a, i) => alive.slice(i + 1).every(b => this.relation(a, b) >= (c.value ? 1 : 2)));
      }
      case 0x19:
        return compare(this.locationCount(c.location, 0x51, 0));
      case 0x1a:
        return Math.min(this.difficulty ?? 1, 2) === c.value;
    }
    return false;
  },

  // ---- actions (0x51bca0); true preserves the event ---------------------------------------------
  action(a, p, ev = null) {
    const T = this.triggers,
      first = this.triggerPlayer(a.player, p),
      mine = first !== 8 && first === this.player,
      P = this.players[first],
      everyone = f => this.triggerPlayers(a.player, p).forEach((on, q) => on && f(q)),
      matching = (id, q) => this.locationObjects(id).filter(e => this.triggerMatch(e, a.unit, q)),
      counter = this.counterIndex(a, p);
    switch (a.type) {
      case 1:
        // Centre the player's view on the location (+0x80f5f, 0x4471d0); the client applies it.
        if (mine) this.cameraTo = this.locationCentre(a.location);
        break;
      case 0x33:
        // Blink the player's matching units at the location (0x42c8b0); the client draws it.
        if (mine) (this.blinks ??= []).push(...matching(a.location, first).map(e => e.id));
        break;
      case 0x30:
        // Select the player's matching units at the location (0x520d30); the client applies it.
        if (mine) this.selectTo = [...new Set(matching(a.location, first).map(e => e.id))];
        break;
      case 2: {
        const at = this.locationPoint(a.location);
        everyone(q => this.triggerCreate(a, q, at));
        break;
      }
      case 3:
      case 0x13:
        // Defeat (2 → 1) or victory (2 → 0), with its end text and end screen (+0xf).
        if (first === 8) break;
        if (this.triggerResult[first] === 2) this.triggerResult[first] = a.type === 3 ? 1 : 0;
        P.endText = a.text;
        P.endScreen = a.mode;
        break;
      case 4:
        T.timers[a.number] = (a.minutes * 60 + a.seconds) * 5;
        break;
      case 11:
      case 17:
        // A campaign's next map (DAT_005932bd) or next animation (DAT_0059333d), for everyone.
        // ponytail: nothing reads them until campaigns are ported, and saves drop them.
        if (a.type === 11) this.nextMap = a.text;
        else this.nextAnimation = a.text;
        break;
      case 18:
        // One of the map's own sounds by name, for the executing player (0x5028c0); the client plays it.
        if (p === this.player) this.mapSound = a.text;
        break;
      case 5: {
        let died = false;
        everyone(q => {
          for (const e of this.locationObjects(a.location)) {
            const m = this.triggerMatch(e, a.unit, q);
            // A carried box or flag goes with its ride (0x4f07a0), the carrier stays.
            if (m && m !== true) this.dropCarried(m, false);
            else if (m && e.hp > 0) died = this.burstVampire(e, 8);
          }
        });
        if (died) this.refreshObstacles();
        break;
      }
      case 6:
        if (mine) {
          const c = this.locationCentre(a.location);
          this.ping(c.x, c.y, true, null, true);
        }
        break;
      case 7:
        T.counters[counter] = [(T.counters[counter] ?? 0) + a.number, (T.counters[counter] ?? 0) - a.number, a.number][a.mode] ?? T.counters[counter];
        break;
      case 8:
        // Add, subtract, or "change to" — which 0x51bca0 also does by subtracting the difference.
        if (first !== 8 && a.mode <= 2)
          this.spend(first, [-a.number, a.number, Math.abs(a.number - this.creditsOf(first))][a.mode]);
        break;
      case 9:
      case 0xa:
        // Objectives (6 per player; the status is only shown, 0 off … 3 failed).
        if (first === 8 || a.number < 1 || a.number > 6) break;
        P.objectives ??= Array.from({ length: 6 }, () => ({ status: 0, text: '' }));
        if (a.type === 9) P.objectives[a.number - 1].text = a.text;
        else P.objectives[a.number - 1].status = a.value;
        break;
      case 0xc:
        T.switches[a.number] = a.value;
        break;
      case 0xd:
        if (mine) this.notify(a.text, 0x3ac, true);
        break;
      case 0xe: {
        // 0x507a90: research +0xd made available (value 0), researched (1) or unavailable (255).
        if (first === 8 || !this.researchInfo) break;
        const id = a.research;
        if (a.value === 0) P.researchOff = (P.researchOff ?? []).filter(r => r !== id);
        else if (a.value === 1 && !P.research.includes(id)) P.research.push(id);
        else if (a.value === 255 && !P.researchOff?.includes(id)) (P.researchOff ??= []).push(id);
        break;
      }
      case 0xf:
        return true;
      case 0x14:
      case 0x15:
      case 0x16:
      case 0x17: {
        // The scoreboard (0x5222b0 title, 0x522370 timer, 0x522300 counter lines for the event's
        // players, 0x5223a0 off), for the player only.
        if (!mine) break;
        const sb = (T.scoreboard ??= {});
        if (a.type === 0x14) Object.assign(sb, { title: a.text, on: true });
        else if (a.type === 0x15) sb.timer = a.number;
        else if (a.type === 0x16)
          Object.assign(sb, { text: a.text, counter: a.counter, relative: a.relative,
            players: this.triggerPlayers(ev?.players ?? 0, p) });
        else T.scoreboard = {};
        break;
      }
      case 0x18:
      case 0x19:
        // 0x432ea0: a notice on the communication display — picture (+0xf), text, open for
        // (min·60 + s)·5 slow ticks (none: 0xffff), with Close or, given a second switch, Yes
        // and No buttons that turn switches +0x15 / +0x13 on (command 0x6e).
        if (mine) {
          (this.notices ??= []).push({
            kind: 'event',
            title: T.nextTitle ?? T.title ?? '',
            picture: a.mode,
            text: a.text,
            ticks: (a.minutes * 60 + a.seconds) * 5 || 0xffff,
            yes: a.number & 255,
            no: a.counter,
          });
          delete T.nextTitle;
        }
        break;
      case 0x32:
        // 0x431c50: the title of the next notice (value 0) or of every notice.
        if (a.value) T.title = a.text;
        else T.nextTitle = a.text;
        break;
      case 0x10:
        if (first !== 8) this.radarSweep(first, a.relative);
        break;
      case 0x1a: {
        const to = this.triggerPlayer(a.player2, p);
        if (first === 8 || to === 8) break;
        for (const e of matching(a.location, first)) if (e.owner !== to) this.triggerTransfer(e, to);
        break;
      }
      case 0x1b:
      case 0x1c: {
        // Hide (0x4df770) or show (0x4dfc40 at a random cell of the location, drawn once, or
        // where each unit was) the executing player's units — any owner's group or hero.
        const at = a.type === 0x1c && this.triggerLocation(a.location) && this.locationPoint(a.location);
        for (const e of this.locationObjects(0).filter(e => this.triggerMatch(e, a.unit, p)))
          if (a.type === 0x1b) this.hideUnit(e);
          else if (e.eventHidden) {
            delete e.eventHidden;
            this.restoreUnit(e, at ? at.x : Math.round(e.x), at ? at.y : Math.round(e.y));
            this.refreshUnitCells();
          }
        break;
      }
      case 0x1d:
      case 0x1e: {
        if (first === 8) break;
        const at = a.type === 0x1e ? this.locationCentre(a.location2) : { x: 0, y: 0 };
        for (const e of matching(a.location, first)) this.triggerOrder(e, a.number, at);
        break;
      }
      case 0x20:
        if (first !== 8) this.fireIcbm(first, this.locationCentre(a.location));
        break;
      case 0x21:
        if (first !== 8) this.triggerTeleport(a, first);
        break;
      case 0x22: {
        // The neutral Abominables' spawn rate (index into 0x55f7a4) and area.
        const r = this.locationRect(a.location);
        this.abominable.spawnRate = a.value;
        this.abominable.area = { x: r.x0, y: r.y0, w: r.x1 - r.x0, h: r.y1 - r.y0 };
        break;
      }
      case 0x23:
        this.abominable.provokeRate = a.value;
        break;
      case 0x24:
        this.abominable.cap = a.number;
        break;
      case 0x25: {
        const to = this.triggerPlayer(a.player2, p);
        if (first !== 8 && to !== 8 && first !== to) this.setStance(first, to, a.value, false);
        break;
      }
      case 0x26:
        if (first !== 8) this.aiLevel(first, a.value);
        break;
      case 0x27:
        // Diplomacy may not be changed (+0xdce6).
        if (first !== 8) P.diplomacyLocked = !a.value;
        break;
      case 0x28:
        // The player's flag location and switch (+0xa58), for 0x51e490.
        if (first !== 8) (T.flags ??= {})[first] = { location: a.location, switch: a.number & 255 };
        break;
      case 0x29: {
        // Moves the location over the units of a group, or a hero.
        if (!this.triggerLocation(a.location)) break;
        const units = a.unit < 0x40
          ? this.locationObjects(0).filter(e => this.triggerMatch(e, a.unit, p))
          : this.locationObjects(0).filter(e => this.triggerMatch(e, a.unit, p)).slice(0, 1);
        if (!units.length) break;
        const at = units.reduce((s, e) => ({ x: s.x + this.cellOf(e).x, y: s.y + this.cellOf(e).y }), { x: 0, y: 0 });
        this.moveLocation(a.location, Math.trunc(at.x / units.length), Math.trunc(at.y / units.length));
        break;
      }
      case 0x2a:
        if (first !== 8) this.triggerReveal(a, first);
        break;
      case 0x1f:
        // A spending category (player +0xdcb6).
        if (first !== 8) T.counters[counter] = this.players[first].ledger?.[a.value] ?? 0;
        break;
      case 0x2c:
        if (first !== 8) T.counters[counter] = this.unitStat(a.value, a.unit, first);
        break;
      case 0x2d:
        if (first !== 8) T.counters[counter] = this.locationCount(a.location, a.unit, first);
        break;
      case 0x2f:
        if (first === 8) break;
        for (const e of matching(a.location, first)) {
          if (a.mode === 1) this.applyDamage(e, a.number);
          else if (a.mode === 0 || a.mode === 2)
            this.setEntityHp(e, Math.min(e.maxHp, a.mode === 0 ? Math.floor(e.hp) + a.number : a.number));
        }
        break;
      case 0x2b:
        // No upkeep for the player (+0xdcea, 0x4355e0).
        if (first !== 8) P.noUpkeep = !a.value;
        break;
      case 0x38: {
        // The scientist's notices off (+0xdcf6) or on again; on again, an idle laboratory of the
        // player's own race first, else the other, gets notice kind 3 ("Notice", 0x431d00).
        if (first === 8) break;
        P.noAdvice = !a.value;
        if (first !== this.player || P.noAdvice || !this.researchInfo) break;
        const order = P.faction === 1 ? [44, 19] : [19, 44],
          lab = order.map(type => this.owned(first).find(e => e.type === type))
            .find(e => e && !e.researching && !this.isConstructionSite(e));
        if (lab) (this.notices ??= []).push({ lab: lab.id, kind: 'notice', suggest: this.suggestResearch(lab) });
        break;
      }
      case 0x31:
        // The player may not give orders (+0xdcee, 0x43a000 / 0x456a10 / 0x4cc7d0).
        if (first !== 8) P.ordersLocked = !a.value;
        break;
      case 0x34:
        // Units that die leave no scraps (+0xdcf2).
        if (first !== 8) P.noScraps = !a.value;
        break;
      case 0x35:
      case 0x36:
      case 0x37:
        this.triggerMarket(a);
        break;
    }
    // ponytail: next map/animation 11/17 and sound 18 are not ported;
    // see docs/GAPS.md.
    return false;
  },
  // Action 2: `number` objects at a random cell of the location (drawn once per action),
  // moved to free ground or air by createEntity. Units stop at the race's limit; boxes are
  // neutral types 0x36–0x3d, the flag type 0x3e.
  triggerCreate(a, q, at) {
    const type = a.unit >= 0x48 && a.unit < 0x50 ? a.unit - 0x12 : a.unit === 0x50 ? 0x3e : a.unit,
      owner = a.unit >= 0x48 && a.unit < 0x50 ? 8 : q,
      t = this.types.get(type);
    if (!t) return;
    if (t.kind === 1 && type < 0x34) {
      for (let i = 0; i < a.number; i++) {
        if (this.owned(q).filter(e => e.type < 0x34 && this.type(e).kind === 1).length >= 100) continue;
        const spot = this.buildingSpot(type, at.x, at.y);
        if (!spot) continue;
        // ponytail: getPowerSupply's two extra bytes (+0xe, +0x13) taken as ore type and
        // richness for an extractor or processor; unverified.
        const ore = [0x10, 0x11, 0x28, 0x29].includes(type) ? { oreType: a.value, richness: a.counter || 45 } : {},
          e = this.add(type, q, spot.x, spot.y, ore);
        this.countStat(1, e);
        this.book(q, 1, t.cost);
        this.refreshObstacles();
        if (!this.grids().of[e.id]) {
          this.connectGrid(e);
          this.gridAnchors.set(e.y * this.map.width + e.x, e);
        }
      }
      return;
    }
    for (let i = 0; i < a.number; i++) {
      if (type < 0x34 && (t.faction > 1 || this.unitLimitReached(q, t.faction))) continue;
      const spot = t.ground === false ? this.freeAir(at.x, at.y) : this.freeGround(at.x, at.y);
      const e = this.add(type, owner, spot.x, spot.y);
      this.countStat(1, e);
      if (type < 0x34) this.book(q, 0, t.cost);
    }
  },
  // 0x51ea70: the cell itself, then ring after ring clockwise from each ring's top-left corner,
  // whose footprint (0x51ed80) has no water, cliff or ground occupant on any blocking cell.
  buildingSpot(type, x, y) {
    const mask = this.types.get(type).footprintMask ?? [],
      w = this.map.width,
      clear = (cx, cy) => mask.every((v, i) => {
        if (v !== 1) return true;
        const gx = cx + Math.floor(i / 8) - 3, gy = cy + (i % 8) - 4, k = gy * w + gx;
        return this.inMap(gx, gy) && !(this.terrain[k] & 4) && !this.obstacles[k] && !this.slots()[k];
      });
    if (clear(x, y)) return { x, y };
    for (let r = 1; r < 0xff; r++) {
      let dx = -r, dy = -r, sx = 1, sy = 0;
      for (let i = 0; i < 8 * r; i++) {
        if (clear(x + dx, y + dy)) return { x: x + dx, y: y + dy };
        if (dx + sx > r || dx + sx < -r) [sx, sy] = [0, sx];
        if (dy + sy > r || dy + sy < -r) [sx, sy] = [-sy, 0];
        dx += sx;
        dy += sy;
      }
    }
    return null;
  },
  // Action 26 (changeEntityController 0x4dcd70, for good).
  triggerTransfer(e, to) {
    this.aiTransfer(e, to);
    this.controllerChanged(e);
  },
  // Actions 29/30 (0x51e9c0): the order goes at once, or waits while the unit can't take one;
  // the abilities refuse it as for a player's command. Guard and Hold (code 0) send nothing.
  triggerOrder(e, index, at) {
    const code = ORDERS[index],
      special = { 0x1b: 'airstrike', 0x3a: 'incendiary', 0x1d: 'plantBomb', 0x4f: 'radioactiveCloud' }[code];
    if (special) return this[special](e.id, { x: at.x, y: at.y }, e.owner);
    const kind = { 2: 'move', 3: 'attackMove', 0x13: 'patrol', 0x19: 'harass', 0xe: 'gather' }[code];
    if (!kind) return;
    if (kind !== 'gather') return this.issue([e.id], kind, at, e.owner);
    const target = this.entityAt(at.x, at.y);
    if (target) this.issue([e.id], kind, target, e.owner);
  },
  // 0x4df770: stopped and taken off the map. Conditions still count it on the whole map, not
  // in a location. ponytail: units already carried (or hidden) stay as they are.
  hideUnit(e) {
    if (e.carriedBy || this.type(e).kind !== 0) return;
    this.cleanupOrder(e);
    Object.assign(e, { carriedBy: -1, eventHidden: true, order: null, path: [], pathStatus: 0,
      waypoints: [], goal: null, mv: 0, next: null, from: null });
    this.refreshUnitCells();
    this.syncTargeting(e);
  },
  // Action 33: effect 0x90 where each unit stands, taken off the map (0x4df770) and put back at
  // the second location's centre (0x4dfc40), effect 0x90 again.
  triggerTeleport(a, q) {
    const to = this.locationCentre(a.location2);
    for (const e of this.locationObjects(a.location)) {
      if (!this.triggerMatch(e, a.unit, q) || this.type(e).kind !== 0 || e.carriedBy) continue;
      this.spawnEffect(0x90, e.x, e.y);
      e.carriedBy = -1;
      this.syncUnitCells(e);
      this.syncTargeting(e);
      this.restoreUnit(e, to.x, to.y);
      this.spawnEffect(0x90, e.x, e.y);
    }
    this.refreshUnitCells();
  },
  // Action 42: effect 0x54 opens the location to the player (and allies) for 25 slow ticks before
  // it starts closing (0x4f1510); the whole map at radius 255, gone at its first expiry. With a
  // switch it stays open until the switch is on; if the switch already is, the place is only
  // explored for the player.
  triggerReveal(a, q) {
    const c = this.locationCentre(a.location),
      r = this.triggerLocation(a.location) ? a.relative : 255,
      sw = a.number & 255;
    if (!a.number || !this.triggers.switches[sw]) {
      (this.reveals ??= []).push({ owner: q, x: c.x, y: c.y, r, ticks: 25, ...(sw && { switch: sw }) });
      return;
    }
    if (q !== this.player) return;
    for (const [dx, dy] of this.discOffsets(r))
      if (this.inMap(c.x + dx, c.y + dy)) this.explored[(c.y + dy) * this.map.width + c.x + dx] = 1;
  },
  // Action 41 (0x5220c0): centred on (x, y), its size kept, inside the map's edge.
  moveLocation(id, x, y) {
    const l = this.triggers.locations[id],
      fit = (c, size, max) => {
        let lo = Math.max(1, c - Math.trunc(size / 2));
        if (lo + size > max - 1) lo = max - 1 - size;
        return lo;
      },
      w = l.x1 - l.x0,
      h = l.y1 - l.y0;
    l.x0 = fit(x, w, this.map.width);
    l.x1 = l.x0 + w;
    l.y0 = fit(y, h, this.map.height);
    l.y1 = l.y0 + h;
  },
  // Actions 53–55: the Market's activity level, offer count and a vehicle's offer weight
  // (+0x34, +0x38, +0x3c + type·4).
  triggerMarket(a) {
    if (!this.marketInfo) return;
    const m = (this.triggers.market ??= {});
    if (a.type === 0x35) m.level = a.value;
    else if (a.type === 0x36) m.offers = a.number;
    else (m.weights ??= {})[a.unit] = a.number;
    this.applyTriggerMarket();
  },
  applyTriggerMarket() {
    const m = this.triggers.market;
    if (!m || !this.marketInfo) return;
    this.marketInfo = {
      ...this.marketInfo,
      ...(m.level !== undefined && { level: m.level }),
      ...(m.offers !== undefined && { offers: m.offers }),
      weights: this.marketInfo.weights.map((w, type) => m.weights?.[type] ?? w),
    };
  },
  // Action 16, effect 0xbc (0x4d53d0, state 0x97 → 0x4f15f0): a line sweeping the map for its
  // owner and allies from one edge (+0x14: 0 north–south, 1 south–north, 2 east–west, 3
  // west–east), opening one more row or column (0x4f3700) every payload 0x169 slow (5 Hz)
  // ticks; at the far edge it holds for 0x169 · the map's size (state 0x98), then closes them
  // in the same order (0x99, 0x4f37a0) and goes. The first delay is the same byte (layout + 1).
  radarSweep(owner, dir) {
    if (dir > 3) return;
    const w = this.map.width,
      h = this.map.height,
      s = { owner, dir, x: [0, 0, w - 2, 1][dir], y: [1, h - 2, 0, 0][dir], state: 0x97,
        ticks: this.types.get(188)?.projectile?.effectDelay ?? 1, open: [] };
    s.open.push(dir < 2 ? s.y : s.x);
    (this.triggers.sweeps ??= []).push(s);
  },
  sweepTick() {
    const sweeps = this.triggers.sweeps;
    if (!sweeps?.length) return;
    const w = this.map.width,
      h = this.map.height,
      period = this.types.get(188)?.projectile?.effectDelay ?? 1;
    this.triggers.sweeps = sweeps.filter(s => {
      if (--s.ticks > 0) return true;
      const k = s.dir < 2 ? 'y' : 'x',
        first = [1, h - 2, w - 2, 1][s.dir],
        last = [h - 2, 1, 1, w - 2][s.dir],
        step = s.dir === 0 || s.dir === 3 ? 1 : -1;
      if (s.state === 0x97) {
        if (s[k] === last) {
          Object.assign(s, { state: 0x98, ticks: period * (s.dir < 2 ? h : w), [k]: first });
          return true;
        }
        s[k] += step;
        s.open.push(s[k]);
      } else if (s.state === 0x98) {
        s.state = 0x99;
        s.open = s.open.filter(v => v !== s[k]);
      } else {
        if (s[k] === last) return false;
        s[k] += step;
        s.open = s.open.filter(v => v !== s[k]);
      }
      s.ticks = period;
      return true;
    });
  },
  // The swept rows and columns the viewer sees (the owner's and allies', 0x4f3830).
  sweepVision(viewer, visible) {
    const w = this.map.width,
      h = this.map.height;
    for (const s of this.triggers?.sweeps ?? []) {
      if (this.relation(s.owner, viewer) !== 2) continue;
      for (const k of s.open)
        if (s.dir < 2) for (let x = 1; x < w - 1; x++) visible[k * w + x] = 1;
        else for (let y = 1; y < h - 1; y++) visible[y * w + k] = 1;
    }
  },
  // Command 0x6e: a notice button turns its switch on.
  eventSwitch(sw) {
    if (sw) this.triggers.switches[sw] = 1;
  },
  // AI event 1 (0x465a50): every module's requests dropped and the module reset, the start-up
  // module enabled; level 0 takes the computer off the player for good.
  aiLevel(p, level) {
    const P = this.aiState?.pl[p];
    if (!P?.agLev) return;
    P.mods.forEach((mod, m) => {
      for (const id of [...mod.list]) this.reqRemove(p, m, id);
      Object.assign(mod, { pesqPrior: 0, state: 0, prior: 0, hist: 0, intelTipo: 0xc, period: 1 });
    });
    P.mods[0].state = 1;
    P.agLev = level;
    if (!level) {
      P.lists = {};
      this.aiState.numIa--;
    }
  },
};
