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
// Each sound id owns one buffer in the original (0x542140), so replaying an id restarts it
// instead of layering another copy.
const playing = new Map();
// Volumes are percents (0–100) per channel. The native table (0x5415d0) turns a percent into
// −1000·log2(100 / v) hundredths of a dB (−100 dB at 0), so each halving is −10 dB.
export const level = v => (v > 0 ? 10 ** (-Math.log2(100 / Math.min(100, v)) / 2) : 0);
async function play(id, left, right = left) {
  if (id < 0 || (left <= 0 && right <= 0)) return;
  const buffer = await load(id);
  if (!buffer) return;
  try {
    playing.get(id)?.stop();
  } catch {
    // already ended
  }
  const ac = audio(),
    source = ac.createBufferSource(),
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
  source.onended = () => playing.get(id) === source && playing.delete(id);
  playing.set(id, source);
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
  const v = game.sim.type(e).voice,
    lines = v?.[kind];
  if (!lines?.length || v.base < 0) return kind === 'select' && play(2, volume.voices);
  const turn = k => (turns.get(`${e.type}:${k}`) ?? 0) % (v[k]?.length || 1),
    i = turn(kind),
    other = { order: 'attack', attack: 'order' }[kind];
  if (other && v[other]?.length && v[other][turn(other)] === lines[i])
    turns.set(`${e.type}:${other}`, turn(other) + 1);
  turns.set(`${e.type}:${kind}`, i + 1);
  play(v.base + lines[i], volume.voices);
}
// HUD buttons click with CONST 0x3a4 (native command handler 0x44db60).
export const click = () => play(0, volume.voices);
// Interface sounds the HUD plays by CONST id (playVoice 0x501f40).
export const uiSound = id => play(id, volume.voices);
