// Text readouts outside the original HUD: the Menu dropdown toolbar and the mode line.
import { BUILDINGS } from '../simulation.mjs';
import { $, game } from './state.mjs';
import { notify } from './feedback.mjs';
import { uiSound } from './audio.mjs';
import { hudState } from './view.mjs';

const ACTIONS = { 'spy:1': 'Open Sight', 'spy:4': 'Lock Buildings', 'spy:5': 'Redirect ICBM', sell: 'Sell Units', load: 'Load Unit', repairUnit: 'Repair Unit', recycle: 'Recycle Unit', dominate: 'Domination', timeBomb: 'Time Bomb', landMine: 'Land Mine', teleport: 'Teleport', incendiary: 'Incendiary Missile', airstrike: 'Airstrike', incubate: 'Incubation', radioactiveCloud: 'Radioactive Cloud', incineratorBeam: 'Incinerator Beam', energySteal: 'Energy Steal', clone: 'Clone', hologram: 'Hologram', freezeDevices: 'Freeze Device', icbm: 'ICBM', rally: 'Rally Point', demolish: 'Demolish Buildings', retreatPoint: 'Retreat Point', attackMove: 'Attack', escort: 'Escort', harass: 'Harass', patrol: 'Patrol', repair: 'Repair Buildings' };
const twoDigits = n => String(Math.floor(n)).padStart(2, '0');

export function updateReadouts() {
  const { sim } = game,
    player = sim.players[sim.player];
  $('credits').textContent = Math.floor(player.credits).toLocaleString();
  $('power').textContent = `${player.energy} / ${player.demand}`;
  $('power').style.color = player.energy < player.demand ? '#f09c79' : '';
  $('army-count').textContent = sim.owned().filter(e => !BUILDINGS.has(e.type)).length;
  $('time').textContent = `${twoDigits(sim.time / 60)}:${twoDigits(sim.time % 60)}`;
  game.selected = game.selected.filter(
    id => sim.entity(id) && !sim.entity(id).carriedBy && !sim.entity(id).repairFacility,
  );
  for (const event of sim.events) {
    if (event.shown) continue;
    event.shown = true;
    if (event.text) notify(event.text);
    if (event.chat) game.hud.log(event.text, hudState().clock);
    if (event.sound !== undefined) uiSound(game.hud.constant(event.sound));
  }
}

export function updateUI() {
  const { sim } = game;
  if (!sim) return;
  $('mode-label').textContent = game.exploring
    ? 'MAP EXPLORATION — all terrain visible'
    : game.placement
      ? `PLACE ${sim.types.get(game.placement.type).name.toUpperCase()} · Right-click to cancel`
      : game.action
        ? `${(ACTIONS[game.action] ?? game.action).toUpperCase()} · Select a target`
        : sim.paused
          ? 'PAUSED'
          : '';
  updateReadouts();
}
