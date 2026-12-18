# Known gaps

Differences between the original game and the port that are known but not yet fixed. Maintained by the `note-the-gap` skill (`.claude/skills/note-the-gap/SKILL.md`): add an entry when a gap is found, delete it when it is closed.

## Open

### Camouflaged Raider: others see the Raider's own HP, weapon and armor

- **Original:** for a viewer that is not allied (0x422870 ≠ 2), a type 0x33 unit's selection panel shows the Abominable's max HP as both HP values (0x4b4be0, `types[0x32].maxHp`), the Abominable's weapon slot (0x4b71e0: icon 0x24, STRING 0x2a4/4) and Keratin Scales armor (0x4b77c0: icon 0x36, STRING 0x274/4). Allies see the real values.
- **Port:** `statSlots` in `public/hud.mjs` uses the Raider's own `WEAPON[51]` and `sim.armorOf(e)`. The HP line under the miniature (`${Math.ceil(e.hp)}/${e.maxHp}` in the selection drawing inside `createHud`, `public/hud.mjs`) shows the real HP. The name and miniature already use `shownAs`.
- **Start here:** 0x4b4be0, 0x4b71e0 (its type 0x33 branch), 0x4b77c0. Port: `statSlots` and the HP text in `public/hud.mjs`.
- **Notes:** the values printed by the 0x4b71e0 / 0x4b77c0 branches (sprintf args) aren't verified yet: read the disassembly. Small.

### Recycle Facility accepts Heroes

- **Original:** 0x447500 pending HOT 0x7e (Recycle Unit) refuses a unit with `upgradeSlot != 0xf` with STRING 386 "Can't recycle Heroes" (`*DAT_005970ec + 0x608`), before the hologram check (STRING 382).
- **Port:** `sendToFacility` (`public/sim/orders.mjs`) has no hero check; `sim.heroOf(u)` identifies heroes.
- **Start here:** 0x447500 case 0x7e; `sendToFacility`.
- **Notes:** check whether 0x407860's recycle order (0xc4) also refuses heroes when it reaches a facility by another route. Small.

### Domination Remaining slot has no value

- **Original:** 0x4b8040 (called for every unit with a domination link, +0x35 ≠ 0, except a camouflaged Raider for a non-friend) prints "%d/%d": the link effect's word +0x53 over its type's payload word 0x16d (150), icon 8, STRING 142.
- **Port:** `statSlots` (`public/hud.mjs`) draws `slot(8, 'Domination Remaining', '')`. Domination keeps no link entity (`applyDomination`, `public/sim/abilities.mjs`), only `dominatedBy` / `linkStart`.
- **Start here:** 0x4b8040 disassembly at 0x4b80a3; 0x4f0af0 (link attach) for what +0x53 holds and whether anything counts it down.
- **Notes:** the port's comment says payload 0x16d is "stored at attach but never counted down, only zeroed". If +0x53 is that field, the slot would read a constant "150/150" (guess, unverified). Small.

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
