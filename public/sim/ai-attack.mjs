// Computer opponent module 9: attack (native 0x466a50–0x470390). Attack positions are enemy
// building clusters (split to 16×16 cells) and known enemy mines; each "strategy" is scored on
// them and the best is run: 0 an assault of two unit types, 1 an ICBM, 2 ICBM then assault,
// 3 two assaults on one player, 4 an assault behind a Lock Buildings mission, 5 a flag raid.
// A separate state machine sends Choppers (Chaos) to burn enemy minefields.
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { qi } from './ai-knowledge.mjs';
import { oreValue, oreValue60 } from './ai-modules.mjs';

const ATTACK_TYPES = [
  [7, 10, 6, 9, 4, 5, 3, 2, 8],
  [35, 30, 34, 29, 33, 28, 27, 26, 32],
];
// Army cap, weak-assault share and retry delay live in ai-tuning.mjs (this.tune()).
const NEAR9X = [0, 1, 1, 1, 0, -1, -1, -1, 0],
  NEAR9Y = [-1, -1, 0, 1, 1, 1, 0, -1, 0],
  KERNEL5 = [1, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1, 2, 3, 2, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 1],
  STEP_X = [0, 1, 1, 1, 0, -1, -1, -1],
  STEP_Y = [-1, -1, 0, 1, 1, 1, 0, -1];
// Combination tables (0x55d500 ICBM+assault, 0x55d5c4 two assaults, 0x55d688 lock+assault):
// row = first plan's state, column = second's; −1 aborts.
const COMBO = {
  2: [0, 0, -1, -1, -1, 5, 6, 0, 1, -1, -1, -1, 5, 6, -1, -1, 2, 2, -1, 5, 6, -1, -1, 2, 3, -1, 5, 6, -1, -1, -1, 4, 4, 4, 4, 0, 1, 2, 3, 4, 5, 6, 0, 1, 2, 3, 4, 5, 6],
  3: [0, 0, -1, -1, -1, 0, 0, 0, 1, -1, -1, -1, 1, 1, -1, -1, 2, 2, -1, 2, 2, -1, -1, 2, 3, -1, 3, 3, -1, -1, -1, -1, 4, 4, 4, 0, 1, 2, 3, 4, 5, 5, 0, 1, 2, 3, 4, 5, 6],
  4: [0, 0, -1, -1, -1, 5, 6, 0, 1, -1, -1, -1, 5, 6, -1, -1, 2, 2, -1, 5, 6, -1, -1, 2, 3, -1, 5, 6, -1, -1, -1, 4, 4, 4, 4, 0, 1, 2, 3, 4, 5, 6, 0, 1, 2, 3, 4, 5, 6],
};
const newPlan = () => ({
  pos: null, entry: null, reqs: [], trans: [], mask: null, typeA: 0, typeB: 0, stage: { x: 0, y: 0 },
  target: { x: 0, y: 0 }, movingA: 0, movingB: 0, reinforced: 0, mult: 0, countA: 0, countB: 0,
  defenders: 0, state: 0,
});
const copyPlan = p => structuredClone(p);

export const aiAttack = {
  aiAttack() {
    const P = this.P(),
      mod = P.mods[9];
    if (mod.state === 1) {
      if (P.agLev > 3) {
        Object.assign(mod, { state: 0xf, period: 1, prior: 0x3c, intelTipo: 0xc, pesq: 0 });
        P.d.attack = {
          state: 1, freeze: 0, pos: [], curPos: 0, curStrat: 0, bestStrat: -1, bestNota: 0,
          plans: [newPlan(), newPlan(), newPlan(), newPlan()],
          plFactor: Array(8).fill(0),
          strike: { st: 5, freeze: this.now(), req: 0, move: 0, x: 0, y: 0 },
          icbm: { x: 0, y: 0, missile: 0, state: 0 },
          lock: { tick: 0, state: 0 },
        };
      } else mod.state = 0;
      return;
    }
    if (mod.state !== 0xf) return;
    this.strikeTick();
    this.attackTick();
  },

  // ---- 0x467b90 ---------------------------------------------------------------------------------
  attackTick() {
    const d = this.P().d.attack,
      now = this.now();
    if (d.freeze > now) return;
    switch (d.state) {
      case 1:
        if ((this.income(this.aiCur) > 0x9c3 || this.freeMines() < 1) && this.attackPositions()) {
          d.state = 2;
          d.curPos = 0;
        } else d.freeze = now + 600;
        return;
      case 2:
        this.entries(d.pos[d.curPos], null);
        if (++d.curPos >= d.pos.length) Object.assign(d, { state: 3, curStrat: 0, bestStrat: -1, bestNota: 0 });
        return;
      case 3: {
        let tried = 0;
        while (d.curStrat <= 5 && tried < 1) {
          if (this.strategyReady(d.curStrat)) {
            const scratch = [newPlan(), newPlan(), newPlan(), newPlan()],
              v = this.evaluate(scratch, true);
            if (v > 1000 && d.bestNota < v) {
              d.bestNota = v;
              d.bestStrat = d.curStrat;
              d.plans = scratch;
            }
            tried++;
          }
          d.curStrat++;
        }
        if (d.curStrat > 5) {
          if (d.bestStrat !== -1) {
            d.curStrat = d.bestStrat;
            d.state = 4;
            this.runStrategy(0);
          } else {
            d.freeze = now + 600;
            d.state = 1;
          }
        }
        return;
      }
      case 4: {
        const r = this.runStrategy(3);
        if (r === 1) {
          if (!this.prunePositions()) {
            this.runStrategy(4);
            d.freeze = now + 600;
            d.state = 1;
          }
          if (this.evaluate(d.plans, false) < 0xfa) {
            this.runStrategy(4);
            d.state = 1;
            return;
          }
          this.runStrategy(1);
        } else if (r === 3) this.runStrategy(2);
        else if (r === 5 || r === 6) {
          this.runStrategy(4);
          d.state = 1;
          d.freeze = this.tune().retry + now;
        }
      }
    }
  },
  // 0x475590: free mines known.
  freeMines() {
    return this.know(this.aiCur).mines.filter(m => m.owner === 8).length;
  },
  // 0x469110.
  strategyReady(s) {
    const p = this.aiCur,
      hq = this.ent(this.list(12)[0]),
      diff = this.aiState.difficulty;
    switch (s) {
      case 0:
        return true;
      // The charge's fraction (low 16 bits) is masked off.
      case 1:
        return this.researched(p, 26) && !!hq && ((hq.icbmCharge ?? 0) & ~0xffff) > 0x5f0000;
      case 2:
        return diff > 0 && this.researched(p, 26) && !!hq && ((hq.icbmCharge ?? 0) & ~0xffff) > 0x500000;
      case 3:
        return diff === 2 && this.credits() > 30000 && this.netIncome(p) > 500;
      case 4:
        return diff > 0 && this.researched(p, this.race(p) ? 83 : 3);
    }
    return false;
  },
  // 0x469e90.
  runStrategy(mode) {
    const d = this.P().d.attack,
      [a, b] = d.plans;
    switch (d.curStrat) {
      case 0:
        return this.assault(a, mode);
      case 1:
        return this.icbmRun(mode);
      case 2:
        return this.combo(2, mode, m => this.icbmRun(m), m => this.assault(b, m));
      case 3: {
        const r1 = this.assault(a, mode),
          r2 = this.assault(b, mode),
          v = COMBO[3][r1 * 7 + r2];
        if (v !== -1) return v;
        this.assault(a, 4);
        this.assault(b, 4);
        return 6;
      }
      case 4:
        return this.combo(4, mode, m => this.lockRun(m), m => this.assault(a, m));
      case 5:
        return this.flagRun(mode);
    }
    return 6;
  },
  // 0x469f40 / 0x46a100: a first operation (ICBM, lock) then the assault.
  combo(kind, mode, first, assault) {
    if (mode === 2) {
      first(2);
      return 4;
    }
    const r1 = first(mode);
    let r2 = assault(mode);
    if ((r1 === 6 || r1 === 5) && r2 === 3) r2 = assault(2);
    const v = COMBO[kind][r1 * 7 + r2];
    if (v !== -1) return v;
    first(4);
    assault(4);
    return 6;
  },

  // ---- positions (0x467fa0, 0x4685a0, 0x468890, 0x468ff0) ------------------------------------------
  attackPositions() {
    const d = this.P().d.attack,
      p = this.aiCur,
      k = this.know(p);
    d.pos = [];
    for (let o = 0; o < this.players.length; o++) {
      if (this.relation(p, o) !== 0 || !k.seen[o] || this.players[o].defeated) continue;
      this.clusters(o).forEach(b => this.splitCluster(b.nodes, 0, 0, this.map.width, this.map.height));
    }
    for (const m of k.mines) {
      if (m.type === 0xff) continue;
      const s = this.areaStats(m.x >> 3, m.y >> 3);
      if (s.nEB || s.nET || !s.nEU || d.pos.length >= 0x20) continue;
      d.pos.push(this.position(m.x, m.y, 0));
    }
    if (!d.pos.length)
      for (const e of this.live()) {
        if (!this.isEnemy(p, e) || d.pos.length >= 0x20) continue;
        this.refreshAround(Math.round(e.x), Math.round(e.y), p);
        d.pos.push(this.position(Math.round(e.x), Math.round(e.y), 0));
      }
    return d.pos.length;
  },
  position(x, y, n) {
    return {
      xMin: Math.max(1, x - 8), xMax: Math.min(this.map.width - 2, x + 8),
      yMin: Math.max(1, y - 8), yMax: Math.min(this.map.height - 2, y + 8),
      x, y, numConstr: n, entryG: 0, entryA: 0,
    };
  },
  // 0x4685a0: buildings of a cluster within the box; larger than 16 cells, the box splits.
  splitCluster(nodes, x0, y0, x1, y1) {
    const d = this.P().d.attack;
    const inside = nodes.filter(n => n.x >= x0 && n.x <= x1 && n.y >= y0 && n.y <= y1);
    if (!inside.length || d.pos.length === 0x20) return;
    let xMin = x1,
      xMax = x0,
      yMin = y1,
      yMax = y0,
      sx = 0,
      sy = 0;
    for (const n of inside) {
      xMin = Math.min(xMin, n.x);
      xMax = Math.max(xMax, n.x);
      yMin = Math.min(yMin, n.y);
      yMax = Math.max(yMax, n.y);
      sx += n.x;
      sy += n.y;
    }
    if (xMax - xMin < 0x10 && yMax - yMin < 0x10) {
      d.pos.push({
        xMin, xMax, yMin, yMax,
        x: Math.trunc(sx / inside.length), y: Math.trunc(sy / inside.length),
        numConstr: inside.length, entryG: 0, entryA: 0,
      });
      return;
    }
    if (xMax - xMin < yMax - yMin) {
      const mid = (yMax + yMin) >> 1;
      this.splitCluster(inside, xMin, yMin, xMax, mid);
      this.splitCluster(inside, xMin, mid + 1, xMax, yMax);
    } else {
      const mid = (xMax + xMin) >> 1;
      this.splitCluster(inside, xMin, yMin, mid, yMax);
      this.splitCluster(inside, mid + 1, yMin, xMax, yMax);
    }
  },
  // 0x468ff0: positions whose surroundings hold nothing of the enemy any more are dropped.
  prunePositions() {
    const d = this.P().d.attack;
    d.pos = d.pos.filter(pos => {
      const s = this.areaStats(pos.x >> 3, pos.y >> 3);
      return s.nEB + s.nET + s.nEU !== 0;
    });
    return d.pos.length;
  },
  // Native 0x468890: quads within 3 rings of the target where aircraft (no anti-air around) and
  // ground units (no ground fire, and on the target's ground region) can gather, close enough
  // to the base by the safest quad path (0x468c40).
  entries(pos, out) {
    const k = this.know(this.aiCur),
      list = [];
    // Ground entries need a quad reached in full within 32 steps of the target (0x4ca1a0 mode 5).
    this.pathSearch(null, 5, 0, 0, -0x20, pos.x, pos.y);
    for (let r = 0; r <= 3; r++)
      for (const [dx, dy] of this.ringOrder(r)) {
        const qx = (pos.x >> 3) + dx,
          qy = (pos.y >> 3) + dy,
          w = this.quadsW(),
          h = this.quadsH();
        if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue;
        let air = true,
          ground = true;
        for (let i = 0; i < 9; i++) {
          const x = qx + NEAR9X[i],
            y = qy + NEAR9Y[i];
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          const q = k.quads[qi(x, y)];
          air &&= !q.eDpsA && !!q.tick;
          ground &&= !q.eDpsG && !!q.tick;
        }
        const c = k.quads[qi(qx, qy)],
          a = air ? 2 : !c.eDpsA && c.tick ? 1 : 0;
        if (!a) continue;
        const g = !this.quadReached(qx, qy) ? 0 : ground ? 2 : !c.eDpsG && c.tick ? 1 : 0;
        if (list.length < 0x30) list.push({ qx, qy, air: a, ground: g });
      }
    const cost = this.safeRoute(this.P().mainX, this.P().mainY, 100);
    for (const e of list)
      if ((cost.get(qi(e.qx, e.qy)) ?? 0xffff) > 100) e.air = e.ground = 0;
    const kept = list.filter(e => e.air || e.ground);
    pos.entryG = kept.filter(e => e.ground).length;
    pos.entryA = kept.filter(e => e.air).length;
    if (out) out.push(...kept);
    return kept.length;
  },
  // 0x468c40: quad costs from the base, each step costing the kernel-weighted enemy fire.
  safeRoute(x, y, limit) {
    const k = this.know(this.aiCur),
      w = this.quadsW(),
      h = this.quadsH(),
      cost = new Map([[qi(x >> 3, y >> 3), 0]]),
      open = [[x >> 3, y >> 3]];
    while (open.length) {
      const [cx, cy] = open.shift(),
        base = cost.get(qi(cx, cy));
      if (limit < base) break;
      for (let d = 0; d < 8; d++) {
        const nx = cx + STEP_X[d],
          ny = cy + STEP_Y[d];
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || cost.has(qi(nx, ny))) continue;
        let sum = 0,
          n = 0;
        for (let i = 0; i < 25; i++) {
          const qx = nx - 2 + (i % 5),
            qy = ny - 2 + Math.floor(i / 5);
          if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue;
          const q = k.quads[qi(qx, qy)];
          sum += (q.eDpsG + q.eDpsA) * KERNEL5[i];
          n++;
        }
        const c = Math.min(0xfffe, (n ? Math.trunc(sum / n) : 0) + 1 + base);
        cost.set(qi(nx, ny), c);
        let i = open.length;
        while (i > 0 && c < cost.get(qi(...open[i - 1]))) i--;
        open.splice(i, 0, [nx, ny]);
      }
    }
    return cost;
  },

  // ---- evaluation (0x4692d0) -----------------------------------------------------------------------
  evaluate(plans, choose) {
    const d = this.P().d.attack,
      p = this.aiCur;
    this.playerFactors();
    const best = { v: 0 };
    switch (d.curStrat) {
      case 0:
        for (const pos of d.pos) this.scoreAssault(pos, plans[0], best, choose);
        break;
      case 1:
        for (const m of this.know(p).mines) {
          if (m.type === 0xff) continue;
          const b = this.buildingAt(m.x, m.y);
          if (b && this.relation(b.owner, p) === 0) this.scoreIcbm(m, plans[0], best, choose);
        }
        break;
      case 2:
        for (const pos of d.pos) {
          if (choose) {
            plans[2] = copyPlan(plans[0]);
            plans[3] = copyPlan(plans[1]);
          }
          const v = this.scoreAssault(pos, plans[3], null, choose);
          if (v > 0xf9) {
            const w = this.scoreIcbmTowers(pos, plans[2], choose);
            if (w > 0x9c4 && best.v < v + w) {
              best.v = v + w;
              plans[0] = copyPlan(plans[2]);
              plans[1] = copyPlan(plans[3]);
            }
          }
        }
        break;
      case 3:
        best.v = this.scoreDouble(plans, choose);
        break;
      case 4:
        for (const pos of d.pos) {
          if (!choose) {
            plans[2] = copyPlan(plans[0]);
            plans[3] = copyPlan(plans[1]);
          }
          const v = this.scoreAssault(pos, plans[2], null, choose);
          if (v > 0xf9) {
            const w = this.scoreLock(pos, plans[3], plans[2], choose);
            if ((w > 2000 || !choose) && best.v < w + v) {
              best.v = w + v;
              plans[0] = copyPlan(plans[2]);
              plans[1] = copyPlan(plans[3]);
            }
          }
        }
        break;
    }
    return best.v + this.rand(100);
  },
  // 0x46ca60: how much each enemy is worth attacking (mines held, who hit us last, humans).
  playerFactors() {
    const p = this.aiCur,
      d = this.P().d.attack,
      per = Array(8).fill(0);
    let total = 0,
      owned = 0;
    for (const m of this.know(p).mines)
      if (m.owner !== 8) {
        const v = oreValue(m.rich, m.ore);
        total += v;
        per[m.owner] += v;
        owned++;
      }
    for (let o = 0; o < this.players.length; o++) {
      if (this.relation(o, p) !== 0) {
        d.plFactor[o] = 0;
        continue;
      }
      let v = total > 0 ? Math.trunc((Math.abs(per[p] - per[o]) * owned * 2000) / total) : 0;
      if (this.players[p].lastKiller === o) v += 1000;
      if (!this.aiPlayer(o)) v += 1000;
      let rel = 0;
      for (let i = 0; i < this.players.length; i++) {
        const r = this.relation(i, o);
        if (r === 1) rel++;
        else if (r === 2) rel += 2;
      }
      d.plFactor[o] = Math.min(1.5, Math.fround((v + rel * 500) * 8.333333333333333e-5 + 1));
    }
  },
  // Native 0x46a240: the best pair of unit types (and how many) against a position, scored by the
  // battle estimate, the mines there, the distance from the base, losses already taken there,
  // enemy buildings to take and defenders to beat, and how much each enemy there is worth.
  scoreAssault(pos, plan, best, choose) {
    const p = this.aiCur,
      stats = this.areaStats(pos.x >> 3, pos.y >> 3),
      ground = t => this.types.get(t).ground !== false,
      open = t => (ground(t) ? pos.entryG : pos.entryA);
    let A, B, mult, estimate;
    if (!choose) {
      A = plan.typeA;
      B = plan.typeB;
      mult = plan.mult;
      if (plan.countA && !open(A)) return 0;
      if (plan.countB && !open(B)) return 0;
      estimate = this.battle(A, plan.countA, B, plan.countB, stats, 0);
    } else {
      const race = this.race(p),
        list = ATTACK_TYPES[race];
      estimate = -1e10;
      mult = 1;
      A = B = race ? 26 : 2;
      const credits = Math.trunc((this.credits() + this.netIncome(p) * 10) / 2),
        [lo, hi] = this.tune().assault,
        budget = credits < lo ? lo : credits > hi ? hi : credits;
      for (let i = 0; i < 9; i++) {
        const a = list[i];
        if (!this.unlocked(p, a) || !open(a)) continue;
        for (let j = 0; j < 9; j++) {
          const b = list[j];
          if (!this.unlocked(p, b) || !open(b)) continue;
          for (let k = i !== j ? 3 : 1; k > 0; k--) {
            const n = Math.trunc(budget / (this.types.get(a).cost * k + this.types.get(b).cost)),
              ca = this.freeOf(a) + n * k,
              cb = a !== b ? n + this.freeOf(b) : n,
              v = this.battle(a, ca, b, cb, stats, 0);
            if (estimate < v) {
              estimate = v;
              A = a;
              B = b;
              mult = k;
            }
          }
        }
      }
    }
    let mines = 0;
    for (const m of this.know(p).mines)
      if (this.inRange({ x: pos.x, y: pos.y }, m, 0xc)) mines += oreValue60(m.rich, m.ore) * (m.type === 17 || m.type === 41 ? 0.75 : 1);
    const P = this.P(),
      dist = Math.min(250, Math.abs(P.mainX - pos.x) + Math.abs(P.mainY - pos.y));
    let base = Math.min(100, Math.trunc(mines)) * 30 + (250 - dist) * 6 + 500 - Math.trunc(Math.min(stats.lost, 20000) / 40) +
      Math.min(stats.nEB, 20) * 50 + (20 - Math.min(stats.nET + stats.nEU, 20)) * 200;
    let factor = 1;
    for (let o = 0; o < this.players.length; o++)
      if (this.relation(o, p) === 0 && stats.owners & (1 << o)) factor *= P.d.attack.plFactor[o];
    const x = Math.min(150, Math.max(30, estimate + 75));
    let score = Math.trunc(x * 0.006666666666666667 * base * factor);
    if (!open(A) || !open(B)) score = 0;
    if (!best || best.v < score) {
      if (choose)
        Object.assign(plan, newPlan(), { typeA: A, typeB: B, mult, countA: 0, countB: 0, defenders: stats.nET + stats.nEU });
      plan.pos = { ...pos };
      if (best) best.v = score;
    }
    return score;
  },
  // 0x464cb0: units of a type not working for any request.
  freeOf(type) {
    return this.list(type).filter(id => !this.mark(id).alloc).length;
  },
  // 0x46cdf0: damage per unit of a type against ground and air (with its research).
  typeDamage(t) {
    const p = this.aiCur,
      r = id => this.researched(p, id),
      v = id => this.researchInfo?.get(id)?.value ?? 256;
    switch (t) {
      case 0:
      case 1:
      case 8: {
        const x = r(56) ? (v(56) * 5) >> 8 : 5;
        return [x, x];
      }
      case 2: {
        const x = r(56) ? (v(56) * 0xc) >> 8 : 0xc;
        return [x, x];
      }
      case 3: {
        let x = r(57) ? (v(57) * 0x14) >> 8 : 0x14;
        if (r(37)) x += 5;
        return [x, x];
      }
      case 4: {
        let x = r(63) ? (v(63) * 0x32) >> 8 : 0x32;
        if (r(39)) x += 0x32;
        return [0, x];
      }
      case 5:
        return [r(38) ? 0x2d : 0x23, 0];
      case 6:
        return [r(57) ? ((v(57) * 0x19) << 1) >> 8 : 0x32, 0];
      case 7: {
        let x = r(58) ? (v(58) * 0x5a) >> 8 : 0x5a;
        if (r(45)) x += 10;
        return [x, 0];
      }
      case 9: {
        const air = r(56) ? (v(56) * 0xf) >> 8 : 0xf;
        let g = air;
        if (r(41)) g = (r(63) ? (v(63) * 0x19) >> 8 : 0x19) + air;
        if (r(40)) g += 0xf;
        return [g, air];
      }
      case 10: {
        const g = r(63) ? (v(63) << 4) >> 8 : 0x10;
        let a = g;
        if (r(43)) a = r(63) ? (v(63) * 0x37) >> 8 : 0x37;
        return [g, a];
      }
      case 11: {
        const x = r(36) ? 100 : 0x46;
        return [x, x];
      }
      case 25:
      case 31:
      case 32: {
        const x = r(131) ? (v(131) * 5) >> 8 : 5;
        return [x, x];
      }
      case 26: {
        const x = r(131) ? (v(131) * 0x12) >> 8 : 0x12;
        return [x, x];
      }
      case 27: {
        const a = r(131) ? (v(131) * 0x16) >> 8 : 0x16;
        return [r(113) ? a + 5 : a, a];
      }
      case 28: {
        let x = r(115) ? 0x96 : 0x41;
        if (r(114)) x += 0xf;
        return [0, x];
      }
      case 29: {
        let x = r(133) ? (v(133) * 0x3c) >> 8 : 0x3c;
        if (r(117)) x += 0x14;
        return [x, 0];
      }
      case 30: {
        let x = r(132) ? (v(132) * 0x5a) >> 8 : 0x5a;
        if (r(119)) x += 0xf;
        return [x, 0];
      }
      case 33: {
        const a = r(132) ? (v(132) * 0x3c) >> 8 : 0x3c;
        return [r(116) ? 0x14 : 0, a];
      }
      case 34:
        return [r(118) ? 0x60 : 0x40, 0];
      case 35:
        return [r(120) ? ((v(120) * 0x2d) << 1) >> 8 : 0x5a, 0];
      case 50:
        return [0x3c, 0x3c];
    }
    return [0, 0];
  },
  // 0x46ccf0: hit points of a unit type with Extra Plating / Force Field (carriers ¾).
  typeHp(t) {
    const type = this.types.get(t);
    let hp = type.hp;
    if (t === 6 && this.researched(this.aiCur, 42)) return hp + ((type.ability?.data?.[0] ?? 0) >> 1);
    if (t === 8 || t === 32) hp = (hp * 3) >> 2;
    if ((t === 33 || t === 34 || t === 35) && this.researched(this.aiCur, 136)) return hp + (type.ability?.max >> 1);
    return hp;
  },
  // Range of a unit type with its research (0x46d4f0 / 0x470390).
  typeRange(t) {
    const p = this.aiCur,
      r = id => (this.researched(p, id) ? (this.researchInfo?.get(id)?.value ?? 0) : 0);
    let range = this.types.get(t).attackRange;
    if (t === 4 || t === 10) range += r(60) + r(61);
    else if (t === 18) range += r(46);
    else if (t === 30 || t === 33) range += r(141);
    else if (t === 42 || t === 43) range += r(124);
    return range & 0xff;
  },
  // Native 0x46d4f0: battle estimate of `ca` units of A and `cb` of B against an area's defence;
  // positive means a win. `local` ignores the enemy elsewhere (tower range only).
  battle(A, ca, B, cb, s, local) {
    const p = this.aiCur;
    let dmgG = 0,
      dmgA = 0,
      hpAir = 0,
      hpGround = 0,
      hpAll = 0,
      towerRange = 0xf;
    if (!local) {
      towerRange = this.types.get(18).attackRange;
      for (let o = 0; o < this.players.length; o++) {
        if (!(s.owners & (1 << o)) || this.relation(o, p) !== 0) continue;
        const t = (this.types.get(18).attackRange + (this.researched(o, 46) ? this.researchInfo?.get(46)?.value ?? 0 : 0)) & 0xff,
          c = (this.types.get(42).attackRange + (this.researched(o, 124) ? this.researchInfo?.get(124)?.value ?? 0 : 0)) & 0xff;
        towerRange = Math.max(towerRange, t, c);
        const st = this.P().d.recon?.stats?.[o] ?? Array(12).fill(0);
        dmgA += st[7];
        dmgG += st[6];
        hpAir += st[10];
        hpGround += st[11];
        hpAll += st[3];
      }
    }
    const reach = this.map.width / 16 * 5;
    if (A === B) {
      ca += cb;
      cb = 0;
    }
    const [aG, aA] = this.typeDamage(A).map(x => x * ca),
      [bG, bA] = this.typeDamage(B).map(x => x * cb),
      ownG = bG + aG + 0.001,
      ownA = bA + aA + 0.001;
    let layers = 0;
    const side = (t, n) => {
      if (n <= 0) return 0;
      const hp = this.typeHp(t),
        air = this.types.get(t).ground === false,
        enemyDps = air ? s.eDpsA : s.eDpsG,
        enemyTower = air ? s.eTDpsA : s.eTDpsG,
        elsewhere = air ? dmgA : dmgG;
      let near, far;
      if (towerRange < this.typeRange(t)) {
        near = enemyDps + 0.1 - enemyTower;
        far = Math.max(elsewhere, near);
      } else {
        near = enemyDps + 0.1 - enemyTower * 0.667;
        far = Math.max(enemyTower * 0.333 + elsewhere, near);
      }
      layers |= air ? 2 : 1;
      if (local) far = near;
      return ((far - near) * reach) / far + Math.min(300, (hp * n) / far);
    };
    const lastA = side(A, ca),
      lastB = side(B, cb);
    let enemyHp = layers === 1 ? hpAir : layers === 2 ? hpGround : hpAll;
    if (enemyHp < s.eGround) enemyHp = s.eGround;
    const buildings = s.eBld + s.nEB * 1000;
    if (!aA && !bA && enemyHp > 500) return -1e10;
    let killA = Math.min(300, enemyHp / ownA);
    const killAir = aA ? killA : 0;
    if (!bA) killA = 0;
    if (!aG && !bG && buildings) return -1e10;
    let killG = Math.min(300, buildings / ownG);
    const v1 = (aG ? killG : 0) + killAir;
    if (!bG) killG = 0;
    const v2 = killG + killA;
    let mx = Math.max(v2, v1),
      fa,
      fb;
    if (killG <= killA) {
      fa = !aA ? v1 / (mx + 0.001) : 1;
      if (bA) fb = 1;
    } else {
      fa = !aG ? v1 / (mx + 0.001) : 1;
      if (bG) fb = 1;
    }
    fb ??= v2 / (mx + 0.001);
    if (fb + fa < 0.1) return -1e10;
    const ours = fa * lastA + fb * lastB;
    let r = ours <= mx ? (mx / (ours + 0.001)) * (ours - mx) : (ours / (mx + 0.001)) * (ours - mx);
    if (layers & 1) r -= s.mines * Math.abs(r) * 0.005;
    if (!local) {
      if (A === B) r -= Math.abs(r) * 0.025;
      if (ownA < 1) r -= Math.abs(r) * 0.3;
      if (ownG < 1) r -= Math.abs(r) * 0.5;
    }
    return r;
  },

  // ---- assault execution (0x46aac0) ---------------------------------------------------------------
  assault(plan, mode) {
    const p = this.aiCur;
    switch (mode) {
      case 0:
        this.requestArmy(plan);
        plan.state = 0;
        return 0;
      case 1:
        if (plan.state !== 1) return plan.state;
        if (this.chooseEntry(plan)) {
          this.requestTransports(plan);
          return (plan.state = 2);
        }
        return (plan.state = 6);
      case 2:
        if (plan.state !== 3) return plan.state;
        plan.stage = { x: plan.entry.qx * 8 + 4, y: plan.entry.qy * 8 + 4 };
        plan.target = { ...plan.stage };
        plan.movingA = plan.movingB = 1;
        return (plan.state = 4);
      case 3:
        return this.assaultTick(plan);
      case 4:
        for (const id of [...plan.trans, ...plan.reqs]) if (this.req(id)) this.reqRemove(p, 9, id);
        plan.trans = [];
        plan.reqs = [];
        plan.countA = plan.countB = 0;
        if (plan.state !== 5) plan.state = 6;
        return plan.state;
    }
    return 6;
  },
  assaultTick(plan) {
    const p = this.aiCur,
      diff = this.aiState.difficulty,
      { armyCap, weak } = this.tune();
    if (plan.state === 0) {
      const total = plan.countA + plan.countB;
      let ready = 0;
      for (const id of plan.reqs) {
        const r = this.req(id);
        if (r?.status === 2) ready++;
        else if (r && (r.status === 3 || r.status === 4)) {
          r.status = 6;
          r.timeOut = 5;
        }
      }
      if (ready < total - plan.mult - 1) return 0;
      const least = Math.min(diff * 4, Math.trunc(this.credits() / 25000));
      if (total < least + 4) {
        this.requestArmy(plan);
        return plan.state;
      }
      const stats = this.areaStats(plan.pos.x >> 3, plan.pos.y >> 3);
      let e = this.battle(plan.typeA, plan.countA, plan.typeB, plan.countB, stats, 0) + 75;
      e = e < 0 ? 0 : Math.min(e, 150);
      const army = this.types.get(plan.typeA).cost * plan.countA + this.types.get(plan.typeB).cost * plan.countB;
      if (!plan.reinforced && army < armyCap && e * 0.006666666666666667 <= weak) {
        const cap = Math.min(0x20, plan.defenders * 3);
        if (plan.mult + 1 + total < cap && (this.lastNet(p) > 499 || this.credits() >= armyCap)) {
          this.requestArmy(plan);
          return plan.state;
        }
      }
      if (!plan.reinforced) {
        this.reinforce(plan);
        plan.reinforced = 1;
        return plan.state;
      }
      if (ready === total) plan.state = 1;
    } else if (plan.state === 2) {
      let done = 0;
      for (const id of plan.trans) {
        const s = this.req(id)?.status;
        if (s > 1 && s < 5) done++;
      }
      if (done < plan.trans.length) return 2;
      for (const id of plan.trans) if (this.req(id)) this.reqRemove(p, 9, id);
      plan.trans = [];
      plan.state = 3;
      const ex = plan.entry.qx * 8 + 4,
        ey = plan.entry.qy * 8 + 4;
      plan.reqs = plan.reqs.filter(id => {
        const r = this.req(id);
        if (r?.status !== 2 || this.reach(this.ent(r.obj), ex, ey, -1)) return true;
        if (r.tipo === plan.typeA) plan.countA--;
        else plan.countB--;
        this.reqRemove(p, 9, id);
        return false;
      });
    } else if (plan.state === 4) {
      plan.state = this.fight(plan);
      if (plan.state === 5 || plan.state === 6) {
        for (const id of plan.reqs) if (this.req(id)) this.reqRemove(p, 9, id);
        plan.reqs = [];
        plan.countA = plan.countB = 0;
      }
    }
    return plan.state;
  },
  // 0x46b160: mult (+1 when both types are the same) units of A and one of B.
  requestArmy(plan) {
    const p = this.aiCur,
      same = plan.typeA === plan.typeB ? 1 : 0;
    for (let i = 0; i < plan.mult + same; i++) plan.reqs.push(this.reqCreate(p, 9, { num: 1, tipo: plan.typeA, kind: 4, flag: 1 }));
    plan.countA += plan.mult + same;
    if (plan.typeB !== plan.typeA) {
      plan.reqs.push(this.reqCreate(p, 9, { num: 1, tipo: plan.typeB, kind: 4, flag: 1 }));
      plan.countB++;
    }
  },
  // 0x46b280: half the idle units of each type join, up to 32 units and the army cap.
  reinforce(plan) {
    const p = this.aiCur,
      total = plan.countA + plan.countB,
      halfA = this.freeOf(plan.typeA) >> 1,
      halfB = plan.typeA === plan.typeB ? 0 : this.freeOf(plan.typeB) >> 1,
      cap = this.tune().armyCap;
    let a = 0,
      b = 0;
    do {
      const na = Math.min(plan.mult + a, halfA),
        nb = Math.min(b + 1, halfB);
      if (nb + na + total > 0x20 || this.types.get(plan.typeB).cost * (nb + plan.countB) + this.types.get(plan.typeA).cost * (plan.countA + na) > cap) break;
      a = na;
      b = nb;
    } while (a < halfA || b < halfB);
    for (let i = 0; i < a; i++) plan.reqs.push(this.reqCreate(p, 9, { num: 1, tipo: plan.typeA, kind: 4, flag: 1 }));
    plan.countA += a;
    for (let i = 0; i < b; i++) plan.reqs.push(this.reqCreate(p, 9, { num: 1, tipo: plan.typeB, kind: 4, flag: 1 }));
    plan.countB += b;
  },
  // 0x46b4c0: the gathering quad, near the target and the army, entered by both layers.
  chooseEntry(plan) {
    const ok = [];
    this.entries(plan.pos, ok);
    // The quads the entry search reached (movement object +0x700) bound the advance.
    plan.mask = [...this.pf().quads];
    const ground = [plan.typeA, plan.typeB].some(t => this.types.get(t).ground !== false),
      air = [plan.typeA, plan.typeB].some(t => this.types.get(t).ground === false);
    // Unusable entries are replaced by the last one, which is checked next.
    for (let i = 0; i < ok.length; i++)
      if ((ground && !ok[i].ground) || (air && !ok[i].air)) ok[i--] = ok.at(-1), ok.pop();
    if (!ok.length) return false;
    let n = 0,
      sx = 0,
      sy = 0;
    for (const id of plan.reqs) {
      const r = this.req(id),
        e = r?.status === 2 && this.ent(r.obj);
      if (!e) continue;
      n++;
      sx += Math.round(e.x);
      sy += Math.round(e.y);
    }
    if (!n) return false;
    let best = -999999999;
    for (const e of ok) {
      const cx = e.qx * 8 + 4,
        cy = e.qy * 8 + 4,
        d = Math.max(Math.abs(plan.pos.y - cy), Math.abs(plan.pos.x - cx)),
        v = this.rand(10) + ((e.ground + e.air) * 5 + d * 2 - Math.abs(Math.trunc(sy / n) - cy) - Math.abs(Math.trunc(sx / n) - cx)) * 5;
      if (best < v) {
        best = v;
        plan.entry = e;
      }
    }
    return true;
  },
  // 0x46b7a0: ground units in carrier loads, aircraft in sixes, each group sent to the entry.
  requestTransports(plan) {
    const p = this.aiCur,
      carrier = this.race(p) ? 32 : 8,
      cap = this.types.get(carrier).ability.data[0] + (this.types.get(carrier).ability.data[1] << 8) +
        (this.researched(p, 32) ? this.researchInfo?.get(32)?.value ?? 0 : 0),
      used = new Set(),
      at = { x: plan.entry.qx * 8 + 4, y: plan.entry.qy * 8 + 4 };
    plan.trans = [];
    for (;;) {
      const g = [],
        a = [];
      let weight = 0,
        lead = null;
      for (const id of plan.reqs) {
        if (used.has(id)) continue;
        const r = this.req(id),
          e = r?.status === 2 && this.ent(r.obj);
        if (!e) continue;
        if (this.airborne(e)) {
          if (a.length < 6) {
            used.add(id);
            a.push(id);
          }
          continue;
        }
        lead ??= this.cell(e);
        const w = this.type(e).kind === 0 ? this.type(e).weight ?? 0 : 3000;
        if (w + weight <= cap && g.length < 6 && this.inRange(this.cell(e), lead, 2)) {
          used.add(id);
          g.push(id);
          weight += w;
        }
      }
      if (g.length) plan.trans.push(this.reqCreate(p, 9, { num: 1, transp: g, kind: 6, state: 1, ...at }));
      if (a.length) plan.trans.push(this.reqCreate(p, 9, { num: 1, transp: a, kind: 6, state: 1, ...at }));
      if (!g.length && !a.length) break;
    }
  },
  // Native 0x46bb30: one tick of the fight at the target quad. Each type attacks while it can
  // win locally (or falls back to the gathering point), then the army advances quad by quad
  // (0x46c570); reaching the target with three quarters of both types wins (5).
  fight(plan) {
    const p = this.aiCur,
      inQuad = e => Math.round(e.x) >> 3 === plan.target.x >> 3 && Math.round(e.y) >> 3 === plan.target.y >> 3,
      near = e => Math.max(Math.abs(e.x - plan.target.x), Math.abs(e.y - plan.target.y)) <= 6,
      { screen } = this.tune();
    let nA = 0,
      nB = 0,
      idleA = 0,
      idleB = 0,
      atA = 0,
      atB = 0,
      nearA = 0,
      nearB = 0,
      busyA = 0,
      busyB = 0;
    for (const id of plan.reqs) {
      const r = this.req(id),
        e = r?.status === 2 && this.ent(r.obj);
      if (!e) continue;
      const idle = this.planIdle(e);
      if (e.type === plan.typeA) {
        nearA += near(e);
        busyA += !idle;
      } else {
        nearB += near(e);
        busyB += !idle;
      }
      if (e.type === plan.typeA) {
        nA++;
        if (idle) {
          idleA++;
          atA++;
        } else if (inQuad(e)) atA++;
      } else {
        nB++;
        if (idle) idleB++;
        else if (!inQuad(e)) continue;
        atB++;
      }
    }
    if (!nA && !nB) return 6;
    // Trained only (`screen`, 0 natively): of two ground types, the one with less ground damage
    // (Rocket Launchers behind Heavy Tanks) moves in only once that share of the other is near
    // the target or the other has stopped, so the faster one doesn't lead into the towers.
    const [dA, dB] = [plan.typeA, plan.typeB].map(t => this.typeDamage(t)[0]),
      ground = [plan.typeA, plan.typeB].every(t => this.types.get(t).ground !== false),
      holdA = screen > 0 && ground && dA < dB && nB > 0 && busyB > 0 && nearB < screen * nB,
      holdB = screen > 0 && ground && dB < dA && nA > 0 && busyA > 0 && nearA < screen * nA;
    const [gA, aA] = this.typeDamage(plan.typeA).map(v => v * nA),
      [gB, aB] = this.typeDamage(plan.typeB).map(v => v * nB);
    let enemies = false,
      targetA = null,
      targetB = null,
      minA = 0x7fffff,
      minB = 0x7fffff;
    const qx = plan.target.x >> 3,
      qy = plan.target.y >> 3;
    for (const e of this.live()) {
      if (Math.round(e.x) >> 3 !== qx || Math.round(e.y) >> 3 !== qy || !this.isEnemy(p, e)) continue;
      const air = this.airborne(e),
        hitA = air ? aA : gA,
        hitB = air ? aB : gB;
      if (!hitA && !hitB) continue;
      enemies = true;
      if (hitA && e.hp < minA) {
        minA = e.hp;
        targetA = e;
      }
      if (hitB && e.hp < minB) {
        minB = e.hp;
        targetB = e;
      }
    }
    if (enemies) {
      const stats = this.areaStats(qx, qy),
        alone = this.battle(plan.typeA, nA, plan.typeB, 0, stats, 1),
        other = this.battle(plan.typeA, 0, plan.typeB, nB, stats, 1),
        diff = this.aiState.difficulty;
      if (nB < 1 || other <= 0 || alone >= -20 || !diff) {
        if (!plan.movingA) {
          if (!holdA) {
            this.orderType(plan, plan.typeA, 3, plan.target);
            plan.movingA = 1;
          }
        } else if (idleA > 0 && targetA) this.orderType(plan, plan.typeA, 3, this.cell(targetA), true);
      } else if (plan.movingA) {
        this.orderType(plan, plan.typeA, 2, plan.stage);
        plan.movingA = 0;
      }
      if (nA > 0 && alone > 0 && other < -20 && diff) {
        if (plan.movingB) {
          this.orderType(plan, plan.typeB, 2, plan.stage);
          plan.movingB = 0;
        }
        return 4;
      }
      if (!plan.movingB) {
        if (!holdB) {
          this.orderType(plan, plan.typeB, 3, plan.target);
          plan.movingB = 1;
        }
      } else if (idleB > 0 && targetB) this.orderType(plan, plan.typeB, 3, this.cell(targetB), true);
      return 4;
    }
    if (!plan.movingA && nA > 0 && !holdA) {
      this.orderType(plan, plan.typeA, 3, plan.target);
      plan.movingA = 1;
    }
    if (!plan.movingB && nB > 0 && !holdB) {
      this.orderType(plan, plan.typeB, 3, plan.target);
      plan.movingB = 1;
    }
    if ((nA >> 1 <= atA && nB >> 1 <= atB) || plan.typeA === plan.typeB || nA < 1 || nB < 1) {
      plan.stage = { ...plan.target };
      plan.movingA = plan.movingB = 0;
      if (!this.advance(plan, nA, nB, true) && plan.pos.x >> 3 === plan.stage.x >> 3 && plan.pos.y >> 3 === plan.stage.y >> 3) {
        plan.target = { ...plan.stage };
        plan.movingA = plan.movingB = 1;
        if (Math.trunc((nA * 3) / 4) <= atA) return atB < Math.trunc((nB * 3) / 4) ? 4 : 5;
      }
    }
    return 4;
  },
  // 0x46c330 / 0x46c3e0 / 0x46c4c0: orders to the plan's units of a type (idle ones only).
  orderType(plan, type, code, at, idleOnly = false) {
    for (const id of plan.reqs) {
      const r = this.req(id),
        e = r?.status === 2 && r.tipo === type && this.ent(r.obj);
      if (!e || (idleOnly && !this.planIdle(e))) continue;
      this.aiOrder(e, code, at.x, at.y);
    }
  },
  // Native 0x46c570: the next quad toward the target: best estimate there minus distance,
  // contested quads preferred (and reported) over empty ones.
  advance(plan, nA, nB, refresh) {
    const [gA, aA] = this.typeDamage(plan.typeA).map(v => v * nA),
      [gB, aB] = this.typeDamage(plan.typeB).map(v => v * nB),
      g = gA + gB,
      a = aA + aB,
      k = this.know(this.aiCur),
      airOnly = (!nA || this.types.get(plan.typeA).ground === false) && (!nB || this.types.get(plan.typeB).ground === false);
    let mask = plan.mask;
    if (airOnly) {
      mask = Array(1024).fill(0);
      for (let x = Math.max(0, (plan.pos.x >> 3) - 3); x <= Math.min(this.quadsW() - 1, (plan.pos.x >> 3) + 3); x++)
        for (let y = Math.max(0, (plan.pos.y >> 3) - 3); y <= Math.min(this.quadsH() - 1, (plan.pos.y >> 3) + 3); y++) mask[qi(x, y)] = 1;
      plan.mask = mask;
    }
    let fight = -1e10,
      clear = -1e10,
      fq = null,
      cq = null;
    for (let i = 0; i < 8; i++) {
      const qx = (plan.stage.x >> 3) + STEP_X[i],
        qy = (plan.stage.y >> 3) + STEP_Y[i];
      if (qx < 0 || qy < 0 || qx >= this.quadsW() || qy >= this.quadsH() || !mask?.[qi(qx, qy)]) continue;
      const stats = this.areaStats(qx, qy, refresh),
        q = k.quads[qi(qx, qy)];
      let v = this.battle(plan.typeA, nA, plan.typeB, nB, stats, 1) * 400;
      v = Math.min(30000, Math.max(-30000, v));
      const dist = Math.max(Math.abs(qy - (plan.pos.y >> 3)), Math.abs(qx - (plan.pos.x >> 3)));
      if ((!g || (!q.eGround && !q.nEB)) && (!a || !q.eAir)) {
        v -= dist * 75000;
        if (clear < v) {
          clear = v;
          cq = [qx, qy];
        }
      } else {
        v -= dist * 7500;
        if (fight < v) {
          fight = v;
          fq = [qx, qy];
        }
      }
    }
    const pick = fight > -1e10 ? fq : clear > -1e10 ? cq : null;
    if (!pick) {
      plan.target = { x: plan.pos.x, y: plan.pos.y };
      return false;
    }
    plan.target = { x: pick[0] * 8 + 4, y: pick[1] * 8 + 4 };
    return fight > -1e10;
  },

  // ---- strategy 1/2: ICBM (0x46e280, 0x46e760, 0x46ea20) ------------------------------------------
  // Value of the buildings an ICBM at the cell would hit: the blast disc counts what it and the
  // fire would take, the fire disc beyond only the fire (fire damage · ticks).
  icbmDamage(x, y) {
    const t = this.types.get(12).copies,
      fire = t.icbmFire * t.icbmFireTime,
      g = this.slots(),
      w = this.map.width,
      seen = new Set();
    let v = 0;
    for (const [r, most] of [[t.icbmRadius, t.icbmDamage + fire], [t.icbmFireRadius, fire]])
      for (const [dx, dy] of this.discOffsets(r)) {
        const cx = x + dx,
          cy = y + dy;
        if (cx < 1 || cy < 1 || cx > w - 2 || cy > this.map.height - 2) continue;
        const e = this.byId(g[cy * w + cx]);
        if (!e || this.type(e).kind !== 1 || seen.has(e.id)) continue;
        seen.add(e.id);
        v += Math.trunc((this.type(e).cost * Math.min(most, e.hp)) / e.maxHp);
      }
    return v;
  },
  // 0x46e280: the best of the four points around an enemy mining building, scored with the mine
  // (4500 for an extractor, else 3500, ±32 per ore value from 25) and half the damage, up to 1500,
  // scaled by the owner's player factor.
  scoreIcbm(m, plan, best, choose) {
    let top = -1,
      at = null;
    for (const [dx, dy] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) {
      const x = m.x + dx,
        y = m.y + dy;
      if (x < 1 || y < 1 || x > this.map.width - 2 || y > this.map.height - 2) continue;
      const v = this.icbmDamage(x, y);
      if (top < v) {
        top = v;
        at = { x, y };
      }
    }
    const base = (m.type === 16 || m.type === 40 ? 4500 : 3500) + (oreValue(m.rich, m.ore) - 25) * 32,
      score = Math.trunc(this.P().d.attack.plFactor[m.owner] * (Math.min(1500, Math.trunc(top / 2)) + base));
    if (!best || best.v < score) {
      if (choose) Object.assign(plan, newPlan());
      plan.icbm = at;
      if (best) best.v = score;
    }
    return score;
  },
  // 0x46e760: an ICBM on the towers of the 5×5 quads with the strongest tower group.
  scoreIcbmTowers(pos, plan, choose) {
    const k = this.know(this.aiCur);
    let top = -1,
      bq = null;
    for (let qx = Math.max(0, (pos.x >> 3) - 2); qx <= Math.min(this.quadsW() - 1, (pos.x >> 3) + 2); qx++)
      for (let qy = Math.max(0, (pos.y >> 3) - 2); qy <= Math.min(this.quadsH() - 1, (pos.y >> 3) + 2); qy++) {
        const q = k.quads[qi(qx, qy)],
          v = q.nET ? (q.eAir >> 2) + q.eGround : 0;
        if (top < v) {
          top = v;
          bq = [qx, qy];
        }
      }
    if (top === -1) return 0;
    let n = 0,
      sx = 0,
      sy = 0;
    for (const e of this.live())
      if ([18, 42, 43].includes(e.type) && this.isEnemy(this.aiCur, e) && Math.round(e.x) >> 3 === bq[0] && Math.round(e.y) >> 3 === bq[1]) {
        n++;
        sx += Math.round(e.x);
        sy += Math.round(e.y);
      }
    if (!n) return 0;
    if (choose) Object.assign(plan, newPlan());
    plan.icbm = { x: Math.trunc(sx / n), y: Math.trunc(sy / n) };
    return Math.min(10000, Math.trunc((n * top) / 3));
  },
  icbmRun(mode) {
    const d = this.P().d.attack,
      s = d.icbm,
      hq = this.ent(this.list(12)[0]),
      charged = hq && (hq.icbmCharge ?? 0) > 0x63ffff,
      at = d.plans[0].icbm ?? { x: 0, y: 0 },
      launch = () => {
        this.aiOrder(hq, 0x3c, at.x, at.y);
        s.missile = (this.icbms ?? []).find(m => m.hqId === hq.id)?.id ?? 0;
      };
    s.x = at.x;
    s.y = at.y;
    switch (mode) {
      case 0:
        s.state = 0;
        s.missile = 0;
        return 0;
      case 1:
        if (s.state === 1) s.state = 3;
        return s.state;
      case 2:
        if (s.state === 3) {
          if (charged) {
            launch();
            s.state = 4;
          } else s.state = 6;
        }
        return s.state;
      case 3:
        if (s.state === 0) s.state = charged ? 1 : 0;
        else if (s.state === 2 || s.state === 3) {
          if (!charged) s.state = 6;
        } else if (s.state === 4 && !s.missile) {
          if (!hq) s.state = 6;
          else if (!hq.icbmInFlight) {
            if (!charged) s.state = 6;
            else launch();
          }
        }
        return s.state;
      case 4:
        if (s.state !== 5) s.state = 6;
        return s.state;
    }
    return 6;
  },

  // ---- strategy 3: two assaults on one player (0x4696f0) -------------------------------------------
  scoreDouble(plans, choose) {
    const d = this.P().d.attack,
      p = this.aiCur,
      k = this.know(p),
      byPlayer = Array.from({ length: 8 }, () => []);
    d.pos.forEach((pos, i) => {
      const owners = k.quads[qi(pos.x >> 3, pos.y >> 3)].owners;
      for (let o = 0; o < this.players.length; o++)
        if (owners & (1 << o) && this.relation(o, p) === 0) byPlayer[o].push(i);
    });
    const players = byPlayer.map(l => (l.length < 2 ? [] : l));
    const at = i => players.map((l, o) => (l.includes(i) ? o : -1)).filter(o => o >= 0);
    const top = Array.from({ length: 8 }, () => ({ v: [0, 0, 0, 0], pos: [-1, -1, -1, -1], plan: [null, null, null, null] }));
    const keep = (o, slot, v, i, plan) => {
      const t = top[o];
      if (t.v[slot] < v) {
        t.v[slot + 1] = t.v[slot];
        t.pos[slot + 1] = t.pos[slot];
        t.plan[slot + 1] = t.plan[slot];
        t.v[slot] = v;
        t.pos[slot] = i;
        t.plan[slot] = copyPlan(plan);
      } else if (t.v[slot + 1] < v) {
        t.v[slot + 1] = v;
        t.pos[slot + 1] = i;
        t.plan[slot + 1] = copyPlan(plan);
      }
    };
    if (!choose) {
      d.pos.forEach((pos, i) => {
        if (!at(i).length) return;
        plans[2] = copyPlan(plans[0]);
        let v = this.scoreAssault(pos, plans[2], null, false);
        if (v > 0xfa) for (const o of at(i)) keep(o, 0, v, i, plans[2]);
        plans[3] = copyPlan(plans[1]);
        v = this.scoreAssault(pos, plans[3], null, false);
        if (v > 0xfa) for (const o of at(i)) keep(o, 2, v, i, plans[3]);
      });
      let best = 0,
        same = 0;
      top.forEach(t => {
        if (!t.v[0] || !t.v[2]) return;
        if (t.pos[0] === t.pos[2]) {
          if (t.v[1] && best < t.v[1] + t.v[2]) {
            best = t.v[1] + t.v[2];
            plans[0] = t.plan[1];
            plans[1] = t.plan[2];
          }
          if (t.v[3] && best < t.v[0] + t.v[3]) {
            best = t.v[0] + t.v[3];
            plans[0] = t.plan[0];
            plans[1] = t.plan[3];
          }
          if (!t.v[1] && !t.v[3] && same < t.v[2] + t.v[0]) {
            same = t.v[2] + t.v[0];
            plans[2] = t.plan[0];
            plans[3] = t.plan[2];
          }
        } else if (best < t.v[0] + t.v[2]) {
          best = t.v[0] + t.v[2];
          plans[0] = t.plan[0];
          plans[1] = t.plan[2];
        }
      });
      if (best > 0) return best;
      plans[0] = plans[2];
      plans[1] = plans[3];
      return same;
    }
    d.pos.forEach((pos, i) => {
      if (!at(i).length) return;
      const plan = newPlan(),
        v = this.scoreAssault(pos, plan, null, true);
      if (v > 4999) for (const o of at(i)) keep(o, 0, v, i, plan);
    });
    let best = 0;
    top.forEach(t => {
      if (t.v[0] && t.v[1] && best < t.v[0] + t.v[1]) {
        best = t.v[0] + t.v[1];
        plans[0] = t.plan[0];
        plans[1] = t.plan[1];
      }
    });
    return best;
  },

  // ---- strategy 4: Lock Buildings before the assault (0x46ece0, 0x46f170, 0x46f3d0) -------------------
  scoreLock(pos, plan, assault, choose) {
    const p = this.aiCur,
      s = this.areaStats(pos.x >> 3, pos.y >> 3);
    let counter = 0,
      range = this.types.get(18).attackRange;
    for (let o = 0; o < this.players.length; o++) {
      if (!(s.owners & (1 << o)) || this.relation(o, p) !== 0) continue;
      // 0x507e70 counts levels only while the faction's center is active.
      const center = this.intelCenter(o);
      if (center && !center.demolishing && !this.locked(center)) counter = Math.max(counter, this.counterLevel(o));
      range = Math.max(range, this.types.get(18).attackRange + (this.researched(o, 46) ? this.researchInfo?.get(46)?.value ?? 0 : 0),
        this.types.get(42).attackRange + (this.researched(o, 124) ? this.researchInfo?.get(124)?.value ?? 0 : 0));
    }
    const intel = this.intelLevel(p);
    if (intel < counter) return 0;
    const towers = t => (this.types.get(t).ground === false ? s.eTDpsA : s.eTDpsG);
    let v = 0;
    if (this.typeRange(assault.typeA) <= range) v = Math.trunc((towers(assault.typeA) * assault.mult * 2) / (assault.mult + 1));
    if (this.typeRange(assault.typeB) <= range) v += Math.trunc((towers(assault.typeB) * 2) / (assault.mult + 1));
    if (choose) Object.assign(plan, newPlan());
    return Math.min(10000, Math.trunc(((intel - counter + 2) * v) / 2));
  },
  lockRun(mode) {
    const P = this.P(),
      d = P.d.attack,
      l = d.lock,
      mod = P.mods[9];
    switch (mode) {
      case 0:
        l.state = 1;
        return 1;
      case 1:
        if (l.state === 1) l.state = 3;
        return l.state;
      case 2:
        if (l.state === 3) {
          const t = this.lockTarget(d.plans[0]);
          if (!t) return (l.state = 6);
          Object.assign(mod, { intelTipo: this.race(this.aiCur) ? 10 : 4, intelX: t.x, intelY: t.y, intelPl: t.pl, intelSt: 0, intelPrior: 0x6d6 });
          l.tick = this.now();
          l.state = 4;
        }
        return l.state;
      case 3:
        if (l.state === 0) l.state = 1;
        else if (l.state === 2) l.state = 3;
        else if (l.state === 4) {
          if (mod.intelSt === 0 && l.tick + 0x5dc < this.now()) {
            mod.intelTipo = 0xc;
            l.state = 6;
          } else if (mod.intelSt === 1) {
            mod.intelTipo = 0xc;
            l.state = 5;
          } else if (mod.intelSt === 2) {
            mod.intelTipo = 0xc;
            l.state = 6;
          }
        }
        return l.state;
      case 4:
        if (l.state !== 5) l.state = 6;
        mod.intelTipo = 0xc;
        return l.state;
    }
    return 6;
  },
  // 0x46f3d0: walk a private copy of the assault route to its first tower quad,
  // then score lock discs in x-major order. pl is the union of owners, not an id.
  lockTarget(plan) {
    const route = copyPlan(plan),
      k = this.know(this.aiCur),
      disc = this.disc(this.intelInfo?.lockRadius ?? 3),
      targetMask = [plan.typeA, plan.typeB].reduce((mask, id) => {
        const t = this.types.get(id);
        return mask | (t.kind === 1 ? 4 : t.ground === false ? 2 : 1);
      }, 0);
    route.stage = { x: plan.entry.qx * 8 + 4, y: plan.entry.qy * 8 + 4 };
    route.target = { ...route.stage };
    while ((route.target.x >> 3) !== (plan.pos.x >> 3) || (route.target.y >> 3) !== (plan.pos.y >> 3)) {
      this.advance(route, route.countA, route.countB, false);
      if (k.quads[qi(route.target.x >> 3, route.target.y >> 3)].nET) break;
      route.mask[qi(route.stage.x >> 3, route.stage.y >> 3)] = 0;
      route.stage = { ...route.target };
    }
    const x0 = route.target.x & 0xf8,
      y0 = route.target.y & 0xf8;
    let best = 0,
      at = null;
    for (let x = x0; x <= (x0 | 7); x++)
      for (let y = y0; y <= (y0 | 7); y++) {
        const seen = new Set();
        let score = 0,
          pl = 0;
        for (const [dx, dy] of disc) {
          const cx = x + dx,
            cy = y + dy;
          if (cx <= 0 || cy <= 0 || cx > this.map.width - 2 || cy > this.map.height - 2) continue;
          const e = this.entityAt(cx, cy);
          if (!e || this.type(e).kind !== 1 || !this.isEnemy(this.aiCur, e) || seen.has(e.id)) continue;
          seen.add(e.id);
          score += ((this.weaponMask(e, 0) | this.weaponMask(e, 1)) & targetMask) ? 256 : 1;
          pl |= 1 << e.owner;
        }
        if (best < score) {
          best = score;
          at = { x, y, pl };
        }
      }
    return best >= 0x200 ? at : null;
  },
  // Strategy 5 (flag raids, 0x46fbf0) is never ready in the original either (0x469110 has no
  // case for it).
  flagRun() {
    return 6;
  },

  // ---- minefield strike (0x466ba0) ------------------------------------------------------------------
  // A Chopper (Incendiary Missiles) or Chaos (Radioactive Cloud) with full energy flies to the
  // safe side of the enemy's densest minefield, fires, and comes back.
  strikeTick() {
    const P = this.P(),
      p = this.aiCur,
      s = P.d.attack.strike,
      now = this.now(),
      robot = this.race(p);
    if (s.freeze > now) return;
    const drop = () => {
      if (s.req && this.req(s.req)) this.reqRemove(p, 9, s.req);
      s.req = 0;
      s.freeze = now + 900;
      s.st = 6;
    };
    switch (s.st) {
      case 5:
        if (this.researched(p, robot ? 117 : 40)) s.st = 6;
        return;
      case 6:
        if (this.enemyMinefield()) {
          if (!s.req) s.req = this.reqCreate(p, 9, { num: 1, tipo: robot ? 29 : 9, x: P.mainX, y: P.mainY, kind: 4 });
          s.st = 7;
        } else drop();
        return;
      case 7: {
        const r = this.req(s.req);
        if (r?.status !== 2) {
          if (!r || r.status === 3 || r.status === 4) {
            if (r) this.reqRemove(p, 9, s.req);
            s.req = 0;
            s.st = 6;
          }
          return;
        }
        const u = this.ent(r.obj);
        if (!u || this.energy(u) < this.energyMax(u)) return;
        const t = this.minefieldTarget();
        if (!t) return drop();
        s.move = this.reqCreate(p, 9, { num: 1, transp: [s.req], x: t.ax, y: t.ay, kind: 6 });
        s.x = t.x;
        s.y = t.y;
        s.st = 8;
        return;
      }
      case 8: {
        const m = this.req(s.move);
        if (m?.status === 2) {
          this.reqRemove(p, 9, s.move);
          s.move = 0;
          const u = this.ent(this.req(s.req)?.obj);
          if (u) this.aiOrder(u, robot ? 0x4f : 0x3a, s.x, s.y);
          s.st = 9;
        } else if (!m || m.status === 3 || m.status === 4) {
          if (m) this.reqRemove(p, 9, s.move);
          s.move = 0;
          s.st = 7;
        }
        return;
      }
      case 9: {
        const u = this.ent(this.req(s.req)?.obj);
        if (u && this.energy(u) >= this.energyMax(u)) return;
        s.move = this.reqCreate(p, 9, { num: 1, transp: [s.req], x: P.mainX, y: P.mainY, kind: 6, flag: 1 });
        s.st = 10;
        return;
      }
      case 10: {
        const m = this.req(s.move);
        if (!m || (m.status > 1 && m.status < 5)) {
          if (m) this.reqRemove(p, 9, s.move);
          s.move = 0;
          s.st = 6;
        }
      }
    }
  },
  // 0x4675e0: an enemy quad with more than five land mines.
  enemyMinefield() {
    const p = this.aiCur;
    for (let qx = 0; qx < this.quadsW(); qx++)
      for (let qy = 0; qy < this.quadsH(); qy++) {
        let n = 0;
        for (let o = 0; o < this.players.length; o++) if (this.relation(o, p) === 0) n += this.landMines(o, qx, qy);
        if (n > 5) return true;
      }
    return false;
  },
  // 0x4676d0: the densest minefield, approached from its least defended neighbour quad.
  minefieldTarget() {
    const p = this.aiCur,
      robot = this.race(p);
    let most = 0,
      best = null;
    for (let qx = 0; qx < this.quadsW(); qx++)
      for (let qy = 0; qy < this.quadsH(); qy++) {
        let n = 0;
        for (let o = 0; o < this.players.length; o++) if (this.relation(o, p) === 0) n += this.landMines(o, qx, qy);
        if (n <= most) continue;
        let low = 0xffff,
          ax = 0,
          ay = 0;
        for (let i = 0; i < 8; i++) {
          const x = qx + STEP_X[i],
            y = qy + STEP_Y[i];
          if (x < 0 || y < 0 || x >= this.quadsW() || y >= this.quadsH()) continue;
          const s = this.areaStats(x, y),
            threat = robot ? s.eDpsG : s.eDpsA;
          if (threat < low) {
            low = threat;
            ax = x;
            ay = y;
          }
        }
        if (low < (robot ? 300 : 100)) {
          most = n;
          best = { qx, qy, ax: ax * 8 + 4, ay: ay * 8 + 4 };
        }
      }
    if (most <= 5 || !best) return null;
    const at = this.strikeCell(best.qx, best.qy, best.ax, best.ay, most);
    return at && { ...best, ...at };
  },
  // 0x4676d0 tail: on Hard the cell whose blast disc (radius 1, robots 2) covers the most mines,
  // nearest the approach on ties; otherwise the quad's k-th mine cell for a random k < n.
  strikeCell(qx, qy, ax, ay, n) {
    const mine = (x, y) => (this.mines ?? []).some(m => m.x === x && m.y === y);
    if (this.aiState.difficulty === 2) {
      const disc = this.disc(this.race(this.aiCur) ? 2 : 1);
      let most = 0,
        near = 0,
        at = null;
      for (let x = qx * 8; x < qx * 8 + 8; x++)
        for (let y = qy * 8; y < qy * 8 + 8; y++) {
          let k = 0;
          for (const [dx, dy] of disc) {
            const cx = x + dx,
              cy = y + dy;
            if (cx > 0 && cy > 0 && cx <= this.map.width - 2 && cy <= this.map.height - 2 && mine(cx, cy)) k++;
          }
          const d = Math.abs(x - ax) + Math.abs(y - ay);
          if (most < k || (k === most && d < near)) {
            most = k;
            near = d;
            at = { x, y };
          }
        }
      return at;
    }
    const at = { x: this.rand(8) + qx * 8, y: this.rand(8) + qy * 8 };
    let k = this.rand(n);
    for (let x = qx * 8; x < qx * 8 + 8; x++)
      for (let y = qy * 8; y < qy * 8 + 8; y++) if (mine(x, y) && !k--) return { x, y };
    return at;
  },
};
