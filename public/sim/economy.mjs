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
  distance,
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
      if (fog && !this.explored[k]) return false;
      if (fog && !this.visible[k]) continue;
      const unit = this.unitCells?.get(k);
      if (unit !== undefined && !ignore.includes(unit)) return false;
    }
    return work;
  },
  mineAt(p) {
    return this.nearest(p, e => e.type === MINE, 2);
  },
  // Orders a Builder/Morpher to a site; the cost is paid on arrival (startConstruction).
  // Order 10 goes to every selected unit that can build the type (0x44db60); the first to
  // arrive pays and starts it, the others join it (0x418210).
  build(builderIds, type, x, y, owner = this.player) {
    const ids = [builderIds].flat(),
      builders = ids
        .map(id => this.entity(id))
        .filter(b => b?.owner === owner && BUILD_LIST[b.type]?.includes(type)),
      p = this.players[owner];
    if (!builders.length) return 'Select a Builder or Morpher.';
    if (!this.unlocked(owner, type)) return 'Research required.';
    if (p.credits < this.types.get(type).cost) return 'Not enough credits.';
    if (!this.canPlace(type, x, y, owner, ids))
      return EXTRACTORS.has(type) || PROCESSORS.has(type)
        ? 'Place this building on a mine.'
        : 'Choose clear ground.';
    for (const builder of builders) {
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
    // 0x418210: when the owner's building of this type already stands on the site, help build it.
    const started =
      !robot &&
      this.entities.find(
        e =>
          e.hp > 0 &&
          e.type === type &&
          e.owner === builder.owner &&
          Math.round(e.x) === x &&
          Math.round(e.y) === y,
      );
    if (started) {
      builder.order = { kind: 'build', targetId: started.id };
      if (started.progress < 1) this.pathTo(builder, started);
      else builder.order = null;
      return;
    }
    // 0x418210: the builder walks onto the site's nearest work cell (footprint 2–4) first.
    const at = this.serve(builder, type, x, y, [2, 3, 4]);
    if (at === false) return;
    if (at === null && distance(builder, { x, y }) >= (t.footprint || 1) / 2 + 2) {
      if (!builder.path.length) this.pathTo(builder, { x, y });
      return;
    }
    // A unit standing on the footprint's solid cells blocks the site (message 5).
    const solid = this.cells(type, x, y, true).map(c => c.y * this.map.width + c.x);
    if (
      !this.canPlace(type, x, y, builder.owner, [builder.id]) ||
      solid.some(i => this.unitCells?.has(i))
    ) {
      builder.order = null;
      if (builder.owner === this.player) this.notify('Construction site is blocked.');
      return;
    }
    if (p.credits < t.cost) {
      builder.order = null;
      if (builder.owner === this.player) this.notify('Not enough credits.');
      return;
    }
    // 0x4e3060 / 0x4e2730 turn to the site (0x55eab4) before anything is paid.
    if (!this.dock(builder, BUILD_FACING[(x >= builder.x) * 2 + (y >= builder.y)])) return;
    // Facing the site, a second unique building is refused and the order dropped.
    if (UNIQUE_BUILDINGS.has(type) && this.owned(builder.owner).some(e => e.type === type)) {
      builder.order = null;
      if (builder.owner === this.player) this.notify(UNIQUE_BUILDINGS.get(type));
      return;
    }
    const mine = EXTRACTORS.has(type) || PROCESSORS.has(type) ? this.mineAt({ x, y }) : null;
    p.credits -= t.cost;
    const building = this.add(type, builder.owner, mine?.x ?? x, mine?.y ?? y, {
      progress: 1 / 8,
      hp: Math.max(1, Math.floor(t.hp / 8)),
      selfBuild: robot,
      builderId: robot ? null : builder.id,
      ...(mine && { richness: mine.richness, oreType: mine.oreType }),
    });
    if (mine) mine.hp = 0; // ponytail: the mine is not restored if the building is destroyed.
    // Computer player events 2 (Builder) / 6 (Morpher) hand the request on to the building.
    this.aiEvent(builder.owner, robot ? 6 : 2, building.id, builder.id);
    if (robot) {
      builder.hp = 0;
      builder.order = null;
      this.aiRemoved(builder);
    } else {
      builder.order = { kind: 'build', targetId: building.id };
      builder.path = [];
    }
    this.refreshObstacles();
  },
  // ponytail: linear scan; spawns are rare.
  groundUnitAt(x, y) {
    return this.entities.some(
      e =>
        e.hp > 0 &&
        !e.carriedBy &&
        !BUILDINGS.has(e.type) &&
        e.owner !== 8 &&
        !this.airborne(e) &&
        Math.round(e.x) === x &&
        Math.round(e.y) === y,
    );
  },
  airUnitAt(x, y) {
    return this.entities.some(
      e => e.hp > 0 && !e.carriedBy && this.airborne(e) && Math.round(e.x) === x && Math.round(e.y) === y,
    );
  },
  // A ground cell with no occupant id (units or footprints, bits 0xfff), no water or cliff
  // (0x3000) and no reservation by a unit stepping into it (0x4000000, set by 0x4cbe70).
  groundFree(x, y) {
    return !this.blocked(x, y) && !this.groundUnitAt(x, y) && !this.unitCells?.has(y * this.map.width + x);
  },
  // The same for the air layer (bits 0xfff000 / 0x8000000), inside the map border.
  airFree(x, y) {
    const n = this.map.width * this.map.height;
    return this.inMap(x, y) && !this.edge(x, y) && !this.airUnitAt(x, y) && !this.unitCells?.has(n + y * this.map.width + x);
  },
  // The cell itself, else rings walked clockwise from the top-left corner (0x4fc800 and kin).
  ringSearch(x, y, free) {
    if (free(x, y)) return { x, y };
    for (let r = 1; r < 255; r++)
      for (const [dx, dy] of ring(r)) if (free(x + dx, y + dy)) return { x: x + dx, y: y + dy };
    return null;
  },
  freeCellNear(x, y, air = false) {
    return this.ringSearch(Math.round(x), Math.round(y), air ? (x, y) => this.airFree(x, y) : (x, y) => this.groundFree(x, y));
  },
  // Native createEntity (0x4d1870) moves a new unit off a taken cell: ground units with 0x4fc800
  // (skipping a reserved cell keeps the new unit and one about to step in from waiting on each
  // other's cell for good), the Vampire with 0x4fc660 (air layer; only a cell both water and
  // cliff is refused), other aircraft with 0x4fcd60 / 0x4fce80, which also want their landing
  // cell two rows down free ground and stay above the map's last three rows. With nothing free
  // the unit keeps the cell it was given.
  spawnCell(x, y, type) {
    const cx = Math.round(x),
      cy = Math.round(y),
      { width: W, height: H, tiles } = this.map,
      free =
        type === 11
          ? (x, y) => this.airFree(x, y) && ((tiles[y * W + x] ?? 0) & 0x3000) !== 0x3000
          : this.types.get(type)?.ground === false
            ? (x, y) => y < H - 3 && this.airFree(x, y) && this.groundFree(x, y + 2)
            : (x, y) => this.groundFree(x, y);
    return this.ringSearch(cx, cy, free) ?? { x: cx, y: cy };
  },
  // Native 0x4e38c0 / 0x4e1210: HP rises by maxHP/buildTicks per slow tick, while the
  // Builder stays on site (human) or unattended (robot; selfBuild). Already paid upfront.
  // Every Builder on site runs 0x4e38c0 for itself, so helpers multiply the speed.
  construct(e, t, p) {
    // A builder works once it stands on a work cell (footprint 2–4, 0x418670).
    const builders = e.selfBuild
      ? []
      : this.entities.filter(
          b =>
            b.hp > 0 &&
            b.owner === e.owner &&
            b.order?.kind === 'build' &&
            b.order.targetId === e.id &&
            this.serve(b, e.type, e.x, e.y, [2, 3, 4]),
        );
    let steps = e.selfBuild ? 1 : 0;
    for (const builder of builders) {
      // 0x4e3060: the Builder first turns to 0x55eab4[q], then works with the crane 0x55eab8[q].
      const q = (e.x >= builder.x ? 2 : 0) + (e.y >= builder.y ? 1 : 0);
      if (!this.dock(builder, BUILD_FACING[q])) continue;
      builder.craneAnim = [3, 2, 3, 2][q];
      builder.workTick = this.tickCount;
      steps++;
    }
    if (!steps) return;
    e.progress = Math.min(1, e.progress + steps / this.buildTicks(e));
    e.hp = Math.max(e.hp, Math.floor(e.maxHp * e.progress));
    if (e.progress === 1) {
      for (const builder of builders) {
        builder.order = null;
        builder.path = [];
      }
      if (e.owner === this.player) {
        this.notify(`${t.name} complete.`);
        this.sound(t.voice?.ready);
        // Native Builder 0x4e38c0 / Morpher 0x4e1210: communication kind 2.
        if ([19, 44].includes(e.type) && this.researchInfo)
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
    if (!f || f.owner !== owner || f.progress < 1 || !FACTORIES[f.type]?.includes(type))
      return 'Select the required factory.';
    if (!this.unlocked(owner, type)) return 'Research required.';
    // Six slots (HOT 159–164); the UI checks them before the price (0x44db60 case 0x2f).
    if (f.queue.length >= 6) return "Can't queue more units";
    if (p.credits < t.cost) return 'Insufficient credits';
    p.credits -= t.cost;
    f.queue.push({ type, progress: 0, cost: t.cost });
    return true;
  },
  // Order 9 (0x40d140, queue HOT 159–164): the slot's type cost is refunded and the queue
  // closes up; cancelling slot 0 drops the work done on it.
  cancel(factoryId, slot, owner = this.player) {
    const f = this.entity(factoryId);
    if (f?.owner !== owner) return;
    const [item] = f.queue.splice(slot ?? f.queue.length - 1, 1);
    if (item) this.players[owner].credits += this.types.get(item.type).cost;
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
    if (e.options) this.setAdvancedOptions([unit.id], e.options, e.owner);
    e.queue.shift();
    this.aiEvent(e.owner, 10, unit.id, e.id);
    if (e.rally) this.issue([unit.id], 'move', e.rally, e.owner);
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
    p.credits += credits;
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
    p.credits += Math.floor(total / div);
    this.creditIn(e.owner, Math.floor(total / div));
    e.oreCarry = total % div;
  },
  repair(e, p) {
    const target = this.entity(e.order.targetId);
    if (!target || target.hp >= target.maxHp) {
      e.order = null;
      return;
    }
    // 0x418a20: repairs from a work cell (footprint 2–4); units have none, so near will do.
    const at = this.serve(e, target.type, target.x, target.y, [2, 3, 4]);
    if (at === false) return;
    if (at === null && distance(e, target) >= (this.type(target).footprint || 1) / 2 + 2) {
      if (!e.path.length) this.pathTo(e, target);
      return;
    }
    if (e.type === 0) {
      const q = (target.x >= e.x ? 2 : 0) + (target.y >= e.y ? 1 : 0);
      if (!this.dock(e, BUILD_FACING[q])) return;
      e.craneAnim = [3, 2, 3, 2][q];
      e.workTick = this.tickCount;
    }
    const tt = this.type(target),
      gain = Math.min(
        target.maxHp - target.hp,
        Math.max(1, Math.floor(target.maxHp / this.buildTicks(target))),
      ),
      cost = Math.floor((tt.cost * gain) / target.maxHp);
    if (cost > p.credits) return;
    p.credits -= cost;
    target.hp += gain;
  },
  // Native Builder state 0x10 (0x4e5810): the same per-tick rate as construction/repair, in
  // reverse. HP (and the refund) fall by hpStep per Builder on site; progress is recomputed from
  // the new HP each tick, so the building steps back down through its construction grids
  // (stageOf, progress < 1) instead of the combat-damage ones. Several Builders each subtract
  // their own share, same as several Builders add their own step to construction.
  demolishTick(e, p) {
    const target = this.entity(e.order.targetId);
    if (!target || target.hp <= 0) {
      e.order = null;
      return;
    }
    const at = this.serve(e, target.type, target.x, target.y, [2, 3, 4]);
    if (at === false) return;
    if (at === null && distance(e, target) >= (this.type(target).footprint || 1) / 2 + 2) {
      if (!e.path.length) this.pathTo(e, target);
      return;
    }
    const q = (target.x >= e.x ? 2 : 0) + (target.y >= e.y ? 1 : 0);
    if (!this.dock(e, BUILD_FACING[q])) return;
    e.craneAnim = [3, 2, 3, 2][q];
    e.workTick = this.tickCount;
    const loss = Math.min(target.hp, this.hpStep(target));
    target.hp -= loss;
    this.refund(target, p, loss);
    target.progress = target.hp / target.maxHp;
    if (target.hp <= 0) {
      target.sold = true;
      this.aiRemoved(target);
      this.refreshObstacles();
      e.order = null;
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
  // Gatherers load at the extractor, unload unloadRate ore per slow tick (native 0x4e6670 / 0x4e6a90).
  gather(e, t, p) {
    const order = e.order,
      source = this.entity(order.sourceId || order.targetId);
    if (source) order.sourceId = source.id;
    else if (e.cargo > 0) order.unloading = true;
    else {
      e.order = null;
      return;
    }
    if (e.cargo >= t.cargo || order.unloading) {
      // State 0x15 (0x401000): the depot search (0x4ca1a0 mode 0/1) runs at once, then every
      // 16 slow ticks until one is found; the depot is kept for the trip (state 0x16).
      let depot = this.entity(order.depotId);
      if (!depot || depot.hp <= 0 || depot.owner !== e.owner || depot.progress < 1 || this.locked(depot)) {
        order.depotId = 0;
        if (order.depotWait > 0) {
          order.depotWait--;
          return;
        }
        order.depotWait = 16;
        depot = this.entity(this.pathSearch(e, this.type(e).faction === 1 ? 1 : 0));
        if (!depot) return;
        order.depotId = depot.id;
      }
      order.unloading = true;
      // 0x4195f0: unload from the depot's nearest work cell with footprint value 3.
      if (this.serve(e, depot.type, depot.x, depot.y, [3])) {
        if (!this.dockAt(e, depot)) return;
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
          order.unloading = false;
          order.returning = false;
          order.depotId = 0;
          order.depotWait = 0;
          if (!source) e.order = null;
        }
      }
      return;
    }
    // 0x4190c0: load standing on a work cell with footprint value 3: beside scraps (N, E, S, W)
    // or on an extractor's corner output.
    if (!this.serve(e, source.type, source.x, source.y, [3])) return;
    if (source.type === SCRAPS) {
      // Facing 0x55eaf8 points the front at the scraps; the lights (animation 2) run while
      // it takes the scraps' ore rate per slow tick (0x4e6470 / 0x4ed6f0).
      const col = e.x < source.x ? 8 : e.x === source.x ? 4 : 0,
        row = e.y < source.y ? 2 : e.y === source.y ? 1 : 0;
      if (!this.dock(e, SCRAP_DOCK[col + row])) return;
      e.scrapTick = this.tickCount;
      const amount = Math.min(source.resource, t.cargo - e.cargo, this.type(source).oreRate);
      e.cargo += amount;
      e.ores[source.oreType ?? 2] += amount;
      source.resource -= amount;
      if (source.resource <= 0) {
        source.hp = 0;
        this.refreshObstacles();
        order.unloading = e.cargo > 0;
      } else
        source.hp = Math.max(1, Math.floor(source.resource / (this.type(source).scrapPerHp || 200)));
    } else if (source.owner === e.owner && source.progress >= 1 && EXTRACTORS.has(source.type)) {
      if (!this.dockAt(e, source)) return;
      // 0x4e6670: ore is loaded into the slot of the extractor's ore type.
      const { ore, oreType } = this.mine(source, this.type(source), t.cargo - e.cargo);
      e.cargo += ore;
      e.ores[oreType] += ore;
    }
    if (e.cargo >= t.cargo) order.unloading = false;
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
      const setting = p.maintenanceSetting ?? 100;
      let fixed = Math.floor((p.upkeep || 0) * 65536);
      if (setting) {
        const divisor = 900000 / setting, counts = [0, 0];
        for (const e of this.owned(p.id).filter(e => this.needsMaintenance(e))) {
          fixed += Math.floor(this.type(e).cost * 65536 / Math.floor(divisor));
          if (![0, 1, 25, 31].includes(e.type)) counts[this.type(e).faction === 1 ? 1 : 0]++;
        }
        for (const [faction, count] of counts.entries())
          fixed += Math.floor(count * count * [10240, 15360][faction] * 256 / divisor);
      }
      const due = Math.floor(fixed / 65536), available = Math.floor(p.credits);
      // Keep the fractional balance even when the integer bill cannot be paid.
      p.upkeep = (fixed % 65536) / 65536;
      this.creditOut(p.id, due);
      if (available > 0 && available >= due) {
        p.credits -= due;
        p.maintenance = setting;
      } else {
        p.maintenance = due ? Math.floor(setting * available / due) : 0;
        p.credits -= available;
      }
    }
  },
};
