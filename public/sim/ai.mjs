// Computer opponent, ported from the native AI (0x45c7a0–0x480c50, object DAT_00596ed8).
// One AI tick serves the next of the 8 player slots in turn (0x45cc90) on 8 of every 15
// simulation ticks (scheduler table 0x55e958, task 0x67). A computer player runs up to 12
// modules (0x4704c0) whose period divides its tick count. Modules post *requests* (build a
// structure, obtain a unit, …) that a planner (0x45cf50) expands into chains of dependencies
// (unit ← factory ← builder …) and executes with ordinary orders; a stride scheduler (0x460bb0)
// admits one request per tick, weighting modules by priority. See docs/MECHANICS.md ("AI").
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS, BUILD_LIST, MINE, SCRAPS, clamp } from './rules.mjs';
import { DIR_DX, DIR_DY } from './movement.mjs';
import { TOWERS, qi } from './ai-knowledge.mjs';
import { ring } from './pathfinding.mjs';
import { knobs } from './ai-tuning.mjs';

export const MODULES = 16,
  WORKS = 16,
  DEPTH = 12;
// Request kinds (+0x19): 0 credit reservation, 1 build tipo at (x, y), 2 obtain a unit of tipo,
// 3 obtain a building of tipo, 4 a worker builds/repairs/demolishes for its parent, 5 use the
// entity transp[0], 6 group of requests, 7 transport, 8 replace (demolish) transp[0] with tipo,
// 9 repair transp[0]. Status (+0x1a): 0 waiting, 1 admitted, 2 done, 3 failed, 4 group done,
// 5 cancelled, 6 retry later (timeOut counts down).
export const newRec = (o = {}) => ({
  num: 0, id: 0, obj: 0, transp: [], tipo: 0, credits: 0, timeOut: 0, kind: 0, status: 0,
  state: 0, nMod: 0, x: 0, y: 0, flag: 0, ...o,
});
const copyRec = r => ({ ...r, transp: [...r.transp] });
// Footprint masks with any cell set (movement.mjs cells() treats an empty mask as one cell).
const hasFootprint = new WeakMap();
// Placement masks 0x55cbbc (7×7, row = dy + 3): 1 must be clear ground, 2 no foreign object.
const MASKS = [
  '0000000000000000222000021200002220000000000000000',
  '0000000000000000222000020200002220000000000000000',
  '0000000001110001111100111110011111000111000000000',
  '0000000001110001101100100010011011000111000000000',
  '0011100011111011111111111111111111101111100011100',
].map(s => [...s].map(Number));
const KERNEL5 = [1, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1, 2, 3, 2, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 1];
const NEAR9X = [0, 0, 1, 1, 1, 0, -1, -1, -1],
  NEAR9Y = [0, -1, -1, 0, 1, 1, 1, 0, -1];
// Air route (0x463db0): exit weights per neighbour direction and exit points inside a quad.
const ROUTE_W = [
  [1, 1, 1, 1, 1, 1, 1, 1],
  [3, 0, 0, 0, 0, 0, 3, 3],
  [3, 3, 3, 0, 0, 0, 0, 0],
  [0, 0, 3, 3, 3, 0, 0, 0],
  [0, 0, 0, 0, 3, 3, 3, 0],
];
const ROUTE_X = [4, 0, 7, 7, 0],
  ROUTE_Y = [4, 0, 0, 7, 7],
  ROUTE_ORDER = [0, 2, 4, 6, 1, 3, 5, 7];
const HUMAN = 0,
  ROBOT = 1;

export const ai = {
  // ---- state ----------------------------------------------------------------------------------
  aiPlayer(p) {
    return this.ai && p !== this.player && p < this.players.length && !!this.aiState?.pl[p];
  },
  race(p) {
    return this.players[p]?.faction === 1 ? ROBOT : HUMAN;
  },
  // Native 0x45c7a0 / 0x45c8f0 (battle start): agLev 5 for each computer player, empty modules
  // (period 1, intel state 0xc), request ids 1…0xfff, and per-type lists of the player's objects.
  aiInit() {
    const s = (this.aiState = {
      cur: 7,
      // Trained (3) plays Hard; its difference is in each player's knobs.
      difficulty: Math.min(this.difficulty ?? 1, 2),
      numIa: 0,
      total: 0,
      free: [],
      reqs: {},
      marks: {},
      pl: [],
    });
    for (let id = 0xfff; id >= 1; id--) s.free.push(id);
    for (let p = 0; p < 8; p++) {
      if (p >= this.players.length || p === this.player) {
        s.pl[p] = null;
        continue;
      }
      s.numIa++;
      s.pl[p] = {
        agLev: 5, mainX: 0, mainY: 0, mainBase: 0xff, contPer: 0, commitCred: 0,
        mods: Array.from({ length: MODULES }, () => ({
          pesqPrior: 0, pesq: 0, intelPrior: 0, intelSt: 0, intelTipo: 0xc, intelX: 0, intelY: 0,
          intelPl: 0, state: 0, prior: 0, hist: 0, numReq: 0, list: [], period: 1,
        })),
        work: Array(WORKS).fill(null),
        orf: Array(WORKS).fill(null),
        sorted: [],
        lists: {},
        d: {},
        tune: knobs(this.difficulty ?? 1, this.aiParams?.[p], this.race(p)),
      };
      s.pl[p].mods[0].state = 1;
    }
    for (const e of this.live()) if (s.pl[e.owner] && e.type < 0x34) this.aiListAdd(e.owner, e.id, e.upgrading ? -1 : 0);
  },
  // Saves from before per-player knobs get their difficulty's native ones.
  tune(p = this.aiCur) {
    const P = this.P(p);
    if (!P.tune?.prior) P.tune = knobs(this.aiState.difficulty, P.tune);
    return P.tune;
  },
  P(p = this.aiCur) {
    return this.aiState.pl[p];
  },
  mark(id) {
    return (this.aiState.marks[id] ??= { use: 0, alloc: 0, lastUp: -1 });
  },
  touch(id) {
    this.mark(id).lastUp = this.tickCount;
  },
  list(type, p = this.aiCur) {
    return (this.P(p).lists[type] ??= []);
  },
  // Object list insert at the head (0x45c8f0 / 0x4663f0).
  aiListAdd(p, id, alloc = 0) {
    const e = this.byId(id),
      m = this.mark(id);
    m.use = alloc;
    m.alloc = alloc;
    m.lastUp = this.tickCount;
    const l = this.list(e.type === 51 ? 51 : e.type, p);
    if (!l.includes(id)) l.unshift(id);
  },
  // 0x464b20.
  aiListRemove(p, id, type) {
    const l = this.P(p)?.lists[type];
    if (!l || !l.includes(id)) return;
    l.splice(l.indexOf(id), 1);
    this.aiState.marks[id] = { use: 0, alloc: 0, lastUp: -1 };
  },
  req(id) {
    return this.aiState.reqs[id];
  },
  ent(id) {
    return id ? this.entity(id) : null;
  },
  cell(e) {
    return { x: Math.round(e.x), y: Math.round(e.y) };
  },
  credits(p = this.aiCur) {
    return Math.floor(this.players[p].credits);
  },
  now() {
    return this.tickCount;
  },
  rand(n) {
    return n > 0 ? this.random(n) : 0;
  },

  // ---- scheduling -----------------------------------------------------------------------------
  // Task 0x67 runs on 8 of the 15 scheduler slots; each serves the next player slot.
  aiTick() {
    if (!this.ai) return;
    if (!this.aiState) this.aiInit();
    if ((this.tickCount % 15) % 2 !== 0) return;
    const s = this.aiState;
    s.cur = s.cur < 7 ? s.cur + 1 : 0;
    const P = s.pl[s.cur];
    if (!P || !P.agLev || this.players[s.cur]?.defeated) return;
    this.aiCur = s.cur;
    this.aiTimeouts();
    this.aiPlan();
    P.contPer++;
    for (let m = 0; m < MODULES; m++) {
      const mod = P.mods[m];
      if (mod.state && P.contPer % mod.period === 0) this.aiModule(m);
    }
  },
  // Dispatcher 0x4704c0.
  aiModule(m) {
    const f = [
      'aiMaster', 'aiResearch', 'aiIntel', 'aiRecon', 'aiMining', 'aiEnergy', 'aiDefence',
      'aiAuxDefence', 'aiMaintenance', 'aiAttack', 'aiRecycle', 'aiDiplomacy',
    ][m];
    if (f) this[f]();
    else this.P().mods[m].state = 0;
  },
  // Native 0x45cd40: requests waiting too long fail (600 ticks); retries count down; orphans
  // time out after 150; admitted work counts its waiting dependencies.
  aiTimeouts() {
    const P = this.P();
    for (const mod of P.mods) {
      let first = true,
        num = 0;
      for (const id of [...mod.list]) {
        const r = this.req(id);
        if (first) {
          if (r.status === 2) continue;
          first = false;
          num = r.num;
        }
        if (r.num !== num) break;
        if (r.status < 2) {
          if (++r.timeOut > 599) {
            r.status = 3;
            r.timeOut = 0;
            const w = P.work.find(w => w && w[0].id === id);
            if (w) w[0].status = 5;
          }
        } else if (r.status === 6 && --r.timeOut === 0) r.status = 0;
      }
    }
    for (const o of P.orf) if (o && ++o[0].timeOut > 0x95) o[0].status = 3;
    for (const w of P.work) if (w) for (const s of w) if (s.status === 0 || s.status === 1) s.timeOut++;
  },
  // Native 0x45cf50.
  aiPlan() {
    const P = this.P();
    this.aiMainBase(this.aiCur);
    for (const i of [...P.sorted]) if (P.work[i]) this.workAdvance(P.work[i], i);
    for (let i = 0; i < WORKS; i++) if (P.orf[i]) this.orfTick(i);
    this.aiAdmit();
  },
  // 0x45cff0: admitted work by its module's priority, highest first.
  aiSortWork() {
    const P = this.P();
    P.sorted = [];
    for (let i = 0; i < WORKS; i++) {
      if (!P.work[i]) continue;
      const prior = P.mods[P.work[i][0].nMod].prior;
      let j = 0;
      while (j < P.sorted.length && P.mods[P.work[P.sorted[j]][0].nMod].prior >= prior) j++;
      P.sorted.splice(j, 0, i);
    }
  },

  // ---- requests -------------------------------------------------------------------------------
  // Native 0x464d40: posts a request in the module's list, sorted by num (after equal ones).
  reqCreate(p, m, rec) {
    const s = this.aiState;
    if (!s.free.length) return 0;
    const id = s.free.pop(),
      mod = s.pl[p].mods[m];
    s.total++;
    if (s.freed) delete s.freed[id];
    s.reqs[id] = newRec({
      ...rec,
      transp: [...(rec.transp ?? [])],
      status: rec.status === 6 ? 6 : 0,
      obj: 0,
      nMod: m,
    });
    let i = 0;
    while (i < mod.list.length && this.req(mod.list[i]).num <= rec.num) i++;
    mod.list.splice(i, 0, id);
    mod.numReq++;
    return id;
  },
  // Native 0x464f10.
  reqRemove(p, m, id) {
    const r = this.req(id),
      P = this.aiState.pl[p];
    if (!r) return;
    if (r.kind === 4 && r.obj && r.status === 2) this.aiIdle(r.obj);
    else if (r.kind === 5 && m !== 7 && this.mark(r.transp[0]).alloc === id) this.aiIdle(r.transp[0]);
    this.release(r.obj, id);
    const mod = P.mods[m];
    if (mod.list.includes(id)) {
      mod.list.splice(mod.list.indexOf(id), 1);
      mod.numReq--;
      this.aiState.free.push(id);
      this.aiState.total--;
      // Natively the record stays in its slot until reused: a work stack whose root status was
      // overwritten after the removal (steal, 0x464810) still completes into it.
      (this.aiState.freed ??= {})[id] = r;
      delete this.aiState.reqs[id];
    }
    if (r.kind === 0 && r.status === 2) P.commitCred -= r.credits;
    const w = P.work.find(w => w && w[0].id === id);
    if (w) w[0].status = 5;
  },
  // Native 0x465140: a request moves to a new num.
  reqResort(p, m, id, num) {
    const mod = this.aiState.pl[p].mods[m];
    if (!mod.list.includes(id)) return;
    mod.list.splice(mod.list.indexOf(id), 1);
    this.req(id).num = num;
    let i = 0;
    while (i < mod.list.length && this.req(mod.list[i]).num <= num) i++;
    mod.list.splice(i, 0, id);
  },
  // Common module idiom: a single request's status drives retries.
  reqRetry(id, ticks) {
    const r = this.req(id);
    r.x = 0;
    r.y = 0;
    r.status = 6;
    r.timeOut = ticks;
  },
  reqReset(id) {
    const r = this.req(id);
    r.x = 0;
    r.y = 0;
    r.status = 0;
    r.timeOut = 0;
  },
  // Native 0x45d450: an entity stops serving a request; one the planner ever touched gets the
  // plain options back unless the request ended as a group.
  release(obj, id) {
    if (!obj) return;
    const m = this.mark(obj);
    if (m.alloc === id) {
      m.alloc = 0;
      m.lastUp = this.tickCount;
    }
    if (m.use === id) {
      m.use = 0;
      m.lastUp = this.tickCount;
    }
    if (m.lastUp !== -1 && this.req(id)?.status !== 4) this.aiOptions(obj, 0);
  },
  // Order 0x1a as the computer issues it (0x45d450, 0x474230): a retreat level, help range 100,
  // automatic ability, and the given retreat point (else the current one).
  aiOptions(id, retreat, point) {
    const e = this.ent(id);
    if (e) this.setAdvancedOptions([id], { retreat, help: 100, auto: true, point: point ?? e.options?.point ?? null }, e.owner);
  },
  // Native 0x462c50: a released unit joins the auxiliary defence queue, else stops.
  aiIdle(id) {
    const e = this.ent(id);
    if (!e || this.type(e).kind !== 0) return;
    const P = this.P(e.owner);
    if (P && P.mods[7].state === 0xd && (P.d.queue ??= []).length < 0x20) {
      P.d.queue.push(id);
      return;
    }
    this.aiOrder(e, 1);
  },

  // ---- planner --------------------------------------------------------------------------------
  // Native 0x45d120: walks a work stack from the top; satisfied records hand their result to
  // their parent, unsatisfied ones expand into a dependency, the deepest is executed.
  workAdvance(w, wi) {
    const P = this.P();
    let j = 0;
    for (let guard = 0; guard < 64; guard++) {
      const s = w[j];
      if (s.status === 2) {
        if (this.workExecute(w, j) === 3) this.workFail(wi);
        return;
      }
      if (s.status === 5) {
        this.workTrim(w, 0);
        this.release(w[0].obj, w[0].id);
        return this.workClear(wi);
      }
      if (s.status === 4) {
        if (s.kind === 3) s.x = s.y = 0;
        s.status = 0;
      } else if (s.status !== 0 && s.status !== 1) return; // never reached natively (it spins)
      if (this.workCheck(w, j)) {
        this.workTrim(w, j);
        if (j !== 0) {
          s.status = 2;
          w[j - 1].status = 0;
          if (this.workExecute(w, j) === 3) this.workFail(wi);
          return;
        }
        const r = this.req(w[0].id) ?? this.aiState.freed?.[w[0].id] ?? newRec();
        r.status = 2;
        r.obj = w[0].obj;
        r.x = w[0].x;
        r.y = w[0].y;
        if (w[0].kind === 2) {
          if (r.flag && !this.mark(r.obj).alloc) this.aiIdle(r.obj);
        } else if (w[0].kind === 4) {
          if (r.flag) this.aiIdle(r.obj);
        } else if (w[0].kind === 6) {
          const notDone = w[0].transp.filter(t => this.req(t)?.status !== 2).length;
          if (notDone === w[0].transp.length) r.status = 4;
        }
        return this.workClear(wi);
      }
      const { code, rec } = this.workExpand(w, j);
      if (code === 0) return this.workTrim(w, j);
      if (code === 3) return this.workFail(wi);
      if (!w[j + 1] || !this.workMerge(w[j + 1], rec)) {
        this.workTrim(w, j);
        w[j + 1] = rec;
        s.status = 0;
      }
      j++;
    }
  },
  workClear(wi) {
    const P = this.P();
    P.commitCred -= P.work[wi][0].credits;
    P.work[wi] = null;
    this.aiSortWork();
  },
  // Native 0x45d3c0.
  workFail(wi) {
    const P = this.P(),
      w = P.work[wi];
    this.workTrim(w, 0);
    const r = this.req(w[0].id);
    if (r) r.status = 3;
    this.release(w[0].obj, w[0].id);
    this.workClear(wi);
  },
  // Native 0x45d540: records below `j` are dropped, releasing what they held (a factory busy
  // producing or a worker building for them becomes an orphan instead, 0x4608d0).
  workTrim(w, j) {
    for (let k = j + 1; k < w.length; k++) {
      const s = w[k],
        e = this.ent(s.obj);
      if (s.kind === 3) {
        if ((s.status <= 1 || s.status === 4) && s.obj && !this.workHolds(w, k)) this.free(s.obj);
        if (s.status === 2 && !(e?.queue?.length && this.orphan(w, k - 1)) && !this.workHolds(w, k)) this.free(s.obj);
      } else if (s.kind === 4) {
        if ((s.status === 0 || s.status === 1) && s.obj) {
          if (!this.workHolds(w, k)) this.free(s.obj);
          if (e) this.aiIdle(s.obj);
        } else if (s.status === 2 && s.obj) {
          const site = this.ent(e?.order?.targetId);
          const busy =
            (s.state === 2 && e?.order?.kind === 'build' && this.isConstructionSite(site)) ||
            (s.state === 3 && e?.order?.kind === 'demolish');
          if ((s.state === 2 || s.state === 3) && busy && this.orphan(w, k - 1)) continue;
          if (!this.workHolds(w, k)) this.free(s.obj);
          this.aiIdle(s.obj);
        } else if (s.status === 4 && (s.state === 2 || s.state === 3)) this.orphan(w, k - 1);
      } else if (s.kind === 7) this.trimTransport(w, k, s, e);
    }
    w.length = j + 1;
  },
  free(id) {
    const m = this.mark(id);
    m.alloc = 0;
    m.lastUp = this.tickCount;
  },
  // 0x462c00: an earlier record already holds the same object.
  workHolds(w, k) {
    for (let i = k - 1; i >= 0; i--) if (w[i].obj === w[k].obj) return true;
    return false;
  },
  trimTransport(w, k, s, carrier) {
    const unload = () => {
      if (carrier) this.aiOrder(carrier, this.race(carrier.owner) ? 0x43 : 0x16, Math.round(carrier.x), Math.round(carrier.y) + 2);
    };
    if (s.status === 2) {
      if (s.state !== 0xc && s.transp.length && s.transp.some(p => this.transportOf(p)) && this.orphan(w, k - 1)) return;
      if (s.state === 5 || s.state === 6) {
        this.free(s.obj);
        this.aiIdle(s.obj);
      } else if (s.state >= 7 && s.state <= 9) {
        unload();
        this.free(s.obj);
      } else if (s.state === 10 || s.state === 11) {
        this.free(s.obj);
        if (!carrier?.passengers?.length) this.aiIdle(s.obj);
      } else if (s.state === 0xc && s.obj && s.transp.length) this.dropFromCarrier(s);
    } else if (s.status === 4 && s.obj) {
      if (s.state !== 0xc) {
        if (s.transp.some(p => this.transportOf(p)) && this.orphan(w, k - 1)) return;
        unload();
        this.free(s.obj);
        this.aiOrder(carrier, 0);
      } else this.dropFromCarrier(s);
    }
  },
  dropFromCarrier(s) {
    const f = this.carrierRec(s.obj),
      carrier = this.ent(s.obj);
    if (!f || carrier?.passengers?.includes(s.transp[0])) return;
    const i = f.transp.indexOf(s.transp[0]);
    if (i >= 0) f.transp.splice(i, 1);
  },
  // Native 0x4608d0: keeps a factory producing / a worker building after its request is gone.
  orphan(w, j) {
    const P = this.P(),
      i = P.orf.findIndex(o => !o);
    if (i < 0) return false;
    const marker = 0x8000 + i,
      o = [copyRec(w[j]), copyRec(w[j + 1])];
    o[0].id = o[1].id = marker;
    o[0].timeOut = o[1].timeOut = o[1].kind === 3 ? 0x87 : 0;
    o[0].credits = 0;
    if (o[1].kind === 7) {
      o[0].status = 1;
      o[1].status = 2;
    }
    o[0].obj = 0;
    if (o[1].obj) {
      this.mark(o[1].obj).alloc = marker;
      this.touch(o[1].obj);
    }
    P.orf[i] = o;
    return true;
  },
  // Native 0x4609d0.
  orfTick(i) {
    const P = this.P(),
      o = P.orf[i],
      [r0, r1] = o,
      e = this.ent(r1.obj);
    if (r1.kind === 3) {
      if (e?.queue?.length) {
        if (r0.status !== 3) return;
        this.aiOrder(e, 0x89);
      }
    } else if (r1.kind === 4) {
      if (r0.status !== 3) {
        if (!r1.obj) {
          if (this.quadSafety(r0.x >> 3, r0.y >> 3) >= 0) {
            if (!this.workCheck(o, 1)) return;
            r1.status = 2;
            r0.status = 0;
            this.workExecute(o, 1);
            return;
          }
        } else if (e?.order?.kind === 'construct' || e?.order?.kind === 'build' || e?.order?.kind === 'demolish') return;
      }
    } else if (r1.kind === 7) {
      if (r1.obj && r1.transp.length && r0.status !== 3) return void this.workExecute(o, 1);
    }
    this.orfRelease(i);
    P.orf[i] = null;
  },
  // 0x460b40.
  orfRelease(i) {
    const o = this.P().orf[i];
    if (o?.[1].obj) {
      this.mark(o[1].obj).alloc = 0;
      this.touch(o[1].obj);
      this.aiIdle(o[1].obj);
    }
  },
  // Native 0x460bb0 / 0x460f80: one request per tick enters a free work slot. Each module offers
  // its cheapest admissible request among the first waiting ones; a module scores
  // prior/Σprior + hist, the best affordable one (or the best free one) wins, every candidate's
  // hist grows by its share and the winner's drops by one. Modules of priority ≥ 100 go alone.
  // Shares use the priority scaled by the Trained knob (×1 natively).
  aiAdmit() {
    const P = this.P(),
      scale = this.tune().prior,
      share = m => P.mods[m].prior * scale[m];
    const slot = P.work.findIndex(w => !w);
    if (slot < 0) return;
    const cand = [];
    let sum = 0,
      urgent = false;
    for (let m = 0; m < MODULES; m++) {
      const mod = P.mods[m];
      if (!mod.state || !mod.prior) continue;
      let first = true,
        num = 0,
        best = 0,
        cost = 0xffff;
      for (const id of mod.list) {
        const r = this.req(id);
        if (first) {
          if (r.status === 2) continue;
          first = false;
          num = r.num;
        }
        if (r.num !== num) break;
        if (r.status !== 0) continue;
        const c = this.reqCost(r);
        if (c >= cost) continue;
        if (r.kind && r.kind < 5 && c !== 0 && !this.unlocked(this.aiCur, r.tipo)) continue;
        if (r.kind === 8 && r.tipo && !this.unlocked(this.aiCur, r.tipo)) continue;
        best = id;
        cost = c;
      }
      if (best) {
        cand[m] = { id: best, cost };
        sum += share(m);
        if (mod.prior > 99) urgent = true;
      }
    }
    if (urgent)
      for (let m = 0; m < MODULES; m++)
        if (cand[m] && P.mods[m].prior < 100) {
          sum -= share(m);
          cand[m] = undefined;
        }
    if (!cand.some(Boolean)) return;
    let pick = 0xff,
      best = -1e10,
      free = 0xff,
      bestFree = -1e10;
    for (let m = 0; m < MODULES; m++) {
      if (!cand[m]) continue;
      const mod = P.mods[m],
        f = Math.fround(share(m) / sum) + mod.hist;
      if (Math.abs(f - best) >= 1e-10 ? best < f : mod.prior > (P.mods[pick]?.prior ?? 0)) {
        best = f;
        pick = m;
      }
      if (cand[m].cost === 0 && (Math.abs(f - bestFree) >= 1e-10 ? bestFree < f : mod.prior > (P.mods[free]?.prior ?? 0))) {
        bestFree = f;
        free = m;
      }
    }
    if (cand[pick].cost > this.credits() - P.commitCred) {
      if (free === 0xff) return;
      pick = free;
    }
    for (let m = 0; m < MODULES; m++)
      if (cand[m]) P.mods[m].hist = Math.fround(Math.fround(share(m) / sum) + P.mods[m].hist);
    P.mods[pick].hist = Math.fround(P.mods[pick].hist - 1);
    const { id, cost } = cand[pick],
      r = this.req(id);
    P.commitCred += cost;
    if (r.kind !== 0) {
      P.work[slot] = [newRec({ ...copyRec(r), id, credits: cost, status: 0, state: r.state, timeOut: 0, obj: 0 })];
      r.status = 1;
      this.aiSortWork();
    } else r.status = 2;
  },
  // Native 0x4611f0: what admitting a request would cost.
  reqCost(r) {
    const cost = t => this.types.get(t)?.cost ?? 0;
    switch (r.kind) {
      case 0:
        return r.credits;
      case 1: {
        const b = (r.x || r.y) && this.buildingAt(r.x, r.y);
        return b && b.type === r.tipo && b.owner === this.aiCur && !this.mark(b.id).use ? 0 : cost(r.tipo);
      }
      case 2:
        return this.list(r.tipo).some(id => !this.mark(id).use) ? 0 : cost(r.tipo);
      case 3:
      case 4:
        return this.list(r.tipo).some(id => !this.mark(id).alloc) ? 0 : cost(r.tipo);
      case 8:
        return r.tipo ? cost(r.tipo) : 0;
      case 9: {
        const e = this.ent(r.transp[0]);
        if (!e) return 0;
        return cost(r.tipo) - Math.trunc((e.hp * cost(r.tipo)) / e.maxHp);
      }
    }
    return 0;
  },
  // Native 0x45dd40: is this record satisfied (and with which object)?
  workCheck(w, j) {
    const s = w[j],
      parent = w[j - 1],
      p = this.aiCur,
      id = s.id;
    switch (s.kind) {
      case 1: {
        const b = (s.x || s.y) && this.buildingAt(s.x, s.y);
        if (!b || b.type !== s.tipo || b.owner !== p) return 0;
        const m = this.mark(b.id);
        if (m.use && m.use !== id) return 0;
        m.use = id;
        this.touch(b.id);
        s.obj = b.id;
        return !this.isConstructionSite(b) ? 1 : 0;
      }
      case 2: {
        let pick = 0;
        for (const u of this.list(s.tipo)) {
          const m = this.mark(u);
          if (m.use === id) {
            s.obj = u;
            return 1;
          }
          if (!m.use) pick = u;
        }
        if (!pick) return 0;
        this.mark(pick).use = id;
        this.touch(pick);
        s.obj = pick;
        return 1;
      }
      case 3: {
        let u;
        if (!s.x && !s.y) {
          if (j === 0) u = this.pickNearest(s.tipo, id, this.P().mainX, 0);
          else if (parent.kind === 7) {
            const c = this.cell(this.ent(parent.transp[0]) ?? { x: 0, y: 0 });
            u = this.pickProducer(parent.tipo, s.tipo, id, c.x, c.y);
          } else u = this.pickProducer(parent.tipo, s.tipo, id, parent.x, parent.y);
        } else if (j !== 0) u = this.pickProducer(parent.tipo, s.tipo, id, s.x, s.y);
        else u = this.pickNearest(s.tipo, id, s.x, 0);
        if (!u) return 0;
        const m = this.mark(u);
        if (m.alloc >= 0x8000) {
          this.orfRelease(m.alloc - 0x8000);
          this.P().orf[m.alloc - 0x8000] = null;
        }
        m.alloc = id;
        this.touch(u);
        const e = this.ent(u);
        s.obj = u;
        s.x = Math.round(e.x);
        s.y = Math.round(e.y);
        return !this.isConstructionSite(e) ? 1 : 0;
      }
      case 4: {
        if ((s.state === 2 || s.state === 3) && s.tipo === 25) return 1;
        let u;
        if (s.tipo === 25 && j > 0) u = this.pickMorpher(parent.tipo, id, s.x, s.y);
        else if (s.tipo === 0 && j > 0 && parent.kind !== 8 && parent.kind !== 9) u = this.pickBuilder(parent.tipo, id, s.x, s.y);
        else u = this.pickNearest(s.tipo, id, s.x, s.y);
        if (u) {
          this.mark(u).alloc = id;
          this.touch(u);
          s.obj = u;
          if (!s.x && !s.y) return 1;
          return this.reach(this.ent(u), s.x, s.y, -1) ? 1 : 0;
        }
        if (s.obj) {
          this.mark(s.obj).alloc = 0;
          this.touch(s.obj);
          s.obj = 0;
        }
        return 0;
      }
      case 5: {
        const e = this.ent(s.transp[0]);
        if (!e || e.owner !== p) return 0;
        const m = this.mark(e.id);
        if (m.alloc && m.alloc !== id) {
          if (!s.flag) return 0;
          this.steal(e.id, m.alloc, 4, p);
        }
        m.alloc = id;
        this.touch(e.id);
        s.obj = e.id;
        if (!s.x && !s.y) return 1;
        return this.reach(e, s.x, s.y, -1) ? 1 : 0;
      }
      case 6: {
        const next = w[j + 1];
        if (next && next.status === 2 && next.state === 0xb && next.kind === 7 && !next.transp.length) return 1;
        for (const t of s.transp) {
          const r = this.req(t);
          if (r?.status === 2 && !this.reach(this.ent(r.obj), s.x, s.y, -1)) return 0;
        }
        return 1;
      }
      case 7:
        return this.checkTransport(w, j);
      case 8: {
        const target = this.ent(s.transp[0]);
        if (target) return 0;
        if (s.tipo === 0) return 1;
        const b = this.buildingAt(s.x, s.y);
        if (!b || b.type !== s.tipo || b.owner !== p) return 0;
        const m = this.mark(b.id);
        if (m.use && m.use !== id) return 0;
        m.use = id;
        this.touch(b.id);
        s.obj = b.id;
        return !this.isConstructionSite(b) ? 1 : 0;
      }
      case 9: {
        const e = this.ent(s.transp[0]);
        return e && e.hp >= e.maxHp ? 1 : 0;
      }
    }
    return 0;
  },
  // Kind 7 check (0x45dd40 case 6): a passenger far by path takes a Transporter/Twister.
  checkTransport(w, j) {
    const s = w[j],
      parent = w[j - 1];
    if (s.state === 0) {
      const e = this.ent(s.transp[0]);
      if (!e) return 0;
      if (this.airborne(e)) {
        s.state = 3;
        return 1;
      }
      const c = this.cell(e),
        len = this.pathSearch(e, 6, s.x, s.y, -this.map.width * 4) & 0xffff,
        dist = Math.max(Math.abs(c.y - s.y), Math.abs(c.x - s.x));
      if (this.walkable(len, dist)) {
        s.state = 3;
        return 1;
      }
      s.state = 2;
    } else if (s.state !== 2) return 1;
    const carrier = this.race(this.aiCur) ? 32 : 8,
      grouped = !(parent?.kind === 6 && parent.state > 1),
      u = this.pickCarrier(carrier, s.id, s, grouped);
    if (!u) return 0;
    const m = this.mark(u);
    if (!m.alloc || m.alloc === s.id) {
      m.alloc = s.id;
      this.touch(u);
      s.obj = u;
      s.state = 5;
      return 1;
    }
    if (s.obj !== u) {
      const f = this.carrierRec(u);
      if (!f) return 0;
      f.transp.push(s.transp[0]);
      s.obj = u;
      s.state = 0xc;
    }
    return 1;
  },
  // Native 0x460340: walking is fine unless the path is much longer than the straight line.
  walkable(len, dist) {
    if (!len) return false;
    let lim = this.race(this.aiCur) ? 0x60 : 0x80;
    if (Math.max(16, dist) <= lim) lim = dist > 15 ? dist : 16;
    return len < dist * (240 - lim) * 0.008928571428571428;
  },
  // Native 0x4614a0: within `range` (10 by default) and able to get there within it
  // (0x4ca1a0 mode 2).
  reach(e, x, y, range = -1) {
    if (!e) return false;
    if (range === -1) range = 10;
    const c = this.cell(e);
    if (!this.inRange(c, { x, y }, range)) return false;
    return (this.pathSearch(e, 2, x, y, -range) & 0xffff) !== 0;
  },
  // Native 0x45e650: the dependency an unsatisfied record needs. Returns { code, rec }:
  // 0 wait, 1 push rec, 3 give up.
  workExpand(w, j) {
    const s = w[j],
      p = this.aiCur,
      P = this.P(),
      out = o => ({ code: 1, rec: newRec({ ...copyRec(s), ...o }) }),
      worker = t => (this.types.get(t)?.faction ? 25 : 0),
      carrier = this.race(p) ? 32 : 8,
      buildings = () => this.live().filter(e => e.owner === p && e.type < 0x34 && this.type(e).kind === 1).length,
      capped = t => buildings() > 99 || ([18, 42, 43].includes(t) && buildings() > 0x5d),
      factory = rec => {
        const fac = this.factoryFor(rec.tipo, rec.id);
        if (fac === -1) return { code: 3 };
        return out({ transp: [], obj: 0, tipo: fac, credits: 0, timeOut: 0, x: 0, y: 0, kind: 3, status: 0, state: 0 });
      };
    switch (s.kind) {
      case 1:
        if (capped(s.tipo)) return { code: 3 };
        if (!this.unlocked(p, s.tipo)) return { code: 0 };
        if (j === 11) return { code: 3 };
        if (!s.x && !s.y) this.siteFor(s);
        if (!s.obj && this.quadSafety(s.x >> 3, s.y >> 3) < 0) return { code: 3 };
        if (s.state === 1 && !this.siteClear(s.x, s.y, this.maskClass(s.tipo) + 1)) return { code: 3 };
        return out({ transp: [], obj: 0, tipo: worker(s.tipo), credits: 0, timeOut: 0, kind: 4, status: 0, state: 0 });
      case 2: {
        if (!this.unlocked(p, s.tipo) || s.tipo === 11 || s.tipo === 50) return { code: 0 };
        if (j === 11) return { code: 3 };
        return factory(s);
      }
      case 3: {
        const wt = worker(s.tipo);
        if (!s.obj) {
          if (this.list(s.tipo).length) {
            if ([12, 36, 21, 46, 19, 44].includes(s.tipo)) return { code: 0 };
            if (s.timeOut < this.wanted(s.tipo)) return { code: 0 };
            if (!this.workerFree(wt, s.id)) return { code: 0 };
          }
        } else if (this.type(this.ent(s.obj) ?? { type: s.tipo }).faction === 1) return { code: 0 };
        if (capped(s.tipo)) return { code: 3 };
        if (!this.unlocked(p, s.tipo)) return { code: 0 };
        if (j === 11) return { code: 3 };
        this.siteFor(s);
        if (!s.obj && this.quadSafety(s.x >> 3, s.y >> 3) < 0) return { code: 3 };
        return out({ transp: [], obj: 0, tipo: wt, credits: 0, timeOut: 0, kind: 4, status: 0, state: 0 });
      }
      case 4: {
        if (s.obj) {
          if (this.reach(this.ent(s.obj), s.x, s.y, -1)) return { code: 0 };
          if (j === 11) return { code: 3 };
          return out({ transp: [s.obj], obj: 0, credits: 0, timeOut: 0, kind: 7, status: 0, tipo: carrier, state: 0 });
        }
        if (this.cloneFor(s.tipo)) return { code: 0 };
        if (this.marketFor(s.tipo, s.id, s.x, s.y)) return { code: 0 };
        if (!this.unlocked(p, s.tipo)) return { code: 0 };
        if (s.tipo === 25 && !this.list(25).length && !this.list(36).length && !this.list(37).length) return { code: this.demorph() };
        if (s.tipo === 11 || s.tipo === 50) return { code: 0 };
        if (j === 11) return { code: 3 };
        return factory(s);
      }
      case 5: {
        const e = this.ent(s.obj);
        if (!e || e.owner !== p) return { code: 3 };
        if (this.reach(e, s.x, s.y, -1)) return { code: 0 };
        if (j === 11) return { code: 3 };
        return out({ transp: [s.obj], obj: 0, credits: 0, timeOut: 0, kind: 7, tipo: carrier, status: 0, state: 0 });
      }
      case 6: {
        if (j === 11) return { code: 3 };
        const transp = s.transp.map(t => this.req(t)).filter(r => r?.status === 2).map(r => r.obj);
        return out({ transp, obj: 0, credits: 0, timeOut: 0, kind: 7, status: 0, tipo: carrier, state: 0 });
      }
      case 7: {
        if (s.state !== 2) return { code: 0 };
        if (this.list(carrier).length && s.timeOut < 15) return { code: 0 };
        if (this.cloneFor(s.tipo)) return { code: 0 };
        const pass = this.ent(s.transp[0]);
        if (pass && this.marketFor(carrier, s.id, Math.round(pass.x), Math.round(pass.y))) return { code: 0 };
        if (j === 11) return { code: 3 };
        return factory({ tipo: carrier, id: s.id });
      }
      case 8: {
        const target = this.ent(s.transp[0]);
        if (target && !this.unlocked(p, target.type)) return { code: 3 };
        if (s.tipo && !this.unlocked(p, s.tipo)) return { code: 0 };
        if (j === 11) return { code: 3 };
        const robot = this.type(target ?? { type: s.tipo }).faction === 1;
        return out({
          obj: 0, credits: 0, timeOut: 0, kind: 4, tipo: robot ? 25 : 0, status: 0,
          state: s.tipo === 0 || target ? (robot ? 3 : 1) : 0,
        });
      }
      case 9: {
        if (j === 11) return { code: 3 };
        const target = this.ent(s.transp[0]);
        if (!target) return { code: 3 };
        if (this.type(target).faction !== 1)
          return out({ transp: [], obj: 0, tipo: 0, credits: 0, timeOut: 0, kind: 4, status: 0, state: 1 });
        if (!target.selfRepair) this.aiOrder(target, 0x40);
        return { code: 0 };
      }
    }
    return { code: 0 };
  },
  // Native 0x45f380: an existing next record that asks for the same thing is kept.
  workMerge(old, rec) {
    if (old.kind !== rec.kind || ((rec.kind === 3 || rec.kind === 4) && old.tipo !== rec.tipo)) return false;
    if (rec.kind === 7) {
      if (old.state < 10) {
        for (const p of old.transp) if (this.transportOf(p)) rec.transp.push(p);
        old.transp = [...rec.transp];
      }
      return true;
    }
    if (old.x === rec.x && old.y === rec.y) return true;
    if (!rec.x && !rec.y) return true;
    if (!old.obj) {
      old.x = rec.x;
      old.y = rec.y;
      return true;
    }
    return false;
  },
  // Native 0x45f4a0: acts on a satisfied record for its parent. Returns 3 to give up.
  workExecute(w, j) {
    const s = w[j],
      parent = w[j - 1],
      p = this.aiCur;
    if (s.kind === 3) {
      const f = this.ent(s.obj);
      if (!f || f.queue?.length) return 2;
      const type = parent.kind === 4 || parent.kind === 2 ? parent.tipo : this.race(p) ? 32 : 8;
      if (this.credits() < (this.types.get(type)?.cost ?? 0)) return 2;
      this.P().commitCred -= parent.credits;
      parent.credits = 0;
      this.aiOrder(f, 8, 0, 0, type);
      parent.status = 1;
      return 2;
    }
    if (s.kind === 4) return this.executeWorker(s, parent, p);
    if (s.kind === 7) return this.executeTransport(w, j, s, parent);
    return 2;
  },
  executeWorker(s, parent, p) {
    if (parent.status === 0) {
      if (parent.kind === 8)
        s.state = !parent.tipo || this.ent(parent.transp[0]) ? (s.tipo ? 3 : 1) : 0;
      else s.state = parent.kind === 9 ? 1 : 0;
    }
    const w = this.ent(s.obj);
    const freeBuilder = (x, y) =>
      this.list(0).map(id => this.ent(id)).find(
        u => u && !this.mark(u.id).alloc && !['construct', 'build', 'repair', 'demolish'].includes(u.order?.kind) &&
          !this.busy(u) && this.reach(u, x, y, 0x10),
      );
    switch (s.state) {
      case 0: {
        if (!s.obj) {
          s.status = 4;
          return 2;
        }
        if (!w) return 2;
        const blocker = this.siteBlocker(parent.tipo, parent.x, parent.y, w);
        if (blocker) {
          if (w.order?.kind !== 'attack' && w.order?.kind !== 'scatter') this.aiOrder(w, 3, blocker.x, blocker.y, blocker.id);
          return 2;
        }
        s.state = 1;
      }
      // falls through
      case 1:
        break;
      case 2: {
        if (s.tipo === 25) return 2;
        const u = freeBuilder(parent.x, parent.y);
        if (!u) return 2;
        if (parent.kind === 9) this.aiOrder(u, 0xb, parent.x, parent.y, parent.transp[0]);
        else this.aiOrder(u, 0xa, parent.x, parent.y, parent.tipo);
        return 2;
      }
      case 3: {
        const target = this.ent(parent.transp[0] ?? s.transp[0]);
        if (!target) {
          if (parent.tipo) s.state = 0;
          return 2;
        }
        if (s.tipo !== 25) {
          const u = freeBuilder(Math.round(target.x), Math.round(target.y));
          if (!u) return 2;
          this.aiOrder(u, 0xc, Math.round(target.x), Math.round(target.y), target.id);
          return 2;
        }
        if (target.demolishing) return 2;
        this.aiOrder(target, 0x3f);
        parent.status = 1;
        return 2;
      }
      default:
        return 2;
    }
    if (!w) {
      s.status = 4;
      return 2;
    }
    const kind = w.order?.kind,
      failed = this.moving(w);
    if (kind === 'construct' || kind === 'build' || kind === 'repair') {
      if (failed || w.type !== 0 || parent.status === 1) {
        const b = this.buildingAt(parent.x, parent.y);
        if (b && b.type === parent.tipo && b.owner === p && Math.round(b.x) === parent.x && Math.round(b.y) === parent.y) {
          s.state = 2;
          return 2;
        }
        if (!failed && parent.kind === 1 && !this.canPlace(parent.tipo, parent.x, parent.y, p, [w.id])) return 3;
        if (parent.kind === 1 && parent.state === 1 && !this.siteClear(parent.x, parent.y, this.maskClass(parent.tipo) + 1)) return 3;
        if (failed || w.type !== 25 || (Math.round(w.x) === w.order.x && Math.round(w.y) === w.order.y)) return 2;
        const there = this.unitAt(parent.x, parent.y);
        if (there && there.owner === p && there.type === 25) {
          this.aiOrder(w, 0x18);
          return 2;
        }
        this.clearFootprint(parent.tipo, parent.x, parent.y);
        return 2;
      }
    } else if (kind === 'demolish') return 2;
    else if (kind === 'scatter') {
      const there = this.unitAt(parent.x, parent.y) ?? this.buildingAt(parent.x, parent.y);
      if (there && there.owner === p) return 2;
    }
    if (parent.kind === 8) {
      const target = this.ent(parent.transp[0]);
      if (target) this.aiOrder(w, 0xc, Math.round(target.x), Math.round(target.y), target.id);
      else if (!parent.tipo) {
        s.state = 3;
        return 2;
      } else if (!this.buildOrder(w, parent)) return 2;
    } else if (parent.kind === 9) this.aiOrder(w, 0xb, parent.x, parent.y, parent.transp[0]);
    else if (!this.buildOrder(w, parent)) return 2;
    parent.status = 1;
    return 2;
  },
  buildOrder(w, parent) {
    if (this.credits() < (this.types.get(parent.tipo)?.cost ?? 0)) return false;
    this.aiOrder(w, w.type === 0 ? 0xa : 0x3e, parent.x, parent.y, parent.tipo);
    return true;
  },
  // Transport states (0x45f4a0 case 7): 3/4 walk, 5–9 fetch and carry, 10 unloading, 0xc riding
  // another record's carrier.
  executeTransport(w, j, s, parent) {
    const carrier = this.ent(s.obj),
      robot = this.race(this.aiCur),
      walkGroup = parent?.kind === 6 && parent.state === 1;
    if (parent.status === 0) s.state = s.state < 3 ? 5 : s.state < 5 ? 3 : s.state === 0xc ? 0xc : 5;
    switch (s.state) {
      case 3:
        for (const id of s.transp) this.aiMove(id, s.x, s.y, false, walkGroup);
        s.state = 4;
        parent.status = 1;
        return 2;
      case 4:
        for (const id of s.transp) {
          const u = this.ent(id);
          if (u && !this.busy(u) && !u.order && !u.path.length && !this.reach(u, s.x, s.y, -1))
            this.aiMove(id, s.x, s.y, false, walkGroup);
        }
        return 2;
      case 5: {
        const pass = this.ent(s.transp[0]);
        if (carrier && pass) this.aiMove(carrier.id, Math.round(pass.x), Math.max(1, Math.round(pass.y) - 2), false, false);
        if (carrier?.passengers?.length) this.aiOrder(carrier, robot ? 0x43 : 0x16, s.x, s.y, 0, true);
        s.state = 6;
        parent.status = 1;
        return 2;
      }
      case 6:
        if (carrier && this.busy(carrier)) return 2;
        s.state = 7;
        return 2;
      case 7:
        if (carrier)
          for (const id of s.transp)
            if (!carrier.passengers?.includes(id)) {
              const u = this.ent(id);
              if (u) this.aiOrder(carrier, robot ? 0x41 : 0x14, Math.round(u.x), Math.round(u.y), id);
            }
        s.state = 8;
        return 2;
      case 8:
        if (!carrier || this.busy(carrier) || carrier.order?.kind === 'pickup') return 2;
        this.aiMove(carrier.id, s.x, Math.max(1, s.y - 2), true, false);
        s.state = 9;
        return 2;
      case 9: {
        if (!carrier) return 2;
        if ((carrier.passengers?.length ?? 0) < s.transp.length) {
          s.state = 7;
          return 2;
        }
        if (!this.reach(carrier, s.x, s.y, -1)) return 2;
        const at = this.unloadSpot(carrier, s.x, s.y);
        const scrap = this.ent(at.scrap);
        if (scrap) this.aiOrder(carrier, 3, Math.round(scrap.x), Math.round(scrap.y), scrap.id);
        this.aiOrder(carrier, robot ? 0x43 : 0x16, at.x, at.y, 0, !!scrap);
        s.state = 10;
        return 2;
      }
      case 0xc:
        if (s.obj && !this.mark(s.obj).alloc) {
          s.obj = 0;
          s.state = 0;
          s.status = 0;
          parent.status = 1;
        }
        return 2;
    }
    return 2;
  },
  // Native 0x4603f0: where a unit can set down near (x, y): the target if free, else the
  // nearest cell (Chebyshev from the unit) of the nearest ring that has free ground all around
  // and walks back to the target within 5 steps; failing that for two more rings, the nearest
  // free cell of the first ring that had one. Scraps or a tree there come back to be cleared.
  unloadSpot(e, x, y) {
    const c = this.cell(e),
      free = (cx, cy) => {
        if (cx <= 0 || cy <= 0 || cx >= this.map.width - 1 || cy >= this.map.height - 1 || this.rough(cx, cy)) return null;
        const o = this.entityAt(cx, cy);
        if (o) return o.type === 0x100 || (o.type >= 0xe0 && o.type <= 0xfe) ? { scrap: o.id } : null;
        return this.liveBlocked(1, cx, cy) ? null : { scrap: 0 };
      },
      own = free(x, y);
    if (own) return { x, y, scrap: own.scrap };
    let first = 0,
      near = null,
      best = null;
    for (let r = 1; r < 0xff; r++) {
      for (const [dx, dy] of ring(r)) {
        const cx = x + dx,
          cy = y + dy,
          f = free(cx, cy);
        if (!f) continue;
        const d = Math.max(Math.abs(c.y - cy), Math.abs(c.x - cx));
        if (!first && (!near || d < near.d)) near = { x: cx, y: cy, d, scrap: f.scrap };
        if (
          (!best || d < best.d) &&
          DIR_DX.every((ox, i) => free(cx + ox, cy + DIR_DY[i])) &&
          this.pathSearch(null, 4, x, y, -5, cx, cy) & 0xffff
        )
          best = { x: cx, y: cy, d, scrap: f.scrap };
      }
      if (!first && near) first = r;
      if (best) return best;
      if (first && first + 2 <= r) return near;
    }
    return { x, y, scrap: 0 };
  },
  // 0x461d30: the active transport record of a carrier.
  carrierRec(id) {
    const P = this.P(),
      a = this.mark(id).alloc;
    if (!a) return null;
    const stack = a >= 0x8000 ? P.orf[a - 0x8000] : P.work.find(w => w && w[0].id === a);
    return stack?.find(s => (s.status === 2 || s.status === 4) && s.kind === 7 && s.obj === id && s.state < 10) ?? null;
  },
  // 0x461e20: the transport record a passenger rides in (state 0xc).
  transportOf(id) {
    const P = this.P();
    for (const stack of [...P.work, ...P.orf])
      for (const s of stack ?? [])
        if ((s.status === 2 || s.status === 4) && s.kind === 7 && s.transp[0] === id && s.state === 0xc) return s;
    return null;
  },
  // Native 0x464810: takes an entity away from the request (or orphan) holding it.
  steal(id, holder, status, p) {
    const P = this.P(p);
    if (holder >= 0x8000) {
      const o = P.orf[holder - 0x8000];
      if (o) for (const s of o) if (s.obj === id) {
        s.obj = 0;
        s.status = status;
        s.state = 0;
      }
      return;
    }
    const r = this.req(holder);
    if (r && ((r.kind === 5 || r.kind === 9) && r.transp[0] === id || r.obj === id)) r.status = status;
    const w = P.work.find(w => w && w[0].id === holder);
    for (const s of w ?? []) {
      if ((s.kind === 5 || s.kind === 9) && s.transp[0] === id) s.status = status;
      if (s.kind === 7) {
        const i = s.transp.indexOf(id);
        if (i >= 0) {
          s.transp.splice(i, 1);
          s.status = status;
        }
      }
      if (s.obj === id) {
        s.obj = 0;
        s.status = status;
        s.state = 0;
      }
    }
  },

  // ---- pickers --------------------------------------------------------------------------------
  manhattan(e, x, y) {
    return Math.abs(Math.round(e.x) - x) + Math.abs(Math.round(e.y) - y);
  },
  // Native 0x461850: the object of a type already serving the request, else the nearest free one.
  pickNearest(type, id, x, y) {
    if (!x && !y) ({ mainX: x, mainY: y } = this.P());
    let own = 0,
      best = 0,
      d = Infinity;
    for (const u of this.list(type)) {
      const a = this.mark(u).alloc,
        e = this.ent(u);
      if (a === id) own = u;
      if (!a && e && this.manhattan(e, x, y) < d) {
        d = this.manhattan(e, x, y);
        best = u;
      }
    }
    return own || best;
  },
  // Native 0x461f00: also takes a factory already producing for another orphaned request.
  pickProducer(parentType, type, id, x, y) {
    if (!x && !y) ({ mainX: x, mainY: y } = this.P());
    let own = 0,
      best = 0,
      d = Infinity;
    for (const u of this.list(type)) {
      const a = this.mark(u).alloc,
        e = this.ent(u);
      if (a === id) own = u;
      if (!e) continue;
      const dist = this.manhattan(e, x, y);
      if ((!a || (a >= 0x8000 && e.queue?.[0]?.type === parentType)) && dist < d) {
        d = dist;
        best = u;
      }
    }
    return own || best;
  },
  // Native 0x461690: a Builder, unless fewer than four remain and no factory can make more.
  pickBuilder(parentType, id, x, y) {
    if (!x && !y) ({ mainX: x, mainY: y } = this.P());
    let own = 0,
      best = 0,
      d = Infinity,
      count = 0;
    for (const u of this.list(0)) {
      const a = this.mark(u).alloc,
        e = this.ent(u);
      if (a !== -1) count++;
      if (a === id) own = u;
      if (!a && e && this.manhattan(e, x, y) < d) {
        d = this.manhattan(e, x, y);
        best = u;
      }
    }
    const pick = own || best;
    if (count < 4 && parentType !== 12 && parentType !== 13) {
      const hq = this.ent(this.list(12)[0]);
      if (hq && !this.isConstructionSite(hq)) return pick;
      if (this.list(13).some(u => this.ent(u) && !this.isConstructionSite(this.ent(u)))) return pick;
      return 0;
    }
    return pick;
  },
  // Native 0x461530: a Morpher, keeping the last one for the Control Center/Basic Factory.
  pickMorpher(parentType, id, x, y) {
    if (!x && !y) ({ mainX: x, mainY: y } = this.P());
    let own = 0,
      best = 0,
      d = Infinity,
      free = 0;
    for (const u of this.list(25)) {
      const a = this.mark(u).alloc,
        e = this.ent(u);
      if (a === id) own = u;
      if (!a && e) {
        free++;
        if (this.manhattan(e, x, y) < d) {
          d = this.manhattan(e, x, y);
          best = u;
        }
      }
    }
    const pick = own || best;
    if (free < 2 && parentType !== 36 && parentType !== 37 && !this.list(36).length && !this.list(37).length) return 0;
    return pick;
  },
  // Native 0x461970: a free carrier near the passenger, else one already going there with room.
  pickCarrier(type, id, s, grouped) {
    const pass = this.ent(s.transp[0]);
    if (!pass) return 0;
    const weight = this.type(pass).kind === 0 ? (this.type(pass).weight ?? 0) : 3000,
      pc = this.cell(pass);
    let own = 0,
      near = 0,
      dNear = Infinity,
      joined = 0,
      dJoin = Infinity;
    for (const u of this.list(type)) {
      const a = this.mark(u).alloc,
        c = this.ent(u);
      if (!c) continue;
      if (a === id) {
        own = u;
        continue;
      }
      const d = Math.abs(Math.round(c.y) - pc.y) + Math.abs(Math.round(c.x) - pc.x);
      if (!a) {
        if (d < dNear) {
          dNear = d;
          near = u;
        }
      } else if (grouped) {
        const f = this.carrierRec(u);
        if (!f) continue;
        let load = 0;
        for (const q of f.transp) {
          const qe = this.ent(q);
          load += qe ? (this.type(qe).kind === 0 ? (this.type(qe).weight ?? 0) : 3000) : 0;
          if (q === s.transp[0]) {
            dJoin = 0;
            joined = u;
          }
        }
        const lead = this.ent(f.transp[0]);
        if (
          load + weight <= this.capacity(c) &&
          f.transp.length + 1 <= this.type(c).ability.data[2] &&
          lead && this.inRange(this.cell(lead), pc, 10) &&
          this.inRange({ x: f.x, y: f.y }, { x: s.x, y: s.y }, 5) &&
          d < dJoin
        ) {
          dJoin = d;
          joined = u;
        }
      }
    }
    return own || joined || near;
  },
  // Native 0x462090: the factory type for a unit type (HQ/Vehicles Factory, Aircraft Factory,
  // Control Center/Basic/Advanced Factory). The HQ is preferred when idle.
  factoryFor(type, id) {
    const pick = (main, alt, extra) => {
      let free = false;
      for (const u of this.list(alt)) {
        const a = this.mark(u).alloc,
          e = this.ent(u);
        if (a === id) return alt;
        if (!a) free = true;
        if (a >= 0x8000 && e?.queue?.[0]?.type === type) free = true;
      }
      const hq = this.list(main)[0];
      if (hq !== undefined) {
        const a = this.mark(hq).alloc;
        if (!a || a === id || a >= 0x8000) return main;
      }
      return main + (free ? extra : 0);
    };
    if (type === 0 || type === 1) return pick(12, 13, 1);
    if (type >= 2 && type <= 7) return 13;
    if (type === 8) return pick(12, 14, 2);
    if (type === 9 || type === 10) return 14;
    if (type === 25 || type === 31 || type === 32) return pick(36, 37, 1);
    if ([26, 27, 28, 33].includes(type)) return 37;
    if ([29, 30, 34, 35].includes(type)) return 38;
    return -1;
  },
  // 0x4607a0: how long (AI ticks) a building request waits before adding another of its kind.
  wanted(type) {
    let factor = 1;
    const p = this.aiCur;
    if (this.income(p) > 2500 && this.netIncome(p) > 300)
      factor = Math.min(Math.max(this.credits(p), 5000), 25000) * 0.0002;
    return Math.trunc((this.list(type).length * 240) / factor);
  },
  // 0x462420: a free worker of the race (or a factory that could make one).
  workerFree(type, id) {
    for (const u of this.list(type)) {
      const a = this.mark(u).alloc;
      if (a === id || !a) return true;
    }
    const fac = this.factoryFor(type, id);
    if (fac === -1) return false;
    return this.list(fac).some(u => {
      const a = this.mark(u).alloc;
      return a === id || !a;
    });
  },
  // Native 0x4624e0: a Control Center clones a unit of the type instead of producing it.
  cloneFor(type) {
    const p = this.aiCur,
      cc = this.ent(this.list(36)[0]),
      model = this.ent(this.list(type)[0]);
    if (!cc || !model || !this.researched(p, 106) || this.isConstructionSite(cc) || this.locked(cc)) return false;
    if ((cc.copyCharge ?? 0) <= 0x63ffff) return false;
    const human = this.type(model).faction === 0;
    if (human && [50, 49, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0].reduce((n, t) => n + this.typeCount(t, p), 0) > 0x95) return false;
    if (!human && [35, 34, 33, 31, 30, 29, 28, 27, 26, 25].reduce((n, t) => n + this.typeCount(t, p), 0) > 99) return false;
    const marauder = this.types.get(31).cost;
    if ((this.credits() < 5000 && this.netIncome(p) <= marauder) || marauder <= this.types.get(type).cost) {
      this.makeCopy(cc.id, model.id, 'clone', p);
      return true;
    }
    return false;
  },
  // Native 0x462840: humans with the difficulty set buy a vehicle at a powered Market.
  marketFor(type, id, x, y) {
    const p = this.aiCur;
    if (this.types.get(type).faction === 1 || !this.list(20).length || !this.aiState.difficulty || !this.marketInfo) return false;
    if (!x && !y) ({ mainX: x, mainY: y } = this.P());
    let market = null,
      d = Infinity;
    for (const u of this.list(20)) {
      const e = this.ent(u);
      if (!e || this.isConstructionSite(e) || this.locked(e) || (e.power ?? 256) <= 0) continue;
      if (this.manhattan(e, x, y) < d) {
        d = this.manhattan(e, x, y);
        market = e;
      }
    }
    if (!market) return false;
    const slot = this.market?.offers?.indexOf(type) ?? -1;
    if (slot < 0) return false;
    const price = this.marketPrice(type);
    if (price > this.credits()) return false;
    if (this.types.get(type).cost < price) {
      const fac = this.factoryFor(type, id);
      if (fac !== -1 && this.list(fac).some(u => [id, 0].includes(this.mark(u).alloc))) return false;
    }
    return this.buy(market.id, slot, p) === true;
  },
  // Native 0x462a80: no Morpher left — a robot building turns back into one, the cheapest kind
  // first (unless one is already doing so).
  demorph() {
    const p = this.aiCur;
    if (this.live().some(e => e.owner === p && this.type(e).kind === 1 && this.type(e).faction === 1 && e.demorphing)) return 0;
    const short = (this.players[p].demand ? (this.players[p].energy * 256) / this.players[p].demand : 0xffff) < 0x11b;
    const order = [47, 48, 43, 42, 45, 38, 44, 46, 39, 40, 41].slice(short ? 2 : 0);
    for (const t of order) {
      const id = this.list(t)[0];
      if (id) {
        this.aiOrder(this.ent(id), 0x3f);
        return 0;
      }
    }
    return 3;
  },

  // ---- placement ------------------------------------------------------------------------------
  // Native 0x463700: placement mask class of a building type.
  maskClass(type) {
    if ([18, 24, 42, 43].includes(type)) return 0;
    if ([13, 14, 15, 16, 17, 19, 20, 21, 22, 23, 37, 38, 39, 40, 41, 44, 45, 46, 47, 48].includes(type)) return 2;
    return 4;
  },
  // Native 0x463770: the 7×7 mask around (x, y) is free of terrain/buildings/foreign objects.
  // `pool` narrows the entity scan; it must hold every entity buildingsNear(x, y, 3) would return.
  siteClear(x, y, cls, pool) {
    const mask = MASKS[Math.min(cls, 4)],
      p = this.aiCur,
      near = this.buildingsNear(x, y, 3, pool);
    for (let r = 0; r < 7; r++)
      for (let c = 0; c < 7; c++) {
        const v = mask[r * 7 + c],
          cx = x - 3 + c,
          cy = y - 3 + r;
        if (!v) continue;
        const inside = cx >= 1 && cy >= 1 && cx <= this.map.width - 2 && cy <= this.map.height - 2;
        if (v === 1) {
          if (!inside || this.rough(cx, cy) || this.obstacles[cy * this.map.width + cx] && !this.softObstacle(cx, cy, near)) return false;
        } else if (!inside) continue;
        const o = this.buildingAt(cx, cy, near) ?? this.unitAt(cx, cy);
        if (o && o.type !== SCRAPS && !(o.type >= 224 && o.type <= 254)) {
          if (this.type(o).kind === 1) return false;
          if (o.owner !== p) return false;
        }
      }
    return true;
  },
  softObstacle(x, y, near) {
    const o = this.buildingAt(x, y, near);
    return o && (o.type === SCRAPS || (o.type >= 224 && o.type <= 254));
  },
  // Buildings, neutral objects and mines centred within 4 + r cells of (x, y), in entity order,
  // so repeated buildingAt calls around one spot skip the full entity scan.
  buildingsNear(x, y, r = 0, pool = this.buildingPool()) {
    return pool.filter(
      e =>
        e.hp > 0 &&
        (BUILDINGS.has(e.type) || e.owner === 8 || e.type === MINE) &&
        Math.abs(Math.round(e.x) - x) <= 4 + r &&
        Math.abs(Math.round(e.y) - y) <= 4 + r,
    );
  },
  // Entities buildingsNear can return, in entity order: rebuilt each tick and whenever one is
  // added; the full test still runs per call, so deaths and moves within the tick are seen.
  buildingPool() {
    const c = this.buildingCache;
    if (c?.tick === this.tickCount && c.size === this.nextId) return c.pool;
    const pool = this.entities.filter(e => e.hp > 0 && (BUILDINGS.has(e.type) || e.owner === 8 || e.type === MINE));
    this.buildingCache = { tick: this.tickCount, size: this.nextId, pool };
    return pool;
  },
  buildingAt(x, y, near = this.buildingsNear(x, y)) {
    for (const e of near) {
      const ex = Math.round(e.x),
        ey = Math.round(e.y);
      if (Math.abs(ex - x) > 4 || Math.abs(ey - y) > 4) continue;
      // cells(e.type, e.x, e.y, true) contains (x, y), without building the list.
      const m = this.types.get(e.type)?.footprintMask,
        r = y - ey + 4;
      if (m && !hasFootprint.has(m)) hasFootprint.set(m, m.some(Boolean));
      if (m && hasFootprint.get(m) ? r >= 0 && r < 8 && m[(x - ex + 3) * 8 + r] === 1 : x === ex && y === ey)
        return e;
    }
    return null;
  },
  unitAt(x, y) {
    const id = this.unitCells?.get(y * this.map.width + x);
    return id !== undefined ? this.ent(id) : null;
  },
  // Native 0x462d20: keeps a chosen site still placeable, else searches from the main base.
  siteFor(s) {
    if (!s.x && !s.y) {
      const at = this.siteSearch(this.P().mainX, this.P().mainY, s.tipo);
      s.x = at.x;
      s.y = at.y;
      return;
    }
    const b = this.buildingAt(s.x, s.y);
    if (b && b.type === s.tipo && b.owner === this.aiCur) {
      const u = this.mark(b.id).use;
      if (!u || u === s.id) return;
    }
    if (!this.siteClear(s.x, s.y, this.maskClass(s.tipo))) {
      const at = this.siteSearch(this.P().mainX, this.P().mainY, s.tipo);
      s.x = at.x;
      s.y = at.y;
    }
  },
  // Native 0x462e70: quads in rings around the base, best area score (0x4630b0) first, then the
  // nearest clear cell of that quad.
  siteSearch(x0, y0, type) {
    const cls = this.maskClass(type),
      w = this.quadsW(),
      h = this.quadsH();
    this.areaCache = null;
    let best = -1,
      found = null;
    for (let r = 0; r <= 0x1f; r++) {
      for (const [dx, dy] of this.ringOrder(r)) {
        const qx = (x0 >> 3) + dx,
          qy = (y0 >> 3) + dy;
        if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue;
        const score = this.areaScore(qx, qy);
        if (score <= best) continue;
        let d = 0x7fffffff;
        // Every entity siteClear could see from this quad's cells (|dx| ≤ 7 of qx·8 … qx·8 + 7).
        const pool = this.buildingsNear(qx * 8 + 4, qy * 8 + 4, 7);
        for (let cx = 0; cx < 8; cx++)
          for (let cy = 0; cy < 8; cy++) {
            const x = qx * 8 + cx,
              y = qy * 8 + cy,
              dist = Math.abs(y0 - y) + Math.abs(x0 - x);
            if (dist < d && this.siteClear(x, y, cls, pool)) {
              d = dist;
              best = score;
              found = { x, y };
            }
          }
      }
      if (found) return found;
    }
    return { x: x0, y: y0 };
  },
  // Ring walk of the native searches: radius r, starting at (−r, −r), r·8 steps clockwise.
  *ringOrder(r) {
    if (!r) {
      yield [0, 0];
      return;
    }
    let x = -r,
      y = -r,
      dx = 1,
      dy = 0;
    for (let n = 0; n < r * 8; n++) {
      yield [x, y];
      if (x + dx > r || x + dx < -r) {
        dy = dx;
        dx = 0;
      }
      if (y + dy > r || y + dy < -r) {
        dx = -dy;
        dy = 0;
      }
      x += dx;
      y += dy;
    }
  },
  // Native 0x4630b0: area score for building (map edge bonus, distance from enemy bases).
  areaScore(qx, qy) {
    let v = this.quadValue(qx, qy);
    if (v < 0) return -1;
    if (qx === 0 || qx === this.quadsW() - 1) v += 4000;
    if (qy === 0 || qy === this.quadsH() - 1) v += 4000;
    return v + this.enemyBaseDistance(qx, qy, true) * 10;
  },
  // Σ over known enemy players' clusters of distance × buildings (quads when `quads`).
  enemyBaseDistance(x, y, quads = false) {
    const p = this.aiCur,
      k = this.know(p);
    let sum = 0;
    for (let o = 0; o < this.players.length; o++) {
      if (this.relation(p, o) !== 0 || !k.seen[o] || this.players[o].defeated) continue;
      for (const b of this.clusters(o))
        sum += (Math.abs(x - (quads ? b.x >> 3 : b.x)) + Math.abs(y - (quads ? b.y >> 3 : b.y))) * b.nodes.length;
    }
    return sum;
  },
  // Native 0x4632a0: own presence minus enemy threat around a quad (rings weighted 750/125/60);
  // `stats` receives the own-building count balance.
  quadValue(qx, qy, stats = null) {
    const k = this.know(this.aiCur),
      val = q => (q.nB - q.nEB) * 5 - q.eDpsA - q.eDpsG + q.oDpsA + q.oDpsG;
    const q0 = k.quads[qi(qx, qy)];
    let v = val(q0) * 750;
    if (stats) stats.n = q0.nB - q0.nOwnB;
    const w = this.quadsW(),
      h = this.quadsH();
    for (const [r, weight] of [[1, 125], [2, 60]]) {
      let sum = 0;
      for (const [dx, dy] of this.ringOrder(r)) {
        const x = qx + dx,
          y = qy + dy;
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const q = k.quads[qi(x, y)];
        sum += val(q);
        if (stats && r === 1) stats.n += q.nB - q.nOwnB;
      }
      v += weight * sum;
    }
    return v;
  },
  // Native 0x4657b0: own minus enemy firepower in the 3×3 quads (negative: unsafe to build).
  quadSafety(qx, qy) {
    const k = this.know(this.aiCur);
    let v = 0;
    for (let i = 0; i < 9; i++) {
      const x = qx + NEAR9X[i],
        y = qy + NEAR9Y[i];
      if (x < 0 || y < 0 || x >= this.quadsW() || y >= this.quadsH()) continue;
      const q = k.quads[qi(x, y)];
      v += q.oDpsG + q.oDpsA - q.eDpsA - q.eDpsG;
    }
    return v;
  },
  // Native 0x4656f0: enemy firepower in the 3×3 quads.
  quadThreat(qx, qy) {
    const k = this.know(this.aiCur);
    let v = 0;
    for (let i = 0; i < 9; i++) {
      const x = qx + NEAR9X[i],
        y = qy + NEAR9Y[i];
      if (x < 0 || y < 0 || x >= this.quadsW() || y >= this.quadsH()) continue;
      const q = k.quads[qi(x, y)];
      v += q.eDpsG + q.eDpsA;
    }
    return v;
  },
  // Native 0x463530: sums of the quad record over the 3×3 quads (optionally refreshed first).
  areaStats(qx, qy, refresh = false) {
    const k = this.know(this.aiCur),
      out = { lost: 0, eGround: 0, eAir: 0, eTower: 0, eDpsG: 0, eDpsA: 0, eTDpsG: 0, eTDpsA: 0, eBld: 0, nEB: 0, nET: 0, nEU: 0, owners: 0, mines: 0 };
    for (let i = 0; i < 9; i++) {
      const x = qx + NEAR9X[i],
        y = qy + NEAR9Y[i];
      if (x < 0 || y < 0 || x >= this.quadsW() || y >= this.quadsH()) continue;
      if (refresh) this.refreshQuad(x, y, this.aiCur);
      const q = k.quads[qi(x, y)];
      for (const f of ['lost', 'eGround', 'eAir', 'eTower', 'eDpsG', 'eDpsA', 'eTDpsG', 'eTDpsA', 'eBld', 'nEB', 'nET', 'nEU']) out[f] += q[f];
      out.owners |= q.owners;
      for (let o = 0; o < this.players.length; o++)
        if (this.relation(o, this.aiCur) === 0) out.mines += this.landMines(o, x, y);
    }
    return out;
  },
  // Native 0x4639a0: like enemyBaseDistance on cells.
  enemyDistance(x, y) {
    return this.enemyBaseDistance(x, y, false);
  },
  // Native 0x4645b0: kernel-weighted enemy anti-air around a quad.
  airThreat(qx, qy) {
    const k = this.know(this.aiCur);
    let sum = 0,
      n = 0;
    for (let i = 0; i < 25; i++) {
      const x = qx - 2 + (i % 5),
        y = qy - 2 + Math.floor(i / 5);
      if (x < 0 || y < 0 || x >= this.quadsW() || y >= this.quadsH()) continue;
      sum += k.quads[qi(x, y)].eDpsA * KERNEL5[i];
      n++;
    }
    return n ? Math.trunc(sum / n) : 0;
  },
  // Native 0x463c40: scraps or trees on the footprint nearest the worker.
  siteBlocker(type, x, y, worker) {
    const mask = MASKS[this.maskClass(type)];
    let best = null,
      d = 0xffffff;
    for (let r = 0; r < 7; r++)
      for (let c = 0; c < 7; c++) {
        if (!mask[r * 7 + c]) continue;
        const o = this.buildingAt(x - 3 + c, y - 3 + r);
        if (!o || !(o.type === SCRAPS || (o.type >= 224 && o.type < 255))) continue;
        const dist = Math.max(Math.abs(y - 3 + r - Math.round(worker.y)), Math.abs(x - 3 + c - Math.round(worker.x)));
        if (dist < d) {
          d = dist;
          best = o;
        }
      }
    return best;
  },
  // Native 0x463b20 (also AI events 5 and 9): idle own units standing on a footprint scatter.
  clearFootprint(type, x, y) {
    const mask = this.types.get(type).footprintMask;
    for (let row = 0; row < 8; row++)
      for (let col = 0; col < 6; col++) {
        const value = mask[col * 8 + row];
        if (!value || value > 4) continue;
        const u = this.entityAt(x + col - 3, y + row - 4);
        if (u && u.owner === this.aiCur && this.type(u).kind === 0 && u.pathStatus !== 3 &&
            (!u.order || ['move', 'attackMove', 'stand'].includes(u.order.kind) || u.order.fleeComplete))
          this.aiOrder(u, 0x18);
      }
  },
  // Entity +0x46: in a carrier transition (boarding, lifting, landing).
  busy(e) {
    return !!(e.carriedBy || e.alt > 0 || ['board', 'pickup', 'unload'].includes(e.order?.kind));
  },
  // Idle to the planner (0x46bb30 counting, 0x46c3e0 ordering): Stop, pathStatus 0 — neither on
  // its way nor standing in a fight with something acquired (pathStatus 1 / 4).
  planIdle(e) {
    return !e.order && e.pathStatus === 0 && !this.busy(e);
  },
  // pathStatus 3: on its way.
  moving(e) {
    return !!(e.path.length || this.stepping(e));
  },

  // ---- orders ---------------------------------------------------------------------------------
  // Native order packets (0x4d08a0) mapped onto the simulation's commands.
  aiOrder(e, code, x = 0, y = 0, arg = 0, queued = false) {
    if (!e || e.hp <= 0) return;
    const p = e.owner,
      at = { x, y },
      target = arg ? this.ent(arg) : null;
    if (queued && (e.order || e.path.length)) {
      (e.aiQueue ??= []).push({ code, x, y, arg });
      return;
    }
    e.aiQueue = [];
    switch (code) {
      case 0:
      case 1:
        return this.issue([e.id], 'stop', null, p);
      case 2:
        return this.issue([e.id], 'move', at, p);
      case 3:
        return target ? this.issue([e.id], 'attack', target, p) : this.issue([e.id], 'attackMove', at, p);
      case 8:
        return this.produce(e.id, arg, p);
      case 0xa:
      case 0x3e:
        return this.build([e.id], arg, x, y, p, null);
      case 0xb:
        return target && this.issue([e.id], 'repair', target, p);
      case 0xc:
        return target && this.demolishWith([e.id], target.id, p);
      case 0xe:
        return target && this.issue([e.id], 'gather', target, p);
      case 0xf:
        return this.returnOre([e.id], p);
      case 0x14:
      case 0x41:
        return target && this.pickUp(e.id, target.id, p);
      case 0x16:
      case 0x43:
        return this.unloadAt(e.id, at, p);
      case 0x99:
        return this.unloadAll(e.id, p);
      case 0x18:
        return this.scatter([e.id], p);
      case 0x1e:
        return this.layMine(e.id, at, p);
      case 0x5c:
        return this.freezeDevices(e.id, at, p);
      case 0x22:
        return this.stopResearch(e.id, p);
      case 0xa1:
        return this.startResearchGoal(e.id, arg, p);
      case 0x37:
        return this.cancelMission(e);
      case 0x38:
        return this.createVirus(e.id, p);
      case 0x3a:
        return this.incendiary(e.id, at, p);
      case 0x4f:
        return this.radioactiveCloud(e.id, at, p);
      case 0x3c:
        return this.launchIcbm(e.id, at, p);
      case 0x3f:
        e.demorphing = true;
        return this.demolish(e.id, p);
      case 0x40:
        return this.toggleSelfRepair(e.id, p);
      case 0x47:
        return target && this.sendToFacility([e.id], target.id, 'repairUnit', p);
      case 0x4c:
        return this.teleport(e.id, at, p);
      case 0x89:
        while (e.queue?.length) this.cancel(e.id, e.queue.length - 1, p);
        return;
      case 0xa5:
      case 0xc4:
        return target && this.sell(target.id, e.id, p);
    }
    if (code >= 0x2a && code <= 0x35) {
      const mission = (code - 0x2a) % 6;
      return this.startMission(e.id, mission, arg, arg ? null : at, p);
    }
  },
  // Queued orders (flag 0x80) run when the previous one ends.
  aiQueueTick(e) {
    if (!e.aiQueue?.length || e.order || e.path.length || e.alt > 0) return;
    const { code, x, y, arg } = e.aiQueue.shift(),
      rest = e.aiQueue;
    this.aiOrder(e, code, x, y, arg);
    e.aiQueue = rest;
  },
  // Native 0x463db0: ground units move (or attack-move); aircraft follow the quad route that
  // avoids enemy anti-air (0x4645b0), and a charged Twister with Teleport jumps instead.
  aiMove(id, x, y, queued = false, attack = false) {
    const e = this.ent(id);
    if (!e) return;
    const code = attack ? 3 : 2;
    if (!this.airborne(e)) return this.aiOrder(e, code, x, y, 0, queued);
    const w = this.quadsW(),
      h = this.quadsH(),
      cost = new Map(),
      sx = Math.round(e.x) >> 3,
      sy = Math.round(e.y) >> 3,
      tx = x >> 3,
      ty = y >> 3,
      key = (a, b) => a * 32 + b;
    cost.set(key(sx, sy), 0);
    const open = [[sx, sy]];
    if (sx !== tx || sy !== ty)
      search: while (open.length) {
        const [cx, cy] = open.shift(),
          base = cost.get(key(cx, cy));
        for (let d = 0; d < 8; d++) {
          const nx = cx + DIR_DX[d],
            ny = cy + DIR_DY[d];
          if (nx < 0 || ny < 0 || nx >= w || ny >= h || cost.has(key(nx, ny))) continue;
          const c = Math.min(0xfffe, this.airThreat(nx, ny) + 1 + base);
          cost.set(key(nx, ny), c);
          let i = open.length;
          while (i > 0 && c < cost.get(key(...open[i - 1]))) i--;
          open.splice(i, 0, [nx, ny]);
          if (nx === tx && ny === ty) break search;
        }
      }
    if (e.type === 32 && !e.hologram && this.researched(e.owner, 111) && this.energy(e) >= (this.type(e).ability?.data?.[3] ?? 0) &&
      (cost.get(key(tx, ty)) ?? 0) > 7 && !e.passengers?.some(p => [1, 31].includes(this.ent(p)?.type)))
      return this.teleport(e.id, { x, y }, e.owner);
    const route = [];
    let cx = tx,
      cy = ty;
    while ((cost.get(key(cx, cy)) ?? 0) !== 0 && route.length < 1024) {
      let best = 0xffff,
        bx = cx,
        by = cy;
      for (const d of ROUTE_ORDER) {
        const nx = cx + DIR_DX[d],
          ny = cy + DIR_DY[d],
          c = cost.get(key(nx, ny));
        if (c !== undefined && c < best) {
          best = c;
          bx = nx;
          by = ny;
        }
      }
      if (bx === cx && by === cy) break;
      route.push([bx, by]);
      cx = bx;
      cy = by;
    }
    let lx = Math.round(e.x),
      ly = Math.round(e.y),
      q = queued;
    for (let i = route.length - 2; i >= 0; i--) {
      const [qx, qy] = route[i],
        sums = [0, 0, 0, 0, 0];
      for (let d = 0; d < 8; d++) {
        const nx = qx + DIR_DX[d],
          ny = qy + DIR_DY[d],
          v = nx < 0 || ny < 0 || nx >= w || ny >= h ? 0 : this.know(this.aiCur).quads[qi(nx, ny)].eDpsA;
        for (let k = 0; k < 5; k++) sums[k] += ROUTE_W[k][d] * v;
      }
      let best = 0xffff,
        px = lx,
        py = ly,
        pd = Infinity;
      for (let k = 0; k < 5; k++) {
        const wx = ROUTE_X[k] + qx * 8,
          wy = ROUTE_Y[k] + qy * 8,
          dist = Math.abs(ly - wy) + Math.abs(lx - wx);
        if (sums[k] < best || (sums[k] === best && dist < pd)) {
          best = sums[k];
          px = wx;
          py = wy;
          pd = dist;
        }
      }
      this.aiOrder(e, code, px, py, 0, q);
      q = true;
      lx = px;
      ly = py;
    }
    this.aiOrder(e, code, x, y, 0, q);
  },

  // ---- events (0x45ca60) -----------------------------------------------------------------------
  aiEvent(p, kind, a = 0, b = 0, c = 0) {
    if (!this.ai || !this.aiState?.pl[p]?.agLev) return;
    const prev = this.aiCur;
    this.aiCur = p;
    switch (kind) {
      case 0xb:
        this.evRemoved(a);
        break;
      case 0x13:
        this.evAdded(a);
        break;
      case 10:
        this.evProduced(a, b);
        break;
      case 2:
        this.evBuilt(a, b);
        break;
      case 6:
        this.evMorphed(a, b);
        break;
      case 5:
      case 9: {
        this.clearFootprint(a, b, c);
        break;
      }
      case 0xe:
        this.evMission(a, b, c);
        break;
      case 0xf:
        if (this.P().mods[3].state === 9) {
          this.P().mods[3].state = 10;
          this.P().mods[3].prior = 0x32;
        }
        break;
      case 0x10:
        this.evIcbm(a);
        break;
      case 0x11:
        this.evDemorphed(a, b);
        break;
      case 0x14:
        this.evHit(a, b, c);
        break;
    }
    this.aiCur = prev;
  },
  // Event 0xb as the object dies: 0x403c50 sends it first, before the rest of the death.
  aiRemoved(e) {
    if (e.aiGone || e.owner >= 8) return;
    e.aiGone = true;
    this.aiEvent(e.owner, 0xb, e.id);
  },
  // Any death the paths above missed (and saves from before aiRemoved).
  aiRemovals() {
    for (const e of this.entities) if (e.hp <= 0) this.aiRemoved(e);
  },
  // 0x4dcd70: a change of control is a removal for the old owner and an addition for the new.
  aiTransfer(e, owner) {
    this.aiEvent(e.owner, 0xb, e.id);
    // Holograms (flag 0x80000000) aren't counted.
    if (!e.hologram) {
      this.countStat(6, e);
      this.book(e.owner, 0, -this.type(e).cost);
    }
    e.owner = owner;
    if (!e.hologram) {
      this.countStat(1, e);
      this.book(owner, 0, this.type(e).cost);
    }
    this.aiEvent(owner, 0x13, e.id);
  },
  // 0x4664d0.
  evRemoved(id) {
    const m = this.aiState.marks[id];
    if (m) {
      for (const holder of [m.alloc, m.use]) if (holder && holder !== -1) this.steal(id, holder, 4, this.aiCur);
    }
    for (const [type, l] of Object.entries(this.P().lists)) if (l.includes(id)) this.aiListRemove(this.aiCur, id, Number(type));
  },
  // 0x4663f0.
  evAdded(id) {
    const e = this.ent(id);
    if (e && e.owner === this.aiCur && e.type < 0x34) this.aiListAdd(this.aiCur, id, e.upgrading ? -1 : 0);
  },
  // 0x466090: a produced unit goes to the request its factory works for.
  evProduced(id, factory) {
    const e = this.ent(id);
    if (!e || e.owner !== this.aiCur || e.type >= 0x34) return;
    this.aiListAdd(this.aiCur, id, 0);
    const holder = this.mark(factory).alloc,
      w = holder && holder < 0x8000 && this.P().work.find(w => w && w[0].id === holder);
    for (const s of w || []) {
      if (s.kind === 4 && s.tipo === e.type) {
        this.mark(id).alloc = holder;
        break;
      }
      if (s.kind === 2 && s.tipo === e.type) {
        this.mark(id).use = holder;
        break;
      }
    }
  },
  // 0x465bf0: a Builder started a building; the building takes over its request.
  evBuilt(id, builder) {
    const e = this.ent(id);
    if (!e || e.owner !== this.aiCur || e.type >= 0x34) return;
    this.aiListAdd(this.aiCur, id, 0);
    const holder = this.mark(builder).alloc;
    if (!holder || holder === -1) return;
    if (holder < 0x8000) {
      this.mark(id).alloc = holder;
      const w = this.P().work.find(w => w && w[0].id === holder);
      if (!w) return;
      if ((w[0].kind === 3 || w[0].kind === 1) && w[0].tipo === e.type) {
        this.P().commitCred -= w[0].credits;
        w[0].credits = 0;
      }
      for (let k = 1; k < w.length; k++)
        if (w[k].status === 2 && w[k].kind === 4 && w[k].tipo === 0) {
          w[k].state = 2;
          w[k - 1].obj = id;
          return;
        }
    } else {
      const o = this.P().orf[holder - 0x8000];
      if (o && o[1].status === 2 && o[1].kind === 4 && o[1].tipo === 0) o[1].state = 2;
    }
  },
  // 0x465df0: a Morpher became a building.
  evMorphed(id, morpher) {
    const e = this.ent(id);
    if (!e || e.owner !== this.aiCur || e.type >= 0x34) return;
    this.aiListAdd(this.aiCur, id, 0);
    const holder = this.mark(morpher).alloc;
    if (!holder || holder === -1) return;
    if (holder < 0x8000) {
      this.mark(id).alloc = holder;
      const w = this.P().work.find(w => w && w[0].id === holder);
      if (!w) return;
      if ((w[0].kind === 3 || w[0].kind === 1) && w[0].tipo === e.type) {
        this.P().commitCred -= w[0].credits;
        w[0].credits = 0;
      }
      for (const s of w)
        if (s.status === 4 && s.kind === 4 && s.tipo === 25) {
          s.status = 2;
          s.state = 2;
          s.obj = 0;
          return;
        }
    } else {
      const o = this.P().orf[holder - 0x8000];
      if (o && o[1].status === 4 && o[1].kind === 4 && o[1].tipo === 25) {
        o[1].obj = 0;
        o[1].status = 2;
        o[1].state = 2;
      }
    }
  },
  // 0x466220: a building turned back into a Morpher, which takes over the request of the kind-8
  // replacement waiting for it.
  evDemorphed(id, building) {
    const e = this.ent(id);
    if (!e || e.owner !== this.aiCur) return;
    const m = this.mark(id);
    m.use = m.alloc = 0;
    m.lastUp = this.tickCount;
    const P = this.P();
    for (let i = 0; i < WORKS; i++) {
      const o = P.orf[i];
      if (o && o[1].kind === 8 && o[1].transp[0] === building && o[1].tipo) {
        m.alloc = 0x8000 + i;
        o[1].obj = id;
        o[1].state = 0;
        break;
      }
      const w = P.work[i];
      if (w && w[0].kind === 8 && w[0].transp[0] === building && w[0].tipo) {
        m.alloc = w[0].id;
        w[1] && (w[1].obj = id, w[1].state = 0);
        break;
      }
    }
    // Native links it at the head of its list; add() has already listed it (event 0x13).
    const l = this.list(25);
    if (l.includes(id)) l.splice(l.indexOf(id), 1);
    l.unshift(id);
  },
  // 0x4666a0: a spy mission ended; the module that asked for it learns the result, a research
  // theft leaving fewer than two choices freezes that player for 3000 ticks, and of the stolen
  // list the research with the most cost still to pay is taken (ties: higher 0x5087d0 priority).
  evMission(success, found, centerId) {
    const P = this.P(),
      d = P.d.intel,
      m = d?.mission;
    if (m) {
      const mod = P.mods[d.reg];
      if (mod.intelTipo === m.tipo && mod.intelPl === m.pl && mod.intelX === m.x && mod.intelY === m.y) mod.intelSt = success ? 1 : 2;
    }
    P.mods[2].state = 5;
    if (found === -1 || !success) return;
    if (found < 2 && m && P.d.steal) P.d.steal.freeze[m.pl] = this.now() + 3000;
    const center = this.ent(centerId);
    if (!found || !center?.stolen) return;
    const left = id => this.researchInfo.get(id).cost - Math.floor(this.researchPaid(this.aiCur, id));
    let best = 0,
      pick = 0;
    for (const id of center.stolen) {
      const v = left(id);
      if (v > best || (v === best && this.researchPriority(pick) < this.researchPriority(id))) pick = id;
      if (v > best) best = v;
    }
    this.chooseStolen(center.id, pick, this.aiCur);
  },
  // 0x4668c0: a player's ICBM was launched. Unless it is a friend's, a human centre calls off a
  // mission not yet far along (order 0x37), freeing it for the Disarm ICBM mission.
  evIcbm(icbm) {
    const m = this.icbms?.find(m => m.id === icbm);
    if (!m || this.relation(this.aiCur, m.owner) === 2 || this.race(this.aiCur) === 1) return;
    const r = this.req(this.P().mods[2].list[0]);
    if (r?.status === 2) {
      const c = this.ent(r.obj);
      if (c && (c.spy?.progress ?? 0) < 0x5a00) this.aiOrder(c, 0x37);
    }
  },
  // 0x4669c0: our ICBM hit; on the planned spot the strike succeeded (5), elsewhere not (6).
  evHit(id, x, y) {
    const d = this.P().d.attack;
    if (!d || d.state !== 4 || (d.curStrat !== 1 && d.curStrat !== 2) || d.icbm.state !== 4 || d.icbm.missile !== id) return;
    d.icbm.state = d.icbm.x === x && d.icbm.y === y ? 5 : 6;
  },

  // ---- main base (0x4652c0) ----------------------------------------------------------------------
  // Without HQ/factories (Control Center/factories for robots) the main base is the first Builder
  // (Morpher); otherwise the own cluster farthest from enemy quads and largest wins.
  aiMainBase(p) {
    const P = this.P(p),
      robot = this.race(p);
    const factories = robot ? [32, 37, 36] : [8, 14, 13, 12];
    if (!factories.some(t => this.list(t, p).length)) {
      for (const id of this.list(robot ? 25 : 0, p)) {
        const e = this.ent(id);
        if (e) {
          P.mainX = Math.round(e.x);
          P.mainY = Math.round(e.y);
          return;
        }
      }
    }
    P.mainX = this.players[p].x;
    P.mainY = this.players[p].y;
    P.mainBase = 0xff;
    const k = this.know(p),
      w = this.quadsW(),
      h = this.quadsH();
    let best = 0;
    this.clusters(p).forEach((b, i) => {
      if (!b.nodes.length) return;
      let score = 0;
      for (const n of b.nodes)
        score += [12, 36].includes(n.type) ? 20 : [18, 42, 43].includes(n.type) ? 3 : [19, 21, 44, 46].includes(n.type) ? 10 : 1;
      score *= 5;
      for (let qx = 0; qx < w; qx++)
        for (let qy = 0; qy < h; qy++)
          if (k.quads[qi(qx, qy)].nEB) score += Math.max(Math.abs(qy - (b.y >> 3)), Math.abs(qx - (b.x >> 3)));
      if (best < score) {
        best = score;
        P.mainBase = i;
        P.mainX = b.x;
        P.mainY = b.y;
      }
    });
  },

  // ---- module 0: start-up (0x470590) ------------------------------------------------------------
  aiMaster() {
    const P = this.P(),
      mod = P.mods[0];
    if (mod.state === 1) {
      if (P.agLev > 1) Object.assign(mod, { state: 100, period: 2, prior: 0x50, intelTipo: 0xc, pesq: 0 });
      else mod.state = 0;
      return;
    }
    if (mod.state !== 100) return;
    this.bootstrap();
    const mining = this.mining();
    let all = true;
    const enable = (m, ok) => {
      if (P.mods[m].state) return;
      if (ok) P.mods[m].state = 1;
      else all = false;
    };
    const robot = this.race(this.aiCur);
    enable(1, mining || P.mods.some(m => m.state && m.pesq));
    enable(2, mining && this.income(this.aiCur) >= 0x9c5);
    if (P.agLev !== 2)
      enable(3, mining || !this.know(this.aiCur).mines.some(m => m.owner === 8 || m.owner === this.aiCur));
    enable(4, !(robot && this.aiState.difficulty && !this.list(37).length));
    enable(5, true);
    enable(6, mining && this.researched(this.aiCur, robot ? 87 : 7));
    enable(7, mining && this.researched(this.aiCur, robot ? 87 : 7));
    enable(8, true);
    enable(9, mining);
    enable(10, mining);
    enable(11, true);
    if (all) {
      for (const id of [...mod.list]) this.reqRemove(this.aiCur, 0, id);
      mod.state = 0;
    }
  },
  // 0x470a50: with a difficulty set, humans first get difficulty+1 Builders, robots a power
  // source and a Basic Factory.
  bootstrap() {
    if (!this.aiState.difficulty) return;
    const p = this.aiCur,
      mod = this.P().mods[0];
    if (mod.list.length) {
      for (const id of mod.list) {
        const r = this.req(id);
        if ([0, 1, 5].includes(r.status)) return;
        if (r.status === 3) {
          if (this.race(p)) r.x = r.y = 0;
          r.status = 6;
          r.timeOut = 5;
          return;
        }
      }
      for (const id of [...mod.list]) this.reqRemove(p, 0, id);
      return;
    }
    if (this.race(p)) {
      if (!this.list(48).length && !this.list(47).length)
        this.reqCreate(p, 0, { num: 1, tipo: this.researched(p, 93) ? 48 : 47, kind: 1 });
      if (!this.list(37).length) this.reqCreate(p, 0, { num: 2, tipo: 37, kind: 1 });
    } else {
      const n = this.aiState.difficulty + 1;
      if (this.list(0).length < n) for (let i = 0; i < n; i++) this.reqCreate(p, 0, { num: 1, tipo: 0, kind: 2 });
    }
  },
  // 0x470d90: mining runs once an extractor's fourth Gatherer (or a processor) request is done.
  mining() {
    for (const w of this.P().d.mines ?? []) {
      const r = [16, 40].includes(w.tipo) ? w.reqs[5] : [17, 41].includes(w.tipo) ? w.reqs[0] : 0;
      if (r && this.req(r)?.status === 2) return true;
    }
    return false;
  },
};

export { clamp };
