// Construction, production, mining, refining, repair and unit upkeep.
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import {
  BUILDINGS,
  FACTORIES,
  BUILD_LIST,
  EXTRACTORS,
  PROCESSORS,
  MINE,
  SCRAPS,
  ORE_DIVISOR,
  DEPOTS,
  UNIQUE_BUILDINGS,
} from './rules.mjs';
import { ring } from './pathfinding.mjs';

// Docking facings: backwards onto extractors (0x55eaf4) and depots (0x55eb08) by
// (x < target)·2 + (y < target); front towards scraps by column·4 + row (0x55eaf8).
const DOCK = [6, 2, 10, 14],
  // Builders face the site by quadrant (x ≤ site)·2 + (y ≤ site) (0x55eab4).
  BUILD_FACING = [14, 10, 2, 6],
  SCRAP_DOCK = [14, 12, 10, 0, 0, 0, 8, 0, 2, 4, 6];

export const economy = {
  // Native state 0x0c is distinct from its progress: cancelling demolition
  // before the first HP loss can leave a site at 100% health.
  isConstructionSite(e) {
    return !!e && (e.constructionSite || e.progress < 1);
  },
  // +0xb2/+0xb3 count docked demolition/construction workers. Older saves
  // did not store these bytes; recover them from their active worker states.
  builderCount(target, field) {
    return target[field] ??= this.entities.filter(e => e.order?.targetId === target.id &&
      e.order.working && (field === 'constructionWorkers' ? e.order.constructing :
        e.order.kind === 'demolish')).length & 255;
  },
  // 0x40c550 states 0x0b/0x0e/0x10. Release a worker exactly once, including
  // when replacement dispatch calls Stop or installs a reciprocal transport order.
  cleanupWorkerOrder(e) {
    const order = e.order;
    if (order?.kind === 'gather') {
      delete e.docked;
      order.working = false;
    }
    if (!order?.working || !['build', 'repair', 'demolish'].includes(order.kind)) return;
    const target = this.byId(order.targetId);
    if (target && order.constructing) {
      const count = this.builderCount(target, 'constructionWorkers');
      if (count === 1 && target.prepaid) {
        target.prepaid = false;
        target.buildPaid ??= Math.floor(this.type(target).cost *
          Math.floor((target.buildFixed ?? target.progress * target.maxHp * 256) / 256) / target.maxHp);
        this.earn(target.owner, this.type(target).cost - target.buildPaid, 1);
        if (target.owner === this.player) {
          this.notify('Building aborted!');
          this.sound(1);
        }
      }
      target.constructionWorkers = (count - 1) & 255;
    } else if (order.kind === 'demolish' && this.orderTargetValid(e, target)) {
      const count = this.builderCount(target, 'demolitionWorkers');
      target.demolitionWorkers = (count - 1) & 255;
      if (count === 1) {
        target.demolishing = false;
        target.constructionSite = true;
        target.buildFixed = target.hp * 256;
        target.buildPaid = Math.floor(target.hp * this.type(target).cost / target.maxHp);
        target.progress = target.hp / target.maxHp;
      }
    }
    order.working = false;
    order.constructing = false;
  },
  // 0x4d53d0, type 0xbb: set occupancy bit 0x80000000 in a 3×3 area.
  // This excludes construction without obstructing unit movement.
  excludeConstruction(x, y) {
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++)
        if (this.inMap(x + dx, y + dy))
          this.constructionExclusions[(y + dy) * this.map.width + x + dx] = 1;
  },
  // Native 0x436740. Building cells (footprint 1) must be inside the map and clear: unexplored
  // ground is refused; under fog only terrain and buildings count; in sight a ground unit
  // refuses the cell too unless it is one of the `ignore`d (selected) units. Mining buildings go
  // on a mine instead. At least one work cell (2–4) must be off the map edge and, for humans, on
  // passable terrain.
  canPlace(type, x, y, owner = this.player, ignore = []) {
    if (!BUILDINGS.has(type) || !this.players[owner]) return false;
    const mining = EXTRACTORS.has(type) || PROCESSORS.has(type),
      mine = mining ? this.mineAt({ x, y }) : null;
    if (mining && !mine) return false;
    const cx = Math.round(mine ? mine.x : x),
      cy = Math.round(mine ? mine.y : y),
      { width, height } = this.map,
      human = this.types.get(type).faction === 0,
      fog = this.fog && owner === this.player;
    let work = false;
    for (const [i, v] of (this.types.get(type).footprintMask ?? []).entries()) {
      const px = cx + Math.floor(i / 8) - 3,
        py = cy + (i % 8) - 4;
      if (v >= 2 && v <= 4) {
        // On a mine both races need passable work cells.
        if (
          px > 0 &&
          py > 0 &&
          px < width - 1 &&
          py < height - 1 &&
          !((human || mine) && this.rough(px, py))
        )
          work = true;
        continue;
      }
      if (v !== 1 || mine) continue;
      if (!this.inMap(px, py) || this.blocked(px, py)) return false;
      const k = py * width + px;
      if (this.constructionExclusions[k]) return false;
      if (fog && !this.explored[k]) return false;
      if (fog && !this.visible[k]) continue;
      const unit = this.unitCells?.get(k);
      if (unit !== undefined && ignore && !ignore.includes(unit)) return false;
    }
    return work;
  },
  mineAt(p) {
    return this.nearest(p, e => e.type === MINE, 2);
  },
  // Orders a Builder/Morpher to a site; the cost is paid on arrival (startConstruction).
  // Order 10 goes to every selected unit that can build the type (0x44db60); the first to
  // arrive pays and starts it, the others join it (0x418210). `ignore` lists the units that may
  // stand on the site; null (computer orders, whose dispatch 0x407860 checks no placement) any.
  build(builderIds, type, x, y, owner = this.player, ignore = [builderIds].flat()) {
    const ids = [builderIds].flat(),
      builders = ids
        .map(id => this.entity(id))
        .filter(b => b?.owner === owner && !b.hologram && BUILD_LIST[b.type]?.includes(type)),
      p = this.players[owner];
    if (!builders.length) return 'Select a Builder or Morpher.';
    if (!this.unlocked(owner, type)) return 'Research required.';
    if (p.credits < this.types.get(type).cost) return 'Not enough credits.';
    if (!this.canPlace(type, x, y, owner, ignore))
      return EXTRACTORS.has(type) || PROCESSORS.has(type)
        ? 'Place this building on a mine.'
        : 'Choose clear ground.';
    for (const builder of builders) {
      this.cleanupOrder(builder);
      builder.order = { kind: 'construct', type, x: Math.round(x), y: Math.round(y) };
      this.pathTo(builder, builder.order);
    }
    return true;
  },
  // On arrival the full cost is paid (Builder 0x4e3060, Morpher 0x4e2730) and the
  // building starts at 1/8 HP. A Morpher becomes the building, which then builds
  // itself (0x4e1210); a human building only grows while its Builder stays (0x4e38c0).
  startConstruction(builder, p) {
    const { type, x, y } = builder.order,
      t = this.types.get(type),
      robot = builder.type === 25;
    // Called only for ACTION at 15 Hz. The Builder turns before the checks;
    // 0x4e2730 consumes the Morpher immediately, without a docking turn.
    const at = this.occupiedCell(builder), q = (x >= at.x) * 2 + (y >= at.y);
    if (!robot && !this.dock(builder, BUILD_FACING[q])) return;
    // Facing the site, a second unique building is refused and the order dropped.
    if (UNIQUE_BUILDINGS.has(type) && this.owned(builder.owner).some(e => e.type === type)) {
      this.stopOrder(builder);
      if (builder.owner === this.player) this.notify(UNIQUE_BUILDINGS.get(type), 0x3a0);
      return;
    }
    if (this.owned(builder.owner).filter(e => e.type < 52 && this.type(e).kind === 1).length >= 100) {
      this.stopOrder(builder);
      if (builder.owner === this.player) this.notify('Building limit reached.', 0x3a0);
      return;
    }
    if (p.credits < t.cost) {
      this.stopOrder(builder);
      if (builder.owner === this.player) this.notify('Not enough credits.', 0x3a0);
      this.aiEvent(builder.owner, robot ? 8 : 4, builder.id);
      return;
    }
    const mine = EXTRACTORS.has(type) || PROCESSORS.has(type) ? this.entityAt(x, y) : null;
    // 0x4e2730 removes the Morpher, then the mine, before installing the new
    // building's occupancy. Clearing their static masks afterwards erases it.
    const morpherHp = builder.hp;
    if (robot) {
      this.countStat(6, builder);
      this.setEntityHp(builder, 0);
      builder.sold = true;
      builder.order = null;
      this.aiRemoved(builder);
      this.syncUnitCells(builder);
      this.syncTargeting(builder);
    }
    if (mine) {
      this.setEntityHp(mine, 0);
      this.syncUnitCells(mine);
      this.syncTargeting(mine);
    }
    this.spend(p.id, t.cost, 1);
    const building = this.add(type, builder.owner, mine?.x ?? x, mine?.y ?? y, {
      progress: 1 / 8,
      hp: Math.max(1, Math.floor(t.hp / 8)),
      selfBuild: robot,
      builderId: robot ? null : builder.id,
      buildFixed: t.hp * 32,
      buildPaid: Math.floor(t.cost / 8),
      prepaid: true,
      constructionWorkers: robot ? 0 : 1,
      demolitionWorkers: 0,
      // 0x4e2730 work +0x14/+0x16/+0x17: the Morpher it leaves on death (leaveMorpher).
      ...(robot && { morpherHp }),
      ...(robot && builder.dominatedBy !== undefined && { morpherOwner: builder.originalOwner }),
      ...(mine &&{ richness: mine.richness, oreType: mine.oreType }),
    });
    // 0x4e2730 counts a robot site as made at once; a human one is counted when finished.
    if (robot) this.countStat(1, building);
    // 0x4e2730: a Morpher that was the whole selection gives it to the site (pruneSelection).
    if (robot) builder.morphedInto = building.id;
    // Computer player events 2 (Builder) / 6 (Morpher) hand the request on to the building.
    this.aiEvent(builder.owner, robot ? 6 : 2, building.id, builder.id);
    if (!robot) {
      builder.order = { kind: 'build', type, targetId: building.id, working: true, constructing: true };
      builder.craneAnim = [3, 2, 3, 2][q];
      builder.workTick = this.tickCount;
      builder.path = [];
    }
    this.refreshObstacles();
  },
  // 0x4e4d50: work entry runs at 15 Hz, only after movement has finished.
  // A repair of a leaking human nuclear/ore building becomes reconstruction.
  builderArrived(e) {
    const order = e.order;
    if (!order || !['build', 'repair', 'demolish'].includes(order.kind) || order.working) return;
    const target = this.entity(order.targetId);
    if (!target) return;
    const site = order.workSite ?? this.occupiedCell(target), own = this.occupiedCell(e),
      q = (own.x <= site.x) * 2 + (own.y <= site.y);
    if (!this.dock(e, BUILD_FACING[q])) return;
    e.workPaused = false;
    if (order.kind === 'demolish') {
      // 0x4e53a0, state 0x0f -> 0x10. Joining an existing demolition
      // preserves the shared fraction; the first worker resets it.
      const workers = this.builderCount(target, 'demolitionWorkers');
      order.working = true;
      e.craneAnim = [5, 4, 5, 4][q];
      e.workTick = this.tickCount;
      if (target.demolishing) {
        target.demolitionWorkers = (workers + 1) & 255;
        return;
      }
      target.demolitionWorkers = 1;
      if (!this.isConstructionSite(target)) {
        // 0x4e53a0: a finished building being demolished stops counting.
        this.countStat(6, target);
        for (const item of target.queue) this.earn(target.owner, this.types.get(item.type).cost, 0);
        target.queue = [];
        if (target.type === 21) this.cancelMission(target);
        if (target.type === 19) this.stopResearch(target.id, target.owner);
      }
      target.buildFixed = 0;
      target.demolishing = true;
      target.workerDemolition = true;
      target.ordersEnabled = false;
      this.disconnectGrid(target.id);
      this.aiEvent(e.owner, 0x12, target.id, e.id);
      return;
    }
    if (!this.isConstructionSite(target) && (target.type === 23 ||
        ([16, 17].includes(target.type) && !target.oreType)) && target.hp <= this.type(target).leak.atHp) {
      target.buildFixed = target.hp * 256;
      target.buildPaid = Math.floor(target.hp * this.type(target).cost / target.maxHp);
      target.prepaid = false;
      target.progress = target.hp / target.maxHp;
      target.demolitionWorkers = 0;
      this.disconnectGrid(target.id);
      // 0x4e4d50: reconstruction makes it a site again.
      this.countStat(6, target);
    }
    if (this.isConstructionSite(target))
      target.constructionWorkers = (this.builderCount(target, 'constructionWorkers') + 1) & 255;
    order.working = true;
    order.constructing = this.isConstructionSite(target);
    order.kind = order.constructing ? 'build' : 'repair';
    e.craneAnim = [3, 2, 3, 2][q];
    e.workTick = this.tickCount;
  },
  // 0x4d1870 calls placement before writing a newly created unit's coordinates.
  // Vampire uses the air search; other aircraft also require a free southern dock.
  spawnCell(x, y, type) {
    x = Math.round(x);
    y = Math.round(y);
    return type === 11 ? this.freeAir(x, y) : this.types.get(type).ground === false
      ? this.aircraftExit({ id: 0 }, x, y) : this.freeGround(x, y);
  },
  // Native 0x4e38c0 / 0x4e1210: HP rises by maxHP/buildTicks per slow tick, while the
  // Builder stays on site (human) or unattended (robot; selfBuild). Already paid upfront.
  // Every Builder on site runs 0x4e38c0 for itself, so helpers multiply the speed.
  construct(e, t, p, builder = null) {
    if (!this.isConstructionSite(e) || e.demolishing ||
        (e.selfBuild ? e.paralysis || this.locked(e) : !builder || builder.paralysis)) return;
    if (builder) builder.workTick = this.tickCount;
    const max = e.maxHp * 256, step = Math.floor(max / this.buildTicks(e));
    e.buildFixed ??= Math.floor(e.progress * max);
    e.buildPaid ??= Math.floor(t.cost * Math.floor(e.buildFixed / 256) / e.maxHp);
    const before = e.buildFixed, after = Math.min(max, before + step),
      paid = Math.floor(t.cost * Math.floor(after / 256) / e.maxHp),
      cost = paid - e.buildPaid;
    if (builder) builder.workPaused = !e.selfBuild && e.prepaid === false && p.credits < cost;
    if (builder?.workPaused) return;
    if (!e.selfBuild && e.prepaid === false) this.spend(p.id, cost, 1);
    e.hp += Math.floor(after / 256) - Math.floor(before / 256);
    e.buildFixed = after;
    e.buildPaid = paid;
    e.progress = after / max;
    if (e.progress === 1) {
      // 0x418210 ends the construction order on the following fast tick.
      e.buildFixed = 0;
      e.prepaid = false;
      e.constructionSite = false;
      e.ordersEnabled = true;
      // 0x4e38c0: a human building counts as made once finished.
      if (!e.selfBuild) this.countStat(1, e);
      if (!this.grids().of[e.id]) {
        this.connectGrid(e);
        this.gridAnchors.set(e.y * this.map.width + e.x, e);
      }
      if ((builder?.owner ?? e.owner) === this.player) {
        this.notify(`${t.name} complete.`);
        this.sound(t.voice?.ready);
        // Native Builder 0x4e38c0 / Morpher 0x4e1210: communication kind 2, unless an event
        // switched the player's advice off (+0xdcf6).
        if ([19, 44].includes(e.type) && this.researchInfo && !this.players[this.player].noAdvice)
          (this.notices ??= []).push({
            lab: e.id,
            kind: 'building',
            suggest: this.suggestResearch(e),
          });
      }
    }
  },
  produce(factoryId, type, owner = this.player) {
    const f = this.entity(factoryId),
      p = this.players[owner],
      t = this.types.get(type);
    if (!f || f.owner !== owner || this.isConstructionSite(f) || !FACTORIES[f.type]?.includes(type))
      return 'Select the required factory.';
    if (!this.unlocked(owner, type)) return 'Research required.';
    // Six slots (HOT 159–164); the UI checks them before the price (0x44db60 case 0x2f).
    if (f.queue.length >= 6) return "Can't queue more units";
    if (p.credits < t.cost) return 'Insufficient credits';
    this.spend(p.id, t.cost, 0);
    f.queue.push({ type, progress: 0, cost: t.cost });
    return true;
  },
  // Order 9 (0x40d140, queue HOT 159–164): the slot's type cost is refunded and the queue
  // closes up; cancelling slot 0 drops the work done on it.
  cancel(factoryId, slot, owner = this.player) {
    const f = this.entity(factoryId);
    if (f?.owner !== owner) return;
    const [item] = f.queue.splice(slot ?? f.queue.length - 1, 1);
    if (item) this.earn(owner, this.types.get(item.type).cost, 0);
  },
  // Native 0x4e0900: progress += maxHP·efficiency/buildTicks; done after buildTicks slow ticks at full power.
  manufacture(e, t, p) {
    const q = e.queue[0],
      qt = this.types.get(q.type);
    q.progress = Math.min(
      1,
      q.progress + this.efficiency(e) / 256 / Math.max(1, qt.productionTicks),
    );
    // Factories smoke while producing (state 9); depots only while refining (state 0x18).
    if (!DEPOTS.has(e.type)) this.chimneySmoke(e);
    if (q.progress < 1) return;
    // Units leave at the factory's exit cell (payload 0x358/0x35a, used by 0x4e0900).
    const sx = Math.round(e.x) + (t.spawnX || 0),
      sy = Math.round(e.y) + (t.spawnY || 0);
    const spawn = this.spawnCell(sx, sy, q.type);
    const unit = this.add(q.type, e.owner, spawn.x, spawn.y, { maint: p.maintenance });
    this.countStat(1, unit);
    unit.retreatPoint = { ...(e.options?.point ?? e.retreatPoint ?? this.cellOf(e)) };
    if (e.options) this.setAdvancedOptions([unit.id], e.options, e.owner);
    e.queue.shift();
    this.aiEvent(e.owner, 10, unit.id, e.id);
    this.queueRally(unit, e);
    if (e.owner === this.player) {
      this.notify(`${qt.name} ready.`);
      this.sound(qt.voice?.ready);
    }
  },
  // Native 0x4eeb40 (depot state 0x18): the first ore type holding at least one credit's worth
  // is refined at ORE_DIVISOR[type] ore per credit. A shared counter (+0xc9) grows by
  // oreRate·efficiency/256 per slow tick, capped at that type's stock; whole credits leave the
  // stock, the remainder stays in both. (0x4ee180 is the Recycle Facility, not the depots.)
  refine(e, t, p) {
    const k = ORE_DIVISOR.findIndex((div, i) => e.ores[i] >= div);
    if (k < 0) return;
    this.chimneySmoke(e);
    const div = ORE_DIVISOR[k],
      total = Math.min(e.ores[k], (e.refineCarry || 0) + ((t.oreRate * this.efficiency(e)) >> 8)),
      credits = Math.floor(total / div);
    e.ores[k] -= credits * div;
    e.stock -= credits * div;
    e.refineCarry = total % div;
    this.earn(p.id, credits, 6);
    this.creditIn(e.owner, credits);
  },
  // Native 0x4edbb0/0x4ed6f0: oreRate·richness·efficiency/25600 ore per slow
  // tick; richness falls by 1 per `depletion` ore, never below 25.
  mine(b, t, capacity = Infinity) {
    // 0x4ed6f0 caps extraction to the gatherer's remaining capacity before accounting.
    const ore = Math.min(capacity, Math.floor(
      (t.oreRate * this.oreFactor(b) * (b.richness || 0) * this.efficiency(b)) / 25600,
    ));
    // Entity +0xc9, shared by loading (0x4ed6f0) and processing (0x4edbb0).
    b.oreMined = ((b.oreMined ?? 0) + ore) >>> 0;
    if (b.richness > 25) {
      b.mined = (b.mined || 0) + ore;
      if (b.mined >= t.depletion) {
        b.mined -= t.depletion;
        b.richness--;
      }
    }
    return { ore, oreType: b.oreType || 0 };
  },
  process(e, t, p) {
    const { ore, oreType } = this.mine(e, t),
      total = (e.oreCarry || 0) + ore,
      div = ORE_DIVISOR[oreType] ?? 60;
    this.earn(p.id, Math.floor(total / div), 6);
    this.creditIn(e.owner, Math.floor(total / div));
    e.oreCarry = total % div;
  },
  repair(e, p) {
    if (!e.order.working || e.paralysis) return;
    const target = this.entity(e.order.targetId);
    if (!target) return;
    e.workTick = this.tickCount;
    // 0x4e5030: the fraction belongs to the building, shared by all workers.
    // Charge the difference of cumulative HP prices, not each tick's rounded gain.
    const tt = this.type(target),
      fixed = (target.buildFixed ?? 0) + Math.floor(target.maxHp * 256 / this.buildTicks(target)),
      hp = Math.min(target.maxHp, target.hp + Math.floor(fixed / 256)),
      cost = Math.floor(tt.cost * hp / target.maxHp) - Math.floor(tt.cost * target.hp / target.maxHp);
    e.workPaused = cost > p.credits;
    if (e.workPaused) return;
    this.spend(p.id, cost, 1);
    target.buildFixed = fixed & 255;
    target.hp = hp;
  },
  // Native Builder state 0x10 (0x4e5810): the same per-tick rate as construction/repair, in
  // reverse. HP (and the refund) fall by hpStep per Builder on site; progress is recomputed from
  // the new HP each tick, so the building steps back down through its construction grids
  // (stageOf, progress < 1) instead of the combat-damage ones. Several Builders each subtract
  // their own share, same as several Builders add their own step to construction.
  demolishTick(e, p) {
    if (!e.order.working || e.paralysis) return;
    const target = this.entity(e.order.targetId);
    if (!target) return;
    e.workTick = this.tickCount;
    this.demolishBuildingStep(target, p);
  },
  // 0x4e5810 / 0x4e1e20: Builder and autonomous robot demolition use
  // the same accumulator and cumulative-price refund.
  demolishBuildingStep(target, p) {
    const fixed = (target.buildFixed ?? 0) + Math.floor(target.maxHp * 256 / this.buildTicks(target)),
      hp = Math.max(0, target.hp - Math.floor(fixed / 256)), cost = this.type(target).cost;
    this.earn(p.id, Math.floor(cost * target.hp / target.maxHp) - Math.floor(cost * hp / target.maxHp), 1);
    this.setEntityHp(target, hp);
    target.buildFixed = fixed & 255;
    target.progress = target.hp / target.maxHp;
    // 0x417610 then runs the death handler with cause 0 (no salvage).
    if (target.hp <= 0) {
      // 0x4e1e20: a robot building's own demolition stops counting it at the end.
      if (!target.workerDemolition) this.countStat(6, target);
      target.sold = true;
      this.onDeath(target);
      this.refreshObstacles();
    }
  },
  // A docking unit finishes its path, then turns to the native facing; true once it faces it.
  dock(e, facing) {
    if (e.path.length) return false;
    e.wantDir = facing;
    return e.dir === facing;
  },
  // Docking on an extractor or depot quadrant q = (x < b.x)·2 + (y < b.y): the building
  // flags dock bit 1 << q (+0xce) while the gatherer works there, cleared when it leaves.
  dockAt(e, b) {
    const q = (e.x < b.x) * 2 + (e.y < b.y);
    if (!this.dock(e, DOCK[q])) return false;
    e.docked = { id: b.id, bit: 1 << q, tick: this.tickCount };
    return true;
  },
  docks(b) {
    let bits = 0;
    for (const e of this.entities)
      if (e.docked?.id === b.id && e.hp > 0 && this.tickCount - e.docked.tick < 6 && !e.path.length)
        bits |= e.docked.bit;
    return bits;
  },
  // 0x4e6470 / 0x4e6990 run at 15 Hz after ACTION and after movement finishes.
  gatherArrived(e) {
    const order = e.order;
    if (order?.kind !== 'gather' || order.working) return;
    const target = this.entity(order.unloading ? order.depotId : order.sourceId ?? order.targetId);
    if (!target) return;
    let docked;
    if (!order.unloading && target.type === SCRAPS) {
      const col = e.x < target.x ? 8 : e.x === target.x ? 4 : 0,
        row = e.y < target.y ? 2 : e.y === target.y ? 1 : 0;
      docked = this.dock(e, SCRAP_DOCK[col + row]);
    } else docked = this.dockAt(e, target);
    if (docked) order.working = true;
  },
  // Gatherers load at the extractor, unload unloadRate ore per slow tick (native 0x4e6670 / 0x4e6a90).
  gather(e, t, p) {
    const order = e.order,
      source = this.entity(order.sourceId || order.targetId);
    if (order.unloading) {
      // State 0x15 (0x401000): the depot search (0x4ca1a0 mode 0/1) runs at once, then every
      // sixteen decrement ticks (17 slow ticks between searches); the depot is kept for the trip (state 0x16).
      let depot = this.entity(order.depotId);
      if (!order.depotId) {
        if (order.depotWait > 0) {
          order.depotWait--;
          return;
        }
        order.depotWait = 16;
        depot = this.entity(this.pathSearch(e, this.type(e).faction === 1 ? 1 : 0));
        if (!depot) return;
        order.depotId = depot.id;
        order.working = false;
        return;
      }
      if (!order.working || !e.cargo || !this.orderTargetValid(e, depot) ||
          this.isConstructionSite(depot) || depot.demolishing || depot.paralysis) return;
      if (e.docked) e.docked.tick = this.tickCount;
      {
        // 0x4e6a90: the first ore type carried goes into the depot's slot of that type.
        const k = e.ores.findIndex(n => n > 0),
          moved = k < 0 ? 0 : Math.min(e.ores[k], t.unloadRate, this.type(depot).oreCapacity - depot.stock);
        e.cargo -= moved;
        depot.stock += moved;
        if (moved) {
          e.ores[k] -= moved;
          depot.ores[k] += moved;
        }
        if (e.cargo <= 0) {
          e.cargo = 0;
        }
      }
      return;
    }
    if (!order.working || !this.orderTargetValid(e, source) ||
        this.isConstructionSite(source) || source.demolishing || source.paralysis) return;
    if (e.docked) e.docked.tick = this.tickCount;
    if (source.type === SCRAPS) {
      // Facing 0x55eaf8 points the front at the scraps; the lights (animation 2) run while
      // it takes the scraps' ore rate per slow tick (0x4e6470 / 0x4ed6f0).
      e.scrapTick = this.tickCount;
      const amount = Math.min(source.resource, t.cargo - e.cargo, this.type(source).oreRate);
      e.cargo += amount;
      e.ores[source.oreType ?? 2] += amount;
      source.resource -= amount;
      if (source.resource <= 0) {
        this.setEntityHp(source, 0);
        this.refreshObstacles();
      } else
        source.hp = Math.max(1, Math.floor(source.resource / (this.type(source).scrapPerHp || 200)));
    } else if (EXTRACTORS.has(source.type)) {
      // 0x4e6670: ore is loaded into the slot of the extractor's ore type.
      const { ore, oreType } = this.mine(source, this.type(source), t.cargo - e.cargo);
      e.cargo += ore;
      e.ores[oreType] += ore;
    }
  },
  // 0x435360: only living, owned kind-0 units; biological units and holograms are exempt.
  needsMaintenance(e) {
    return e.hp > 0 && e.owner !== 8 && this.type(e).kind === 0 &&
      ![11, 49, 50].includes(e.type) && !e.hologram;
  },
  // 0x435360 uses integer 16.16 contributions. 0x4355e0 additionally charges
  // faction combat-count squared × CONST[0x30c/0x310] × 256 / (900000 / setting).
  upkeep() {
    for (const p of this.players) {
      // 0x4355e0 / 0x4357f0 skip a player whose upkeep an event switched off (+0xdcea).
      if (p.noUpkeep) {
        p.maintenanceCost = 0;
        continue;
      }
      const setting = p.maintenanceSetting ?? 100;
      let fixed = Math.floor((p.upkeep || 0) * 65536), cost = 0;
      if (setting) {
        const divisor = 900000 / setting, counts = [0, 0];
        for (const e of this.owned(p.id).filter(e => this.needsMaintenance(e))) {
          cost += this.type(e).cost;
          fixed += Math.floor(this.type(e).cost * 65536 / Math.floor(divisor));
          if (![0, 1, 25, 31].includes(e.type)) counts[this.type(e).faction === 1 ? 1 : 0]++;
        }
        for (const [faction, count] of counts.entries()) {
          const surcharge = count * count * [10240, 15360][faction] * 256;
          cost += Math.floor(surcharge / 65536);
          fixed += Math.floor(surcharge / divisor);
        }
      }
      // 0x4357f0: projected upkeep per minute, with native integer rounding.
      p.maintenanceCost = setting ? Math.floor(cost / Math.floor(9000 / (setting * 3))) : 0;
      const due = Math.floor(fixed / 65536), available = Math.floor(p.credits);
      // Keep the fractional balance even when the integer bill cannot be paid.
      p.upkeep = (fixed % 65536) / 65536;
      this.creditOut(p.id, due);
      if (available > 0 && available >= due) {
        this.spend(p.id, due, 2);
        p.maintenance = setting;
      } else {
        p.maintenance = due ? Math.floor(setting * available / due) : 0;
        this.spend(p.id, available, 2);
      }
    }
  },
  // 0x4024b0: shared maintenance/research warning, checked after billing.
  economyAlert() {
    if (this.tickCount <= (this.economyAlertAt ?? 300)) return;
    const p = this.players[this.player];
    if (!p) return;
    const maintenance = p.maintenanceCost ?? 0;
    let research = 0;
    for (const e of this.owned())
      if ([19, 44].includes(e.type) && e.researching)
        research += Math.floor((this.researchCostPerMinute ?? 0) *
          (p.researchPercent ?? 100) * this.efficiency(e) / 25600);
    if ((maintenance <= 1000 && research <= 0) || this.netIncome(this.player) >= 100) return;
    const researching = maintenance < research;
    this.notify(researching ? 'Research too expensive' : 'Maintenance too expensive',
      researching ? 0x3c8 : 0x3c4);
    this.economyAlertAt = this.tickCount + 300;
  },
};
