// Diplomacy (player record +0x44): every player declares a stance toward each other player —
// 0 enemy, 1 neutral, 2 ally — and two players are only as friendly as the less friendly of
// their declarations (0x422870). 0x41dc40 starts everyone as enemies but themselves.
// Methods of Simulation (mixed into its prototype in simulation.mjs).

// STRING 286–288 (Enemy / Neutral / Ally), 293 "You", 294, 295 and the transfer refusals.
export const DIPLOMACY_STRINGS = {
  status: ['Enemy', 'Neutral', 'Ally'],
  received: 'credits received from',
  changed: 'has changed diplomatic status to',
  insufficient: 'Insufficient credits',
  cannot: "Can't transfer credits to this player",
};

export const diplomacy = {
  // "Map defaults" keeps the map's stances (player record +0x44); the other game types reset
  // them (0x41dc40).
  initStances() {
    this.stances = this.players.map(p => this.players.map(q =>
      !this.gameType && p.stances ? p.stances[q.id] : q.id === p.id ? 2 : 0));
  },
  // 0x4227e0 (from, to): the stance `from` declared toward `to`.
  stance(from, to) {
    if (from === 8 || to === 8) return 1;
    return this.stances?.[from]?.[to] ?? (from === to ? 2 : 0);
  },
  playerName(p) {
    return this.players[p]?.name || `Player ${p + 1}`;
  },
  // 0x4ce480 (command 'j'): `from` declares `stance` toward `to`; announced to `to` when asked
  // ("<from> has changed diplomatic status to <stance>", CONST 0x3f4, chat history). Becoming
  // allies with the player shares vision (0x4f3830 — refreshFog reads the relation each pass).
  setStance(from, to, stance, announce = true) {
    if (!this.stances) this.initStances();
    this.stances[from][to] = stance;
    if (announce && to === this.player)
      this.notify(`${this.playerName(from)} ${DIPLOMACY_STRINGS.changed} ${DIPLOMACY_STRINGS.status[stance]}`, 0x3f4, true);
  },
  // 0x4ce290 (command 'i'): credits move from `from` to `to` (no income statistics); the
  // receiver is told "<n> credits received from <from>" (CONST 0x3b8, chat history). Refused
  // with STRING 361 / 463 (CONST 0x3a0) for too few credits or an eliminated receiver.
  transferCredits(from, to, amount) {
    const mine = from === this.player;
    if (this.players[to]?.defeated) {
      if (mine) this.notify(DIPLOMACY_STRINGS.cannot, 0x3a0);
      return false;
    }
    if (Math.floor(this.players[from].credits) < amount) {
      if (mine) this.notify(DIPLOMACY_STRINGS.insufficient, 0x3a0);
      return false;
    }
    this.spend(from, amount);
    this.earn(to, amount);
    // Player record +0x24 + to · 4 (read by event condition 20).
    const sent = (this.players[from].creditsSent ??= {});
    sent[to] = (sent[to] ?? 0) + amount;
    if (to === this.player)
      this.notify(`${amount} ${DIPLOMACY_STRINGS.received} ${this.playerName(from)}`, 0x3b8, true);
    return true;
  },
};
