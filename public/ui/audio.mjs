// Sound effects and voices from the SOUND bank, mixed like the native player (0x501f40, 0x502200).
import { game } from './state.mjs';
import { track } from './assets.mjs';

// Percent, like the native options (profile +0x2580 effects, +0x257c voices).
export const volume = { effects: 60, voices: 80 };
let context = null;
const buffers = new Map(),
  turns = new Map();

function audio() {
  if (!context) context = new AudioContext();
  if (context.state === 'suspended') context.resume().catch(() => {});
  return context;
}
function load(id) {
  if (!buffers.has(id))
    buffers.set(
      id,
      fetch(`/assets/audio/sound-${id}.wav`)
        .then(r => r.arrayBuffer())
        .then(b => audio().decodeAudioData(b))
        .catch(() => null),
    );
  return buffers.get(id);
}
// Every effect and voice, fetched and decoded behind a battle's loading screen (app.mjs); kept
// for later battles.
export const preloadSounds = () => Promise.all(game.manifest.audio.map(a => track(load(a.id))));
// Mixer slots (0x5427d0) refuse a sound while one of its voice group (record +0x18, one per unit
// type; 0 none) plays, and while its id has record +4 copies playing. The same id again within
// SOUND header word 4 (12) ticks of the 120 Hz timer replaces that copy only if louder.
const playing = new Set(),
  REPEAT = 12 / 120;
// Volumes are percents (0–100) per channel. The native table (0x5415d0) turns a percent into
// −1000·log2(100 / v) hundredths of a dB (−100 dB at 0), so each halving is −10 dB.
export const level = v => (v > 0 ? 10 ** (-Math.log2(100 / Math.min(100, v)) / 2) : 0);
async function play(id, left, right = left) {
  if (id < 0 || (left <= 0 && right <= 0)) return;
  const buffer = await load(id);
  if (!buffer) return;
  const ac = audio(),
    record = game.manifest?.audio[id]?.raw ?? [],
    group = s => game.manifest?.audio[s.id]?.raw[6];
  if (record[6] && [...playing].some(s => group(s) === record[6])) return;
  const same = [...playing].filter(s => s.id === id),
    recent = same.find(s => ac.currentTime - s.at < REPEAT);
  if (recent) {
    if (recent.sum >= left + right) return;
    playing.delete(recent);
    try {
      recent.source.stop();
    } catch {
      // already ended
    }
  } else if (same.length >= (record[1] || 1)) return;
  const source = ac.createBufferSource(),
    merger = ac.createChannelMerger(2);
  source.buffer = buffer;
  // DirectSound volume is the louder channel, pan the difference (0x542140): each channel
  // ends up at its own table level.
  [left, right].forEach((v, channel) => {
    const g = ac.createGain();
    g.gain.value = level(v);
    source.connect(g).connect(merger, 0, channel);
  });
  merger.connect(ac.destination);
  const slot = { id, source, at: ac.currentTime, sum: left + right };
  source.onended = () => playing.delete(slot);
  playing.add(slot);
  source.start();
}

// Native 0x501f40, distances in cells from the screen centre, volume V in percent: the near
// channel is V within 4, (3170 − 90d)·V / 2900 to 32, V / 10 beyond; the far channel equals it
// within 3 cells sideways, falls to (10 − side)·near·100 / 700 and is silent from 11.
export function positional(dx, dy, V) {
  const d = Math.max(Math.abs(dx), Math.abs(dy)),
    side = Math.abs(dx),
    near = d < 4 ? V : Math.trunc(d < 32 ? ((3170 - 90 * d) * V) / 2900 : V / 10),
    far = side <= 3 ? near : side < 11 ? Math.trunc(((10 - side) * near * 100) / 700) : 0;
  return dx < 0 ? { left: near, right: far } : { left: far, right: near };
}

// Plays the simulation's queued sounds; one copy of each id per frame (the loudest).
export function playQueued() {
  const queued = game.sim.sounds.splice(0),
    loudest = new Map(),
    cx = Math.trunc(game.camera.x / 48),
    cy = Math.trunc(game.camera.y / 24);
  for (const s of queued) {
    const id = s.id + Math.floor(Math.random() * Math.max(1, s.variants));
    if (s.x === undefined) {
      play(id, volume.voices);
      continue;
    }
    if (game.sim.fog && !game.sim.seen({ owner: 8, x: s.x, y: s.y })) continue;
    const p = positional(Math.round(s.x) - cx, Math.round(s.y) - cy, volume.effects),
      sum = q => q.left + q.right;
    if (!loudest.has(id) || sum(loudest.get(id)) < sum(p)) loudest.set(id, p);
  }
  // At most 16 positional sounds per frame; the lowest priority goes first (0x501f40).
  const priority = id => game.manifest.audio[id]?.priority ?? 0;
  [...loudest]
    .sort((a, b) => priority(b[0]) - priority(a[0]) || b[1].left + b[1].right - a[1].left - a[1].right)
    .slice(0, 16)
    .forEach(([id, p]) => play(id, p.left, p.right));
}

// Native 0x44b040 / 0x44b200 / 0x456200: a selected unit answers with the next line of its
// select, order or attack sequence; other players' units give the generic click (CONST 0x3a8).
// Of several units the speaker is one of the most numerous type (0x44b570). The order and attack
// counters are per type; playing a line the other sequence is about to play skips it there.
export function voice(kind) {
  const units = game.selected.map(id => game.sim.entity(id)).filter(Boolean),
    count = t => units.filter(u => u.type === t).length,
    e = units.reduce((best, u) => (count(u.type) > count(best.type) ? u : best), units[0]);
  if (!e) return;
  if (e.owner !== game.sim.player) return kind === 'select' && play(2, volume.voices);
  // A hero with any voice lines (map record +0x29/+0x31/+0x39, counts +0x41–+0x43) speaks those,
  // SOUND ids from CONST 0x448, with its own turns (0x520f30 / 0x520fb0 / 0x521080).
  const hero = game.sim.heroOf(e),
    [select, order, attack] = hero?.voices ?? [],
    own = select?.length || order?.length || attack?.length,
    v = own ? { base: game.hud.constant(0x448), select, order, attack } : game.sim.type(e).voice,
    key = own ? `hero${e.hero}` : e.type,
    lines = v?.[kind];
  if (!lines?.length || v.base < 0) return kind === 'select' && play(2, volume.voices);
  const turn = k => (turns.get(`${key}:${k}`) ?? 0) % (v[k]?.length || 1),
    i = turn(kind),
    other = { order: 'attack', attack: 'order' }[kind];
  if (other && v[other]?.length && v[other][turn(other)] === lines[i])
    turns.set(`${key}:${other}`, turn(other) + 1);
  turns.set(`${key}:${kind}`, i + 1);
  play(v.base + lines[i], volume.voices);
}
// Interface sounds the HUD plays by CONST id (playVoice 0x501f40).
export const uiSound = id => play(id, volume.voices);

// Event action 18 (0x5028c0): one of the map's own sounds, found by name ignoring ASCII case, on
// the voice stream at the voices volume. It stops the one playing (0x5029e0); an unknown name
// plays nothing.
let mapStream = null;
export async function playMapSound(name) {
  const s = game.map?.sounds?.find(x => x.name.toLowerCase() === name.toLowerCase());
  if (!s) return;
  try {
    mapStream?.stop();
  } catch {
    // already ended
  }
  mapStream = null;
  const ac = audio(),
    buffer = await fetch(`/assets/${s.url}`)
      .then(r => r.arrayBuffer())
      .then(b => ac.decodeAudioData(b))
      .catch(() => null);
  if (!buffer) return;
  const source = ac.createBufferSource(),
    g = ac.createGain();
  source.buffer = buffer;
  g.gain.value = level(volume.voices);
  source.connect(g).connect(ac.destination);
  source.start();
  mapStream = source;
}
