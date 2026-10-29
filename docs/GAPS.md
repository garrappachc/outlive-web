# Known gaps

Differences between the original game and the port that are known but not yet fixed. Maintained by the `note-the-gap` skill (`.claude/skills/note-the-gap/SKILL.md`): add an entry when a gap is found, delete it when it is closed.

## Open

### Entity ids are never reused

- **Original:** entity slots come from a free queue in the manager at `DAT_005962a8`: 0x4d1650 pops its head (+0x2004) and links the slot into the live list (+0x2000); 0x4d17b0 appends a freed slot at the tail (+0x2006). The `u16` next-links before +0x2000 suggest 4096 slots (unverified). Projectiles and effects take slots too, so after enough allocations a new unit gets an old, low index.
- **Port:** `nextId++` (`public/simulation.mjs`, `add`) only goes up, and projectiles/effects don't take ids. Relative unit order matches the original until its queue wraps, then differs.
- **Start here:** 0x4d1650, 0x4d17b0, the initial free-queue fill (find the writer of +0x2004/+0x2006). Anything that orders by id is affected, e.g. the Tempest Auto-Tracking pick `autoTrack` (`public/sim/combat.mjs`, 0x4f94b0's lowest id above +0xa1).
- **Notes:** needs a slot model for projectiles/effects to get right, and saves would have to keep the queue. Large; low priority until a long-game native comparison shows it matters.

### Map events: on-screen check of the event UI

- **Original:** the event notices, end screen and scoreboard as drawn by the original, and the notice picture 0 emblem (CONST 0x380, which the original remaps through palette 0x181).
- **Port:** `drawComm` and `drawScoreboard` (`public/hud.mjs`) were written from the decompile and never compared on screen; the emblem is drawn without the 0x181 remap. The scoreboard clock matches `0x51e910` (⌊t/5⌋ s as `%02d:%02d`, `00:00` when unset). Actions 11 and 17 store `nextMap` / `nextAnimation` (`action`, `public/sim/triggers.mjs`), unused until campaigns are ported.
- **Start here:** a run of Radar (scoreboard at once, notices on its events) in the port next to the original under wine.
- **Notes:** small; needs the original running on a display.

### Capture the flag (game type 4)

- **Original:** the multiplayer setup lists it (STRING_MENU 58, CONST 0xe8 at 0x497xxx), single player only 54–57; type 4 builds its events in `0x520490` and resets player +0xdd2e when a Flag dies (`0x403c50`).
- **Port:** single player only, so it isn't offered; carrying, captures and the burst on type 4 are in `public/sim/triggers.mjs`, `gameTypeEvents` doesn't build type 4.
- **Start here:** `0x520490`, once the port has multiplayer.
- **Notes:** medium; blocked on multiplayer.
