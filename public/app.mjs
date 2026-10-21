// Browser client entry point: menus, battle start/stop and the frame loop.
// Rendering, input and the HUD live in ./ui/ and ./hud.mjs; the game itself in ./simulation.mjs.
import { Simulation, clamp } from './simulation.mjs';
import { createHud } from './hud.mjs';
import { $, game } from './ui/state.mjs';
import { canvas } from './ui/canvas.mjs';
import { loadImage, readyImage, getJSON, atlas } from './ui/assets.mjs';
import { notify, updateNotice, clearNotice, toggleMusic } from './ui/feedback.mjs';
import { playQueued, uiSound } from './ui/audio.mjs';
import { edgeScroll } from './ui/cursor.mjs';
import { initSettings, settings, speedFactor, scrollFactor } from './ui/settings.mjs';
import {
  resize,
  watchViewportSize,
  centerBase,
  screenOf,
  makeMinimap,
  drawMinimap,
  render,
  savedMemory,
  restoreMemory,
} from './ui/view.mjs';
import { initInput } from './ui/input.mjs';
import { updateReadouts, updateUI } from './ui/panel.mjs';
import { initDialogs } from './ui/reference.mjs';

let raf = 0,
  last = 0,
  uiTimer = 0;

async function mapChanged() {
  $('play').disabled = true;
  $('explore').disabled = true;
  try {
    const id = $('map-select').value;
    game.map = await getJSON(`/assets/maps/${id}.json`);
    $('map-description').textContent = game.map.description
      .replace(/^Players needed:\s*\d+\s*/i, '')
      .trim();
    $('map-details').textContent =
      `${game.map.width} × ${game.map.height} · ${game.map.terrain === 'forest' ? 'Forest' : 'Urban'} · ${game.map.players.length} armies`;
    $('army-select').replaceChildren(
      ...game.map.players.map(
        p =>
          new Option(
            `${p.name || `Army ${p.id + 1}`} · ${p.faction === 1 ? 'Robots' : 'Humans'}`,
            p.id,
          ),
      ),
    );
    $('play').disabled = false;
    $('explore').disabled = false;
  } catch (error) {
    $('loading-status').textContent = error.message;
  }
}

// Everything a battle can show later (each army's buildable types in its colour, the fogged
// variants, effect pages), fetched and decoded in the background so first draws don't pop in.
// ponytail: skips masks, translucent and hologram atlases; add them if those still pop.
function warmUp() {
  const { sim, manifest } = game;
  for (const p of sim.players)
    for (const [type, t] of sim.types) {
      const info = manifest.unitImages[type];
      if (!info || info.colors < 2 || t.faction !== p.faction) continue;
      const building = info.kind === 'building',
        sheets = [...(building ? [''] : []), ...(info.parts?.length ? ['-p'] : [])];
      // Only buildings stay drawn under fog (sprites.mjs: '-fog' / '-p-fog').
      if (building && sim.fog && t.paletteVariants) sheets.push(...sheets.map(s => `${s}-fog`));
      for (const s of sheets) atlas(type, p.color, s).decode().catch(() => {});
    }
  for (const page of new Set(Object.values(manifest.sprites).map(s => s.page)))
    loadImage(`/assets/sprites/${page}.png`).decode().catch(() => {});
}

async function enter(explore = false, saved = null) {
  $('play').disabled = true;
  $('loading-status').textContent = 'Preparing terrain and armies…';
  try {
    if (saved) {
      const data = JSON.parse(saved),
        record = game.manifest.maps.find(m => m.id === data.mapId);
      if (!record) throw new Error('Saved game.map not found');
      game.map = await getJSON(`/assets/maps/${record.id}.json`);
      $('map-select').value = record.id;
    }
    game.exploring = explore;
    game.sim = new Simulation(game.map, game.types, {
      player: Number($('army-select').value) || 0,
      ai: explore ? false : $('ai-option').checked,
      difficulty: Number($('difficulty-select').value),
      fog: explore ? false : $('fog-option').checked,
      rangeMask: game.rangeMask,
      move: game.move,
      research: game.research,
      market: game.market,
      intelligence: game.intelligence,
      seed: (Math.random() * 2 ** 32) >>> 0,
    });
    if (saved) game.sim.load(JSON.parse(saved).state);
    game.selected = [];
    game.routeSlot = 0;
    game.hudMode = null;
    game.groups.clear();
    game.action = null;
    game.placement = null;
    clearNotice();
    game.terrainImage = await readyImage(`/assets/terrain/${game.map.terrain}.png`);
    const unique = new Set(
      game.sim.entities.map(e => `${e.type}:${game.sim.players[e.owner]?.color ?? 0}`),
    );
    await Promise.all(
      [...unique].map(async key => {
        const [type, color] = key.split(':').map(Number),
          info = game.manifest.unitImages[type],
          im =
            info &&
            (info.kind === 'building'
              ? atlas(type, color)
              : info.parts?.length
                ? atlas(type, color, '-p')
                : null);
        if (im && !im.complete) await im.decode().catch(() => {});
      }),
    );
    warmUp();
    await game.hud.preload(game.sim.players[game.sim.player].faction);
    await makeMinimap();
    if (saved) restoreMemory(JSON.parse(saved).memory);
    centerBase();
    $('battle').classList.remove('menu-open');
    game.hudMenu = null;
    $('menu').classList.add('hidden');
    $('battle').classList.remove('hidden');
    $('battle-title').textContent = game.map.name.toUpperCase();
    $('result').classList.add('hidden');
    $('pause').textContent = 'Pause';
    $('mode-label').textContent = explore ? 'MAP EXPLORATION — all terrain visible' : '';
    resize();
    updateUI();
    last = performance.now();
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(frame);
    canvas.focus();
    if (!explore) notify('Select your units. Right-click to move, gather, repair, or attack.');
  } catch (error) {
    $('loading-status').textContent = `Could not launch: ${error.message}`;
    console.error(error);
  } finally {
    $('play').disabled = false;
  }
}
$('play').onclick = () => enter(false);
$('explore').onclick = () => enter(true);
$('map-select').onchange = mapChanged;
$('back').onclick = () => {
  cancelAnimationFrame(raf);
  $('battle').classList.add('hidden');
  $('menu').classList.remove('hidden');
  $('loading-status').textContent = 'Original assets loaded.';
  $('resume').disabled = !localStorage.getItem('outlive-save-v1');
};
$('pause').onclick = () => {
  if (!game.sim || game.exploring) return;
  game.sim.paused = !game.sim.paused;
  $('pause').textContent = game.sim.paused ? 'Resume' : 'Pause';
  // The pause command (0x4cd560 case 'h') answers with CONST 0x3f8 / 0x3fc.
  uiSound(game.hud.constant(game.sim.paused ? 0x3f8 : 0x3fc));
  notify(game.sim.paused ? 'Simulation paused.' : 'Simulation resumed.');
};
// The save is stored gzipped: a late game's JSON outgrows the ~5M-character localStorage quota.
// mapId stays readable without unpacking (the menu shows the saved map's name).
const pipe = (data, stream) => new Response(new Blob([data]).stream().pipeThrough(stream));
$('save').onclick = async () => {
  if (game.exploring) {
    notify('Map exploration is not a saved game.');
    return;
  }
  try {
    const mapId = $('map-select').value,
      json = JSON.stringify({ mapId, state: JSON.parse(game.sim.save()), memory: savedMemory() }),
      gzip = new Uint8Array(await pipe(json, new CompressionStream('gzip')).arrayBuffer());
    localStorage.setItem('outlive-save-v1', JSON.stringify({ mapId, gzip: gzip.toBase64() }));
    notify('Game saved in this browser.');
  } catch (e) {
    notify(`Could not save: ${e.message}`);
  }
};
$('resume').onclick = async () => {
  const saved = localStorage.getItem('outlive-save-v1');
  if (!saved) return;
  // Saves from before compression hold the state as plain JSON.
  const { gzip } = JSON.parse(saved);
  enter(false, gzip ? await pipe(Uint8Array.fromBase64(gzip), new DecompressionStream('gzip')).text() : saved);
};
$('fullscreen').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await $('battle').requestFullscreen();
  } catch {
    notify('Fullscreen is unavailable.');
  }
};

function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  const pan = (650 * dt * scrollFactor()) / game.camera.zoom;
  if (game.keys.has('ArrowLeft')) game.camera.x -= pan;
  if (game.keys.has('ArrowRight')) game.camera.x += pan;
  if (game.keys.has('ArrowUp')) game.camera.y -= pan;
  if (game.keys.has('ArrowDown')) game.camera.y += pan;
  // Mouse edge scrolling: the edge hotspots scroll as the arrow keys do (0x444090).
  const edge = edgeScroll();
  if (edge) {
    game.camera.x += edge[0] * pan;
    game.camera.y += edge[1] * pan;
  }
  game.camera.x = clamp(game.camera.x, 0, game.map.width * 48);
  game.camera.y = clamp(game.camera.y, 0, game.map.height * 24);
  if (!game.exploring) game.sim.step(dt * speedFactor());
  playQueued();
  render();
  uiTimer += dt;
  if (uiTimer > 0.2) {
    uiTimer = 0;
    updateReadouts();
    drawMinimap();
  }
  updateNotice(dt);
  if (game.sim.result) {
    $('result').textContent = game.sim.result;
    $('result').classList.remove('hidden');
  }
  raf = requestAnimationFrame(frame);
}

watchViewportSize();
initInput();
initDialogs();
initSettings();
// Menu screens (Main → Single Player → Custom Map) on the 640×480 stage.
for (const b of document.querySelectorAll('[data-go]'))
  b.onclick = () => ($('stage').dataset.screen = b.dataset.go);
const fitStage = () =>
  $('stage').style.setProperty('--s', Math.min(innerWidth / 640, innerHeight / 480));
addEventListener('resize', fitStage);
fitStage();
$('music-menu').onclick = toggleMusic;
$('music-battle').onclick = toggleMusic;

try {
  [
    game.manifest,
    game.types,
    game.research,
    game.market,
    game.intelligence,
    game.help,
    game.researchButtons,
    game.rangeMask,
    game.move,
  ] = await Promise.all([
    getJSON('/assets/manifest.json'),
    getJSON('/assets/units.json'),
    getJSON('/assets/research.json'),
    getJSON('/assets/market.json'),
    getJSON('/assets/intelligence.json'),
    getJSON('/assets/help.json'),
    getJSON('/assets/research_button.json'),
    fetch('/assets/raw/GUARD_MSK.bin')
      .then(r => r.arrayBuffer())
      .then(b => new Uint8Array(b, 0, 16384)),
    fetch('/assets/raw/MOVE.bin')
      .then(r => r.arrayBuffer())
      .then(b => new Uint8Array(b)),
  ]);
  game.hud = createHud({
    manifest: game.manifest,
    load: loadImage,
    researchButtons: game.researchButtons,
    sound: uiSound,
  });
  await game.hud.init();
  game.hud.setResolution(settings.resolution);
  $('map-select').replaceChildren(
    ...game.manifest.maps.map(m => new Option(`${m.name} · ${m.players} armies`, m.id)),
  );
  $('map-select').value = 'duel-map';
  $('map-select').disabled = false;
  await mapChanged();
  $('resume').disabled = !localStorage.getItem('outlive-save-v1');
  $('loading-status').textContent =
    `${game.manifest.maps.length} original maps · ${Object.keys(game.manifest.unitImages).length} composed object types`;
} catch (error) {
  $('loading-status').textContent =
    'Assets missing or unreadable. Run “npm run extract” in the project, then reload.';
  console.error(error);
}

// Inspection bridge for local browser verification.
window.outlive = {
  // Client state (pending command, placement, pointer) for cursor checks.
  get client() {
    return game;
  },
  get simulation() {
    return game.sim;
  },
  get selection() {
    return [...game.selected];
  },
  get camera() {
    return { ...game.camera };
  },
  get map() {
    return game.map;
  },
  screenOf,
  select(ids) {
    game.selected = [...ids];
    game.hudMenu = null;
  },
  set menu(menu) {
    game.hudMenu = menu;
    if (menu === 'advanced') game.hudOptions = game.sim.advancedOptions(game.selected);
  },
  view(x, y, zoom = game.camera.zoom) {
    game.camera.x = x;
    game.camera.y = y;
    game.camera.zoom = zoom;
  },
};
