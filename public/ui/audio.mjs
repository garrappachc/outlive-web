// Sound effects and voices from the SOUND bank, mixed like the native player (0x501f40, 0x502200).
import { game } from './state.mjs';

export const volume = { effects: 0.6, voices: 0.8 };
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
// Each sound id owns one buffer in the original (0x542140), so replaying an id restarts it
// instead of layering another copy.
const playing = new Map();
async function play(id, gain, pan = 0) {
  if (id < 0 || gain <= 0) return;
  const buffer = await load(id);
  if (!buffer) return;
  try {
    playing.get(id)?.stop();
  } catch {
    // already ended
  }
  const ac = audio(),
    source = ac.createBufferSource(),
    level = ac.createGain(),
    panner = ac.createStereoPanner();
  source.buffer = buffer;
  level.gain.value = gain;
  panner.pan.value = pan;
  source.connect(level).connect(panner).connect(ac.destination);
  source.onended = () => playing.get(id) === source && playing.delete(id);
  playing.set(id, source);
  source.start();
}

// Native 0x501f40, distances in cells from the screen centre: full volume within 4,
// falling linearly to a tenth at 32; the far channel fades out between 4 and 10 cells.
export function positional(dx, dy) {
  const d = Math.max(Math.abs(dx), Math.abs(dy)),
    near = d < 4 ? 1 : d < 32 ? (3170 - 90 * d) / 2900 : 0.1,
    side = Math.abs(dx),
    far = side <= 3 ? 1 : side < 11 ? ((10 - side) * 100) / 700 : 0;
  return { gain: near, pan: Math.sign(dx) * (1 - far) };
}

// Plays the simulation's queued sounds; one copy of each id per frame (the loudest).
export function playQueued() {
  const queued = game.sim.sounds.splice(0),
    loudest = new Map(),
    cx = game.camera.x / 48 - 0.5,
    cy = game.camera.y / 24 - 0.5;
  for (const s of queued) {
    const id = s.id + Math.floor(Math.random() * Math.max(1, s.variants));
    if (s.x === undefined) {
      play(id, volume.voices);
      continue;
    }
    if (game.sim.fog && !game.sim.seen({ owner: 8, x: s.x, y: s.y })) continue;
    const p = positional(s.x - cx, s.y - cy);
    if ((loudest.get(id)?.gain ?? -1) < p.gain) loudest.set(id, p);
  }
  // At most 16 positional sounds per frame; the lowest priority goes first (0x501f40).
  const priority = id => game.manifest.audio[id]?.priority ?? 0;
  [...loudest]
    .sort((a, b) => priority(b[0]) - priority(a[0]) || b[1].gain - a[1].gain)
    .slice(0, 16)
    .forEach(([id, p]) => play(id, p.gain * volume.effects, p.pan));
}

// Native 0x44b040 / 0x44b200 / 0x456200: the first selected unit answers with the next line
// of its select, order or attack sequence; other players' units give the generic click (CONST 0x3a8).
export function voice(kind) {
  const e = game.sim.entity(game.selected[0]);
  if (!e) return;
  if (e.owner !== game.sim.player) return kind === 'select' && play(2, volume.voices);
  const v = game.sim.type(e).voice,
    lines = v?.[kind];
  if (!lines?.length || v.base < 0) return kind === 'select' && play(2, volume.voices);
  const key = `${e.type}:${kind}`,
    i = (turns.get(key) ?? 0) % lines.length;
  turns.set(key, i + 1);
  play(v.base + lines[i], volume.voices);
}
// HUD buttons click with CONST 0x3a4 (native command handler 0x44db60).
export const click = () => play(0, volume.voices);
// Interface sounds the HUD plays by CONST id (playVoice 0x501f40).
export const uiSound = id => play(id, volume.voices);
