// Toggled unit abilities and their energy (native 0x4db5e0 recharge/drain at 5 Hz, activation
// routines 0x4e7f90, 0x4e8420, 0x4e9240, 0x4e9540, 0x4eaa30, 0x4ecaf0).
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS } from './rules.mjs';
import { ORDER_ACTION, ORDER_MOVE, ORDER_END } from './unit-orders.mjs';

const FIXED = 65536;
// Per type: unlocking research, the payload offset of the drain per tick (16.16), and whether it
// only drains while moving. Amplifier keeps its own 0–100 meter (0x4eca10).
// Native table 0x55b4ac: five 11×11 damage multipliers (rows = y), one per wave step.
const NOVA_RINGS = [
  '0000000000000000000000000000000000000000000000006660000000060600000000666000000000000000000000000000000000000000000000000',
  '0000000000000000000000000000000000000555000000050005000000500050000005000500000005550000000000000000000000000000000000000',
  '0000000000000000000000000044400000004000400000400000400004000004000040000040000040004000000044400000000000000000000000000',
  '0000000000000003330000003300033000030000030003000000030030000000300300000003000300000300003300033000000333000000000000000',
  '0002222200002220002220020000000202200000002220000000002200000000022000000000222000000022020000000200222000222000022222000',
];

// manualDivisor (handleCommandButton 0x44db60, per-ability cases): a manual click only needs
// floor(max / manualDivisor) charge — 100 (1%) for Nitro/Stealth/Camouflage (cases 0x21/0x2c/
// 0x3c), 10 (10%) for Napalm (case 0x27, 0x4ea600). Fast Repetition, Invulnerability and Quad
// Damage (cases 0x25/0x28/0x40) omit it, so the default of 1 (a full meter) applies — each of
// those cases also has an "already activated" guard the lenient ones skip.
export const ABILITIES = {
  2: { name: 'Nitro', research: 30, drain: 0x266, moving: true, manualDivisor: 100 },
  3: { name: 'Domination', research: 37, drain: 0, targeted: true },
  4: { name: 'Fast Repetition', research: 39, drain: 0x266 },
  26: { name: 'Camouflage', research: 108, drain: 0x265, manualDivisor: 100 },
  27: { name: 'Nova', research: 113, drain: 0, targeted: true },
  29: { name: 'Radioactive Cloud', research: 117, drain: 0, targeted: true },
  30: { name: 'Incinerator Beam', research: 119, drain: 0, targeted: true },
  32: { name: 'Teleport', research: 111, drain: 0, targeted: true },
  5: { name: 'Napalm', research: 38, drain: 0x26b, manualDivisor: 10 },
  7: { name: 'Invulnerability', research: 45, drain: 0x265 },
  9: { name: 'Incendiary Missile', research: 40, drain: 0, targeted: true },
  10: { name: 'Stealth', research: 44, drain: 0x265, manualDivisor: 100 },
  28: { name: 'Quad Damage', research: 115, drain: 0x265 },
  34: { name: 'Amplifier', research: 118, drain: 0x269, meter: true },
};
// A manual toggle (order 0x1c) always plays CONST 0x460 on / 0x464 off. Automatic Invulnerability
// switches on with 0x478 (0x4e9240); Invulnerability and Stealth switch themselves off with 0x474.
const ON_SOUND = { 7: 78 },
  // A camouflaged Raider unmasks with CONST 0x484 (0x4ec0a0).
  OFF_SOUND = { 7: 77, 10: 77, 26: 81 };

const u32 = (t, offset) => {
  const d = t.ability?.data ?? [],
    i = offset - 0x265;
  return (d[i] | (d[i + 1] << 8) | (d[i + 2] << 16) | (d[i + 3] << 24)) >>> 0;
};
const byte = (t, offset) => t.ability?.data?.[offset - 0x265] ?? 0;

export const abilities = {
  ability(e) {
    const a = ABILITIES[e.type];
    return a && this.researched(this.researchOwner(e), a.research) ? a : null;
  },
  // Energy in ability units (the meter for Amplifier, 0–100).
  // Amplifier keeps its own meter (+0xa1); everything else uses the unit energy (+0x5c).
  energyKey(e) {
    return ABILITIES[e.type]?.meter ? 'meter' : 'energy';
  },
  energy(e) {
    return (e[this.energyKey(e)] ?? 0) / FIXED;
  },
  // Automatic special ability (every owner; Advanced Options flag 0x100000, on from creation):
  // 0x4dc1d0 runs it at 5 Hz — the Heavy Tank's Invulnerability once hit since the last slow
  // tick (0x4e9240's 0x20000 gate), the others through their own routines' conditions.
  autoAbility(u) {
    if (u.type === 30) return this.autoIncinerator(u);
    if (!this.ability(u)) return;
    const owner = u.owner;
    // 0x4e9920 / 0x4e86b0 / 0x4eb120 need a full meter, then issue orders 0x56 / 0x55 / 0x58.
    if ([3, 9, 29].includes(u.type) && (!this.castingState(u) || this.energy(u) < this.energyMax(u))) return;
    if (u.type === 3) {
      const t = u.autoTarget;
      if (this.type(t).kind === 0 && !this.unitLimitReached(owner, this.type(t).faction))
        this.autoSpecialOrder(u, 'dominate', t);
    } else if (u.type === 27) this.nova(u.id, owner);
    else if (u.type === 9) {
      const at = this.incendiaryCell(u);
      if (at) this.autoSpecialOrder(u, 'incendiary', at);
    }
    else if (u.type === 29) {
      const at = this.radioactiveCell(u);
      if (at) this.autoSpecialOrder(u, 'radioactiveCloud', at);
    }
    this.activate(u, true);
  },
  // The targeted auto abilities (0x4e9920, 0x4e86b0, 0x4eb120, 0x4ec700) need state +0x45 1 (idle,
  // Stop, Hold, Move, attack-move), 0x1f (Patrol) or 0x49 / 0x4a (between Harass legs), and
  // pathStatus +0x59 ≠ 3 (not in transit). An attack order on a target (state 2), Escort,
  // Explore, Retreat and the work orders never cast; a helper (order 6) keeps the state of the
  // order it interrupted.
  castingState(e) {
    if (e.pathStatus === 3) return false;
    const o = this.helping(e) ? e.order.resume : e.order;
    if (o?.kind === 'harass') return ['engage', 'recover'].includes(o.phase);
    return !o || ['move', 'attackMove', 'hold', 'patrol'].includes(o.kind);
  },
  energyMax(e) {
    return ABILITIES[e.type]?.meter ? 100 : (this.type(e).ability?.max ?? 0);
  },
  // A manual click (handleCommandButton 0x44db60) needs only floor(max / manualDivisor) charge —
  // see ABILITIES above; most abilities default to a full meter like automatic casting
  // (0x4dc1d0's own per-type routines, e.g. 0x4e7f90 / 0x4e9240) always requires.
  activate(e, auto = false) {
    const a = this.ability(e);
    // 0x407860 refuses a hologram the toggle (order 0x1c).
    if (!a || a.targeted || e.active || e.hologram) return false;
    const divisor = auto ? 1 : (a.manualDivisor ?? 1);
    if (Math.floor(this.energy(e)) < Math.floor(this.energyMax(e) / divisor)) return false;
    e.active = true;
    this.sound((auto && ON_SOUND[e.type]) || 72, e);
    return true;
  },
  deactivate(e, sound = OFF_SOUND[e.type] ?? 73) {
    if (!e.active) return;
    e.active = false;
    this.sound(sound, e);
  },
  // Automatic Nitro (0x4e7f90), with Stealth's floor(max / 16): on while retreating in transit
  // (state 0x19, +0x59 3), or once hit since the last slow tick (0x20000) while exploring (order
  // 0x17), planting a Time Bomb (0x1d) or harassing (0x19). Out of transit, an automatic one
  // (flag 0x400000) switches off when idle (order 1), retreating (0x10) or harassing.
  autoNitro(e) {
    if (!this.ability(e)) return;
    const kind = e.order?.kind;
    if (e.active) {
      if (e.autoOn && e.pathStatus !== 3 && [undefined, 'retreat', 'harass'].includes(kind)) {
        e.autoOn = false;
        this.deactivate(e);
      }
      return;
    }
    e.autoOn = false;
    if (Math.floor(this.energy(e)) * 16 < (this.energyMax(e) & 0xfff0)) return;
    if (!(kind === 'retreat' && e.pathStatus === 3) &&
        !(e.underFire && ['explore', 'plantBomb', 'harass'].includes(kind))) return;
    e.active = e.autoOn = true;
    this.sound(72, e);
  },
  // Automatic Stealth (0x4e9540): a Fighter hit since the last slow tick (0x20000) with
  // floor(max / 16) whole units (whole · 16 ≥ max & 0xfff0, not a full meter) cloaks while exploring (order 0x17), retreating in transit (state 0x19, +0x59 3) or
  // withdrawing from a Harass leg (state 0x2a). It drops its target (+0x6d), holds fire and
  // plays CONST 0x470. Only an automatic cloak (flag 0x400000) switches itself off, once no enemy
  // it could attack stands on its sight disc (0x4fc1c0); a manual one stays on.
  autoStealth(e) {
    if (!this.ability(e)) return;
    if (e.active) {
      if (e.autoOn && !this.enemyInSight(e)) {
        e.autoOn = false;
        this.deactivate(e);
        this.holdFire(e);
      }
      return;
    }
    e.autoOn = false;
    const o = e.order;
    if (Math.floor(this.energy(e)) * 16 < (this.energyMax(e) & 0xfff0) || !e.underFire) return;
    if (o?.kind !== 'explore' && !(o?.kind === 'retreat' && e.pathStatus === 3) &&
        !(o?.kind === 'harass' && o.phase === 'withdraw')) return;
    e.active = e.autoOn = true;
    e.autoTarget = null;
    this.holdFire(e);
    this.sound(76, e);
  },
  // Cloaking and uncloaking set both weapon cooldowns to payload byte 0x269 (0x4e9540, 0x4da650,
  // 0x4de950, 0x4e9480).
  holdFire(e) {
    e.cooldowns[0] = e.cooldowns[1] = byte(this.type(e), 0x269);
  },
  // 0x4fc1c0: an enemy the unit could attack in a cell of its sight disc, air then ground.
  // ponytail: eligible() stands in for its target masks and 0x4d9880's Abominable/Raider rule.
  enemyInSight(e) {
    const g = this.slots(),
      w = this.map.width,
      h = this.map.height,
      at = this.cellOf(e);
    return this.discOffsets(this.sight(e)).some(([dx, dy]) => {
      const x = at.x + dx,
        y = at.y + dy;
      return x > 0 && y > 0 && x < w - 1 && y < h - 1 &&
        [g[w * h + y * w + x], g[y * w + x]].some(id => id && this.eligible(e, this.byId(id)));
    });
  },
  // 5 Hz: recharge by payload 0x234 · maintenance% (or the Amplifier meter by payload 0x265),
  // drain the active ability; it switches off when the meter runs out.
  chargeAbility(e) {
    const a = this.ability(e);
    if (!a) return;
    const t = this.type(e),
      maint = BUILDINGS.has(e.type) ? 100 : (e.maint ?? 100);
    if (e.active) {
      if (a.moving && !e.path?.length) return;
      // 0x4db5e0 recharges Napalm before 0x4ea590 drains it, even while active.
      if (e.type === 5 && !this.locked(e)) e.energy = Math.min(
        this.energyMax(e) * FIXED, (e.energy ?? 0) + Math.floor((maint * t.ability.recharge) / 100));
      const drain = u32(t, a.drain);
      if ((e[this.energyKey(e)] ?? 0) < drain) {
        e[this.energyKey(e)] = 0;
        if (e.type === 5) e.active = false; // 0x4ea590 expires silently.
        else this.deactivate(e);
        if (e.type === 10) this.holdFire(e); // 0x4e9480
      } else e[this.energyKey(e)] -= drain;
      return;
    }
    if (this.locked(e)) return;
    const rate = a.meter ? u32(t, 0x265) : t.ability.recharge;
    e[this.energyKey(e)] = Math.min(
      this.energyMax(e) * FIXED,
      (e[this.energyKey(e)] ?? 0) + Math.floor((maint * rate) / 100),
    );
  },
  // Nitro adds payload byte 0x265 to the MOVE speed index (0x4c7930, at most 15).
  abilitySpeed(e) {
    return e.type === 2 && e.active ? byte(this.type(e), 0x265) : 0;
  },
  // Fast Repetition: fire delay · payload byte 0x265 / 16 (0x4da650).
  abilityDelay(e, delay) {
    return e.type === 4 && e.active ? (delay * byte(this.type(e), 0x265)) >> 4 : delay;
  },
  // Quad Damage (projectile 140) and Amplifier (169) multiply by their research value / 256.
  abilityDamage(e, projectile) {
    if (!e.active) return 1;
    if (projectile === 140) return this.researchInfo.get(115).value / 256;
    if (projectile === 169) return this.researchInfo.get(118).value / 256;
    return 1;
  },
  // Invulnerable Heavy Tanks take no damage (0x415270); stealthed Fighters are hidden from
  // other players (0x4fc1c0).
  invulnerable(e) {
    return e.type === 7 && !!e.active;
  },
  // Domination (0x4e9920 / 0x4e9d80): a Dominator with Domination researched and a full meter
  // takes control of a unit in range (refused at the unit limit, 0x4dcd70) through link effect
  // 0x59 (0x5a over an aircraft), which attaches at once (0x4f0af0) and holds it until either
  // player is eliminated (case 0x88, 0x4f0c60): loss of the original owner makes control
  // permanent; loss of the controller returns the unit. The link's payload 0x16d (150) is
  // stored at attach but never counted down, only zeroed. A hologram is destroyed instead, an
  // Abominable changes hands for good without a link, and a camouflaged Raider loses its
  // disguise (0x4ec0a0) — only that when it is already linked.
  // The command (0x27) walks the Dominator into range; special-orders.mjs runs the action.
  dominate(dominatorId, targetId, owner = this.player, queued = false) {
    const d = this.entity(dominatorId),
      u = this.entity(targetId);
    if (!d || d.owner !== owner || d.type !== 3 || d.hologram || !this.researched(this.researchOwner(d), 37))
      return 'Select a Dominator with Domination.';
    if (this.energy(d) < this.energyMax(d)) return 'Domination is not charged.';
    // handleCommandButton 0x44db60 case 0x34: STRING 440, 414, 411, 412, 413.
    if (!u || u.type === 62 || (u.type > 53 && u.type < 62)) return 'Invalid target';
    if (u.hologram && this.isFriend(owner, u)) return "Can't dominate holograms";
    if (this.type(u).kind !== 0) return 'Only vehicles can be dominated';
    if (u.owner === owner) return 'Only vehicles of other players can be dominated';
    if (u.dominatedBy !== undefined && (!this.camouflaged(u) || this.isFriend(owner, u)))
      return "Can't dominate vehicles already dominated";
    this.issue([d.id], 'dominate', u, owner, false, queued);
    return true;
  },
  camouflaged(u) {
    return u.type === 51 || (u.type === 26 && !!u.active);
  },
  applyDomination(d, u) {
    const owner = d.owner;
    if (u.hologram) {
      this.setEntityHp(u, 0);
      this.spawnDeathEffects(u);
      this.onDeath(u);
      this.refreshObstacles();
    } else if (this.camouflaged(u) && u.dominatedBy !== undefined) this.deactivate(u);
    else if (u.type === 50) {
      // changeEntityController with no original owner: the research owner follows.
      this.aiTransfer(u, owner);
      this.controllerChanged(u);
    } else if (u.dominatedBy === undefined) {
      // 0x4d53d0 found no slot for the link effect: no control, no charge.
      if (!this.effectSlotAvailable()) return this.sound(61, d);
      u.dominatedBy = owner;
      u.originalOwner = u.owner;
      // The link effect (0x59, 0x5a over an aircraft) loops on the unit from now on (view.mjs).
      u.linkStart = this.tickCount;
      this.aiTransfer(u, owner);
      this.controllerChanged(u);
      if (this.camouflaged(u)) this.deactivate(u);
    }
    d.energy -= this.energyMax(d) * FIXED;
    // CONST 0x44c at the Dominator.
    this.sound(61, d);
  },
  releaseDomination(u) {
    if (u.dominatedBy === undefined) return;
    if (!this.players[u.dominatedBy]?.defeated && !this.players[u.originalOwner]?.defeated) return;
    // 0x402730 writes the controller to +0x44 before detaching if the
    // original owner is defeated. 0x4f0c60 then returns control to +0x44.
    const owner = this.players[u.originalOwner]?.defeated ? u.owner : u.originalOwner;
    const changed = owner !== u.owner;
    if (changed) this.aiTransfer(u, owner);
    delete u.dominatedBy;
    delete u.originalOwner;
    delete u.linkStart;
    if (changed) this.controllerChanged(u);
  },
  // 0x4dcd70 clears queued commands, resets the retreat point and requests
  // Stop. A loading/takeoff transition keeps control until command flag 8 returns.
  controllerChanged(u) {
    u.retreatPoint = { ...this.cellOf(u) };
    if (u.options) u.options.point = null;
    u.pending = [];
    this.issue([u.id], 'stop', null, u.owner);
    u.autoTarget = null;
    this.syncTargeting(u);
    if (u.watch) u.autoTarget = this.listTarget(u);
    const cell = this.occupiedCell(u);
    for (const watcher of this.watchers ?? [])
      if (watcher !== u && this.covers(watcher, cell.x, cell.y))
        watcher.autoTarget = this.listTarget(watcher);
  },
  // Time Bomb (Explorer, research 31): a separate charge (0x4e8260) of payload byte 0x272 bombs
  // ×100, recharged by payload 0x26e · maintenance% per tick. A planted bomb (type 63) detonates
  // after its fuse (payload 0x26c) into 0x4e: payload 0x26a damage to everything in the 3×3 cells.
  bombCharge(e) {
    return (e.bombCharge ?? 0) / FIXED;
  },
  chargeBombs(e) {
    if (e.type !== 2 || this.locked(e) || !this.researched(e.owner, 31)) return;
    const t = this.type(e),
      cap = byte(t, 0x272) * 100 * FIXED;
    e.bombCharge = Math.min(cap, (e.bombCharge ?? 0) + Math.floor(((e.maint ?? 100) * u32(t, 0x26e)) / 100));
  },
  plantBomb(explorerId, at, owner = this.player) {
    const e = this.entity(explorerId);
    if (!e || e.owner !== owner || e.type !== 2 || e.hologram || !this.researched(owner, 31))
      return 'Select an Explorer with Time Bomb.';
    if (this.bombCharge(e) < 100) return 'No Time Bomb ready.';
    e.order = { kind: 'plantBomb', x: Math.round(at.x), y: Math.round(at.y),
      targetId: at.id ?? null, origin: this.occupiedCell(e), phase: 'approach' };
    this.pathTo(e, e.order);
    return true;
  },
  // 0x41b250: creation happens as the Explorer vacates the exact planting cell.
  placeTimeBomb(e, cell) {
    this.unitCells.delete(cell.y * this.map.width + cell.x);
    const t = this.type(e), bomb = this.add(63, e.owner, cell.x, cell.y);
    bomb.fuse = byte(t, 0x26c) | (byte(t, 0x26d) << 8);
    bomb.blast = byte(t, 0x26a) | (byte(t, 0x26b) << 8);
    e.bombCharge -= 100 * FIXED;
    this.refreshObstacles();
  },
  // 5 Hz: planted bombs count down. Planting is part of the movement decision.
  bombTick(e) {
    if (e.type === 63 && e.fuse !== undefined && --e.fuse <= 0) {
      const hit = new Set();
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++)
          for (const v of this.entities)
            if (v !== e && !hit.has(v) && v.hp > 0 && !v.carriedBy && !this.airborne(v) && this.cells(v.type, v.x, v.y).some(c => c.x === Math.round(e.x) + dx && c.y === Math.round(e.y) + dy)) {
              hit.add(v);
              this.applyDamage(v, e.blast, e.owner);
            }
      this.spawnEffect(118, e.x, e.y);
      this.setEntityHp(e, 0);
      e.sold = true;
      this.aiRemoved(e);
    }
  },
  // Order 0x1e visits the four cells of a 2x2 square, using the original
  // x/y tables at 0x55b8c0/0x55b8d0. Payment and work run at 5 Hz.
  layMine(builderId, at, owner = this.player, queued = false) {
    const e = this.entity(builderId);
    if (!e || e.owner !== owner || e.type !== 0 || !this.researched(owner, 28))
      return 'Select a Builder with Land Mine.';
    this.issue([e.id], 'layMine', at, owner, false, queued);
    return true;
  },
  // Native 0x436740 types 0x4f / 0xcd: the cells under the Land Mine (2x2 from the cursor) or
  // Freeze Device (cross around it) cursor, each { x, y, ok }. Unexplored or off-map cells refuse
  // the whole site, as does a blocked Freeze centre; otherwise one usable cell is enough. In
  // sight, a mine cell must be empty or hold an `ignore`d (selected) unit; a device cell only
  // must not hold a building. Under fog only terrain and buildings count.
  mineSiteCells(freeze, x, y, owner = this.player, ignore = []) {
    const fog = this.fog && owner === this.player,
      cells = [];
    let ok = true;
    for (const [dx, dy] of freeze ? [[0, -1], [-1, 0], [0, 0], [1, 0], [0, 1]] : [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const cx = x + dx,
        cy = y + dy,
        centre = freeze && !dx && !dy;
      if (!this.inMap(cx, cy)) {
        cells.push({ x: cx, y: cy, ok: (ok = false) });
        continue;
      }
      const k = cy * this.map.width + cx,
        rough = this.rough(cx, cy),
        excluded = !!this.constructionExclusions[k],
        occupant = this.entityAt(cx, cy),
        id = occupant?.id ?? 0;
      let good;
      if (fog && !this.explored[k]) good = ok = false;
      else if (fog && !this.visible[k]) {
        good = !rough && !this.obstacles[k] && !excluded;
        if (centre && (rough || this.obstacles[k])) good = ok = false;
      } else if (freeze) {
        good = !rough && !excluded && !(occupant && this.type(occupant).kind === 1);
        if (centre && ((id && !ignore.includes(id)) || rough)) good = ok = false;
      } else
        good = id && ignore.includes(id) ? !excluded : !id && !this.unitCells?.has(k) && !rough && !excluded;
      cells.push({ x: cx, y: cy, ok: !!good });
    }
    return { cells, ok: ok && cells.some(c => c.ok) };
  },
  mineDuration(e) {
    const steps = byte(this.type(e), 0x267) | (byte(this.type(e), 0x268) << 8);
    // Unlike movement upgrades, 0x4e5bf0 and cleanup use the current owner.
    return this.researched(e.owner, 27)
      ? ((steps * this.researchInfo.get(27).value) >> 4) & 0xffff : steps;
  },
  // 0x41c640. Actual occupants decide placement; reservations do not. An
  // unoccupied mined cell is approached, then skipped once the Builder occupies it.
  mineOrderDecision(e) {
    if (this.mineCount(e.owner) >= 100) return ORDER_END;
    const o = e.order;
    let index = o.index ?? 0, x, y;
    for (; index < 4; index++) {
      x = o.x + (index & 1);
      y = o.y + (index >> 1);
      if (!this.inMap(x, y)) continue;
      const k = y * this.map.width + x, occupant = this.entityAt(x, y)?.id ?? 0,
        excluded = this.constructionExclusions[k],
        mined = this.minedCell(x, y);
      if ((occupant === e.id && !excluded && !mined) ||
          (!occupant && !excluded && !this.rough(x, y))) break;
    }
    if (index === 4) return ORDER_END;
    o.index = index;
    this.updateMoveGoal(e, { x, y });
    const cell = this.cellOf(e);
    return cell.x === x && cell.y === y ? ORDER_ACTION : ORDER_MOVE;
  },
  // 0x40c550 state 0x31 refunds a partially paid mine, except on death.
  cleanupMineOrder(e, dying = false) {
    const o = e.order;
    if (o?.kind !== 'layMine' || !o.progress || dying || o.progress >= this.mineDuration(e)) return;
    this.earn(e.owner, byte(this.type(e), 0x265) | (byte(this.type(e), 0x266) << 8), 1);
    o.progress = 0;
  },
  mineTick(e) {
    const o = e.order,
      t = this.type(e), at = this.occupiedCell(e);
    if (e.paralysis || e.pathStatus === 3 || e.goal?.x !== at.x || e.goal?.y !== at.y) return;
    const p = this.players[e.owner],
      cost = byte(t, 0x265) | (byte(t, 0x266) << 8);
    if (o.progress === 0) {
      if (this.minedCell(at.x, at.y)) return;
      if (p.credits < cost) {
        if (e.owner === this.player) { this.notify('Insufficient credits', 0x3a0); }
        this.stopOrder(e);
        return;
      }
      this.spend(p.id, cost, 1);
    }
    o.progress = (o.progress + 1) & 0xffff;
    if (o.progress !== this.mineDuration(e)) return;
    o.index = ((o.index ?? 0) + 1) & 0xffff;
    o.progress = 0;
    this.spawnMine({ owner: e.owner, x: at.x, y: at.y, damage: byte(t, 0x269) | (byte(t, 0x26a) << 8) });
  },
  // Each player may own at most 100 mines (player record +0xdcb2).
  mineCount(owner) {
    return (this.mines ?? []).filter(m => m.owner === owner).length;
  },
  minedCell(x, y) {
    return !!this.mines?.some(m => !m.cellCleared && m.x === x && m.y === y);
  },
  // 0x4d53d0 cases 0x4f/0xcd set the same occupancy bit and clear reveal.
  // Freeze Devices always use research 29's radar radius, without its gate.
  spawnMine(m) {
    const t = this.types.get(m.freeze ? 205 : 79);
    for (const other of this.mines ?? []) if (other.x === m.x && other.y === m.y) delete other.revealed;
    m.radar = m.freeze ? this.researchInfo.get(29).value & 255 : 0;
    m.timer = this.random(t.projectile.effectDelay) + 1;
    (this.mines ??= []).push(m);
    if (m.x && m.y && t.projectile.sound !== -1) {
      // The native spawn draws even when the sound has only one variant.
      const variant = this.random(t.projectile.soundVariants);
      this.sound(t.projectile.sound + variant, m);
    }
    return m;
  },
  mineCellRevealed(x, y) {
    return !!this.mines?.some(m => m.revealed && m.x === x && m.y === y);
  },
  // Mine presence/revelation are cell bits, shared by overlapping effects.
  // Clearing the bits does not itself remove the other effects at that cell.
  clearMineCell(x, y) {
    for (const m of this.mines ?? []) if (m.x === x && m.y === y) {
      m.cellCleared = true;
      delete m.revealed;
    }
  },
  // 15 Hz cases 0x87/0x9f (0x402730): a finished blink (hold bit) returns to idle and
  // reloads the timer from payload 0x169; then the trigger runs, then the animation advances.
  checkMines() {
    for (let i = (this.mines?.length ?? 0) - 1; i >= 0; i--) {
      const m = this.mines[i];
      if (m.hold) {
        delete m.blink;
        delete m.hold;
        m.timer = this.types.get(m.freeze ? 205 : 79).projectile.effectDelay;
      }
      if (!(m.freeze ? this.triggerFreezeDevice(m) : this.triggerLandMine(m))) this.mines.splice(i, 1);
      else if (m.blink !== undefined) {
        const t = this.types.get(m.freeze ? 205 : 79);
        if (t.animFrames[t.animStart[1] + m.blink + 1] === 253) m.hold = true;
        else m.blink++;
      }
    }
  },
  // 5 Hz cases 0x87/0x9f (0x401000): the countdown starts a blink (animation 1 or 3) at zero.
  mineBlinkTick() {
    for (const m of this.mines ?? []) if (m.timer > 0 && --m.timer === 0) m.blink = 0;
  },
  // The per-player count at 0x78566 (0x4f3830 / 0x4f3e40): the viewer's own and mutual allies'
  // sight, plus players any of them monitors (0x439930 / 0x439a70).
  sightShared(owner, viewer) {
    return owner < 8 && (this.relation(owner, viewer) === 2 || this.players.some(a =>
      this.relation(a.id, viewer) === 2 && a.monitoring?.[owner] > this.tickCount));
  },
  // 0x4f24e0, before units at 15 Hz. Unlike Freeze Devices, any moving
  // phase can trigger a land mine. Impact (0x4151b0) hits its one actual
  // ground occupant; revelation also detonates an empty or allied cell.
  triggerLandMine(m) {
    m.radar = this.researched(this.researchOwner(m), 29) ? this.researchInfo.get(29).value & 255 : 0;
    const u = this.entityAt(m.x, m.y), allied = u && this.alliedEntities(m, u),
      harmless = allied && this.type(u).kind === 1;
    if (!harmless && !(u && !allied) && !this.mineCellRevealed(m.x, m.y)) return true;
    if (m.radar) this.leaveMineSight(m);
    this.clearMineCell(m.x, m.y);
    if (!harmless) {
      const t = this.types.get(79);
      this.spawnEffect(u ? t.projectile.impact : t.projectile.trail, m.x, m.y);
      if (u && !(u.type >= 54 && u.type <= 62)) this.applyDamage(u, m.damage, m.owner, null, 79);
    }
    return false;
  },
  // Animation and frame index the viewer sees: shared sight plays idle 0 / blink 1, anyone
  // else blank 2 / blink 3 (0x4d53d0, 0x401000). Under fog only relation 2 still draws (0x4d8ef0).
  mineFrame(m, viewer) {
    const shared = this.sightShared(m.owner, viewer);
    if (!shared && m.blink === undefined) return null;
    if (this.relation(m.owner, viewer) !== 2 && this.fog && !this.visible[m.y * this.map.width + m.x]) return null;
    return m.blink === undefined ? { anim: 0, idx: 0 } : { anim: shared ? 1 : 3, idx: m.blink };
  },
  // Teleport (Twister, research 111; 0x4e7350 / 0x4e7150): costs payload 0x268 energy, moves
  // the Twister and its cargo, with effect 0x90 at both ends.
  teleport(twisterId, at, owner = this.player) {
    const e = this.entity(twisterId);
    if (!e || e.owner !== owner || e.type !== 32 || e.hologram || !this.researched(owner, 111))
      return 'Select a Twister with Teleport.';
    const cost = u32(this.type(e), 0x268);
    if (this.energy(e) < cost) return 'Teleport is not charged.';
    e.energy -= cost * FIXED;
    // 0x4e7150: passengers carrying a Flag set it down first.
    for (const id of e.passengers ?? []) {
      const b = this.byId(this.byId(id)?.carrying);
      if (b?.type === 62) this.dropCarried(b, true);
    }
    this.spawnEffect(0x90, e.x, e.y);
    // 0x4e7150 removes the source first; 0x4dfc40 then uses 0x4fc800's
    // clockwise ring search, without the old arbitrary eight-cell radius.
    e.carriedBy = -1;
    this.syncUnitCells(e);
    this.syncTargeting(e);
    this.restoreUnit(e, Math.round(at.x), Math.round(at.y));
    e.teleportTicks = byte(this.type(e), 0x26c);
    e.ordersEnabled = false;
    this.spawnEffect(0x90, e.x, e.y);
    this.refreshUnitCells();
    return true;
  },
  // Camouflage (Raider, research 108): other players see an Abominable and their units ignore it;
  // attacking or being attacked ends it.
  disguised(e, viewer) {
    return e.type === 26 && !!e.active && e.owner !== viewer;
  },
  // Nova (Electro, research 113; 0x4eb8c0): costs payload 0x269 energy and sends a wave (32 rays,
  // types 0xbe–0xc0) that hits the ring cells of NOVA_RINGS around the Electro for multiplier ×
  // payload 0x265 attack, one ring per 48 px of travel (0x4127b0).
  nova(electroId, owner = this.player) {
    const e = this.entity(electroId);
    if (!e || e.owner !== owner || e.type !== 27 || e.hologram || !this.researched(owner, 113))
      return 'Select an Electro with Nova.';
    const t = this.type(e),
      cost = byte(t, 0x269) | (byte(t, 0x26a) << 8);
    if (this.energy(e) < cost) return 'Nova is not charged.';
    e.energy -= cost * FIXED;
    const step = Math.ceil(48 / (this.types.get(0xbe).projectile.speed / 2));
    (this.novas ??= []).push({
      owner,
      x: Math.round(e.x),
      y: Math.round(e.y),
      attack: byte(t, 0x265) | (byte(t, 0x266) << 8),
      ring: 0,
      next: this.tickCount + step,
      step,
    });
    this.spawnEffect(0xbe, e.x, e.y);
    this.sound(65, e);
    return true;
  },
  novaTick() {
    if (!this.novas?.length) return;
    this.novas = this.novas.filter(n => {
      if (this.tickCount < n.next) return true;
      const mask = NOVA_RINGS[n.ring];
      for (const v of this.entities) {
        if (v.hp <= 0 || v.carriedBy || (v.owner === n.owner && v.owner < 8)) continue;
        const dx = Math.round(v.x) - n.x + 5,
          dy = Math.round(v.y) - n.y + 5;
        const mul = dx >= 0 && dx < 11 && dy >= 0 && dy < 11 ? Number(mask[dy * 11 + dx]) : 0;
        if (mul) this.applyDamage(v, mul * n.attack, n.owner);
      }
      n.next += n.step;
      return ++n.ring < NOVA_RINGS.length;
    });
  },
  hidden(e, viewer) {
    // 0x4edfc0 removes admitted visitors from the map until 0x4ee8f0 restores them.
    return (!!e.repairFacility && e.carriedBy === e.repairFacility) ||
      (e.type === 10 && !!e.active && e.owner !== viewer);
  },
};
