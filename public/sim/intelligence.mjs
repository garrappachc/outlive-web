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
// 0x484320 / 0x483ef0 roll capture for these; Open Sight and Steal Research spies never are.
const CAPTURABLE = new Set([0, 3, 4, 5]);
// STRING 255–272 (spied-on notices, 0x488510) and their CONST sounds by mission, identified spy.
const STRINGS = {
  255: 'Someone has entered our systems to spy on us',
  256: 'Someone has tried to enter our systems to spy on us',
  257: 'stole some information',
  259: 'stole one of our researches',
  260: 'is monitoring our troops',
  261: 'locked our buildings',
  262: 'disarmed our ICBM',
  263: 'redirected our ICBM',
  264: 'tried to steal some information',
  266: 'tried to steal one of our researches',
  267: 'tried to monitor our troops',
  268: 'tried to lock our buildings',
  269: 'tried to disarm our ICBM',
  270: 'tried to redirect our ICBM',
  271: 'accessed one of our researches',
  272: 'accessed some information',
};
const SPIED_SOUND = [0x410, 0x3ac, 0x414, 0x418, 0x41c],
  TRIED_SOUND = [0x428, 0x3ac, 0x42c, 0x430, 0x434];
const MAX_VIRUSES = 6; // Information Center payload 0x36d, HUD 0x426–0x431 six virus slots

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
      e => e.owner === owner && e.hp > 0 && INTEL_CENTERS.includes(e.type) && !this.isConstructionSite(e),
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
  // Native 0x484320 (human) / 0x483ef0 (robot). The target checks of 0x482730 that need the
  // clicked entity are made by the interface (ui/input.mjs spyAt).
  startMission(centerId, mission, target, at = null, owner = this.player) {
    const c = this.entity(centerId),
      p = this.players[owner],
      robot = p?.faction === 1,
      info = this.intelInfo?.missions[mission + (robot ? 6 : 0)];
    if (!c || c.owner !== owner || !INTEL_CENTERS.includes(c.type) || this.isConstructionSite(c) || !info)
      return 'Select an intelligence building.';
    if (c.spy) return 'A mission is already under way.';
    if (mission === 5 && !this.enemyIcbm(owner)) return 'No enemy ICBM was detected';
    const needsPlayer = mission !== 1 && mission !== 4 && mission !== 5;
    if (needsPlayer) {
      if (target === owner) return "Can't spy yourself";
      if (!this.players[target]) return 'Invalid target for spying';
      if (this.players[target].defeated) return "Can't spy eliminated players";
      if (mission === 3 && this.relation(target, owner) === 2) return "Can't monitor allied players";
    } else if (!at && (mission !== 5 || robot)) return 'Choose a region.';
    if (robot ? (c.viruses ?? 0) < info.cost : p.credits < info.cost)
      return robot ? 'Viruses not available' : 'Insufficient credits';
    if (robot) c.viruses -= info.cost;
    else p.credits -= info.cost;
    // One state byte (work +0x1d): a new mission replaces spy training or a stolen list.
    delete c.training;
    c.stolen = null;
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
  // Native 0x484790 (order 0x37): a mission under way is called off and its cost refunded.
  cancelMission(c) {
    if (!c.spy) return;
    this.players[c.owner].credits += this.intelInfo.missions[c.spy.mission].cost;
    c.spy = null;
  },
  createVirus(centerId, owner = this.player) {
    const c = this.entity(centerId),
      p = this.players[owner];
    if (!c || c.owner !== owner || c.type !== 46 || this.isConstructionSite(c)) return 'Select an Information Center.';
    if ((c.viruses ?? 0) + (c.virusQueue ?? 0) >= MAX_VIRUSES) return "Can't create any more viruses";
    if (p.credits < this.intelInfo.virusCost) return 'Insufficient credits';
    p.credits -= this.intelInfo.virusCost;
    if (!c.virusQueue) c.virusProgress = 0;
    c.virusQueue = (c.virusQueue ?? 0) + 1;
    return true;
  },
  // Native 0x488410 (order 0x39, HOT 426–431): a queued virus is refunded; cancelling the
  // first one also drops its progress.
  cancelVirus(centerId, slot, owner = this.player) {
    const c = this.entity(centerId);
    if (!c || c.owner !== owner || !(c.virusQueue > 0)) return;
    this.players[owner].credits += this.intelInfo.virusCost;
    if (slot === 0) c.virusProgress = 0;
    c.virusQueue--;
  },
  // Native 0x4efed0 (5 Hz): virus creation, spy missions and spy retraining progress by
  // ⌊efficiency·100/time⌋, complete at 25600. A mission or training also keeps the seconds
  // left (work +0x29) for the selection panel.
  advanceIntelligence(c) {
    const info = this.intelInfo,
      step = time => Math.floor((this.efficiency(c) * 100) / time),
      left = (progress, s) => Math.trunc((25600 - progress) / (s * 5 || 1));
    if (c.virusQueue > 0 && (c.virusProgress = (c.virusProgress ?? 0) + step(info.virusTime)) >= 25600) {
      c.virusProgress = 0;
      c.virusQueue--;
      c.viruses = (c.viruses ?? 0) + 1;
      if (c.owner === this.player) this.notify('Virus produced');
    }
    if (c.spy) {
      const { mission, target } = c.spy;
      // Missions against a player are refunded and called off once that player is eliminated.
      if ((mission === 0 || mission === 2 || mission === 3) && this.players[target]?.defeated) {
        this.players[c.owner].credits += info.missions[mission].cost;
        c.spy = null;
        if (c.owner === this.player) (this.notices ??= []).push({ kind: 'espionage', lab: c.id, aborted: true });
        return;
      }
      const s = step(info.missions[mission].time);
      c.spy.progress += s;
      c.secondsLeft = left(c.spy.progress, s);
      if (c.spy.progress >= 25600) this.resolveMission(c);
    } else if (c.training !== undefined) {
      const s = step(info.trainingTime);
      c.training += s;
      c.secondsLeft = left(c.training, s);
      if (c.training >= 25600) {
        delete c.training;
        if (c.owner === this.player) this.notify('Spy available');
      }
    } else if (c.stolen) this.pruneStolen(c);
  },
  // Native 0x508140: researches the target has that the spy's player could research now, of the
  // spying building's race, in research order.
  stealableResearch(owner, target, faction) {
    return [...this.researchInfo.values()]
      .filter(r => r.faction === faction && this.researched(target, r.id) && this.researchable(owner, r.id))
      .map(r => r.id)
      .sort((a, b) => a - b);
  },
  // Native 0x486160 (state 3, 5 Hz): researches the player has meanwhile completed leave the
  // list; an emptied list ends the choice with STRING 237.
  pruneStolen(c) {
    c.stolen = c.stolen.filter(id => !this.researched(c.owner, id));
    if (c.stolen.length) return;
    c.stolen = null;
    if (c.owner === this.player) this.notify('The list of stolen researches has become obsolete');
  },
  // Native 0x486010 (order 0x36): the chosen research is completed and fully paid; a theft from a
  // non-allied player tallies the outgoing/incoming success for 0x5087d0.
  chooseStolen(centerId, id, owner = this.player) {
    const c = this.entity(centerId);
    if (!c || c.owner !== owner || !c.stolen?.includes(id)) return 'Invalid research.';
    const p = this.players[owner],
      target = c.stolenFrom;
    p.research.push(id);
    if (id === 26) this.icbmResearched(owner);
    (p.researchPaid ??= {})[id] = this.researchInfo.get(id).cost;
    if (target === this.player) this.spiedOn(owner, 2, p.faction === 1, true, true, true);
    if (this.relation(owner, target) !== 2) {
      (p.intelStats ??= [0, 0, 0, 0])[0]++;
      (this.players[target].intelStats ??= [0, 0, 0, 0])[2]++;
    }
    c.stolen = null;
    if (owner === this.player) this.notify(`Stolen research: ${this.researchInfo.get(id).name}.`);
    return true;
  },
  // Native 0x488510: what the spied-on player is told, with its CONST sound. An unidentified
  // spy (+0x28 clear) leaves STRING 255 / 256; otherwise "<spy's player> <STRING 257+k / 264+k>"
  // (k from 0x55dd88: the mission, 6 for Redirect ICBM). Allies who spied for information get
  // STRING 272, for a research STRING 271 once it is taken (`taken`, from 0x486010).
  spiedOn(spy, mission, robot, success, identified, taken = false) {
    const k = robot && mission === 5 ? 6 : mission,
      who = `Player ${spy + 1} `,
      ally = this.relation(spy, this.player) === 2;
    let text, sound;
    if (ally && mission === 0) [text, sound] = [who + STRINGS[272], 0x444];
    else if (ally && mission === 2) {
      if (!taken) return;
      [text, sound] = [who + STRINGS[271], 0x440];
    } else if (!identified && mission !== 2 && mission !== 5 && !(mission === 4 && success))
      [text, sound] = success ? [STRINGS[255], 0x408] : [STRINGS[256], 0x40c];
    else
      [text, sound] = [
        who + STRINGS[(success ? 257 : 264) + k],
        mission === 5
          ? (success ? 0x420 : 0x438) + (robot ? 4 : 0)
          : (success ? SPIED_SOUND : TRIED_SOUND)[mission],
      ];
    this.notify(text, sound);
  },
  // Native 0x484800.
  resolveMission(c) {
    const { mission, target, success, captured: identified } = c.spy,
      // ICBM spies are rolled for capture but always come back (case 5 resets the state).
      captured = c.spy.captured && mission !== 5,
      at = { x: c.spy.x, y: c.spy.y },
      mine = c.owner === this.player,
      robot = this.players[c.owner].faction === 1,
      info = this.intelInfo;
    c.spy = null;
    // Native 0x484800: outgoing success/failure and incoming success/failure
    // counters feed 0x5087d0's intelligence research priorities. Regional Open
    // Sight has no opposing player; Lock Buildings counts each affected owner;
    // Steal Research tallies only when a research is chosen (0x486010).
    const opponents = mission === 4
      ? [...new Set(this.entities.filter(e => e.hp > 0 && e.owner < 8 && e.owner !== c.owner &&
          BUILDINGS.has(e.type) && distance(e, at) <= info.lockRadius).map(e => e.owner))]
      : mission === 1 || mission === 2 ? [] : this.players[target] && target !== c.owner ? [target] : [];
    if (opponents.length) {
      const stats = this.players[c.owner].intelStats ??= [0, 0, 0, 0];
      stats[success ? 0 : 1]++;
      for (const owner of opponents) {
        const other = this.players[owner].intelStats ??= [0, 0, 0, 0];
        other[success ? 2 : 3]++;
      }
    }
    if (captured && this.players[c.owner].faction === 0) c.training = 0;
    // A human spy's player hears CONST 0x3c0 whatever the outcome (0x484800 cases 0–5).
    if (mine && !robot) this.notify(null, 0x3c0);
    const icbmOwner = mission === 5 ? this.enemyIcbm(c.owner)?.owner : undefined,
      spied = mission === 4 ? opponents : mission === 5 ? [icbmOwner] : mission === 1 ? [] : [target];
    if (spied.includes(this.player) && !(mission === 2 && success && this.stealableResearch(c.owner, target, this.type(c).faction).length))
      this.spiedOn(c.owner, mission, robot, success, identified);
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
    let report,
      found,
      stolen = -1;
    // Native 0x431d00 kind 5: the target's name, credits, aircraft/ground units, buildings less
    // towers/towers (Defense Tower, Defense and Anti-Aircraft Cannon), and the players other than
    // it still in the game that it isn't at war with.
    if (mission === 0 && mine) {
      const towers = this.typeCount(0x12, target) + this.typeCount(0x2a, target) + this.typeCount(0x2b, target);
      report = {
        name: this.playerName(target),
        credits: Math.floor(this.players[target].credits),
        air: this.typeCount(0x35, target),
        ground: this.typeCount(0x34, target),
        buildings: this.typeCount(0x36, target) - towers,
        towers,
        allies: this.players
          .filter(q => q.id !== target && !q.defeated && this.relation(target, q.id) !== 0)
          .map(q => ({
            name: this.playerName(q.id),
            color: q.color ?? q.id,
            faction: q.faction ?? 0,
            ally: this.relation(target, q.id) === 2,
          })),
      };
    }
    if (mission === 1)
      // ponytail: the radar effect's lifetime (0x54, 50 ticks) is used as the reveal time.
      (this.reveals ??= []).push({ owner: c.owner, ...at, r: info.sightRadius, until: until(50) });
    // Steal Research (state 3): the player picks one of the stealable researches (0x488c00).
    if (mission === 2) {
      const list = this.stealableResearch(c.owner, target, this.type(c).faction);
      stolen = list.length;
      found = stolen > 0;
      if (found) {
        c.stolen = list;
        c.stolenFrom = target;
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
          this.setParalysis(b, info.lockTime);
    // Disarm (human, case 5) removes the missile; Redirect (robot, case 0xb) makes it the spy's and
    // sends it to the region chosen for the mission.
    if (mission === 5) {
      const icbm = this.enemyIcbm(c.owner);
      if (icbm && this.players[c.owner].faction === 1) this.redirectIcbm(icbm, c.owner, at);
      else if (icbm) {
        // The launcher's AI learns its strike failed (event 0x14 off the target).
        this.aiEvent(icbm.owner, 0x14, icbm.id, 0, 0);
        this.removeIcbm(icbm);
      }
    }
    if (mine) {
      if (mission !== 0 && mission !== 2) this.notify('Espionage Completed');
      (this.notices ??= []).push({ kind: 'espionage', lab: c.id, mission, success, captured, robot, found, report });
    }
    this.aiEvent(c.owner, 0xe, 1, stolen, c.id);
    // A completed mission aimed at a place gets a green ping there (0x484800).
    if (mine && (mission === 1 || mission === 4)) this.ping(at.x, at.y, true, null, true);
  },
  // Open Sight regions and monitored players add to the player's vision.
  intelVision(owner) {
    const cells = [];
    this.reveals = (this.reveals ?? []).filter(r => r.ticks !== undefined || r.until > this.tickCount);
    // Allies' effects count too (0x4f3830 adds types 0x54/0x88).
    for (const r of this.reveals) if (this.relation(r.owner, owner) === 2) cells.push(r);
    // Mine radar starts at zero and is updated by 0x4f24e0 each fast tick.
    // Old saves lack the stored radius; recover it from their research state.
    if (this.researchInfo)
      for (const m of this.mines ?? []) {
        const r = m.radar ?? ((m.freeze || this.researched(this.researchOwner(m), 29)) ? this.researchInfo.get(29).value & 255 : 0);
        if (this.sightShared(m.owner, owner) && r) cells.push({ x: m.x, y: m.y, r });
      }
    // No separate monitor radius exists in INTELLIGENCE; each unit/building contributes its own
    // sight range, exactly as it would for its owner (0x484800 sets no special-cased value).
    // An ally's monitored players count too (0x439a70 on allying).
    for (const a of this.players)
      if (this.relation(a.id, owner) === 2)
        for (const [target, until] of Object.entries(a.monitoring ?? {}))
          if (until > this.tickCount)
            for (const e of this.owned(Number(target)))
              cells.push({ x: e.x, y: e.y, r: this.type(e).sightRange ?? 0 });
    return cells;
  },
};
