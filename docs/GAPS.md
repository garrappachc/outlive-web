# Known gaps

Differences between the original game and the port that are known but not yet fixed. Maintained by the `note-the-gap` skill (`.claude/skills/note-the-gap/SKILL.md`): add an entry when a gap is found, delete it when it is closed.

## Open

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

### Spontaneous neutral Abominable spawning

- **Original:** `FUN_0041d8c0`, called on every 5 Hz tick from `tickSimulation5Hz` (0x401000, right after `refreshMarket`). If world (`DAT_005959a0`) +0x2e598 (live neutral count) < +0x2e594 (cap) and `randomBounded(1000000) < +0x2e59c`, it calls `createEntity(0x32, owner 8, +0x2e5a4 + random(+0x2e5ac), +0x2e5a8 + random(+0x2e5b0), 0xf)` and plays the new unit's `readyVoice` at its cell. The count goes up in `createEntity` (0x4d1870, Abominable case, `param_2 == 8`) and down in the type-0x32 removal case (around decompile line 1998) when `researchOwner == 8`. Setup is in `FUN_00422c70`. Mode 0 (`DAT_00593c21`) reads the cap from map header 0xe40 (`DAT_00567dc8`) and the rate from table 0x55f7a4 `[0, 667, 1667, 3333, 10000, 20000, 1000000]`, indexed by header 0xe44 (`DAT_00567dcc`). Modes 3/4 and the default path hard-code a cap of 5 and `DAT_0055f7b0` (index 3, 3333). The rect defaults to x = y = 1, w = mapW − 2, h = mapH − 2, and the count to 0. Map trigger 0x21 sets the rate (byte +0xe) and the rect (area byte +0xb via `FUN_005217b0`). Trigger 0x23 sets the cap (+0x15). All seven fields are saved and loaded (around decompile lines 180619 and 180720).
- **Port:** nothing spawns. `tools/maps.mjs` reads only 0xe48 (`abominableRate`, the provoke rate). Neutral Abominables come only from map placement. `slowTick` (`public/simulation.mjs:622`) has no spawner.
- **Start here:** `FUN_0041d8c0`, `FUN_00422c70` (mode switch), and the trigger cases 0x21/0x23 next to the 0x22 case (decompile around line 186706). Port side: parse 0xe40/0xe44 in `tools/maps.mjs`, add the spawner to `slowTick` in the same place in the 5 Hz order (check where `refreshMarket` sits relative to `reconTick`), then create the unit through the existing entity creation path (`public/simulation.mjs`, which already starts type 50 hatching). The neutral roam/hatch code is in `public/sim/creatures.mjs`.
- **Notes:** medium. Shipped maps: 38/39 use index 3 with caps of 4–10 (one has cap 30, index 5), and one has 0/0. At index 3 that is roughly one spawn a minute while under the cap. Map triggers 0x21/0x22/0x23 don't appear to be ported, so a header-only first pass is fine. Unverified: what modes 3/4 are, whether `createEntity`'s free-cell search applies to the random cell (likely, since it goes through 0x4d1870), and whether the RNG draws must match the native order for sync. The native draws x, y only after the chance roll passes. Test: cap 1, rate 1000000 → exactly one neutral Abominable after the first slow tick, and none more until it dies.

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
