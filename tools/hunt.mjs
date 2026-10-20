// Hunts freezes and crashes in headless computer-vs-computer games on every map.
//   node tools/hunt.mjs [--seeds 4] [--from 1] [--minutes 60] [--workers N]
// Each game runs in its own process with the inspector open; one silent for 60 s is paused
// over the DevTools protocol and its stack printed (HANG), one that throws prints it (EXIT).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';

const root = new URL('..', import.meta.url).pathname,
  assets = `${root}public/assets/`,
  json = name => JSON.parse(fs.readFileSync(assets + name));

if (process.argv[2] === 'game') {
  const [mapId, seed, difficulty, minutes] = process.argv.slice(3);
  const { Simulation } = await import('../public/simulation.mjs');
  const s = new Simulation(json(`maps/${mapId}-map.json`), json('units.json'), {
    player: 0, ai: true, fog: false, seed: Number(seed), difficulty: Number(difficulty),
    move: new Uint8Array(fs.readFileSync(assets + 'raw/MOVE.bin')),
    rangeMask: new Uint8Array(fs.readFileSync(assets + 'raw/GUARD_MSK.bin')).subarray(0, 16384),
    research: json('research.json'), market: json('market.json'), intelligence: json('intelligence.json'),
  });
  // No human: every player is a computer (as in tests/ai.test.mjs).
  s.player = -1;
  s.players[-1] = { defeated: false };
  for (let i = 0; i < minutes * 900; i++) {
    s.tick();
    if (i % 450 === 0) console.log(`t ${i}`);
  }
} else {
  const opt = {};
  for (let i = 2; i < process.argv.length; i += 2) opt[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
  const from = Number(opt.from ?? 1),
    seeds = Number(opt.seeds ?? 4),
    minutes = Number(opt.minutes ?? 60),
    maps = fs.readdirSync(`${assets}maps`).filter(f => f.endsWith('-map.json')).map(f => f.slice(0, -9))
      .filter(m => json(`maps/${m}-map.json`).players.length >= 2),
    jobs = [];
  for (let seed = from; seed < from + seeds; seed++) for (const m of maps) jobs.push({ m, seed, d: (seed + jobs.length) % 3 });
  console.log(`${jobs.length} games on ${maps.length} maps`);

  const stack = async ws => {
    const sock = new WebSocket(ws);
    await new Promise(r => sock.addEventListener('open', r));
    const paused = new Promise(r =>
      sock.addEventListener('message', e => {
        const msg = JSON.parse(e.data);
        if (msg.method === 'Debugger.paused') r(msg.params.callFrames);
      }),
    );
    let n = 0;
    for (const method of ['Debugger.enable', 'Debugger.pause']) sock.send(JSON.stringify({ id: ++n, method }));
    const frames = await paused;
    sock.close();
    return frames.map(f => `  ${f.functionName || '(anon)'} ${f.url.split('/').pop()}:${f.location.lineNumber + 1}`).join('\n');
  };
  let done = 0;
  const next = () => {
    const job = jobs.shift();
    if (!job) return;
    const c = spawn(process.execPath, ['--inspect=127.0.0.1:0', new URL(import.meta.url).pathname, 'game', job.m, job.seed, job.d, minutes]),
      name = `${job.m} seed ${job.seed} difficulty ${job.d}`;
    let ws = null,
      last = Date.now(),
      tick = 0,
      err = '';
    c.stderr.on('data', b => {
      err += b;
      ws ??= /ws:\/\/\S+/.exec(err)?.[0];
    });
    c.stdout.on('data', b => {
      last = Date.now();
      tick = /t (\d+)\s*$/.exec(String(b))?.[1] ?? tick;
    });
    const dog = setInterval(async () => {
      if (Date.now() - last < 60000) return;
      clearInterval(dog);
      console.log(`HANG ${name} after tick ${tick}\n${await stack(ws).catch(e => e.message)}`);
      c.kill();
    }, 5000);
    c.on('exit', code => {
      clearInterval(dog);
      if (code) console.log(`EXIT ${code} ${name} after tick ${tick}\n${err.split('\n').filter(l => !/Debugger|For help|inspector/.test(l)).slice(0, 8).join('\n')}`);
      if (++done % 10 === 0) console.log(`progress ${done}`);
      next();
    });
  };
  for (let i = Number(opt.workers ?? os.availableParallelism()); i > 0; i--) next();
}
