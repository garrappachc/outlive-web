// Player options: computer difficulty, game speed (native speed table, default Normal), scroll
// speed and volumes. Kept in this browser only.
import { $ } from './state.mjs';
import { volume } from './audio.mjs';
import { setMusicVolume } from './feedback.mjs';

// Native speed table [16, 12, 8, 6, 4] (period per tick; 8 = 15 ticks/s at Normal).
const PERIODS = [16, 12, 8, 6, 4],
  SPEED_NAMES = ['Slowest', 'Slow', 'Normal', 'Fast', 'Fastest'],
  // Native difficulty byte 0x593c33 (a profile setting) plus the port's trained knobs.
  DIFFICULTY_NAMES = ['Easy', 'Normal', 'Hard', 'Trained'],
  KEY = 'outlive-options';
// gamma / mouse: the in-game Options pages' Gamma Correction (0–8) and Mouse Speed (0–4).
// resolution: the applied in-game resolution, 0–2 (profile +0x25a0; the original defaults to
// 640×480, this port to 1024×768).
export const settings = {
  difficulty: 1,
  speed: 2,
  scroll: 5,
  music: 25,
  effects: 60,
  voices: 80,
  gamma: 4,
  mouse: 2,
  resolution: 2,
};

export const speedFactor = () => 8 / PERIODS[settings.speed];
export const scrollFactor = () => settings.scroll / 5;

function apply() {
  volume.effects = settings.effects;
  volume.voices = settings.voices;
  setMusicVolume(settings.music);
  // ponytail: gamma as a CSS brightness ramp over the battlefield canvas.
  document.getElementById('world').style.filter = `brightness(${0.6 + settings.gamma * 0.1})`;
}
// Changes one option from the in-game menu (hud.mjs) or the menu screens and keeps it.
export function setSetting(name, value) {
  settings[name] = value;
  apply();
  const input = $('options-form').elements[name];
  if (input) {
    input.value = value;
    input.nextElementSibling.value = label(name, value);
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // ponytail: storage unavailable; the change lasts this session.
  }
}
const label = (name, v) =>
  name === 'speed'
    ? SPEED_NAMES[v]
    : name === 'difficulty'
      ? DIFFICULTY_NAMES[v]
      : name === 'scroll'
        ? v
        : `${v}%`;

export function initSettings() {
  try {
    Object.assign(settings, JSON.parse(localStorage.getItem(KEY) || '{}'));
  } catch {
    // ponytail: storage unavailable (private mode); defaults apply.
  }
  apply();
  const form = $('options-form');
  for (const input of form.querySelectorAll('label > input')) {
    input.value = settings[input.name];
    input.nextElementSibling.value = label(input.name, settings[input.name]);
    input.oninput = () => {
      settings[input.name] = Number(input.value);
      input.nextElementSibling.value = label(input.name, settings[input.name]);
      apply();
      try {
        localStorage.setItem(KEY, JSON.stringify(settings));
      } catch {
        // see above
      }
    };
  }
  // Maintenance and research budgets live in the HUD's credits display (hud.mjs).
  for (const id of ['settings-menu', 'options-battle'])
    $(id).onclick = () => $('options-dialog').showModal();
}
