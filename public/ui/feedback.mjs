// Player feedback: on-screen notices, refusal sound and music.
import { $, game } from './state.mjs';
import { level, uiSound } from './audio.mjs';

// Messages go to the HUD's message lines (hud.mjs); the hidden status element reads them out.
// A repeat of the last message is dropped (0x429760).
export function notify(text) {
  $('notification').textContent = text;
  if (game.messages.at(-1)?.text === text) return;
  game.messages.push({ text, at: performance.now() / 1000 });
  if (game.messages.length > 8) game.messages.shift();
}

// Refused commands use CONST 0x3a0 (SOUND 1), through the voice channel.
// Play even if notify suppresses a repeated line (queueMessage 0x429760).
export function deny(text) {
  notify(text);
  uiSound(game.hud.constant(0x3a0));
}

export function updateNotice() {}

export function clearNotice() {
  game.messages.length = 0;
}

// Music (0x5024b0, next track 0x502700): the menus loop track 0; a battle plays its race's
// three tracks in turn, humans 1→2→3, robots 4→5→6. Leaving the menus and the battle's end stop
// it (0x48be00, 0x433290); music volume 0 stops it and raising it resumes (0x5025a0).
// The stream runs straight from one track into the next, so each is decoded and scheduled to
// start where the last ends; a 22050 Hz context keeps a decoded track near its PCM size.
let context = null,
  output = null,
  sources = [],
  session = 0,
  musicVolume = 0;
const next = t => (t > 3 ? (t % 3) + 4 : (t % 3) + 1);
function music() {
  if (!context) {
    context = new AudioContext({ sampleRate: 22050 });
    output = context.createGain();
    output.gain.value = level(musicVolume);
    output.connect(context.destination);
  }
  return context;
}
const decode = t =>
  fetch(`/assets/music/${t}.wav`)
    .then(r => r.arrayBuffer())
    .then(b => music().decodeAudioData(b));
// Browsers hold audio until the first gesture; the context starts then.
function resume() {
  if (!context || !sources.length || !musicVolume || context.state === 'running') return;
  context.resume();
  // A browser still holding audio lets a later gesture start it.
  addEventListener('pointerdown', resume, { once: true });
}
async function queue(t, buffer, when, id) {
  if (id !== session) return;
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = t === 0;
  source.connect(output);
  source.start(when);
  const previous = sources.at(-1);
  sources = [...sources.slice(-1), source];
  if (musicVolume) resume();
  else context.suspend();
  if (t === 0) return;
  // One track ahead: the one after this is fetched once this one is playing.
  if (previous) await new Promise(ended => (previous.onended = ended));
  if (id !== session) return;
  const following = await decode(next(t)).catch(() => null);
  if (following) queue(next(t), following, when + buffer.duration, id);
}
export async function playMusic(t) {
  stopMusic();
  const id = session,
    buffer = await decode(t).catch(() => null);
  if (!buffer || id !== session) return;
  await queue(t, buffer, music().currentTime, id);
}
export function stopMusic() {
  session++;
  for (const source of sources)
    try {
      source.stop();
    } catch {
      // not started
    }
  sources = [];
}
// The music buffer goes through the same percent → dB table (0x5415d0) as effects.
export function setMusicVolume(v) {
  musicVolume = v;
  if (!context) return;
  output.gain.value = level(v);
  if (v) resume();
  else context.suspend();
}
