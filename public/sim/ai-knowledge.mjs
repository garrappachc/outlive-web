// What the engine keeps for every player and the computer opponent reads (native player record
// 0xdd37 bytes): an 8×8-cell "quad" picture of the map (0x41ded0–0x41f…), remembered mines
// (0x420210), the player's own building clusters (0x420960 / 0x420ef0) and the credit
// statistics (DAT_0059571c, 0x42f430–0x42f6f0). See docs/MECHANICS.md ("AI").
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS, EXTRACTORS, PROCESSORS, MINE, SCRAPS } from './rules.mjs';
import { DIR_DX, DIR_DY } from './movement.mjs';

// Quad record (0x31 bytes at player +0x6de). e = enemy, o = own or allied, T = towers.
const QUAD = () => ({
  tick: 0, lost: 0,
  eGround: 0, eAir: 0, eTower: 0, eDpsG: 0, eDpsA: 0, eTDpsG: 0, eTDpsA: 0, eBld: 0,
  oGround: 0, oAir: 0, oTower: 0, oDpsG: 0, oDpsA: 0, oTDpsG: 0, oTDpsA: 0, scrap: 0,
  nEB: 0, nET: 0, nEU: 0, nOwnB: 0, nB: 0, nOT: 0, nOU: 0, flags: 0, owners: 0,
});
export const TOWERS = new Set([18, 42, 43]);
// Unit types whose first weapon counts (0x41e760 switch); towers only once complete.
const ARMED = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34,
  35, 49, 50, 51]);
// Second weapon: Fighter always, else its research (0x41e760: 0x29, 0x72, 0x74).
const SECOND = { 9: 41, 28: 114, 33: 116 };
// 0x41ded0: neighbourhood of a computer player's entity whose quads it watches.
const NEAR9 = [[0, 0], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
export const qi = (qx, qy) => qx * 32 + qy;

export const knowledge = {
  quadsW() {
    return this.map.width >> 3;
  },
  quadsH() {
    return this.map.height >> 3;
  },
  // Native relation 0x422870: 2 allied (self), 1 neutral (owner 8), 0 enemy — the less
  // friendly of the two players' declared stances (diplomacy.mjs).
  relation(a, b) {
    if (a === 8 || b === 8) return 1;
    return Math.min(this.stance(a, b), this.stance(b, a));
  },
  // 0x4fff50 / 0x5000c0 for a player's view of an entity.
  isEnemy(p, e) {
    return e.owner < 8 && this.relation(p, e.owner) === 0;
  },
  isFriend(p, e) {
    return e.owner < 8 && this.relation(p, e.owner) === 2;
  },
  // Live entities newest first, the native global list order (0x4d1650 inserts at the head).
  live() {
    const out = [];
    for (let i = this.entities.length - 1; i >= 0; i--) {
      const e = this.entities[i];
      if (e.hp > 0 && !e.carriedBy) out.push(e);
    }
    return out;
  },
  know(p) {
    this.knowledge ??= [];
    if (!this.knowledge[p]) {
      this.knowledge[p] = {
        quads: Array.from({ length: 1024 }, QUAD),
        cursor: [0, 0],
        explored: 0,
        seen: Array(8).fill(0),
        mines: [],
        // Cluster records (a fixed array natively) and their count byte (player +0xdd35): a
        // quad can stay labelled past the count, and its record still takes buildings.
        bases: [],
        numBases: 0,
        baseMap: Array(1024).fill(-1),
        stats: { in: [0, 0, 0, 0, 0], out: [0, 0, 0, 0, 0] },
      };
    }
    return this.knowledge[p];
  },
  // The clusters readers see: records below the count (saves without one count them all).
  clusters(p) {
    const k = this.know(p);
    return k.bases.slice(0, k.numBases ?? k.bases.length);
  },
  // A cluster record, zeroed if never written.
  baseRecord(k, id) {
    k.numBases ??= k.bases.length;
    while (k.bases.length <= id) k.bases.push({ nodes: [], sx: 0, sy: 0, x: 0, y: 0 });
    return k.bases[id];
  },
  // Native 0x426f70 / 0x427130 through 0x41e760: damage·15 / firing delay (Apocalypse ·75).
  // The delay is the slot's own; the damage is the shot actually fired (a Fighter without the
  // Air-Air Guided Missile uses its first weapon's).
  weaponDps(e, w) {
    const weapon = this.type(e).weapons?.[w];
    if (!weapon?.damage || !weapon.delayTicks) return 0;
    let delay = this.abilityDelay(e, this.fireDelay(e, weapon));
    if (TOWERS.has(e.type)) delay = Math.floor((delay * 256) / this.efficiency(e));
    if (!delay) return 0;
    const damage = this.weaponDamage(e, this.firedWeapon(e, weapon));
    return Math.floor((damage * (e.type === 35 ? 75 : 15)) / delay) & 0xffff;
  },
  weaponMask(e, w) {
    if (this.players[e.owner]?.defeated) return 0;
    const t = this.type(e);
    if (w === 0) {
      if (TOWERS.has(e.type)) return !this.isConstructionSite(e) && !e.demolishing ? (t.weapons?.[0]?.targetMask ?? 0) : 0;
      return ARMED.has(e.type) ? (t.weapons?.[0]?.targetMask ?? 0) : 0;
    }
    if (e.type !== 10 && !(SECOND[e.type] && this.researched(e.owner, SECOND[e.type]))) return 0;
    return t.weapons?.[1]?.targetMask ?? 0;
  },
  // Native 0x41e4a0: the first time a quad is touched it counts as explored (a full map resets
  // the exploration and tells the AI, event 0xf); once per pass it is re-read from the map.
  refreshQuad(qx, qy, p) {
    if (p >= this.players.length) return false;
    const k = this.know(p),
      q = k.quads[qi(qx, qy)];
    if (!(q.flags & 1)) {
      if (++k.explored >= this.quadsW() * this.quadsH()) {
        for (const r of k.quads) r.flags &= ~1;
        k.explored = 1;
        this.aiEvent(p, 0xf);
      }
      q.flags |= 1;
    }
    if (q.flags & 2) return false;
    const { lost, flags } = q;
    Object.assign(q, QUAD(), { tick: this.tickCount, lost, flags: flags | 2 });
    for (const e of this.live()) {
      const x = Math.round(e.x),
        y = Math.round(e.y);
      if (x >> 3 === qx && y >> 3 === qy) this.quadAdd(q, e, p);
    }
    return true;
  },
  // Native 0x41e760.
  quadAdd(q, e, p) {
    const t = this.type(e);
    if (e.owner !== 8) {
      this.know(p).seen[e.owner] = 1;
      q.owners |= 1 << e.owner;
    }
    const enemy = this.isEnemy(p, e);
    if (!enemy && !this.isFriend(p, e)) {
      if (e.type === MINE) this.rememberMine(e, p);
      else if (e.type === SCRAPS) q.scrap = (q.scrap + Math.floor(e.resource / 40)) & 0xffff;
      return;
    }
    const add = (f, v) => (q[f] = (q[f] + v) & 0xffff);
    if (t.kind === 1) {
      if (EXTRACTORS.has(e.type) || PROCESSORS.has(e.type)) this.rememberMine(e, p);
      if (TOWERS.has(e.type)) {
        add(enemy ? 'eGround' : 'oGround', e.hp);
        add(enemy ? 'eTower' : 'oTower', e.hp);
        q[enemy ? 'nET' : 'nOT']++;
      } else if (enemy) {
        add('eBld', e.hp);
        q.nEB++;
      } else {
        q.nB++;
        if (e.owner === p) q.nOwnB++;
      }
    } else {
      add(enemy ? (t.ground === false ? 'eAir' : 'eGround') : t.ground === false ? 'oAir' : 'oGround', e.hp);
      q[enemy ? 'nEU' : 'nOU']++;
    }
    for (const w of [0, 1]) {
      const mask = this.weaponMask(e, w);
      if (!mask) continue;
      const dps = this.weaponDps(e, w),
        tower = TOWERS.has(e.type);
      if (mask & 1) {
        add(enemy ? 'eDpsG' : 'oDpsG', dps);
        if (tower) add(enemy ? 'eTDpsG' : 'oTDpsG', dps);
      }
      if (mask & 2) {
        add(enemy ? 'eDpsA' : 'oDpsA', dps);
        if (tower) add(enemy ? 'eTDpsA' : 'oTDpsA', dps);
      }
    }
  },
  // Native 0x41e390: the 2×2 quads around a cell (+4 rounding).
  refreshAround(x, y, p) {
    const qx = (x + 4) >> 3,
      qy = (y + 4) >> 3,
      w = this.quadsW(),
      h = this.quadsH();
    for (const [dx, dy] of [[0, 0], [-1, 0], [0, -1], [-1, -1]])
      if (qx + dx >= 0 && qx + dx < w && qy + dy >= 0 && qy + dy < h) this.refreshQuad(qx + dx, qy + dy, p);
  },
  // Native updateReconnaissance 0x41ded0 (every 5 Hz tick, each player): at most four watched
  // quads are re-read per tick; at the end of a pass the watched set is rebuilt from the player's
  // (and allies') entities, a computer player also watching the 3×3 quads around each.
  reconTick(p) {
    const k = this.know(p),
      w = this.quadsW(),
      h = this.quadsH();
    let [x, y] = k.cursor,
      done = 0;
    for (; x < w; x++, y = 0) {
      for (; y < h; y++)
        if (k.quads[qi(x, y)].flags & 4 && this.refreshQuad(x, y, p) && ++done > 3) {
          k.cursor = [x, y];
          return;
        }
    }
    for (const q of k.quads) q.flags &= ~6;
    const watch = Array.from({ length: 8 }, (_, o) => this.relation(o, p) === 2 || !!this.players[p]?.monitoring?.[o]),
      computer = this.aiPlayer(p);
    for (const e of this.live()) {
      if (e.owner > 7 || !watch[e.owner]) continue;
      const ex = Math.round(e.x) >> 3,
        ey = Math.round(e.y) >> 3;
      for (const [dx, dy] of computer ? NEAR9 : [[0, 0]])
        if (ex + dx >= 0 && ey + dy >= 0 && ex + dx < w && ey + dy < h) k.quads[qi(ex + dx, ey + dy)].flags |= 4;
    }
    k.cursor = [0, 0];
  },
  // Native 0x420210: a mine (or the building standing on it) as last seen.
  rememberMine(e, p) {
    const k = this.know(p),
      x = Math.round(e.x),
      y = Math.round(e.y),
      m = k.mines.find(m => m.x === x && m.y === y) ?? (k.mines.push({ x, y, cost: 0 }), k.mines.at(-1));
    Object.assign(m, {
      type: e.type,
      owner: e.owner,
      ore: e.oreType ?? 0,
      rich: e.richness ?? 0,
      tick: this.tickCount,
    });
  },
  // Native 0x41fd60 (battle start): each player knows the mines nearest its Headquarters or
  // Control Center (else its start): mines/players clamped to 2–4 of them, one if only one.
  seedMines() {
    const mines = this.live().filter(e => e.type === MINE || EXTRACTORS.has(e.type) || PROCESSORS.has(e.type)).slice(0, 64),
      alive = this.players.filter(p => !p.defeated).length;
    for (const p of this.players) {
      const hq = this.live().find(e => e.owner === p.id && e.type === (p.faction === 1 ? 36 : 12)),
        ox = hq ? Math.round(hq.x) : p.x,
        oy = hq ? Math.round(hq.y) : p.y,
        best = [];
      for (const m of mines) {
        const d = Math.abs(Math.round(m.y) - oy) + Math.abs(Math.round(m.x) - ox);
        let i = 0;
        while (i < best.length && best[i].d <= d) i++;
        if (i < 4) best.splice(i, 0, { d, m });
        best.length = Math.min(best.length, 4);
      }
      const n = mines.length === 1 ? 1 : Math.max(2, Math.min(4, Math.trunc(mines.length / alive)));
      for (const { m } of best.slice(0, n)) this.rememberMine(m, p.id);
    }
  },
  // Native 0x420960: a new building joins the cluster of its quad, or of the neighbouring quads
  // (merging them into the lowest index), or a new cluster.
  baseAdd(e) {
    const p = e.owner,
      k = this.know(p),
      x = Math.round(e.x),
      y = Math.round(e.y),
      qx = x >> 3,
      qy = y >> 3,
      node = { id: e.id, type: e.type, x, y };
    let ids = [];
    if (k.baseMap[qi(qx, qy)] !== -1) ids = [k.baseMap[qi(qx, qy)]];
    else
      for (let d = 0; d < 8; d++) {
        const nx = qx + DIR_DX[d],
          ny = qy + DIR_DY[d];
        if (nx < 0 || ny < 0 || nx > 31 || ny > 31) continue;
        const b = k.baseMap[qi(nx, ny)];
        if (b !== -1 && !ids.includes(b)) ids.push(b);
      }
    let id;
    if (!ids.length) {
      k.numBases ??= k.bases.length;
      id = 0;
      while (id < k.numBases && this.baseRecord(k, id).nodes.length) id++;
      if (id === k.numBases) k.numBases++;
    } else id = Math.min(...ids);
    const base = this.baseRecord(k, id);
    base.nodes.unshift(node);
    base.sx += x;
    base.sy += y;
    k.baseMap[qi(qx, qy)] = id;
    if (ids.length > 1) {
      for (const other of ids)
        if (other !== id) {
          const o = this.baseRecord(k, other);
          base.nodes.unshift(...o.nodes);
          base.sx += o.sx;
          base.sy += o.sy;
          k.bases[other] = { nodes: [], sx: 0, sy: 0, x: 0, y: 0 };
          k.baseMap = k.baseMap.map(v => (v === other ? id : v));
        }
      while (k.numBases && !this.baseRecord(k, k.numBases - 1).nodes.length) k.numBases--;
    }
    base.x = Math.trunc(base.sx / base.nodes.length) & 0xff;
    base.y = Math.trunc(base.sy / base.nodes.length) & 0xff;
  },
  // Native 0x420ef0: the building leaves its cluster; a quad left without buildings splits the
  // cluster (0x4207a0 relabels the connected quads). As in the original, a split cluster's
  // buildings are not carried over to the new labels (its record is cleared before the move).
  baseRemove(x, y, p) {
    const k = this.know(p),
      qk = qi(x >> 3, y >> 3),
      id = k.baseMap[qk];
    if (id < 0) return;
    const base = this.baseRecord(k, id);
    let inQuad = 0;
    for (const n of [...base.nodes]) {
      if (n.x === x && n.y === y) {
        base.nodes.splice(base.nodes.indexOf(n), 1);
        base.sx -= x;
        base.sy -= y;
      } else if (n.x >> 3 === x >> 3 && n.y >> 3 === y >> 3) inQuad++;
    }
    if (!base.nodes.length) {
      k.bases[id] = { nodes: [], sx: 0, sy: 0, x: 0, y: 0 };
      k.baseMap[qk] = -1;
      if (id === k.numBases - 1) k.numBases--;
      return;
    }
    if (inQuad < 1) {
      k.baseMap[qk] = -1;
      for (let i = 0; i < 1024; i++) if (k.baseMap[i] === id) k.baseMap[i] = -2;
      const last = this.relabelBases(k, id);
      if (last !== id) {
        if (k.numBases <= last) k.numBases = last + 1;
        k.bases[id] = { nodes: [], sx: 0, sy: 0, x: 0, y: 0 };
        this.baseRecord(k, last);
        for (const b of this.clusters(p))
          if (b.nodes.length) {
            b.x = Math.trunc(b.sx / b.nodes.length) & 0xff;
            b.y = Math.trunc(b.sy / b.nodes.length) & 0xff;
          }
        return;
      }
    }
    base.x = Math.trunc(base.sx / base.nodes.length) & 0xff;
    base.y = Math.trunc(base.sy / base.nodes.length) & 0xff;
  },
  // Native 0x4207a0: flood fills the quads marked −2 (columns of rows, 8 directions); the first
  // component keeps `id`, the others take the lowest free cluster indices. Returns the last label.
  relabelBases(k, id) {
    let next = -1,
      label = id;
    for (let qy = 0; qy < 32; qy++)
      for (let qx = 0; qx < 32; qx++) {
        if (k.baseMap[qi(qx, qy)] !== -2) continue;
        if (next === -1) {
          next = 0;
          label = id;
        } else {
          while ((k.bases[next]?.nodes.length ?? 0) || next === id) next++;
          label = next++;
        }
        k.baseMap[qi(qx, qy)] = label;
        const queue = [[qx, qy]];
        while (queue.length) {
          const [cx, cy] = queue.shift();
          for (let d = 0; d < 8; d++) {
            const nx = cx + DIR_DX[d],
              ny = cy + DIR_DY[d];
            if (nx < 0 || ny < 0 || nx > 31 || ny > 31 || k.baseMap[qi(nx, ny)] !== -2) continue;
            k.baseMap[qi(nx, ny)] = label;
            queue.push([nx, ny]);
          }
        }
      }
    return label;
  },
  // Credit statistics (0x42f430 category 6 income, 2 upkeep; minute samples shifted every 300
  // slow ticks by 0x42f5e0).
  creditIn(p, amount) {
    if (p < 8) this.know(p).stats.in[4] += amount;
  },
  creditOut(p, amount) {
    if (p < 8) this.know(p).stats.out[4] += amount;
  },
  statsTick() {
    if (++this.statsClock < 300) return;
    this.statsClock = 0;
    for (const k of this.knowledge ?? [])
      if (k) for (const s of [k.stats.in, k.stats.out]) s.splice(0, 5, s[1], s[2], s[3], s[4], 0);
  },
  // 0x42f660: average income per minute over the last four minutes.
  income(p) {
    const s = this.know(p).stats.in;
    return Math.trunc((s[0] + s[1] + s[2] + s[3]) / 4);
  },
  // 0x42f690: average income minus upkeep.
  netIncome(p) {
    const { in: i, out: o } = this.know(p).stats;
    return Math.trunc((i[0] + i[1] + i[2] + i[3] - o[0] - o[1] - o[2] - o[3]) / 4);
  },
  // 0x42f6f0: last minute's net.
  lastNet(p) {
    const { in: i, out: o } = this.know(p).stats;
    return i[3] - o[3];
  },
  // Player statistics category 5 (0x422480): living entities of a type (Camouflaged Raider as
  // Raider).
  // Pseudo-types 0x34 ground units, 0x35 aircraft, 0x36 buildings, 0x37 everything (0x421bd0).
  typeCount(type, p) {
    let n = 0;
    for (const e of this.entities) {
      if (e.hp <= 0 || e.owner !== p || e.type >= 0x34) continue;
      const kind = this.type(e).kind,
        match =
          type === 0x37 ||
          (type === 0x36 && kind === 1) ||
          (type === 0x34 && kind !== 1 && this.type(e).ground !== false) ||
          (type === 0x35 && kind !== 1 && this.type(e).ground === false) ||
          (e.type === 51 ? 26 : e.type) === type;
      if (match) n++;
    }
    return n;
  },
  // Land mines per quad (player +0xd726).
  landMines(p, qx, qy) {
    let n = 0;
    for (const m of this.mines ?? []) if (m.owner === p && m.x >> 3 === qx && m.y >> 3 === qy) n++;
    return n;
  },
  // Engine bookkeeping each 15 Hz tick: buildings join/leave clusters, units entering a new quad
  // refresh it for their owner (0x4cc1xx), deaths refresh the 2×2 quads around them (0x403c50).
  knowledgeTick() {
    this.statsClock ??= 0;
    if (!this.knowledgeReady) {
      this.knowledgeReady = true;
      for (const p of this.players) this.know(p.id);
      this.seedMines();
    }
    for (const e of this.entities) {
      if (e.owner > 7) continue;
      const alive = e.hp > 0 && !e.carriedBy,
        x = Math.round(e.x),
        y = Math.round(e.y);
      if (BUILDINGS.has(e.type) && this.type(e).kind === 1) {
        if (alive && !e.inBase) {
          e.inBase = { x, y, owner: e.owner };
          this.baseAdd(e);
        } else if (!alive && e.inBase) {
          this.baseRemove(e.inBase.x, e.inBase.y, e.inBase.owner);
          e.inBase = null;
        }
      }
      if (!alive) {
        if (e.lastQuad !== undefined) {
          e.lastQuad = undefined;
          this.refreshAround(x, y, e.owner);
        }
        continue;
      }
      const quad = qi(x >> 3, y >> 3);
      if (e.lastQuad !== quad) {
        const first = e.lastQuad === undefined;
        e.lastQuad = quad;
        if (!first) this.refreshQuad(x >> 3, y >> 3, e.owner);
      }
    }
  },
};
