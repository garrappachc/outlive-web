// Browser client entry point: menus, battle start/stop and the frame loop.
// Rendering, input and the HUD live in ./ui/ and ./hud.mjs; the game itself in ./simulation.mjs.
import { Simulation, clamp } from './simulation.mjs';
import { createHud } from './hud.mjs';
import { $, game } from './ui/state.mjs';
import { removeGroupMember } from './ui/control-groups.mjs';
import { canvas } from './ui/canvas.mjs';
import { loadImage, readyImage, getJSON, atlas, paletteColor, track } from './ui/assets.mjs';
import { notify, updateNotice, clearNotice, playMusic, stopMusic } from './ui/feedback.mjs';
import { playQueued, uiSound, preloadSounds, playMapSound } from './ui/audio.mjs';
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
  blinkUnit,
} from './ui/view.mjs';
import { initInput } from './ui/input.mjs';
import { updateModeLabel, updateReadouts, updateUI } from './ui/panel.mjs';
import { refreshCommandPanel } from './ui/command-panel.mjs';
import { initDialogs } from './ui/reference.mjs';
import { createMenu } from './ui/menu.mjs';
import { showLoading, hideLoading, PLATE } from './ui/loading.mjs';
import {
  saves, clock, zip, initSaves, putSave, readSave, deleteSave, serializeBattle, restoreBattle,
} from './ui/saves.mjs';

let raf = 0,
  last = 0,
  uiTimer = 0,
  menu = null;

// Umami events (index.html); a no-op when the tracker is blocked or the host isn't listed.
const report = (name, data) => window.umami?.track(name, data);
const minutes = () => Math.round(game.sim.time / 60);
addEventListener('error', e => report('js-error', { message: e.message, at: `${e.filename}:${e.lineno}` }));
addEventListener('unhandledrejection', e => report('js-error', { message: String(e.reason) }));

// Everything a battle can show later (each army's buildable types in its colour, the fogged
// variants, effect pages, the bars' and route point's palettes), fetched and decoded before the
// loading screen closes so first draws don't pop in.
function warmUp() {
  const { sim, manifest } = game,
    pending = [];
  for (const p of sim.players)
    for (const [type, t] of sim.types) {
      const info = manifest.unitImages[type];
      if (!info || info.colors < 2 || t.faction !== p.faction) continue;
      const building = info.kind === 'building',
        sheets = [...(building ? [''] : []), ...(info.parts?.length ? ['-p'] : [])];
      // Only buildings stay drawn under fog (sprites.mjs: '-fog' / '-p-fog').
      if (building && sim.fog && t.paletteVariants) sheets.push(...sheets.map(s => `${s}-fog`));
      for (const s of sheets) pending.push(atlas(type, p.color, s));
    }
  for (const page of new Set(Object.values(manifest.sprites).map(s => s.page)))
    pending.push(loadImage(`/assets/sprites/${page}.png`));
  // The HP / charge bars 9049–9154 and route point 9157 (tools/extract.mjs worldMarks).
  for (const s of Object.values(manifest.sprites))
    if ((s.id >= 9049 && s.id <= 9154) || s.id === 9157)
      for (let palette = 1; palette < s.palettes; palette++)
        pending.push(loadImage(`/assets/colors/${s.id}-${palette}.png`));
  return decoded(pending);
}
// The effect masks, cloud transparency levels and each army's hologram banks (sprites.mjs):
// awaited for a saved game, which may already show them, else fetched once the battle runs.
function warmUpEffects() {
  const { sim, manifest } = game,
    pending = [];
  for (const p of sim.players)
    for (const [type, t] of sim.types) {
      const info = manifest.unitImages[type];
      if (!info || info.colors < 2 || t.faction !== p.faction) continue;
      if (info.kind === 'building' || t.paletteVariants < 2) continue;
      // A hologram's part at level ((flags >> 2) & 7) + 4 below 8 uses that level's bank, or
      // bank 1 for two-bank palettes (drawParts).
      const banks = new Set();
      for (const part of info.parts ?? []) {
        const level = (((t.graphics[part.slot].flags & 0xff) >> 2) & 7) + 4;
        if (!part.shadow && level < 8) banks.add(t.paletteVariants === 2 ? 1 : level);
      }
      for (const bank of banks) pending.push(atlas(type, p.color, `-p-b${bank}`));
    }
  for (const [type, t] of sim.types) {
    if (!manifest.unitImages[type]) continue;
    if ([2, 3, 4].includes(t.renderMode)) pending.push(atlas(type, 0, '-mask'));
    if ([93, 162, 171].includes(type))
      for (let level = 1; level <= 7; level++) pending.push(atlas(type, 0, `-p${level}`));
  }
  return decoded(pending);
}
const decoded = images => Promise.all(images.map(im => im.decode().catch(() => {})));

// setup: the Game Configuration's choice (ui/menu.mjs) — the map, the player's slot and the
// slots left closed, whose armies are taken off the map — or just { mapId } with defaults.
// Each stage shows its loading plate over the player's side's picture (0x501580).
async function enter(explore = false, saved = null, setup = null) {
  stopMusic();
  showLoading('main', PLATE.map);
  try {
    const battle = saved ? JSON.parse(saved) : null,
      id = battle ? battle.mapId : setup?.map?.manifest.id ?? setup?.mapId ?? menu.current?.id ?? 'duel-map';
    const record = game.manifest.maps.find(m => m.id === id);
    if (!record) throw new Error('Saved map not found');
    const map = setup?.map ?? (await getJSON(`/assets/maps/${record.id}.json`)),
      closed = setup?.closed ?? [];
    game.mapId = record.id;
    game.map = { ...map, objects: map.objects.filter(o => !closed.includes(o.owner)) };
    game.exploring = explore;
    game.sim = new Simulation(game.map, game.types, {
      player: setup?.player ?? 0,
      ai: !explore,
      difficulty: settings.difficulty,
      fog: !explore,
      rangeMask: game.rangeMask,
      move: game.move,
      research: game.research,
      market: game.market,
      intelligence: game.intelligence,
      onEntityRemoved: id => removeGroupMember(game.groups, id),
      seed: (Math.random() * 2 ** 32) >>> 0,
      gameType: setup?.gameType ?? 0,
    });
    game.groups = battle ? restoreBattle(game.sim, battle) : new Map();
    const side = game.sim.players[game.sim.player].faction === 1 ? 'robot' : 'human';
    showLoading(side, PLATE.terrainImages);
    game.selected = [];
    game.routeSlot = 0;
    game.hudMode = null;
    game.action = null;
    game.placement = null;
    clearNotice();
    game.terrainImage = await readyImage(`/assets/terrain/${game.map.terrain}.png`);
    showLoading(side, PLATE.unitImages);
    const unique = new Set(
      game.sim.entities.map(e => `${e.type}:${paletteColor(e)}`),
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
    showLoading(side, PLATE.interfaceImages);
    await game.hud.preload(game.sim.players[game.sim.player].faction);
    showLoading(side, PLATE.dataStructures);
    await Promise.all([makeMinimap(), warmUp(), preloadSounds(), saved && warmUpEffects()]);
    hideLoading();
    const me = game.sim.players[game.sim.player];
    if (!me.defeated) playMusic(me.faction === 1 ? 4 : 1);
    if (!saved) warmUpEffects();
    if (battle) restoreMemory(battle.memory);
    centerBase();
    $('battle').classList.remove('menu-open');
    game.hudMenu = null;
    menu.stop();
    $('menu').classList.add('hidden');
    $('battle').classList.remove('hidden');
    $('battle-title').textContent = game.map.name.toUpperCase();
    game.ended = false;
    $('pause').textContent = 'Pause';
    $('mode-label').textContent = explore ? 'MAP EXPLORATION — all terrain visible' : '';
    resize();
    updateUI();
    last = performance.now();
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(frame);
    canvas.focus();
    if (!explore) notify('Select your units. Right-click to move, gather, repair, or attack.');
    report('battle-start', {
      map: game.mapId,
      difficulty: settings.difficulty,
      mode: explore ? 'explore' : saved ? 'load' : 'new',
    });
  } catch (error) {
    hideLoading();
    report('launch-failed', { error: error.message });
    $('loading-status').textContent = `Could not launch: ${error.message}`;
    console.error(error);
  }
}
$('explore').onclick = () => enter(true);
// The battle menu's Load and Restart (ui/input.mjs).
game.loadGame = resume;
game.restart = () =>
  enter(game.exploring, null, game.setup?.map.manifest.id === game.mapId ? game.setup : { mapId: game.mapId });
$('back').onclick = () => {
  if (!game.exploring && !game.sim.result) report('battle-quit', { map: game.mapId, minutes: minutes() });
  cancelAnimationFrame(raf);
  $('battle').classList.add('hidden');
  $('menu').classList.remove('hidden');
  $('loading-status').textContent = '';
  menu.start();
  playMusic(0);
};
$('pause').onclick = () => {
  if (!game.sim || game.exploring) return;
  game.sim.paused = !game.sim.paused;
  $('pause').textContent = game.sim.paused ? 'Resume' : 'Pause';
  // The pause command (0x4cd560 case 'h') answers with CONST 0x3f8 / 0x3fc and posts no message.
  uiSound(game.hud.constant(game.sim.paused ? 0x3f8 : 0x3fc));
};
// Save adds a new browser save (ui/saves.mjs), named after the map and the game clock.
// ponytail: the original's typed save names (HOT 185) and overwrite-by-name aren't here.
$('save').onclick = async () => {
  if (game.exploring) {
    notify('Map exploration is not a saved game.');
    return;
  }
  try {
    const mapId = game.mapId,
      time = game.sim.time,
      json = serializeBattle(game, savedMemory());
    await putSave({
      name: `${game.map.name} ${clock(time)}`,
      mapId,
      time,
      savedAt: Date.now(),
      gzip: await zip(json),
    });
    notify('Game saved in this browser.');
    report('game-saved');
  } catch (e) {
    notify(`Could not save: ${e.message}`);
  }
};
async function resume(id) {
  if (id === undefined) return;
  try {
    enter(false, await readSave(id));
  } catch (e) {
    // From the battle menu or the Load Game screen, whichever is showing.
    notify(`Could not load: ${e.message}`);
    $('loading-status').textContent = `Could not load: ${e.message}`;
  }
}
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
  // Event actions 1 and 48 (triggers.mjs): centre the view, set the selection.
  if (game.sim.cameraTo) {
    game.camera.x = (game.sim.cameraTo.x + 0.5) * 48;
    game.camera.y = (game.sim.cameraTo.y + 0.5) * 24;
    game.sim.cameraTo = null;
  }
  for (const id of game.sim.blinks?.splice(0) ?? []) blinkUnit(id);
  if (game.sim.mapSound) {
    playMapSound(game.sim.mapSound);
    game.sim.mapSound = null;
  }
  if (game.sim.selectTo) {
    game.selected = game.sim.selectTo.filter(id => game.sim.entity(id));
    game.hudMenu = null;
    game.sim.selectTo = null;
  }
  playQueued();
  if (refreshCommandPanel(game)) updateModeLabel();
  render();
  uiTimer += dt;
  if (uiTimer > 0.2) {
    uiTimer = 0;
    updateReadouts();
    drawMinimap();
  }
  updateNotice(dt);
  // The end screen is the communication display's notice (hud.mjs); this runs once.
  if (game.sim.result && !game.ended) {
    game.ended = true;
    report('battle-end', { map: game.mapId, result: game.sim.result, minutes: minutes() });
    // The end of the battle stops the music for its result's sound, CONST 0x4a8 / 0x4ac (0x433290).
    stopMusic();
    uiSound(game.hud.constant(game.sim.result === 'Victory' ? 0x4a8 : 0x4ac));
  }
  raf = requestAnimationFrame(frame);
}

watchViewportSize();
initInput();
initDialogs();
initSettings();
const fitStage = () =>
  document.documentElement.style.setProperty('--s', Math.min(innerWidth / 640, innerHeight / 480));
addEventListener('resize', fitStage);
fitStage();

showLoading('init', PLATE.loading);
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
    track(fetch('/assets/raw/GUARD_MSK.bin'))
      .then(r => r.arrayBuffer())
      .then(b => new Uint8Array(b, 0, 16384)),
    track(fetch('/assets/raw/MOVE.bin'))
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
  await initSaves(id => game.manifest.maps.find(m => m.id === id)?.name ?? id).catch(e =>
    console.warn('Browser saves are unavailable:', e),
  );
  game.hud.setResolution(settings.resolution);
  menu = createMenu({
    root: $('stage'),
    manifest: game.manifest,
    actions: {
      saves: () => saves,
      load: resume,
      remove: deleteSave,
      play: setup => enter(false, null, (game.setup = setup)),
    },
  });
  await menu.init();
  menu.start();
  playMusic(0);
  $('explore').disabled = false;
  $('loading-status').textContent = '';
  hideLoading();
  $('menu').classList.remove('hidden');
} catch (error) {
  $('loading-message').textContent =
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
  get menu() {
    return menu;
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
  view(x, y) {
    game.camera.x = x;
    game.camera.y = y;
  },
};
