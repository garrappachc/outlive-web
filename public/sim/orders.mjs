// Building actions (Demolish, Self-Repair, Recycle Facility service) and the extra unit orders
// (Scatter, Retreat, Escort, Harass, Explore). Rates follow repair 0x4e20d0: maxHP / build ticks
// per 5 Hz tick, credits in proportion to the HP.
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS, BUILD_LIST, GATHERERS, clamp } from './rules.mjs';

export const RECYCLE_FACILITY = 45;
// createEntity 0x4d1870 turns the automatic special ability on (flag 0x100000) for every
// entity; factories pass their own flag to the units they make (0x4e0900).
// Help range (+0x75) set by createEntity 0x4d1870: 100%, the Vampire 150%, none for Builders,
// Gatherers, Morphers and Marauders (they also get the Advanced Options bar disabled, 0x439cb0).
export const NO_HELP = new Set([0, 1, 25, 31]);
const VAMPIRE = 11,
  helpDefault = type => (NO_HELP.has(type) ? 0 : type === VAMPIRE ? 150 : 100);

export const orders = {
  // 0x4d2d60: buildings start with a coordinate rally at their clamped exit.
  defaultRally(b) {
    const t = this.type(b);
    return { x: clamp(Math.round(b.x) + t.spawnX, 1, this.map.width - 2),
      y: clamp(Math.round(b.y) + t.spawnY, 1, this.map.height - 2), routeFlags: 255 };
  },
  // 0x4e0900/0x48ae30/0x4ef400 append command 0x83; 0x4ee8f0 prepends it.
  // Keep the packed route reference until dispatch, including its generation.
  queueRally(u, b, prepend = false) {
    const rally = b.rally ?? this.defaultRally(b),
      command = { kind: 'attackMove', x: rally.x, y: rally.y,
        routeFlags: rally.routeFlags ?? 255, waitForIdle: true };
    if (prepend) (u.pending ??= []).unshift(command);
    else (u.pending ??= []).push(command);
  },
  // Demolish: the building loses HP at the repair rate and returns its cost in proportion.
  demolish(id, owner = this.player) {
    const b = this.entity(id);
    if (!b || b.owner !== owner || !BUILDINGS.has(b.type)) return 'Select a building.';
    b.buildFixed = 0;
    b.demolishing = true;
    return true;
  },
  // Self-Repair (robot buildings, 0x4db5e0 → 0x4e20d0 on itself).
  toggleSelfRepair(id, owner = this.player) {
    const b = this.entity(id);
    if (!b || b.owner !== owner || !BUILDINGS.has(b.type) || this.type(b).faction !== 1) return;
    b.selfRepair = !b.selfRepair;
  },
  // 5 Hz building upkeep for the actions above.
  serviceBuilding(b, p) {
    if (b.demolishing) {
      if (b.workerDemolition && this.type(b).faction === 0) return;
      if (!b.paralysis) this.demolishBuildingStep(b, p);
      return;
    }
    if (b.type === RECYCLE_FACILITY) this.serviceVisitors(b, p);
  },
  // Credits for lost HP, keeping the fraction for the next tick.
  refund(e, p, loss) {
    const total = (e.refundCarry ?? 0) + (this.type(e).cost * loss) / e.maxHp,
      whole = Math.floor(total);
    this.earn(p.id, whole, 1);
    e.refundCarry = total - whole;
  },
  // 0x4e20d0: an eighth of the construction rate, scaled by the grid ratio (64–256), with an
  // 8-bit HP fraction. Pays the difference of cumulative HP prices and stalls without funds.
  // At full HP it clears its own flag 0x2000000, so Self-Repair switches itself off.
  selfRepairTick(b, p) {
    if (b.hp >= b.maxHp) {
      b.selfRepair = false;
      return;
    }
    const t = this.type(b),
      step = Math.trunc((b.maxHp * Math.min(256, b.power ?? 256)) / (this.buildTicks(b) << 3)),
      fixed = (b.repairCarry ?? 0) + step,
      hp = Math.min(b.maxHp, b.hp + (fixed >> 8)),
      cost = Math.trunc((t.cost * hp) / b.maxHp) - Math.trunc((t.cost * b.hp) / b.maxHp);
    if (cost > p.credits) return;
    b.repairCarry = fixed & 0xff;
    b.hp = hp;
    this.spend(p.id, cost, 1);
  },
  // Units sent to a Recycle Facility are repaired (robots) or recycled for credits.
  sendToFacility(unitIds, facilityId, kind, owner = this.player) {
    const f = this.entity(facilityId);
    if (!f || f.owner !== owner || f.type !== RECYCLE_FACILITY) return 'Select a Recycle Facility.';
    let n = 0, refusal = 'Choose a unit.';
    for (const id of unitIds) {
      const u = this.entity(id);
      if (!u || u.owner !== owner || BUILDINGS.has(u.type)) continue;
      // 0x447500 HOT 0x7d / 0x7e: STRING 381 / 382.
      if (u.hologram) {
        refusal = kind === 'repairUnit' ? "Can't repair holograms" : "Can't recycle holograms";
        continue;
      }
      // Native order 0x47 (0x407860): only damaged, non-hologram robot units,
      // not already on a repair order; the facility has six occupied service slots.
      if (kind === 'repairUnit' && (this.type(u).faction !== 1 ||
        u.hp >= u.maxHp || u.order?.kind === 'repairUnit' ||
        (f.repairSlots?.length ?? 0) >= 6)) continue;
      this.cleanupOrder(u);
      u.order = { kind, targetId: f.id, x: f.x, y: f.y };
      this.pathTo(u, f);
      n++;
    }
    return n ? true : refusal;
  },
  // 0x4edeb0 / 0x4edfc0 run at 15 Hz, after movement reaches an entrance.
  facilityArrival(u) {
    if (!['repairUnit', 'recycle'].includes(u.order?.kind)) return false;
    const f = this.entity(u.order.targetId);
    if (!f || !this.workCell(u, f.type, f.x, f.y, [2, 3, 4], true)?.arrived) return false;
    if (u.order.kind === 'recycle') {
      const ore = Math.trunc(Math.imul(u.hp, 40 * this.type(u).cost) / u.maxHp);
      if (f.stock + ore > this.type(f).oreCapacity) return true;
      f.stock += ore;
      if (u.type === 32 && u.passengers?.length) this.ejectPassengers(u);
      this.countStat(6, u);
      this.setEntityHp(u, 0);
      u.sold = true;
      this.aiRemoved(u);
      u.order = null;
      this.syncUnitCells(u);
      this.syncTargeting(u);
    } else if (u.hp < u.maxHp && (f.repairSlots?.length ?? 0) < 6) {
      (f.repairSlots ??= []).push(u.id);
      u.repairFacility = f.id;
      u.carriedBy = f.id;
      u.ordersEnabled = false;
      u.order = null;
      u.path = [];
      u.x = f.x;
      u.y = f.y;
      this.syncUnitCells(u);
      this.syncTargeting(u);
      const p = this.players[u.owner];
      p.repairsStarted = (p.repairsStarted ?? 0) + 1;
    }
    return true;
  },
  // 0x4ee8f0 calls 0x4dfc40 even for ground exits. A restored aircraft takes
  // off before consuming the facility's queued rally command.
  // Order 0x48 (0x407860 / 0x4ee8f0, repair HOT 392–397): the slot's unit leaves unrepaired.
  cancelRepair(facilityId, slot, owner = this.player) {
    const f = this.entity(facilityId), id = f?.repairSlots?.[slot];
    if (f?.owner === owner && f.type === RECYCLE_FACILITY && id !== undefined) this.releaseRepair(f, id);
  },
  releaseRepair(f, id) {
    const u = this.byId(id), t = this.type(f),
      x = Math.round(f.x) + t.spawnX, y = Math.round(f.y) + t.spawnY;
    f.repairSlots.splice(f.repairSlots.indexOf(id), 1);
    if (!u || u.hp <= 0) return;
    const exit = this.airborne(u) ? this.aircraftExit(u, x, y) : { x, y };
    delete u.repairFacility;
    this.restoreUnit(u, exit.x, exit.y);
    if (this.airborne(u)) { u.alt = 48; u.takingOff = true; u.ordersEnabled = false; }
    this.queueRally(u, f, true);
  },
  // 0x4ee180: refinery stock and all six repair slots share building efficiency.
  // Repair HP keeps an 8-bit fraction; payment is the difference between the
  // cumulative prices at the old and new HP, so rounding cannot make repairs free.
  serviceVisitors(f, p) {
    const efficiency = this.efficiency(f);
    if (f.stock >= 40) {
      const total = Math.min(f.stock, (f.refineCarry ?? 0) + ((this.type(f).oreRate * efficiency) >> 8)),
        credits = Math.floor(total / 40);
      f.stock -= credits * 40;
      f.refineCarry = total % 40;
      this.earn(p.id, credits, 0);
      this.creditIn(f.owner, credits);
    }
    for (const id of [...(f.repairSlots ?? [])]) {
      const u = this.entity(id);
      if (!u) { f.repairSlots.splice(f.repairSlots.indexOf(id), 1); continue; }
      const faster = this.researchInfo && this.researched(f.owner, 122),
        ticks = faster ? (this.buildTicks(u) * this.researchInfo.get(122).value) >> 4 : this.buildTicks(u),
        step = Math.trunc(u.maxHp * efficiency / ticks),
        hp = Math.min(u.maxHp, u.hp + (((u.repairCarry ?? 0) + step) >> 8)),
        cheaper = this.researchInfo && this.researched(f.owner, 121),
        factor = cheaper ? this.researchInfo.get(121).value : (this.researchInfo?.get(84)?.value ?? 12),
        fullCost = (this.type(u).cost * factor) >> 4,
        cost = Math.trunc(hp * fullCost / u.maxHp) - Math.trunc(u.hp * fullCost / u.maxHp);
      if (cost > p.credits) continue;
      u.repairCarry = ((u.repairCarry ?? 0) + step) & 255;
      u.hp = hp;
      this.spend(p.id, cost, 0);
      if (u.hp === u.maxHp) {
        u.repairCarry = 0;
        this.releaseRepair(f, id);
      }
    }
  },
  // Unit orders (HOT 22–26).
  // Scatter (order 0x18, 0x40d140): each unit runs to a cell from the 0x4cb170 flood fill, the
  // one fleeing uses.
  scatter(ids, owner = this.player) {
    for (const id of ids) {
      const u = this.entity(id),
        cell = u && u.owner === owner && !BUILDINGS.has(u.type) && this.fleeCell(u);
      if (cell) this.issue([id], 'flee', cell, owner);
    }
  },
  // 0x40d140 order 0x10 resolves the stored point when the command is dispatched.
  retreat(ids, owner = this.player) {
    return this.issue(ids.filter(id => {
      const e = this.entity(id);
      return e && !BUILDINGS.has(e.type);
    }), 'retreat', null, owner);
  },
  // 0x4defc0: robot retreat queues repair if the final point lies on a ready
  // owned Recycle Facility. The final point is opposite the route's entry end.
  queueRetreatRepair(e, point) {
    if (this.type(e).faction !== 1) return;
    let end = point;
    if ((point.routeFlags ?? 255) !== 255) {
      const route = this.orderRoute(e, point);
      if (!route) return;
      end = route.points[point.routeFlags & 128 ? 0 : route.points.length - 1];
    }
    const f = this.entityAt(end.x, end.y);
    if (f?.type === 45 && f.owner === e.owner && !this.isConstructionSite(f) && !f.demolishing)
      (e.pending ??= []).unshift({ kind: 'repairUnit', id: f.id, x: f.x, y: f.y, waitForIdle: true });
  },
  // Advanced Options (0x4c05d0): the selection's averages, retreat level rounded to 5 and help
  // range to 25, the automatic ability when most have it.
  advancedOptions(ids) {
    const all = ids.map(id => this.entity(id)).filter(Boolean),
      avg = key =>
        all.reduce(
          (sum, e) => sum + (e.options?.[key] ?? (key === 'help' ? helpDefault(e.type) : 0)),
          0,
        ) / (all.length || 1),
      retreat = Math.floor(avg('retreat')) + 2,
      help = Math.floor(avg('help')) + 12;
    return {
      retreat: retreat - (retreat % 5),
      help: help - (help % 25),
      auto: all.filter(e => e.options?.auto ?? true).length * 2 > all.length,
      point: all[0]?.options?.point ?? null,
    };
  },
  // Order 0x1a (0x40d140): factories keep the options for the units they make.
  setAdvancedOptions(ids, o, owner = this.player) {
    for (const id of ids) {
      const e = this.entity(id);
      if (e?.owner === owner)
        e.options = {
          ...o,
          help: NO_HELP.has(e.type) ? 0 : o.help,
          point: o.point && { ...o.point },
        };
    }
  },
  // +0x70: help radius in cells (range · 5 / 100); none for Builders, Gatherers, Morphers, Marauders.
  helpRadius(e) {
    return NO_HELP.has(e.type)
      ? 0
      : Math.floor(((e.options?.help ?? helpDefault(e.type)) * 5) / 100);
  },
  // Order 6 retains the escort state: its chase is bounded by the leader's sight
  // at the leader's current reserved cell (0x406aa0 / 0x40b1a0).
  helpInReach(e, target) {
    const o = e.order, previous = o?.resume ?? o,
      leader = previous?.kind === 'escort' && this.entity(previous.targetId);
    if (previous?.kind === 'escort')
      return !!leader && this.inRange(this.cellOf(leader), this.cellOf(target), this.sight(leader));
    return this.inRange(e.helpOrigin ?? o?.helpOrigin ?? this.cellOf(e), this.cellOf(target),
      this.attackRange(e) + this.helpRadius(e));
  },
  // Call for help (0x406aa0): the victim's units within its sight square that are idle or on
  // attack-move (flag 0x4000), not already fighting, able to hit the attacker and in reach of it
  // — attack range (+ range research) + help radius — attack it (order 6), keeping their order
  // to return to; an idle unit walks back to where it stood.
  // 0x415270: hostility, not weapon compatibility, gates the damage reaction.
  // A mobile unit on native order 1 (idle or moving), with pathStatus 0 and no acquisition, flees, including
  // unarmed workers and aircraft. Removed/recovering/taking-off units lack flag 8.
  fleeAttack(victim, attacker) {
    if (this.type(victim).kind !== 0 || victim.pathStatus !== 0 ||
        (victim.order && !['move', 'attackMove'].includes(victim.order.kind)) || victim.hatch ||
        victim.ordersEnabled === false || victim.carriedBy || victim.teleportTicks !== undefined || victim.alt > 0)
      return;
    if (this.listTarget(victim) || !this.hostile(victim, attacker)) return;
    this.flee(victim);
  },
  // Order 6: answering a call for help, with the interrupted order to return to.
  helping(h) {
    return h.order?.kind === 'attack' && !!h.order.resume;
  },
  callForHelp(victim, attacker) {
    const r = this.sight(victim),
      at = this.occupiedCell(victim), target = this.cellOf(attacker),
      grid = this.slots(), n = this.map.width * this.map.height, candidates = [];
    // 0x406aa0 scans the sight square y-major, air before ground, through
    // actual occupancy slots. Hidden overwritten occupants cannot answer.
    for (let y = Math.max(1, at.y - r); y < Math.min(this.map.height - 1, at.y + r); y++)
      for (let x = Math.max(1, at.x - r); x < Math.min(this.map.width - 1, at.x + r); x++)
        for (const key of [n + y * this.map.width + x, y * this.map.width + x]) {
          const h = this.entity(grid[key]);
          if (h) candidates.push(h);
        }
    for (const h of candidates) {
      if (h.ordersEnabled === false || h.carriedBy || h.teleportTicks !== undefined || (this.relation(h.owner, victim.owner) !== 2 &&
        !(h.type === 50 && victim.type === 50 && h.dominatedBy === undefined)) || BUILDINGS.has(h.type)) continue;
      // Roaming and standing neutral Abominables answer too (flag 0x4000), unless fleeing
      // (state 0x1c); no Abominable answers against another (0x406aa0).
      const armedResponse = h.pathStatus === 4 && this.weapons(attacker, h).length,
        replacingHelp = this.helping(h) && armedResponse;
      if (!armedResponse && h.order && !['attackMove', 'patrol', 'escort', 'roam', 'stand'].includes(h.order.kind) &&
        !(h.order.kind === 'harass' && h.order.phase === 'recover')) continue;
      if (h.pathStatus === 1 || (h.pathStatus === 4 && !this.weapons(attacker, h).length)) continue;
      if (h.abState === 0x1c || (h.type === 50 && attacker.type === 50) || h.hatch) continue;
      if (h.type === 10 && h.active || this.disguised(h, -1)) continue;
      // 0x406aa0 tests weapon compatibility even when a retained projectile
      // source has died. The resulting help order ends during unit dispatch.
      const c = this.occupiedCell(h);
      if ((c.x === this.occupiedCell(attacker).x && c.y === this.occupiedCell(attacker).y) || !this.weapons(h, attacker).length)
        continue;
      if (h.order?.kind === 'escort') {
        const leader = this.entity(h.order.targetId);
        if (!leader || !this.inRange(this.cellOf(h), this.cellOf(leader), 4)) continue;
      }
      if (!this.helpInReach(h, attacker)) continue;
      if (h.type === 50) {
        this.provoke(h);
        if (h.owner === 8) h.abState = 0x1b;
      }
      h.helpOrigin ??= h.order?.helpOrigin ?? this.cellOf(h);
      h.order = {
        kind: 'attack',
        targetId: attacker.id,
        x: target.x,
        y: target.y,
        helpOrigin: h.helpOrigin,
        resume: replacingHelp ? h.order.resume : h.order ?? { kind: 'attackMove', ...this.cellOf(h) },
      };
      this.updateMoveGoal(h, this.cellOf(attacker));
    }
  },
  // 0x415270 (damage): below +0x71 = retreat level · max HP / 100 a unit retreats once (flag 0x200000).
  checkRetreat(e) {
    if (this.type(e).kind !== 0 || !e.options?.retreat || e.hp <= 0 ||
        (e.type === 50 && e.owner === 8) || e.order?.kind === 'hold' || e.carriedBy ||
        e.teleportTicks !== undefined || e.ordersEnabled === false || e.hatch || e.alt > 0 || e.retreating) return;
    const below = e.hp < Math.floor((e.options.retreat * e.maxHp) / 100);
    if (below) {
      e.retreating = true;
      this.retreat([e.id], e.owner);
    }
  },
  // 0x401000 clears ENTITY_RETREATED only at twice retreatHp (capped by maxHP),
  // after regeneration, so a small heal cannot immediately retrigger retreat.
  resetRetreat(e) {
    if (e.hp >= Math.min(e.maxHp, 2 * Math.floor((e.options?.retreat ?? 0) * e.maxHp / 100)))
      e.retreating = false;
  },
  // Return Ore (HOT 48 / 102): gatherers carrying ore head for a depot now.
  returnOre(ids, owner = this.player, depotId = 0) {
    const units = ids.map(id => this.entity(id)).filter(u => u?.owner === owner && !u.hologram && GATHERERS.has(u.type));
    // A depot clicked (0x456a10): order 0x0f with it as target; with nothing loaded, STRING 408
    // and sound CONST 0x3a0.
    if (depotId && !units.some(u => u.cargo > 0)) {
      if (owner === this.player) this.sound(1);
      return "Can't return without load";
    }
    for (const u of units) {
      if (!(u.cargo > 0)) continue;
      this.cleanupOrder(u);
      u.order = { kind: 'gather', sourceId: u.order?.sourceId ?? null, unloading: true, depotId, returning: true };
      u.path = [];
    }
    return true;
  },

  // Demolish Buildings (Builder, HOT 30; native Builder state 0x10, 0x4e5810): the Builder docks
  // at the building like a repair and stays, taking it down at the same rate as construction,
  // in reverse (demolishTick, economy.mjs). The last departure restores a construction site.
  demolishWith(ids, targetId, owner = this.player) {
    const b = this.entity(targetId);
    if (!b || b.owner !== owner || !BUILDINGS.has(b.type)) return 'Choose a building.';
    let n = 0;
    for (const id of ids) {
      const u = this.entity(id);
      if (u?.owner !== owner || !BUILD_LIST[u.type]) continue;
      this.cleanupOrder(u);
      u.order = { kind: 'demolish', targetId: b.id, x: b.x, y: b.y };
      this.pathTo(u, b);
      n++;
    }
    return n ? true : 'Select a Builder.';
  },
  // Movement decisions run at 15 Hz; only Harass's firing/recovery timers run at 5 Hz.
  followOrder(e) {
    const o = e.order;
    if (o.kind === 'escort') {
      // 0x417d40 is evaluated by movementDecision every tick and cell boundary.
      this.movementDecision(e);
    } else if (o.kind === 'harass') {
      this.harassSlowTick(e);
    } else if (o.kind === 'explore') {
      // 0x41aec0 runs from movementDecision at 15 Hz, including cell boundaries.
      return;
    }
  },
};
