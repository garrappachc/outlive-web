// Headless computer-vs-computer games for the Trained difficulty (public/sim/ai-tuning.mjs).
//   node tools/tune.mjs arena [--a '{"armyCap":20000}'] [--b '{}'] [--games 8] [--minutes 30] [--seed 1]
//   node tools/tune.mjs tune [--gens 20] [--pop 3] [--elite 3] [--noise 0.15] [--games 24]
//     [--minutes 90] [--start '[{...}, …]'] [--seed 1000]
// Options for both: --map duel,lake (games rotate through the maps' seats), --race human|robot
// (play only seats of that race), --workers N, --timeout 600 (seconds per game). `{}` is native
// Hard. The candidate takes one seat and `b` (native Hard when tuning) every other one.
// A game scores −1 if the candidate is defeated, +1 if everyone else is, else
// (own − others) / (own + others) of the cost of everything alive at the end, others averaged.
import fs from 'node:fs';
import os from 'node:os';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { Simulation } from '../public/simulation.mjs';
import { BOUNDS, knobs } from '../public/sim/ai-tuning.mjs';

const asset = name => new URL(`../public/assets/${name}`, import.meta.url);
const json = name => JSON.parse(fs.readFileSync(asset(name)));

if (!isMainThread) {
  const types = json('units.json'),
    shared = {
      move: new Uint8Array(fs.readFileSync(asset('raw/MOVE.bin'))),
      rangeMask: new Uint8Array(fs.readFileSync(asset('raw/GUARD_MSK.bin'))).subarray(0, 16384),
      research: json('research.json'),
      market: json('market.json'),
      intelligence: json('intelligence.json'),
    },
    maps = {},
    cost = new Map(types.map(t => [t.id, t.cost || 0]));
  parentPort.on('message', ({ id, map, seat, seed, ticks, params }) => {
    const m = (maps[map] ??= json(`maps/${map}-map.json`)),
      n = m.players.length,
      s = new Simulation(m, types, { ...shared, player: 0, ai: true, fog: false, difficulty: 3, aiParams: params, seed });
    // No human: every player is a computer (as in tests/ai.test.mjs).
    s.player = -1;
    s.players[-1] = { defeated: false };
    const over = () => s.players[seat].defeated || s.players.slice(0, n).every((p, i) => i === seat || p.defeated);
    for (let i = 0; i < ticks && !(i % 900 === 0 && over()); i++) s.tick();
    const value = Array.from({ length: n }, (_, p) => s.entities.reduce((v, e) => v + (e.owner === p && e.hp > 0 ? cost.get(e.type) : 0), 0));
    parentPort.postMessage({ id, value, defeated: s.players.slice(0, n).map(p => p.defeated) });
  });
} else {
  const [mode = 'arena', ...rest] = process.argv.slice(2),
    opt = {};
  for (let i = 0; i < rest.length; i += 2) opt[rest[i].replace(/^--/, '')] = rest[i + 1];
  const games = Number(opt.games ?? 8),
    ticks = Number(opt.minutes ?? 30) * 60 * 15,
    race = { human: 0, robot: 1 }[opt.race];
  // Every (map, seat) a candidate may take; a round's games rotate through them.
  const slots = (opt.map ?? 'duel').split(',').flatMap(map => {
    const players = json(`maps/${map}-map.json`).players,
      seats = players.flatMap((p, i) => (race === undefined || p.faction === race ? [i] : []));
    if (!seats.length) throw new Error(`${map} has no ${opt.race} seat`);
    return seats.map(seat => ({ map, seat, n: players.length }));
  });
  const gamesFrom = base => Array.from({ length: games }, (_, i) => ({ ...slots[(base + i) % slots.length], seed: base + i }));

  // A game still running after --timeout seconds is logged to stderr and scored as a loss
  // for the candidate; its worker is replaced.
  const timeout = Number(opt.timeout ?? 600) * 1000,
    workers = new Set(),
    idle = [],
    queue = [],
    pending = new Map();
  let nextId = 0;
  const finish = (w, r) => {
    clearTimeout(w.timer);
    pending.get(r.id)?.(r);
    pending.delete(r.id);
  };
  const spawn = () => {
    const w = new Worker(new URL(import.meta.url));
    w.on('message', r => {
      finish(w, r);
      idle.push(w);
      pump();
    });
    w.on('error', err => fail(w, `failed: ${err.stack}`));
    workers.add(w);
    idle.push(w);
  };
  const fail = (w, why) => {
    console.error(`game ${why}\n${JSON.stringify(w.job)}`);
    workers.delete(w);
    w.terminate();
    finish(w, { id: w.job.id, hung: true });
    spawn();
    pump();
  };
  const pump = () => {
    while (idle.length && queue.length) {
      const w = idle.pop();
      w.job = queue.shift();
      w.timer = setTimeout(() => fail(w, `timed out after ${timeout / 1000} s`), timeout);
      w.postMessage(w.job);
    }
  };
  for (let i = Number(opt.workers ?? os.availableParallelism()); i > 0; i--) spawn();
  const play = job =>
    new Promise(resolve => {
      const id = nextId++;
      pending.set(id, resolve);
      queue.push({ ...job, id, ticks });
      pump();
    });

  // Mean score of `a` in each game's seat against `b` everywhere else.
  const match = async (a, b, list) => {
    const scores = await Promise.all(
      list.map(async ({ map, seat, n, seed }) => {
        const params = Array.from({ length: n }, (_, i) => (i === seat ? a : b)),
          r = await play({ map, seat, seed, params });
        if (r.hung || r.defeated[seat]) return -1;
        if (r.defeated.every((d, i) => i === seat || d)) return 1;
        const own = r.value[seat],
          others = (r.value.reduce((s, v) => s + v, 0) - own) / (n - 1);
        return (own - others) / (own + others || 1);
      }),
    );
    return { score: scores.reduce((s, v) => s + v, 0) / scores.length, wins: scores.filter(v => v === 1).length, losses: scores.filter(v => v === -1).length, n: scores.length };
  };

  // Gaussian steps of 15% of a knob's range (of its log range for 'log' knobs), clamped to its
  // bounds, on about four of the scalars.
  const mutate = p => {
    const c = structuredClone(p),
      dims = Object.keys(BOUNDS).reduce((n, k) => n + (Array.isArray(c[k]) ? c[k].length : 1), 0);
    const step = (v, [lo, hi, kind]) => {
      const g = Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random()),
        x = kind === 'log' ? v * (hi / lo) ** (g * 0.15) : v + g * 0.15 * (hi - lo),
        y = Math.min(hi, Math.max(lo, x));
      return kind === true ? Math.round(y) : y;
    };
    let changed = false;
    const maybe = (v, b) => (Math.random() < 4 / dims ? ((changed = true), step(v, b)) : v);
    while (!changed) for (const [k, b] of Object.entries(BOUNDS)) c[k] = Array.isArray(c[k]) ? c[k].map(v => maybe(v, b)) : maybe(c[k], b);
    return c;
  };

  if (mode === 'arena') {
    const a = JSON.parse(opt.a ?? '{}'),
      b = JSON.parse(opt.b ?? '{}'),
      t = performance.now();
    console.log(await match(a, b, gamesFrom(Number(opt.seed ?? 1))), `${Math.round((performance.now() - t) / 1000)} s`);
  } else if (mode === 'tune') {
    // A pool of --elite candidates plays every round on fresh games, with --pop mutants of the
    // best; ranked by mean score less --noise / √rounds, so one lucky round can't take over.
    // ponytail: (μ+λ) with a confidence penalty; CMA-ES if it stalls.
    const noise = Number(opt.noise ?? 0.15),
      bound = c => c.sum / c.n - noise / Math.sqrt(c.n);
    let pool = [JSON.parse(opt.start ?? 'null') ?? knobs(3, undefined, race ?? 0)].flat().map(k => ({ k: knobs(2, k), sum: 0, n: 0 }));
    for (let gen = 0; gen < Number(opt.gens ?? 20); gen++) {
      const list = gamesFrom(Number(opt.seed ?? 1000) + gen * games),
        all = [...pool, ...Array.from({ length: Number(opt.pop ?? 3) }, () => ({ k: mutate(pool[0].k), sum: 0, n: 0 }))],
        results = await Promise.all(all.map(c => match(c.k, {}, list)));
      all.forEach((c, i) => {
        c.sum += results[i].score;
        c.n++;
        c.last = results[i];
      });
      pool = all.sort((a, b) => bound(b) - bound(a)).slice(0, Number(opt.elite ?? 3));
      const row = c => `${(c.sum / c.n).toFixed(3)} over ${c.n} (last ${c.last.score.toFixed(3)}, ${c.last.wins}W/${c.last.losses}L)`;
      console.log(`gen ${gen}: ${pool.map(row).join('; ')}`);
      console.log(JSON.stringify(pool.map(c => c.k)));
    }
  } else throw new Error(`unknown mode ${mode}`);
  for (const w of workers) w.terminate();
}
