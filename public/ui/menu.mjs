// The menu screens before a battle — the welcome screen (on Player ID), Main Menu, Single Player, Custom Map and Game Configuration —
// as HTML over the original art. The canvas holds what the native menu loop paints first
// (0x495460: background, MENU_INFO frame and shading tiles, and the logo of 0x498630); the
// controls are the elements in index.html, placed and skinned from interface/menu.json
// (tools/interface-images.mjs parseMenu):
//   data-hot="n"     — at HOT_MENU record n, its four state sprites as the element's skin
//                      (0x495ba0), its label (\x01 before the hotkey letter) if the element has none
//   data-box="p s"   — a group box at the CONST_MENU position / size offsets p and s
//   data-string="n"  — STRING_MENU text n
// The menu's colours and fonts are CSS (style.css, #stage).
import { loadImage, getJSON } from './assets.mjs';
import { clock } from './saves.mjs';
import { settings, setSetting } from './settings.mjs';

// MENU_INFO screen records by section.
const SCREENS = { player: 1, main: 2, single: 3, load: 4, custom: 5, config: 6 };
// Player box items (0x4ab8a0): the player's name, Closed, Computer.
const NAME = 0,
  CLOSED = 1,
  COMPUTER = 2;
// ponytail: the native shows the profile chosen under Change Player; profiles aren't kept here.
const PLAYER_NAME = 'Player';
// A blend level's foreground share: banks are pre-scaled by (8 − level)/8 and the background
// adds level/8 (0x5344d0).
const share = level => (8 - level) / 8;

export function createMenu({ root, manifest, actions }) {
  const groups = manifest.interfaces.GRAPH_MENU.groups,
    art = root.querySelector('#menu-art').getContext('2d'),
    cursor = root.querySelector('#menu-cursor'),
    $ = s => root.querySelector(s);
  let ui = null,
    strings = [],
    atlas = null,
    timer = 0;
  const L = o => ui.layout[o / 2];
  const spriteAt = o => L(o) - 13121;
  const hot = i => ui.hotspots[i];

  // --- Elements -------------------------------------------------------------------------------
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  function place(e, x, y, w, h) {
    Object.assign(e.style, { left: `${x}px`, top: `${y}px` });
    if (w !== undefined) Object.assign(e.style, { width: `${w}px`, height: `${h}px` });
    return e;
  }
  const at = id => (ui.atlas[id] ? `-${ui.atlas[id][0]}px -${ui.atlas[id][1]}px` : '0 0');
  // A sprite as an element: the atlas cut to its rectangle.
  function sprite(id, x = 0, y = 0, alpha = 1) {
    const r = ui.atlas[id] ?? [0, 0, 0, 0],
      e = place(el('i', 'sprite'), x, y, r[2], r[3]);
    e.style.backgroundPosition = at(id);
    if (alpha !== 1) e.style.opacity = alpha;
    return e;
  }
  // A label with its hotkey letter (\x01 before it, 0x536860) in a span.
  function label(text) {
    const s = el('span', 'label'),
      [before, after] = text.split('\x01');
    s.append(before);
    if (after !== undefined) s.append(el('span', 'key', after[0]), after.slice(1));
    return s;
  }
  // Puts an element on its HOT record; buttons get the record's state sprites (normal, under the
  // pointer, pressed, disabled) and, when empty, its label.
  function bind(e, i = Number(e.dataset.hot)) {
    const h = hot(i);
    place(e, h.x, h.y, h.w, h.h);
    if (e.tagName !== 'BUTTON') return e;
    // One sprite per state; CSS shows the one matching the button's.
    const skin = el('i', 'skin');
    skin.append(...h.tiles.map((t, k) => Object.assign(sprite(t), { className: `sprite s${k}` })));
    e.prepend(skin);
    const text = h.tip.split('\x02')[0];
    if (!e.querySelector('.label')) e.append(label(e.classList.contains('combo') ? '' : text));
    if (!e.ariaLabel && text) e.ariaLabel = text.replace('\x01', '');
    // 0x495ba0: the label's top is (h − CONST 0x100) / 2 + 1 below the record's.
    if (!e.classList.contains('combo'))
      e.querySelector('.label').style.top = `${((h.h - L(0x100)) >> 1) + 1 - ((h.h - 18) >> 1)}px`;
    return e;
  }
  // Group box (0x4908f0 / 0x490a60): a dark outline, then a grey one 1 px lower right, both open
  // under the title. A fieldset's top edge runs through its legend's middle.
  function box(e) {
    const [p, s] = e.dataset.box.split(' ').map(Number),
      lift = e.querySelector('legend') ? 9 : 0,
      [x, y, w, h] = [L(p), L(p + 2) - lift, L(s) - 1, L(s + 2) - 1 + lift];
    place(e, x, y, w, h);
    const shade = e.cloneNode(true);
    shade.classList.add('shade');
    shade.removeAttribute('data-box');
    shade.ariaHidden = 'true';
    e.after(place(shade, x + 1, y + 1, w, h));
  }

  // --- Art --------------------------------------------------------------------------------------
  // A bitmap-group tile (0x52f930): groups numbered on, row-major inside each group.
  function drawTile(id, x, y) {
    let n = id;
    for (const g of groups) {
      const c = g.columns * g.rows;
      if (n < c) {
        const [w, h] = [g.tileWidth, g.tileHeight];
        const sx = (n % g.columns) * w,
          sy = Math.floor(n / g.columns) * h;
        return art.drawImage(loadImage(`/assets/${g.url}`), sx, sy, w, h, x, y, w, h);
      }
      n -= c;
    }
  }
  // The screen's background and MENU_INFO tiles: layer 0 opaque, layer 1 through the
  // background's level (0x495460).
  function paint(name) {
    const s = ui.screens[SCREENS[name]],
      bg = ui.backgrounds[s.background];
    art.globalAlpha = 1;
    art.drawImage(loadImage(`/assets/${groups[bg.tile / 300].url}`), 0, 0);
    for (let k = 0; k < 300; k++)
      for (const [id, alpha] of [
        [s.frame[k], 1],
        [s.shade[k], share(bg.level)],
      ]) {
        const r = ui.atlas[id];
        if (id < 0 || !r) continue;
        art.globalAlpha = alpha;
        art.drawImage(atlas, ...r, Math.floor(k / 15) * 32, (k % 15) * 32, r[2], r[3]);
      }
    art.globalAlpha = 1;
    // 0x498630: the Continuum logo and the copyright lines (bitmap tiles CONST 0x344 / 0x348).
    if (name === 'player' || name === 'main' || name === 'single') {
      drawTile(L(0x344), L(0x34c), L(0x34e));
      drawTile(L(0x348), L(0x350), L(0x352));
    }
  }

  // --- Lists --------------------------------------------------------------------------------
  // A scrolling view (.scroll) in a section: arrows .list-up / .list-down scroll a row, the
  // thumb (CONST 0) runs along the .track record (0x48e260), the wheel scrolls a row. Rows are
  // font 0's line + 2.
  const ROW = () => ui.fonts[0].line + 2;
  function scroller(section) {
    const view = section.querySelector('.scroll'),
      track = section.querySelector('.track'),
      thumb = track.querySelector('.thumb'),
      span = () => hot(Number(track.dataset.hot)).h - L(0xfa);
    const scrollBy = rows => (view.scrollTop = Math.round(view.scrollTop / ROW() + rows) * ROW());
    thumb.append(sprite(spriteAt(0)));
    view.onscroll = () => {
      const max = view.scrollHeight - view.clientHeight;
      thumb.hidden = max <= 0;
      place(thumb, 0, Math.round((span() * view.scrollTop) / (max || 1)));
    };
    // Shown sections measure only once visible.
    new ResizeObserver(() => view.onscroll()).observe(view);
    view.addEventListener('wheel', e => {
      e.preventDefault();
      scrollBy(Math.sign(e.deltaY));
    });
    section.querySelector('.list-up').onclick = () => scrollBy(-1);
    section.querySelector('.list-down').onclick = () => scrollBy(1);
    track.onpointerdown = e => {
      if (e.target !== track) return;
      const page = Math.floor(view.clientHeight / ROW());
      scrollBy((e.clientY < thumb.getBoundingClientRect().top ? -1 : 1) * page);
    };
    thumb.onpointerdown = e => {
      e.stopPropagation();
      const scale = root.getBoundingClientRect().height / 480,
        from = e.clientY,
        start = view.scrollTop,
        max = view.scrollHeight - view.clientHeight;
      const drag = m => (view.scrollTop = start + ((m.clientY - from) / scale) * (max / span()));
      addEventListener('pointermove', drag);
      addEventListener('pointerup', () => removeEventListener('pointermove', drag), { once: true });
    };
  }
  // The list of Custom Map and Load Game (0x48dbf0 / 0x48e690) in a section, on its scroller.
  // row(item) gives a row's contents; onSelect(item) follows the selection, onChoose the double
  // click / Enter.
  function listbox(section, { row, onSelect, onChoose }) {
    const ul = section.querySelector('.list'),
      box = { items: [], sel: -1 };
    box.fill = items => {
      box.items = items;
      ul.replaceChildren(
        ...items.map((it, n) => {
          const li = el('li');
          li.role = 'option';
          li.append(...row(it));
          li.onpointerdown = () => box.select(n);
          li.ondblclick = onChoose;
          return li;
        }),
      );
      ul.scrollTop = 0;
      box.select(items.length ? 0 : -1);
    };
    box.select = n => {
      box.sel = n;
      ul.querySelectorAll('li').forEach((li, k) => (li.ariaSelected = String(k === n)));
      // The selection bar (CONST 0x14) at level 2, under the row's icon and name.
      ul.querySelector('.bar')?.remove();
      ul.children[n]?.prepend(
        Object.assign(sprite(spriteAt(0x14), 0, 0, share(2)), { className: 'sprite bar' }),
      );
      const li = ul.children[n];
      if (li) {
        const rh = ROW();
        if (li.offsetTop < ul.scrollTop) ul.scrollTop = li.offsetTop;
        if (li.offsetTop + rh > ul.scrollTop + ul.clientHeight)
          ul.scrollTop = li.offsetTop + rh - Math.floor(ul.clientHeight / rh) * rh;
      }
      onSelect(box.items[n]);
      refresh();
    };
    // The text indent (CONST 0x434) from CONST_MENU.
    ul.style.setProperty('--indent', `${L(0x434)}px`);
    scroller(section);
    ul.onkeydown = e => {
      const k = { ArrowUp: -1, ArrowDown: 1, PageUp: -15, PageDown: 15 }[e.key];
      if (k) box.select(Math.max(0, Math.min(box.items.length - 1, box.sel + k)));
      if (e.key === 'Enter') onChoose();
      if (k || e.key === 'Enter') e.preventDefault();
    };
    return box;
  }

  // --- Custom Map -------------------------------------------------------------------------------
  // 0x48dbf0 / 0x48eb90: folders first, then maps by the number of slots a person may take, then
  // name; inside a folder its parent ".." leads. Each row: its icon (CONST 0x428 + value) and name
  // (callback 0x48d550).
  let maps = null,
    dir = '';
  function fill(where) {
    const items = [],
      folders = new Set();
    for (const m of manifest.maps) {
      const parts = m.file.split('/'),
        at = parts.slice(0, -1).join('/');
      if (at === where)
        items.push({ label: parts.at(-1).replace(/\.map$/i, ''), value: m.humans, map: m });
      else if (!where && parts.length > 1) folders.add(parts[0]);
    }
    for (const f of folders) items.push({ label: f, value: 0, folder: f });
    items.sort((a, b) => a.value - b.value || a.label.localeCompare(b.label));
    if (where) items.unshift({ label: '..', value: 0, folder: '' });
    dir = where;
    maps.fill(items);
  }
  // 0x4991a0: the selected map's description; centred on the panel, facts from y0 down.
  function describeMap(it) {
    const cx = L(0x1b0) + (L(0x1b4) >> 1),
      y = L(0x1b2) + 0x1d,
      y0 = y + (ui.fonts[0].line + 1) * 6;
    describe($('#custom-info'), it?.map, {
      limit: L(0x1b4),
      cx,
      nameY: L(0x1b2) + 8,
      linesY: y,
      labelX: cx + 6,
      factsY: y0,
    });
  }
  async function choose() {
    const it = maps.items[maps.sel];
    if (!it) return;
    if (it.folder !== undefined) return fill(it.folder);
    const map = await getJSON(`/assets/maps/${it.map.id}.json`);
    map.manifest = it.map;
    configure(map);
    go('config');
  }

  // --- Load Game --------------------------------------------------------------------------------
  // 0x49dec0 / 0x49e410: the saved games newest first, by name. ponytail: rows show the name
  // only; the original's row callback isn't traced.
  let games = null;
  // thunk 0x499bc0: the map's name in font 1 centred 10 px into the panel; Tileset, Size, Max
  // Teams and Game Time right-aligned at the centre + 12, values from + 16, a row every font 1
  // line + 2 from 0x16 + line down; 12 px lower, the game's kind (STRING 115 + 0x593c1f) and
  // mode (119 + 0x593c1e) centred. A custom map battle is Custom Map, Single Player (0x498ea0).
  function describeSave(save) {
    const target = $('#load-info'),
      m = save && manifest.maps.find(m => m.id === save.mapId);
    if (!m) return target.replaceChildren();
    const line = ui.fonts[1].line,
      cx = L(0x1b0) + (L(0x1b4) >> 1),
      y = L(0x1b2) + 0x16 + line,
      facts = el('dl');
    for (const [k, v] of [
      [21, strings[m.terrain === 'forest' ? 20 : 19]],
      [22, `${m.width}x${m.height}`],
      [23, `${m.players}`],
      [121, clock(save.time)],
    ])
      facts.append(el('dt', '', strings[k]), el('dd', '', v));
    const kind = y + 3 * (line + 2) + 12 + line;
    target.replaceChildren(
      place(el('p', 'name', m.name), cx, L(0x1b2) + 10),
      place(facts, cx + 12 - 200, y),
      place(el('p', 'name kind', strings[115]), cx, kind),
      place(el('p', 'name kind', strings[120]), cx, kind + line + 2),
    );
  }
  // Delete asks first (STRING 122); the list then refills, or Delete and Ok grey out when empty.
  // ponytail: the browser's confirm box stands in for the original's message box (0x4961f0).
  async function remove() {
    const save = games.items[games.sel];
    if (!save || !confirm(strings[122].replace('%s', save.name))) return;
    await actions.remove(save.id);
    games.fill(actions.saves());
  }
  const load = () => games.items[games.sel] && actions.load(games.items[games.sel].id);

  // 0x4abe00: \n breaks; a line breaks at its last space once font 0's glyph advances reach
  // `limit` (mid-word when it has none); at most six lines.
  function wrap(text, limit) {
    const f = ui.fonts[0],
      advance = ch => (f.widths[ch.charCodeAt(0) - 32] ?? 0) + f.spacing,
      lines = [];
    for (const para of text.replace(/\r/g, '').split('\n')) {
      let line = '';
      for (const ch of para) {
        line += ch;
        if ([...line].reduce((w, c) => w + advance(c), 0) < limit) continue;
        const cut = line.lastIndexOf(' ');
        lines.push(cut > 0 ? line.slice(0, cut) : line.slice(0, -1));
        line = cut > 0 ? line.slice(cut + 1) : ch;
      }
      lines.push(line);
    }
    return lines.slice(0, 6).join('\n');
  }
  // A map's name, description and facts (0x4991a0 / 0x49a630): name in font 1, lines centred in
  // font 0, labels right-aligned before their values.
  function describe(target, m, g) {
    if (!m) return target.replaceChildren();
    const facts = el('dl');
    for (const [k, v] of [
      [21, strings[m.terrain === 'forest' ? 20 : 19]],
      [22, `${m.width}x${m.height}`],
      [23, `${m.players}`],
    ])
      facts.append(el('dt', '', strings[k]), el('dd', '', v));
    const lines = place(el('p', 'lines', wrap(m.description, g.limit)), g.cx, g.linesY);
    target.replaceChildren(
      place(el('p', 'name', m.name), g.cx, g.nameY),
      lines,
      place(facts, g.labelX - 200, g.factsY),
    );
  }

  // --- Combo boxes ------------------------------------------------------------------------------
  // The open list (0x48ffc0 / 0x490460): below the box (above when it would leave the screen),
  // as wide as the box's list record; top piece, a piece per item, bottom piece at level 2, the
  // row under the pointer on the highlight sprite. `pieces` / `lit`: their CONST offsets.
  let drop = null;
  function close() {
    drop?.remove();
    drop = null;
  }
  function open(button, items, value, onPick, pieces = 0x94, lit = 0x24) {
    close();
    const h = hot(Number(button.dataset.hot)),
      l = hot(Number(button.dataset.hot) + 1),
      rh = ROW(),
      height = rh * items.length + 6,
      y = h.y + h.h + height > 479 ? h.y - height : h.y + h.h,
      top = spriteAt(pieces);
    drop = place(el('ul', 'drop'), l.x, y, l.w, height);
    drop.role = 'listbox';
    drop.append(sprite(top, 0, 0, share(2)));
    items.forEach((text, k) => {
      const li = place(el('li'), 0, 3 + k * rh);
      li.style.position = 'absolute';
      li.style.width = `${l.w}px`;
      li.role = 'option';
      li.ariaSelected = String(k === value);
      li.append(
        sprite(top + 2, 0, 0, share(2)),
        sprite(spriteAt(lit), 2, -1),
        el('span', 'label', text),
      );
      li.lastChild.previousSibling.classList.add('lit');
      li.onpointerdown = e => {
        e.stopPropagation();
        close();
        if (k !== value) onPick(k);
      };
      drop.append(li);
    });
    drop.append(sprite(top + 1, 0, 3 + items.length * rh, share(2)));
    root.append(drop);
  }
  addEventListener('pointerdown', e => drop && !drop.contains(e.target) && close(), true);

  // --- Welcome ----------------------------------------------------------------------------------
  // Player ID's difficulty box (HOT 8, its list HOT 9): Easy, Normal, Hard (STRING 103–105) and
  // the port's Trained, kept with the other options (settings.mjs).
  const DIFFICULTIES = () => [strings[103], strings[104], strings[105], 'Trained'];
  $('#difficulty').onclick = e =>
    open(e.currentTarget, DIFFICULTIES(), settings.difficulty, v => {
      setSetting('difficulty', v);
      refresh();
    });
  // The Options dialog's Difficulty changes it too.
  document.getElementById('options-dialog').addEventListener('close', () => refresh());

  // --- Game Configuration -----------------------------------------------------------------------
  // 0x49a0a0: one row per slot a person may take — race box 130 + 2i, player box 146 + 2i (each
  // record followed by its list's). Map defaults keeps the map's races (boxes disabled); the
  // other game types open them (0x4ab730).
  const config = { map: null, slots: [], player: 0, gameType: 0 };
  function configure(map) {
    Object.assign(config, { map, gameType: 0, player: 0 });
    config.slots = map.players
      .filter(p => !p.computer)
      .map((p, i) => ({ id: p.id, race: p.faction, who: i === 0 ? NAME : COMPUTER }));
    const teams = $('#teams');
    teams.replaceChildren();
    config.slots.forEach((s, i) => {
      const race = el('button', 'combo'),
        who = el('button', 'combo');
      race.dataset.hot = 130 + 2 * i;
      who.dataset.hot = 146 + 2 * i;
      race.onclick = () =>
        open(race, [strings[52], strings[53]], s.race, v => ((s.race = v), refresh()));
      who.onclick = () =>
        open(who, [PLAYER_NAME, strings[67], strings[68]], s.who, v => {
          // 0x4ab960: taking the name moves the player here; the old slot becomes Closed.
          if (v === NAME) {
            config.slots[config.player].who = CLOSED;
            config.player = i;
          }
          s.who = v;
          refresh();
        });
      const team = place(
        el('span', 'team-label', strings[62].replace('%d', i + 1)),
        L(0x26c + 4 * i),
        L(0x26e + 4 * i),
      );
      teams.append(team, bind(race), bind(who));
    });
    describe($('#config-info'), map.manifest, {
      limit: L(0x264) - 12,
      cx: L(0x28c),
      nameY: L(0x28e),
      linesY: L(0x292),
      labelX: L(0x294),
      factsY: L(0x296),
    });
    refresh();
  }
  const GAME_TYPES = () => [54, 55, 56, 57].map(k => strings[k]);
  $('#game-type').onclick = e =>
    open(
      e.currentTarget,
      GAME_TYPES(),
      config.gameType,
      v => ((config.gameType = v), refresh()),
      0x9c,
      0x28,
    );
  // 0x4ab9d0: Ok needs a computer opponent, unless the map has computer-only slots.
  const canStart = () =>
    config.map.players.some(p => p.computer) || config.slots.some(s => s.who === COMPUTER);

  // Enabled states and box texts after any change.
  function refresh() {
    $('#load-game').disabled = !actions.saves().length;
    $('#custom-ok').disabled = maps.sel < 0;
    $('#load-ok').disabled = $('#load-delete').disabled = games.sel < 0;
    $('#difficulty .label').textContent = DIFFICULTIES()[settings.difficulty];
    if (!config.map) return;
    $('#config-ok').disabled = !canStart();
    const boxes = $('#teams').querySelectorAll('.combo');
    config.slots.forEach((s, i) => {
      const [race, who] = [boxes[2 * i], boxes[2 * i + 1]];
      race.querySelector('.label').textContent = strings[52 + s.race];
      race.disabled = config.gameType === 0;
      who.querySelector('.label').textContent = [PLAYER_NAME, strings[67], strings[68]][s.who];
      who.disabled = i === config.player;
    });
    $('#game-type .label').textContent = GAME_TYPES()[config.gameType];
  }

  // --- Navigation -------------------------------------------------------------------------------
  function go(name) {
    close();
    root.dataset.screen = name;
    paint(name);
    if (name === 'custom' && !maps.items.length) fill('');
    if (name === 'load') games.fill(actions.saves());
    root.querySelector(`section[data-screen="${name}"] .scroll`)?.onscroll();
    refresh();
  }
  // MOUSE_ANIM_MENU: eight frames, 8/120 s each, hot spot (8, 8); drawn over everything.
  function point(e) {
    const r = root.getBoundingClientRect(),
      c = ui.cursors[0];
    cursor.hidden = false;
    place(
      cursor,
      Math.floor(((e.clientX - r.left) * 640) / r.width) - c.hotX,
      Math.floor(((e.clientY - r.top) * 480) / r.height) - c.hotY,
    );
  }

  async function init() {
    [ui, strings] = await Promise.all([
      getJSON('/assets/interface/menu.json'),
      getJSON('/assets/string_menu.json'),
    ]);
    atlas = loadImage('/assets/interface/graph_menu-atlas.png');
    await Promise.all(
      [atlas, ...groups.map(g => loadImage(`/assets/${g.url}`))].map(im => im.decode()),
    );
    for (const e of root.querySelectorAll('[data-string]'))
      e.textContent = strings[Number(e.dataset.string)];
    for (const e of root.querySelectorAll('[data-box]')) box(e);
    for (const e of root.querySelectorAll('[data-hot]')) bind(e);
    for (const [name, id] of Object.entries(SCREENS)) {
      const s = ui.screens[id],
        title = root.querySelector(`section[data-screen="${name}"] .menu-title`);
      title.textContent ||= s.name;
      place(title, s.title[0], s.title[1]);
    }
    // ponytail: the version's draw call isn't located; placed as the original shows it.
    $('.menu-version').textContent = `v${strings[111]}`;
    for (const b of root.querySelectorAll('[data-go]')) b.onclick = () => go(b.dataset.go);
    maps = listbox($('section[data-screen="custom"]'), {
      row: it => [sprite(spriteAt(0x428) + it.value), el('span', 'label', it.label)],
      onSelect: describeMap,
      onChoose: choose,
    });
    games = listbox($('section[data-screen="load"]'), {
      row: save => [el('span', 'label', save.name)],
      onSelect: describeSave,
      onChoose: load,
    });
    scroller($('section[data-screen="player"]'));
    $('#custom-ok').onclick = choose;
    $('#load-ok').onclick = load;
    $('#load-delete').onclick = remove;
    // Closed slots' armies leave the map. ponytail: races and the game type are shown and chosen
    // but not applied to battles.
    const chosen = () => ({
      map: config.map,
      player: config.slots[config.player].id,
      closed: config.slots.filter(s => s.who === CLOSED).map(s => s.id),
    });
    $('#config-ok').onclick = () => actions.play(chosen());
    // The map without fog or opponents, as configured; Ok's skin a row (Ok → Previous) above it.
    $('#config-explore').onclick = () => actions.explore(chosen());
    place($('#config-explore'), hot(164).x, 2 * hot(164).y - hot(165).y);
    const c = ui.cursors[0];
    place(cursor, 0, 0, 32, 32);
    cursor.className = 'sprite';
    cursor.style.backgroundPosition = at(c.tiles[0]);
    cursor.hidden = true;
    root.addEventListener('pointermove', point);
    root.addEventListener('pointerleave', () => (cursor.hidden = true));
    go('player');
  }
  return {
    init,
    start() {
      const c = ui.cursors[0];
      let frame = 0;
      refresh();
      clearInterval(timer);
      timer = setInterval(
        () => {
          frame = (frame + 1) % c.tiles.length;
          cursor.style.backgroundPosition = at(c.tiles[frame]);
        },
        (c.delay * 1000) / 120,
      );
    },
    stop: () => clearInterval(timer),
    // Browser checks: the current screen, a HOT record's centre in page pixels, the map list.
    get screen() {
      return SCREENS[root.dataset.screen];
    },
    hotCentre(i) {
      const h = hot(i),
        r = root.getBoundingClientRect();
      return {
        x: r.left + ((h.x + h.w / 2) * r.width) / 640,
        y: r.top + ((h.y + h.h / 2) * r.height) / 480,
      };
    },
    select(id) {
      const m = manifest.maps.find(m => m.id === id),
        at = m.file.split('/').slice(0, -1).join('/');
      if (at !== dir || !maps.items.length) fill(at);
      maps.select(maps.items.findIndex(it => it.map === m));
    },
    go,
    get current() {
      return maps.items[maps.sel]?.map ?? null;
    },
  };
}
