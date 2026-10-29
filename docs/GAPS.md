# Known gaps

Differences between the original game and the port that are known but not yet fixed. Maintained by the `note-the-gap` skill (`.claude/skills/note-the-gap/SKILL.md`): add an entry when a gap is found, delete it when it is closed.

## Open

### Incubation parasite 0x5b travels to its target

- **Original:** `spawnEffectOrProjectile` (0x4d53d0) case 0x5b sets the owner, target id (+0x51), `domination` (+0x35) from the spawn record, and state 0x82 with the type's projectile `trailEvery` as its order; `incubateTarget` (0x4ea220) spawns it. Unverified: what state 0x82 does each tick (likely a flight to the target, as other state-0x82 effects).
- **Port:** `applyIncubation` (`public/sim/specials.mjs`) plays 0x5b once on the Abominable (`spawnEffect`) and starts the incubation at once.
- **Start here:** state 0x82 in 0x402730, and what 0x4ea220 passes in the spawn record (`param_1[0]`, `[5]`, `[0xd]`).
- **Notes:** if the incubation only starts on arrival, timing changes too. Small to medium.

### Entity ids are never reused

- **Original:** entity slots come from a free queue in the manager at `DAT_005962a8`: 0x4d1650 pops its head (+0x2004) and links the slot into the live list (+0x2000); 0x4d17b0 appends a freed slot at the tail (+0x2006). The `u16` next-links before +0x2000 suggest 4096 slots (unverified). Projectiles and effects take slots too, so after enough allocations a new unit gets an old, low index.
- **Port:** `nextId++` (`public/simulation.mjs`, `add`) only goes up, and projectiles/effects don't take ids. Relative unit order matches the original until its queue wraps, then differs.
- **Start here:** 0x4d1650, 0x4d17b0, the initial free-queue fill (find the writer of +0x2004/+0x2006). Anything that orders by id is affected, e.g. the Tempest Auto-Tracking pick `autoTrack` (`public/sim/combat.mjs`, 0x4f94b0's lowest id above +0xa1).
- **Notes:** needs a slot model for projectiles/effects to get right, and saves would have to keep the queue. Large; low priority until a long-game native comparison shows it matters.

### Pending commands on the minimap: HOTs other than Attack

- **Original:** `handleTargetOrder` (0x447500) has its own branch per HOT and per minimap pick category (`0x596edc+0x5b`, written by 0x444ad0: 0/1 entity, 2/3 remembered record, 4 ground). Several differ from a map click: Move (0x11) and Patrol (0x15) on an entity go to its cell with id 0 (`LAB_0044922e`); Escort (0x18) on the ground refuses with STRING 0x5c0/4; Repair (0x1d) on the ground refuses (0x638/4); the spy missions 0x8c–0x97 call 0x482730 / 0x483420 with the pick's cell.
- **Port:** a minimap left click with a pending command goes through `command()` with `mods.minimap` (`runHud`, `public/ui/input.mjs`), so every HOT but Attack behaves as a map click on the entity or ground under that cell. Attack (0x14) follows 0x447500: an attack-move to the cell, a lone tower or cannon takes the unit or refuses the ground (440).
- **Start here:** the per-HOT switches in 0x447500 after `case 0: case 1:` (iVar16 ≤ 0x40 continues at the second `switch(iVar16)`), `case 2: case 3:` and `case 4:`; on the port side, `command()` branches on `mods.minimap`.
- **Notes:** each HOT is a few lines once read; verify the entity pick of 0x444ad0 against `hitTest` at the cell corner too. Medium.

### Map events: campaign actions; on-screen check of the event UI

- **Original:** `0x51bca0` actions 11 and 17 set the next map and the next animation of a campaign (DAT_005932bd, DAT_0059333d).
- **Port:** they fall through in `action` (`public/sim/triggers.mjs`): campaigns aren't ported. The event notices, end screen and scoreboard (`drawComm`, `drawScoreboard` in `public/hud.mjs`) and the notice picture 0 emblem (CONST 0x380, drawn without its palette 0x181 remap) were written from the decompile and never checked on screen; the scoreboard's timer format (`0x51e910`) is assumed mm:ss.
- **Start here:** a browser run of Radar (scoreboard at once, notices on its events) next to the original.
- **Notes:** small, once a browser is available; the campaign part waits for campaigns.

### Capture the flag (game type 4)

- **Original:** the multiplayer setup lists it (STRING_MENU 58, CONST 0xe8 at 0x497xxx), single player only 54–57; type 4 builds its events in `0x520490` and resets player +0xdd2e when a Flag dies (`0x403c50`).
- **Port:** single player only, so it isn't offered; carrying, captures and the burst on type 4 are in `public/sim/triggers.mjs`, `gameTypeEvents` doesn't build type 4.
- **Start here:** `0x520490`, once the port has multiplayer.
- **Notes:** medium; blocked on multiplayer.

### Map sounds: event action 18 and hero voices

- **Original:** a map can carry its own WAVs: header +0x36 is the offset of a directory at the file's end (u32 count, then 0xb8-byte entries: name at +0x2c, data offset at +0xb4, relative to the map; `0x422c70` → `0x5027b0`). Event action 18 plays one by name (`0x5028c0`); a hero's voice lists (+0x29/+0x31/+0x39, counts +0x41–+0x43) index them from CONST 0x448 (`0x520f30`, `0x520fb0`, `0x521080`).
- **Port:** neither plays; `tools/maps.mjs` keeps the voice lists.
- **Start here:** extract the directory in `tools/maps.mjs`, then action 18 in `action` (`public/sim/triggers.mjs`) and `playOrderVoice` for heroes.
- **Notes:** all 39 installed maps have an empty directory (count 0), so nothing installed is affected. Small.
