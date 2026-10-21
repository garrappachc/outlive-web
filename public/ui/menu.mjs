// The menu screens before a battle — Main Menu, Single Player, Custom Map and Game Configuration —
// drawn as the native menu loop draws them (0x495460): the screen's MENU_INFO frame over its
// background, the HOT_MENU buttons (0x495ba0), the title, then the screen's own panels. Layout,
// fonts and sprites come from interface/menu.json (tools/interface-images.mjs parseMenu).
import { loadImage, getJSON } from './assets.mjs';

const MAIN = 2,
  SINGLE = 3,
  CUSTOM = 5,
  CONFIG = 6;
// HOT_MENU records each screen shows (the records whose first byte its setup clears).
const HOTS = {
  [MAIN]: [13, 14, 15, 16, 17, 18],
  [SINGLE]: [19, 20, 21, 22, 23, 24],
  // 0x498860: the list's arrows, rows and track, then Ok and Previous.
  [CUSTOM]: [40, 41, 42, 43, 51, 52],
  // 0x49a0a0: race and player boxes (with their list records), Game Type, Ok, Previous.
  [CONFIG]: Array.from({ length: 36 }, (_, i) => 130 + i),
};
const LIST_UP = 40,
  LIST_DOWN = 41,
  LIST_ROWS = 42,
  LIST_TRACK = 43,
  CUSTOM_OK = 51,
  CUSTOM_BACK = 52,
  GAME_TYPE = 162,
  CONFIG_OK = 164,
  CONFIG_BACK = 165;
// Player box items (0x4ab8a0): the player's name, Closed, Computer.
const NAME = 0,
  CLOSED = 1,
  COMPUTER = 2;
// ponytail: the native shows the profile chosen under Change Player; profiles aren't kept here.
const PLAYER_NAME = 'Player';

const rgb = c => `${(c >> 11) << 3},${((c >> 5) & 63) << 2},${(c & 31) << 3}`;
// The menu's RGB565 text colours.
const GREY = 0xe71c,
  WHITE = 0xffff;
// A blend level's foreground share: banks are pre-scaled by (8 − level)/8 and the background
// adds level/8 (0x5344d0).
const share = level => (8 - level) / 8;

export function createMenu({ canvas, manifest, actions }) {
  const ctx = canvas.getContext('2d'),
    groups = manifest.interfaces.GRAPH_MENU.groups;
  let ui = null,
    strings = [],
    atlas = null,
    screen = MAIN,
    raf = 0;
  const pointer = { x: -1, y: -1, down: null, at: 0 };
  const L = o => ui.layout[o / 2];
  const sprite = o => L(o) - 13121;
  const hot = i => ui.hotspots[i];
  const within = (p, h) => p.x >= h.x && p.x < h.x + h.w && p.y >= h.y && p.y < h.y + h.h;

  // --- Drawing primitives -------------------------------------------------------------------
  function blit(id, x, y, alpha = 1) {
    const r = ui.atlas[id];
    if (!r || id < 0) return;
    ctx.globalAlpha = alpha;
    ctx.drawImage(atlas, ...r, x, y, r[2], r[3]);
    ctx.globalAlpha = 1;
  }
  // A bitmap-group tile (0x52f930): groups numbered on, row-major inside each group.
  function drawTile(id, x, y) {
    let n = id;
    for (const g of groups) {
      const c = g.columns * g.rows;
      if (n < c) {
        const im = loadImage(`/assets/${g.url}`);
        if (im.complete)
          ctx.drawImage(
            im,
            (n % g.columns) * g.tileWidth,
            Math.floor(n / g.columns) * g.tileHeight,
            g.tileWidth,
            g.tileHeight,
            x,
            y,
            g.tileWidth,
            g.tileHeight,
          );
        return;
      }
      n -= c;
    }
  }
  // FONT_MENU glyphs are white; text takes its colour by multiplying them (0x536860).
  const tinted = new Map();
  function glyph(id, colour) {
    const key = `${id}:${colour}`;
    let c = tinted.get(key);
    if (!c) {
      const r = ui.atlas[id];
      if (!r) return null;
      c = document.createElement('canvas');
      c.width = r[2];
      c.height = r[3];
      const g = c.getContext('2d');
      g.drawImage(atlas, ...r, 0, 0, r[2], r[3]);
      g.globalCompositeOperation = 'multiply';
      g.fillStyle = `rgb(${rgb(colour)})`;
      g.fillRect(0, 0, c.width, c.height);
      g.globalCompositeOperation = 'destination-in';
      g.drawImage(atlas, ...r, 0, 0, r[2], r[3]);
      tinted.set(key, c);
    }
    return c;
  }
  const advance = (f, ch) => (f.widths[ch.charCodeAt(0) - 32] ?? 0) + f.spacing;
  const width = (s, font) =>
    [...s.replace(/\x01/g, '')].reduce((w, ch) => w + advance(ui.fonts[font], ch), 0);
  // \x01 draws the next character in the highlight colour (the hotkey letter).
  function text(s, x, y, font, colour, hi = colour) {
    const f = ui.fonts[font];
    let lit = false;
    for (const ch of s) {
      if (ch === '\x01') {
        lit = true;
        continue;
      }
      const c = ch.charCodeAt(0) - 32;
      const im = c > 0 && c < 224 && glyph(f.first + c, lit ? hi : colour);
      if (im) ctx.drawImage(im, Math.round(x), y);
      x += advance(f, ch);
      lit = false;
    }
  }
  const centred = (s, x, y, font, colour, hi) =>
    text(s, x - (width(s, font) >> 1), y, font, colour, hi);
  const right = (s, x, y, font, colour) => text(s, x - width(s, font), y, font, colour);
  // Group box (0x4908f0 / 0x490a60): a dark then a grey outline one pixel lower right, the top
  // edge open under the title (font 2, centred, sitting on the line).
  function box(x, y, w, h, title = '') {
    const tw = title ? width(title, 2) + 2 : 0,
      gapX = x - (tw >> 1) + (w >> 1);
    for (const [d, c] of [
      [0, 0x2945],
      [1, 0x8430],
    ]) {
      const x0 = x + d,
        y0 = y + d,
        x1 = x0 + w - 2,
        y1 = y0 + h - 2;
      ctx.fillStyle = `rgb(${rgb(c)})`;
      ctx.fillRect(x0, y0, gapX + d - x0 + 1, 1);
      ctx.fillRect(gapX + d + 1 + tw, y0, x1 - gapX - d - tw, 1);
      ctx.fillRect(x0, y1, x1 - x0 + 1, 1);
      ctx.fillRect(x0, y0, 1, y1 - y0 + 1);
      ctx.fillRect(x1, y0, 1, y1 - y0 + 1);
    }
    if (title) centred(title, x + (w >> 1) + 1, y - (ui.fonts[2].line >> 1), 2, 0xc618);
  }

  // --- Screen state ---------------------------------------------------------------------------
  const disabled = new Set([14, 15, 16, 17, 18, 19, 20, 21]);
  // The Custom Map list (0x48dbf0, 0x48eb90): folders first, then maps by the number of slots a
  // person may take, then name; inside a folder its parent ".." leads.
  const list = { dir: '', items: [], top: 0, sel: -1, hover: -1, drag: null };
  function fill(dir) {
    const items = [];
    const folders = new Set();
    for (const m of manifest.maps) {
      const parts = m.file.split('/'),
        at = parts.slice(0, -1).join('/');
      if (at === dir)
        items.push({ label: parts.at(-1).replace(/\.map$/i, ''), value: m.humans, map: m });
      else if (!dir && parts.length > 1) folders.add(parts[0]);
    }
    for (const f of folders) items.push({ label: f, value: 0, folder: f });
    items.sort((a, b) => a.value - b.value || a.label.localeCompare(b.label));
    if (dir) items.unshift({ label: '..', value: 0, folder: '' });
    Object.assign(list, { dir, items, top: 0, sel: items.length ? 0 : -1, hover: -1 });
  }
  const rowsHot = () => hot(LIST_ROWS);
  const rowHeight = () => ui.fonts[0].line + 2;
  const visible = () => Math.floor(rowsHot().h / rowHeight());
  const maxTop = () => Math.max(0, list.items.length - visible());
  const scroll = top => (list.top = Math.max(0, Math.min(maxTop(), top)));
  const selected = () => list.items[list.sel];

  // Game Configuration (0x49a0a0): one row per slot a person may take. Map defaults keeps the
  // map's races (boxes disabled); other game types open them (0x4ab730).
  const config = { map: null, slots: [], player: 0, gameType: 0, open: null, hover: -1 };
  function configure(map) {
    config.map = map;
    config.gameType = 0;
    config.player = 0;
    config.open = null;
    config.slots = map.players
      .filter(p => !p.computer)
      .map((p, i) => ({ id: p.id, race: p.faction, who: i === 0 ? NAME : COMPUTER }));
  }
  // The box records of a slot: race 130 + 2i, player 146 + 2i (each followed by its list's).
  const combos = () => [
    ...config.slots.flatMap((s, i) => [
      {
        hot: 130 + 2 * i,
        items: [strings[52], strings[53]],
        value: s.race,
        enabled: config.gameType !== 0,
        set: v => (s.race = v),
      },
      {
        hot: 146 + 2 * i,
        items: [PLAYER_NAME, strings[67], strings[68]],
        value: s.who,
        enabled: i !== config.player,
        // 0x4ab960: taking the name moves the player here; the old slot becomes Closed.
        set: v => {
          if (v === NAME) {
            config.slots[config.player].who = CLOSED;
            config.player = i;
          }
          s.who = v;
        },
      },
    ]),
    {
      hot: GAME_TYPE,
      items: [strings[54], strings[55], strings[56], strings[57]],
      value: config.gameType,
      enabled: true,
      // A wider list: its pieces at CONST 0x9c, the row highlight at 0x28.
      pieces: [0x9c, 0x28],
      set: v => (config.gameType = v),
    },
  ];
  // 0x4ab9d0: Ok needs a computer opponent, unless the map has computer-only slots.
  const canStart = () =>
    config.map.players.some(p => p.computer) || config.slots.some(s => s.who === COMPUTER);

  function hidden(i) {
    if (screen !== CONFIG || i === GAME_TYPE) return false;
    if (i === GAME_TYPE + 1) return true;
    if (i > GAME_TYPE) return false;
    // List records sit under their boxes; slots past the map's are hidden (0x48fbe0).
    const k = (i - 130) % 16;
    return k % 2 === 1 || k / 2 >= config.slots.length;
  }
  function isDisabled(i) {
    if (disabled.has(i)) return true;
    if (i === 23) return !actions.canLoad();
    if (i === CUSTOM_OK) return list.sel < 0;
    if (i === CONFIG_OK) return !canStart();
    const c = screen === CONFIG && combos().find(c => c.hot === i);
    return c ? !c.enabled : false;
  }

  // --- Frame ----------------------------------------------------------------------------------
  // The screen's background and MENU_INFO tiles: layer 0 opaque, layer 1 through the
  // background's level (0x495460).
  const bases = new Map();
  function base(id) {
    if (bases.has(id)) return bases.get(id);
    const s = ui.screens[id],
      bg = ui.backgrounds[s.background],
      c = document.createElement('canvas');
    c.width = 640;
    c.height = 480;
    const g = c.getContext('2d'),
      grp = groups[bg.tile / 300];
    g.drawImage(loadImage(`/assets/${grp.url}`), 0, 0);
    for (let k = 0; k < 300; k++) {
      const x = Math.floor(k / 15) * 32,
        y = (k % 15) * 32;
      for (const [id, alpha] of [
        [s.frame[k], 1],
        [s.shade[k], share(bg.level)],
      ]) {
        const r = ui.atlas[id];
        if (id < 0 || !r) continue;
        g.globalAlpha = alpha;
        g.drawImage(atlas, ...r, x, y, r[2], r[3]);
      }
    }
    bases.set(id, c);
    return c;
  }
  // HOT button (0x495ba0): state sprite at level 2, label in font 2 by state — 0 normal,
  // 1 under the pointer, 2 pressed (shifted), 3 disabled.
  function button(h) {
    const pressed = pointer.down === h.i && within(pointer, h),
      st = isDisabled(h.i) ? 3 : pressed ? 2 : within(pointer, h) && !config.open ? 1 : 0;
    blit(h.tiles[st], h.x, h.y, share(2));
    const label = h.tip.split('\x02')[0];
    if (!label) return;
    const mid = (h.h - L(0x100)) >> 1;
    const [dx, dy, c, hi] = [
      [0, mid + 1, 0x514, GREY],
      [0, mid + 1, 0x71c, WHITE],
      [2, mid + 3, 0x71c, WHITE],
      [0, mid + 1, 0x8410, 0x8410],
    ][st];
    centred(label, h.x + (h.w >> 1) + dx, h.y + dy, 2, c, hi);
  }
  // Map Description lines (0x4abe00): \n breaks, words wrap at `limit` in font 0, at most 6.
  function wrap(s, limit, max = 6) {
    const f = ui.fonts[0],
      lines = [];
    for (const para of s.replace(/\r/g, '').split('\n')) {
      let line = '',
        w = 0;
      for (const ch of para) {
        line += ch;
        w += advance(f, ch);
        if (w < limit) continue;
        const cut = line.lastIndexOf(' ');
        lines.push(cut > 0 ? line.slice(0, cut) : line.slice(0, -1));
        line = cut > 0 ? line.slice(cut + 1) : ch;
        w = width(line, 0);
      }
      lines.push(line);
    }
    return lines.slice(0, max);
  }
  // A map's name, description and facts (0x4991a0 / 0x49a630): name in font 1, lines centred in
  // font 0, labels right-aligned before their values.
  function describe(m, limit, cx, nameY, linesY, labelX, labelYs) {
    centred(m.name, cx, nameY, 1, 0x7ff);
    wrap(m.description, limit).forEach((s, k) =>
      centred(s, cx, linesY + ui.fonts[0].line * k, 0, 0x618),
    );
    const facts = [
      [strings[21], strings[m.terrain === 'forest' ? 20 : 19]],
      [strings[22], `${m.width}x${m.height}`],
      [strings[23], `${m.players}`],
    ];
    facts.forEach(([label, value], k) => {
      right(label, labelX, labelYs[k], 1, GREY);
      text(value, labelX + 4, labelYs[k], 1, 0x71c);
    });
  }
  function drawCustom() {
    for (const [p, s, title] of [
      [0x170, 0x18c, strings[17]],
      [0x174, 0x190, ''],
      [0x178, 0x194, ''],
      [0x17c, 0x198, strings[18]],
    ])
      box(L(p), L(p + 2), L(s), L(s + 2), title);
    // Rows (0x48e690, callback 0x48d550): the highlight bar under the selection at level 2,
    // then each row's icon (CONST 0x428 + value) and name; selected, under the pointer, other.
    const r = rowsHot(),
      rh = rowHeight();
    if (list.sel >= list.top && list.sel < list.top + visible())
      blit(sprite(0x14), r.x, (list.sel - list.top) * rh + r.y, share(2));
    list.items.slice(list.top, list.top + visible()).forEach((it, k) => {
      const y = r.y + k * rh,
        n = list.top + k;
      blit(sprite(0x428) + it.value, r.x, y);
      let label = it.label;
      while (label && width(label, 0) >= r.w - L(0x434) - 6) label = label.slice(0, -1);
      text(
        label,
        r.x + L(0x434),
        y + 1,
        0,
        n === list.sel ? 0x71c : k === list.hover ? 0x5d7 : 0x430,
      );
    });
    // Thumb (CONST 0) along the track at level 2 when the list scrolls (0x48e260).
    const t = hot(LIST_TRACK);
    if (maxTop())
      blit(sprite(0), t.x, t.y + Math.round(((t.h - L(0xfa)) * list.top) / maxTop()), share(2));
    const m = selected()?.map;
    if (m) {
      const cx = L(0x1b0) + (L(0x1b4) >> 1),
        y = L(0x1b2) + 0x1d,
        y0 = y + (ui.fonts[0].line + 1) * 6,
        step = ui.fonts[1].line + 2;
      describe(m, L(0x1b4), cx, L(0x1b2) + 8, y, cx + 6, [y0, y0 + step, y0 + 2 * step]);
    }
  }
  function drawConfig() {
    for (const [p, s, title] of [
      [0x254, 0x260, strings[49]],
      [0x258, 0x264, strings[18]],
      [0x25c, 0x268, strings[51]],
    ])
      box(L(p), L(p + 2), L(s), L(s + 2), title);
    // Closed boxes (0x490360): the chosen item at x + 4, grey when disabled.
    for (const c of combos()) {
      const h = hot(c.hot);
      if (hidden(c.hot)) continue;
      text(
        c.items[c.value],
        h.x + 4,
        h.y + ((h.h - rowHeight()) >> 1) + 2,
        0,
        c.enabled ? GREY : 0x94b2,
      );
    }
    config.slots.forEach((_, i) =>
      text(strings[62].replace('%d', i + 1), L(0x26c + 4 * i), L(0x26e + 4 * i), 2, 0x71c),
    );
    const m = config.map.manifest;
    describe(m, L(0x264) - 12, L(0x28c), L(0x28e), L(0x292), L(0x294), [
      L(0x296),
      L(0x29a),
      L(0x29e),
    ]);
  }
  // The open list (0x48ffc0, 0x490460): below the box, or above when it would leave the screen;
  // top piece, a row piece per item, bottom piece, the row under the pointer highlighted.
  function dropRect(c) {
    const h = hot(c.hot),
      l = hot(c.hot + 1),
      rh = rowHeight(),
      height = rh * c.items.length + 6;
    let y = h.y + h.h;
    if (y + height > 479) y = h.y - height;
    return { x: l.x, y, w: l.w, h: height };
  }
  function drawDrop(c) {
    const [pieces, lit] = c.pieces ?? [0x94, 0x24],
      d = dropRect(c),
      rh = rowHeight(),
      top = sprite(pieces);
    blit(top, d.x, d.y, share(2));
    c.items.forEach((_, k) => blit(top + 2, d.x, d.y + 3 + k * rh, share(2)));
    blit(top + 1, d.x, d.y + 3 + c.items.length * rh, share(2));
    c.items.forEach((s, k) => {
      const y = d.y + 4 + k * rh;
      if (k === config.hover) blit(sprite(lit), d.x + 2, y - 1);
      text(s, d.x + 4, y, 0, k === config.hover ? WHITE : GREY);
    });
  }
  function draw(now) {
    const s = ui.screens[screen];
    ctx.drawImage(base(screen), 0, 0);
    for (const i of HOTS[screen]) if (!hidden(i)) button(hot(i));
    if (s.title[0] !== -1) centred(s.name, s.title[0], s.title[1], 2, GREY);
    // 0x498630: the Continuum logo and the copyright lines (bitmap tiles CONST 0x344 / 0x348).
    if (screen === MAIN || screen === SINGLE) {
      drawTile(L(0x344), L(0x34c), L(0x34e));
      drawTile(L(0x348), L(0x350), L(0x352));
    }
    if (screen === CUSTOM) drawCustom();
    if (screen === CONFIG) {
      drawConfig();
      const c = config.open !== null && combos().find(c => c.hot === config.open);
      if (c) drawDrop(c);
    }
    // ponytail: the version's draw call isn't located; placed as the original shows it.
    right(`v${strings[111]}`, 638, 469, 0, WHITE);
    // MOUSE_ANIM_MENU: eight frames, 8/120 s each, hot spot (8, 8).
    const cur = ui.cursors[0];
    if (pointer.x >= 0)
      blit(
        cur.tiles[Math.floor((now * 120) / 1000 / cur.delay) % cur.tiles.length],
        pointer.x - cur.hotX,
        pointer.y - cur.hotY,
      );
  }
  function loop(now) {
    draw(now);
    raf = requestAnimationFrame(loop);
  }

  // --- Input ----------------------------------------------------------------------------------
  function at(e) {
    const r = canvas.getBoundingClientRect();
    return {
      x: Math.floor(((e.clientX - r.left) * 640) / r.width),
      y: Math.floor(((e.clientY - r.top) * 480) / r.height),
    };
  }
  const hotAt = p => HOTS[screen].find(i => !hidden(i) && within(p, hot(i)));
  function go(id) {
    screen = id;
    pointer.down = null;
    if (id === CUSTOM && !list.items.length) fill('');
  }
  async function choose() {
    const it = selected();
    if (!it) return;
    if (it.folder !== undefined) return fill(it.folder);
    const map = await getJSON(`/assets/maps/${it.map.id}.json`);
    map.manifest = it.map;
    configure(map);
    go(CONFIG);
  }
  function rowAt(p) {
    const r = rowsHot();
    if (!within(p, r)) return -1;
    const k = Math.floor((p.y - r.y) / rowHeight());
    return k < visible() && list.top + k < list.items.length ? k : -1;
  }
  function thumbTo(p) {
    const t = hot(LIST_TRACK);
    scroll(Math.round(((p.y - list.drag - t.y) * maxTop()) / (t.h - L(0xfa))));
  }
  function press(e) {
    if (e.button !== 0) return;
    const p = at(e);
    Object.assign(pointer, p);
    if (screen === CONFIG && config.open !== null) {
      const c = combos().find(c => c.hot === config.open),
        d = dropRect(c);
      config.open = null;
      if (within(p, d)) {
        const k = Math.floor((p.y - d.y - 3) / rowHeight());
        if (k >= 0 && k < c.items.length && k !== c.value) c.set(k);
        return;
      }
    }
    const i = hotAt(p);
    if (i === undefined || isDisabled(i)) return;
    pointer.down = i;
    if (screen === CONFIG) {
      const c = combos().find(c => c.hot === i);
      if (c) {
        config.open = i;
        config.hover = -1;
        pointer.down = null;
      }
    }
    if (i === LIST_ROWS) {
      const k = rowAt(p);
      if (k >= 0) {
        const n = list.top + k;
        if (n === list.sel && e.timeStamp - pointer.at < 400) choose();
        list.sel = n;
        pointer.at = e.timeStamp;
      }
    }
    if (i === LIST_TRACK) {
      const t = hot(LIST_TRACK),
        y = t.y + Math.round(((t.h - L(0xfa)) * list.top) / (maxTop() || 1));
      if (p.y >= y && p.y < y + L(0xfa)) list.drag = p.y - y;
      else scroll(list.top + (p.y < y ? -1 : 1) * visible());
    }
    if (i === LIST_UP) scroll(list.top - 1);
    if (i === LIST_DOWN) scroll(list.top + 1);
  }
  function move(e) {
    const p = at(e);
    Object.assign(pointer, p);
    if (list.drag !== null) thumbTo(p);
    if (screen === CUSTOM) list.hover = rowAt(p);
    if (screen === CONFIG && config.open !== null) {
      const d = dropRect(combos().find(c => c.hot === config.open));
      config.hover = within(p, d) ? Math.floor((p.y - d.y - 3) / rowHeight()) : -1;
    }
  }
  function release(e) {
    const p = at(e),
      i = pointer.down;
    pointer.down = null;
    list.drag = null;
    if (i === undefined || i === null || !within(p, hot(i)) || isDisabled(i)) return;
    const to = { 13: SINGLE, 22: CUSTOM, 24: MAIN, [CUSTOM_BACK]: SINGLE, [CONFIG_BACK]: CUSTOM }[
      i
    ];
    if (to !== undefined) go(to);
    if (i === 23) actions.load();
    if (i === CUSTOM_OK) choose();
    if (i === CONFIG_OK) actions.play(settings());
  }
  // What a battle needs from the configuration: the player's slot, and the map's slots nobody
  // takes. ponytail: races and the game type are shown and chosen but not applied to battles.
  const settings = () => ({
    map: config.map,
    player: config.slots[config.player].id,
    closed: config.slots.filter(s => s.who === CLOSED).map(s => s.id),
  });

  async function init() {
    [ui, strings] = await Promise.all([
      getJSON('/assets/interface/menu.json'),
      getJSON('/assets/string_menu.json'),
    ]);
    atlas = loadImage('/assets/interface/graph_menu-atlas.png');
    await Promise.all(
      [atlas, ...groups.map(g => loadImage(`/assets/${g.url}`))].map(im => im.decode()),
    );
    canvas.addEventListener('pointerdown', press);
    canvas.addEventListener('pointermove', move);
    addEventListener('pointerup', release);
    canvas.addEventListener('pointerleave', () => (pointer.x = -1));
    canvas.addEventListener('wheel', e => {
      if (screen !== CUSTOM) return;
      e.preventDefault();
      scroll(list.top + Math.sign(e.deltaY));
    });
  }
  return {
    init,
    start() {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(loop);
    },
    stop: () => cancelAnimationFrame(raf),
    // Browser checks: the current screen, a hotspot's centre in canvas pixels, the map list.
    get screen() {
      return screen;
    },
    hotCentre(i) {
      const h = hot(i),
        r = canvas.getBoundingClientRect();
      return {
        x: r.left + ((h.x + h.w / 2) * r.width) / 640,
        y: r.top + ((h.y + h.h / 2) * r.height) / 480,
      };
    },
    select(id) {
      if (!list.items.length) fill('');
      const m = manifest.maps.find(m => m.id === id),
        dir = m.file.split('/').slice(0, -1).join('/');
      if (dir !== list.dir) fill(dir);
      list.sel = list.items.findIndex(it => it.map === m);
      scroll(list.sel - (visible() >> 1));
    },
    go,
    get current() {
      return selected()?.map ?? null;
    },
  };
}
