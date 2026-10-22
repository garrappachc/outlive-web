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
const soundtrack = new Audio();
let track = null,
  musicVolume = 0;
const next = t => (t > 3 ? (t % 3) + 4 : (t % 3) + 1);
soundtrack.onended = () => track && playMusic(next(track));
// Browsers hold audio until the first gesture; the pending track starts then.
function resume() {
  if (track === null || !musicVolume) return;
  soundtrack.play().catch(() => addEventListener('pointerdown', resume, { once: true }));
}
export function playMusic(t) {
  track = t;
  soundtrack.loop = t === 0;
  soundtrack.src = `/assets/music/${t}.wav`;
  resume();
}
export function stopMusic() {
  track = null;
  soundtrack.pause();
}
// The music buffer goes through the same percent → dB table (0x5415d0) as effects.
export function setMusicVolume(v) {
  musicVolume = v;
  soundtrack.volume = level(v);
  if (v) resume();
  else soundtrack.pause();
}
