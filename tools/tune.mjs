// Headless computer-vs-computer games for the Trained difficulty (public/sim/ai-tuning.mjs).
//   node tools/tune.mjs arena [--a '{"armyCap":20000}'] [--b '{}'] [--games 8] [--minutes 30]
//   node tools/tune.mjs tune [--gens 20] [--pop 6] [--games 8] [--minutes 30] [--margin 0.05]
//     [--start '{...}'] [--seed 1000]
// Options for both: --map duel,lake (two-player maps, each seed plays on all of them),
// --race human|robot (play only seats of that race), --workers N, --timeout 600 (seconds per
// game). `{}` is native Hard.
// A game scores +1 / −1 for a defeat, else (own − enemy) / (own + enemy) of the cost of
// everything alive at the end; candidates play each eligible side on the same seeds.
import fs from 'node:fs';
import os from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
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
  parentPort.on('message', ({ id, map, seed, ticks, params }) => {
    const s = new Simulation((maps[map] ??= json(`maps/${map}-map.json`)), types, { ...shared, player: 0, ai: true, fog: false, difficulty: 3, aiParams: params, seed });
    // No human: both players are computers (as in tests/ai.test.mjs).
    s.player = -1;
    s.players[-1] = { defeated: false };
    for (let i = 0; i < ticks && !(i % 900 === 0 && s.players.some(p => p.defeated)); i++) s.tick();
    const value = [0, 1].map(p => s.entities.reduce((v, e) => v + (e.owner === p && e.hp > 0 ? cost.get(e.type) : 0), 0));
    parentPort.postMessage({ id, value, defeated: [0, 1].map(p => s.players[p].defeated) });
  });
} else {
  const [mode = 'arena', ...rest] = process.argv.slice(2),
    opt = {};
  for (let i = 0; i < rest.length; i += 2) opt[rest[i].replace(/^--/, '')] = rest[i + 1];
  const games = Number(opt.games ?? 8),
    ticks = Number(opt.minutes ?? 30) * 60 * 15,
    maps = (opt.map ?? 'duel').split(','),
    race = { human: 0, robot: 1 }[opt.race];
  // The seats each map lets a candidate play.
  const seats = Object.fromEntries(
    maps.map(m => {
      const players = json(`maps/${m}-map.json`).players;
      if (players.length !== 2) throw new Error(`${m} is not a two-player map`);
      const sides = [0, 1].filter(i => race === undefined || players[i].faction === race);
      if (!sides.length) throw new Error(`${m} has no ${opt.race} seat`);
      return [m, sides];
    }),
  );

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
  const play = (map, seed, params) =>
    new Promise(resolve => {
      const id = nextId++;
      pending.set(id, resolve);
      queue.push({ id, map, seed, ticks, params });
      pump();
    });

  // Mean score of `a` against `b`, playing each eligible side of every map and seed.
  const match = async (a, b, seeds) => {
    const scores = await Promise.all(
      seeds.flatMap(seed =>
        maps.flatMap(map =>
          seats[map].map(async side => {
            const r = await play(map, seed, side ? [b, a] : [a, b]),
              o = 1 - side;
            if (r.hung) return -1;
            if (r.defeated[side] !== r.defeated[o]) return r.defeated[o] ? 1 : -1;
            return (r.value[side] - r.value[o]) / (r.value[side] + r.value[o] || 1);
          }),
        ),
      ),
    );
    return { score: scores.reduce((s, v) => s + v, 0) / scores.length, wins: scores.filter(v => v === 1).length, losses: scores.filter(v => v === -1).length, n: scores.length };
  };
  const perSeed = maps.reduce((n, m) => n + seats[m].length, 0),
    seedsFrom = base => Array.from({ length: Math.ceil(games / perSeed) }, (_, i) => base + i);

  // Gaussian step of 15% of each knob's range, clamped to its bounds.
  const mutate = p => {
    const c = structuredClone(p);
    const step = (v, [lo, hi, int]) => {
      const g = Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
      const x = Math.min(hi, Math.max(lo, v + g * 0.15 * (hi - lo)));
      return int ? Math.round(x) : x;
    };
    for (const [k, b] of Object.entries(BOUNDS)) c[k] = Array.isArray(c[k]) ? c[k].map(v => step(v, b)) : step(c[k], b);
    return c;
  };

  if (mode === 'arena') {
    const a = JSON.parse(opt.a ?? '{}'),
      b = JSON.parse(opt.b ?? '{}'),
      t = performance.now();
    console.log(await match(a, b, seedsFrom(Number(opt.seed ?? 1))), `${Math.round((performance.now() - t) / 1000)} s`);
  } else if (mode === 'tune') {
    // ponytail: (1+λ) hill climb vs native Hard on fresh seeds each generation; CMA-ES if it stalls.
    let best = knobs(2, JSON.parse(opt.start ?? '{}'));
    for (let gen = 0; gen < Number(opt.gens ?? 20); gen++) {
      const seeds = seedsFrom(Number(opt.seed ?? 1000) + gen * Math.ceil(games / perSeed)),
        cands = [best, ...Array.from({ length: Number(opt.pop ?? 6) }, () => mutate(best))],
        results = await Promise.all(cands.map(c => match(c, {}, seeds)));
      // A candidate must beat the incumbent by --margin, or noise picks the winner.
      const i = results.reduce((b, r, j) => (r.score > results[b].score ? j : b), 0),
        margin = Number(opt.margin ?? 0.05);
      if (i && results[i].score > results[0].score + margin) best = cands[i];
      console.log(`gen ${gen}: incumbent ${results[0].score.toFixed(3)}, best ${results[i].score.toFixed(3)} (${results[i].wins}W/${results[i].losses}L of ${results[i].n})${best === cands[i] && i ? ', accepted' : ''}`);
      console.log(JSON.stringify(best));
    }
  } else throw new Error(`unknown mode ${mode}`);
  for (const w of workers) w.terminate();
}
