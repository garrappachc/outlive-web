# Known gaps

Differences between the original game and the port that are known but not yet fixed. Maintained by the `note-the-gap` skill (`.claude/skills/note-the-gap/SKILL.md`): add an entry when a gap is found, delete it when it is closed.

## Open

### 5 Hz tick: market refresh runs out of order

- **Original:** `tickSimulation5Hz` (0x401000) calls `refreshMarket` near the start, before `FUN_0041d8c0` (the Abominable spawner), the `updateReconnaissance` loop and the entity loop.
- **Port:** `slowTick` (`public/simulation.mjs`) calls `marketTick` (`public/sim/market.mjs`) at the end, after the entity loop, `upkeep` and `economyAlert`. The market draws from the shared RNG (`m.timer = … + this.random(…)`), so every later draw in a tick where the market fires is shifted against the original.
- **Start here:** the head of 0x401000 (the calls before `refreshMarket`: `FUN_0042f5e0`, `announcePowerShortage_42d710`, `FUN_004399b0`, `tickWind`, `FUN_00433770`, `FUN_00435540`) against the start of `slowTick`. Move `marketTick` to just before `spawnAbominable`.
- **Notes:** small. Check that nothing in the entity loop relies on the market having been refreshed in the same tick. Unverified: whether the other calls at the head of `slowTick` (`tickFadingReveals`, `updatePower`, `cloudTick`, `beamHits`, `icbmTick`) match the native order.

### Game modes 1–4: Abominable spawner and provocation defaults

- **Original:** `FUN_00422c70` switches on the game mode (`DAT_00593c21`). Only mode 0 reads the map header: cap 0xe40, spawn rate 0x55f7a4[0xe44], provocation rate 0x55f7c0[0xe48]. Modes 1–4 (and the default path) hard-code cap 5, spawn rate `DAT_0055f7b0` (3333) and provocation rate `DAT_0055f7c0` (0x55f7c0[0] = 0: neutral Abominables are never provoked by the roll in 0x41d770). Modes 1–4 also call `FUN_0041dc40(playerManager)` and their own setup (`FUN_0051f630`, `FUN_0051fd40`, `FUN_0051f100`, `FUN_00520490`).
- **Port:** behaves like mode 0 for the spawner (`spawnAbominable`, `public/sim/creatures.mjs`) and provocation (`PROVOKE_RATE[this.map.abominableRate]`, same file), but runs the deathmatch end-of-game checks of `FUN_0051f100` (mode 3) in `slowTick` (`public/simulation.mjs`). There is no notion of a game mode.
- **Start here:** find which mode the original's single-player skirmish (and multiplayer) starts in: what writes `DAT_00593c21`, and what `FUN_0041dc40` and the four per-mode setups do. Then pick the matching defaults in the port.
- **Notes:** unverified: what modes 1–4 are (guess: 3 is deathmatch, given 0x51f100; 4 has flags, given the type-0x3e Flag case in 0x403c50 tests mode 4). If the port's games are mode 3, its spawner should use cap 5 / 3333 and provocation should never roll. Small once the mode is known.

### Map triggers 0x21 / 0x23: neutral Abominable spawner rate, area and cap

- **Original:** trigger 0x21 sets the spawner's rate (byte +0xe, an index into 0x55f7a4 → world +0x2e59c) and its rectangle (area byte +0xb via `FUN_005217b0` → +0x2e5a4…+0x2e5b0). Trigger 0x23 sets the cap (+0x15 → +0x2e594). The spawner itself is `FUN_0041d8c0`.
- **Port:** no map triggers are ported. `spawnAbominable` (`public/sim/creatures.mjs`) reads `map.abominableCap` / `map.abominableSpawnRate` (header 0xe40/0xe44) and always uses the default rectangle (1, 1, w − 2, h − 2).
- **Start here:** trigger cases 0x21/0x23 next to the 0x22 case (decompile around line 186706), `FUN_005217b0` for the area. Port side: make the cap/rate/rect live simulation state (saved in `public/sim/save.mjs`) instead of map reads, then let triggers write it.
- **Notes:** small for the spawner, but it depends on a map-trigger system the port lacks (trigger 0x22, the provocation rate, is missing too). Unverified: the area record layout behind `FUN_005217b0`.

### Explosive barrels are not attack targets

- **Original:** types 0x12b–0x130 (299–304) are attack targets on a right-click: `FUN_00456a10` makes a tree/barrel exception right after the `FUN_004fff50` hostility test. The same exception is in the Attack-button path of `handleTargetOrder` (0x447500).
- **Port:** `attackClickTarget` (`public/ui/context-command.mjs:4`) and `canAttack(…, direct)` (`public/sim/combat.mjs`) accept trees (224–254), plus mines and scraps for direct attacks, but not barrels. The port has no barrel-specific behaviour at all; a barrel is static kind-1 scenery.
- **Start here:** what a barrel does on death in the original (look for 0x12b–0x130 in the death handler 0x403c50 and in `spawnEffectOrProjectile` 0x4d53d0); presumably it explodes and deals area damage (a guess). Port side: `attackClickTarget`, `canAttack`, `onDeath`/`deathEffects` in `public/sim/projectiles.mjs`.
- **Notes:** medium. Without the explosion, only enabling targeting would be half a feature.

### Attack command on other neutral scenery

- **Original:** the Attack button (`handleTargetOrder` 0x447500, case 0x14) issues command 3 on any picked object; only towers and cannons get a range check there. Dispatch 0x407860 case 3 rejects only the unit itself, and the attack step 0x40b1a0 has no owner-8 rejection. So scenery types 257–347 (Rocks, Abandoned Buildings, Reservoirs…) look attackable.
- **Port:** `canAttack(…, direct)` (`public/sim/combat.mjs`) takes neutral targets only for trees, mines and scraps (224–256).
- **Start here:** check whether 0x415270 actually subtracts HP from scenery (invulnerability flags or HP 0?) and what the picker 0x444090 → 0x42b6e0 returns for scenery. Then widen `canAttack`'s direct range in `public/sim/combat.mjs`.
- **Notes:** small once verified. Unverified: whether scenery takes damage or dies; whether 0x407860 lets a unit attack its own side (the port rejects `target.owner === e.owner`).

### Domination skipped when no entity slot is free

- **Original:** `domination_4e9d80` spawns the link effect through `spawnEffectOrProjectile` (0x4d53d0), which returns 0 when the shared entity allocator `0x4d16a0` has no free slot. On 0 it jumps to `LAB_004ea153`: the order still ends in Stop, but no control changes and no charge is spent. The hologram, camouflaged-Raider-already-linked and Abominable branches spawn nothing, so they always go through.
- **Port:** `applyDomination` (`public/sim/abilities.mjs`) always takes control and spends the charge.
- **Start here:** `effectSlotAvailable()` (`public/sim/projectiles.mjs:204`) already models the 4094-slot limit; Incinerator Beam uses it in `launch()`. Gate the link branch of `applyDomination` on it.
- **Notes:** small. Test: fill the slots (e.g. stub `effectSlotAvailable` to false), dominate a tank, expect owner and energy unchanged and the Dominator stopped.

### Domination link effect (0x59 / 0x5a)

- **Original:** Domination spawns link effect 0x59 (0x5a over an aircraft: `0x5a - ground`) in `domination_4e9d80`. `spawnEffectOrProjectile` (0x4d53d0, case 0x59/0x5a) places it at the target's pixel + type fireX/fireY + the effect's drawX/drawY, in state 0x88, and calls `attachDominationLink` (0x4f0af0): the controller changes, the target's +0x35 holds the link's id, the link's +0x51 the target and +0x53 payload 0x16d (150). The link stays alive in state 0x88 until `0x4f0c60` releases it when either player is eliminated (0x402730 case 0x88). The target's +0x35 is what every "already dominated" check reads.
- **Port:** no link entity, so nothing is drawn. `applyDomination` / `releaseDomination` (`public/sim/abilities.mjs`) keep `dominatedBy` / `originalOwner` on the unit; `acquireTarget` (`public/sim/combat.mjs`) uses the 150 strength directly. `spawnEffect` (`public/sim/projectiles.mjs:572`) only plays one-shot animations.
- **Start here:** case 0x59/0x5a in `spawnEffectOrProjectile` (0x4d53d0), `0x4f0c60`, and how state 0x88 is drawn and moved each tick (unverified: whether it follows the unit and loops its animation). Port side: `spawnEffect` and the effect drawing in `public/ui/view.mjs`.
- **Notes:** medium. Does the link count against the 4094-slot limit (see the entry above)? Does it get saved? Incubation's parasite 0x5b is also spawned with a target (`incubateTarget` 0x4ea220) and may be a similar attached effect; unverified.
