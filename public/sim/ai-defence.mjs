// Computer opponent modules 6 (defence, 0x479760) and 7 (auxiliary defence, 0x479950).
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { qi, TOWERS } from './ai-knowledge.mjs';
import { DIR_DX, DIR_DY } from './movement.mjs';

const TURRET_INCOME = [1500, 2250, 3000],
  TOWER_SPACING = [8, 6, 4],
  MINE_INCOME = [2500, 4000, 0],
  ABOMINABLE_PERIOD = [240, 120, 60],
  TROOP_SHARE = [0.25, 0.4000000059604645, 0.6000000238418579],
  // Cells counted near the base → weight of a quad for idle units (0x55dc48, by count >> 2).
  QUAD_WEIGHT = [5, 4, 3, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  // Defence research tiers (0x55db6c).
  TIERS = [
    [16, 18, 19, 20, 21, 22, 23, 24, 24],
    [96, 98, 98, 99, 100, 101, 102, 103, 104],
  ],
  // Garrison mixes by enemy composition (0x55dc8c types, 0x55dcf8 counts), humans then robots.
  MIX_TYPES = [
    9, 10, 7, 7, 9, 4, 7, 3, 4, 9, 10, 3, 7, 9, 4, 7, 4, 3, 10, 4, 9, 4, 10, 3, 4, 10, 3, 34, 35, 33,
    30, 34, 28, 29, 30, 28, 34, 33, 27, 28, 30, 34, 28, 30, 29, 33, 28, 27, 28, 33, 27, 28, 33, 27,
  ],
  MIX_COUNTS = [
    3, 1, 1, 3, 1, 1, 3, 1, 1, 3, 2, 1, 2, 2, 2, 3, 3, 1, 3, 2, 1, 3, 3, 1, 3, 2, 1, 2, 1, 1, 2, 2,
    1, 2, 2, 1, 3, 3, 1, 2, 1, 1, 2, 1, 1, 3, 2, 1, 3, 3, 1, 3, 2, 1,
  ],
  // Unit types that need research, and what the garrison takes instead (0x47dc70).
  FALLBACK = {
    3: [18, 2, true], 4: [20, 3], 5: [19, 3], 6: [22, 5], 7: [24, 6], 9: [21, 8, true], 10: [23, 4],
    27: [98, 26, true], 28: [99, 27], 29: [101, 27], 30: [103, 29], 33: [100, 28, true], 34: [102, 29],
    35: [104, 34],
  },
  // Land mine cross (0x55dbec): humans one cell plus right/down/diagonal, robots a plus sign.
  MINE_CELLS = [
    [[0, 0], [0, 0], [1, 0], [0, 1], [1, 1]],
    [[0, 0], [0, -1], [1, 0], [0, 1], [-1, 0]],
  ];
const WORKERS = new Set([0, 1, 25, 31]);

export const aiDefence = {
  // ---- module 6 -------------------------------------------------------------------------------
  aiDefence() {
    const P = this.P(),
      mod = P.mods[6];
    if (mod.state === 1) {
      if (P.agLev > 1) {
        Object.assign(mod, { state: 0xd, period: 1, prior: 0xf, intelTipo: 0xc, pesq: 0 });
        const diff = this.aiState.difficulty;
        P.d.def = {
          turrets: Array.from({ length: diff + 1 }, () => ({ tick: 0, st: 1, req: 0 })),
          mines: Array.from({ length: diff }, () => ({ tick: 0, st: 1, req: 0, req2: 0 })),
          troops: [{ tick: 0, st: 0 }, { tick: 0, st: 0 }],
          x: 0, y: 0, underAttack: 0, abominable: 1,
          sums: { g: 0, a: 0, dg: 0, da: 0, towers: 0 },
        };
      } else mod.state = 0;
      return;
    }
    if (mod.state !== 0xd) return;
    this.baseArea(4);
    this.enemySums();
    this.huntAbominables();
    this.turrets();
    this.mineFields();
    this.troops();
    this.defenceResearch();
    if (P.mods[7].state === 0xd) {
      this.garrison();
      this.idleUnits();
    }
  },
  // Native 0x479de0: distance (cells, up to `max`) from own buildings and worked mines, with
  // per quad: reached cells, cells further than 2, and enemy Abominables/Camouflaged Raiders.
  baseArea(max) {
    const p = this.aiCur,
      w = this.map.width,
      h = this.map.height,
      dist = new Int16Array(w * h).fill(-1),
      quads = Array.from({ length: 1024 }, () => [0, 0, 0]),
      queue = [];
    for (const e of this.live()) {
      if ((e.type === 50 || e.type === 51) && !this.isFriend(p, e)) quads[qi(Math.round(e.x) >> 3, Math.round(e.y) >> 3)][2]++;
      if (e.owner !== p || this.type(e).kind !== 1 || TOWERS.has(e.type) || e.type === 24) continue;
      for (const c of this.cells(e.type, e.x, e.y, true))
        if (this.inMap(c.x, c.y)) {
          dist[c.y * w + c.x] = 0;
          queue.push([c.x, c.y]);
        }
    }
    if (P_minesNeutral(this, p))
      for (const m of this.P().d.mines ?? []) {
        if (this.buildingAt(m.x, m.y)?.owner !== 8) continue;
        for (let x = Math.max(1, m.x - 1); x <= Math.min(w - 2, m.x + 1); x++)
          for (let y = Math.max(1, m.y - 1); y <= Math.min(h - 2, m.y + 1); y++)
            if (dist[y * w + x] === -1 && !this.rough(x, y)) {
              dist[y * w + x] = 0;
              queue.push([x, y]);
            }
      }
    for (let i = 0; i < queue.length; i++) {
      const [x, y] = queue[i],
        d = dist[y * w + x] + 1;
      if (max < d) break;
      for (let k = 0; k < 8; k++) {
        const nx = x + DIR_DX[k],
          ny = y + DIR_DY[k];
        if (!this.inMap(nx, ny) || dist[ny * w + nx] !== -1 || this.rough(nx, ny)) continue;
        dist[ny * w + nx] = d;
        queue.push([nx, ny]);
      }
    }
    for (let x = 0; x < w; x++)
      for (let y = 0; y < h; y++) {
        const v = dist[y * w + x];
        if (v === -1) continue;
        const q = quads[qi(x >> 3, y >> 3)];
        q[0]++;
        if (v > 2) q[1]++;
      }
    this.aiArea = { dist, quads };
  },
  areaDist(x, y) {
    return this.inMap(x, y) ? this.aiArea.dist[y * this.map.width + x] : -1;
  },
  // 0x47a390.
  enemySums() {
    const s = this.P().d.def.sums,
      k = this.know(this.aiCur);
    Object.assign(s, { g: 0, a: 0, dg: 0, da: 0, towers: 0 });
    for (let qx = 0; qx < this.quadsW(); qx++)
      for (let qy = 0; qy < this.quadsH(); qy++) {
        const q = k.quads[qi(qx, qy)];
        s.g += q.eGround;
        s.a += q.eAir;
        s.dg += q.eDpsG;
        s.da += q.eDpsA;
        s.towers += q.nET;
      }
  },
  // 0x47a520: towers fire at Abominables/Camouflaged Raiders massing near the base (any of them
  // now and then, three or more otherwise).
  huntAbominables() {
    const d = this.P().d.def,
      p = this.aiCur;
    let most = 0,
      at = null;
    for (let qx = 0; qx < this.quadsW(); qx++)
      for (let qy = 0; qy < this.quadsH(); qy++) {
        const q = this.aiArea.quads[qi(qx, qy)];
        if (q[0] && most < q[2]) {
          most = q[2];
          at = [qx, qy];
        }
      }
    let need = 3;
    if (--d.abominable < 1) {
      const t = ABOMINABLE_PERIOD[this.aiState.difficulty];
      d.abominable = this.rand(t) + t;
      need = 1;
    }
    if (!at || most < need) return;
    const tower = this.race(p) ? 42 : 18;
    for (const e of this.live()) {
      if (e.type !== 50 && e.type !== 51) continue;
      if (Math.round(e.x) >> 3 !== at[0] || Math.round(e.y) >> 3 !== at[1] || this.isFriend(p, e)) continue;
      const shooter = this.list(tower).map(id => this.ent(id)).find(t => t && !this.isConstructionSite(t) && this.inRange(t, e, this.attackRange(t)));
      if (shooter) return this.aiOrder(shooter, 3, Math.round(e.x), Math.round(e.y), e.id);
    }
  },
  // 0x47a7d0: towers on the base's edge (3–4 cells out), one request per turret slot.
  turrets() {
    const p = this.aiCur,
      robot = this.race(p);
    if (robot ? !this.researched(p, 87) && !this.researched(p, 88) : !this.researched(p, 7)) return;
    const d = this.P().d.def,
      now = this.now();
    d.turrets.forEach((w, k) => {
      if (w.st === 1) {
        if (w.tick > now || this.income(p) < TURRET_INCOME[k]) return;
        let best = -1,
          site = null;
        for (let qx = 0; qx < this.quadsW(); qx++)
          for (let qy = 0; qy < this.quadsH(); qy++) {
            let quadScore = null;
            for (let x = qx * 8; x < qx * 8 + 8; x++)
              for (let y = qy * 8; y < qy * 8 + 8; y++) {
                const v = this.areaDist(x, y);
                if (v < 3 || v > 4) continue;
                quadScore ??= this.turretQuad(qx, qy);
                const c = this.turretCell(x, y);
                if (best < c.score + quadScore) {
                  best = c.score + quadScore;
                  site = { x, y, type: c.type };
                }
              }
          }
        if (site) {
          w.req = this.reqCreate(p, 6, { num: 4, tipo: site.type, x: site.x, y: site.y, state: 1, kind: 1 });
          w.st = 2;
        } else w.tick = now + 600;
      } else if (w.st === 2) {
        const r = this.req(w.req);
        if (!r || (r.status > 1 && r.status < 5)) {
          if (r) this.reqRemove(p, 6, w.req);
          Object.assign(w, { req: 0, st: 1, tick: now - Math.trunc(this.credits() / 0x28) + 900 });
        }
      }
    });
  },
  // 0x47abc0: quads exposed to the enemy and short of own defence, weighted by the rings around.
  turretQuad(qx, qy) {
    const k = this.know(this.aiCur),
      val = q => q.nB * 0x50 - q.oDpsA - q.oDpsG + (q.lost >> 3) + q.eDpsA + q.eDpsG;
    let v = val(k.quads[qi(qx, qy)]) * 6 + 1000;
    for (const [r, wgt] of [[1, 2], [2, 1]]) {
      let sum = 0;
      for (const [dx, dy] of this.ringOrder(r)) {
        const x = qx + dx,
          y = qy + dy;
        if (x < 0 || y < 0 || x >= this.quadsW() || y >= this.quadsH()) continue;
        sum += val(k.quads[qi(x, y)]);
      }
      v += sum * wgt;
    }
    return v;
  },
  // 0x47ade0: a tower cell (and which tower for robots) facing the enemy, apart from others.
  turretCell(x, y) {
    const p = this.aiCur,
      no = { score: -99999999, type: 18 },
      d = this.P().d.def;
    if (x === 1 || x === this.map.width - 2 || y === 1 || y === this.map.height - 2) return no;
    if ((this.mines ?? []).some(m => m.x === x && m.y === y)) return no;
    if (!this.siteClear(x, y, 0)) return no;
    for (const w of d.turrets) {
      const r = w.req && this.req(w.req);
      if (r && Math.abs(x - r.x) + Math.abs(y - r.y) < 0x10) return no;
    }
    let score = this.areaDist(x, y) === 3 ? 0x96 : 0;
    for (let o = 0; o < this.players.length; o++)
      if (this.know(p).seen[o] && this.relation(o, p) !== 2 && !this.players[o].defeated)
        score += (0x100 - Math.abs(x - this.players[o].x)) * 2 + (0x100 - Math.abs(y - this.players[o].y)) * 2;
    let spacing = this.baseIncomplete() ? 8 : TOWER_SPACING[this.aiState.difficulty];
    const robot = this.race(p);
    if (robot) spacing++;
    const spread = type => {
      let sum = 0,
        n = 0;
      for (const id of this.list(type)) {
        const t = this.ent(id);
        if (!t) continue;
        const dd = Math.max(Math.abs(Math.round(t.x) - x), Math.abs(Math.round(t.y) - y));
        if (dd < 0x11) {
          if (dd < spacing) return null;
          sum += dd;
          n++;
        }
      }
      return n ? Math.trunc((sum * 10) / n) : 0;
    };
    if (!robot) {
      const s = spread(18);
      return s === null ? no : { score: score + s, type: 18 };
    }
    const cannons = this.typeCount(42, p),
      aa = this.typeCount(43, p);
    let air = cannons * 3 < aa ? -99999999 : d.sums.a - aa * 0x50,
      ground = d.sums.g - (cannons + d.sums.towers * 8) * 100;
    const sg = spread(42);
    if (sg === null) ground = -99999999;
    else ground += sg;
    if (!this.researched(p, 88)) air = -99999999;
    else {
      if (aa * 3 < cannons) ground = -99999999;
      const sa = spread(43);
      if (sa === null) air = -99999999;
      else air += sa;
    }
    return ground < air ? { score: score + air, type: 43 } : { score: score + ground, type: 42 };
  },
  // 0x47b450: the core base is not complete yet (towers stay further apart).
  baseIncomplete() {
    const p = this.aiCur,
      has = t => this.list(t).length > 0,
      open = id => this.researched(p, id) || this.researchable(p, id);
    if (!this.race(p))
      return !(has(15) && has(13) && has(14) && (!open(3) || has(21)) && (!open(13) || has(23)));
    return !(has(44) && has(37) && (!open(83) || has(46)) && (!open(93) || has(48)));
  },
  // 0x47b560: Builders lay mines (Morphers freeze devices) in exposed quads near the base.
  mineFields() {
    const p = this.aiCur,
      robot = this.race(p);
    if (!this.researched(p, robot ? 107 : 28)) return;
    const d = this.P().d.def,
      now = this.now();
    d.mines.forEach((w, k) => {
      if (w.st === 1) {
        if (w.tick > now) return;
        if (this.mineCount(p) >= 100 || this.income(p) < MINE_INCOME[k]) return;
        let best = -1,
          at = null;
        for (let qx = 0; qx < this.quadsW(); qx++)
          for (let qy = 0; qy < this.quadsH(); qy++) {
            const q = this.aiArea.quads[qi(qx, qy)];
            if (!q[1] || q[0] >= 0x28) continue;
            const v = this.mineQuad(qx, qy);
            if (best < v) {
              best = v;
              at = [qx, qy];
            }
          }
        const cell = at && best > -1 && this.mineCell(at[0], at[1]);
        if (cell) {
          const worker = robot ? 25 : 0;
          w.req = this.reqCreate(p, 6, { num: 3, tipo: worker, x: cell.x, y: cell.y, kind: 4 });
          w.req2 = this.reqCreate(p, 6, { num: 3, credits: this.mineCost(worker), kind: 0 });
          w.st = 2;
          return;
        }
        w.tick = now + 900;
      } else if (w.st === 2) {
        const a = this.req(w.req),
          b = this.req(w.req2);
        if (!a || !b || a.status === 3 || a.status === 4 || b.status === 3 || b.status === 4) {
          this.dropMineWork(w, now + 600);
        } else if (a.status === 2 && b.status === 2 && b.credits <= this.credits()) {
          this.aiOrder(this.ent(a.obj), robot ? 0x5c : 0x1e, a.x, a.y);
          w.st = 4;
        }
      } else if (w.st === 4) {
        const a = this.req(w.req),
          e = this.ent(a?.obj);
        if (a?.status !== 2 || !['layMine', 'freezeDevices'].includes(e?.order?.kind))
          this.dropMineWork(w, now - Math.trunc(this.credits() / 0x19) + 0x5dc);
      }
    });
  },
  dropMineWork(w, tick) {
    const p = this.aiCur;
    if (w.req && this.req(w.req)) this.reqRemove(p, 6, w.req);
    if (w.req2 && this.req(w.req2)) this.reqRemove(p, 6, w.req2);
    Object.assign(w, { req: 0, req2: 0, st: 1, tick });
  },
  mineCost(worker) {
    const d = this.types.get(worker).ability?.data ?? [0, 0];
    return worker === 0 ? d[0] | (d[1] << 8) : 0;
  },
  // 0x47bba0: a quad without enemies, toward the enemy bases, not mined yet.
  mineQuad(qx, qy) {
    const p = this.aiCur,
      k = this.know(p);
    for (const w of this.P().d.def.mines) {
      const r = w.req && this.req(w.req);
      if (r && r.x >> 3 === qx && r.y >> 3 === qy) return -99999999;
    }
    const q = k.quads[qi(qx, qy)];
    if (q.nET || q.nEU) return -99999999;
    let sum = 0,
      n = 0;
    for (let o = 0; o < this.players.length; o++) {
      if (this.relation(p, o) !== 0 || !k.seen[o] || this.players[o].defeated) continue;
      for (const b of this.know(o).bases)
        if (b.nodes.length) {
          sum += Math.abs(qy - (b.y >> 3)) + Math.abs(qx - (b.x >> 3));
          n++;
        }
    }
    const avg = n ? Math.trunc(sum / n) : 0x30;
    return this.rand(0x28) + (this.aiArea.quads[qi(qx, qy)][1] + (0x40 - avg) * 4) * 10 + (this.landMines(p, qx, qy) * -16 - q.nOT) * 5;
  },
  // 0x47be80 / 0x47bf60: a random cell of the quad where the mine pattern fits.
  mineCell(qx, qy) {
    const cells = [],
      pattern = MINE_CELLS[this.race(this.aiCur)];
    for (let x = qx * 8; x < qx * 8 + 8; x++)
      for (let y = qy * 8; y < qy * 8 + 8; y++)
        if (
          pattern.every(([dx, dy]) => {
            const cx = x + dx,
              cy = y + dy;
            return cx >= 1 && cy >= 1 && cx <= this.map.width - 2 && cy <= this.map.height - 2 && !this.rough(cx, cy) &&
              this.areaDist(cx, cy) >= 4 && !this.blocked(cx, cy) && !(this.mines ?? []).some(m => m.x === cx && m.y === cy) &&
              !this.buildingAt(cx, cy);
          })
        )
          cells.push({ x, y });
    return cells.length ? cells[this.rand(cells.length)] : null;
  },
  // 0x47c080: an attack on the base gathers idle combat units in two waves.
  troops() {
    const P = this.P(),
      p = this.aiCur,
      d = P.d.def,
      k = this.know(p),
      mod = P.mods[6],
      now = this.now(),
      w = this.quadsW(),
      h = this.quadsH();
    if (!d.underAttack) {
      let most = 0,
        at = null;
      for (let qx = 0; qx < w; qx++)
        for (let qy = 0; qy < h; qy++) {
          if (k.baseMap[qi(qx, qy)] === -1) continue;
          const s = this.areaStats(qx, qy);
          if (most < s.eAir + s.eGround) {
            most = s.eAir + s.eGround;
            at = [qx, qy];
          }
        }
      if (most) {
        Object.assign(d, { underAttack: 1, x: at[0], y: at[1] });
        d.troops = [{ st: 1, tick: now }, { st: 0, tick: now }];
      }
      return;
    }
    let g = 0,
      a = 0,
      base = false;
    for (let qx = Math.max(0, d.x - 1); qx <= Math.min(w - 1, d.x + 1); qx++)
      for (let qy = Math.max(0, d.y - 1); qy <= Math.min(h - 1, d.y + 1); qy++) {
        const q = k.quads[qi(qx, qy)];
        g += q.eGround;
        a += q.eAir;
        if (k.baseMap[qi(qx, qy)] !== -1) base = true;
      }
    if ((g || a) && base) {
      for (let i = 0; i < 2; i++) {
        const t = d.troops[i];
        if (t.tick > now) continue;
        if (t.st === 0) {
          if (i === 0 || d.troops[0].st === 3) t.st = 1;
        } else if (t.st === 1) {
          if (!this.sendTroops(i, g, a)) t.tick = now + 300;
          else {
            t.st = 2;
            mod.prior = 100;
          }
        } else if (t.st === 2) {
          if (this.troopsArrived(i)) {
            t.st = 3;
            mod.prior = 0xf;
          }
        } else if (t.st === 3 && !this.troopsFight(i)) {
          if (i === 0) {
            for (const id of [...mod.list]) {
              const r = this.req(id);
              if (r.kind === 5 && r.num === 2) this.reqResort(p, 6, id, 1);
            }
            d.troops[0] = { ...d.troops[1] };
          }
          d.troops[1].st = 0;
        }
      }
      return;
    }
    for (const id of [...mod.list]) if (this.req(id).kind === 5) this.reqRemove(p, 6, id);
    d.underAttack = 0;
    mod.prior = 0xf;
  },
  // 0x47c620: the nearest idle combat units, until their HP reaches a share of the attackers'.
  sendTroops(i, g, a) {
    const P = this.P(),
      p = this.aiCur,
      d = P.d.def,
      t = d.troops[i];
    let best = -2000000000;
    t.x = d.x * 8 + 4;
    t.y = d.y * 8 + 4;
    for (let qx = Math.max(0, d.x - 2); qx <= Math.min(this.quadsW() - 1, d.x + 2); qx++)
      for (let qy = Math.max(0, d.y - 2); qy <= Math.min(this.quadsH() - 1, d.y + 2); qy++) {
        const v = this.quadValue(qx, qy);
        if (best < v) {
          best = v;
          t.x = qx * 8 + 4;
          t.y = qy * 8 + 4;
        }
      }
    const mask = (g > 0 ? 1 : 0) | (a > 0 ? 2 : 0),
      units = [];
    for (const e of this.live()) {
      if (e.owner !== p || this.type(e).kind !== 0 || e.hologram || WORKERS.has(e.type) || e.order) continue;
      if (this.moving(e)) continue;
      const alloc = this.mark(e.id).alloc;
      if (alloc && (alloc >= 0x8000 || this.req(alloc)?.nMod !== 9)) continue;
      if (!((this.weaponMask(e, 0) | this.weaponMask(e, 1)) & mask)) continue;
      let dist = Math.abs(Math.round(e.y) - t.y) + Math.abs(Math.round(e.x) - t.x);
      if (this.airborne(e)) dist >>= 1;
      let j = units.length;
      while (j > 0 && units[j - 1].dist > dist) j--;
      units.splice(j, 0, { e, dist });
    }
    const need = Math.trunc(Math.fround(g + a) * TROOP_SHARE[this.aiState.difficulty]);
    let hp = 0,
      n = 0;
    for (const { e } of units) {
      if (hp >= need) break;
      this.reqCreate(p, 6, { num: i + 1, transp: [e.id], x: t.x, y: t.y, kind: 5, flag: 1 });
      hp += e.hp;
      n++;
    }
    return n;
  },
  // 0x47cbf0: every unit of the wave has been obtained (or given up).
  troopsArrived(i) {
    let done = true;
    for (const id of [...this.mod(6).list]) {
      const r = this.req(id);
      if (r.kind !== 5 || r.num !== i + 1) continue;
      if (r.status === 0 || r.status === 1) done = false;
      else if (r.status === 3 || r.status === 4) this.reqRemove(this.aiCur, 6, id);
    }
    return done;
  },
  // 0x47ccb0: the wave attack-moves to the strongest enemy quad near the attack.
  troopsFight(i) {
    const P = this.P(),
      d = P.d.def,
      k = this.know(this.aiCur),
      t = d.troops[i];
    let most = 0,
      x = t.x,
      y = t.y;
    for (let qx = Math.max(0, d.x - 1); qx <= Math.min(this.quadsW() - 1, d.x + 1); qx++)
      for (let qy = Math.max(0, d.y - 1); qy <= Math.min(this.quadsH() - 1, d.y + 1); qy++) {
        const q = k.quads[qi(qx, qy)];
        if (most < q.eAir + q.eGround) {
          most = q.eAir + q.eGround;
          x = qx * 8 + 4;
          y = qy * 8 + 4;
        }
      }
    const moved = x !== t.x || y !== t.y;
    t.x = x;
    t.y = y;
    let any = false;
    for (const id of [...this.mod(6).list]) {
      const r = this.req(id);
      if (r.kind !== 5 || r.num !== i + 1) continue;
      if (r.status === 2) {
        any = true;
        if (moved) this.aiOrder(this.ent(r.obj), 3, x, y);
      } else this.reqRemove(this.aiCur, 6, id);
    }
    return any;
  },
  // 0x479b50: defence research tiers to match the strongest enemy's.
  defenceResearch() {
    const p = this.aiCur,
      mod = this.mod(6),
      tier = o => {
        for (let t = 8; t >= 1; t--) if (this.researched(o, TIERS[0][t]) || this.researched(o, TIERS[1][t])) return t;
        return 0;
      },
      mine = tier(p);
    let top = 0;
    for (let o = 0; o < this.players.length; o++)
      if (this.know(p).seen[o] && !this.players[o].defeated && this.relation(p, o) !== 2) top = Math.max(top, tier(o));
    if (top <= mine) {
      mod.pesq = 0;
      mod.pesqPrior = 0;
      return;
    }
    const race = this.race(p);
    let id = TIERS[race][top];
    while (!this.researchInfo?.get(id)?.available && top > 0) id = TIERS[race][--top];
    mod.pesq = id;
    mod.pesqPrior = this.researchPriority(id) + top * 0x1e - mine * 0x1e;
  },

  // ---- module 7 -------------------------------------------------------------------------------
  aiAuxDefence() {
    const P = this.P(),
      p = this.aiCur,
      mod = P.mods[7];
    if (mod.state === 1) {
      if (P.agLev > 1) {
        Object.assign(mod, { state: 0xd, period: 1, prior: 0x1e, intelTipo: 0xc, pesq: 0 });
        P.d.quadTimeOut = Array(2048).fill(0);
      } else mod.state = 0;
      return;
    }
    if (mod.state !== 0xd) return;
    let prior = 0x1e;
    for (const id of [...mod.list]) {
      const r = this.req(id);
      if (r.kind !== 5) continue;
      if (r.status === 0) prior = 100;
      else if (r.status > 1 && r.status < 5) this.reqRemove(p, 7, id);
    }
    mod.prior = prior;
    const t = P.d.quadTimeOut;
    for (let i = 0; i < t.length; i++) if (t[i]) t[i]--;
  },
  // 0x47d8a0 / 0x47daf0: a standing garrison mixed against the enemy's ground/air strength.
  garrison() {
    const p = this.aiCur,
      mod = this.mod(7),
      mix = this.garrisonMix(),
      pending = [0, 0, 0],
      done = [0, 0, 0];
    for (const id of [...mod.list]) {
      const r = this.req(id);
      if (r.kind !== 2) continue;
      const i = mix.types.indexOf(r.tipo);
      if (i < 0) {
        this.reqRemove(p, 7, id);
        continue;
      }
      if (r.status === 0 || r.status === 1) pending[i]++;
      else if (r.status === 2) done[i]++;
      else if (r.status === 3 || r.status === 4) this.reqRemove(p, 7, id);
    }
    if (this.income(p) <= 999 || this.netIncome(p) <= 399 || this.credits() <= 1999) return;
    while (mix.counts.every((c, i) => c <= done[i]) && mix.counts.some(Boolean)) mix.counts.forEach((c, i) => (done[i] -= c));
    mix.counts.forEach((c, i) => {
      for (let n = pending[i] + done[i]; n < c; n++) this.reqCreate(p, 7, { num: 2, tipo: mix.types[i], kind: 2, flag: 1 });
    });
  },
  garrisonMix() {
    const p = this.aiCur,
      stats = this.P().d.recon?.stats ?? [];
    let hpG = 0,
      dmgG = 0,
      hpA = 0,
      dmgA = 0;
    for (let o = 0; o < this.players.length; o++) {
      if (this.relation(o, p) === 2 || !stats[o]) continue;
      hpG += stats[o][2];
      dmgG += stats[o][0];
      hpA += stats[o][3];
      dmgA += stats[o][1];
    }
    let idx = hpA * 4 < hpG ? 0 : hpA <= hpG ? 3 : 6;
    if (dmgG * 2 < dmgA) idx += 2;
    else if (dmgG <= dmgA * 2) idx += 1;
    idx += this.race(p) * 9;
    const types = [],
      counts = [];
    for (let j = 0; j < 3; j++) {
      const t = this.garrisonType(MIX_TYPES[idx * 3 + j]);
      const i = types.indexOf(t);
      if (i >= 0) counts[i] += MIX_COUNTS[idx * 3 + j];
      else {
        types.push(t);
        counts.push(MIX_COUNTS[idx * 3 + j]);
      }
    }
    while (types.length < 3) {
      types.push(-1);
      counts.push(0);
    }
    return { types, counts };
  },
  garrisonType(t) {
    for (let guard = 0; guard < 16; guard++) {
      const f = FALLBACK[t];
      if (!f || this.researched(this.aiCur, f[0])) return t;
      t = f[1];
      if (f[2]) return t;
    }
    return t;
  },
  // 0x47cf40: units handed back by requests return to the base (workers) or take position in
  // the safest well-covered quad near it (others), each quad taken for 10 ticks.
  idleUnits() {
    const P = this.P(),
      p = this.aiCur,
      queue = P.d.queue ?? [],
      k = this.know(p),
      t = P.d.quadTimeOut;
    P.d.queue = [];
    for (const id of queue) {
      const e = this.ent(id);
      if (!e || e.owner !== p) continue;
      for (const rid of [...this.mod(7).list]) {
        const r = this.req(rid);
        if (r.kind === 5 && r.transp[0] === id) {
          this.reqRemove(p, 7, rid);
          break;
        }
      }
      const mask = this.weaponMask(e, 0) | this.weaponMask(e, 1),
        ex = Math.round(e.x),
        ey = Math.round(e.y),
        free = !this.mark(id).alloc,
        ground = !this.airborne(e);
      if (WORKERS.has(e.type)) {
        let best = 0x7fffffff,
          bx = 0,
          by = 0;
        for (const b of k.bases)
          if (b.nodes.length) {
            const dd = Math.abs(ex - b.x) + Math.abs(ey - b.y);
            if (dd < best) {
              best = dd;
              bx = b.x;
              by = b.y;
            }
          }
        if (best < 0x7fffffff && best > 8) {
          const x = this.rand(9) - 4 + bx,
            y = this.rand(9) - 4 + by;
          if (free && ground && best > 0x17) this.reqCreate(p, 7, { num: 1, transp: [id], x, y, kind: 5, flag: 1 });
          else this.aiMove(id, x, y);
        }
        continue;
      }
      let best = 0x7fffffff,
        bx = 0,
        by = 0;
      for (let qx = 0; qx < this.quadsW(); qx++)
        for (let qy = 0; qy < this.quadsH(); qy++) {
          const q = k.quads[qi(qx, qy)],
            deep = this.aiArea.quads[qi(qx, qy)][1],
            dd = Math.abs(qy - (ey >> 3)) + Math.abs(qx - (ex >> 3));
          if (ground ? !(free || dd < 4) || q.eDpsG : q.eDpsA) continue;
          const wgt = QUAD_WEIGHT[deep >> 2] ?? 1;
          if (mask & 1 && deep && !t[qi(qx, qy) * 2] && wgt * q.oDpsG + dd < best) {
            best = wgt * q.oDpsG + dd;
            bx = qx;
            by = qy;
          }
          if (mask & 2 && deep && !t[qi(qx, qy) * 2 + 1] && wgt * q.oDpsA + dd < best) {
            best = wgt * q.oDpsA + dd;
            bx = qx;
            by = qy;
          }
        }
      if (best === 0x7fffffff || (bx === ex >> 3 && by === ey >> 3)) continue;
      let pick = this.rand(this.aiArea.quads[qi(bx, by)][0]),
        x = bx * 8,
        y = by * 8;
      find: for (let cx = bx * 8; cx < bx * 8 + 8; cx++)
        for (let cy = by * 8; cy < by * 8 + 8; cy++)
          if (this.areaDist(cx, cy) !== -1) {
            x = cx;
            y = cy;
            if (!pick--) break find;
          }
      if (free && ground && Math.abs(y - ey) + Math.abs(x - ex) > 0x17)
        this.reqCreate(p, 7, { num: 1, transp: [id], x, y, kind: 5, flag: 1 });
      else this.aiMove(id, x, y, false, true);
      if (mask & 1) t[qi(bx, by) * 2] = 10;
      if (mask & 2) t[qi(bx, by) * 2 + 1] = 10;
    }
  },
};

function P_minesNeutral(sim) {
  return sim.P().mods[4].state !== 0;
}
