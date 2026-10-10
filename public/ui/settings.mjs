// Player options: game speed (native speed table, default Normal), scroll speed and volumes.
// Kept in this browser only.
import { $, game } from './state.mjs';
import { volume } from './audio.mjs';
import { setMusicVolume } from './feedback.mjs';

// Native speed table [16, 12, 8, 6, 4] (period per tick; 8 = 15 ticks/s at Normal).
const PERIODS = [16, 12, 8, 6, 4],
  SPEED_NAMES = ['Slowest', 'Slow', 'Normal', 'Fast', 'Fastest'],
  KEY = 'outlive-options';
export const settings = { speed: 2, scroll: 5, music: 25, effects: 60, voices: 80 };

export const speedFactor = () => 8 / PERIODS[settings.speed];
export const scrollFactor = () => settings.scroll / 5;

function apply() {
  volume.effects = settings.effects / 100;
  volume.voices = settings.voices / 100;
  setMusicVolume(settings.music / 100);
}
const label = (name, v) => (name === 'speed' ? SPEED_NAMES[v] : name === 'scroll' ? v : `${v}%`);

export function initSettings() {
  try {
    Object.assign(settings, JSON.parse(localStorage.getItem(KEY) || '{}'));
  } catch {
    // ponytail: storage unavailable (private mode); defaults apply.
  }
  apply();
  const form = $('options-form');
  for (const input of form.querySelectorAll('label > input')) {
    if (input.closest('#battle-options')) continue;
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
  // Player settings stored in the simulation: maintenance (+0xdcfa) and research investment (+0xdcfe).
  for (const input of $('battle-options').querySelectorAll('input'))
    input.oninput = () => {
      const p = game.sim?.players[game.sim.player];
      if (p) p[input.name] = Number(input.value);
      input.nextElementSibling.value = `${input.value}%`;
    };
  for (const id of ['settings-menu', 'options-battle'])
    $(id).onclick = () => {
      const inBattle = game.sim && !$('battle').classList.contains('hidden'),
        p = inBattle ? game.sim.players[game.sim.player] : null;
      $('battle-options').disabled = !p;
      for (const input of $('battle-options').querySelectorAll('input')) {
        input.value = p?.[input.name] ?? 100;
        input.nextElementSibling.value = `${input.value}%`;
      }
      $('options-dialog').showModal();
    };
}
