// Building actions (Demolish, Self-Repair, Recycle Facility service) and the extra unit orders
// (Scatter, Retreat, Escort, Harass, Explore). Rates follow repair 0x4e20d0: maxHP / build ticks
// per 5 Hz tick, credits in proportion to the HP.
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS, BUILD_LIST, GATHERERS, distance } from './rules.mjs';
import { qi } from './ai-knowledge.mjs';

export const RECYCLE_FACILITY = 45;
// createEntity 0x4d1870 turns the automatic special ability on (flag 0x100000) for every
// entity; factories pass their own flag to the units they make (0x4e0900).
// Help range (+0x75) set by createEntity 0x4d1870: 100%, the Vampire 150%, none for Builders,
// Gatherers, Morphers and Marauders (they also get the Advanced Options bar disabled, 0x439cb0).
export const NO_HELP = new Set([0, 1, 25, 31]);
const VAMPIRE = 11,
  helpDefault = type => (NO_HELP.has(type) ? 0 : type === VAMPIRE ? 150 : 100);

export const orders = {
  hpStep(e) {
    return Math.max(1, Math.floor(e.maxHp / this.buildTicks(e)));
  },
  // Demolish: the building loses HP at the repair rate and returns its cost in proportion.
  demolish(id, owner = this.player) {
    const b = this.entity(id);
    if (!b || b.owner !== owner || !BUILDINGS.has(b.type)) return 'Select a building.';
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
      const loss = Math.min(b.hp, this.hpStep(b));
      b.hp -= loss;
      this.refund(b, p, loss);
      if (b.hp <= 0) {
        b.sold = true;
        this.aiRemoved(b);
        this.refreshObstacles();
      }
      return;
    }
    if (b.selfRepair && b.hp < b.maxHp) this.restore(b, p);
    if (b.type === RECYCLE_FACILITY) this.serviceVisitors(b, p);
  },
  // Credits for lost HP, keeping the fraction for the next tick.
  refund(e, p, loss) {
    const total = (e.refundCarry ?? 0) + (this.type(e).cost * loss) / e.maxHp,
      whole = Math.floor(total);
    p.credits += whole;
    e.refundCarry = total - whole;
  },
  // Restores HP at the repair rate for credits ∝ HP (stalls without credits).
  restore(e, p, speed = 1, price = 1) {
    const gain = Math.min(e.maxHp - e.hp, Math.floor(this.hpStep(e) * speed)),
      cost = Math.floor((this.type(e).cost * gain * price) / e.maxHp);
    if (cost > p.credits) return;
    p.credits -= cost;
    e.hp += gain;
  },
  // Units sent to a Recycle Facility are repaired (robots) or recycled for credits.
  sendToFacility(unitIds, facilityId, kind, owner = this.player) {
    const f = this.entity(facilityId);
    if (!f || f.owner !== owner || f.type !== RECYCLE_FACILITY) return 'Select a Recycle Facility.';
    let n = 0;
    for (const id of unitIds) {
      const u = this.entity(id);
      if (!u || u.owner !== owner || BUILDINGS.has(u.type)) continue;
      // Native order 0x47 (0x407860): only damaged, non-hologram robot units,
      // not already on a repair order; the facility has six occupied service slots.
      if (kind === 'repairUnit' && (this.type(u).faction !== 1 || u.hologram ||
        u.hp >= u.maxHp || u.order?.kind === 'repairUnit' ||
        this.entities.filter(e => e.hp > 0 && e.order?.targetId === f.id && e.repairFacility === f.id).length >= 6)) continue;
      u.order = { kind, targetId: f.id, x: f.x, y: f.y };
      this.pathTo(u, f);
      n++;
    }
    return n ? true : 'Choose a unit.';
  },
  serviceVisitors(f, p) {
    for (const u of this.entities) {
      // A repair order dropped or overwritten (auto-target, help call) ends state 0x41: clear
      // the stale admission marker so the unit returns to the visible/selection/targeting lists.
      if (u.repairFacility === f.id && u.order?.targetId !== f.id) delete u.repairFacility;
      if (u.hp <= 0 || u.order?.targetId !== f.id || distance(u, f) > 3) continue;
      if (u.order.kind === 'recycle') {
        const loss = Math.min(u.hp, this.hpStep(u));
        u.hp -= loss;
        this.refund(u, p, loss);
        if (u.hp <= 0) {
          u.sold = true;
          this.aiRemoved(u);
        }
      } else if (u.order.kind === 'repairUnit') {
        // Faster Repair (122) shortens the time by value / 16, Cheaper Repair (121) costs value
        // 8 instead of the Recycle Facility's 12 (0x4ee180).
        if (u.hp >= u.maxHp) this.releaseFromRepair(f, u);
        else {
          if (u.repairFacility !== f.id) {
            if (this.entities.filter(e => e.hp > 0 && e.order?.targetId === f.id && e.repairFacility === f.id).length >= 6)
              continue;
            u.repairFacility = f.id;
            // Native 0x4edfc0: cumulative admissions used by repair research priorities.
            p.repairsStarted = (p.repairsStarted ?? 0) + 1;
          }
          const faster =
              this.researchInfo && this.researched(f.owner, 122)
                ? 16 / this.researchInfo.get(122).value
                : 1,
            cheaper =
              this.researchInfo && this.researched(f.owner, 121)
                ? this.researchInfo.get(121).value / 12
                : 1;
          this.restore(u, p, faster, cheaper);
        }
      }
    }
  },
  // 0x4ee8f0: a released visitor leaves at the facility's exit cell (payload 0x358/0x35a) and
  // heads for its rally point (order 0x83) — the path both a completed repair and a dying
  // facility take (0x403c50 loops it until the visitor list is empty).
  releaseFromRepair(f, u) {
    u.order = null;
    delete u.repairFacility;
    const t = this.type(f),
      exit = this.freeCellNear(
        Math.round(f.x) + (t.spawnX || 0),
        Math.round(f.y) + (t.spawnY || 0),
        this.type(u).ground === false,
      );
    if (exit) {
      Object.assign(u, { x: exit.x, y: exit.y, path: [], seg: 0, from: null, next: null });
      this.refreshUnitCells();
    }
    if (f.rally) this.issue([u.id], 'move', f.rally, u.owner);
  },
  // Unit orders (HOT 22–26).
  // Scatter (order 0x18, 0x40d140): each unit runs to a cell from the 0x4cb170 flood fill, the
  // one fleeing uses.
  scatter(ids, owner = this.player) {
    for (const id of ids) {
      const u = this.entity(id),
        cell = u && u.owner === owner && !BUILDINGS.has(u.type) && this.fleeCell(u);
      if (cell) this.issue([id], 'move', cell, owner);
    }
  },
  // Retreat goes to each unit's retreat point (Advanced Options) or the main base.
  retreat(ids, owner = this.player) {
    const base = this.owned(owner).find(e => BUILDINGS.has(e.type)) ?? this.players[owner];
    for (const id of ids) {
      const home = this.entity(id)?.options?.point ?? base;
      this.issue([id], 'move', { x: home.x, y: home.y }, owner);
    }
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
  // Call for help (0x406aa0): the victim's units within its sight square (the victim included)
  // that are idle (flag 0x4000) and not already fighting or helping — or that
  // stand shooting something unable to shoot back while the attacker can hit them — able to hit
  // the attacker and in reach of it — attack range (+ range research) + help radius — attack it
  // (order 6), keeping their order to return to; an idle unit walks back to where it stood.
  // 0x415270, after the call for help: an idle ground unit standing still with nothing acquired
  // (+0x66200) flees (order 0x54 → Scatter, 0x40d140), then walks back — whether it cannot hit
  // its attacker or has it out of reach.
  fleeAttack(victim, attacker) {
    if (BUILDINGS.has(victim.type) || this.airborne(victim) || victim.order || victim.path?.length)
      return;
    if (victim.autoTarget?.hp > 0) return;
    this.flee(victim);
  },
  // Order 6: answering a call for help, with the interrupted order to return to.
  helping(h) {
    return h.order?.kind === 'attack' && !!h.order.resume;
  },
  // 0x405700 pathStatus of a unit standing with a target acquired (+0x66200): 1 when that target
  // can shoot back, 4 when not; 0 otherwise (idle, on the move, or busy with another order).
  fightStatus(h) {
    if (h.path?.length || this.stepping(h) || !this.eligible(h, h.autoTarget)) return 0;
    if (h.order && !this.helping(h) && !['attackMove', 'roam', 'stand', 'hold'].includes(h.order.kind))
      return 0;
    return this.weapons(h.autoTarget, h).length ? 1 : 4;
  },
  callForHelp(victim, attacker) {
    const r = this.type(victim).sightRange,
      ax = Math.round(attacker.x),
      ay = Math.round(attacker.y);
    for (const h of this.entities) {
      if (h.hp <= 0 || h.carriedBy || h.owner !== victim.owner || BUILDINGS.has(h.type)) continue;
      // Roaming and standing neutral Abominables answer too (flag 0x4000), unless fleeing
      // (state 0x1c); no Abominable answers against another (0x406aa0).
      // Status 4 answers whenever the attacker can hit it, even while already helping; otherwise
      // only units at rest with no order, not fighting or helping, answer (flag 0x4000, set when a
      // move ends and cleared by orders — attack-move 0x18 included — with pathStatus 0/2/3 and
      // order not 6); roaming and standing Abominables carry the flag too.
      const status = this.fightStatus(h);
      if (!(status === 4 && this.weapons(attacker, h).length) &&
        (status || this.helping(h) || (h.order && !['roam', 'stand'].includes(h.order.kind))))
        continue;
      if (h.abState === 0x1c || (h.type === 50 && attacker.type === 50) || h.hatch) continue;
      if (Math.abs(Math.round(h.x) - Math.round(victim.x)) > r) continue;
      if (Math.abs(Math.round(h.y) - Math.round(victim.y)) > r) continue;
      if ((Math.round(h.x) === ax && Math.round(h.y) === ay) || !this.canAttack(h, attacker))
        continue;
      // Reach is measured from where the helper stood when first called (+0x64/+0x65).
      const home = (this.helping(h) && h.order.home) || this.cellOf(h);
      if (!this.inRange(home, attacker, this.attackRange(h) + this.helpRadius(h))) continue;
      if (h.type === 50) {
        this.provoke(h);
        if (h.owner === 8) h.abState = 0x1b;
      }
      h.order = {
        kind: 'attack',
        targetId: attacker.id,
        x: attacker.x,
        y: attacker.y,
        // A unit already helping keeps the order and the cell it saved the first time.
        resume: this.helping(h)
          ? h.order.resume
          : (h.order ?? { kind: 'move', x: Math.round(h.x), y: Math.round(h.y) }),
        home,
      };
    }
  },
  // 0x415270 (damage): below +0x71 = retreat level · max HP / 100 a unit retreats once (flag 0x200000).
  checkRetreat(e) {
    if (BUILDINGS.has(e.type) || !e.options?.retreat || e.hp <= 0) return;
    const below = e.hp < Math.floor((e.options.retreat * e.maxHp) / 100);
    if (below && !e.retreating) this.retreat([e.id], e.owner);
    e.retreating = below;
  },
  // Return Ore (HOT 48 / 102): gatherers carrying ore head for a depot now.
  returnOre(ids, owner = this.player, depotId = 0) {
    const units = ids.map(id => this.entity(id)).filter(u => u?.owner === owner && GATHERERS.has(u.type));
    // A depot clicked (0x456a10): order 0x0f with it as target; with nothing loaded, STRING 408
    // and sound CONST 0x3a0.
    if (depotId && !units.some(u => u.cargo > 0)) {
      if (owner === this.player) this.sound(1);
      return "Can't return without load";
    }
    for (const u of units) {
      if (!(u.cargo > 0)) continue;
      u.order = { kind: 'gather', sourceId: u.order?.sourceId ?? null, unloading: true, depotId, returning: true };
      u.path = [];
    }
    return true;
  },

  // Demolish Buildings (Builder, HOT 30; native Builder state 0x10, 0x4e5810): the Builder docks
  // at the building like a repair and stays, taking it down at the same rate as construction,
  // in reverse (demolishTick, economy.mjs) — leaving stalls it, exactly like repair/construction.
  demolishWith(ids, targetId, owner = this.player) {
    const b = this.entity(targetId);
    if (!b || b.owner !== owner || !BUILDINGS.has(b.type)) return 'Choose a building.';
    let n = 0;
    for (const id of ids) {
      const u = this.entity(id);
      if (u?.owner !== owner || !BUILD_LIST[u.type]) continue;
      u.order = { kind: 'demolish', targetId: b.id, x: b.x, y: b.y };
      this.pathTo(u, b);
      n++;
    }
    return n ? true : 'Select a Builder.';
  },
  // Called from the 5 Hz update for units with an ongoing escort or harass order.
  followOrder(e) {
    const o = e.order;
    if (o.kind === 'escort') {
      const leader = this.entity(o.targetId);
      if (!leader) return (e.order = null);
      if (distance(e, leader) > 2.5 && !e.path.length) this.pathTo(e, leader);
    } else if (o.kind === 'harass') {
      if (e.path.length) return;
      const back = o.returning;
      o.returning = !back;
      this.pathTo(e, back ? { x: o.x, y: o.y } : o.origin);
    }
  },
  // Explore (order 0x17, 0x41aec0, every tick): standing at its order cell or stopped short, the
  // unit floods 24 steps (0x4ca1a0 mode 3) and heads for the best-scoring quad it reached, a
  // random one if none scores; aircraft reach every quad. It never ends by itself.
  exploreTick(e) {
    const o = e.order;
    if (e.path.length || this.stepping(e)) return;
    if (!this.pathSearch(e, 3, 0, 0, -24)) return;
    const P = this.pf(),
      W = this.map.width >> 3,
      H = this.map.height >> 3;
    let qx = this.random(W),
      qy = this.random(H),
      best = 0;
    for (let x = 0; x < W; x++)
      for (let y = 0; y < H; y++) {
        if (!P.quads[x * 32 + y]) continue;
        const v = this.exploreScore(e, x, y);
        if (best < v) [best, qx, qy] = [v, x, y];
      }
    let cell;
    if (this.type(e).ground === false) cell = { x: this.random(8) + qx * 8, y: this.random(8) + qy * 8 };
    else cell = this.reachedCellIn(qx, qy);
    [o.x, o.y] = [cell.x, cell.y];
    this.pathTo(e, cell);
  },
  // Native 0x420580: 0 for a quad the owner has explored; otherwise random(300), plus, for each
  // in-bounds neighbour of the 3×3 around it (the native compares both coordinates with the
  // width), 100 − 100 · the quad's known enemy fire at the unit's layer; plus 300 per quad
  // closer to the owner's base and 10 per cell closer to the unit.
  exploreScore(e, qx, qy) {
    const q = this.know(e.owner).quads[qi(qx, qy)];
    if (q.flags & 1) return 0;
    const W = this.map.width >> 3,
      ground = this.type(e).ground !== false;
    let v = this.random(300);
    for (let dx = -1; dx < 2; dx++)
      for (let dy = -1; dy < 2; dy++) {
        const x = qx + dx;
        if (x < 0 || qy + dy < 0 || x >= W || x >= this.map.height >> 3) continue;
        v += 100 - 100 * (ground ? q.eDpsG : q.eDpsA);
      }
    const base = this.players[e.owner],
      c = this.cellOf(e),
      dBase = Math.max(Math.abs((base.x >> 3) - qx), Math.abs((base.y >> 3) - qy)),
      dUnit = Math.max(Math.abs(c.x - qx * 8 - 4), Math.abs(c.y - qy * 8 - 4));
    return v + (W - dBase) * 300 + (this.map.width - dUnit) * 10;
  },
  // Native 0x4caf80: a random cell of the quad the last flood reached, else its centre.
  reachedCellIn(qx, qy) {
    const P = this.pf(),
      cells = [];
    for (let x = qx * 8; x < qx * 8 + 8; x++)
      for (let y = qy * 8; y < qy * 8 + 8; y++) if (P.dist[x * 256 + y] !== 0xffff) cells.push({ x, y });
    return cells[this.random(cells.length)] ?? { x: qx * 8 + 4, y: qy * 8 + 4 };
  },
};
