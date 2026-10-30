# Known gaps

Differences between the original game and the port that are known but not yet fixed. Maintained by the `note-the-gap` skill (`.claude/skills/note-the-gap/SKILL.md`): add an entry when a gap is found, delete it when it is closed.

## Open

### Entity ids are never reused

- **Original:** entity slots come from a free queue in the manager at `DAT_005962a8`: 0x4d1650 pops its head (+0x2004) and links the slot into the live list (+0x2000); 0x4d17b0 appends a freed slot at the tail (+0x2006). The `u16` next-links before +0x2000 suggest 4096 slots (unverified). Projectiles and effects take slots too, so after enough allocations a new unit gets an old, low index.
- **Port:** `nextId++` (`public/simulation.mjs`, `add`) only goes up, and projectiles/effects don't take ids. Relative unit order matches the original until its queue wraps, then differs.
- **Start here:** 0x4d1650, 0x4d17b0, the initial free-queue fill (find the writer of +0x2004/+0x2006). Anything that orders by id is affected, e.g. the Tempest Auto-Tracking pick `autoTrack` (`public/sim/combat.mjs`, 0x4f94b0's lowest id above +0xa1).
- **Notes:** needs a slot model for projectiles/effects to get right, and saves would have to keep the queue. Large; low priority until a long-game native comparison shows it matters.

### Capture the flag (game type 4): not offered

- **Original:** only the multiplayer setup lists it (STRING_MENU 58, CONST 0xe8 at 0x497xxx); single player offers 54–57.
- **Port:** the rules are in: `gameTypeEvents` builds type 4's events and flag locations (0x520490), and carrying, captures and the burst are in `public/sim/triggers.mjs`. Nothing offers the type, since the port is single player only. Player +0xdd2e (the player's Flag, cleared when it dies, 0x403c50) isn't kept: only the AI's flag-raid strategy reads it (0x4692d0 case 5), which is never ready.
- **Start here:** the multiplayer setup, once the port has multiplayer.
- **Notes:** blocked on multiplayer; the remaining work is the menu entry.
