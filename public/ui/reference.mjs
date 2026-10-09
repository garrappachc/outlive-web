// The unit reference dialog and the status dialog on the main menu.
import { SECONDARY_RESEARCH, targetDescription, weaponEnabled } from '../sim/weapons.mjs';
import { $, game } from './state.mjs';
import { thumbnail } from './sprites.mjs';

export function initDialogs() {
  document
    .querySelectorAll('[data-close]')
    .forEach(b => (b.onclick = () => b.closest('dialog').close()));
  $('status-open').onclick = () => $('status-dialog').showModal();
  $('reference').onclick = () => {
    if (!game.types) return;
    populateReference();
    $('reference-dialog').showModal();
  };
  $('unit-filter').oninput = populateReference;
}

function populateReference() {
  const filter = $('unit-filter').value.toLowerCase();
  $('unit-grid').replaceChildren();
  for (const t of game.types.filter(t => t.id < 52 && t.name.toLowerCase().includes(filter))) {
    const card = document.createElement('article');
    card.className = 'unit-card';
    card.append(thumbnail(t.id, 4, 96));
    const title = document.createElement('h3');
    title.textContent = t.name;
    card.append(title);
    const stats = document.createElement('dl');
    for (const [label, value] of [
      ['Faction', t.faction === 1 ? 'Robots' : 'Humans'],
      ['Hit points', t.hp],
      ['Cost', t.cost],
      ['Armor', t.armor],
      ['Attack range', t.attackRange],
      ['Sight range', t.sightRange],
      ['Build time', `${t.productionTicks / 5} s`],
    ]) {
      const dt = document.createElement('dt'),
        dd = document.createElement('dd');
      dt.textContent = label;
      dd.textContent = value;
      stats.append(dt, dd);
    }
    card.append(stats);
    for (const w of t.weapons.filter(w => w.damage && w.targetMask)) {
      const p = document.createElement('p'),
        locked = !weaponEnabled(t, w);
      p.className = 'weapon-detail';
      p.textContent = `${w.slot ? 'Secondary' : 'Primary'}: ${w.damage} damage · ${targetDescription(w.targetMask)} · ${(w.delayTicks / 15).toFixed(2)} s between shots${locked ? ` · requires research #${SECONDARY_RESEARCH[t.id]} (not yet playable)` : ''}`;
      card.append(p);
    }
    const description = game.help.find(h => h.includes(`\u0003${t.name}\u0003`));
    if (description) {
      const p = document.createElement('p');
      p.textContent = description.replaceAll('\u0003', '');
      card.append(p);
    }
    $('unit-grid').append(card);
  }
}
