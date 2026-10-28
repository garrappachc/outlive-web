# Known gaps

Differences between the original game and the port that are known but not yet fixed. Maintained by the `note-the-gap` skill (`.claude/skills/note-the-gap/SKILL.md`): add an entry when a gap is found, delete it when it is closed.

## Open

### Scenery death: own effects and map switch

- **Original:** `spawnDeathEffects` (0x4dc7a0) gives scenery 0x101–0x17f its own death: effect u16 at INFOTIPO +0x370 (none if 0), at the entity pixel + type +0x22b/+0x22d, with +0x374 and byte +0x376 in its payload, then a second effect u16 +0x372 (0x86 adds the debris burst 0xc5–0xc8). E.g. Abandoned Lab 257: 0xac then 0x86. A scenery object in state 0x47/0x48 (`'G'`/`'H'`) with a switch byte (work +0x1d, set from the map record at load, 0x423140 → LAB_00424177) sets map switch `DAT_00597b2c+0xafd+work[+0x1e]` when it dies.
- **Port:** `deathEffects` (`public/sim/projectiles.mjs`) gives scenery the building explosion `[0x57, 0x86]`; `tools/maps.mjs` doesn't keep the switch bytes, and `public/sim/triggers.mjs` has no switch flags.
- **Start here:** the 0x101–0x17f branch of 0x4dc7a0; export +0x370/+0x372/+0x374/+0x376/+0x22b/+0x22d in `tools/metadata.mjs` (re-extract, then upload assets). For switches, the readers of +0xafd (0x51a6a0's conditions, `0x403c50`).
- **Notes:** only scenery in states 0x47/0x48 can die (`INERT_SCENERY` in `public/sim/rules.mjs` is the rest). Unverified what +0x374/+0x376 mean in the effect. Medium.

### Entity ids are never reused

- **Original:** entity slots come from a free queue in the manager at `DAT_005962a8`: 0x4d1650 pops its head (+0x2004) and links the slot into the live list (+0x2000); 0x4d17b0 appends a freed slot at the tail (+0x2006). The `u16` next-links before +0x2000 suggest 4096 slots (unverified). Projectiles and effects take slots too, so after enough allocations a new unit gets an old, low index.
- **Port:** `nextId++` (`public/simulation.mjs`, `add`) only goes up, and projectiles/effects don't take ids. Relative unit order matches the original until its queue wraps, then differs.
- **Start here:** 0x4d1650, 0x4d17b0, the initial free-queue fill (find the writer of +0x2004/+0x2006). Anything that orders by id is affected, e.g. the Tempest Auto-Tracking pick `autoTrack` (`public/sim/combat.mjs`, 0x4f94b0's lowest id above +0xa1).
- **Notes:** needs a slot model for projectiles/effects to get right, and saves would have to keep the queue. Large; low priority until a long-game native comparison shows it matters.

### Pending commands on the minimap

- **Original:** `handleTargetOrder` (0x447500, run every frame from 0x446c60) carries out a pending command clicked on the minimap. The minimap pick 0x444ad0 (via 0x444090) writes its category to `0x596edc+0x5b`: 0/1 entity (id at +0x48), 2/3 remembered record, 4 ground. For example, Attack (HOT 0x14) on an entity sends command 3 with id 0 at the clicked cell, an attack-move. A single selected tower or cannon (18/42/43) gets the entity instead, after a weapon-layer check (STRING 364/365) and range checks (366/367). On the ground it is the same attack-move to the cell.
- **Port:** a left click on the minimap only moves the camera (`runHud`, `if (r.minimap)` in `public/ui/input.mjs`) and leaves the pending command as it is. Only a right-click gives orders there (`command()` with `mods.minimap` and no explicit command).
- **Start here:** the `0x5b` switch in 0x447500 (cases 0/1, 2/3, 4, then the per-HOT switch after them) and 0x444ad0. On the port side, route a minimap left click with `game.action` set through `command()` with `mods.minimap`. Minimap targets need their own rules: Attack there is an attack-move, unlike 0x44db60 on the map.
- **Notes:** only HOT 0x14 is read closely; the other HOTs (Move 0x11, Patrol 0x15, Escort 0x18, Repair 0x1d, spy missions 0x8c–0x97, …) each have their own branch. Medium.

### Paralysed entities keep their team colour

- **Original:** `drawGraphicsPart` (`0x4d8810`) draws an entity with paralysis (+0x85 != 0) in palette colour 8 (`+0x8000` on the 0x1000-stride path, `+0x2000` on the 0x400-stride path). An Abominable (0x32) or camouflaged Raider (0x71) gets `+0x2400`, colour 9.
- **Port:** `paletteColor` (`public/ui/assets.mjs`) ignores `e.paralysis`; `tools/extract.mjs` extracts colours 0–8 only.
- **Start here:** `0x4d8810` switch on type +0x165 case 0; `paletteColor`; the unit loop in `tools/extract.mjs` (type 50's SUBPALETA record has 18 colours, so colour 9 exists; 113 has only 9, so its +0x2400 reads past its bank, which is unverified).
- **Notes:** Buildings go through the same function for their parts, but not checked whether the building body grid (`drawObject` building branch) takes the bank too. Small.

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

### Explosive barrels are not attack targets

- **Original:** types 0x12b–0x130 (299–304) are attack targets on a right-click: `FUN_00456a10` makes a tree/barrel exception right after the `FUN_004fff50` hostility test. The same exception is in the Attack-button path of `handleTargetOrder` (0x447500).
- **Port:** `attackClickTarget` (`public/ui/context-command.mjs`, which marks where the barrel range goes) and `canAttack(…, direct)` (`public/sim/combat.mjs`) accept trees (224–254), plus mines and scraps for direct attacks, but not barrels. The port has no barrel-specific behaviour at all; a barrel is static kind-1 scenery.
- **Start here:** what a barrel does on death in the original (look for 0x12b–0x130 in the death handler 0x403c50 and in `spawnEffectOrProjectile` 0x4d53d0); presumably it explodes and deals area damage (a guess). Port side: `attackClickTarget`, `canAttack`, `onDeath`/`deathEffects` in `public/sim/projectiles.mjs`.
- **Notes:** medium. Without the explosion, only enabling targeting would be half a feature.

### Attack command on other neutral scenery

- **Original:** the Attack button on the map (`handleCommandButton` 0x44db60 case 4, HOT 0x14; 0x447500 is the minimap) issues command 3 on any picked object the selection can hit (0x455bc0); only towers and cannons get a range check there. Dispatch 0x407860 case 3 rejects only the unit itself, and the attack step 0x40b1a0 has no owner-8 rejection. So scenery types 257–347 (Rocks, Abandoned Buildings, Reservoirs…) look attackable.
- **Port:** `canAttack(…, direct)` (`public/sim/combat.mjs`) takes neutral targets only for trees, mines and scraps (224–256).
- **Start here:** check whether 0x415270 actually subtracts HP from scenery (invulnerability flags or HP 0?) and what the picker 0x444090 → 0x42b6e0 returns for scenery. Then widen `canAttack`'s direct range in `public/sim/combat.mjs`.
- **Notes:** small once verified. Unverified: whether scenery takes damage or dies. Own-side targets are done (`public/ui/input.mjs`, `canAttack`).

### Domination link effect (0x59 / 0x5a)

- **Original:** Domination spawns link effect 0x59 (0x5a over an aircraft: `0x5a - ground`) in `domination_4e9d80`. `spawnEffectOrProjectile` (0x4d53d0, case 0x59/0x5a) places it at the target's pixel + type fireX/fireY + the effect's drawX/drawY, in state 0x88, and calls `attachDominationLink` (0x4f0af0): the controller changes, the target's +0x35 holds the link's id, the link's +0x51 the target and +0x53 payload 0x16d (150). The link stays alive in state 0x88 until `0x4f0c60` releases it when either player is eliminated (0x402730 case 0x88). The target's +0x35 is what every "already dominated" check reads.
- **Port:** no link entity, so nothing is drawn. `applyDomination` / `releaseDomination` (`public/sim/abilities.mjs`) keep `dominatedBy` / `originalOwner` on the unit; `acquireTarget` (`public/sim/combat.mjs`) uses the 150 strength directly. `spawnEffect` (`public/sim/projectiles.mjs:572`) only plays one-shot animations.
- **Start here:** case 0x59/0x5a in `spawnEffectOrProjectile` (0x4d53d0), `0x4f0c60`, and how state 0x88 is drawn and moved each tick (unverified: whether it follows the unit and loops its animation). Port side: `spawnEffect` and the effect drawing in `public/ui/view.mjs`.
- **Notes:** medium. Domination already refuses when the 4094-slot limit is full (`effectSlotAvailable` in `applyDomination`), but does the link itself count against it? Does it get saved? Incubation's parasite 0x5b is also spawned with a target (`incubateTarget` 0x4ea220) and may be a similar attached effect; unverified.
