// Computer opponent modules 1–5, 8, 10 and 11 (native 0x470e50–0x480970): research,
// intelligence, reconnaissance, mining, energy, maintenance, recycling and diplomacy.
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { MINE, SCRAPS } from './rules.mjs';
import { qi, TOWERS } from './ai-knowledge.mjs';
import { researchScore } from './research-choice.mjs';

const INTEL_LEVELS = [[65, 66, 67, 68, 69], [142, 143, 144, 145, 146]],
  COUNTER_LEVELS = [[70, 71, 72, 73, 74], [147, 148, 149, 150, 151]];
// Research that makes the research module spend everything (0x470e50).
const VITAL = new Set([10, 91, 47, 125, 48, 126, 49, 127, 50, 128]);
const NEAR9X = [0, 0, 1, 1, 1, 0, -1, -1, -1],
  NEAR9Y = [0, -1, -1, 0, 1, 1, 1, 0, -1],
  ICBM_W = [8, 2, 1, 2, 1, 2, 1, 2, 1];
// Ore value of a mine: 0x4659f0 (90·richness / divisor) and 0x465a20 (60·richness / divisor).
const DIV = [60, 90, 40];
export const oreValue = (rich, ore) => Math.trunc((90 * rich) / DIV[ore] || 0);
export const oreValue60 = (rich, ore) => Math.trunc((60 * rich) / DIV[ore] || 0);

export const aiModules = {
  intelLevel(p, race = this.race(p)) {
    return INTEL_LEVELS[race].filter(id => this.researched(p, id)).length;
  },
  counterLevel(p, race = this.race(p)) {
    return COUNTER_LEVELS[race].filter(id => this.researched(p, id)).length;
  },
  // 0x5087d0: the scientist's priority for a research.
  researchPriority(id, p = this.aiCur) {
    const r = this.researchInfo?.get(id);
    return r ? researchScore(this, p, r) : 0;
  },
  researchAvailable(p, id) {
    const r = this.researchInfo?.get(id);
    return !!r && this.researchEnabled(p, id) && !this.researched(p, id);
  },
  // research->field 0xa6bc: Σ cost · 300 / Σ time over every research record.
  researchRate() {
    if (this.researchRateCache === undefined) {
      let cost = 0,
        time = 0;
      for (const r of this.researchInfo?.values() ?? []) {
        cost += r.cost;
        time += r.time;
      }
      this.researchRateCache = time ? Math.trunc((cost * 300) / time) : 1;
    }
    return this.researchRateCache || 1;
  },
  // chooseAutoResearch 0x508700 for the player's race: best scientist's priority.
  aiAutoResearch(p) {
    let best = 0,
      score = 0;
    const counts = new Map();
    for (const r of [...(this.researchInfo?.values() ?? [])].sort((a, b) => a.id - b.id)) {
      if (r.faction !== this.race(p) || !this.researchEnabled(p, r.id) || this.researched(p, r.id)) continue;
      const v = researchScore(this, p, r, counts);
      if (v > score) {
        best = r.id;
        score = v;
      }
    }
    return { id: best, score };
  },
  mod(m) {
    return this.P().mods[m];
  },
  head(m) {
    const id = this.mod(m).list[0];
    return id ? { id, r: this.req(id) } : null;
  },

  // ---- module 1: research (0x470e50) ----------------------------------------------------------
  aiResearch() {
    const P = this.P(),
      p = this.aiCur,
      mod = P.mods[1],
      robot = this.race(p);
    if (mod.state === 1) {
      if (P.agLev > 1) {
        Object.assign(mod, { state: 2, period: 2, prior: 0x4b, intelTipo: 0xc, pesq: 0 });
        P.d.steal = { prior: 500, tick: this.now(), freeze: Array(8).fill(0) };
        this.reqCreate(p, 1, { num: 1, tipo: robot ? 44 : 19, kind: 3 });
      } else mod.state = 0;
      return;
    }
    let vital = false,
      asked = false;
    const h = this.head(1);
    if (mod.state === 2 && h) {
      if (h.r.status === 2) mod.state = 3;
      else if (h.r.status === 3) this.reqRetry(h.id, 0xf);
      else if (h.r.status === 4) this.reqReset(h.id);
    } else if (mod.state === 3 && h) {
      if (h.r.status === 4) {
        this.reqReset(h.id);
        mod.state = 2;
      } else {
        let best = 0,
          pick = 0;
        for (const m of P.mods)
          if (m.pesq && best < m.pesqPrior && this.researchAvailable(p, m.pesq)) {
            best = m.pesqPrior;
            pick = m.pesq;
            asked = true;
          }
        const auto = this.aiAutoResearch(p);
        if (best < auto.score) pick = auto.id;
        const lab = this.ent(h.r.obj);
        const current = lab?.researching?.goal ?? lab?.researching?.id ?? 0;
        if (lab && (!lab.researching || this.researchProgress(p, lab.researching.id) < 0x5a)) {
          if (!pick) {
            this.reqRemove(p, 1, h.id);
            mod.state = 0;
          } else {
            if (pick !== current) {
              this.aiOrder(lab, 0x22);
              this.aiOrder(lab, 0xa1, 0, 0, pick);
            }
            if (VITAL.has(pick)) vital = true;
          }
        }
      }
    }
    this.aiSteal();
    const rate = this.researchRate(),
      income = this.income(p);
    let pct;
    if (vital) pct = 100;
    else if (
      asked ||
      (Math.trunc((this.types.get(17).oreRate * 300) / 90) <= income && this.credits() - P.commitCred > 1999)
    ) {
      pct = Math.trunc((income * 0x32) / (rate * 10)) * 10;
      pct = Math.max(10, Math.min(100, pct));
    } else pct = Math.min(100, Math.trunc((income * 0x19) / (rate * 10)) * 10);
    this.players[p].researchPercent = pct;
  },
  // 0x5079f0: per cent of a research already paid.
  researchProgress(p, id) {
    const r = this.researchInfo?.get(id);
    return r?.cost ? Math.trunc((this.researchPaid(p, id) * 100) / r.cost) : 0;
  },
  // 0x4713c0 (hard difficulty): steal research from the weakest-protected same-race player.
  aiSteal() {
    if (this.aiState.difficulty !== 2) return;
    const P = this.P(),
      p = this.aiCur,
      mod = P.mods[1],
      s = P.d.steal,
      now = this.now();
    if (mod.intelTipo !== 0xc) {
      if (mod.intelSt === 0) s.prior = Math.min(0x4b0, Math.trunc(((now - s.tick) * 700) / 0x708) + 500);
      else if (mod.intelSt < 3) {
        s.prior = 500;
        s.tick = now;
        mod.intelTipo = 0xc;
      }
    }
    if (now - s.tick <= 0x707) return;
    const mine = this.intelLevel(p);
    let target = 8,
      best = -999;
    for (let o = 0; o < this.players.length; o++) {
      const other = this.players[o];
      const drop = () => {
        if (mod.intelTipo !== 0xc && mod.intelPl === o) mod.intelTipo = 0xc;
      };
      if (o === p || !this.know(p).seen[o] || other.defeated || other.faction !== this.players[p].faction) {
        drop();
        continue;
      }
      const counter = this.counterLevel(o);
      if ((mine < counter && this.relation(p, o) !== 2) || !this.typeCount(0x37, o) || now < s.freeze[o]) {
        drop();
        continue;
      }
      const v = this.relation(p, o) === 2 ? now - s.freeze[o] : mine - counter;
      if (v > best || (v === best && this.rand(2))) {
        best = v;
        target = o;
      }
    }
    if (mod.intelTipo === 0xc) {
      if (target !== 8) Object.assign(mod, { intelTipo: this.race(p) ? 8 : 2, intelPl: target, intelSt: 0, intelPrior: s.prior });
    } else mod.intelPrior = s.prior;
  },

  // ---- module 2: intelligence (0x471820) ----------------------------------------------------------
  aiIntel() {
    const P = this.P(),
      p = this.aiCur,
      mod = P.mods[2],
      robot = this.race(p);
    if (this.aiState.difficulty) {
      const icbm = this.enemyIcbm(p);
      if (icbm) {
        if (mod.intelTipo === 0xc) {
          const at = this.icbmTarget();
          Object.assign(mod, { intelTipo: robot ? 0xb : 5, intelX: at.x, intelY: at.y, intelPl: icbm.owner, intelSt: 0, intelPrior: 2000 });
        }
      } else mod.intelTipo = 0xc;
    }
    const h = this.head(2),
      d = (P.d.intel ??= { mission: null, reg: 0 });
    switch (mod.state) {
      case 1:
        if (P.agLev > 1) {
          Object.assign(mod, { state: 4, period: 3, prior: 0x1e, intelTipo: 0xc, pesq: 0 });
          this.reqCreate(p, 2, { num: 1, tipo: robot ? 46 : 21, kind: 3 });
        } else mod.state = 0;
        return;
      case 4:
        if (!h) break;
        if (h.r.status === 2) mod.state = 5;
        else if (h.r.status === 3) this.reqRetry(h.id, 0xf);
        else if (h.r.status === 4) this.reqReset(h.id);
        break;
      case 5: {
        if (h?.r.status === 4) break;
        let best = 0,
          k = 0xff;
        P.mods.forEach((m, i) => {
          if (m.intelTipo !== 0xc && m.intelSt === 0 && best < m.intelPrior) {
            k = i;
            best = m.intelPrior;
          }
        });
        if (k === 0xff) break;
        const m = P.mods[k];
        d.mission = { prior: m.intelPrior, st: m.intelSt, tipo: m.intelTipo, x: m.intelX, y: m.intelY, pl: m.intelPl };
        d.reg = k;
        mod.state = robot ? 7 : 6;
        if (!robot) this.reqCreate(p, 2, { num: 2, credits: this.missionCost(m.intelTipo), kind: 0 });
        break;
      }
      case 6: {
        const center = this.ent(h?.r.obj),
          res = this.req(mod.list[1]),
          resId = mod.list[1];
        if (d.mission.tipo === 5 && mod.intelTipo === 0xc) {
          if (resId) this.reqRemove(p, 2, resId);
          mod.state = 5;
        } else if (res?.status === 3) {
          res.status = 6;
          res.timeOut = 10;
        } else if (res?.status === 2 && res.credits <= this.credits() && center && !this.isConstructionSite(center) && !this.locked(center) && !center.spy) {
          this.missionOrder(center, d.mission);
          this.reqRemove(p, 2, resId);
          mod.state = 8;
        }
        break;
      }
      case 7: {
        const center = this.ent(h?.r.obj);
        if (d.mission.tipo === 0xb && mod.intelTipo === 0xc) mod.state = 5;
        else if (center && this.missionCost(d.mission.tipo) <= (center.viruses ?? 0) && !this.isConstructionSite(center) && !this.locked(center) && !center.spy) {
          this.missionOrder(center, d.mission);
          mod.state = 8;
        }
        break;
      }
      case 8: {
        const center = this.ent(h?.r.obj);
        if (h?.r.status === 4 || center?.spy) break;
        mod.state = 5;
        break;
      }
    }
    this.intelResearch();
    const top = this.head(2);
    if (!top) return;
    if (top.r.status === 4) {
      this.reqReset(top.id);
      mod.state = 4;
      if (mod.list[1]) this.reqRemove(p, 2, mod.list[1]);
      return;
    }
    if (top.r.status !== 2 || !robot) return;
    const center = this.ent(top.r.obj),
      nextId = mod.list[1],
      next = this.req(nextId);
    if (!center) return;
    if (!next) {
      if ((center.viruses ?? 0) + (center.virusQueue ?? 0) >= 6) return;
      this.reqCreate(p, 2, { num: 2, credits: this.intelInfo?.virusCost ?? 0, kind: 0 });
      return;
    }
    if (next.status === 3) {
      next.status = 6;
      next.timeOut = 10;
      return;
    }
    if (next.status !== 2) return;
    if (this.credits() < next.credits || this.isConstructionSite(center) || this.locked(center)) return;
    this.aiOrder(center, 0x38);
    this.reqRemove(p, 2, nextId);
  },
  missionCost(tipo) {
    return this.intelInfo?.missions[tipo]?.cost ?? 0;
  },
  // 0x472360: mission type → order 0x2a + type (player or region).
  missionOrder(center, m) {
    const kind = m.tipo % 6,
      region = kind === 1 || kind === 4 || kind === 5;
    this.aiOrder(center, 0x2a + m.tipo, m.x, m.y, region ? 0 : m.pl);
    if (region && center.spy) center.spy.target = m.pl;
  },
  // 0x4721e0 / 0x472280: the quad whose surroundings hold the most enemy and the least own.
  icbmTarget() {
    const k = this.know(this.aiCur),
      w = this.quadsW(),
      h = this.quadsH();
    let best = -999999,
      at = { x: 4, y: 4 };
    for (let qx = 0; qx < w; qx++)
      for (let qy = 0; qy < h; qy++) {
        let v = 0;
        for (let i = 0; i < 9; i++) {
          const x = qx + NEAR9X[i],
            y = qy + NEAR9Y[i];
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          const q = k.quads[qi(x, y)];
          v += (q.nET - q.nOU - q.nOT - q.nB + q.nEB) * ICBM_W[i];
        }
        if (best < v) {
          best = v;
          at = { x: qx * 8 + 4, y: qy * 8 + 4 };
        }
      }
    return at;
  },
  // 0x4725c0: the intelligence module's own research wishes.
  intelResearch() {
    const P = this.P(),
      p = this.aiCur,
      mod = P.mods[2],
      robot = this.race(p),
      center = robot ? 83 : 3;
    if (!this.researched(p, center)) {
      mod.pesq = center;
      mod.pesqPrior = this.researchPriority(center);
      for (const m of P.mods) if (m.intelTipo !== 0xc && m.intelSt === 0) mod.pesqPrior += 10;
      return;
    }
    if (!this.aiState.difficulty) return void (mod.pesq = 0);
    const mine = this.intelLevel(p),
      guard = this.counterLevel(p);
    let intel = 0,
      counter = 0;
    for (let o = 0; o < this.players.length; o++) {
      if (this.relation(o, p) === 2 || !this.know(p).seen[o] || this.players[o].defeated) continue;
      intel = Math.max(intel, this.intelLevel(o, 0), this.intelLevel(o, 1));
      counter = Math.max(counter, this.counterLevel(o, 0), this.counterLevel(o, 1));
    }
    if (mine < counter) {
      mod.pesq = robot ? 0x92 : 0x45;
      mod.pesqPrior = this.researchPriority(mod.pesq) + (counter * 100 - mine * 100);
    } else if (intel > guard) {
      mod.pesq = robot ? 0x97 : 0x4a;
      mod.pesqPrior = this.researchPriority(mod.pesq) + (intel * 50 - guard * 50);
    } else mod.pesq = 0;
  },

  // ---- module 3: reconnaissance (0x472990) ------------------------------------------------------
  aiRecon() {
    const P = this.P(),
      mod = P.mods[3],
      robot = this.race(this.aiCur);
    if (mod.state === 1) {
      if (P.agLev > 2) {
        Object.assign(mod, { state: 9, period: 2, prior: 0x32, intelTipo: 0xc, pesq: 0 });
        P.d.recon = {
          stats: Array.from({ length: 8 }, () => Array(12).fill(0)),
          update: Array(8).fill(0),
          st: 0,
          scout: 0,
          freezeScout: this.now(),
          freezeQuad: this.now(),
        };
      } else mod.state = 0;
      return;
    }
    if (mod.state !== 9 && mod.state !== 10) return;
    this.scoutTick();
    if (this.reconMissionResult() || this.reconMission()) return;
    const d = P.d.recon;
    if (d.freezeQuad > this.now()) return;
    const at = this.sightTarget();
    if (!at) return;
    d.freezeQuad = this.now() + (robot ? 600 : 300);
    Object.assign(mod, { intelTipo: robot ? 7 : 1, intelX: at.x, intelY: at.y, intelSt: 0, intelPrior: 1000 });
  },
  // 0x473850: one scout (Transporter, a Fighter with Stealth, a Twister or a hologram) explores
  // the least threatening unexplored quads.
  scoutTick() {
    const P = this.P(),
      p = this.aiCur,
      d = P.d.recon,
      mod = P.mods[3],
      robot = this.race(p);
    const holograms = () =>
      this.aiState.difficulty && this.hasScoutModel() && this.researched(p, 105) &&
      (this.ent(this.list(36)[0])?.copyCharge ?? 0) >= 0x640000;
    if (d.st === 0) {
      let type;
      if (!robot) type = this.aiState.difficulty && this.researched(p, 44) && this.researched(p, 23) ? 10 : 8;
      else type = holograms() ? 36 : 32;
      if (this.now() < d.freezeScout && type !== 36) return;
      this.reqCreate(p, 3, { num: 1, tipo: type, kind: type !== 36 ? 4 : 3, timeOut: 300 });
      d.st = 1;
      return;
    }
    const h = this.head(3);
    if (d.st === 1) {
      if (!h) return void (d.st = 0);
      if (h.r.status === 2) {
        let scout = h.r.obj;
        if (h.r.tipo === 36) {
          const cc = h.r.obj;
          this.reqRemove(p, 3, h.id);
          scout = this.makeHologram(cc);
          if (!scout) return void (d.st = 0);
        }
        const e = this.ent(scout);
        if (e && !e.hologram) d.freezeScout = this.now() + (mod.state === 9 ? 0x41a : 0x834);
        d.st = 2;
        d.scout = scout;
        this.scoutOptions(scout);
      } else if (h.r.status >= 3 && h.r.status <= 4) {
        this.reqRemove(p, 3, h.id);
        d.st = 0;
      }
      return;
    }
    if (d.st !== 2) return;
    const e = this.ent(d.scout);
    if (!e || (h && h.r.status !== 2)) {
      d.st = 0;
      d.scout = 0;
      if (h) this.reqRemove(p, 3, h.id);
      return;
    }
    if (this.busy(e) || this.moving(e)) return;
    if (e.type === 10 && !e.hologram && this.researched(p, 44) && this.energy(e) < this.energyMax(e)) return;
    if (holograms() && !e.hologram) {
      d.st = 0;
      d.scout = 0;
      if (h) this.reqRemove(p, 3, h.id);
      return;
    }
    const q = this.scoutQuad(e),
      y = this.rand(8) + q.y * 8,
      x = this.rand(8) + q.x * 8;
    this.aiMove(e.id, x, y);
  },
  // 0x474230: a robot scout retreats at 75% to the Recycle Facility (a Twister that can
  // teleport at 25% to its point); other scouts get the plain options.
  scoutOptions(id) {
    const e = this.ent(id),
      p = this.aiCur;
    if (!e || e.hologram) return;
    if (this.race(p)) {
      const rf = this.ent(this.list(45)[0]);
      if (rf) return this.aiOptions(id, 75, { x: Math.round(rf.x), y: Math.round(rf.y) });
      if (this.aiState.difficulty && this.researched(p, 111) && e.type === 32) return this.aiOptions(id, 25);
    }
    this.aiOptions(id, 0);
  },
  // 0x473f50: an aircraft to copy as a hologram scout.
  hasScoutModel() {
    return [11, 10, 33, 32, 8, 9, 34, 35].find(t => this.list(t).length) ?? 0;
  },
  // 0x473f90: the Control Center makes a hologram of an aircraft.
  makeHologram(cc) {
    const c = this.ent(cc),
      type = this.hasScoutModel(),
      p = this.aiCur;
    if (!c || !type || this.isConstructionSite(c) || this.locked(c) || (c.copyCharge ?? 0) <= 0x63ffff) return 0;
    const human = this.types.get(type).faction === 0;
    if (human && [50, 49, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0].reduce((n, t) => n + this.typeCount(t, p), 0) > 0x95) return 0;
    if (!human && [35, 34, 33, 31, 30, 29, 28, 27, 26, 25].reduce((n, t) => n + this.typeCount(t, p), 0) > 99) return 0;
    const before = this.nextId,
      model = this.ent(this.list(type)[0]);
    if (!model || this.makeCopy(cc, model.id, 'hologram', p) !== true) return 0;
    return this.entities.find(e => e.id >= before && e.hologram && e.owner === p)?.id ?? 0;
  },
  // 0x474380: unexplored quad with the least enemy firepower, nearest first.
  scoutQuad(e) {
    const k = this.know(this.aiCur),
      ex = Math.round(e.x) >> 3,
      ey = Math.round(e.y) >> 3;
    let best = { x: ex, y: ey },
      threat = 0x7fffffff,
      dist = 0x7fffffff;
    for (let qx = 0; qx < this.quadsW(); qx++)
      for (let qy = 0; qy < this.quadsH(); qy++) {
        if (k.quads[qi(qx, qy)].flags & 1) continue;
        const t = this.quadThreat(qx, qy),
          d = Math.abs(ex - qx) + Math.abs(ey - qy);
        if (t < threat || (t === threat && d < dist)) {
          threat = t;
          dist = d;
          best = { x: qx, y: qy };
        }
      }
    return best;
  },
  // 0x474500: the most threatening unexplored quad (farthest from the base on ties), aimed at the
  // corner with the most unexplored neighbours.
  sightTarget() {
    const k = this.know(this.aiCur),
      P = this.P(),
      mx = P.mainX >> 3,
      my = P.mainY >> 3;
    let threat = 0,
      dist = 0,
      bx = 0,
      by = 0;
    for (let qx = 0; qx < this.quadsW(); qx++)
      for (let qy = 0; qy < this.quadsH(); qy++) {
        if (k.quads[qi(qx, qy)].flags & 1) continue;
        const t = this.quadThreat(qx, qy),
          d = Math.abs(mx - qx) + Math.abs(my - qy);
        if (threat < t || (t === threat && dist < d)) {
          threat = t;
          dist = d;
          bx = qx;
          by = qy;
        }
      }
    if (!threat && !dist) return null;
    const c = [0, 0, 0, 0],
      DX = [0, 1, 1, 1, 0, -1, -1, -1],
      DY = [-1, -1, 0, 1, 1, 1, 0, -1];
    for (let i = 0; i < 8; i++) {
      const x = bx + DX[i],
        y = by + DY[i];
      if (x < 0 || y < 0 || x >= this.quadsW() || y >= this.quadsH() || k.quads[qi(x, y)].flags & 1) continue;
      // Each direction counts for the corners it touches (fall-through switch 0x474500).
      [[0, 1], [1], [1, 2], [2], [2, 3], [3], [3, 0], [0]][i].forEach(j => c[j]++);
    }
    let j = 0;
    for (let i = 0; i < 4; i++) if (c[j] < c[i]) j = i;
    return { x: [0, 7, 7, 0][j] + bx * 8, y: [0, 0, 7, 7][j] + by * 8 };
  },
  // 0x4747e0: a monitoring mission refreshes the enemy statistics.
  reconMissionResult() {
    const mod = this.mod(3),
      d = this.P().d.recon;
    if (mod.intelTipo === 0xc) return false;
    if (mod.intelSt === 0) return true;
    const pl = mod.intelPl,
      monitor = mod.intelTipo === 3 || mod.intelTipo === 9;
    if (mod.intelSt === 1 && monitor) {
      this.enemyStats(pl);
      d.update[pl] = this.now();
    } else if (mod.intelSt === 2 && monitor && d.update[pl]) d.update[pl] = this.now();
    mod.intelTipo = 0xc;
    return false;
  },
  // 0x4748d0: look again at a mine not seen for a while, or monitor a player.
  reconMission() {
    const p = this.aiCur,
      mod = this.mod(3),
      d = this.P().d.recon,
      robot = this.race(p);
    let best = 0,
      mine = null,
      pl = 8;
    for (const m of this.know(p).mines) {
      const v = this.rand(10) + (this.now() - m.tick);
      if (v > 0x5dc && best < v) {
        best = v;
        mine = m;
      }
    }
    for (let o = 0; o < this.players.length; o++) {
      if (!this.monitorable(o)) continue;
      const v = this.rand(10) + (this.now() - d.update[o]);
      if (best < v) {
        mine = null;
        pl = o;
        best = v;
      }
    }
    if (mine) {
      Object.assign(mod, { intelTipo: robot ? 7 : 1, intelX: mine.x, intelY: mine.y, intelSt: 0, intelPrior: 1000 });
      return true;
    }
    if (pl !== 8) {
      Object.assign(mod, { intelTipo: robot ? 9 : 3, intelPl: pl, intelSt: 0, intelPrior: 1000 });
      return true;
    }
    return false;
  },
  // 0x474be0.
  monitorable(o) {
    const p = this.aiCur,
      d = this.P().d.recon;
    if (this.counterLevel(o) > this.intelLevel(p)) return false;
    if (!this.know(p).seen[o] || this.players[o].defeated || this.relation(p, o) === 2) return false;
    return this.mod(3).state === 9 ? d.update[o] === 0 : this.now() - d.update[o] > 0x8ca;
  },
  // 0x472c30: firepower and HP of a monitored player's units, by ground/air.
  // [damTer, damAer, hpTer, hpAer, damTerTer, damTerAer, damAerTer, damAerAer, hpTerTer,
  //  hpTerAer, hpAerTer, hpAerAer]
  enemyStats(o) {
    const s = (this.P().d.recon.stats[o] = Array(12).fill(0));
    for (const e of this.live()) {
      if (e.owner !== o || this.type(e).kind !== 0) continue;
      let g = 0,
        a = 0;
      for (const w of [0, 1]) {
        const mask = this.weaponMask(e, w),
          dps = this.weaponDps(e, w);
        if (mask & 1) g += dps;
        if (mask & 2) a += dps;
      }
      g &= 0xffff;
      a &= 0xffff;
      s[0] += g;
      s[1] += a;
      if (this.type(e).ground === false) {
        s[3] += e.hp;
        s[6] += g;
        s[7] += a;
        s[10] += g ? e.hp : 0;
        s[11] += a ? e.hp : 0;
      } else {
        s[2] += e.hp;
        s[4] += g;
        s[5] += a;
        s[8] += g ? e.hp : 0;
        s[9] += a ? e.hp : 0;
      }
    }
  },

  // ---- module 4: mining (0x474df0) --------------------------------------------------------------
  // Each worked mine: reqs[0] the extractor/processor, [1] the depot, [2…] the Gatherers.
  aiMining() {
    const P = this.P(),
      p = this.aiCur,
      mod = P.mods[4],
      robot = this.race(p);
    if (mod.state === 1) {
      if (P.agLev > 1) {
        Object.assign(mod, { state: 0xb, period: 2, prior: 0x5f, intelTipo: 0xc, pesq: 0 });
        P.d.mines = [];
        P.d.wreck = { tick: this.now(), req: 0, group: 0, st: 0, x: 0, y: 0 };
      } else mod.state = 0;
      return;
    }
    if (mod.state !== 0xb) return;
    const pick = this.newMine(),
      ok = this.keepMines();
    if (ok && pick !== -1 && P.agLev !== 2 && P.agLev !== 4) {
      const m = this.know(p).mines[pick];
      P.d.mines.push({ reqs: Array(10).fill(0), x: m.x, y: m.y, tipo: this.mineBuilding(m) });
    }
    this.scrapsTick();
    const processor = robot ? 91 : 10;
    if (!this.researched(p, processor) && P.agLev !== 2 && P.agLev !== 4) {
      const want = P.d.mines.some(w => w.tipo === (robot ? 41 : 17) && this.buildingAt(w.x, w.y)?.type === MINE);
      mod.pesq = want ? processor : 0;
      if (want) mod.pesqPrior = this.researchPriority(processor) + 300;
    }
    mod.prior = this.mining() ? 95 : 100;
  },
  // 0x475480: the most ore a human enemy is known to mine.
  rivalOre() {
    const p = this.aiCur;
    let best = -1;
    for (let o = 0; o < this.players.length; o++) {
      if (this.aiPlayer(o) || this.relation(o, p) !== 0) continue;
      let sum = 0;
      for (const m of this.know(p).mines) if (m.owner === o) sum += oreValue(m.rich, m.ore);
      best = Math.max(best, sum);
    }
    return best;
  },
  // 0x4751b0: the next free mine to take (keeping up with the human player on easy/normal).
  newMine() {
    const P = this.P(),
      p = this.aiCur,
      diff = this.aiState.difficulty;
    let budget;
    const rival = diff < 2 ? this.rivalOre() : -1;
    if (rival !== -1) {
      budget = rival + (diff ? 200 : 100);
      for (const w of P.d.mines) {
        const b = this.buildingAt(w.x, w.y);
        budget -= oreValue(b?.richness ?? 0, b?.oreType ?? 0);
      }
    } else budget = oreValue(100, 0);
    let best = -1,
      score = -1;
    this.know(p).mines.forEach((m, i) => {
      if (P.d.mines.some(w => w.x === m.x && w.y === m.y)) return;
      if (m.owner === 8) {
        if (oreValue(m.rich, m.ore) <= budget) {
          const v = this.mineScore(m);
          if (score < v) {
            score = v;
            best = i;
          }
        }
      } else if (m.owner === p) P.d.mines.push({ reqs: Array(10).fill(0), x: m.x, y: m.y, tipo: m.type });
    });
    return best;
  },
  // 0x475600: a reachable mine without enemy towers or units around and few allied buildings,
  // rich and near the base.
  mineScore(m) {
    const DX = [1, 1, -1, -1],
      DY = [-1, 1, -1, 1];
    let i = 0;
    for (; i < 4; i++) {
      const x = m.x + DX[i],
        y = m.y + DY[i];
      if (this.rough(x, y)) continue;
      const o = this.buildingAt(x, y),
        u = this.unitAt(x, y);
      if (!o && !u) break;
      if (o && (o.type === SCRAPS || (o.type >= 224 && o.type < 255))) break;
      if (u && u.owner === this.aiCur) break;
    }
    if (i === 4) return -1;
    this.areaCache = null;
    const stats = { n: 0 },
      value = this.quadValue(m.x >> 3, m.y >> 3, stats),
      area = this.areaStats(m.x >> 3, m.y >> 3);
    if (area.nET || area.nEU || stats.n >= 4) return -1;
    const P = this.P(),
      dist = Math.max(Math.abs(P.mainY - m.y), Math.abs(P.mainX - m.x)),
      v = (oreValue(m.rich, m.ore) * 2 - dist) * 500 - m.cost + value;
    return v >= 0 ? v : 0;
  },
  // 0x476610: an Ore Processor where an extractor would not pay off, else an extractor with a
  // depot site on the same level.
  mineBuilding(m) {
    const p = this.aiCur,
      robot = this.race(p),
      ex = robot ? 40 : 16,
      pr = robot ? 41 : 17,
      depot = robot ? 39 : 15;
    if (this.list(ex).length || this.list(pr).length || this.researched(p, robot ? 91 : 10)) {
      if ((this.aiState.difficulty !== 2 && this.list(ex).length) || oreValue60(m.rich, m.ore) < 0x23 || this.netIncome(p) < 500)
        return pr;
      if (this.live().filter(e => e.owner === p && this.type(e).kind === 1).length > 0x5a) return pr;
      if (this.mineScore(m) < 75000) return pr;
    }
    const at = this.depotSite(m.x, m.y, depot);
    if (at && this.highGround(m.x, m.y) === this.highGround(at.x, at.y)) return ex;
    return pr;
  },
  // 0x475820: keeps the worked mines; a mine taken by an enemy or failed is given up.
  keepMines() {
    const P = this.P(),
      p = this.aiCur;
    let ok = true;
    for (let k = 0; k < P.d.mines.length; k++) {
      const w = P.d.mines[k],
        o = this.buildingAt(w.x, w.y),
        drop = () => {
          for (const id of w.reqs) if (id) this.reqRemove(p, 4, id);
          P.d.mines.splice(k, 1);
          this.renumberMines(k);
          k--;
        };
      if (o && o.owner !== 8 && o.owner !== p) {
        drop();
        continue;
      }
      if (!w.reqs[0]) {
        this.mineRequests(k);
        ok = false;
        continue;
      }
      const r = this.req(w.reqs[0]);
      if (!r || r.status === 0 || r.status === 1) ok = false;
      else if (r.status === 2) ok = this.keepMine(k) && ok;
      else if (r.status === 3 || r.status === 4) {
        if (r.status === 4) this.mineLoss(r.x, r.y, r.tipo);
        drop();
      }
    }
    return ok;
  },
  // 0x475a80.
  renumberMines(from) {
    const P = this.P(),
      OFF = [3, 4, 4, 4, 5, 5, 5, 5];
    for (let k = from; k < P.d.mines.length; k++)
      P.d.mines[k].reqs.slice(0, 8).forEach((id, i) => id && this.reqResort(this.aiCur, 4, id, k * 2 + OFF[i]));
  },
  // 0x475b20.
  mineRequests(k) {
    const P = this.P(),
      p = this.aiCur,
      w = P.d.mines[k],
      robot = this.race(p);
    w.reqs[0] = this.reqCreate(p, 4, { num: k * 2 + 3, tipo: w.tipo, x: w.x, y: w.y, kind: 1 });
    if (w.tipo !== 16 && w.tipo !== 40) return;
    const depot = robot ? 39 : 15,
      at = this.depotSite(w.x, w.y, depot) ?? { x: w.x, y: w.y };
    w.reqs[1] = this.reqCreate(p, 4, { num: (k + 2) * 2, tipo: depot, x: at.x, y: at.y, kind: 1, state: this.unitAt(at.x, at.y) || this.buildingAt(at.x, at.y) ? 0 : 1 });
    const n = this.aiState.difficulty + 4;
    for (let i = 0; i < n; i++)
      w.reqs[2 + i] = this.reqCreate(p, 4, { num: i < 2 ? k * 2 + 4 : k * 2 + 5, tipo: robot ? 31 : 1, x: w.x, y: w.y, kind: 4 });
  },
  // 0x476220: a failed building on a mine makes it costlier.
  mineLoss(x, y, type) {
    const m = this.know(this.aiCur).mines.find(m => m.x === x && m.y === y);
    if (m) m.cost += this.types.get(type)?.cost ?? 0;
  },
  // 0x475e40: an extractor needs its depot and Gatherers; true with at least two at work.
  keepMine(k) {
    const P = this.P(),
      p = this.aiCur,
      w = P.d.mines[k];
    if (w.tipo !== 16 && w.tipo !== 40) return true;
    const depot = this.req(w.reqs[1]),
      depotType = this.race(p) ? 39 : 15;
    let wait = false,
      scored = false,
      score = 0;
    const rescore = () => {
      if (!scored) {
        const m = this.know(p).mines.find(m => m.x === w.x && m.y === w.y);
        score = m ? this.mineScore(m) : -1;
        scored = true;
      }
      return score;
    };
    if (depot.status === 0 || depot.status === 1) wait = true;
    else if (depot.status === 3 || depot.status === 4) {
      if (depot.status === 4) this.mineLoss(w.x, w.y, depot.tipo);
      if (rescore() < 0) return true;
      wait = true;
      const at = this.depotSite(w.x, w.y, depotType) ?? { x: w.x, y: w.y };
      Object.assign(depot, { x: at.x, y: at.y, state: this.unitAt(at.x, at.y) || this.buildingAt(at.x, at.y) ? 0 : 1, status: 6, timeOut: 10 });
    }
    const extractor = this.ent(this.req(w.reqs[0]).obj);
    if (wait) {
      if (!extractor) return false;
      const near = this.nearestDepot(Math.round(extractor.x), Math.round(extractor.y));
      if (!near.id || near.dist > 12) return false;
    }
    let working = 0;
    for (let i = 2; i < 10; i++) {
      const r = this.req(w.reqs[i]);
      if (!r) continue;
      if (r.status === 2) {
        working++;
        const g = this.ent(r.obj);
        if (g && !g.order && extractor) this.aiOrder(g, 0xe, Math.round(extractor.x), Math.round(extractor.y), extractor.id);
      } else if (r.status === 3 || r.status === 4) {
        if (r.status === 4) this.mineLoss(w.x, w.y, r.tipo);
        if (rescore() >= 0) {
          r.status = 6;
          r.timeOut = 10;
        }
      }
    }
    return working > 1;
  },
  // 0x4763c0: a free depot within 5 cells, else the best clear site in rings around the mine.
  depotSite(x, y, type) {
    for (const id of this.list(type)) {
      const e = this.ent(id);
      if (e && Math.max(Math.abs(x - Math.round(e.x)), Math.abs(y - Math.round(e.y))) < 6 && !this.mark(id).use)
        return { x: Math.round(e.x), y: Math.round(e.y) };
    }
    const cls = this.maskClass(type),
      P = this.P();
    let k = 0;
    for (const n of [4, 8, 8, 4, 4, 8, 8, 8]) {
      let best = -1,
        at = null;
      for (let i = 0; i < n; i++, k++) {
        const cx = DEPOT_RING[k * 2] + x,
          cy = DEPOT_RING[k * 2 + 1] + y;
        if (!this.siteClear(cx, cy, cls)) continue;
        const v = this.enemyDistance(cx, cy) + (0x200 - Math.abs(cx - P.mainX) - Math.abs(cy - P.mainY));
        if (best < v) {
          best = v;
          at = { x: cx, y: cy };
        }
      }
      if (at) return at;
    }
    return null;
  },
  // 0x477370: the nearest depot (Headquarters/Control Center first).
  nearestDepot(x, y) {
    const robot = this.race(this.aiCur);
    let id = 0,
      dist = 0x100;
    const hq = this.ent(this.list(robot ? 36 : 12)[0]);
    if (hq) {
      id = hq.id;
      dist = Math.max(Math.abs(Math.round(hq.y) - y), Math.abs(Math.round(hq.x) - x));
    }
    for (const d of this.list(robot ? 39 : 15)) {
      const e = this.ent(d);
      if (!e) continue;
      const dd = Math.max(Math.abs(Math.round(e.y) - y), Math.abs(Math.round(e.x) - x));
      if (dd < dist) {
        dist = dd;
        id = d;
      }
    }
    return { id, dist };
  },
  // 0x4768f0: one Gatherer collects scraps in the best safe quad near a depot.
  scrapsTick() {
    if (!this.aiState.difficulty) return;
    const P = this.P(),
      p = this.aiCur,
      w = P.d.wreck,
      robot = this.race(p);
    const g = w.req ? this.req(w.req) : null;
    if (g && (g.status === 4 || g.status === 3)) {
      if (w.group) this.reqRemove(p, 4, w.group);
      this.reqRemove(p, 4, w.req);
      Object.assign(w, { group: 0, req: 0, st: 0, tick: this.now() + 600 });
      return;
    }
    const gatherer = this.ent(g?.obj);
    switch (w.st) {
      case 0: {
        const at = this.scrapsTarget();
        if (at) {
          if (w.req) {
            w.x = at.x;
            w.y = at.y;
            w.group = this.reqCreate(p, 4, { num: 2, kind: 6, transp: [w.req], x: at.x, y: at.y, flag: 1 });
            w.st = 2;
          } else w.st = 1;
        } else if (w.req) {
          this.reqRemove(p, 4, w.req);
          w.req = 0;
        }
        return;
      }
      case 1:
        if (!w.req) {
          if (w.tick <= this.now()) w.req = this.reqCreate(p, 4, { num: 1, tipo: robot ? 31 : 1, kind: 4 });
        } else if (g.status === 2) w.st = 0;
        return;
      case 2:
      case 3: {
        const r = this.req(w.group);
        if (r?.status === 2) {
          this.reqRemove(p, 4, w.group);
          w.group = 0;
          if (w.st === 2) {
            w.st = 4;
            const scraps = this.buildingAt(w.x, w.y) ?? this.scrapsIn(w.x >> 3, w.y >> 3);
            if (gatherer && scraps) this.aiOrder(gatherer, 0xe, w.x, w.y, scraps.id);
          } else {
            w.st = 5;
            if (gatherer) this.aiOrder(gatherer, 0xf);
          }
        } else if (r?.status === 3) {
          r.status = 6;
          r.timeOut = 10;
        } else if (r?.status === 4) {
          this.reqRemove(p, 4, w.group);
          w.group = 0;
          w.st = 0;
        }
        return;
      }
      case 4: {
        if (!gatherer) return void (w.st = 0);
        if (gatherer.order?.kind === 'gather' && !gatherer.order.unloading) {
          const source = this.ent(gatherer.order.sourceId ?? gatherer.order.targetId);
          if (!source || source.type !== SCRAPS) {
            const s = this.scrapsIn(w.x >> 3, w.y >> 3);
            if (!s) return void (w.st = 0);
            this.aiOrder(gatherer, 0xe, Math.round(s.x), Math.round(s.y), s.id);
          }
        } else if (gatherer.order?.kind === 'gather' && gatherer.order.unloading) {
          if (gatherer.pathFailed) {
            const near = this.nearestDepot(Math.round(gatherer.x), Math.round(gatherer.y)),
              d = this.ent(near.id);
            if (!d) return void (w.st = 0);
            w.group = this.reqCreate(p, 4, { num: 2, kind: 6, transp: [w.req], x: Math.round(d.x), y: Math.round(d.y), flag: 1 });
            w.st = 3;
          }
        } else w.st = 0;
        return;
      }
      case 5:
        if (!gatherer || !gatherer.cargo) w.st = 0;
    }
  },
  // 0x476f70: the quad with the most scraps value, no enemy ground firepower around and a depot
  // within 32 cells.
  scrapsTarget() {
    const k = this.know(this.aiCur);
    let best = -1,
      at = null;
    for (let qx = 0; qx < this.quadsW(); qx++)
      for (let qy = 0; qy < this.quadsH(); qy++) {
        const scrap = k.quads[qi(qx, qy)].scrap;
        if (!scrap) continue;
        const safe = this.scrapsSafety(qx, qy);
        if (safe < 0) continue;
        const near = this.nearestDepot(qx * 8 + 4, qy * 8 + 4);
        if (near.dist > 0x20) continue;
        const v = scrap + Math.trunc(((0x20 - near.dist) * 1000) / 32) + safe;
        if (best < v) {
          best = v;
          at = [qx, qy];
        }
      }
    if (!at) return null;
    const s = this.scrapsIn(at[0], at[1]);
    return s ? { x: Math.round(s.x), y: Math.round(s.y) } : null;
  },
  // 0x477100.
  scrapsSafety(qx, qy) {
    const k = this.know(this.aiCur),
      W = [2, 1, 1, 1, 1, 1, 1, 1, 1];
    let v = 0;
    for (let i = 0; i < 9; i++) {
      const x = qx + NEAR9X[i],
        y = qy + NEAR9Y[i];
      if (x < 0 || y < 0 || x >= this.quadsW() || y >= this.quadsH()) continue;
      const q = k.quads[qi(x, y)];
      if (q.eDpsG) return -1;
      v += W[i] * q.oDpsG;
    }
    return v;
  },
  // 0x477250: scraps in a quad with a free side to load from.
  scrapsIn(qx, qy) {
    for (let cx = 0; cx < 8; cx++)
      for (let cy = 0; cy < 8; cy++) {
        const s = this.buildingAt(qx * 8 + cx, qy * 8 + cy);
        if (s?.type !== SCRAPS) continue;
        for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
          const x = Math.round(s.x) + dx,
            y = Math.round(s.y) + dy;
          if (!this.rough(x, y) && !this.unitAt(x, y)) return s;
        }
      }
    return null;
  },

  // ---- module 5: energy (0x477560) -------------------------------------------------------------
  aiEnergy() {
    const P = this.P(),
      p = this.aiCur,
      mod = P.mods[5],
      robot = this.race(p);
    if (mod.state === 1) {
      if (P.agLev > 1) {
        Object.assign(mod, { state: 0xc, period: 5, prior: 0x5a, intelTipo: 0xc, pesq: 0 });
        const n = robot ? 1 : this.aiState.difficulty + 1;
        P.d.energy = {
          work: Array.from({ length: n }, () => ({ req: 0, st: robot ? 0 : 1, base: -1 })),
          baseFree: Array(64).fill(0),
          demolish: { st: 1, obj: 0, req: 0, freeze: 0 },
        };
      } else mod.state = 0;
      return;
    }
    if (mod.state !== 0xc) return;
    const d = P.d.energy,
      now = this.now();
    for (const w of d.work) {
      if (w.st === 0) {
        if (d.baseFree[0] > now) continue;
        const stats = this.robotPower();
        if (stats.ratio >= 0x11a) continue;
        let rec;
        const upgrade = this.wait(this.types.get(48).cost) < 0x78 ? this.upgradeable(0xf0 + p) : 0;
        if (upgrade) {
          const e = this.ent(upgrade);
          rec = { num: 1, tipo: 48, x: Math.round(e.x), y: Math.round(e.y), kind: 8, flag: 1, transp: [upgrade] };
        } else {
          const tipo = this.wait(this.types.get(48).cost) < 0x78 && this.researched(p, 93) ? 48 : 47,
            at = this.solarSite(P.mainX, P.mainY) ?? { x: P.mainX, y: P.mainY };
          rec = { num: 1, tipo, x: at.x, y: at.y, state: 1, kind: 1 };
        }
        w.req = this.reqCreate(p, 5, rec);
        w.st = (stats.ratio < 0xc1) + 2;
        w.base = 0;
      } else if (w.st === 1) this.humanPower(w);
      else if (w.st === 2 || w.st === 3) {
        const r = this.req(w.req);
        if (!r) {
          w.st = robot ? 0 : 1;
          continue;
        }
        if (r.status === 2 || r.status === 4 || r.status === 3) {
          if (r.status === 3 && !(r.kind === 1 && !this.siteClear(r.x, r.y, this.maskClass(r.tipo)))) d.baseFree[w.base] = now + 0x96;
          this.reqRemove(p, 5, w.req);
          Object.assign(w, { req: 0, st: robot ? 0 : 1, base: -1 });
        }
      }
    }
    mod.prior = d.work.some(w => w.st === 3) ? 100 : 0x5a;
    this.energyDemolish();
  },
  // 0x4646e0: AI ticks until `cost` is affordable at the current net income.
  wait(cost) {
    const avail = this.credits() - this.P().commitCred,
      net = this.netIncome(this.aiCur);
    if (cost <= avail) return 0;
    if (net < 1) return 0x7fffffff;
    return Math.trunc(((cost - avail) * 60) / net);
  },
  // 0x42e690: a building's stored supply and demand, 0 outside a grid.
  plantSupply(e) {
    return this.grids().of[e.id] ? this.grids().sup[e.id] : 0;
  },
  plantDemand(e) {
    return this.grids().of[e.id] ? this.grids().dem[e.id] : 0;
  },
  gridRatio(supply, demand) {
    return demand ? Math.trunc((supply * 256) / demand) : 0xffff;
  },
  // 0x478790: robots share one wireless grid.
  robotPower() {
    let supply = 0,
      demand = 0;
    for (const e of this.live())
      if (e.owner === this.aiCur && this.type(e).kind === 1 && this.type(e).faction === 1 && !this.isConstructionSite(e)) {
        supply += this.plantSupply(e);
        demand += this.plantDemand(e);
      }
    return { ratio: this.gridRatio(supply, demand), supply, demand };
  },
  // 0x478360: a base's power, and its grids from the weakest.
  basePower(i) {
    const base = this.know(this.aiCur).bases[i];
    let supply = 0,
      demand = 0,
      gridless = false;
    const grids = [];
    for (const n of base?.nodes ?? []) {
      const e = this.ent(n.id);
      if (!e || this.type(e).faction !== 0) continue;
      supply += this.plantSupply(e);
      demand += this.plantDemand(e);
      if (e.grid === undefined || this.isConstructionSite(e)) {
        gridless = true;
        continue;
      }
      if (grids.some(g => g.id === e.grid) || grids.length >= 16) continue;
      const g = { id: e.grid, ratio: this.gridRatio(e.gridSupply, e.gridDemand), supply: e.gridSupply, demand: e.gridDemand };
      let j = grids.length;
      while (j > 0 && grids[j - 1].ratio > g.ratio) j--;
      grids.splice(j, 0, g);
    }
    const ratio = this.gridRatio(supply, demand);
    if (!gridless && grids.length && grids[0].ratio <= ratio)
      return { ratio: grids[0].ratio, supply: grids[0].supply, demand: grids[0].demand, grids, gridless };
    return { ratio, supply, demand, grids, gridless: true };
  },
  // 0x42e750: where a grid's consumers are, and how far they spread.
  gridInfo(grid) {
    const members = this.live().filter(e => e.grid === grid && !this.isConstructionSite(e));
    const main = members.filter(e => ![22, 23, 24].includes(e.type)),
      at = main.length ? main : members;
    if (!at.length) return null;
    const x = Math.round(at.reduce((s, e) => s + e.x, 0) / at.length),
      y = Math.round(at.reduce((s, e) => s + e.y, 0) / at.length);
    let r = 0;
    for (const e of at) r = Math.max(r, Math.abs(Math.round(e.x) - x), Math.abs(Math.round(e.y) - y));
    return { owner: at[0].owner, x, y, r };
  },
  // 0x42daa0: a building at (x, y) with this sight range would join the grids.
  linksGrids(x, y, range, a, b) {
    const reach = g => this.live().some(e => e.grid === g && !this.isConstructionSite(e) && this.type(e).faction === 0 && this.inRange({ x, y }, e, Math.min(range, this.sight(e))));
    return reach(a) && (!b || reach(b));
  },
  // Humans (0x477560 state 1): the weakest base gets a substation joining a richer grid, a
  // Nuclear upgrade of a Wind Power Plant, or a new plant on its grid.
  humanPower(w) {
    const P = this.P(),
      p = this.aiCur,
      d = P.d.energy,
      now = this.now(),
      k = this.know(p);
    let best = null,
      base = -1;
    this.clusters(p).forEach((b, i) => {
      if (d.baseFree[i] > now || !b.nodes.length || d.work.some(x => x.base === i)) return;
      const s = this.basePower(i);
      if (!best ? s.ratio < 0x11a : s.ratio < best.ratio || (s.ratio === best.ratio && best.demand < s.demand)) {
        best = s;
        base = i;
      }
    });
    if (!best) return;
    const nuclear = this.wait(this.types.get(23).cost) < 0x78,
      plant = () => (nuclear && this.researched(p, 13) ? 23 : 22),
      post = rec => {
        w.req = this.reqCreate(p, 5, rec);
        w.st = (best.ratio < 0xc1) + 2;
        w.base = base;
      };
    if (!best.gridless) {
      const first = this.gridInfo(best.grids[0].id);
      for (let l = 1; l < best.grids.length && first; l++) {
        const g = best.grids[l];
        if (g.supply + best.supply < g.demand + best.demand) continue;
        const info = this.gridInfo(g.id);
        if (!info) continue;
        const dist = Math.max(Math.abs(info.y - first.y), Math.abs(info.x - first.x));
        if (first.r + this.types.get(24).sightRange * 2 + info.r < dist) continue;
        const at = this.substationSite(Math.trunc((first.x + info.x) / 2), Math.trunc((first.y + info.y) / 2), g.id, best.grids[0].id);
        if (!at) continue;
        return post({ num: 1, tipo: 24, x: at.x, y: at.y, kind: 1 });
      }
      const up = nuclear ? this.upgradeable(best.grids[0].id) : 0;
      if (up) {
        const e = this.ent(up);
        return post({ num: 1, tipo: 23, x: Math.round(e.x), y: Math.round(e.y), kind: 8, flag: 1, transp: [up] });
      }
      const at = first && this.plantSite(first.x, first.y, first.r, best.grids[0].id);
      if (at) return post({ num: 1, tipo: plant(), x: at.x, y: at.y, state: 1, kind: 1 });
      d.baseFree[base] = now + 0x1c2;
      return;
    }
    for (const g of best.grids) {
      const up = nuclear ? this.upgradeable(g.id) : 0;
      if (up) {
        const e = this.ent(up);
        return post({ num: 1, tipo: 23, x: Math.round(e.x), y: Math.round(e.y), kind: 8, flag: 1, transp: [up] });
      }
      const info = this.gridInfo(g.id),
        at = info && this.plantSite(info.x, info.y, info.r, g.id);
      if (at) return post({ num: 1, tipo: plant(), x: at.x, y: at.y, state: 1, kind: 1 });
    }
    if (best.grids.length) d.baseFree[base] = now + 0x1c2;
  },
  // 0x478aa0: the best placed Wind Power Plant / Solar Collector of a grid to upgrade.
  upgradeable(grid) {
    const p = this.aiCur,
      robot = this.race(p);
    if (!this.aiState.difficulty || !this.researched(p, robot ? 93 : 13)) return 0;
    const type = robot ? 47 : 22;
    let best = -1,
      id = 0;
    for (const u of this.list(type)) {
      const e = this.ent(u);
      if (!e || e.grid !== grid) continue;
      const v = this.plantScore(Math.round(e.x), Math.round(e.y), 0, type);
      if (best < v) {
        best = v;
        id = u;
      }
    }
    return id;
  },
  // 0x478bf0: away from the map edge, close (ring) and high for wind/solar, far from enemies.
  plantScore(x, y, ring, type) {
    const ex = x >= this.map.width >> 1 ? this.map.width - x - 1 : x,
      ey = y >= this.map.height >> 1 ? this.map.height - y - 1 : y,
      edge = Math.min(ex, ey);
    let v = (edge < 0xc ? (0x30 - edge) * 0x14 : 0) + (0x100 - ring) * 100;
    if ((type === 22 || type === 47) && this.highGround(x, y)) v += 1000;
    return v + this.enemyDistance(x, y);
  },
  // 0x478ca0: a Transmission Substation near the midpoint that joins both grids.
  substationSite(x, y, a, b) {
    const at = this.siteSearch(x, y, 24);
    return this.linksGrids(at.x, at.y, this.types.get(24).sightRange, a, b) ? at : null;
  },
  // 0x478cf0: a plant site within the grid's spread that joins the grid.
  plantSite(x, y, r, grid) {
    const range = this.types.get(22).sightRange,
      cls = this.maskClass(22);
    let best = -1,
      at = null;
    for (let ring = 1; ring < r + range; ring++) {
      // Every entity siteClear could see from this ring's cells.
      const pool = this.buildingsNear(x, y, ring + 3);
      for (const [dx, dy] of this.ringOrder(ring)) {
        const cx = x + dx,
          cy = y + dy;
        if (!this.siteClear(cx, cy, cls, pool)) continue;
        const v = this.plantScore(cx, cy, ring, 22);
        if (best < v && this.linksGrids(cx, cy, range, grid, 0)) {
          best = v;
          at = { x: cx, y: cy };
        }
      }
    }
    return at;
  },
  // 0x478ea0: robots place Solar Collectors anywhere near the base (five rings past the first).
  solarSite(x, y) {
    const cls = this.maskClass(47);
    let best = -1,
      at = null,
      first = -1;
    for (let ring = 1; ring < this.map.width; ring++) {
      const pool = this.buildingsNear(x, y, ring + 3);
      for (const [dx, dy] of this.ringOrder(ring)) {
        const cx = x + dx,
          cy = y + dy;
        if (!this.siteClear(cx, cy, cls, pool)) continue;
        const v = this.plantScore(cx, cy, ring, 47);
        if (best < v) {
          best = v;
          at = { x: cx, y: cy };
          if (first === -1) first = ring;
        }
      }
      if (first !== -1 && first + 5 < ring) break;
    }
    return at;
  },
  // 0x479030 / 0x479200 (difficulty set): a surplus plant is demolished.
  energyDemolish() {
    if (!this.aiState.difficulty) return;
    const p = this.aiCur,
      d = this.P().d.energy.demolish,
      now = this.now();
    if (d.st === 1) {
      if (d.freeze > now) return;
      const id = this.surplusPlant();
      if (!id) return void (d.freeze = now + 0x4b);
      const e = this.ent(id);
      d.obj = id;
      d.req = this.reqCreate(p, 5, { num: 2, tipo: 0, transp: [id], x: Math.round(e.x), y: Math.round(e.y), kind: 8, flag: 1 });
      d.st = 2;
    } else if (d.st === 2) {
      const r = this.req(d.req);
      if (!r || r.status < 2 || r.status > 4) return;
      if (r.status === 3) d.freeze = now + 0x96;
      this.reqRemove(p, 5, d.req);
      Object.assign(d, { obj: 0, req: 0, st: 1 });
    }
  },
  surplusPlant() {
    const p = this.aiCur;
    const worst = (types, keep) => {
      let id = 0,
        v = 0x7fffffff;
      for (const t of types)
        for (const u of this.list(t)) {
          const e = this.ent(u);
          if (!e || !keep(e)) continue;
          const s = this.plantScore(Math.round(e.x), Math.round(e.y), 0, t);
          if (s < v) {
            v = s;
            id = u;
          }
        }
      return id;
    };
    if (this.race(p)) {
      const s = this.robotPower();
      if (s.ratio < 0x140) return 0;
      const keeps = e => e.grid !== undefined && (!s.demand || Math.trunc(((s.supply - this.plantSupply(e)) * 256) / s.demand) > 0x13f);
      return worst([47], keeps) || worst([48], keeps);
    }
    const d = this.P().d.energy,
      k = this.know(p);
    let wind = 0,
      nuke = 0;
    this.clusters(p).forEach((b, i) => {
      if (!b.nodes.length || d.work.some(w => w.base === i)) return;
      const s = this.basePower(i);
      if (s.ratio <= 0x13f || s.gridless) return;
      for (const g of s.grids) {
        const keeps = e => e.grid === g.id && (!g.demand || Math.trunc(((g.supply - this.plantSupply(e)) * 256) / g.demand) > 0x13f);
        wind ||= worst([22], keeps);
        nuke ||= worst([23], keeps);
      }
    });
    return wind || nuke;
  },

  // ---- module 8: maintenance (0x47ded0) --------------------------------------------------------
  aiMaintenance() {
    const P = this.P(),
      mod = P.mods[8];
    if (mod.state === 1) {
      if (P.agLev > 1) {
        Object.assign(mod, { state: 0xe, period: 6, prior: 0xf, intelTipo: 0xc, pesq: 0 });
        P.d.maint = { constr: [], veic: [], slider: 0 };
      } else mod.state = 0;
      return;
    }
    if (mod.state !== 0xe) return;
    this.maintenanceSlider();
    this.repairBuildings();
    this.repairRobots();
  },
  // 0x47e000 (hard): upkeep is switched off when short of income until units decay to 90%.
  maintenanceSlider() {
    if (this.aiState.difficulty !== 2) return;
    const d = this.P().d.maint,
      pl = this.players[this.aiCur],
      lowest = () => Math.min(100, ...this.live().filter(e => e.owner === this.aiCur && this.type(e).kind === 0).map(e => e.maint ?? 100));
    if (d.slider === 0) {
      if (this.netIncome(this.aiCur) < 0xfa) {
        pl.maintenanceSetting = 0;
        d.slider = 1;
      }
    } else if (d.slider === 1) {
      if (lowest() < 0x5b) {
        pl.maintenanceSetting = 100;
        d.slider = 2;
      }
    } else if (lowest() === 100) d.slider = 0;
  },
  // 0x47eb70: what repairing an entity is worth (buildings only without enemy units around).
  repairValue(e) {
    if (!e || this.type(e).faction !== this.race(this.aiCur)) return 0;
    const t = this.type(e),
      lost = e.maxHp - e.hp;
    if (t.kind === 0) {
      if (this.mark(e.id).alloc || lost <= 0 || this.isConstructionSite(e) || e.hologram || this.locked(e)) return 0;
      return Math.trunc((lost * t.cost) / e.maxHp);
    }
    if (lost <= 0 || this.locked(e) || this.isConstructionSite(e)) return 0;
    if (!this.race(this.aiCur) && this.areaStats(Math.round(e.x) >> 3, Math.round(e.y) >> 3).nEU) return 0;
    return Math.trunc(Math.trunc((lost * t.cost) / e.maxHp) / 0x14);
  },
  // 0x47e280: up to four building repairs while the budget allows.
  repairBuildings() {
    const P = this.P(),
      p = this.aiCur,
      d = P.d.maint;
    let budget = Math.trunc(this.credits() / 100) + this.netIncome(p);
    for (const w of d.constr) budget -= this.repairValue(this.ent(this.req(w.req)?.transp[0]));
    if (budget > 0xfa && d.constr.length < 4) {
      let best = 0,
        pick = null;
      for (const e of this.live()) {
        if (e.owner !== p || this.type(e).kind !== 1) continue;
        const v = this.repairValue(e);
        if (v < budget && best < v) {
          best = v;
          pick = e;
        }
      }
      if (best > 0) {
        const num = [12, 13, 14, 15, 36, 37, 38, 39].includes(pick.type) ? 2 : [16, 17, 22, 23, 40, 41, 47, 48].includes(pick.type) ? 1 : 3;
        d.constr.push({ req: this.reqCreate(p, 8, { num, tipo: pick.type, x: Math.round(pick.x), y: Math.round(pick.y), kind: 9, transp: [pick.id], flag: 1 }) });
      }
    }
    for (let i = 0; i < d.constr.length; i++) {
      const r = this.req(d.constr[i].req);
      if (!r || (r.status > 1 && r.status < 5)) {
        if (r) this.reqRemove(p, 8, d.constr[i].req);
        d.constr.splice(i--, 1);
      }
    }
  },
  // 0x47e540: robots send damaged units to a Recycle Facility.
  repairRobots() {
    const P = this.P(),
      p = this.aiCur,
      d = P.d.maint;
    if (!this.race(p)) return;
    let budget = Math.trunc(this.credits() / 100) + this.netIncome(p);
    for (const w of d.veic) budget -= this.repairValue(this.ent(this.req(w.req)?.transp[0]));
    if (budget > 400 && d.veic.length < 6) {
      let best = 0,
        pick = null;
      for (const e of this.live()) {
        if (e.owner !== p || this.type(e).kind !== 0) continue;
        const v = this.repairValue(e);
        if (v < budget && best < v) {
          best = v;
          pick = e;
        }
      }
      const f = pick && this.nearestOperational(45, Math.round(pick.x), Math.round(pick.y));
      if (best > 0 && f)
        d.veic.push({ st: 3, req: this.reqCreate(p, 8, { num: 2, x: Math.round(f.x), y: Math.round(f.y), kind: 5, transp: [pick.id], flag: 1 }) });
    }
    for (let i = 0; i < d.veic.length; i++) {
      const w = d.veic[i],
        r = this.req(w.req);
      let drop = !r;
      if (r && w.st === 3) {
        if (r.status === 2) {
          const u = this.ent(r.obj),
            f = u && this.nearestOperational(45, Math.round(u.x), Math.round(u.y));
          if (f && this.reach(u, Math.round(f.x), Math.round(f.y), -1)) {
            this.aiOrder(u, 0x47, Math.round(f.x), Math.round(f.y), f.id);
            w.st = 4;
          } else drop = true;
        } else drop = r.status === 3 || r.status === 4;
      } else if (r && w.st === 4) {
        if (r.status === 2) {
          const u = this.ent(r.obj);
          drop = !u || (u.order && u.order.kind !== 'repairUnit');
        } else drop = r.status === 3 || r.status === 4;
      }
      if (drop) {
        if (r) this.reqRemove(p, 8, w.req);
        d.veic.splice(i--, 1);
      }
    }
  },
  // 0x465880 / 0x465960: the nearest working building of a type.
  nearestOperational(type, x, y) {
    let best = null,
      d = 0x7fffffff;
    for (const id of this.list(type)) {
      const e = this.ent(id);
      if (!e || this.isConstructionSite(e) || this.locked(e)) continue;
      if (type === 20 && (e.power ?? 256) <= 0) continue;
      const dist = Math.abs(Math.round(e.x) - x) + Math.abs(Math.round(e.y) - y);
      if (dist < d) {
        d = dist;
        best = e;
      }
    }
    return best;
  },

  // ---- module 10: recycling (0x47ee70) ---------------------------------------------------------
  aiRecycle() {
    const P = this.P(),
      mod = P.mods[10];
    if (mod.state === 1) {
      if (P.agLev > 1) {
        Object.assign(mod, { state: 0x10, period: 6, prior: 0x23, intelTipo: 0xc, pesq: 0 });
        P.d.recycle = { tick: this.now(), req: 0, constr: [], veic: [] };
      } else mod.state = 0;
      return;
    }
    if (mod.state !== 0x10) return;
    this.recycleMarket();
    this.sellBuildings();
    this.sellUnits();
  },
  // 0x47efc0: research the Market / Recycle Facility, growing more eager, then obtain one.
  recycleMarket() {
    const P = this.P(),
      p = this.aiCur,
      mod = P.mods[10],
      d = P.d.recycle,
      robot = this.race(p),
      id = robot ? 84 : 4;
    if (!this.researched(p, id)) {
      if (!mod.pesq) {
        mod.pesq = id;
        mod.pesqPrior = this.researchPriority(id);
        d.tick = this.now();
      } else mod.pesqPrior = Math.trunc(((this.now() - d.tick) * 0x1e) / 6000) + this.researchPriority(id);
      return false;
    }
    mod.pesq = 0;
    mod.pesqPrior = 0;
    if (!d.req) {
      d.req = this.reqCreate(p, 10, { num: 1, x: 0, y: 0, kind: 3, tipo: robot ? 45 : 20 });
      return false;
    }
    const r = this.req(d.req);
    if (r.status === 3) this.reqRetry(d.req, 0xf);
    else if (r.status === 4) this.reqReset(d.req);
    return r.status === 2;
  },
  // 0x47fa40: how overdue an idle entity is for selling.
  sellValue(e) {
    const P = this.P(),
      p = this.aiCur,
      t = this.type(e),
      m = this.mark(e.id),
      income = this.netIncome(p),
      age = this.now() - m.lastUp;
    if (!this.race(p) && t.kind === 1 && this.areaStats(Math.round(e.x) >> 3, Math.round(e.y) >> 3).nEU) return 0;
    const free = !m.alloc && !m.use && e.hp > 0 && !this.isConstructionSite(e) && !this.locked(e);
    const type = e.type;
    if ((type >= 1 && type <= 10) || (type >= 26 && type <= 35)) {
      const market = this.req(P.d.recycle.req);
      if (!market || market.status !== 2 || !free || e.hologram) return 0;
      const count = this.list(type).length,
        limit = (this.race(p) ? AGE_ROBOT : AGE_HUMAN)[type] ?? 0;
      let v = ((income - 500) >> 1) + 600 - count * 20 - limit;
      if (t.faction === 0) v += (t.cost - this.sellPrice(e)) * 2;
      return Math.max(0, age - v);
    }
    if ([13, 14, 37, 38].includes(type)) {
      if (!free) return 0;
      let n = this.list(type).length;
      for (const w of P.d.recycle.constr) if (this.ent(this.req(w.req)?.transp[0])?.type === type) n--;
      if (n < 2) return 0;
      n = Math.min(n, 4);
      let v = income + 0x2134 - n * 800;
      if (e.gridDemand) v -= (0x100 - Math.trunc((e.gridSupply * 256) / e.gridDemand)) >> 1;
      return Math.max(0, age - v);
    }
    if ([15, 16, 17, 19, 39, 40, 41, 44].includes(type)) {
      if (!free) return 0;
      return Math.max(0, age - (((income - 500) >> 1) + 600));
    }
    if (TOWERS.has(type)) {
      if (!free) return 0;
      const buildings = this.live().filter(o => o.owner === p && this.type(o).kind === 1).length;
      if (buildings - P.d.recycle.constr.length <= 0x60) return 0;
      let v = 2000;
      for (const id of this.list(type)) {
        const o = this.ent(id);
        if (!o) continue;
        const dist = Math.max(Math.abs(Math.round(o.y) - Math.round(e.y)), Math.abs(Math.round(o.x) - Math.round(e.x)));
        if (dist < 16) v += 16 - dist;
      }
      return v;
    }
    return 0;
  },
  // 0x47f230: up to three idle buildings are demolished.
  sellBuildings() {
    const P = this.P(),
      p = this.aiCur,
      d = P.d.recycle,
      robot = this.race(p);
    if (d.constr.length < 3) {
      let best = 0,
        pick = null;
      for (let t = robot ? 36 : 12; t <= (robot ? 48 : 24); t++)
        for (const id of this.list(t)) {
          const e = this.ent(id),
            v = e ? this.sellValue(e) : 0;
          if (best < v) {
            best = v;
            pick = e;
          }
        }
      if (best > 0)
        d.constr.push({ st: 0, req: this.reqCreate(p, 10, { num: 2, tipo: 0, x: Math.round(pick.x), y: Math.round(pick.y), kind: 8, transp: [pick.id], flag: 1 }) });
    }
    for (let i = 0; i < d.constr.length; i++) {
      const r = this.req(d.constr[i].req);
      if (!r || (r.status > 1 && r.status < 5)) {
        if (r) this.reqRemove(p, 10, d.constr[i].req);
        d.constr.splice(i--, 1);
      }
    }
  },
  // 0x47f470: up to six idle, obsolete units are sold at the Market / recycled.
  sellUnits() {
    const P = this.P(),
      p = this.aiCur,
      d = P.d.recycle,
      robot = this.race(p),
      marketType = robot ? 45 : 20;
    if (d.veic.length < 6) {
      let best = 0,
        pick = null;
      for (let t = robot ? 25 : 0; t <= (robot ? 35 : 10); t++) {
        if (!this.unlocked(p, t)) continue;
        for (const id of this.list(t)) {
          const e = this.ent(id),
            v = e ? this.sellValue(e) : 0;
          if (best < v) {
            best = v;
            pick = e;
          }
        }
      }
      const market = pick && this.nearestOperational(marketType, Math.round(pick.x), Math.round(pick.y));
      if (best > 0 && market)
        d.veic.push({ st: 1, req: this.reqCreate(p, 10, { num: 2, x: Math.round(market.x), y: Math.round(market.y), kind: 5, transp: [pick.id], flag: 1 }) });
    }
    for (let i = 0; i < d.veic.length; i++) {
      const w = d.veic[i],
        r = this.req(w.req);
      let drop = !r;
      if (r && w.st === 1) {
        if (r.status === 2) {
          const u = this.ent(r.obj),
            m = u && this.nearestOperational(marketType, Math.round(u.x), Math.round(u.y));
          if (!m || !this.reach(u, Math.round(m.x), Math.round(m.y), -1)) drop = true;
          else {
            this.aiOrder(m, robot ? 0xc4 : 0xa5, 0, 0, u.id);
            w.st = 2;
          }
        } else drop = r.status === 3 || r.status === 4;
      } else if (r && w.st === 2) {
        if (r.status !== 2) drop = r.status === 3 || r.status === 4;
        else drop = this.ent(r.obj)?.order?.kind !== 'sell';
      }
      if (drop) {
        if (r) this.reqRemove(p, 10, w.req);
        d.veic.splice(i--, 1);
      }
    }
  },

  // ---- module 11: diplomacy (0x480140) -----------------------------------------------------------
  // 0x480970: each player's strength — its known own mines' ore value (4 per point, 2000 above
  // 500), credits (2000 per 75 000), ground and air units (2000 per 150 humans / 100 robots) and
  // buildings (1000 per 100), each capped — and each player's side: allies in full, neutrals half.
  sideStrengths() {
    const own = Array(8).fill(0),
      side = Array(8).fill(0);
    for (const { id: p, defeated } of this.players) {
      if (defeated) continue;
      let ore = 0;
      for (const m of this.know(p).mines) if (m.owner === p) ore += oreValue(m.rich, m.ore);
      const credits = Math.floor(this.players[p].credits),
        units = this.typeCount(0x35, p) + this.typeCount(0x34, p),
        cap = this.players[p].faction === 1 ? 100 : 150,
        buildings = this.typeCount(0x36, p);
      own[p] =
        (ore > 500 ? 2000 : Math.trunc(ore * 4)) +
        (credits < 75001 ? Math.trunc((credits * 2000) / 75000) : 2000) +
        (units <= cap ? Math.trunc((units * 2000) / cap) : 2000) +
        (buildings < 101 ? Math.trunc((buildings * 1000) / 100) : 1000);
    }
    for (let q = 0; q < this.players.length; q++)
      for (let p = 0; p < this.players.length; p++) {
        const r = this.relation(p, q);
        if (r === 2) side[q] += own[p];
        else if (r === 1) side[q] += Math.trunc(own[p] / 2);
      }
    return side;
  },
  // 0x480c50: two computer players (level 2 or more) at war may ally when everyone friendly
  // with either is a computer player too and each still has at least two enemies. Players whose
  // diplomacy an event locked (+0xdce6) take no part.
  mayAlly(c, d) {
    const lev = p => (this.players[p].diplomacyLocked ? 0 : (this.aiState?.pl[p]?.agLev ?? 0));
    if (this.players[c].defeated || this.players[d].defeated || this.relation(c, d) !== 0) return false;
    if (lev(c) < 2 || lev(d) < 2) return false;
    let ec = 0,
      ed = 0;
    for (const { id: w, defeated } of this.players) {
      if (defeated) continue;
      if (w !== c && this.relation(c, w) !== 0 && !lev(w)) return false;
      if (w !== d && this.relation(d, w) !== 0 && !lev(w)) return false;
      if (this.relation(c, w) === 0) ec++;
      if (this.relation(d, w) === 0) ed++;
    }
    return ec > 1 && ed > 1;
  },
  // 0x480250: once 9000 − (strongest − weakest side) / 2 ticks have passed, the two weakest
  // sides that together are still weaker than the strongest, may ally and are at war with it ally
  // — the computer player of the weaker one makes everyone allied to each side allies (stances
  // set both ways, unannounced).
  aiAlliances() {
    if (this.players[this.aiCur].diplomacyLocked) return;
    const p = this.aiCur,
      side = this.sideStrengths(),
      left = [...side],
      order = [];
    for (;;) {
      let best = 0,
        at = 0;
      for (let q = 0; q < this.players.length; q++)
        if (best < left[q]) [best, at] = [left[q], q];
      if (!best) break;
      order.push(at);
      left[at] = 0;
    }
    if (!order.length || 9000 - ((side[order[0]] - side[order.at(-1)]) >> 1) > this.now()) return;
    let c = -1,
      d = -1;
    search: for (let i = order.length - 1; i > 0; i--)
      for (let j = i - 1; j > 0; j--)
        if (side[order[j]] + side[order[i]] < side[order[0]] && this.mayAlly(order[i], order[j]) &&
          this.relation(order[0], order[j]) === 0) {
          [c, d] = [order[i], order[j]];
          break search;
        }
    if (c !== p) return;
    for (let u = 0; u < this.players.length; u++)
      if (this.relation(u, c) === 2)
        for (let v = 0; v < this.players.length; v++)
          if (this.relation(v, d) === 2 && this.relation(v, u) !== 2) {
            this.setStance(u, v, 2, false);
            this.setStance(v, u, 2, false);
          }
  },
  // 0x4804d0: credits shared with poor allies.
  aiDiplomacy() {
    const P = this.P(),
      p = this.aiCur,
      mod = P.mods[11];
    if (mod.state === 1) {
      if (P.agLev > 1) {
        Object.assign(mod, { state: 0x11, period: 10, prior: 0x32, intelTipo: 0xc, pesq: 0 });
        P.d.diplo = { credPl: Array(8).fill(0), freeze: 0, req: 0, st: 0 };
      } else mod.state = 0;
      return;
    }
    if (mod.state !== 0x11) return;
    this.aiAlliances();
    const d = P.d.diplo,
      now = this.now(),
      wealth = o => this.netIncome(o) * 2 - 1000 - (this.aiState.pl[o] ? this.aiState.pl[o].commitCred : 0) + this.credits(o);
    if (d.st === 0) {
      if (d.freeze > now) return;
      const mine = wealth(p);
      if (mine < 10000) return void (d.freeze = now + 0x2ee);
      let pool = Math.min(65000, Math.trunc((mine * 0xf) / 100)),
        need = 0;
      d.credPl.fill(0);
      for (let o = 0; o < this.players.length; o++) {
        if (o === p || this.players[o].defeated || this.relation(o, p) !== 2) continue;
        const w = wealth(o);
        if (w < 4000) {
          d.credPl[o] = 4000 - w;
          need += 4000 - w;
        }
      }
      if (!need) return void (d.freeze = now + 0x2ee);
      for (let o = 0; o < 8; o++) if (d.credPl[o]) d.credPl[o] = Math.trunc((d.credPl[o] * pool) / need);
      for (let o = 0; o < 8; o++)
        if (d.credPl[o]) {
          pool -= d.credPl[o] % 100;
          d.credPl[o] -= d.credPl[o] % 100;
        }
      d.req = this.reqCreate(p, 11, { num: 1, credits: pool, kind: 0 });
      d.st = 1;
    } else if (d.st === 1) {
      const r = this.req(d.req);
      if (r?.status === 2 && r.credits < this.credits()) {
        for (let o = 0; o < 8; o++)
          if (d.credPl[o] > 0 && !this.players[o]?.defeated && this.relation(o, p) === 2)
            this.transferCredits(p, o, d.credPl[o]);
      } else if (r?.status !== 3) return;
      this.reqRemove(p, 11, d.req);
      d.freeze = now + 0x2ee;
      d.st = 0;
    }
  },
};

// Depot site rings around a mine (0x55d940, groups of 4, 8, 8, 4, 4, 8, 8, 8).
const DEPOT_RING = [
  0, -4, 4, 0, 0, 4, -4, 0, 2, -3, 3, -2, 3, 2, 2, 3, 2, -3, -3, 2, -3, -2, -2, -3, 1, -4, 4, -1,
  4, 1, 1, 4, -1, 4, -4, 1, -4, -1, -1, -4, 3, -3, 3, 3, -3, 3, -3, -3, 0, -5, 5, 0, 0, 5, -5, 0,
  2, -4, 4, -2, 4, 2, 2, 4, -2, 4, -4, 2, -4, -2, -2, -4, 1, -5, 5, -1, 5, 1, 1, 5, -1, 5, -5, 1,
  -5, -1, -1, -5, 3, -4, 4, -3, 4, 3, 3, 4, -3, 4, -4, 3, -4, -3, -3, -4,
];
// Idle ages before selling a unit type (0x55dd30 humans, 0x55dcf8 robots).
const AGE_HUMAN = [0, 0, 50, 40, 10, 20, 5, 0, 0, 10, 0];
const AGE_ROBOT = { 26: 40, 27: 30, 28: 10, 29: 10, 30: 0, 31: 0, 32: 0, 33: 10, 34: 0, 35: 0 };
