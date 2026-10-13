// Espionage from the Intelligence Center (human spies) and Information Center (robot viruses),
// native 0x480fc0–0x4882xx, building tick 0x4efed0, data section INTELLIGENCE.
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS, distance } from './rules.mjs';

export const INTEL_CENTERS = [21, 46];
export const MISSIONS = ['stealInfo', 'sight', 'stealResearch', 'monitor', 'lock', 'icbm'];
// Intelligence / Counter-Intelligence levels 1–5 per faction (research ids, 0x507e10/0x507e70).
const INTEL = [
  [65, 66, 67, 68, 69],
  [142, 143, 144, 145, 146],
];
const COUNTER = [
  [70, 71, 72, 73, 74],
  [147, 148, 149, 150, 151],
];
const CAPTURABLE = new Set([0, 2, 3, 4]); // 0x484800: sight and ICBM spies are never captured
const MAX_VIRUSES = 6; // HUD 0x426–0x431 shows six virus slots

export const intelligence = {
  initIntelligence(data) {
    this.intelInfo = data;
  },
  // Highest researched level's value, 100 without one (0x507fa0 / 0x508010).
  levelValue(owner, table) {
    const faction = this.players[owner]?.faction ?? 0;
    for (const id of [...table[faction]].reverse())
      if (this.researched(owner, id)) return this.researchInfo.get(id).value;
    return 100;
  },
  intelCenter(owner) {
    return this.entities.find(
      e => e.owner === owner && e.hp > 0 && INTEL_CENTERS.includes(e.type) && e.progress >= 1,
    );
  },
  // Counter-intelligence only works while the target's centre runs (not locked).
  counterValue(owner) {
    const c = this.intelCenter(owner);
    return c && !this.locked(c) ? this.levelValue(owner, COUNTER) : 100;
  },
  // Native 0x482410: base · intelligence · counter-intelligence / 10000 (Open Sight ignores
  // the target; Lock Buildings uses the strongest counter-intelligence in the region).
  missionChance(owner, mission, target, at) {
    const robot = this.players[owner]?.faction === 1,
      base = this.intelInfo.missions[mission + (robot ? 6 : 0)].chance,
      intel = this.levelValue(owner, INTEL);
    if (mission === 1) return Math.floor((base * intel) / 100);
    // ICBM missions use the counter-intelligence of the missile's owner (0x482410 case 5).
    if (mission === 5) {
      const icbm = this.enemyIcbm(owner);
      return icbm
        ? Math.floor((base * intel * this.counterValue(icbm.owner)) / 10000)
        : Math.floor((base * intel) / 100);
    }
    if (mission === 4) {
      const owners = new Set(
        this.entities
          .filter(
            e =>
              e.hp > 0 &&
              BUILDINGS.has(e.type) &&
              e.owner < 8 &&
              e.owner !== owner &&
              distance(e, at) <= this.intelInfo.lockRadius,
          )
          .map(e => e.owner),
      );
      return Math.min(
        100,
        ...[...owners].map(o => Math.floor((base * intel * this.counterValue(o)) / 10000)),
      );
    }
    return Math.floor((base * intel * this.counterValue(target)) / 10000);
  },
  startMission(centerId, mission, target, at = null, owner = this.player) {
    const c = this.entity(centerId),
      p = this.players[owner],
      robot = p?.faction === 1,
      info = this.intelInfo?.missions[mission + (robot ? 6 : 0)];
    if (!c || c.owner !== owner || !INTEL_CENTERS.includes(c.type) || c.progress < 1 || !info)
      return 'Select an intelligence building.';
    if (c.spy) return 'A mission is already under way.';
    if (mission === 5 && !this.enemyIcbm(owner)) return 'No ICBM has been launched.';
    const needsPlayer = mission !== 1 && mission !== 4 && mission !== 5;
    if (needsPlayer) {
      if (target === owner) return "Can't spy yourself";
      if (!this.players[target] || this.players[target].defeated) return "Can't spy this player";
      if (mission === 2 && this.players[target].faction !== p.faction)
        return "Can't steal research from another race";
    } else if (!at && (mission !== 5 || robot)) return 'Choose a region.';
    if (robot ? (c.viruses ?? 0) < info.cost : p.credits < info.cost)
      return robot ? 'Viruses not available' : 'Not enough credits.';
    if (robot) c.viruses -= info.cost;
    else p.credits -= info.cost;
    c.spy = {
      mission,
      target,
      x: at?.x,
      y: at?.y,
      progress: 0,
      success: this.random(100) < this.missionChance(owner, mission, target, at),
      captured: CAPTURABLE.has(mission) && this.random(101) < this.intelInfo.captureChance,
    };
    if (robot) this.resolveMission(c); // viruses act at once (no spy time)
    return true;
  },
  cancelMission(c) {
    c.spy = null;
  },
  createVirus(centerId, owner = this.player) {
    const c = this.entity(centerId),
      p = this.players[owner];
    if (!c || c.owner !== owner || c.type !== 46 || c.progress < 1) return 'Select an Information Center.';
    if ((c.viruses ?? 0) + (c.virusQueue ?? 0) >= MAX_VIRUSES) return "Can't create any more viruses";
    if (p.credits < this.intelInfo.virusCost) return 'Not enough credits.';
    p.credits -= this.intelInfo.virusCost;
    c.virusQueue = (c.virusQueue ?? 0) + 1;
    return true;
  },
  // Native 0x4efed0 (5 Hz): virus creation, spy missions and spy retraining progress by
  // efficiency·100/time, complete at 25600.
  advanceIntelligence(c) {
    const step = time => (this.efficiency(c) * 100) / time;
    if (c.virusQueue > 0 && (c.virusProgress = (c.virusProgress ?? 0) + step(this.intelInfo.virusTime)) >= 25600) {
      c.virusProgress = 0;
      c.virusQueue--;
      c.viruses = (c.viruses ?? 0) + 1;
      if (c.owner === this.player) this.notify('Virus created.');
    }
    if (c.training !== undefined && (c.training += step(this.intelInfo.trainingTime)) >= 25600) {
      delete c.training;
      if (c.owner === this.player) this.notify('A new spy is ready.');
    }
    if (c.spy && (c.spy.progress += step(this.intelInfo.missions[c.spy.mission].time)) >= 25600)
      this.resolveMission(c);
  },
  // Native 0x484800.
  resolveMission(c) {
    const { mission, target, success, captured } = c.spy,
      at = { x: c.spy.x, y: c.spy.y },
      mine = c.owner === this.player,
      robot = this.players[c.owner].faction === 1,
      info = this.intelInfo;
    c.spy = null;
    // Native 0x484800: outgoing success/failure and incoming success/failure
    // counters feed 0x5087d0's intelligence research priorities. Regional Open
    // Sight has no opposing player; Lock Buildings counts each affected owner.
    const opponents = mission === 4
      ? [...new Set(this.entities.filter(e => e.hp > 0 && e.owner < 8 && e.owner !== c.owner &&
          BUILDINGS.has(e.type) && distance(e, at) <= info.lockRadius).map(e => e.owner))]
      : mission === 1 ? [] : this.players[target] && target !== c.owner ? [target] : [];
    if (opponents.length) {
      const stats = this.players[c.owner].intelStats ??= [0, 0, 0, 0];
      stats[success ? 0 : 1]++;
      for (const owner of opponents) {
        const other = this.players[owner].intelStats ??= [0, 0, 0, 0];
        other[success ? 2 : 3]++;
      }
    }
    if (captured && this.players[c.owner].faction === 0) c.training = 0;
    if (target === this.player && mission !== 1)
      this.notify(
        success ? 'Someone has entered our systems to spy on us' : 'Someone has tried to enter our systems to spy on us',
      );
    if (!success) {
      if (mine) {
        this.notify(captured ? 'Our spy has been discovered and FAILED his mission. He has been CAPTURED.' : 'Our spy has been discovered and FAILED his mission.');
        // Native 0x431d00/0x431280: the drop-down summary (STRING 302 "Espionage Completed").
        (this.notices ??= []).push({ kind: 'espionage', lab: c.id, mission, success, captured, robot });
      }
      // The computer player learns the outcome (0x45ca60 event 0xe).
      this.aiEvent(c.owner, 0xe, 0, -1);
      return;
    }
    const until = ticks => this.tickCount + ticks * 3;
    let detail, found;
    if (mission === 0 && mine) {
      const p = this.players[target],
        own = this.owned(target);
      detail =
        `${p.name ?? `Player ${target + 1}`}: ${Math.floor(p.credits)} credits, ` +
        `${own.filter(e => !BUILDINGS.has(e.type)).length} units, ${own.filter(e => BUILDINGS.has(e.type)).length} buildings.`;
      this.notify(detail);
    }
    if (mission === 1)
      // ponytail: the radar effect's lifetime (0x54, 50 ticks) is used as the reveal time.
      (this.reveals ??= []).push({ owner: c.owner, ...at, r: info.sightRadius, until: until(50) });
    if (mission === 2) {
      const theirs = this.players[target].research.filter(
        id =>
          !this.researched(c.owner, id) &&
          this.researchInfo.get(id)?.faction === (this.players[c.owner].faction ?? 0),
      );
      found = theirs.length > 0;
      if (found) {
        const id = theirs[this.random(theirs.length)];
        this.players[c.owner].research.push(id);
        if (mine) this.notify(`Stolen research: ${this.researchInfo.get(id).name}.`);
      }
    }
    if (mission === 3) (this.players[c.owner].monitoring ??= {})[target] = until(info.monitorTime);
    if (mission === 4)
      for (const b of this.entities)
        if (
          b.hp > 0 &&
          BUILDINGS.has(b.type) &&
          b.owner < 8 &&
          b.owner !== c.owner &&
          !INTEL_CENTERS.includes(b.type) &&
          distance(b, at) <= info.lockRadius
        )
          b.lockedUntil = until(info.lockTime);
    // Disarm (human, case 5) removes the missile; Redirect (robot, case 0xb) makes it the spy's and
    // sends it to the region chosen for the mission.
    if (mission === 5) {
      const icbm = this.enemyIcbm(c.owner);
      if (icbm && this.players[c.owner].faction === 1) this.redirectIcbm(icbm, c.owner, at);
      else if (icbm) this.removeIcbm(icbm);
    }
    if (mine) {
      if (mission !== 0 && mission !== 2) this.notify('Espionage Completed');
      (this.notices ??= []).push({ kind: 'espionage', lab: c.id, mission, success, captured, robot, found, detail });
    }
    this.aiEvent(c.owner, 0xe, 1, mission === 2 ? +found : -1);
    // A completed mission aimed at a place gets a green ping there (0x484800).
    if (mine && (mission === 1 || mission === 4)) this.ping(at.x, at.y, true, null, true);
  },
  // Buildings paralysed by Lock Buildings stop working (0x486ab0 sets +0x85).
  locked(e) {
    return (e.lockedUntil ?? 0) > this.tickCount;
  },
  // Open Sight regions and monitored players add to the player's vision.
  intelVision(owner) {
    const cells = [];
    this.reveals = (this.reveals ?? []).filter(r => r.until > this.tickCount);
    for (const r of this.reveals) if (r.owner === owner) cells.push(r);
    // Radar for the Mines (29): own mines watch a radius of the research's value around them.
    if (this.researchInfo && this.researched(owner, 29))
      for (const m of this.mines ?? [])
        if (m.owner === owner && !m.freeze) cells.push({ x: m.x, y: m.y, r: this.researchInfo.get(29).value });
    // No separate monitor radius exists in INTELLIGENCE; each unit/building contributes its own
    // sight range, exactly as it would for its owner (0x484800 sets no special-cased value).
    for (const [target, until] of Object.entries(this.players[owner]?.monitoring ?? {}))
      if (until > this.tickCount)
        for (const e of this.owned(Number(target)))
          cells.push({ x: e.x, y: e.y, r: this.type(e).sightRange ?? 0 });
    return cells;
  },
};
