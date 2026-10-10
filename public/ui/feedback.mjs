// Player feedback: on-screen notices, menu click sound and the music toggle.
import { $ } from './state.mjs';

let noticeTimer = 0;

export function notify(text) {
  $('notification').textContent = text;
  $('notification').classList.add('visible');
  noticeTimer = 4;
}

// Hides the notice after it has been shown for a few seconds.
export function updateNotice(dt) {
  if (noticeTimer <= 0) return;
  noticeTimer -= dt;
  if (noticeTimer <= 0) $('notification').classList.remove('visible');
}

export function clearNotice() {
  noticeTimer = 0;
  $('notification').classList.remove('visible');
}

const soundtrack = new Audio();
soundtrack.loop = true;
soundtrack.volume = 0.24;
export const setMusicVolume = v => (soundtrack.volume = v);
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
