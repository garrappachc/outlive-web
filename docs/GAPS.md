# Known gaps

Differences between the original game and the port that are known but not yet fixed. Maintained by the `note-the-gap` skill (`.claude/skills/note-the-gap/SKILL.md`): add an entry when a gap is found, delete it when it is closed.

## Open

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
