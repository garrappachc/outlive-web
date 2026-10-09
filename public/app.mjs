import {
  Simulation,
  BUILDINGS,
  BUILDERS,
  GATHERERS,
  BUILD_LIST,
  FACTORIES,
  COLORS,
  clamp,
} from './simulation.mjs';
import { SECONDARY_RESEARCH, targetDescription, weaponEnabled } from './sim/weapons.mjs';
import { createHud } from './hud.mjs';
const $ = id => document.getElementById(id);
const images = new Map(),
  keys = new Set(),
  groups = new Map();
let hud,
  hudMenu = null,
  manifest,
  types,
  help,
  rangeMask,
  fogCanvas,
  map,
  sim,
  exploring = false,
  selected = [],
  action = null,
  placement = null,
  terrainImage,
  minimapImage,
  raf = 0,
  last = 0,
  uiTimer = 0,
  noticeTimer = 0;
const camera = { x: 0, y: 0, zoom: 1.3 };
const canvas = $('world'),
  ctx = canvas.getContext('2d'),
  mini = $('minimap').getContext('2d');
let pointer = { x: 0, y: 0 },
  drag = null,
  width = 1,
  height = 1;

function loadImage(url) {
  if (images.has(url)) return images.get(url);
  const im = new Image();
  im.src = url;
  images.set(url, im);
  return im;
}
async function readyImage(url) {
  const im = loadImage(url);
  if (!im.complete) await im.decode();
  return im;
}
async function getJSON(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.json();
}
// Atlases (tools/unit-images.mjs): units = 9 facings × animation frames with a
// separate shadow sheet; buildings = 10 stages plus an animated-overlay sheet.
function atlas(type, color = 4, suffix = '') {
  const info = manifest.unitImages[type];
  if (!info) return null;
  return loadImage(
    `/assets/units/${type}-${info.colors > 1 ? color % info.colors : 0}${suffix}.png`,
  );
}
const teamColor = owner =>
  manifest.teamColors[(sim.players[owner]?.color ?? 8) % manifest.teamColors.length] || '#ccc';
// Native 0x4fd570: construction stage from percent (table 0x55f000), then 7 intact,
// 8–9 damage by HP quarter (table 0x55f068).
const BUILD_STAGE = p =>
  p < 25 ? 0 : p < 38 ? 1 : p < 50 ? 2 : p < 63 ? 3 : p < 75 ? 4 : p < 88 ? 5 : 6;
function stageOf(e, info) {
  if (e.progress < 1) return BUILD_STAGE(Math.floor(e.progress * 100));
  if (e.owner === 8 || info.intact !== 7) return info.intact;
  return [9, 8, 8, 7, 7][Math.floor((e.hp * 4) / e.maxHp)];
}
// Native animation: 0x4d8390 advances one frame-table entry per tick (0xfe loop,
// 0xff stop, 0xfd hold); 0x4d8810 draws part sprite = base + table offset (+ facing).
const NONE = 15,
  anims = new Map(),
  WIND = 50,
  PART1_SHOWN = new Set([4, 5, 6, 9, 11, 28, 30]); // ponytail: wind is fixed at 50 (see STATUS)
const recent = tick => tick !== undefined && sim.tickCount - tick < 6;
function wanted(e, t, slot) {
  const group = k => {
    const v = t.animGroups?.[k * 6 + slot];
    return v === undefined || v === 0xff || slot >= t.parts ? NONE : v;
  };
  if (BUILDINGS.has(e.type)) {
    // Per-type rules from native 0x4fd570 (parts get NONE unless listed).
    const making = e.queue?.length > 0,
      dumping = recent(e.receivingTick),
      loading = recent(e.loadingTick),
      rich = e.richness >= 51 ? 0 : e.richness >= 26 ? 1 : 2;
    const rules = {
      12: [0, 1, dumping ? 2 : NONE, making ? 3 : NONE], // HQ: radar, flag, intake, exit lights
      13: [making ? 0 : NONE],
      14: [making ? 0 : NONE],
      38: [making ? 0 : NONE], // factories: exit while producing
      15: [dumping ? 0 : NONE, e.stock > 0 ? 0 : NONE],
      39: [dumping ? 0 : NONE, e.stock > 0 ? 0 : NONE], // refineries
      16: loading ? [rich, 3, 3] : [], // Ore Extractor while a gatherer loads
      17: [rich], // Ore Processor, by richness
      22: [4 - Math.min(4, Math.floor(WIND / 20))], // Wind: rotor speed from wind
      23: [0],
      46: [0],
      47: [0],
      48: [0, 1, 2],
      44: [0, NONE], // always-on plants / centres
      36: [making ? 0 : NONE, dumping ? 1 : NONE], // Control Center
      37: [making ? 0 : NONE, making ? 1 : NONE], // Basic Factory
      40: loading ? [rich, rich, rich, rich] : [], // Mining Facility pads
      41: [rich, rich === 0 ? 0 : rich], // Ore Assimilator
    }[e.type];
    return rules ? (rules[slot] ?? NONE) : NONE;
  }
  if (BUILDERS.has(e.type) && recent(e.workTick) && e.craneAnim !== undefined)
    return slot === 1 ? e.craneAnim : NONE;
  if (GATHERERS.has(e.type) && recent(e.workTick)) return slot === 0 ? 2 : NONE;
  if (e.type === 9 && slot === 1) return 1; // Chopper rotor runs from creation (0x4d1870)
  return e.path?.length ? group(1) : group(0);
}
function animate(e, t, info) {
  let st = anims.get(e.id);
  if (!st) {
    st = { tick: sim.tickCount, parts: {} };
    anims.set(e.id, st);
  }
  const every = BUILDINGS.has(e.type) ? 3 : 1;
  for (const part of info.parts) {
    const a = st.parts[part.slot] || (st.parts[part.slot] = { anim: NONE, idx: 0 });
    // A shot restarts the slot's one-shot fire animation (groups 2 + weapon slot).
    if (e.fired && e.fired.tick !== a.shot) {
      a.shot = e.fired.tick;
      const v = t.animGroups?.[(2 + e.fired.slot) * 6 + part.slot];
      if (v !== undefined && v !== 0xff && part.slot < t.parts) {
        a.anim = v;
        a.idx = 0;
        a.hold = false;
        a.oneShot = true;
      }
    }
    if (!a.oneShot) {
      const w = wanted(e, t, part.slot);
      if (w !== a.anim) {
        a.anim = w;
        a.idx = 0;
        a.hold = false;
      }
    }
  }
  for (; st.tick < sim.tickCount; st.tick++) {
    if (st.tick % every) continue;
    for (const a of Object.values(st.parts)) {
      if (a.anim === NONE || a.hold) continue;
      const next = t.animFrames[t.animStart[a.anim] + a.idx + 1];
      if (next === 0xff) {
        a.anim = NONE;
        a.idx = 0;
        a.oneShot = false;
      } else if (next === 0xfd) a.hold = true;
      else if (next === 0xfe) a.idx = 0;
      else a.idx++;
    }
  }
  return st;
}
const offsetOf = (t, a) => (!a || a.anim === NONE ? 0 : t.animFrames[t.animStart[a.anim] + a.idx]);
// Native draw origin (0x4d3ce0): cell·(48,24) + INFOTIPO offset; parts add their record (x,y).
function drawParts(e, t, info, color, { bob = 0, dir = 0 } = {}) {
  if (!info.parts?.length) return;
  const im = atlas(e.type, color, '-p');
  if (!im?.complete || !im.naturalWidth) return;
  const st = e.id ? animate(e, t, info) : { parts: {} },
    body = info.parts[0];
  for (const part of [...info.parts].sort((a, b) => b.shadow - a.shadow)) {
    // Creation (native 0x4d1870) shows part 0, plus part 1 for the types below; the Builder crane shows while working.
    const shown =
      BUILDINGS.has(e.type) || e.owner === 8
        ? part.visible
        : part.shadow ||
          part.slot === 0 ||
          (part.slot === 1 &&
            (PART1_SHOWN.has(e.type) || (BUILDERS.has(e.type) && st.parts[1]?.anim !== NONE)));
    if (!shown) continue;
    const a = part.shadow && part.count === body.count ? st.parts[body.slot] : st.parts[part.slot],
      off = offsetOf(t, a);
    if (off === 0xfc) continue;
    const d = part.slot === 1 && e.dir1 !== undefined ? e.dir1 : dir,
      col = d > 8 ? 16 - d : d,
      k = off + (part.directional ? col : 0);
    if (k >= part.count) continue;
    const x = e.x * 48 + t.drawX + part.x,
      y = e.y * 24 + t.drawY + part.y + (part.shadow ? 0 : bob),
      mirror = part.directional && d > 8;
    ctx.save();
    ctx.translate(mirror ? x + part.cw : x, y);
    if (mirror) ctx.scale(-1, 1);
    ctx.drawImage(
      im,
      (k % part.cols) * part.cw,
      part.top + Math.floor(k / part.cols) * part.ch,
      part.cw,
      part.ch,
      0,
      0,
      part.cw,
      part.ch,
    );
    ctx.restore();
  }
}
function drawObject(e, { color = sim.players[e.owner]?.color ?? 0, alpha = 1, stage } = {}) {
  const info = manifest.unitImages[e.type],
    t = sim.types.get(e.type);
  if (!info || !t) return null;
  ctx.globalAlpha = alpha;
  let rect = null;
  if (info.kind === 'building') {
    const im = atlas(e.type, color);
    if (!im?.complete || !im.naturalWidth) {
      ctx.globalAlpha = 1;
      return null;
    }
    const x = e.x * 48 + info.ox,
      y = e.y * 24 + info.oy,
      st = stage ?? stageOf(e, info);
    ctx.drawImage(im, 0, st * info.ch, info.cw, info.ch, x, y, info.cw, info.ch);
    rect = { x, y, w: info.cw, h: info.ch };
    if (e.progress >= 1 && st === info.intact) drawParts(e, t, info, color);
  } else {
    const p = info.parts[0];
    if (!p) {
      ctx.globalAlpha = 1;
      return null;
    }
    const bob = sim.airborne?.(e) ? Math.round(Math.sin(sim.time * 2.5 + e.id) * 2) : 0;
    drawParts(e, t, info, color, { bob, dir: e.dir || 0 });
    rect = { x: e.x * 48 + t.drawX + p.x, y: e.y * 24 + t.drawY + p.y + bob, w: p.cw, h: p.ch };
  }
  ctx.globalAlpha = 1;
  return rect;
}
// Selection centre and radii: unit cell centre, or the building's footprint (payload 700 mask).
function outline(e) {
  const t = sim.type(e);
  if (BUILDINGS.has(e.type) && t.footprintMask) {
    let c0 = 6,
      c1 = 0,
      r0 = 8,
      r1 = 0;
    t.footprintMask.forEach((v, i) => {
      if (!v) return;
      const c = Math.floor(i / 8),
        r = i % 8;
      c0 = Math.min(c0, c);
      c1 = Math.max(c1, c);
      r0 = Math.min(r0, r);
      r1 = Math.max(r1, r);
    });
    return {
      x: (e.x + (c0 + c1 + 1) / 2 - 3) * 48,
      y: (e.y + (r0 + r1 + 1) / 2 - 4) * 24,
      rx: (c1 - c0 + 1) * 30,
      ry: (r1 - r0 + 1) * 15,
    };
  }
  const r = Math.max(14, (t.extentX || 24) / 2);
  return { x: e.x * 48 + 24, y: e.y * 24 + 12, rx: r, ry: r / 2 };
}
// One representative frame on a small canvas (portraits, buttons, reference cards).
function thumbnail(type, color, size = 64) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const info = manifest.unitImages[type],
    building = info?.kind === 'building',
    im = atlas(type, color, building ? '' : '-p');
  if (!info || !im) return c;
  const paint = () => {
    const g = c.getContext('2d'),
      p = info.parts?.[0],
      cw = building ? info.cw : p.cw,
      ch = building ? info.ch : p.ch,
      sx = building ? 0 : (p.directional ? 6 : 0) * p.cw,
      sy = building ? info.intact * info.ch : p.top,
      k = Math.min(size / cw, size / ch, 1.5);
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, size, size);
    g.drawImage(im, sx, sy, cw, ch, (size - cw * k) / 2, (size - ch * k) / 2, cw * k, ch * k);
  };
  if (im.complete && im.naturalWidth) paint();
  else im.addEventListener('load', paint, { once: true });
  return c;
}
function notify(text) {
  $('notification').textContent = text;
  $('notification').classList.add('visible');
  noticeTimer = 4;
}
function toWorld(x, y) {
  return {
    x: (x - width / 2) / camera.zoom + camera.x,
    y: (y - height / 2) / camera.zoom + camera.y,
  };
}
function cellAt(x, y) {
  const p = toWorld(x, y);
  return { x: p.x / 48 - 0.5, y: p.y / 24 - 0.5 };
}
function screenOf(e) {
  return {
    x: ((e.x + 0.5) * 48 - camera.x) * camera.zoom + width / 2,
    y: ((e.y + 0.5) * 24 - camera.y) * camera.zoom + height / 2,
  };
}
function centerBase() {
  const p = sim.players[sim.player];
  camera.x = (p.x + 0.5) * 48;
  camera.y = (p.y + 0.5) * 24;
}
function resize() {
  const r = $('viewport').getBoundingClientRect();
  width = Math.round(r.width);
  height = Math.round(r.height);
  const dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  hud?.resize(width, height);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = false;
}
new ResizeObserver(resize).observe($('viewport'));

const soundtrack = new Audio();
soundtrack.loop = true;
soundtrack.volume = 0.24;
let musicOn = false;
async function toggleMusic() {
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
function clickSound() {
  if (!musicOn) return;
  const audio = new Audio('/assets/audio/sound_menu-0.wav');
  audio.volume = 0.2;
  audio.play().catch(() => {});
}
$('music-menu').onclick = toggleMusic;
$('music-battle').onclick = toggleMusic;

async function mapChanged() {
  $('play').disabled = true;
  $('explore').disabled = true;
  try {
    const id = $('map-select').value;
    map = await getJSON(`/assets/maps/${id}.json`);
    $('map-description').textContent = map.description
      .replace(/^Players needed:\s*\d+\s*/i, '')
      .trim();
    $('map-details').textContent =
      `${map.width} × ${map.height} · ${map.terrain === 'forest' ? 'Forest' : 'Urban'} · ${map.players.length} armies`;
    $('army-select').replaceChildren(
      ...map.players.map(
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

async function enter(explore = false, saved = null) {
  $('play').disabled = true;
  $('loading-status').textContent = 'Preparing terrain and armies…';
  try {
    if (saved) {
      const data = JSON.parse(saved),
        record = manifest.maps.find(m => m.id === data.mapId);
      if (!record) throw new Error('Saved map not found');
      map = await getJSON(`/assets/maps/${record.id}.json`);
      $('map-select').value = record.id;
    }
    exploring = explore;
    sim = new Simulation(map, types, {
      player: Number($('army-select').value) || 0,
      ai: explore ? false : $('ai-option').checked,
      fog: explore ? false : $('fog-option').checked,
      rangeMask,
    });
    if (saved) sim.load(JSON.parse(saved).state);
    selected = [];
    groups.clear();
    action = null;
    placement = null;
    noticeTimer = 0;
    $('notification').classList.remove('visible');
    terrainImage = await readyImage(`/assets/terrain/${map.terrain}.png`);
    const unique = new Set(sim.entities.map(e => `${e.type}:${sim.players[e.owner]?.color ?? 0}`));
    await Promise.all(
      [...unique].map(async key => {
        const [type, color] = key.split(':').map(Number),
          info = manifest.unitImages[type],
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
    makeMinimap();
    centerBase();
    $('battle').classList.remove('menu-open');
    hudMenu = null;
    $('menu').classList.add('hidden');
    $('battle').classList.remove('hidden');
    $('battle-title').textContent = map.name.toUpperCase();
    $('map-label').textContent = map.name.toUpperCase();
    $('result').classList.add('hidden');
    $('pause').textContent = 'Pause';
    $('mode-label').textContent = explore ? 'MAP EXPLORATION — all terrain visible' : '';
    resize();
    updateUI();
    last = performance.now();
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(frame);
    canvas.focus();
    $('zoom-label').textContent = `${Math.round(camera.zoom * 100)}%`;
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
  if (!sim || exploring) return;
  sim.paused = !sim.paused;
  $('pause').textContent = sim.paused ? 'Resume' : 'Pause';
  notify(sim.paused ? 'Simulation paused.' : 'Simulation resumed.');
};
$('save').onclick = () => {
  if (exploring) {
    notify('Map exploration is not a saved game.');
    return;
  }
  try {
    localStorage.setItem(
      'outlive-save-v1',
      JSON.stringify({ mapId: $('map-select').value, state: JSON.parse(sim.save()) }),
    );
    notify('Game saved in this browser.');
  } catch (e) {
    notify(`Could not save: ${e.message}`);
  }
};
$('resume').onclick = () => {
  const saved = localStorage.getItem('outlive-save-v1');
  if (saved) enter(false, saved);
};
$('fullscreen').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await $('battle').requestFullscreen();
  } catch {
    notify('Fullscreen is unavailable.');
  }
};
$('home').onclick = centerBase;
function zoom(factor) {
  camera.zoom = clamp(camera.zoom * factor, 0.45, 3);
  $('zoom-label').textContent = `${Math.round(camera.zoom * 100)}%`;
}
$('zoom-in').onclick = () => zoom(1.2);
$('zoom-out').onclick = () => zoom(1 / 1.2);

function makeMinimap() {
  minimapImage = document.createElement('canvas');
  minimapImage.width = map.width;
  minimapImage.height = map.height;
  const c = minimapImage.getContext('2d');
  for (let y = 0; y < map.height; y++)
    for (let x = 0; x < map.width; x++) {
      const tile = map.tiles[y * map.width + x] & 4095;
      c.drawImage(terrainImage, (tile % 32) * 48, Math.floor(tile / 32) * 24, 48, 24, x, y, 1, 1);
    }
}
function drawMinimap() {
  const w = 220,
    h = 154;
  mini.clearRect(0, 0, w, h);
  mini.drawImage(minimapImage, 0, 0, w, h);
  if (sim.fog) {
    for (let y = 0; y < map.height; y++)
      for (let x = 0; x < map.width; x++) {
        const i = y * map.width + x;
        if (sim.visible[i]) continue;
        mini.fillStyle = sim.explored[i] ? '#0009' : '#000';
        mini.fillRect(
          (x * w) / map.width,
          (y * h) / map.height,
          w / map.width + 1,
          h / map.height + 1,
        );
      }
  }
  for (const e of sim.entities) {
    if (e.hp <= 0 || e.owner === 8 || !sim.seen(e)) continue;
    mini.fillStyle = teamColor(e.owner);
    const size = BUILDINGS.has(e.type) ? 4 : 2;
    mini.fillRect((e.x * w) / map.width - size / 2, (e.y * h) / map.height - size / 2, size, size);
  }
}
$('minimap').onpointerdown = e => {
  const r = $('minimap').getBoundingClientRect();
  camera.x = ((e.clientX - r.left) / r.width) * map.width * 48;
  camera.y = ((e.clientY - r.top) / r.height) * map.height * 24;
};

function render() {
  ctx.fillStyle = '#050906';
  ctx.fillRect(0, 0, width, height);
  const left = Math.max(0, Math.floor((camera.x - width / 2 / camera.zoom) / 48)),
    right = Math.min(map.width - 1, Math.ceil((camera.x + width / 2 / camera.zoom) / 48));
  const top = Math.max(0, Math.floor((camera.y - height / 2 / camera.zoom) / 24)),
    bottom = Math.min(map.height - 1, Math.ceil((camera.y + height / 2 / camera.zoom) / 24));
  // Terrain is drawn in screen space with whole-pixel tile edges; scaled
  // fractional edges leave visible seams between the 48×24 tiles.
  const sx = x => Math.round((x * 48 - camera.x) * camera.zoom + width / 2),
    sy = y => Math.round((y * 24 - camera.y) * camera.zoom + height / 2);
  for (let y = top; y <= bottom; y++)
    for (let x = left; x <= right; x++) {
      const i = y * map.width + x;
      const raw = map.tiles[i],
        tile = raw & 4095,
        x0 = sx(x),
        y0 = sy(y),
        w = sx(x + 1) - x0,
        h = sy(y + 1) - y0;
      // Editor.exe 0x42c75a branches to the reversed blitter 0x42d7a0.
      if (raw & 0x4000) {
        ctx.save();
        ctx.translate(x0 + w, y0);
        ctx.scale(-1, 1);
        ctx.drawImage(
          terrainImage,
          (tile % 32) * 48,
          Math.floor(tile / 32) * 24,
          48,
          24,
          0,
          0,
          w,
          h,
        );
        ctx.restore();
      } else
        ctx.drawImage(
          terrainImage,
          (tile % 32) * 48,
          Math.floor(tile / 32) * 24,
          48,
          24,
          x0,
          y0,
          w,
          h,
        );
    }
  // Fog: one alpha pixel per cell, scaled with smoothing for the original's soft edges.
  if (sim.fog) {
    if (fogCanvas?.width !== map.width) {
      fogCanvas = document.createElement('canvas');
      fogCanvas.width = map.width;
      fogCanvas.height = map.height;
    }
    const fc = fogCanvas.getContext('2d'),
      img = fc.createImageData(map.width, map.height);
    for (let i = 0; i < sim.visible.length; i++)
      img.data[i * 4 + 3] = sim.visible[i] ? 0 : sim.explored[i] ? 150 : 255;
    fc.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(fogCanvas, sx(0), sy(0), sx(map.width) - sx(0), sy(map.height) - sy(0));
    ctx.imageSmoothingEnabled = false;
  }
  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.scale(camera.zoom, camera.zoom);
  ctx.translate(-camera.x, -camera.y);
  const sorted = sim.entities
    .filter(
      e =>
        e.hp > 0 &&
        sim.seen(e) &&
        e.x >= left - 6 &&
        e.x <= right + 6 &&
        e.y >= top - 12 &&
        e.y <= bottom + 12,
    )
    .sort((a, b) => a.y - b.y || a.x - b.x);
  for (const e of sorted) {
    const building = BUILDINGS.has(e.type) || e.owner === 8,
      o = outline(e);
    if (selected.includes(e.id)) {
      ctx.strokeStyle = teamColor(e.owner);
      ctx.lineWidth = 1.5 / camera.zoom;
      ctx.beginPath();
      ctx.ellipse(o.x, o.y, o.rx, o.ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    const rect = drawObject(e),
      top = rect ? rect.y : o.y - 30;
    if (e.owner < 8 && (selected.includes(e.id) || e.hp < e.maxHp || e.progress < 1)) {
      const w = building ? 60 : 32,
        yy = Math.max(top, o.y - o.ry * 4) - 6,
        x = o.x;
      ctx.fillStyle = '#080a06';
      ctx.fillRect(x - w / 2 - 1, yy - 1, w + 2, 5);
      ctx.fillStyle = e.hp / e.maxHp < 0.3 ? '#cc6250' : '#88b354';
      ctx.fillRect(x - w / 2, yy, (w * e.hp) / e.maxHp, 3);
      if (e.progress < 1) {
        ctx.fillStyle = '#c2a263';
        ctx.fillRect(x - w / 2, yy + 7, w * e.progress, 3);
      }
    }
  }
  for (const fx of sim.effects) {
    if (!sim.seen({ owner: 8, x: fx.x, y: fx.y })) continue;
    if (fx.explosion) {
      ctx.fillStyle = `rgba(230,133,37,${fx.time})`;
      ctx.beginPath();
      ctx.arc((fx.x + 0.5) * 48, (fx.y + 0.5) * 24, (1 - fx.time) * 26 + 5, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.strokeStyle = '#e8c278';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo((fx.x + 0.5) * 48, (fx.y + 0.5) * 24 - 10);
      ctx.lineTo((fx.tx + 0.5) * 48, (fx.ty + 0.5) * 24 - 8);
      ctx.stroke();
    }
  }
  if (placement) {
    const p = cellAt(pointer.x, pointer.y),
      x = Math.round(p.x),
      y = Math.round(p.y),
      ok = sim.canPlace(placement.type, x, y),
      t = sim.types.get(placement.type);
    ctx.fillStyle = ok ? '#94c75566' : '#f06b5566';
    (t.footprintMask || []).forEach((v, i) => {
      if (v) ctx.fillRect((x + Math.floor(i / 8) - 3) * 48, (y + (i % 8) - 4) * 24, 48, 24);
    });
    drawObject(
      { x, y, type: placement.type, owner: sim.player, progress: 1, hp: 1, maxHp: 1, id: 0 },
      { alpha: 0.6, stage: manifest.unitImages[placement.type]?.intact },
    );
  }
  ctx.restore();
  if (drag?.button === 0 && drag.moved && !placement) {
    const x = Math.min(drag.x, pointer.x),
      y = Math.min(drag.y, pointer.y);
    ctx.fillStyle = '#a6c97818';
    ctx.strokeStyle = '#c4de9b';
    ctx.fillRect(x, y, Math.abs(pointer.x - drag.x), Math.abs(pointer.y - drag.y));
    ctx.strokeRect(x, y, Math.abs(pointer.x - drag.x), Math.abs(pointer.y - drag.y));
  }
  hud?.draw(ctx, hudState());
}
function hudState() {
  const p = sim.players[sim.player],
    w = map.width * 48,
    h = map.height * 24;
  return {
    sim,
    selected,
    menu: hudMenu,
    color: p.color,
    maintenance: p.maintenance ?? 100,
    action,
    exploring,
    faction: p.faction,
    credits: p.credits,
    clock: `${String(Math.floor(sim.time / 3600)).padStart(2, '0')}:${String(Math.floor(sim.time / 60) % 60).padStart(2, '0')}:${String(Math.floor(sim.time % 60)).padStart(2, '0')}`,
    minimap: $('minimap'),
    view: {
      x: (camera.x - width / 2 / camera.zoom) / w,
      y: (camera.y - height / 2 / camera.zoom) / h,
      w: width / camera.zoom / w,
      h: height / camera.zoom / h,
    },
    colorOf: e =>
      manifest.unitImages[e.type]?.colors > 1 ? (sim.players[e.owner]?.color ?? 0) % 8 : 0,
    buildList: e => BUILD_LIST[e.type],
    factory: e => e.progress >= 1 && FACTORIES[e.type],
    isBuilding: e => BUILDINGS.has(e.type),
    gatherer: e => GATHERERS.has(e.type),
  };
}
function runHud(r) {
  if (!r) return;
  const e = sim.entity(selected[0]);
  if (r.menuTab) {
    $('battle').classList.toggle('menu-open');
    return;
  }
  if (r.minimap) {
    camera.x = r.minimap.x * map.width * 48;
    camera.y = r.minimap.y * map.height * 24;
    return;
  }
  if (r.order) setOrder(r.order);
  if (r.menu) {
    hudMenu = r.menu;
    placement = null;
  }
  if ('build' in r && e) {
    placement = { builder: e.id, type: r.build };
    hudMenu = null;
    notify(
      EXTRACTORS_NOTE.includes(r.build)
        ? 'Choose an ore mine. Right-click cancels.'
        : 'Choose a building site. Right-click cancels.',
    );
  }
  if ('produce' in r && e) {
    const result = sim.produce(e.id, r.produce);
    notify(result === true ? `${sim.types.get(r.produce).name} queued.` : result);
  }
  clickSound();
  updateUI();
}
const EXTRACTORS_NOTE = [16, 17, 40, 41];

function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  const pan = (650 * dt) / camera.zoom;
  if (keys.has('ArrowLeft')) camera.x -= pan;
  if (keys.has('ArrowRight')) camera.x += pan;
  if (keys.has('ArrowUp')) camera.y -= pan;
  if (keys.has('ArrowDown')) camera.y += pan;
  camera.x = clamp(camera.x, 0, map.width * 48);
  camera.y = clamp(camera.y, 0, map.height * 24);
  if (!exploring) sim.step(dt);
  render();
  uiTimer += dt;
  if (uiTimer > 0.2) {
    uiTimer = 0;
    updateReadouts();
    drawMinimap();
  }
  if (noticeTimer > 0) {
    noticeTimer -= dt;
    if (noticeTimer <= 0) $('notification').classList.remove('visible');
  }
  if (sim.result) {
    $('result').textContent = sim.result;
    $('result').classList.remove('hidden');
  }
  raf = requestAnimationFrame(frame);
}

function hitTest(x, y) {
  const world = toWorld(x, y);
  return sim.entities
    .filter(e => e.hp > 0 && sim.seen(e))
    .sort((a, b) => b.y - a.y)
    .find(e => {
      const o = outline(e);
      if (((world.x - o.x) / o.rx) ** 2 + ((world.y - o.y) / o.ry) ** 2 <= 1) return true;
      const p = manifest.unitImages[e.type]?.parts?.[0],
        t = sim.type(e);
      if (!p || BUILDINGS.has(e.type)) return false;
      const x = e.x * 48 + t.drawX + p.x,
        y = e.y * 24 + t.drawY + p.y;
      return world.x >= x && world.x <= x + p.cw && world.y >= y && world.y <= y + p.ch * 0.8;
    });
}
function command(x, y, explicit = null) {
  if (exploring) return;
  const target = hitTest(x, y),
    cell = cellAt(x, y),
    own = selected.map(id => sim.entity(id)).filter(e => e?.owner === sim.player);
  if (!own.length) {
    notify('Select your units first.');
    return;
  }
  let kind = explicit || 'move';
  if (!explicit && target) {
    if (target.owner < 8 && target.owner !== sim.player) kind = 'attack';
    else if (
      (target.type === 256 || [16, 40].includes(target.type)) &&
      own.some(e => GATHERERS.has(e.type))
    )
      kind = 'gather';
    else if (
      target.owner === sim.player &&
      target.hp < target.maxHp &&
      own.some(e => BUILDERS.has(e.type))
    )
      kind = 'repair';
  }
  if (kind === 'attackMove' && target && target.owner < 8 && target.owner !== sim.player)
    kind = 'attack';
  let ids = own.map(e => e.id);
  if (kind === 'repair') ids = own.filter(e => BUILDERS.has(e.type)).map(e => e.id);
  if (kind === 'gather') ids = own.filter(e => GATHERERS.has(e.type)).map(e => e.id);
  sim.issue(ids, kind, target || cell);
  action = null;
  clickSound();
  updateUI();
}
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('pointerdown', e => {
  canvas.focus();
  const r = canvas.getBoundingClientRect();
  pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
  if (hud?.inside(pointer.x, pointer.y)) {
    if (e.button === 0) runHud(hud.click(pointer.x, pointer.y));
    else if (e.button === 2) {
      hudMenu = null;
      placement = null;
      action = null;
      updateUI();
    }
    return;
  }
  canvas.setPointerCapture(e.pointerId);
  if (e.button === 2) {
    if (placement || action) {
      placement = null;
      action = null;
      updateUI();
    } else command(pointer.x, pointer.y);
    return;
  }
  drag = {
    x: pointer.x,
    y: pointer.y,
    lastX: pointer.x,
    lastY: pointer.y,
    button: e.button,
    moved: false,
    shift: e.shiftKey,
  };
});
canvas.addEventListener('pointermove', e => {
  const r = canvas.getBoundingClientRect();
  pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
  hud?.move(pointer.x, pointer.y);
  if (drag) {
    if (Math.hypot(pointer.x - drag.x, pointer.y - drag.y) > 5) drag.moved = true;
    if (drag.button === 1) {
      camera.x -= (pointer.x - drag.lastX) / camera.zoom;
      camera.y -= (pointer.y - drag.lastY) / camera.zoom;
    }
    drag.lastX = pointer.x;
    drag.lastY = pointer.y;
  }
});
canvas.addEventListener('pointerup', e => {
  if (!drag || drag.button !== 0) {
    drag = null;
    return;
  }
  if (placement) {
    const p = cellAt(pointer.x, pointer.y),
      result = sim.build(placement.builder, placement.type, Math.round(p.x), Math.round(p.y));
    if (typeof result === 'string') notify(result);
    else {
      notify(`${sim.types.get(placement.type).name}: construction started.`);
      placement = null;
    }
  } else if (action) command(pointer.x, pointer.y, action);
  else if (drag.moved) {
    const x1 = Math.min(drag.x, pointer.x),
      x2 = Math.max(drag.x, pointer.x),
      y1 = Math.min(drag.y, pointer.y),
      y2 = Math.max(drag.y, pointer.y);
    const ids = sim
      .owned()
      .filter(e => !BUILDINGS.has(e.type))
      .filter(e => {
        const p = screenOf(e);
        return p.x >= x1 && p.x <= x2 && p.y >= y1 && p.y <= y2;
      })
      .map(e => e.id);
    selected = [...new Set([...(drag.shift ? selected : []), ...ids])];
  } else {
    const hit = hitTest(pointer.x, pointer.y);
    if (drag.shift && hit)
      selected = selected.includes(hit.id)
        ? selected.filter(id => id !== hit.id)
        : [...selected, hit.id];
    else selected = hit ? [hit.id] : [];
  }
  drag = null;
  hudMenu = null;
  updateUI();
  clickSound();
});
canvas.addEventListener('pointercancel', () => (drag = null));
canvas.addEventListener(
  'wheel',
  e => {
    e.preventDefault();
    const before = toWorld(pointer.x, pointer.y);
    zoom(e.deltaY < 0 ? 1.1 : 1 / 1.1);
    const after = toWorld(pointer.x, pointer.y);
    camera.x += before.x - after.x;
    camera.y += before.y - after.y;
  },
  { passive: false },
);

function setOrder(kind) {
  placement = null;
  if (['stop', 'hold'].includes(kind)) {
    sim.issue(selected, kind);
    action = null;
  } else action = kind;
  updateUI();
  canvas.focus();
}
document
  .querySelectorAll('[data-order]')
  .forEach(button => (button.onclick = () => setOrder(button.dataset.order)));
document.addEventListener('keydown', e => {
  if ($('battle').classList.contains('hidden') || document.querySelector('dialog[open]')) return;
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  keys.add(e.key);
  if (e.key.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
  if (e.repeat) return;
  if (e.code === 'Space') $('pause').click();
  if (e.key === 'Home') centerBase();
  if (e.key === 'Escape') {
    if (hudMenu || placement || action) {
      hudMenu = null;
      action = null;
      placement = null;
    } else selected = [];
    updateUI();
  }
  const hudRun = !e.ctrlKey && e.key.length === 1 && hud?.key(e.key);
  if (hudRun) {
    runHud(hudRun);
    return;
  }
  if (/^[1-9]$/.test(e.key)) {
    e.preventDefault();
    if (e.ctrlKey) groups.set(e.key, [...selected]);
    else selected = (groups.get(e.key) || []).filter(id => sim.entity(id));
    updateUI();
  }
  const order = { m: 'move', a: 'attackMove', s: 'stop', h: 'hold', p: 'patrol', r: 'repair' }[
    e.key.toLowerCase()
  ];
  if (order && !e.ctrlKey) setOrder(order);
});
document.addEventListener('keyup', e => keys.delete(e.key));
window.addEventListener('blur', () => {
  keys.clear();
  drag = null;
  if (sim && !exploring && !$('battle').classList.contains('hidden')) {
    sim.paused = true;
    $('pause').textContent = 'Resume';
  }
});

function updateReadouts() {
  $('credits').textContent = Math.floor(sim.players[sim.player].credits).toLocaleString();
  const p = sim.players[sim.player];
  $('power').textContent = `${p.energy} / ${p.demand}`;
  $('power').style.color = p.energy < p.demand ? '#f09c79' : '';
  $('army-count').textContent = sim.owned().filter(e => !BUILDINGS.has(e.type)).length;
  $('time').textContent = `${Math.floor(sim.time / 60)
    .toString()
    .padStart(2, '0')}:${Math.floor(sim.time % 60)
    .toString()
    .padStart(2, '0')}`;
  selected = selected.filter(id => sim.entity(id));
  const e = sim.entity(selected[0]);
  if (e) {
    $('selection-stats').textContent =
      `${Math.ceil(e.hp)} / ${e.maxHp} HP · Armor ${sim.type(e).armor}${e.cargo ? ` · Ore ${Math.floor(e.cargo)}` : ''}`;
    $('health-fill').style.width = `${(e.hp / e.maxHp) * 100}%`;
    $('selection-order').textContent =
      e.progress < 1 ? `Construction ${Math.floor(e.progress * 100)}%` : e.order?.kind || 'Ready';
    const q = $('production-queue');
    q.replaceChildren(
      ...e.queue.map((item, index) => {
        const b = document.createElement('button');
        b.textContent = `${sim.types.get(item.type).name} ${index === 0 ? Math.floor(item.progress * 100) + '%' : ''}`;
        b.title = 'Cancel last queued unit and refund';
        b.onclick = () => {
          sim.cancel(e.id);
          updateUI();
        };
        return b;
      }),
    );
  }
  const event = sim.events.at(-1);
  if (event && !event.shown) {
    event.shown = true;
    notify(event.text);
  }
}
function updateUI() {
  if (!sim) return;
  const e = sim.entity(selected[0]),
    t = e ? sim.type(e) : null;
  $('selection-title').textContent =
    selected.length > 1 ? `${selected.length} units selected` : t?.name || 'No units selected';
  const pc = $('portrait').getContext('2d');
  pc.clearRect(0, 0, 100, 78);
  pc.imageSmoothingEnabled = false;
  if (e) pc.drawImage(thumbnail(e.type, sim.players[e.owner]?.color ?? 0, 78), 11, 0);
  else {
    $('selection-stats').textContent = 'Select a unit on the battlefield.';
    $('health-fill').style.width = '0%';
    $('selection-order').textContent = '';
    $('production-queue').replaceChildren();
  }
  $('build-buttons').replaceChildren();
  if (e && e.owner === sim.player && !exploring) {
    const build = BUILD_LIST[e.type],
      options = build || FACTORIES[e.type] || [];
    for (const type of options) {
      const info = sim.types.get(type),
        button = document.createElement('button');
      const pic = thumbnail(type, sim.players[sim.player].color, 40);
      button.append(pic);
      const label = document.createElement('span');
      label.textContent = info.name;
      const price = document.createElement('small');
      price.textContent = `${info.cost.toLocaleString()} credits`;
      label.append(price);
      button.append(label);
      button.title = build ? `Construct ${info.name}` : `Produce ${info.name}`;
      button.onclick = () => {
        if (build) {
          placement = { builder: e.id, type };
          action = null;
          notify(
            [16, 17, 40, 41].includes(type)
              ? 'Choose an ore mine. Right-click cancels.'
              : 'Choose a building site. Right-click cancels.',
          );
          updateUI();
        } else {
          const result = sim.produce(e.id, type);
          if (result !== true) notify(result);
          else notify(`${info.name} queued.`);
          updateUI();
        }
        canvas.focus();
      };
      $('build-buttons').append(button);
    }
  }
  $('mode-label').textContent = exploring
    ? 'MAP EXPLORATION — all terrain visible'
    : placement
      ? `PLACE ${sim.types.get(placement.type).name.toUpperCase()} · Right-click to cancel`
      : action
        ? `${action.toUpperCase()} · Select a destination`
        : sim.paused
          ? 'PAUSED'
          : '';
  updateReadouts();
}

document
  .querySelectorAll('[data-close]')
  .forEach(b => (b.onclick = () => b.closest('dialog').close()));
$('status-open').onclick = () => $('status-dialog').showModal();
$('reference').onclick = () => {
  if (!types) return;
  populateReference();
  $('reference-dialog').showModal();
};
$('unit-filter').oninput = populateReference;
function populateReference() {
  const filter = $('unit-filter').value.toLowerCase();
  $('unit-grid').replaceChildren();
  for (const t of types.filter(t => t.id < 52 && t.name.toLowerCase().includes(filter))) {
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
    const description = help.find(h => h.includes(`\u0003${t.name}\u0003`));
    if (description) {
      const p = document.createElement('p');
      p.textContent = description.replaceAll('\u0003', '');
      card.append(p);
    }
    $('unit-grid').append(card);
  }
}

try {
  [manifest, types, help, rangeMask] = await Promise.all([
    getJSON('/assets/manifest.json'),
    getJSON('/assets/units.json'),
    getJSON('/assets/help.json'),
    fetch('/assets/raw/GUARD_MSK.bin')
      .then(r => r.arrayBuffer())
      .then(b => new Uint8Array(b, 0, 16384)),
  ]);
  hud = createHud({ manifest, load: loadImage });
  await hud.init();
  $('map-select').replaceChildren(
    ...manifest.maps.map(m => new Option(`${m.name} · ${m.players} armies`, m.id)),
  );
  $('map-select').value = 'duel-map';
  $('map-select').disabled = false;
  await mapChanged();
  $('resume').disabled = !localStorage.getItem('outlive-save-v1');
  $('loading-status').textContent =
    `${manifest.maps.length} original maps · ${Object.keys(manifest.unitImages).length} composed object types`;
} catch (error) {
  $('loading-status').textContent =
    'Assets missing or unreadable. Run “npm run extract” in the project, then reload.';
  console.error(error);
}

// Inspection bridge for local browser verification.
window.outlive = {
  get simulation() {
    return sim;
  },
  get selection() {
    return [...selected];
  },
  get camera() {
    return { ...camera };
  },
  get map() {
    return map;
  },
  screenOf,
  view(x, y, zoom = camera.zoom) {
    camera.x = x;
    camera.y = y;
    camera.zoom = zoom;
  },
};
