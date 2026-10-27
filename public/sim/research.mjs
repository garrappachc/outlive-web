// Research state, laboratories and research effects (native 0x505ee0–0x50ad70, 0x4ef6c0).
// Methods of Simulation (mixed into its prototype in simulation.mjs).
import { BUILDINGS } from './rules.mjs';
import { researchScore } from './research-choice.mjs';

// Native table 0x5604c4: the research that unlocks each type (−1: always available).
export const TYPE_RESEARCH = [
  14, 15, 16, 18, 20, 19, 22, 24, 17, 21, 23, 35, 1, 5, 6, 8, 9, 10, 7, 2, 4, 3, 12, 13, 11, 94, 96,
  98, 99, 101, 103, 95, 97, 100, 102, 104, 81, 85, 86, 89, 90, 91, 87, 88, 82, 84, 83, 92, 93,
];
// Damage ×value/256 by projectile type (0x4da650).
const DAMAGE = {
  64: 56,
  163: 56,
  202: 56,
  203: 56,
  66: 57,
  68: 57,
  70: 63,
  74: 63,
  104: 63,
  106: 63,
  76: 62,
  81: 58,
  128: 131,
  132: 131,
  138: 131,
  130: 132,
  165: 132,
  151: 133,
  168: 120,
};
// +value for the record's listed types: armor 0x415270, range 0x4da650, MOVE speed index
// 0x4c7930, power supply 0x4d4180.
const BONUS = {
  armor: [53, 54, 55, 134, 135],
  range: [46, 60, 61, 124, 141],
  speed: [59, 64, 138, 139, 140],
  power: [50, 51, 52, 128, 129, 130],
};
// Ore rate ×value/16, the first researched tier of each group wins (0x4ee180 / 0x4edbb0).
const ORE = [[48, 47], [49], [126, 125], [127]];
const CANNON_REPETITION = 123,
  AIR_AIR_MISSILE = 43,
  FIGHTER = 10,
  LABS = [19, 44];
// Research tiers are paid as they progress; research percent is the player's investment (0xdcfe).

export const research = {
  initResearch(records) {
    // 0x505ee0: catalogue-wide average cost per minute for budget warnings.
    const duration = records.reduce((sum, r) => sum + r.time, 0);
    this.researchCostPerMinute = duration
      ? Math.floor(records.reduce((sum, r) => sum + r.cost, 0) * 300 / duration) : 0;
    this.researchInfo = new Map(records.map(r => [r.id, r]));
    // 0x506040: "Map defaults" takes each player's state from its map record (+0x4c: 0
    // available, 1 researched, else not available), the other game types the records' own.
    for (const p of this.players) {
      if (p.research) continue;
      const own = !this.gameType && p.stances ? this.map.players[p.id]?.researchState : null;
      p.research = records.filter(r => (own ? own[r.id] === 1 : r.researched)).map(r => r.id);
      if (own) p.researchOff = records.filter(r => own[r.id] > 1).map(r => r.id);
    }
  },
  // 0x5071b0 bit 0 (also required by isResearchComplete 0x507ba0's callers).
  researchEnabled(owner, id) {
    return !!this.researchInfo?.get(id)?.available && !this.players[owner]?.researchOff?.includes(id);
  },
  researched(owner, id) {
    return !this.researchInfo ||
      (!!this.players[owner]?.research?.includes(id) && !this.players[owner].researchOff?.includes(id));
  },
  // Entity +0x44 is preserved by a temporary controller change (0x4dcd70).
  // Domination changes +0x43; movement, weapon and armour research still use +0x44.
  researchOwner(e) {
    return e.originalOwner ?? e.owner;
  },
  unlocked(owner, type) {
    const id = type === 50 ? 25 : TYPE_RESEARCH[type];
    return id === undefined || id < 0 || this.researched(owner, id);
  },
  // Native 0x5071b0 bit 4: available, not researched, every prerequisite researched.
  researchable(owner, id) {
    const r = this.researchInfo?.get(id);
    return (
      !!r &&
      this.researchEnabled(owner, id) &&
      !this.researched(owner, id) &&
      r.prerequisites.every(q => !this.researchEnabled(owner, q) || this.researched(owner, q)) &&
      !this.entities.some(e => e.owner === owner && e.hp > 0 && e.researching?.id === id)
    );
  },
  // Every research runs at the faction's laboratory: only the Research Lab and Tech Center
  // open the research pages (0x43a000 modes 8–14, 0x50ae90), listed per building or unit.
  researchSite(r, type) {
    return type === LABS[r.faction];
  },
  researchOptions(e) {
    if (!this.researchInfo || !BUILDINGS.has(e.type) || this.isConstructionSite(e)) return [];
    return [...this.researchInfo.values()].filter(
      r => r.faction === this.type(e).faction && this.researchSite(r, e.type),
    );
  },
  startResearch(buildingId, id, owner = this.player) {
    const e = this.entity(buildingId),
      r = this.researchInfo?.get(id);
    if (!e || e.owner !== owner || !r || !this.researchSite(r, e.type))
      return 'Cannot research here.';
    if (e.researching) return 'Already researching.';
    if (!this.researchable(owner, id)) return 'Research unavailable.';
    this.recordResearchChoice(e, id);
    e.researching = { id };
    return true;
  },
  // Native 0x5081f0 / 0x508630: a scientist's goal may need prerequisites;
  // research the available candidate with the highest base priority first.
  nextResearchFor(owner, goal) {
    const r = this.researchInfo?.get(goal);
    if (!r) return 0;
    return [goal, ...r.prerequisites].map(id => this.researchInfo.get(id))
      .filter(r => r && this.researchable(owner, r.id))
      .sort((a, b) => (b.priority ?? b.icon) - (a.priority ?? a.icon))[0]?.id ?? 0;
  },
  startResearchGoal(buildingId, goal, owner = this.player) {
    const e = this.entity(buildingId), r = this.researchInfo?.get(goal);
    if (!e || e.owner !== owner || !r || !this.researchSite(r, e.type) || this.isConstructionSite(e))
      return 'Cannot research here.';
    if (e.researching) return 'Already researching.';
    const id = this.nextResearchFor(owner, goal);
    if (!id) return 'Research unavailable.';
    this.recordResearchChoice(e, goal);
    e.researching = { id, goal };
    return true;
  },
  recordResearchChoice(e, goal) {
    // 0x509870 remembers when the player chooses something other than the suggestion.
    const suggested = this.suggestResearch(e);
    if (suggested && suggested !== goal) {
      const declined = this.players[e.owner].researchDeclined ??= {};
      declined[suggested] = Math.min(15, (declined[suggested] ?? 0) + 1);
    }
  },
  // Stop Research (HOT 327, order 0x22): the new order's cleanup (0x40c550, state 0x32) also
  // turns Auto-Research off.
  stopResearch(buildingId, owner = this.player) {
    const e = this.entity(buildingId);
    if (e?.owner !== owner) return;
    e.researching = null;
    e.autoResearch = false;
  },
  // Native 0x4ef6c0 (5 Hz): progress cost·efficiency·percent/time per tick, paid in whole
  // credits as it accrues; stalls while the player cannot pay. Progress is kept per player and
  // research (0x507a30), so a stopped research resumes where it was.
  advanceResearch(e, p) {
    const goal = e.researching.goal,
      r = this.researchInfo.get(e.researching.id),
      paid = this.researchPaid(e.owner, r.id),
      next = Math.min(
        r.cost,
        paid + (r.cost * this.efficiency(e) * (p.researchPercent ?? 100)) / 100 / 256 / r.time,
      ),
      due = Math.floor(next) - Math.floor(paid);
    if (p.credits < due) return;
    this.spend(p.id, due, 4);
    (p.researchPaid ??= {})[r.id] = next;
    if (next < r.cost) return;
    p.research.push(r.id);
    if (r.id === 26) this.icbmResearched(e.owner);
    e.researching = null;
    // "Research Completed: <name>" always goes to the Messages history; it is also a message line
    // when the lab carries on (next prerequisite or Auto-Research), and otherwise the
    // communication display (0x431d00) shows instead.
    const mine = e.owner === this.player,
      done = `Research Completed: ${r.name}`;
    const prerequisite = goal && this.nextResearchFor(e.owner, goal);
    if (prerequisite) {
      e.researching = { id: prerequisite, goal };
      if (mine) {
        this.notify(done, undefined, true);
        this.sound(this.type(e).faction ? 420 : 419); // CONST 0x3bc
      }
      return;
    }
    // Auto-Research takes the next one; otherwise, or when nothing is left, it switches off and
    // the player gets the communication display with the scientist's suggestion (0x431d00).
    const following = e.autoResearch ? this.suggestResearch(e) : 0;
    if (following) this.startResearchGoal(e.id, following, e.owner);
    else e.autoResearch = false;
    if (mine) {
      if (following) this.notify(done, undefined, true);
      else this.notify(null, undefined, done);
      this.sound(this.type(e).faction ? 420 : 419); // CONST 0x3bc
      if (!following && !this.players[e.owner].noAdvice)
        (this.notices ??= []).push({ lab: e.id, research: r.id, suggest: this.suggestResearch(e) });
    }
  },
  // Native 0x508700 / 0x5087d0: highest adjusted priority; base priority breaks ties.
  suggestResearch(e) {
    this.rememberMines(e.owner);
    let best = null, score = 0;
    const counts = new Map();
    for (const r of this.researchOptions(e).sort((a, b) => a.id - b.id)) {
      if (!this.researchEnabled(e.owner, r.id) || this.researched(e.owner, r.id)) continue;
      const value = researchScore(this, e.owner, r, counts);
      if (value > score || (value === score && (r.priority ?? r.icon) > (best?.priority ?? best?.icon ?? 0))) {
        best = r;
        score = value;
      }
    }
    return best?.id ?? 0;
  },
  // Native 0x420210: mine knowledge keeps its last observed owner, including mines
  // replaced by extraction buildings. 0x420540 counts known neutral mines.
  rememberMines(owner) {
    const known = this.players[owner].knownMines ??= {},
      own = this.owned(owner);
    for (const m of this.entities)
      if (m.hp > 0 && [16, 17, 40, 41, 255].includes(m.type) && this.canSee(owner, m, own))
        known[`${Math.round(m.x)},${Math.round(m.y)}`] = { owner: m.owner };
  },
  autoResearch(e) {
    const next = this.suggestResearch(e);
    if (next) this.startResearchGoal(e.id, next, e.owner);
  },
  researchPaid(owner, id) {
    return this.players[owner]?.researchPaid?.[id] ?? 0;
  },
  researchBonus(e, kind) {
    let sum = 0;
    for (const id of BONUS[kind])
      if (this.researched(this.researchOwner(e), id) && this.researchInfo?.get(id)?.types.includes(e.type))
        sum += this.researchInfo.get(id).value;
    return sum;
  },
  damageFactor(e, projectile) {
    const id = DAMAGE[projectile];
    return id && this.researchInfo && this.researched(this.researchOwner(e), id)
      ? this.researchInfo.get(id).value / 256
      : 1;
  },
  oreFactor(e) {
    for (const group of ORE)
      for (const id of group)
        if (this.researchInfo?.get(id)?.types.includes(e.type) && this.researched(e.owner, id))
          return this.researchInfo.get(id).value / 16;
    return 1;
  },
  // Builder Improvement (27): human building work (construction, repair, demolition) takes
  // payload 0x232 · value / 16 ticks (0x4e38c0 / 0x4ee180).
  buildTicks(e) {
    const t = this.type(e),
      r = this.researchInfo?.get(27);
    return t.faction === 0 && BUILDINGS.has(e.type) && r && this.researched(this.researchOwner(e), 27)
      ? Math.max(1, (t.productionTicks * r.value) >> 4)
      : Math.max(1, t.productionTicks);
  },
  attackRange(e) {
    return (this.heroOf(e)?.range ?? this.type(e).attackRange) + this.researchBonus(e, 'range');
  },
  // Cannon Repetition shortens the Defense/Anti-Aircraft Cannon delay to value/16.
  fireDelay(e, weapon) {
    const r = this.researchInfo?.get(CANNON_REPETITION);
    return r?.types.includes(e.type) && this.researched(this.researchOwner(e), r.id)
      ? (weapon.delayTicks * r.value) >> 4
      : weapon.delayTicks;
  },
  // Without the Air-Air Guided Missile a Fighter fires its first weapon's shot from either slot.
  firedWeapon(e, weapon) {
    return e.type === FIGHTER && weapon.slot === 1 && !this.researched(this.researchOwner(e), AIR_AIR_MISSILE)
      ? { ...this.type(e).weapons[0], slot: 1 }
      : weapon;
  },
};
