# Known gaps

Differences between the original game and the port that are known but not yet fixed. Maintained by the `note-the-gap` skill (`.claude/skills/note-the-gap/SKILL.md`): add an entry when a gap is found, delete it when it is closed.

## Open

### Map events: presentation actions do nothing

- **Original:** `0x51bca0` (action type = case + 1) drives the interface for the current player: 1 centre the view on a location (+0x80f5f…, `0x4471d0`); 16 the radar sweep, effect 0xbc (state 0x97, direction +0x14 N–S/S–N/E–W/W–E, reveals rows/columns through `0x4f3700`; used by Radar every 15 min, Combat); 18 play a WAV (`0x5028c0`); 20–23 the communication screen (`0x5222b0`, `0x522370`, `0x522300` with options, `0x5223a0` close); 24/25 a countdown/notice (`0x432ea0`); 48 select units at a location (`0x520d30`); 50 a message box (`0x431c50`); 51 `0x42c8b0` per unit; 56 player +0xdcf6 with `0x431d00`; 11/17 next map / next animation strings (campaign); 43 (+0xdcea) and 49 (+0xdcee, orders disabled — also read by `buildCommandPanel` 0x43a000). Objectives (actions 9/10) and the end text/screen (+0xdb2e/+0xdcae, `0x433290`) are kept by the port but not shown.
- **Port:** `action` in `public/sim/triggers.mjs` falls through for these; `players[p].objectives`, `endText`, `endScreen` and `sim.resultText` are stored only.
- **Start here:** one at a time, from the most used in installed maps: 20/21/23 (scoreboard/communication, 7 maps), the objectives list in the HUD menu, 1 (3 maps), 16 (Radar). Port side: `public/hud.mjs`, `public/app.mjs` (result banner).
- **Notes:** each small to medium; the radar sweep is a new effect with its own rendering.

### Map events: gameplay actions and conditions needing missing systems

- **Original:** `0x51bca0` / `0x51b220`: action 14 sets per-player research bits (`0x507a90`: value 0 available, 1 researched, 255 not available); 31 copies a score statistic (player +0xdcb6); 32 launches an ICBM from no Headquarters (`launchIcbm(…, 0, x, y, p)`); 40 sets a player's flag location and switch, which `0x51e490` uses each pass to decide flag captures (a type-0x3e Flag in the location, or a Gatherer/Marauder carrying flag 0xba / boxes 0xb2–0xb9; switch 0 means the flag's owner loses, STRING 447); action 2 places buildings with a spiral search (`0x51ea70`, footprint test `0x51ed80`); actions 29/30 can also order Airstrike, Incendiary Missile, Time Bomb and Radioactive Cloud (codes 0x1b, 0x3a, 0x1d, 0x4f in table 0x562828). Conditions 6, 10, 11, 13, 16, 21 and action 44 read player statistics 0–4 (bought, manufactured, lost, destroyed, sold per type, `0x422480`, kept by `0x421bd0`); condition 20 reads player record +0x24 per other player (meaning unknown).
- **Port:** those actions do nothing; statistics 0–4 and condition 20 read 0 (`unitStat`, `condition` in `public/sim/triggers.mjs`); unit filters 0x48–0x50 (boxes, flag) never match (`triggerMatch`); `triggerOrder` issues only Move, Attack, Patrol, Harass and Gather.
- **Start here:** `0x421bd0` (every caller is a statistic event: creation, production, death, market) for the statistics; `0x51e490` and the box/flag carrying in the Gatherer/Marauder work for flags and boxes, which also unblock Capture the flag (`0x520490`).
- **Notes:** of the installed maps, Flag uses 40, King/Twenty-One/Glutton boxes; none uses 14, 31, 32 or building creation. Large overall; statistics medium.

### Heroes: custom stats

- **Original:** the 0x220 bytes after the terrain (`0x51a910`) hold 8 hero records of 0x44 bytes (editor: plating, range, sight, two attack damages, max HP, name, icon, sounds). An object with a hero slot (`upgradeSlot` ≠ 15, map object byte 0x11 high nibble) reads max HP (+0x842), sight (+0x847), range (+0x846) … from its record (e.g. `0x4df770`, `0x51bca0` case 0x2e).
- **Port:** heroes are only tagged (`e.hero`, `public/simulation.mjs` constructor) for event filters; they play with their type's stats.
- **Start here:** `0x51a910`, the readers of `DAT_00597b2c + 0x840…0x847` in the decompile; port side `tools/maps.mjs` (the 544 bytes after terrain) and the type-based HP, sight, range and damage lookups.
- **Notes:** medium; used by the Special maps, Combat and Glutton.

### 5 Hz tick: market refresh runs out of order

- **Original:** `tickSimulation5Hz` (0x401000) calls `refreshMarket` near the start, before `FUN_0041d8c0` (the Abominable spawner), the `updateReconnaissance` loop and the entity loop.
- **Port:** `slowTick` (`public/simulation.mjs`) calls `marketTick` (`public/sim/market.mjs`) at the end, after the entity loop, `upkeep` and `economyAlert`. The market draws from the shared RNG (`m.timer = … + this.random(…)`), so every later draw in a tick where the market fires is shifted against the original.
- **Start here:** the head of 0x401000 (the calls before `refreshMarket`: `FUN_0042f5e0`, `announcePowerShortage_42d710`, `FUN_004399b0`, `tickWind`, `FUN_00433770`, `FUN_00435540`) against the start of `slowTick`. Move `marketTick` to just before `spawnAbominable`.
- **Notes:** small. Check that nothing in the entity loop relies on the market having been refreshed in the same tick. Unverified: whether the other calls at the head of `slowTick` (`tickFadingReveals`, `updatePower`, `cloudTick`, `beamHits`, `icbmTick`) match the native order.

### Game types 1–4: setup other than events and the Abominable spawner

- **Original:** `FUN_00422c70` switches on the game type (`DAT_00593c21`: 0 Map defaults, 1 Conquest, 2 Free for all, 3 Deathmatch, 4 Capture the flag). Types 1–4 call `initializePlayerResearch(research, 1)` (record defaults instead of the map's per-player research), `FUN_00489800(market, 0)` (default Market instead of the header's at 0xe54), `FUN_0041dc40(playerManager)` (players/diplomacy reset) and build their events (`FUN_0051f630`, `FUN_0051fd40`, `FUN_0051f100`, `FUN_00520490`). In 0x51dce0 a loser's units only stop on types 1–4.
- **Port:** the game type reaches the simulation (`gameType` option, `public/simulation.mjs`); `initTriggers` (`public/sim/triggers.mjs`) builds the events of types 1–3 and their spawner defaults (cap 5, rate index 3, provocation index 0). Research, Market, `0x41dc40` and races are the same for every type. Type 4 (Capture the flag, `0x520490`) isn't offered by the menu nor built.
- **Start here:** `FUN_0041dc40`, `FUN_00489800`, `initializePlayerResearch` mode 0 vs 1 (the map's per-player research at player record +0x4c is not read by the port at all, which matters for Map defaults too); `0x520490` for CTF once flags exist.
- **Notes:** medium. CTF needs carried flags (see the events entry on boxes and flags).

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
