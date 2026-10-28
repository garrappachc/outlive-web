// Targeting, weapon ranges and firing.
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS, INERT_SCENERY } from './rules.mjs';
import { TARGET, weaponEnabled } from './weapons.mjs';
import { movementFacing } from './movement.mjs';

// prettier-ignore
const HOSTILITY = [
  1, 1, 1, 1, 1, 0,
  1, 3, 4, 4, 1, 3,
  1, 4, 4, 4, 1, 4,
  1, 4, 4, 5, 1, 5,
  1, 1, 1, 1, 1, 1,
  0, 3, 4, 5, 1, 3,
];

export const combat = {
  // 0x40d000 / the equivalent inline checks in 0x40b1a0: eliminated players
  // and unfinished/demolishing defences cannot threaten a helper.
  armedAgainst(e, target) {
    return this.weapons(e, target).length > 0;
  },
  targetClass(e) {
    return this.type(e).kind === 1 ? TARGET.building : this.airborne(e) ? TARGET.air : TARGET.ground;
  },
  // A tower or cannon still a building site (state 0xc) or being demolished (0x11, by itself or
  // a Builder, whose demolition leaves progress < 1) has no weapon: it neither scans, fires
  // (0x4da2a0) nor counts as shooting back (0x405700).
  weapons(e, target = null) {
    // 0x40d000's player and runtime-state gates apply to every caller,
    // including acquisition priority and help, not only firing.
    if (this.players[e.owner]?.defeated ||
        ([18, 42, 43].includes(e.type) && (this.isConstructionSite(e) || e.demolishing))) return [];
    return (this.type(e).weapons || []).filter(
      w =>
        weaponEnabled(this.type(e), w, this.players[this.researchOwner(e)]?.research) &&
        (!target || (w.targetMask & this.targetClass(target)) !== 0),
    );
  },
  // `armed` false skips the weapon-layer test (0x40d140 case 3 turns that failure into an
  // attack-move).
  canAttack(e, target, direct = false, armed = true) {
    return (
      target &&
      target.hp > 0 &&
      !target.carriedBy &&
      target.teleportTicks === undefined &&
      // The Attack command (0x44db60 case 0x14 → 0x407860 case 3 → 0x40b1a0) also takes trees,
      // mines, scraps and scenery other than the inert kind (which can't be picked), and any
      // owner's unit (neutral ones too) but the attacker itself; only the right-click
      // (attackClickTarget) leaves mines, scraps and scenery alone.
      (target.owner < 8 ||
        (direct && (this.type(target).kind === 0 || (target.type >= 224 && !INERT_SCENERY.has(target.type))))) &&
      (direct ? target !== e : target.owner !== e.owner && !this.disguised(target, e.owner)) &&
      (!armed || this.weapons(e, target).length > 0)
    );
  },
  // Native 0x4f8250 picks from the candidates in reach: first one with an enabled weapon that
  // can hit the scanner's layer, else any other (unarmed units, plain buildings), else an
  // invulnerable Heavy Tank; within each, the lowest HP, the first listed on a tie. A
  // Flamethrower ranks burning targets (+0x37 fire), and every scanner a fleeing neutral
  // Abominable (state 0x1c), with the second group. A unit dominated away
  // from the scanner's side (+0x35 link, researchOwner allied) counts the link's strength
  // (effect payload 0x16d, 150 for 0x59/0x5a) instead of HP.
  // `candidates` come in native order (see listTarget / discPick).
  acquireTarget(e, candidates) {
    const best = [null, null, null],
      low = [Infinity, Infinity, Infinity];
    for (const n of candidates) {
      const tier = this.invulnerable(n)
          ? 2
          : this.weapons(n, e).length && !(e.type === 5 && n.burn) && n.abState !== 0x1c
            ? 0
            : 1,
        hp = n.dominatedBy !== undefined && this.relation(n.originalOwner, e.owner) === 2 ? 150 : n.hp;
      if (hp < low[tier]) {
        low[tier] = hp;
        best[tier] = n;
      }
    }
    return best[0] ?? best[1] ?? best[2];
  },
  // Acquisition lists (manager 0x4f2d80). An entity with an attack range keeps a candidate list
  // while it stands still: 0x4f4800 registers it when it is created or a move ends, 0x4f4910 drops
  // it (and its target) when a move starts. Registering walks the range disc around its cell and
  // lists each cell's air, then ground occupant (0x4f4a30). Afterwards an entity crossing into a
  // covered cell is appended if absent (0x4cbf60 → 0x4f5730 → 0x4f2e90) and one leaving a covered
  // cell is replaced by the list's last (0x4f5f70 → 0x4f30e0); each change re-picks (0x4f8250).
  // GUARD_MSK's offset lists (0x4f3400, [r][8]) hold the disc dx-major, then dy: the mask's order.
  discOffsets(r) {
    const cache = (this.discCache ??= []);
    if (!cache[r]) {
      cache[r] = [];
      for (let dx = -r; dx <= r; dx++)
        for (let dy = -r; dy <= r; dy++)
          if (this.inRange({ x: 0, y: 0 }, { x: dx, y: dy }, r)) cache[r].push([dx, dy]);
    }
    return cache[r];
  },
  byId(id) {
    return this.idMap.get(id);
  },
  // Occupancy slots (cell bits 0xfff ground, 0xfff000 air): ground units and blocking footprint
  // cells in layer 0, aircraft in layer 1.
  slotKeys(e) {
    if (e.hp <= 0 || e.carriedBy) return [];
    const n = this.map.width * this.map.height;
    if (this.type(e).kind !== 0) {
      // Footprints only change with the position.
      if (e.slotAt === e.x * 4096 + e.y && e.slotKeys?.length) return e.slotKeys;
      e.slotAt = e.x * 4096 + e.y;
      return this.cells(e.type, e.x, e.y, true)
        .filter(c => this.inMap(c.x, c.y))
        .map(c => c.y * this.map.width + c.x);
    }
    const c = e.mv >= 2 && e.occ ? e.occ : { x: Math.round(e.x), y: Math.round(e.y) };
    return this.inMap(c.x, c.y) ? [(this.airborne(e) ? n : 0) + c.y * this.map.width + c.x] : [];
  },
  slots() {
    if (!this.slotGrid) {
      this.slotGrid = new Int32Array(2 * this.map.width * this.map.height);
      this.watchers = new Set();
      for (const e of this.entities) {
        for (const k of e.slotKeys ?? []) this.slotGrid[k] = e.id;
        if (e.watch) this.watchers.add(e);
      }
    }
    return this.slotGrid;
  },
  // Native 0x4f8060: the watcher (its cell, or any blocking cell of a building) reaches the cell
  // within its registered range, off the min-range disc (payload 0x224, 0 for every type).
  reaches(e, at, x, y, r, min = 0) {
    const from = this.type(e).kind === 0 ? [at] : this.cells(e.type, at.x, at.y, true);
    return from.some(c => this.inRange(c, { x, y }, r) && !this.inRange(c, { x, y }, min));
  },
  covers(w, x, y) {
    return this.reaches(w, w.watch, x, y, w.watch.r, this.type(w).minRange ?? 0);
  },
  // Registered: an entity with an attack range that is not carried, dead or moving (0x4c7930
  // states 1–6; native pathStatus 3). A unit docked for repair is out of the cell flow
  // (0x4edfc0 docks it into the facility), so it neither watches nor acquires.
  watching(e) {
    return e.hp > 0 && !e.carriedBy && !this.hidden(e, e.owner) && this.attackRange(e) > 0 && e.pathStatus !== 3 && !(e.mv > 0);
  },
  register(e) {
    const g = this.slots(),
      w = this.map.width,
      n = w * this.map.height,
      x = Math.round(e.x),
      y = Math.round(e.y);
    e.watch = { x, y, r: this.attackRange(e) };
    e.cands = [];
    this.watchers.add(e);
    for (const [dx, dy] of this.discOffsets(e.watch.r)) {
      const cx = x + dx,
        cy = y + dy;
      if (cx <= 0 || cy <= 0 || cx >= w - 1 || cy >= this.map.height - 1 || (!dx && !dy)) continue;
      for (const id of [g[n + cy * w + cx], g[cy * w + cx]])
        if (id && id !== e.id && !e.cands.includes(id)) e.cands.push(id);
    }
    e.autoTarget = this.listTarget(e);
  },
  unregister(e) {
    delete e.watch;
    e.cands = [];
    e.autoTarget = null;
    this.watchers?.delete(e);
  },
  // Brings the occupancy slots and the registration of `e` up to date, raising the native events.
  syncTargeting(e) {
    const g = this.slots(),
      n = this.map.width * this.map.height,
      old = e.slotKeys ?? [],
      now = this.slotKeys(e),
      at = k => ({ x: (k % n) % this.map.width, y: Math.floor((k % n) / this.map.width) });
    if (old.length !== now.length || old.some((k, i) => k !== now[i])) {
      for (const k of old.filter(k => !now.includes(k))) {
        g[k] = 0; // 0x4cbf60 clears the old slot even after another spawn overwrote it.
        const c = at(k);
        for (const w of this.watchers)
          if (w !== e && this.covers(w, c.x, c.y)) {
            const i = w.cands.indexOf(e.id);
            if (i >= 0) w.cands[i] = w.cands[w.cands.length - 1], w.cands.pop();
            if (w.autoTarget === e) w.autoTarget = this.listTarget(w);
          }
      }
      for (const k of now.filter(k => !old.includes(k))) {
        g[k] = e.id;
        const c = at(k);
        for (const w of this.watchers)
          if (w !== e && this.covers(w, c.x, c.y)) {
            if (!w.cands.includes(e.id)) w.cands.push(e.id);
            w.autoTarget = this.listTarget(w);
          }
      }
      e.slotKeys = now;
    }
    const want = this.watching(e);
    if (want && (!e.watch || e.watch.x !== Math.round(e.x) || e.watch.y !== Math.round(e.y)))
      this.register(e);
    else if (!want && e.watch) this.unregister(e);
  },
  // Newest first, as native walks its entity list.
  targetingSweep() {
    for (let i = this.entities.length - 1; i >= 0; i--) this.syncTargeting(this.entities[i]);
  },
  // What 0x4f8250 and 0x4fb7b0 refuse to look for at all.
  scansNothing(e) {
    return (
      this.players[e.owner]?.defeated ||
      this.isConstructionSite(e) ||
      (e.type === 50 && !e.aggro) ||
      (e.type === 10 && !!e.active) ||
      this.disguised(e, -1) ||
      !this.weapons(e).length
    );
  },
  // Native 0x500150 → table 0x55f900 (0x4ffe50): whether `a` may acquire `b`, by class — 0 a
  // provoked neutral Abominable, 2 / 3 a calm / provoked owned one (2 also a camouflaged Raider),
  // 4 any other neutral object or a calm neutral Abominable, 5 any other owned entity. Owned
  // classes against each other look at the diplomacy (3: enemies, 5: not allied).
  hostileClass(e) {
    if (e.type === 50) return e.owner === 8 ? (e.aggro ? 0 : 4) : e.aggro ? 3 : 2;
    if (e.type === 51 || (e.type === 26 && e.active)) return 2;
    if (e.type === 62) return 4;
    return e.owner === 8 ? 4 : 5;
  },
  hostile(a, b) {
    const v = HOSTILITY[this.hostileClass(a) * 6 + this.hostileClass(b)];
    if (v === 0) return true;
    if (v === 3) return this.relation(a.owner, b.owner) === 0;
    if (v === 5) return this.relation(a.owner, b.owner) !== 2;
    return false;
  },
  // 0x500010 uses the same table with a distinct predicate. Neutral and
  // disguised units which cannot be acquired are not necessarily allied.
  alliedEntities(a, b) {
    const v = HOSTILITY[this.hostileClass(a) * 6 + this.hostileClass(b)];
    return v === 2 || ((v === 3 || v === 4 || v === 5) && this.relation(a.owner, b.owner) === 2);
  },
  eligible(e, n) {
    return (
      !!n &&
      n.hp > 0 &&
      !n.carriedBy &&
      n.teleportTicks === undefined &&
      this.hostile(e, n) &&
      this.weapons(e, n).length > 0 &&
      !this.hidden(n, e.owner)
    );
  },
  // Native 0x4f8250 over the registered list.
  listTarget(e) {
    if (!e.watch || this.scansNothing(e)) return null;
    return this.acquireTarget(e, e.cands.map(id => this.byId(id)).filter(n => this.eligible(e, n)));
  },
  // Native 0x4fb7b0: the same choice over a disc of radius r around a cell, each cell's air then
  // ground occupant in GUARD_MSK order.
  discPick(e, at, r) {
    if (this.scansNothing(e)) return null;
    const g = this.slots(),
      w = this.map.width,
      n = w * this.map.height,
      list = [];
    for (const [dx, dy] of this.discOffsets(r)) {
      const cx = at.x + dx,
        cy = at.y + dy;
      if (cx <= 0 || cy <= 0 || cx >= w - 1 || cy >= this.map.height - 1 || (!dx && !dy)) continue;
      for (const id of [g[n + cy * w + cx], g[cy * w + cx]]) {
        const c = id && this.byId(id);
        if (this.eligible(e, c)) list.push(c);
      }
    }
    return this.acquireTarget(e, list);
  },
  // At every cell boundary of a move (0x4c7930 state 4) +0x6d becomes the disc pick around the
  // cell entered. Exploring (state 0x28), an Abominable and a camouflaged Raider pick nothing; an
  // attack order's own target is kept while in reach of the new cell.
  moveTarget(e) {
    const order = e.order,
      target = order?.kind === 'attack' && !order.resume ? this.byId(order.targetId) : null;
    if (order?.kind === 'explore' || e.type === 50) return null;
    const at = target && this.occupiedCell(target), from = this.occupiedCell(e);
    if (target && this.eligible(e, target) && !this.scansNothing(e) &&
        this.reaches(target, at, from.x, from.y, this.attackRange(e)))
      return target;
    return this.discPick(e, from, this.attackRange(e));
  },
  // Native 0x4ecdf0: an Abominable (any owner) acquires nothing until provoked (+0xa1): hit
  // (0x415270), firing (0x4da650), a Freeze Device (0x4f2940) or a call for help (0x406aa0).
  // A change re-picks (0x4f8250).
  provoke(e, on = 1) {
    if ((e.aggro ?? 0) === on) return;
    e.aggro = on;
    if (e.watch) e.autoTarget = this.listTarget(e);
  },
  // Native 0x4ecbc0 (5 Hz): a provoked Abominable standing without a listed target, not
  // paralysed, calms down unless its attack order's target is in reach.
  calmAbominable(e) {
    if (!e.aggro || !e.watch || e.autoTarget || this.locked(e)) return;
    const t = e.order?.kind === 'attack' && this.byId(e.order.targetId),
      at = t && { x: Math.round(t.x), y: Math.round(t.y) };
    if (t && t.hp > 0 && this.reaches(t, at, Math.round(e.x), Math.round(e.y), this.attackRange(e))) return;
    e.aggro = 0;
  },
  // Native 0x4f81f0: cell offsets tested against the GUARD_MSK disc for r<16.
  inRange(a, b, r) {
    const dx = Math.round(b.x) - Math.round(a.x),
      dy = Math.round(b.y) - Math.round(a.y);
    if (Math.abs(dx) > r || Math.abs(dy) > r) return false;
    if (r >= 16) return true;
    if (!this.rangeMask) throw new Error('Original GUARD_MSK data is required for range checks');
    return this.rangeMask[r * 1024 + (dx + 16) * 32 + dy + 16] === 1;
  },
  // Native 0x4d9d00: a weapon fires only once the part it aims with (type +0x1e7 + slot; 0xff
  // none) faces the target, and until then that part is turned toward it — except, on the move
  // (0x4060a0), a hull (part 0), which is left to the route: only turrets (part 1: Tank, Tempest,
  // Incinerator) turn to fire while travelling. The Apocalypse's homing salvo (projectile 0xa8) fires
  // either way. On the move (0x4da2a0) Morpher, Raider, Electro, Chaos and Soldier never fire.
  // An Abominable neither fires nor turns while its first part plays its fire animation.
  aimed(e, target, weapon, moving) {
    if (moving && [25, 26, 27, 29, 49].includes(e.type)) return false;
    if (weapon.aimPart === 0xff) return true;
    if (e.type === 50 && this.tickCount < (e.fireAnimEnd ?? 0)) return false;
    // A plain cell (no entity) is aimed at its centre.
    const ground = target.type === undefined,
      own = this.occupiedCell(e), theirs = ground ? { x: target.x, y: target.y } : this.occupiedCell(target);
    if (!ground && own.x === theirs.x && own.y === theirs.y) return false;
    const et = this.type(e), tt = ground ? null : this.type(target), projectile = this.firedWeapon(e, weapon).projectile,
      cell = tt?.kind === 1 ? this.buildingAimCell(e, target, own) : theirs,
      centre = [0xa9, 0xaa, 0x70].includes(projectile),
      tx = ground ? cell.x * 48 + 24 : tt.kind === 1 ? cell.x * 48 + 24 : target.x * 48 + (centre ? 24 : tt.drawX + tt.fireX),
      ty = ground ? cell.y * 24 + 12 : tt.kind === 1 ? cell.y * 24 : target.y * 24 + (centre ? 12 : tt.drawY + tt.fireY),
      alternate = [0x72, 0x4c].includes(projectile) && !ground && !this.airborne(target),
      sx = e.x * 48 + et.drawX + (alternate ? et.fireX : et.extentX),
      sy = e.y * 24 + et.drawY + (alternate ? et.fireY : et.extentY),
      facing = movementFacing(Math.round(tx - sx), Math.round(ty - sy) * 2),
      key = weapon.aimPart && e.dir1 !== undefined ? 'dir1' : 'dir';
    // 0x4d9d00 rolls impact jitter before the facing/cooldown gate; it does not
    // change the facing calculation. Heavy shells and incendiary missiles are exact.
    const exact = [0x51, 0x6c].includes(projectile);
    e.aimPoint = { slot: weapon.slot, targetId: target.id, x: cell.x, y: cell.y,
      px: tx + (exact ? 0 : this.random(24) - 12), py: ty + (exact ? 0 : this.random(12) - 6) };
    if (facing === e[key]) return true;
    if (!moving || (key === 'dir1' && projectile !== 0xa8))
      e[key === 'dir1' ? 'wantDir1' : 'wantDir'] = facing;
    return projectile === 0xa8;
  },
  // 0x4db2d0: among reachable footprint-1 cells, prefer the one nearest the
  // building anchor, then nearest the shooter; scan x-major, y-minor.
  buildingAimCell(e, target, from) {
    let best, near = Infinity, distance = Infinity;
    for (const c of this.cells(target.type, target.x, target.y, true)) {
      if ((c.x === from.x && c.y === from.y) || !this.inRange(from, c, this.attackRange(e))) continue;
      const n = Math.abs(c.x - target.x) + Math.abs(c.y - target.y),
        d = Math.abs(c.x - from.x) + Math.abs(c.y - from.y);
      if (n < near || (n === near && d < distance)) { best = c; near = n; distance = d; }
    }
    return best ?? this.cellOf(target);
  },
  // Native 0x4da650 starts the first part's fire animation (type +0x1d8); 0x4d8390 advances it
  // one frame-table entry per tick until 0xff stops it (0xfd holds it, which also leaves the
  // id), so the Abominable's 13 entries end 13 ticks after the shot.
  startFireAnim(e) {
    const t = this.type(e),
      at = t.animStart[t.animGroups[12]];
    let n = 0;
    while (![0xff, 0xfd, 0xfe, undefined].includes(t.animFrames[at + n])) n++;
    e.fireAnimEnd = this.tickCount + n;
  },
  // Native 0x4eacb0 (Tempest, before 0x405700): with Auto-Tracking Gun (0x72, its slot-1 research) and registered
  // (0x4f7fa0), slot 1 fires once its cooldown is out at 0x4f94b0's pick, without turning: the
  // lowest-id eligible listed entity above the last pick (+0xa1), else the lowest. The aim is
  // the target's fire point ± random(24) − 12, random(12) − 6.
  autoTrack(e) {
    const weapon = e.watch && this.weapons(e).find(w => w.slot === 1);
    if (!weapon) return void (e.trackId = 0);
    if (e.cooldowns[1] > 0) return;
    let next = null, low = null;
    for (const id of e.cands) {
      const n = this.byId(id);
      if (!this.eligible(e, n) || !(weapon.targetMask & this.targetClass(n))) continue;
      if (id > (e.trackId ?? 0) && (!next || id < next.id)) next = n;
      if (!low || id < low.id) low = n;
    }
    const t = next ?? low;
    e.trackId = t?.id ?? 0;
    if (!t) return;
    const tt = this.type(t), cell = this.occupiedCell(t),
      px = this.random(24) - 12 + t.x * 48 + tt.drawX + tt.fireX,
      py = this.random(12) - 6 + t.y * 24 + tt.drawY + tt.fireY;
    e.aimPoint = { slot: 1, targetId: t.id, ...cell, px, py };
    this.shoot(e, t, weapon);
  },
  // Native 0x4da650: fires a weapon (cooldown in 15 Hz ticks) by launching its projectile. The
  // Defense Tower and both cannons wait delay · 256 / efficiency, so damage or a power shortage
  // slows them down to a quarter of their rate (stored as a byte).
  shoot(e, target, weapon) {
    // A stealthed Fighter's shot only uncloaks it.
    if (e.type === 10 && e.active) {
      this.deactivate(e);
      return this.holdFire(e);
    }
    if (e.cooldowns[weapon.slot] > 0) return;
    if (weapon.projectile === 168 && !e.hologram && (e.missileReserve ?? 0) < 65536) return;
    // A shooter outside the target's sight disc shows its cell to the target's side: effect
    // 0x54, radius 1, held 10 slow ticks, then closed by 0x4f1510.
    const from = this.occupiedCell(e);
    if (target.owner !== 8 && !this.inRange(this.occupiedCell(target), from, this.sight(target)))
      (this.reveals ??= []).push({ owner: target.owner, ...from, r: 1, ticks: 10 });
    if (e.type === 26 && e.active) this.deactivate(e);
    if (e.type === 50) this.provoke(e);
    const delay = this.abilityDelay(e, this.fireDelay(e, weapon));
    e.cooldowns[weapon.slot] = [18, 42, 43].includes(e.type)
      ? Math.floor((delay * 256) / this.efficiency(e)) & 0xff
      : delay;
    e.fired = { tick: this.tickCount, slot: weapon.slot };
    if (e.order?.kind === 'harass') e.order.fired = true;
    if (e.type === 50) this.startFireAnim(e);
    const shot = this.firedWeapon(e, weapon);
    this.launch(e, target, shot, this.attackValue(e, target, shot));
    if (shot.projectile === 168 && !e.hologram) e.missileReserve -= 65536;
  },
};
