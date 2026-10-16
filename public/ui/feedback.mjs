// Player feedback: on-screen notices, menu click sound and the music toggle.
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

const soundtrack = new Audio();
soundtrack.loop = true;
// The music buffer goes through the same percent → dB table (0x5415d0) as effects.
export const setMusicVolume = v => (soundtrack.volume = level(v));
let musicOn = false;

export async function toggleMusic() {
  musicOn = !musicOn;
  if (musicOn) {
    if (!soundtrack.src) soundtrack.src = '/assets/music/0.wav';
    try {
      await soundtrack.play();
    } catch {
      musicOn = false;
    }
  } else soundtrack.pause();
  $('music-menu').textContent = `Music: ${musicOn ? 'on' : 'off'}`;
  $('music-battle').textContent = musicOn ? '♫ on' : '♫ off';
}

// Menu effects have known scope; gameplay voice/weapon assignments remain unknown.
export function clickSound() {
  if (!musicOn) return;
  const audio = new Audio('/assets/audio/sound_menu-0.wav');
  audio.volume = 0.2;
  audio.play().catch(() => {});
}
