# Recovered game mechanics

Source: the unwrapped gameplay executable `~/Outlive.exe` (SHA-256 `facef605…e984`), analysed with Ghidra 12.1.4 — the engine REA drives — in one headless pass (`tools/ghidra/ExportDecomp.java`, ~2,700 functions). Addresses are virtual addresses in that binary. "Payload" offsets are INFOTIPO record offsets *without* the 4-byte ID; `public/assets/units.json` field names are given where exported. Implemented in `public/simulation.mjs` unless marked open.

Rebuild the annotated project and export with `tools/ghidra/rebuild.sh ~/Outlive.exe`.
See [the Ghidra tooling README](../tools/ghidra/README.md) for setup, output paths,
annotation evidence, and inspection commands. Generated game content stays outside git.

## Entity record

Entities are 0xd7-byte records in the array at `DAT_00597a24`.

| Offset | Meaning |
| --- | --- |
| +0x00 low nibble | facing, 16 directions (0 north, 4 east, 8 south) |
| +0x24 | pointer to type record |
| +0x2d / +0x2f | pixel position (sprite origin) |
| +0x41 | type ID |
| +0x43 / +0x44 | owner / research owner |
| +0x45 | state-machine state |
| +0x5a | HP |
| +0x60 / +0x61 | cell x / y |
| +0x66 / +0x67 | weapon cooldowns (ticks) |
| +0x71 | retreat HP threshold (HP × retreat% / 100) |
| +0x9c | maintenance level (0–100) |
| +0xa5 / +0xa9 | production / construction progress (×256 of max HP) |
| +0xbd… | ore stock (refinery), gatherer cargo at +0xa0… |
| +0xcd / +0xcf | ore type / mine richness |

## Clock

- Timer library initialised with 120 Hz (`0x52c1e0(…, 0x78)`; read at 0x52c2b0 = ms × 120 × 0.001).
- Game speed table 0x55f788 = `[16, 12, 8, 6, 4]` timer units per simulation tick; default speed index 2 (profile +0x2588, set in 0x5007e0 / 0x43cdc0) → **15 ticks/s**.
- Scheduler 0x53b9c0 groups 3 ticks per sync frame (config built at 0x4cca80, value 3). Main loop 0x43c920:
  - `0x402730` every tick (15 Hz): movement, firing, cooldowns, projectiles.
  - `0x401000` every sync frame (5 Hz), newest entities first: unit/building state machines — production, construction, mining, refining, maintenance, target scans.
- Objective timers count 5 per second (`ticksObj / 5` in the debug dump at 0x510834).

## Movement

- Order dispatch (0x40b1a0 / 0x405700) distinguishes ACTION (0), WAIT (1), MOVE (2) and END (3). Movement curves only test MOVE; END is consumed by the outer dispatcher. A new stationary acquisition starts fighting on the following tick. Stop retains the reserved destination until the current turn/curve finishes.
- Scatter (0x417ca0 / order 0x18) finishes through WAIT and changes to order 1. Automatic flee (command 0x54) does nothing while a Scatter is still active; it does not choose a new escape cell or consume more randomness.
- Help origins survive the return trip (0x405fd0): they clear on arrival at the saved origin, leaving its help-radius-plus-one disc, or finishing a simple order at the actual cell. Repeated calls therefore retain the original leash.
- Speed index: payload 0x25c (`speed`). Terrain class: payload 0x25d.
- MOVE section (loader 0x4c7670): `u32 blobSize; i32 path[4][8][8]; u8 rowSel[256]; {u16 inc, u16 len}[8][16]; blob`. Pixel steps are packed as 6-bit dx / 6-bit dy / 4-bit facing delta (0x4c7930).
- For every curve row, `len / inc` gives the same ticks per cell for a given speed index: **`[52,48,44,40,36,32,28,24,20,16,12,8,8,8,4,4]`**. A cell transition takes the same time in any direction.
- Modifiers (0x4c7930): Gatherer/Marauder −1 while loaded; Explorer nitro + payload 0x265; research bonuses for several types.
- Terrain (map tile word): 0x1000 water/chasm and 0x2000 cliffs/rocks block ground units (tests `high byte & 0x30` at 0x4c99d0 and in placement 0x436740); 0x8000 is high ground. Ground fire from low ground at a ground target on high ground loses 25% (0x4da650).
- Pathing (0x4c8fa0, `public/sim/pathfinding.mjs`): the unit asks for a direction at every cell. Its target is the head of its waypoint list (pool +0x80b00, heads +0x88b00), else the order cell, moved off a held cell by 0x4c9380. `0x4c99d0` walks a Bresenham line kept on the unit (restarted when an order is given, a search ran or the unit stood facing its step): the first step must be free right now (occupancy bits 0x4000000 ground / 0x8000000 air, terrain 0x3000), later ones only of the static blocking mask (+0xb00: map ring, water/cliffs, footprint cells, units standing still — a unit unblocks its cell when it starts moving, 0x4cbc60, and blocks it again when it stops, 0x4cbba0), and any cell with path cost > 1 breaks the line. Otherwise `0x4c9c70` searches: bucketed Dijkstra (256 buckets on cost & 0xff, 4095 pooled nodes, LIFO per bucket, diagonals first 0x55e71c) where a step costs the cell's path cost plus a bias toward the target (0x55e75c: 0/2/5 by direction, row = (|dy| < |dx|) + quadrant·2). Every cell remembers its first step; `0x4cbd20` walks back from the target and leaves a waypoint every ninth cell. If the target is not reached, the reached cell nearest the order cell (0x4cb630) becomes the only waypoint. Searches share a per-tick budget: each expanded node counts, 0x800 is recovered per tick, and a unit's first plan waits while the count is over 0x800.
- Path cost (+0x20b00, two layers): 1; +10 (≤ 250) in radius 1 of a burning or smouldering tree (ground) and in a gas, radioactive or leak cloud's radius (both layers) (0x4cba00 / 0x4cbad0). Each appearance/removal applies +10/−10 immediately with cap 250/floor 1; saturated increments are lost. Tree ignition adds the ground penalty; smoking/death removes it. Clouds retain both penalties through their transparency fade until 0x402730 observes the animation hold bit. The arrays and fading cloud state survive saves. The Transporter's airstrike (order 0x1b sets entity +0x2c bit 8) ignores it.
- Area searches (0x4ca1a0, used by the AI): the same queue without the bias; mode 2 reaches a target (adjusted like a gatherer's goal), 3 marks the reachable quads around a unit (all quads for aircraft, deferred while over budget), 4 from a cell to a target, 5 marks the 8×8 quads reached from a cell (0x4cb080 accepts a quad when all of its > 47 free ground cells were reached), 6 also rejects routes through quads where the owner knows enemy ground fire. A negative limit makes steps cost 1 and bounds the search.
- Stepping (0x4c7930, entity +0x91 state): at rest the unit plans (0), turns in place until its facing equals 2 × the direction (1; parts turn as in 0x4d8290), plans again from a fresh line and reserves the next cell (0x4cbe70). It then follows MOVE curves `path[facing][direction]`, which run edge to edge through the cell centre: progress (8.8 fixed, +0x8f) advances by the speed row's increment each tick (row = rowSel[facing][direction], speed index as above) and every 256 applies one packed step (6-bit dx, 6-bit dy px, 4-bit facing delta). From rest the straight curve starts halfway, so the unit leaves the centre; it waits there (2) while the next cell's occupant id is still set, then crosses to the edge (3). At the edge (4) the occupant id moves into the entered cell (0x4cbf60) and the next direction is asked for without restarting the line: with one, the unit reserves again and turns along the curve for (facing, direction) — only class-0 curves exist, every pair including reversals (a U-turn inside the cell) — with none it goes on to the cell centre and stops (5, then 2 with +0x28 bit 0x800). A land mine on the cell entered (cell flag 0x20000000, set by both Land Mines and Freeze Devices in 0x4d53d0, cleared when consumed) also stops the unit at the centre (state 6), from where it plans again from rest.
- Movement status (0x405700/0x4060a0, entity +0x59): 0 idle, 1 fighting an armed target, 2 blocked retry, 3 moving, 4 fighting a target unable to hit back. Movement starts on a separate tick before the first plan. The first failed moving plan restores stationary acquisition and resets the stuck counter; subsequent retries run only when `(id & 15) * 2 == (tick & 31)`. Seven counted failures give Stop, with the native gather/boarding/explore/harass/help exemptions; budget waits do not increment it. Neutral Abominables give up on the first retry failure. Changing the order only clears waypoints; starting movement resets the counter. The first increment of a curve applies both pixel and facing deltas. Straight curves are 24 px north/south and 48 px otherwise, turns 18–30 steps; an already-facing straight move of n cells from rest takes n·MOVE_TICKS + 4 ticks.
- Gatherers (state 0x15, 0x401000): the depot search runs when the return trip starts and then after sixteen decrement ticks (seventeen slow ticks between searches) until one is found (0x4ca1a0 mode 0 humans: Refinery, HQ; mode 1 robots: Purification Plant, Control Center): the same queue without the bias spreads from the gatherer, depots are seen on the blocking cells next to reached ones, and the score is stored ore (doubled for the HQ / Control Center) + depot capacity · path cost / 32, lowest winning; it stops once one is found and the search has passed cost 23. Depots under construction, being demolished or locked are skipped. The depot is kept for the trip (state 0x16). Right-clicking an own HQ / Refinery with Gatherers (Control Center / Purification Plant with Marauders) gives the loaded ones order 0x0f with that depot (0x456a10); with none loaded, STRING 408 "Can't return without load" and sound CONST 0x3a0.
- Occupancy (cell word): 0x4000000 ground, 0x8000000 air. A unit holds the cell it is entering from the start of the step (0x4cbe70 clears the old one), while the occupant id moves only as it crosses into the next cell (0x4cbf60, at the cell edge); a unit waits while its next cell's occupant is still leaving it (0x4c7930 state 2). 0x440b60 marks the map's outer ring occupied for both layers.
- Re-planning: 0x4c8fa0 runs at every cell. The goal (+0x4e/+0x4f) is re-adjusted by 0x4c9380: when it is occupied (unit, building, water/cliff, edge), it becomes the free cell of the smallest ring around it with the least |dx|+|dy|, ties to the cell nearest the unit (Manhattan) and then the first in the clockwise walk from (−r,−r); the unit's own cell counts as free, so a unit next to an occupied goal stops there. Only the first step checks other units (the straight line's first cell, the search's first ring); farther cells use the static map. A goal the search cannot reach is replaced by the reached cell nearest it (0x4cb630).
- Group move: a move is command 2, which gives every selected unit the same goal; each unit's goal then moves off occupied cells (0x4c9380), so a squad gathers around the clicked cell. Only with Alt held (0x44d8d0; input +0x1c from `GetAsyncKeyState(VK_MENU)`, 0x5390a0; Shift +0x14 sets the queue bit 0x80) does it become command 5 (0x4ce680): each unit's goal is its cell minus the centre of the selection's bounding box (`min + (max − min) >> 1`) plus the clicked cell, clamped to 1…size−2.
- Aircraft are created on the ground (0x4d1870: +0x3f = 48 px, Vampire 24) in state 0x27, which lowers +0x3f by 2 per tick and restores flag 8 on the following zero-altitude tick before they can act. Parts add +0x3f to their y (0x4d8810), shadows do not; there is no hover bob.
- Fire (0x4171d0): units on a burning tree's damage cells whose order is idle (1, 6, 0x11), or attack (3) when the target stays in range from the flee cell, get order 0x54. It runs to a cell from 0x4cb170 (a weighted bucket search from the reserved cell, diagonals first, live occupancy on the first ring and static occupancy beyond it, ending after the node which brings the enqueue count to at least 50; only path-cost-1 cells enter the random candidate list); 0x4df110 queues the interrupted order, so an idle unit walks back.
- Source-backed fixes and direct comparisons, including the limits of current equivalence evidence, are recorded in [MOVEMENT-AUDIT.md](MOVEMENT-AUDIT.md). MOVE pixel/turn curves and GUARD_MSK discs require the extracted original sections; no synthetic movement or circular-range fallback is used.

- Player route lists (0x43bb00–0x43bca0) are separate from search waypoints: twelve per player, at most 99 byte-coordinate points, a mode and a three-bit generation. Clearing a nonempty list or removing its last point increments the generation modulo eight. A command packs list id, generation and reverse direction into its last byte. 0x4dec50 starts at the first or last point; 0x4dee00 ends, reflects or wraps according to the route mode and the command's behavior table. Move uses `[end, reflect, wrap]`, Patrol `[reflect, reflect, wrap]`, Harass `[end, end, end]` and reverses after engagement/recovery. An identical next point updates the index/direction but returns zero without resetting search waypoints. Retreat also uses `[end, end, end]` (0x41ae60); robot retreat queues facility repair at the final route point when appropriate (0x4defc0). The F10 editor (0x4c1650–0x4c3770) exposes A–L, append/delete/clear, and Normal/Patrol/Circular modes. It rejects duplicate points anywhere in a list. Endpoints accept forward/reverse orders before entity hit testing (0x444090); the selected editor route is excluded, and other endpoints use a full-cell editor hit area or the original scanline mask outside it.
- Damage reactions (0x415270) use hostility, not the victim's weapon mask: unarmed workers and aircraft can flee while idle (pathStatus 0, order 1, flag 8 set, no acquisition pick). Hostile damage also calls helpers unless the victim already fights an armed target. Loading, takeoff and teleport recovery clear flag 8; its return enables pending command dispatch (0x407780). A plain command replaces the queue and can interrupt once enabled; Shift commands wait for completion (0x4d08a0/0x4d0be0).

## Ranges and sight

- `0x4f81f0(x1,y1,x2,y2,r)`: square bound then `mask[r][dx+16][dy+16]` from GUARD_MSK's first 16 KiB, for r < 16; r ≥ 16 is the square. Discs are in cell space (so 2:1 ellipses on screen).
- Attack range payload 0x223 (`attackRange`), sight payload 0x225 (`sightRange`).
- Target scans re-pick from each unit's list on every 4th slow tick (`(id & 3) == counter`, 0x401000).

## Combat

Firing, 0x4da650 (15 Hz path):

1. Cooldown = payload 0x1e5 + slot (`delayTicks`), decremented once per tick (0x402730). The Defense Tower and both cannons (18, 42, 43) store `⌊delay · 256 / efficiency⌋` as a byte (efficiency of 0x500260 from the grid ratio 0x42e690), so damage or a power shortage cuts their rate of fire down to a quarter. While a building site (state 0xc) or being demolished (state 0x11) these three have no weapon: they acquire nothing (0x4f8250), never fire (0x4da2a0) and don't count as able to shoot back (0x405700). State 0x11 comes from a robot building's own Demolish (order 0x3f) or from a Builder docking to demolish it (Builder state 0x0f, 0x4e53a0, which also takes it off its grid); when the last Builder leaves, the building becomes a site (state 0xc, cleanupOrder 0x40c550), so it stays silent until rebuilt.
2. Damage = payload 0x1ef + slot·2, times research multipliers `(x · factor) >> 8`.
3. Units (not buildings): `maintained(damage, +0x9c)`, where **`maintained(v, m) = ⌊v·25/100⌋ + ⌊(v − ⌊v·25/100⌋)·m/100⌋`** (0x435880).
4. Ground attacker on low ground vs. ground target on high ground (tile flag 0x8000): damage −25%.
5. The weapon's projectile (an INFOTIPO type) is spawned by 0x4d53d0; damage lands on impact.
- Auto-Tracking Gun (0x4eacb0, Tempest only, called by 0x402730 before 0x405700): with research
  0x72 (114) and the Tempest on an acquisition list (0x4f7fa0), slot 1 fires whenever its
  cooldown is 0, with no facing check, at 0x4f94b0's pick. That pick is the lowest-id eligible
  listed entity above the last pick (+0xa1), else the lowest (the main target is not excluded),
  aimed at its fire point + random(24) − 12, random(12) − 6. Firing first uses up slot 1's
  cooldown, so while standing the second weapon goes round-robin through everything in reach.
6. Aim (0x4d9d00, called by 0x4da2a0 before 0x4da650): a weapon fires only once the part it
   aims with (type +0x1e7 + slot; 0xff none) faces the target (16 facings from integer pixel offsets, with doubled y and slope thresholds 52/172). A building uses the reachable footprint cell nearest its anchor, then the shooter. Unit targets use their original fire point; the original source offsets and impact jitter are preserved. Until then the part's wanted facing is set and it turns at its normal rate (0x4d8290),
   even while the weapon is cooling down, so a standing unit first turns, then fires; defensive
   buildings rotate their cannon or tower this way. The Apocalypse's homing salvo (projectile 0xa8) fires
   while turning. 0x4da650 itself only switches the parts to their firing animation. An
   Abominable neither fires nor turns while its first part still plays that animation (id at type
   +0x1d8; 13 entries, so 13 ticks), unless starting to move (0x4c7770) or arriving (0x4060a0)
   replaced it.
7. Firing does not stop a travelling unit: while its order moves it (0x40b1a0 returns 2, +0x59 = 3),
   0x4060a0 steps it (0x4c7930) and fires through 0x4da2a0/0x4d9d00 with the "moving" flag. A
   weapon then fires only if the part it aims with (type +0x1e7 + slot; 0xff none) already faces
   the target; a turret part (1: Tank, Tempest, Incinerator) is turned toward it meanwhile, while
   a hull part (0: every other unit) is left to the route, so hull-aimed units fire on the move
   only when their path happens to point them at the target. Morpher, Raider, Electro, Chaos and
   Soldier never fire on the move. An attack order whose target is already in range does not
   start moving (0x40b1a0 returns 0); the unit fires in place.

Impact, 0x415270:

- Armor = payload 0x222 (+ research), maintained for units the same way.
- **`final = max(1, damage − armor)`**; the Chopper's shot 0x46, Corrosive Gas 0x5d, the
  Radioactive Cloud 0xa2 and a radiation leak 0xab ignore armor. Gas and leak clouds have no
  attacker (no call for help or attacker flee), and leak hits on buildings raise no base alarm.
  The Radioactive Cloud is spawned without an attacker either (0x4127b0 case 0xa0 passes 0), so
  its hits provoke no reaction at all.
- ×10 attack before armour (0x415270) in state 0x4f and for robot buildings (faction, payload 0x238 = 1) that are sites (state 0xc) or demolishing themselves (0x11). Shields (+0x35 / +0x5c) absorb first.
- An ore mine (type 0xff) loses no HP and cannot die: both the subtraction and the death branch
  are guarded by `typeId != 0xff` (only the hit flags 0x20000/0x40000000 are set), so any blast —
  including the ICBM that destroys the extractor built on it — leaves it standing.
- Damaged units below the retreat threshold receive order 0x10 (retreat); idle units with
  command flag 8 and no acquired target flee hostile damage, including unarmed workers and aircraft (order 0x54, see Target acquisition). An invulnerable Heavy Tank takes
  nothing. Any unit (kind 0, neutrals and aircraft included) hit by Corrosive Gas or a radiation
  leak — the invulnerable Heavy Tank too — flees like from fire (order 0x54) when it has command
  flag 8, is not moving (pathStatus 3) and is idle (1), answering a call (6), roaming (0x11), or
  attacking (3) a target still in reach from the flee cell; this tail runs after the retreat check. The damage handler tests one escape cell;
  order 0x54 then independently selects its destination, consuming a second RNG draw.
- Radiation leak (0x4e07a0, 5 Hz, buildings and mines): types with payload 0x36b = 0xab (Nuclear
  Power Plant, Radioactive Generator, ore buildings, mines; the mining kinds only on ore type 0) at
  or below HP 0x369 (75% for buildings, always for a mine) give off cloud 0xab at their cell:
  payload 0x364 (1) damage every 5 Hz tick within radius 0x368 (2) to everything (air and ground)
  but the emitting mine, refilled to payload 0x366 pulses (25, mines 50) while the HP stays that
  low; it loops animation 0 and fades with animation 2 (state 0x8a).

## Projectiles

Projectile types are INFOTIPO records; fields (payload offsets): 0x16e speed in half pixels per tick,
0x16f trail interval, 0x170 trail type, 0x172 impact effect, 0x163/0x164 hit box, 0x16a sound id.

- Spawn 0x4d53d0, by type: machine guns (64, 163, 202, 203) and other speed-0 shots hit at once
  (state 0x80); travelling shots (state 0x81) fly the pixel line at `speed / 2` px per tick
  (0x4f1c30). Flames 0x70 and 0x53 are drawn at the shooter with its facing; beam 0xa5 spans
  shooter → target.
- Trails are spawned only for types 140 and 148, every `trailInterval` half-pixel steps.
- Impact 0x4127b0: by default only entities in the impact cell (0x4151b0) — enemies, neutrals or
  the intended target, same air/ground layer. Heavy Tank shell 0x51: 3×3, centre full, the other
  eight cells `attack >> 2`, each victim once. Flamethrower 0x70: a 3-cell cone per facing
  (tables 0x55b088 / 0x55b148 / 0x55b208), damage `mul · attack >> 1`. Like beam 0xa5 the attack
  is split by the shooter's payload u16 0x265 (0x4da650) and the flame (state 0x8c) hits once per
  5 Hz tick that many times (0x401000), its cone following the shooter's cell and facing.
- Death effects 0x4dc7a0: ground unit 0x55, aircraft 0x56 (robots +0x26), type 11 0x74, 49 0xc4,
  50 0x71, towers (18, 24, 42, 43) 0x8e (+1 robot) and 0x87, other buildings 0x57 (+0x26) and 0x86.
- Effects play animation 0 of their type once, one frame-table step per tick.
- Clouds (93/162/171) use two independent animation cursors: sprite sequence 0 loops; transparency sequence 1 fades in and holds, then sequence 2 fades out when pulses expire (0x4d53d0, 0x401000, 0x4d8390). Radioactive Cloud transparency is 7 → 6 → 5 → 4 (1/8 → 1/2 coverage); radiation leaks stay at 7 (1/8). Renderer 0x4d8810 selects the corresponding pre-scaled palette bank, and 0x5344d0 adds the background fraction using RGB565-safe integer shifts. These original banks are extracted as cloud atlases; no guessed global alpha is used. The cloud body stays visible throughout its damaging lifetime, and its frame phase continues through the fade.
- Electro projectile 138 and impact 139 show **both** parts (0x4d53d0), both at facing zero and animation 0. Payload 0x165 = 2 selects a constant-colour opacity mask for part 0; payload 0x166 = 0x7eff is its RGB565 colour. Part 1 uses its ordinary palette (0x4d8810). The mask sprite bytes are not palette colours: their high three bits select 1/8 through 8/8 coverage. Blitter 0x535d10 uses channel-safe integer shifts (initialised by 0x531020), preserved by the browser's RGB565 compositor. Extraction keeps original byte indices in separate mask atlases.

Flame 0x70 sits at the shooter's extent point and follows it and its part-0 facing every 15 Hz
tick (0x402730 state 0x8c).

Not modelled: hit-box collision with units crossing the flight line.

## Research

RESEARCH (loader 0x505ee0): `u32 count`, 75-byte records, `u32 size`, string blob. Record: +0/+4/+8
name, description and help offsets; +12 u16 cost; +14 u32 time (5 Hz ticks); +18 prerequisite
count with ids at +22; +42 icon; +44 effect value; +48 category (0 building, 1 unit, 2 special,
3 building upgrade, 4 unit upgrade, 5 intelligence); +49 faction; +50 type count with u16 types at
+54; +74 default state (bit 0 available, bit 1 researched).

- Per player and research (0x4b05 + (player·256 + id)·6): bit 0 available, bit 1 researched,
  bit 2 (mask 4) researchable now (0x5071b0: available, not researched, all prerequisites researched).
  New games take the bits from the map's player record or the record defaults (0x506040).
- In-memory records start at the research object's offset 0, with a 0x4b-byte stride
  (0x505ee0); +0x12 is prerequisite count and +0x2c is value. Player status starts at
  +0x4b00 with six-byte records: 16.16 progress, percent, then flags at +5 (0x507a30).
- Open parity detail found while annotating 0x5071b0: an unavailable prerequisite does
  not block native researchability. The browser currently requires every listed
  prerequisite to be researched (`public/sim/research.mjs`); this exception remains
  to be implemented and tested for maps that disable prerequisite research.
- Table 0x5604c4 gives the research that unlocks each type. Every command button is gated by
  RESEARCH_BUTTON (`u32 count`, then 16-byte records of up to four research ids per HOT button
  index): disabled until all are researched (0x506150), hidden when one is unavailable in the game
  (0x5061a0). E.g. 33 Land Mine (28), 49 Time Bomb (31), 50/51 Nitro (30), 64 ICBM (26), 65
  Abominable (25), 156 Freeze Device (107). applyCommandPanel (0x439cb0) sets state 3 (disabled)
  from this research gate alone (help range 345–347 is the one exception, gated by an all-worker
  selection instead) — an ability's own energy/bomb/missile/copy charge never greys its button. A
  toggle ability's own manual-click gate (handleCommandButton 0x44db60) still enforces a charge
  floor before the command is even sent, per-ability (see Abilities below) — anywhere from 1% to a
  full meter. A command below that gets refused when run (its own "not charged" denial).
- Only the Research Lab and Tech Center open research pages (panel modes 8–14, 0x50ae90), so all
  research, building upgrades and intelligence included, runs at the faction's laboratory. Page 8:
  four category buttons (HOT 432–435, robots 436–439 → pages 9–12) and All Researches (440 → page
  14). A category page shows a button per type whose unlocking research is available; it opens
  that type's list (page 13: every available record listing the type, researched ones too, by
  id; 0x5070b0). Page 14 lists every available, unresearched record. Right-click returns from
  page 13 to its category, from the others to page 8 (0x456a10). Research HOTs 432–490 use the
  active icon ramp, and their tooltip adds STRING 535, once no available unresearched record
  lists one of their types (table 0x560588, 0x50ad70 → 0x4b1a80).
- Lists (0x509e20, wide frame 0x4b3210): five rows (HOT 319–323), headers STRING 215–217, a
  bullet, the name — with " (N)" unresearched prerequisites when it cannot start — the cost and
  time still needed by it and its available unresearched direct prerequisites ("%d %03d"; time
  "%02d:%02d" / "%d:%02d:%02d" in 5 Hz ticks, STRING 218 "Stopped" at 0% budget or no rate;
  0x507320 / 0x509b60), the hovered row highlighted (tiles 357/358). Researched rows show the
  name and STRING 557 in the active ramp (robots: hover ramp). Longer lists add the arrows
  (HOT 324/325, repeating every 16/120 s) and the thumb track (326; thumb tile 356 proportional,
  dragging scrolls to the pointer's share; 0x507690 / 0x5077c0 / 0x5078e0). A research
  completing rebuilds the open list at the top. An idle lab with nothing left says STRING
  355/356.
- Laboratory tick 0x4ef6c0 (5 Hz): progress (16.16 credits, kept per player and research) grows by
  `cost · efficiency · percent / 100 / time`, whole credits are charged as they accrue, and the
  lab stalls while the player cannot pay. Percent is the player's research investment (+0xdcfe,
  default 100). On completion the next queued or (Auto-Research, 0x508700) next available research
  starts; the player hears CONST 0x3bc (sound 419, robots 420) and gets the message
  "Research Completed: name" (STRING 299).
- Effects read the record's value: damage `·value >> 8` by projectile (0x4da650: machine guns 56,
  cannons 57, missiles 63, tower 62, Heavy Tank 58, plasma 131, laser 132, Chaos 133, Apocalypse
  120); Fighter fires its first weapon's shot from both slots until Air-Air Guided Missile (43);
  `+value` for the listed types to armor (0x415270: 53–55, 134–135), range (0x4da650: 46, 60, 61,
  124, 141), MOVE speed index (0x4c7930: 59, 64, 138–140) and power supply (0x4d4180: 50–52,
  128–130); ore rates `·value >> 4` (0x4ee180 / 0x4edbb0: 47/48, 49, 125/126, 127, the higher tier
  first); Cannon Repetition (123) delay `·value >> 4`.

Research-dependent movement, armour, weapon range, power, delay, secondary weapons and transport capacity use the original research owner (+0x44), retained during domination. Ability-specific research gates still need a complete ownership audit.

## Market

MARKET (0x489580): 13 ints — activity level (1), offer slots (5), offer weights for human vehicle
types 0–10 (9 8 7 5 3 4 2 1 6 3 2); a 21-step price curve in percent of cost (237 … 100 … 40,
centre step 10); sell margin 20; noise 10%; per activity level the refresh period (600/300/150
five-hertz ticks), offer growth interval/amount (2/1, 2/2, 1/3 refreshes) and demand decay
interval (4/6/8 refreshes). One market is shared by all players.

- Price 0x489e20: `curve[clamp(10 + demand, 0, 20)] · cost / 100 + noise`, clamped to the
  curve's ends; noise is Gaussian (Box–Muller 0x48b390) with σ = 10% of that base, redrawn at
  each refresh.
- Refresh 0x4899b0 every `period + random(period + 1)` ticks: offers are redrawn from the
  weighted pool of vehicles some player has researched, offer count grows back to 5, demand
  offsets move one step toward 0.
- Buy 0x48ae30: pay the price, refused at 150 units; demand −1 (dearer); the unit appears at the
  Market's exit. Sell 0x48ad20/0x48ad40: the price is quoted when the vehicle is sent
  (`(curve[step] − 20) · max(10, HP%) · cost / 10000 + noise`, with pending sales counted in the
  step), paid when it reaches the Market; demand +1 (cheaper).
- Selection panel (0x4bbe70): the owner's own Market shows STRING 112 "Time for Stock Updating"
  as a stat slot (0x19, the same generic countdown slot the Intelligence Center's Espionage Time
  Remaining uses), its own refresh timer in seconds.

## Intelligence

INTELLIGENCE (0x480fc0): virus build time 225, virus cost 250, spy retraining 75, lock time 300,
monitor time 300, lock radius 3, sight radius 7, capture chance 50%; per mission (human 0–5,
robot 6–11: Steal Information, Open Sight, Steal Research, Monitor Player, Lock Buildings, ICBM)
spy time (150/150/600/600/900/75; robots 0), cost (credits 100/250/750/750/1000/1000; robots
viruses 1/1/3/3/4/4) and base success (75/100/40/40/40/25; robots 100/100/40/40/40/25).

- Success 0x482410: `base · intel · counter / 10000`, where intel is the highest researched
  Intelligence level's value (130–250, else 100) and counter the target's Counter-Intelligence
  value (88–40) while its intelligence building runs, else 100. Open Sight and ICBM use
  `base · intel / 100`; Lock Buildings takes the lowest chance among the region's owners; stealing
  from an ally always succeeds. The roll (0x47fa40) draws from a shuffled per-player deck with a
  streak breaker; capture is `random(101) < 50` for Steal Information, Monitor Player, Lock
  Buildings and ICBM (0x484320 / 0x483ef0); a caught ICBM spy still returns (case 5 resets the
  state), the others' human spies must be retrained.
- Building tick 0x4efed0 (5 Hz): missions, virus creation and retraining progress by
  `⌊efficiency · 100 / time⌋` up to 25600, keeping `⌊(25600 − progress) / (step · 5)⌋` seconds
  left (work +0x29). Robot virus missions resolve at once. Steal Information, Steal Research and
  Monitor Player against a player who is eliminated meanwhile are refunded and called off
  (STRING 342). Cancelling a mission (0x484790) refunds its cost; a queued virus can be cancelled
  and refunded from HOT 426–431 (0x488410).
- Selection panel (0x4bc730, 0x4b64b0 → 0x4bf820): Intelligence / Counter-Intelligence Level are
  the counts of researched levels of the building's race, then energy; an ally sees the mission
  or spy-training time left as mm:ss (Intelligence Center, STRING 251/252) or viruses n/6
  (Information Center, payload 0x36d), and the progress line: "Creating Virus" (work +0x25 ≫ 8)
  before the mission label (STRINGs 241–248) or "Training Spy" (249, work +0x23 ≫ 8, at least
  1%). Page 0x15 offers Cancel Espionage for human missions only, nothing while a spy trains.
- The Information Center queues viruses at 250 credits, permits six stored or queued viruses
  (the six HUD virus slots), and completes each queue entry at the same 25600 progress threshold.
- Effects 0x484800: Steal Information reports the target; Open Sight reveals a radius-7 disc
  (radar effect 0x54); Steal Research lists the target's researches of the spying building's race
  that its player could research now (0x508140) and enters state 3: the owner chooses one in a
  five-row list (page 0x16, HOT 367–374, 0x488c00, wide frame) that drops what the player has
  meanwhile researched (0x486160, STRING 237 once empty); the choice completes and pays it
  (0x486010). The computer picks at once the one with the most cost left, ties to the higher
  0x5087d0 priority (0x4666a0);
  Monitor Player shows all the target's units for 300 ticks, each revealing its own sight range
  (no separate monitor radius exists in INTELLIGENCE); Lock Buildings paralyses non-allied
  buildings except intelligence centres within radius 3 for 300 ticks (+0x85, 0x486ab0). A
  captured human spy must be retrained. Resolving a mission also tallies outgoing/incoming
  success and failure per player (except Open Sight, which has no opponent) for the scientist's
  research-priority offense/defense terms (0x5087d0); cancelling a mission early tallies nothing.
- Targeting (0x44db60 case 0x8c–0x97, resolved by 0x482730): Steal Information, Steal Research and
  Monitor Player have no region, so they target the owner of whatever unit or building is clicked
  on the map (any player's, not a player-list button). The map pick (0x444090 → 0x42b6e0) also
  hits remembered buildings under fog, yielding the live entity. Refusals in order: nothing or a
  neutral object (230), your own (229), an enemy Abominable / Camouflaged Raider (230), an
  eliminated player (235); Steal Research from another race (233, by the clicked type), Monitor
  Player on an ally (231), credits (361) or viruses (239). Open Sight and Lock Buildings target the
  clicked cell; Lock needs a lockable building there (232).
- One Headquarters, Research Lab, Intelligence Center, Control Center, Tech Center and
  Information Center per player (player +0xdd22–0xdd2c, set at creation, cleared at death):
  neither placement nor the order checks it; the arriving Builder / Morpher is refused with
  STRING 388–393 (0x4e3060 / 0x4e2730) and nothing is paid.

Not modelled: the shuffled success deck (a plain roll is used).

## Abilities

Energy (0x4db5e0, 5 Hz, 16.16 fixed point): once the ability is researched the meter recharges by
payload 0x234 · maintenance% / 100 per tick up to payload 0x220; while active it drains per tick
and switches off when empty. Sounds: a manual toggle (order 0x1c) plays CONST 0x460 on / 0x464
off for every ability; automatic Invulnerability switches on with 0x478, automatic Stealth with
0x470, and Invulnerability and Stealth switching themselves off play 0x474.

Stealth's look (0x4fd570 case 10 → 0x4d8810): part 0's transparency channel (part word +4, animated
like the frame channel by 0x4d8390) runs animation 1 for the Fighter's own side (relation 2 to the
viewer, map +0x78566) or 2 for anyone else while it is cloaked, and 3 / 4 once it is not. Levels
0,0,1,1,2,2,3,3,4 hold at 4 (half transparent) for its side, 0–8 for others (8 is not drawn);
3 / 4 run back to 0. Each level uses its palette bank. The shadow (source part 0, 0x4d8cb0) takes
level (level >> 1) + 4 and disappears at 8. The draw visibility (0x4d8ef0) does not check Stealth,
so another side sees the fade where it has sight.

A manual toggle click gates the command per ability (handleCommandButton 0x44db60, one case per
button) before it is even sent, with a different charge floor each: Nitro (case 0x21 or 0x2c),
Stealth and Camouflage need only `floor(max / 100)` whole units (1%); Force Field (case 0x49) is
the same. Napalm (case 0x27) needs `floor(max / 10)` (10%). Fast Repetition, Invulnerability and
Quad Damage (cases 0x25/0x28/0x40) need the full meter — each of those three also has its own
"already activated" guard (STRINGs 419/472/428) that the lenient cases skip. Automatic casting
(0x4dc1d0, each ability's own routine) has its own floor: Invulnerability (0x4e9240), Fast
Repetition (0x4e8420) and Quad Damage (0x4eaa30) need `energy >> 16 == max`, the full meter; Nitro
(0x4e7f90) and Stealth (0x4e9540) only `whole · 16 ≥ (max & 0xfff0)`, i.e. `floor(max / 16)`
whole units (18 of the Fighter's 300).

| Type | Ability (research) | Drain (payload) | Effect |
| --- | --- | --- | --- |
| Explorer | Nitro (30) | 0x266, only while moving | MOVE speed index + byte 0x265 (≤ 15, 0x4c7930); faster turning |
| Rocket Launcher | Fast Repetition (39) | 0x266 | fire delay · byte 0x265 / 16 (0x4da650) |
| Heavy Tank | Invulnerability (45) | 0x265 | no damage (0x415270) |
| Fighter | Stealth (44) | 0x265 | invisible to other players (0x4fc1c0) |
| Tempest | Quad Damage (115) | 0x265 | projectile 140 · value/256 (×4) |
| Thunder | Amplifier (118) | 0x269 from a separate 0–100 meter recharged by 0x265 | projectile 169 · value/256 (×2) |

Transport (0x40c550, 0x4cc650): Transporter and Twister carry at most payload byte 0x267 (6) ground
units whose weights (payload 0x25f: Builder 1000, Tank 4000, Heavy Tank 6000, …) fit payload
0x265 (6000, +3000 with Extra Load / Twister Load Increase); above half capacity the carrier
moves one MOVE step slower. Cargo is lost with its carrier.
- Pickup/boarding decisions (0x419a60/0x419e10, 0x41a270/0x41a6e0) use reserved cells. The carrier requests the reciprocal boarding order when its previous goal is in sight; a passenger requests pickup only if the carrier is not already picking up and flag 8 permits orders. Arrival checks the unclamped two-row offset before clamping a new movement goal. Passengers WAIT at the dock, retaining stationary combat. Twister Improvement and capacity research use the carrier's original research owner; capacity arithmetic wraps as an unsigned short.
- Unload (0x41a140/0x41ab40, 0x4e6f10): the button targets a ground cell; the carrier's requested dock is two rows north. Clicking cargo HOT 165–170 requests that passenger at the carrier's current cell, appending if already unloading. Choose a dock with a free air cell and ground cell two rows south. The Transporter reserves the ground dock, descends in 4-pixel steps to 24, releases one passenger, and rises before repeating. The Twister releases one passenger per fast tick using the fixed nine-cell order around its southern dock (0x4e7660); its upgrade permits a nearby dock cell. Actions wait for movement to finish; completed loading/unloading ends on the following decision tick.
- Cancelling an approach (0x40c550) stops the matching partner too; a passenger's cancellation does not stop a carrier already descending/ascending. Public transport commands defer through loading/takeoff. Removal moves cell coordinates to the carrier while retaining the passenger's pixel position (0x4df770/0x4e6bf0/0x4e7460).
- Restoring a removed passenger or teleported unit (0x4dfc40) uses the layer-specific clockwise placement search (0x4fc800 / 0x4fc660), resets all movement coordinates, and clears the prior order. New production also searches, with an additional free southern landing dock for aircraft other than the Vampire.
- Patrol (0x41ac50) swaps saved endpoints after arrival or interruption. Harass (0x41ad50 / 0x4de950 / 0x4dea80) advances until acquisition/arrival/interruption, fires until a shot or ten slow ticks, withdraws, then waits fifty slow ticks and an empty acquisition before advancing again.
- Help orders (0x40b1a0) fight a nearby armed acquisition before pursuing the requested attacker. Escort help stays within the leader’s current sight disc; the escort must first be within its radius-4 following distance. Other helpers use their saved acceptance cell plus attack/help range.
- Retreat defaults to the original creation cell (0x4d1870), not a base selected at the time of retreat. Production, Market purchases and Control Center copies inherit their source building’s retreat point.

Building actions: robot buildings' own Demolish button (HOT 111) and Self-Repair both run
unattended at the repair rate (0x4db5e0 → 0x4e20d0, flag 0x2000000; Demolish needs no Builder).
Self-Repair (0x4e20d0) adds `maxHP × gridRatio / (buildTicks × 8)` (ratio 64–256) to an 8-bit HP
fraction per 5 Hz tick — an eighth of the construction rate — charging the difference of cumulative
HP prices and stalling without funds. At full HP it clears flag 0x2000000: the toggle switches off.
Demolish Buildings (Builder, HOT 30) is a separate mechanism: the Builder docks at the site like a
repair and stays — leaving stalls it — taking HP down at the construction rate in reverse (Builder
state 0x10, 0x4e5810: the same maxHP/buildTicks-per-tick formula as 0x4e38c0, several Builders
each subtracting their own share) and refunding the cost in proportion. `work.build.percent` is
recomputed from the falling HP every tick, so the building steps back down through its
construction-stage grids (animateBuilding, 0x4fd570) rather than the combat-damage ones. The
Recycle Facility uses footprint work cells 2–4, selected with the unit’s layer reservation and terrain rules (0x41cb40). Repair order 0x47 admits a damaged, non-hologram robot to one of six slots and removes its map occupancy and targeting registration (0x4edfc0). At 5 Hz, repair adds `maxHP × efficiency / buildTicks` to an 8-bit fractional HP accumulator; cost is the difference of cumulative HP prices using `cost × repairFactor >> 4` (0x4ee180). Exit and facility destruction restore occupants through 0x4dfc40, with an air/ground dock search first for aircraft (0x4ee8f0); aircraft take off again. Recycling (0x4edeb0) removes the unit immediately and deposits `HP × 40 × cost / maxHP` ore if capacity permits. The facility converts that ore to credits at 40 ore/credit, at its efficiency-scaled ore rate.

The automatic special ability (0x4dc1d0) runs at 5 Hz for every unit of every owner with the
auto flag on (Advanced Options 348; createEntity starts it on): it needs a full meter, and each
routine adds its own gate. The Invulnerability toggle (0x4e9240) requires flag 0x20000 — the
unit was damaged since the last 5 Hz pass (set by 0x415270 before the per-type branches,
cleared at the end of each entity's 5 Hz iteration); acquiring or shooting at a target does not
trigger it. Nitro (0x4e7f90) switches on while retreating in transit (state 0x19, +0x59 3), or
with 0x20000 while exploring (order 0x17), planting a Time Bomb (0x1d) or harassing (0x19); out of
transit an automatic Nitro (flag 0x400000) switches off when idle (order 1), retreating (0x10) or
harassing. Teleport (0x4e7350) needs it too. Stealth (0x4e9540) needs a sixteenth of its meter and 0x20000 while
exploring (order 0x17), retreating in transit (state 0x19, +0x59 3) or withdrawing from a Harass
leg (state 0x2a); it drops its target, sets both weapon cooldowns to payload byte 0x269 and plays
CONST 0x470. An automatic cloak (flag 0x400000) switches off once no enemy the Fighter could attack
stands on its sight disc (0x4fc1c0); a manual one does not. A stealthed Fighter's shot (0x4da650)
only uncloaks it, with the same cooldowns. Fast Repetition (0x4e8420), Napalm (0x4ea600), Quad Damage (0x4eaa30), Amplifier
(0x4ecaf0) and the targeted casts use their own conditions without 0x20000. Domination,
Incubation, Incendiary Missile,
Radioactive Cloud and Incinerator Beam cast only in state +0x45 1 (idle, Stop, Hold, Move,
attack-move), 0x1f (Patrol) or 0x49 / 0x4a (the 10 / 50-tick pauses between Harass legs,
0x4de950), and not in transit (+0x59 ≠ 3): never on an attack order against a target (state 2),
Escort, Explore, Retreat or work orders.

Domination (0x4e9920/0x4e9d80): with a full meter (payload 0x265 = 300) the Dominator attaches
effect 0x5a (aircraft 0x59) to an enemy unit in range. Controller +0x43 changes while original
research owner +0x44 is retained (0x4dcd70 / 0x4f0af0). There is no timer: +0x53 is set to
payload 0x16d (150) but never decremented, only zeroed. At 15 Hz (state 0x88), loss of the
original owner first copies the controller to +0x44, making control permanent; loss of the
controller returns the unit through 0x4f0c60. Control changes reset the retreat point, pending
commands and acquisition, with Stop deferred through loading/takeoff. Native transfer counts
human and robot types separately (150/100); the port’s transfer limits and neutral captures
still require completion.

Time Bomb (Explorer, research 31): a separate charge (+0xa3, 0x4e8260) holds payload byte 0x272
bombs ×100, recharged by payload 0x26e · maintenance% per 5 Hz tick. A planted bomb (type 63,
state 0x2d) counts down and spawns 0x4e (0x4e8300), which damages every entity in the 3×3 cells
once (0x4127b0) by payload 0x26a (2500). Planting (0x41b250) first approaches the site or a cardinal neighbour of the target, vacates the actual site, plants only after its ground occupant slot is empty, then returns to the saved origin. If another occupant claims the site, approach restarts. The fuse is payload 0x26c (15), set in 0x41b250 and decremented per 5 Hz tick: 3 s.

Land Mines (Builder, order 0x1e; decision 0x41c640, work 0x4e5bf0): visit the four offsets `(0,0), (1,0), (0,1), (1,1)` from tables 0x55b8c0/0x55b8d0. Skip occupied or construction-excluded cells; empty cells also reject rough terrain. Reservations do not exclude placement. An empty mined cell is approached and then skipped when the Builder occupies it. End at four cells or 100 owned mines. The Builder pays payload 0x265 (100) credits on the first work tick and counts +0xa4 at 5 Hz to payload 0x267 (100), scaled by the current owner’s Builder Improvement value / 16. Work waits for the actual destination cell, movement completion and paralysis to clear. Completing one mine advances +0xa2 and resets work progress; the next fast decision picks the next cell. Cancellation refunds an incomplete mine, except on death (0x40c550). The cell gets flag 0x20000000; fire on an empty mined cell reveals it (0x40000000, 0x4151b0). At 15 Hz, 0x4f24e0 checks the actual ground occupant, including moving phases. A non-allied occupant or a revealed cell detonates the mine; an allied building removes it harmlessly. Impact 0x4151b0 hits only that ground slot for payload 0x269 (300), with normal armour and civilian immunity; mine kills do not leave salvage. Empty cells use effect 80, occupied cells 117. Consumption clears both mine/revelation bits shared by effects on that cell. Radar starts at zero and updates from research 29 on each fast tick; a consumed mine with nonzero radar leaves effect 84, shrinking by one radius every payload 0x169 (6) slow ticks.

Teleport (Twister, research 111; 0x4e7350/0x4e7150): costs payload 0x268 (250) energy, moves
the Twister and its cargo, effect 0x90 at both ends. The old occupancy is removed before free-air placement, and movement state is reset. Recovery counts down payload 0x26c at 5 Hz and ends on the following zero tick; incoming attack is multiplied by ten before armour during recovery (0x415270). Camouflage (Raider, research 108): a
toggled ability draining payload 0x265 (0.6/tick); others see an Abominable and do not target
it; attacking or being attacked ends it.

Nova (Electro, research 113; 0x4eb8c0): costs payload 0x269 (200) energy and sends 32 rays
(0xbe–0xc0); the wave hits five 11×11 rings (table 0x55b4ac, multipliers 6…2) around the
Electro, one per 48 px travelled, for multiplier × payload 0x265 (10) attack.

Burning (0x4127b0 cases 0x6c/0x70, fire object 0x4f1030): a fire on a target deals
`attack · weight / 3000` per 5 Hz tick (armor added back, so it ignores armor) for the shooter's
payload 0x267 ticks; re-igniting keeps the longer lifetime. Fire sprites 0x5e/0x5f (weight ≥ 1500)
or 0x60/0x61, smoke 0x62–0x64 on buildings.
- Napalm (Flamethrower, research 38, 0x4ea600): toggled, drains payload 0x26b; while on, each cone
  hit also ignites the target with attack payload 0x267 (5) for payload 0x269 (50) ticks.
- Incendiary Missile (Chopper, research 40; 0x4e86b0, 0x4e8f20): a full meter fires 0x6c with
  payload 0x265 attack (5); everything in the 3×3 impact cells catches fire for 40 ticks.
  In auto mode it fires only with a hostile ground entity listed (0x4fb450), at the cell in range
  whose 3×3 ground occupants score most (0x4e8900: 10 armed against the Chopper, 5 unit, 1
  building; burning ones break ties; anything not hostile voids the cell) — never at aircraft.
- Airstrike (Transporter, original-owner research 34; order 0x1b): dispatch 0x407860 requires a non-hologram, full charge, no partially dropped salvo and a target at least three cells away in Chebyshev distance. The flight goal is two rows north of the requested impact cell (0x41d9b0). Decision 0x41b0a0 drops at movement checkpoints (flag 0x80000) with remaining distances less than 3, 2 and 1; repeated decisions cannot double-drop at the same checkpoint. Each 0x48 bomb flies 48 pixels south from the extent point and impacts two rows south of the actual cell, clamped at the map edge (0x4e7c40 / 0x4d53d0). Payload 0x268 attack (400): centre full, the other eight cells half. Arrival, or path interruption within five cells, swaps to the departure destination and clears the charge; the return ends on reaching its reserved destination. Charge +0xb4 starts at zero, recharges by payload 0x26a times maintenance/100 each slow tick, and caps at 100 in 16.16 fixed point (0x4e7d30); paralysis blocks recharge. The third drop spends the charge. Cancelling after a partial salvo spends a still-full charge; cancelling before any drop retains it (0x40c550). Queued commands are validated when executed (0x407780).
- Incubation (Dominator, research 35; 0x4ea220): payload 0x267 (200) energy plants 0x5b in an
  Abominable (flag 0x800000, timer = its payload 0x265 = 600); when the timer runs out (0x4ed1e0)
  it bursts and a Vampire emerges for the incubating player. A camouflaged Raider only loses its
  disguise.

- Radioactive Cloud (Chaos, research 117; 0x4eae60): a full meter fires 0xa0; it leaves cloud
  0xa2 (state 0x89) that hits everything (both sides) in a radius payload 0x269 (2) disc every
  5 Hz tick for payload 0x267 (5) ticks, for payload 0x265 (40) · weight / 3000.
  In auto mode (0x4eb120, with a target acquired) it fires at the cell in range whose radius-2
  disc holds most visible ground units and finished towers on cells of ground path cost 1, ties
  to the smallest |dx|+|dy| sum; anything not hostile voids the cell (0x4eb370).
- Incinerator Beam (Incinerator, original-owner research 119; commands 0x52/0x59): command validation requires a full meter and rejects holograms, without an enemy/range restriction. State 0x45 approaches until the target footprint is reachable from the reserved cell (0x41d4a0). Action 0x4ec410 waits for primary-weapon aiming, then launches projectile 166 at the captured aim point with turret facing and payload 0x269 damage (1200). It spends energy, marks fired and sets primary cooldown only when allocation succeeds, then dispatches Stop; loss of charge stops too. Automatic casting requires stationary states 1/0x1f/0x49/0x4a and picks the hostile ground candidate with greatest unsigned-16-bit total weapon damage, then HP (0x4fa680), rejecting a selected invulnerable Heavy Tank. It prepends continuation commands via 0x4df110/0x4df420; Hold and helper orders do not resume. Route continuations expand remaining points and preserve native reflection/wrapping; Harass resumes its recovery leg.
- Energy Steal (Electro, original-owner research 112; order 0x51): command validation 0x407860 accepts buildings of any owner, excluding Time Bombs and types 257–383, rejects holograms and duplicate targets, and runs when a queued command executes. Decision 0x418d40 chooses the nearest footprint cell with value 2/3/4 in row scan order, preferring free cells unless the reserved cell is already a work cell. Dead, hidden, removed, unfinished or demolishing targets end the order. Approach state 0x43 finishes movement before turning to `[14,10,2,6]`, indexed by target quadrant (0x55eb9c). Only the required facing attaches cable effect 164 and enters state 0x44 (0x4eba40); its two graphics parts loop the facing-quadrant animation at the Electro's extent point. Attachment increments the target's byte leech count and immediately adds payload 0x26c (500) per leech to its grid demand (0x4e06b0). At 5 Hz, 0x4ebb40 reads the building's allocated power, floors efficiency at 64/256 and caps it by HP quarter `[64,192,192,256,256]`. Original-owner Nova research 113 gates the gain `uint32(payload 0x26e × efficiency) >> 8`, capped at 250 energy. Every attached work tick marks the target's minimap hit; hostile leeching also pings and announces attacks on the viewer's or an allied base. Cleanup 0x40c550 removes the cable and decrements the count immediately; demand catches up when that building updates in the newest-first slow loop. Save/load retains this pending demand and restores the persistent cable without a sound or RNG draw.

- Force Field (Avenger/Thunder/Apocalypse, research 136; order 0x4d, 0x4d98e0, 0x415270): with a
  full meter the shield (0x92 Apocalypse, 0x93 others) takes damage from energy before HP and drains
  research 136's value (0.4/tick); it collapses when energy runs out. Down, the meter recharges by
  payload 0x234, or by Advanced Force Field's value (137) once researched (0x4db5e0). The
  Thunder's Amplifier keeps its separate 0–100 meter. The shield is an effect linked to the unit
  (+0x7c, 0x4f0ce0, sound CONST 0x488; unlinked by 0x4f0ec0, CONST 0x48c) that sits on the unit's
  fire point every tick (0x4f0dd0), plays animation 1 on each hit (0x4f0ea0) and goes once the
  unit has no energy or dies (0x4f0d70). Automatic casting (0x4d99c0) raises it only when hit
  since the last slow tick (0x20000) with whole energy · 16 ≥ max & 0xfff0, and drops a shield it
  raised after type byte 0x239 (15) slow ticks without a hit (+0x7e, reset by 0x415270); a
  manually raised shield stays.

- Clone / Hologram (Control Center, research 106 / 105; orders 0x49 / 0x4a, 0x4ef0d0 / 0x4ef400):
  each use spends 100 of a charge (+0xcf / +0xd3) refilled by payload 0x37d / 0x381 (5461 / 7282,
  16.16) · efficiency / 256 per 5 Hz tick up to bytes 0x385 / 0x386 (5) × 100. The copy of the
  chosen unit appears at the exit; holograms (flag 0x80000000) deal no damage (0x415270) but take
  it like the unit they copy, and die without scraps, gas or kill statistics. Creation plays effect
  0x7a on the hologram and on its original (0x4ef400); a hologram dies with 0x7a instead of an
  explosion (0x4dc7a0), and a Control Center's death dispels every hologram of its owner
  (0x403c50). Only its own side (relation 2) sees one as a hologram: each part at level
  ((flags >> 2) & 7) + 4 with that level's palette bank (0x4d8810), its shadow at level 6
  (0x4d8cb0), and "Hologram" (STRING 90) for its name in the selection panel (0x4bc730).

- Freeze Devices (Morpher, research 107; order 0x5c, 0x4e5e90 / 0x4e6160): face 6, pay 250, play animation 2 to its hold marker, count 200 slow ticks (current-owner research 27 scales by value / 16), then play animation 4 to its hold marker. Deployment consumes the Morpher and places up to five devices (0xcd) on the cross in table 0x55eacc, capped with land mines at 100 per player. Any mined cell in the cross reveals and delays all deployment. Cancellation refunds opening/working phases, but not closing or death.
  Display (both types): a viewer who shares the owner's sight (0x78566 count: self, mutual allies, players any of them monitors; 0x4f3830) sees idle animation 0 and blink 1, also under fog; anyone else sees blank 2 and the flash-only blink 3, only where they have sight (0x4d8ef0). The 5 Hz states 0x87/0x9f count the timer down and start the blink at zero; at 15 Hz the hold bit returns to idle and reloads payload 0x169 slow ticks. Shared sight also adds those mines' radar.
  Spawn (0x4d53d0) sets the same mine bit as type 0x4f, clears revelation, sets radar to research 29's value without a research gate, and draws the blink timer. Trigger (0x4f2940) runs before units at 15 Hz: actual ground non-allies trigger except while driving (path status 3, movement phases 2–6). Buildings remove devices harmlessly, revealed cells consume them even when empty, and civilian/flag states 0x4b/0x4c are immune to paralysis. Other eligible occupants receive research 107's value in +0x85; 0x4de390 decrements it at 5 Hz before work. The remaining sight effect (0x54, 0x4f1510) reduces its radius once per payload 0x169 slow ticks, removing after radius zero expires.

- Death handler 0x403c50: a Transporter's cargo dies with it unless Eject System (33) sets it down
  (0x4e7860), scanning the nine southern exit cells in table order; passengers without an exit die. A Vampire with Corrosive Gas (36) leaves gas 0x5d (payload 0x265 = 25 attack, payload
  0x267 = 60 pulses) on the 3×3 cells, hitting ground and air but sparing Vampires; the order ';'
  (state 0x4e, 0x417670) makes it burst on purpose. Each pulse visits occupied cells
  center first, then clockwise from north, air before ground; damage is attributed to neutral
  owner 8. Occupancy, rather than rounded visual position, determines hits during movement.

- ICBM (Headquarters, research 26; order '<', 0x4d7fe0, charge 0x4eeca0): one missile charges by
  payload 0x37d (1092) · efficiency / 256 per 5 Hz tick to 100 (about 20 minutes). Launched (all
  players told, CONST 0x498), it counts payload 0x383 (150) 5 Hz ticks (0x401000 case 0x8b), then
  falls as projectile 0x6e (speed 40) and hits everything in a radius payload 0x385 (2) disc for
  payload 0x381 (10000). The HQ does not charge while its missile is in flight (+0xd3). Spy mission 5
  (chance uses the missile owner's counter-intelligence) disarms the first non-allied,
  non-redirected missile (humans, clears +0xd3) or redirects it (robots, case 0xb): the spy's player
  takes the missile and it lands on the mission's region ± a random offset within the radius
  (marked +0x152).

Research effects on work and units:
- Builder Improvement (27): human building work (construction, repair, demolition) takes payload
  0x232 · value / 16 ticks (0x4e38c0, 0x4ee180).
- Extra Plating (Tank, 42; 0x4e7dc0): a second pool of payload 0x265 (150), refilled by payload
  0x267 · maintenance% per 5 Hz tick, takes damage before HP.
- Cheaper / Faster Repair (121 / 122; 0x4ee180): Recycle Facility repairs cost value 8 instead of
  the facility's 12, and take value / 16 of the time.
- Create Abominable (25) unlocks Abominables at the Headquarters.
- Radar for the Mines (29): own land mines watch a radius of the value (3) around them.
- Twister Improvement (110; 0x41a270): without it units board a Twister only from the cell two rows
  south of it; the upgrade permits the surrounding radius-1 disc.

All special abilities in the original's order table (0x407860) are now modelled.

## AI

Ported from the native AI (0x45c7a0–0x480c50, object `DAT_00596ed8`, 0x42ec bytes per player);
code in `public/sim/ai.mjs` (planner), `ai-knowledge.mjs` (engine-side knowledge),
`ai-modules.mjs`, `ai-defence.mjs`, `ai-attack.mjs`.

- **Clock.** Scheduler table 0x55e958 runs task 0x67 on 8 of every 15 ticks (tick % 15 even),
  before the simulation step; each run serves the next of 8 player slots (cursor starts at 7).
  A computer player then times out requests (0x45cd40), plans (0x45cf50), increments its
  counter and runs every enabled module whose period divides it (dispatcher 0x4704c0).
- **Difficulty** byte 0x593c33: 0 easy, 1 normal (default), 2 hard. It scales army caps
  (0x55d770: 2500/7500/15000), the weak-army ratio (0x55d780: 0.33/0.5/0.66), retry delays
  after a failed attack (0x55d448: 1200/600/0 ticks), troop shares (0x55dc3c) and which attack
  strategies are allowed.
  The port adds difficulty 3, Trained: Hard with each computer player's copy of these tables
  (public/sim/ai-tuning.mjs) overridden by values found by `node tools/tune.mjs tune`, one set
  per race.
- **Requests.** Modules post requests (kind 0 credit reservation, 1 build at x,y, 2 obtain unit,
  3 obtain building, 4 worker, 5 use entity, 6 group, 7 transport, 8 replace, 9 repair; status
  0 wait, 1 admitted, 2 done, 3 failed, 4 group done, 5 cancelled, 6 retry). The planner expands
  each admitted request into a work stack of up to 12 dependencies (unit ← factory ← builder …),
  16 stacks per player, plus 16 orphan records for workers whose request vanished. A stride
  scheduler (0x460bb0) admits one request per tick: score = prior/Σprior + history, winner −1;
  modules with priority ≥ 100 are exclusive. Entities carry use/alloc marks naming the request
  that holds them.
- **Knowledge.** Per player, 8×8-cell quad records (enemy/own ground, air, tower HP and DPS,
  building value, counts, losses, scrap, owners) refreshed at 5 Hz (≤ 4 quads per tick, 0x41ded0)
  and when units enter a quad or die; known mines; own building clusters (base list, including the
  native split that drops nodes); credit statistics (income/upkeep per minute, four-minute average).
- **Modules.** 0 master (enables the others by race and economy), 1 research (scientist priorities,
  research rate), 2 intelligence (missions, viruses, ICBM defence), 3 reconnaissance (scouts,
  holograms, Open Sight, enemy statistics), 4 mining (claims mines by value, extractors/processors,
  depots, scrap collection), 5 energy (plants by grid demand, substations, solar, surplus
  demolition), 6 defence (base area, towers, land mines, troops, Abominable hunting), 7 auxiliary
  defence (garrisons), 8 maintenance (slider, repairs), 9 attack, 10 recycling (selling to the
  Market), 11 diplomacy (credit gifts only — no alliances in this port).
- **Attack (module 9).** Positions are enemy building clusters split to ≤ 16×16 cells (0x4685a0),
  known enemy mines, or else any known enemy (max 32). Entry quads within 3 rings must be free of
  enemy fire and within route cost 100 from the main base (Dijkstra 0x468c40). Strategies:
  0 assault with two unit types, 1 ICBM on a mine, 2 ICBM on towers then assault, 3 two assaults
  on one player (hard only), 4 Lock Buildings then assault; 5 (flag raid) is never enabled.
  An assault's score (0x46a240) combines the battle estimate (0x46d4f0, clamped 30–150) with
  nearby ore, distance from the base, losses taken there, buildings and defenders, and each
  enemy's factor (0x46ca60: mine share, last building killer +1000, human +1000, capped 1.5).
  The army is requested, reinforced from idle units, carried to the entry, then fights quad by
  quad (0x46bb30 / 0x46c570). A separate state machine sends a charged Chopper (Incendiary) or
  Chaos (Radioactive Cloud) at the densest enemy minefield.

Approximations: unit Advanced Options orders (0x1a) and alliances are skipped.

## Selection visibility

The ongoing UI handler `0x449fc0` checks a single selection with `0x4d8ef0`;
a nonzero visibility result calls `0x44cd30`, which clears the entity's selected
flag and the selection count, then invalidates the panel. `0x4d8ef0` checks current
sight, including any visible footprint cell for buildings, rather than merely
explored terrain. The click-selection filter `0x44d530` uses the same check.
The port prunes selections before rendering each frame using the renderer's current
visibility rule; remembered buildings cannot retain live selection information.
Own entities remain selectable, and removed/contained entities are also pruned.

Control groups use a separate removal path. The death handler `0x403c50` calls
`0x429560` before marking the entity removed. That routine scans all ten groups,
decrements each matching group's count and fills the vacated slot with its last
member. Morpher construction (`0x4e2730` → `0x417610` → death order 4) uses the
same path. The site can inherit the active selection, but the old id is simply
removed from its groups. A Morpher emerging from a destroyed building likewise
receives no group membership from that building.

## Sounds

- Effects are mono 22050 Hz 16-bit buffers (0x541860). At most 16 sounds are queued per frame,
  lower record priority (+0x1c) yielding.
- Mixer slot choice (0x5427d0): a sound is refused while another of its voice group (record +0x18:
  1–36, one per unit type's voices; 0 none) plays, so repeated orders don't talk over the
  current line (the sequence still advances). The same id again within SOUND header word 4
  (12 ticks of the 120 Hz timer, 100 ms) restarts that copy only if louder, else is dropped;
  otherwise at most record +4 copies of an id play at once.
- Positional player 0x501f40 (cell coordinates): distance `d = max(|dx|, |dy|)` from the screen
  centre; volume full for `d < 4`, `(3170 − 90d) / 2900` up to 32, a tenth beyond. The channel
  away from the sound gets `(10 − |dx|)·100/700` for `3 < |dx| < 11`, silence beyond. A sound
  already playing this frame is only made louder, not restarted. Sounds of hidden entities are
  skipped (0x4d8ef0). Both channel volumes are percents of the effects volume; DirectSound
  gets the louder as volume and the difference as pan (0x542140), each through the table built in
  0x5415d0: `−1000·log2(100 / v)` hundredths of a dB, −10000 at 0 — so a tenth is −33 dB.
- Every INFOTIPO spawn (0x4d53d0: projectiles, impacts, explosions, trails) plays payload 0x16a
  (+ random(payload 0x16c) variants) unless it is −1.
- Voices (non-positional 0x502200, voice volume): payload 0x23d base; selection
  `base + seq[0x241 + i]` (count 0x259, 0x44b040); move-type orders seq 0x249 (count 0x25a,
  0x44b200); attack-type orders seq 0x251 (count 0x25b, 0x456200); `i` cycles per unit type.
  Units that are not the player's give the generic CONST 0x3a8 (sound 2).
- Payload 0x23f is the "ready" voice for finished production (0x4e0900) and construction
  (0x4e1210, 0x4e38c0), own player only.
- The CONST_{HUM,ROB}_{640,800,1024} sections are `u32 count` + u32 values read as
  `*(DAT_00596ed0) + offset`; 0x390–0x3c4 and 0x448–0x4ac hold UI and event sound ids
  (0x3a4 = sound 0, played only when a building site is accepted, 0x44db60; HUD buttons are silent); 0x3c8–0x444 are interface graphics.

- Music (streamed by 0x502b30, started by 0x5024b0): the next track (0x502700) follows the program
  state `DAT_00593210` — menus (1) loop track 0; a battle (2) starts at track 1 for humans or 4
  for robots (player setup +4; 0x50e0f0 / 0x43cdc0, not for a defeated player) and cycles
  1→2→3→1 or 4→5→6→4 without a gap; quitting (3) ends after the track. Closing the menus
  (0x48be00) stops it; so does the battle's end (0x433290), which then plays CONST 0x4a8 (sound 7)
  for Victory or 0x4ac (sound 8) for Defeat, STRING 303 / 304. Music volume 0 stops it and a
  non-zero volume resumes (0x5025a0).

Not mapped yet: the event sounds at CONST 0x44c–0x49c (used by ability code at 0x4e6bf0–0x4f2940);
CONST 0x4a0 / 0x4a4 are the Transporter's load / unload sounds (54 / 56).

## Construction, production, repair

- Both factions pay the **full cost upfront**, refused when credits < cost. The building starts at 1/8 HP and is flagged prepaid (+0x28 bit 0x1000000). The pro-rata charge in 0x4e38c0 applies only to buildings without that flag.
  - **Humans** (Builder, 0x4e3060): the Builder walks to the site, pays on arrival and creates the building. The building then grows by maxHP·256/buildTicks per slow tick (0x4e38c0, state 0xb) **only while the Builder stays**. When the last construction worker leaves, `cleanupOrder` (0x40c550) clears prepayment and refunds `cost − creditsPaid` to the building owner. A repair order resumes it with cumulative charges for the remaining work; combat damage is preserved. 0x4e38c0 runs once per Builder on site (state 0xe repair of a site in state 0xc falls through to 0xb), so every helping Builder adds its own step.
  - **Robots** (Morpher, 0x4e2730): the Morpher pays, is removed, and the building (state 0xc) **completes itself** at the same rate (0x4e1210). No builder is needed. A Morpher that was the whole selection (+0x28 bit 2, mode +0x3ae3 = 1) hands it to the site (0x44cd30 / 0x44ce30), whose panel is page 0 with no buttons and drops the pending command (0x43a0d0); in a larger selection or control group the removed Morpher is just dropped (0x403c50 → 0x44d1d0 / 0x429560).
  - A robot building that dies or is demolished (also a site; death handler 0x403c50, any cause but 3, an eliminated player's units bursting) leaves a Morpher at its centre (spiral 0x4fc800) with the HP stored at morphing (work +0x14; a Morpher's full HP otherwise) for research owner +0x16, re-dominated when +0x17 is set (effect 0x59). It waits payload 0x26b slow ticks in state 0x52, takes over the building's selection and AI request (event 0x11). With 100 robot units (Twisters excluded) it is refused with STRING 441. It also joins the shared-seat list (0x44d780) if the building was in it: when two network seats control one player (session slot +0x1c), each seat's selection is sent as net command 99 (0x4ce680) and kept by the other seat as entity flag 4 in list +0x3ced (count +0x3eed), removed by 0x44d820. It is always empty in single player.
- Production 0x4e0900 (5 Hz): progress += maxHP · efficiency / buildTicks; done after `productionTicks` slow ticks at full efficiency. Units are paid when queued (UI path 0x484320). `createEntity` (0x4d1870) searches from the factory's exit cell, payload 0x358/0x35a (`spawnX/Y`): ground units use 0x4fc800, the Vampire uses 0x4fc660, and other aircraft use 0x4fcd60, requiring a free ground landing dock two rows south. Searches check occupants and reservations separately and walk clockwise rings; if the entire map is full, the original cell is retained. Market purchases and Control Center copies call the same creation routine.
- Construction placement (0x418210 / 0x417eb0): human Builders use footprint work cells 2–4; ordinary Morphers enter the site centre, while mining Morphers use work cells. A temporary solid-cell occupant causes WAIT at arrival and AI event 5/9 to clear the footprint. Rough solid cells or occupancy bit 0x80000000 end a non-mining order. Type 0xbb sets that bit in a 3×3 square without blocking movement. Human mining sites require a mine on every solid cell; robot mining decisions tolerate empty cells. A human Builder joins an existing same-type owned site instead of paying twice.
- Construction entry (0x4e3060 / 0x4e2730 / 0x4e4d50) runs at 15 Hz. Builders turn before paying or joining work; Morphers transform without a docking turn. Original creation removes the Morpher and mine before installing the building mask. Construction uses an integer accumulator with eight fractional bits (0x4e38c0 / 0x4e1210): add `floor(maxHP × 256 / buildTicks)` and apply only the difference of whole HP to current health. Damage sustained during construction persists. Repairs of leaking human nuclear/ore buildings become paid reconstruction.
- Builder repair 0x4e5030 and demolition 0x4e5810 share the building’s eight-bit HP fraction. Repair charges `floor(cost × newHP / maxHP) − floor(cost × oldHP / maxHP)` and preserves both HP and fraction when funds are insufficient; demolition refunds the reverse difference. The robot demolition routine 0x4e1e20 uses the same arithmetic. Docking into demolition (0x4e53a0) uses crane animations `[5,4,5,4]`, cancels/refunds queued production and disconnects the power grid. The last demolition worker leaving changes the surviving building to site state 0x0c, with fixed progress `HP << 8` and paid credits `floor(HP × cost / maxHP)`. It keeps its existing prepayment and command flags and stays disconnected until construction completes. State 0x0c is retained even if demolition was cancelled before the first HP loss.
- Building efficiency (0x500260): `power ratio`, floored at 64/256 and capped by HP quarter `[64,192,192,256,256]` (table 0x55f070).
- Footprint: payload 700 is a 6×8 mask (`footprintMask`); mask cell (c,r) covers map cell (x+c−3, y+r−4) (0x4d3ec0). Only value 1 blocks (0x4cbc60); 2–4 are walkable work cells (0x417eb0), e.g. the four corner outputs (3) of Ore Extractors, Mining Facilities and Refineries, where gatherers dock. Scraps block their own cell (1) and are loaded from the four cells beside it (3).
- Work cells (0x4190c0 gather, 0x4195f0 unload: value 3; 0x418210 build site, 0x418670 assist/repair, 0x418a20 Builder demolition: values 2–4): the unit heads for the matching cell nearest to it (Manhattan, row-major scan, first wins), a free one if any, otherwise an occupied one, and has arrived once it stands on one. The HQ unloads at (−1,−2), (−1,2) and (1,−2).
- Build site (0x418210): once the builder is on a work cell, a unit on any value-1 cell blocks the site (message, order dropped). 0x4e3060 / 0x4e2730 then turn the builder to `0x55eab4[(x ≤ site.x)·2 + (y ≤ site.y)]` before paying.

## Tree fires

- Clicking a live or dead tree (224–254) issues an attack (0x456a10), including with the Attack
  command. Trees use the building weapon mask (kind 1), remain excluded from automatic enemy
  scans, and on destruction release their footprint and play effect 0x58 (0x4dc7a0).
- Trees 224–243 start in state 4, dead trees 244–254 in state 8 with HP payload 0x36f (0x4d1870).
- Below payload 0x36d (130) HP a tree burns (state 5). Every other 5 Hz tick it spreads fire (0x4171d0): each object on the 3×3 cells (itself included, dead trees and mines excluded) takes the value of table 0x55b724 for its cell once, armor applying, and the others get a flame. The row is 0 in calm air (wind < 10), else wind direction + 1, so fire runs downwind. The tree also puts flames or smoke 0x62–0x64 up at its payload (0x22b, 0x22d) point.
- Below payload 0x36f (25) it turns into a random type of its payload 0x371 list (count 0x379), a dead tree (0x4d5090), burns on for that type's 0x37a ticks (state 6), smokes (7) and goes out (8).
- Smoke 0x62–0x64 drifts every tick (0x417b40): calm air lifts it 4–6 px, wind moves it by tables 0x55b840 / 0x55b880 (wind 10–49) or 0x55b7c0 / 0x55b800 (50+) per direction, ±1 px jitter.

## Power

- Supply payload 0x360 (`powerSupply`), demand payload 0x362 (`powerDemand`). 0x478360: the Wind Power Plant adds wind speed − 50; on high ground (terrain flag 0x8000) it adds research 12's value (50), the Solar Collector research 92's.
- Wind (0x412650, every 5 Hz tick; starts at a random direction 0–15 and speed 0–99): each steps by one toward a target, the direction the shorter way round. A reached direction picks a new target 20% of the time and waits 10–49 ticks between steps; a reached speed waits 10–49 ticks 80% of the time, else picks a new target; speed steps wait 0–4 ticks.
- Grids are kept incrementally (store DAT_005959a8): ids 1… allocated in order (count at +0x8e80, at most 0xf0 human grids), robots' wireless grid 0xf0 + owner (0x42dc90), totals per grid and each building's own supply and demand.
- Humans (faction byte payload 0x238 = 0, 0x42dd10): a finished building walks its sight disc (GUARD_MSK list order) and links to every grid building whose anchor cell is in it and that has it in its own sight disc — any owner's; the grids it touches merge (0x42e090: the second joins the first and the last id moves into the freed slot), else it starts a new grid. Transmission Substations extend them.
- A building leaves its grid when destroyed, locked (Lock Buildings, 0x486ab0), demolished or taken over (0x42e230); the rest is flooded again over the links, the first part keeping the id and every further part getting a new one.
- Plant supply follows wind and research every tick and drops a quarter below 3/4 HP, three quarters below 1/4 (0x4e0450 / 0x5001d0).
- A building's ratio is ⌊⌊demand · grid supply / grid demand⌋ · 256 / demand⌋ (0x42e690), 256 for buildings with no demand or outside any grid; efficiency floors it at 64 (0x500260).

## Economy

- Ore extractor / mining facility (state 0x13 via gatherer, 0x4ed6f0) and processor / assimilator (state 0x14, 0x4edbb0): **ore per slow tick = oreRate · richness · efficiency / 25600** (oreRate payload 0x36d).
- Richness (25–45) and ore type come from map object bytes `raw[4]`, `raw[8]`; the extractor replaces the mine and carries them. Richness drops by 1 per `depletion` ore (payload 0x379, 600 000), never below 25.
- When an extractor, processor, mining facility, or ore assimilator dies, the native death handler
  recreates a neutral mine at its cell (type 0xff, owner 8), retaining the building's current
  richness and ore type (`0x403c50` → `getPowerSupply`).
- Gatherer capacity payload 0x269 (`cargo`, 20 000 ore); unloads payload 0x265 (`unloadRate`, 900) per slow tick into a depot (0x4e6a90), up to depot capacity payload 0x371 (500 000).
- Gatherers and depots keep ore per ore type (gatherer +0xa0…, depot +0xbd…; mines are type 0 or 1, scraps type 2). Loading (0x4e6670) adds to the source's type; unloading (0x4e6a90) moves the first type carried.
- Refining (depot state 0x18, 0x4eeb40): the first ore type with at least one credit's worth is refined at **`[60, 90, 40][oreType]` ore per credit** (0x55f79c). A shared counter (+0xc9) grows by oreRate · efficiency / 256 per slow tick (HQ 250, Refinery 750), capped at that type's stock; whole credits leave the stock. The depot shows Σ ⌊stock[type] / divisor⌋ (0x4bb620). Processors use the same divisors. 0x4ee180 is the Recycle Facility (state 0x3f), which converts its stock at 40 (0x55f7a0).
- Scraps: HP × payload 0x375 (200) ore; a gatherer takes the scraps' payload 0x36d (600) per slow
  tick (0x4ed6f0 with richness 100), HP = max(1, floor(remaining / 0x375)), removed at zero ore.
  Damage also removes damage × 200 ore (0x415270). Ore remainders persist through save/load.
  Normal ground deaths (0x403c50) drop salvage with probability 1/3 for types 0,2–5,25–28
  and 3/4 for types 1,6,7,29–31. Holograms, removed/carried units, mine explosions and the
  scenario's no-scraps flag suppress drops; attached infiltrators suppress gatherer drops.
  Start with 10,000–19,999 ore, repeatedly halve until floor(ore/40) ≤ the unit's cost, then
  create only if ore > 200 and the old anchor cell is unoccupied. Failed rolls leave scorch
  effect 135. Scraps are neutral, ore type 2, with a random appearance 0–3 (sprite offset
  appearance × 4); each appearance has four HP sizes (0x4d8590, 0x4fd570). Map scraps load
  exact ore from raw[4..7] and appearance from raw[8], with HP capped by the stored map HP.
- Docking (0x4e6470 extractor/scraps, 0x4e6990 depot): the gatherer first turns, then switches to
  loading (state 0x13) or unloading (0x17). Extractors and depots: facing `[6,2,10,14][(x<tx)·2 +
  (y<ty)]` (0x55eaf4 / 0x55eb08), its back to the building. Scraps: `0x55eaf8[col·4 + row]` with
  col 0/1/2 for x >, =, < and row 0/1/2 for y >, =, <, its front to the scraps.

## Maintenance and upkeep

- Budget warnings (`0x4024b0`, after upkeep billing): after an initial 300 simulation ticks,
  check the local player's four completed minutes of average income minus upkeep. Below
  100 credits/minute, warn if projected upkeep exceeds 1000 or research spending is positive.
  `0x4357f0` estimates upkeep as `(eligible unit costs + floor(humanCount² × 40) +
  floor(robotCount² × 60)) / floor(9000 / (setting × 3))`, truncated; zero setting gives zero.
  Research uses the catalogue-wide `floor(sum(cost) × 300 / sum(time))` (`0x505ee0`),
  multiplied per active laboratory by research percent and building efficiency / 25600.
  The larger estimate selects STRING 478 “Maintenance too expensive” / CONST `0x3c4`,
  or STRING 479 “Research too expensive” / CONST `0x3c8`; maintenance wins ties.
  Both share a 300-tick cooldown, with a strict `currentTick > deadline` check (about
  20 seconds at normal speed). Credit balance itself is not a trigger. Income history
  advances even with computer opponents disabled.


- Player maintenance setting defaults to 100 (0x41db40, player record +0xdcfa). CONST_HUM_640 values: 9000 (+0x300), 30 (+0x304), 6 (+0x308).
- `0x435360` bills living, owned kind-0 units, including transported units, except Vampire (11), Soldier (49), Abominable (50), and holograms. Each contributes `floor(cost × 65536 / floor(900000 / setting))` in 16.16 credits per 5 Hz tick; setting zero skips contributions.
- `0x4355e0` also bills combat-unit counts separately by faction, excluding Builder, Gatherer, Morpher and Marauder: `floor(count² × coefficient × 256 / (900000 / setting))` in 16.16 credits. The coefficients are CONST_HUM_640 payload 0x30c = 10240 for humans and 0x310 = 15360 for robots. The floating-point operands were verified in disassembly at 0x43565f–0x435719 (the C export omits the x87 arguments).
- Integer credits are billed, retaining the fractional balance even during shortfalls. With no credits the effective maintenance level is zero, including ticks where the integer bill is zero; otherwise it is the setting or `floor(setting × available / due)` when underfunded. Eligible unit levels drift toward the previous bill's affordable level, up 1 per 30 slow ticks and down 1 per 6; exempt units do not drift.

## Rendering facts

- Sprite origin = `cell × (48, 24) + payload (0x15c, 0x15e)` (`drawX`, `drawY`; 0x4d3ce0). Verified against the running original on Duel.
- Graphics part flag 0x400 = always drawn; parts without it are conditional (Heavy Tank slot 1 = Invulnerability glow).
- Graphics slot 5 is the ground shadow; aircraft draw it 51–52 px lower. 0x4d8cb0: with payload 0x162 (entity +0x40) = 255 the shadow sprite is slot 5's base + part 0's facing (mirrored past south), no animation; otherwise it is slot 5's base + the animation frame of that part, + its facing only when that part is directional, and only while that part is visible (aircraft, Morpher, Electro, Chaos and the Wind Power Plant rotor use part 0).
- Draw lists (0x5241d0): effects and projectiles first go into list payload 0x168 (0 under everything, 1, 4, 9 on top); then the visible cells are walked row by row, left to right. An air unit's cell (0x2000000 anchor) adds its shadow to list 3, its ellipse to 7, bars and parts to 8; a ground object's cell (0x1000000 anchor: a moving unit's anchor stays on the cell it leaves until the step ends) adds its ellipse to 1 and bars, building grid, shadow and parts to 2 (mines to 0). The lists are drawn 0 → 9.
- Building grids (0x4fd570): while under construction the stage is `table 0x55f000[percent]` (0–24% → 0 … 88–99% → 6). Once complete it is `[9,8,8,7,7][HP·4/max]` (table 0x55f068), so **stage 7 is the intact building**. Grids 10–19 are the matching shadows.
- Grids are drawn at `cell × (48,24) − (144, 96)`, so grid cell (3,4) is the object's own cell. Animated overlays (slots 0–4, shadow slot 5) are drawn at `cell × (48,24) + draw offset + record (x,y)`; frame counts are the sprite runs up to the next referenced sprite.
- Animation (0x4d8810 draw, 0x4d8390 advance): each graphics part has a state word with a 3-bit animation id and a frame index. Part sprite = record base + `animFrames[animStart[id] + frame]` (+ facing 0–8 when flag bit 0; 9–15 mirrored). Tables: payload 0x54 (`animStart`) and 0x5c (`animFrames`); entries 0xfe loop, 0xff stop, 0xfd hold, 0xfc hide. One entry per tick for units (5 Hz for building parts).
- Per-action ids, payload 0x1cc (`animGroups`), 6 bytes per action (one per part, 0xff = none): idle, move, fire slot 0, fire slot 1 (set by 0x4da650 when firing; one-shot).
- Work animations are set in code:
  - Builder (0x4e3060): first turns to the site by quadrant `[14,10,2,6]` (0x55eab4, index
    `(x ≤ site.x)·2 + (y ≤ site.y)`), then hides part 0 (bit 0x2000 cleared) and shows part 1, the
    crane with its crates, at that facing playing `[3,2,3,2]` (0x55eab8), during both construction
    and repair work.
  - Gatherers: anim 2 (lights) only on scraps; at an extractor each part takes payload 0x1cc
    (0xff, none) and unloading changes nothing.
- 0x4d8810 mirrors every part whose facing is past south (9–15), directional or not; only
  directional parts add the facing column.
  - Buildings (0x4fd570, by type; parts not listed stay still):
    | Building | Part animations |
    | --- | --- |
    | HQ (12) | radar 0 (facing the wind direction) and flag 1 always; intake 2 on dock bit 4; exit lights 3 while producing |
    | Vehicles/Aircraft/Advanced Factory (13/14/38) | part 0 anim 0 while producing |
    | Basic Factory (37) | parts 0/1 anims 0/1 while producing |
    | Control Center (36) | part 0 while producing; part 1 anim 1 on dock bit 4 |
    | Refinery / Purification Plant (15/39) | part 0 anim 0 on dock bit 4, part 1 anim 0 on dock bit 1 |
    | Ore Extractor (16) | part 0 anim 0/1/2 by richness (≥51 / ≥26 / lower) while any dock works; parts 1 / 2 anim 3 on dock bits 4 / 1 |
    | Mining Facility (40) | parts 0–3 by richness on dock bits 4, 1, 8, 2 |
    | Ore Processor / Assimilator (17/41) | continuously, anim by richness |
    | Wind Power Plant (22) | rotor anim 4 − min(4, wind/20) |
    | Nuclear (23), Solar (47) | anim 0 always; Radioactive Generator (48) parts 0/1/2 anims 0/1/2 |
    | Information Center (46) | part 0 anim 0 unless paralysed |
    | Research Lab (19) | part 0 (the lightning) anim 0 while a research is set (+0xbd), the research budget is above 0 and it is not paralysed |
    | Tech Center (44) | part 0 anim 0 unless paralysed; part 1 anim 1 under the Research Lab's condition |
    | Intelligence Center (21) | part 0 (antenna) anim 0 while a mission runs (+0x1d) or a spy is being retrained (+0x2c), and it is not paralysed |
    | Recycle Facility (45) | only while recycling (not implemented) |
    | Towers and cannons (18/42/43), Transmission Substation (24) | none |
    Dock bits (+0xce, set by 0x4e6470 / 0x4e6990, cleared when the gatherer leaves): `1 << ((x < b.x)·2 + (y < b.y))` of each gatherer loading or unloading there. A paralysed building (+0x85) stops these parts.
    Below three quarters HP (`HP·4/max < 3`) buildings hide broken parts: HQ 0–1, Ore Extractor, Intelligence Center, Nuclear, Substation, Ore Assimilator, Tech Center and Recycle Facility 0, Basic Factory 1, Mining Facility 2–3, Radioactive Generator 1–2. Parts stay on the damaged grids. Towers and cannons (18/42/43) have no such check (0x4fd570 case 0x12) — their turret keeps showing, aiming as usual, over the damaged grid.
    Single-part objects: a mine shows part `(richness > 25) + (ore type ? 2 : 0)`, scraps part 0–3 by remaining HP quarter (> ¾, > ½, > ¼, else), trees their two flame parts (anim 0) only while burning.
    The units-per-player cap (unit counts summed against 150 or 100) also stops the production animations; that cap isn't enforced here.
- Turning (0x4d8290, every tick): each part steps its facing one sixteenth the shorter way every `max(1, (graphics flags & 0x3e0) >> 5)` ticks (0x4d9830; Explorer on nitro `(flags & 0x3c0) >> 6`). The Tank hull turns every 2 ticks, most bodies and turrets every tick. Turrets (part 1) aim at the target independently. Units spawn with a facing from the native multiplicative RNG. Exact half turns use the numeric facing order to choose direction; aligned parts retain the five-bit turn counter (0x4d8290).
- Part visibility (0x4d1870): part 0 of every mobile unit; part 1 only for Rocket Launcher, Flamethrower, Tank, Chopper (rotor, anim 1 from creation), Tempest and types 11/30. The Heavy Tank's part 1 is its invulnerability glow — shown only while the ability is on, running part 0's animation record (0x4fd570 case 7) — and the Builder's is its crane. Building parts show once complete.
- Selection-panel miniatures are the SIMBOLO type icons drawn with the unit's SUBPALETA team bank.
- Unit sprites are `base + frame × 9 + facing` (9 facings, mirrored for 9–15).

## Original interface (HUD)

- HOT_<side>_640 (loader 0x536dd0): `u32 count; u32 blobSize; count × 57-byte records; blob; u8 idMap[256][256]`. Record +0x0d = blob offset of the tooltip (`\x01` precedes the hotkey letter, `\x02` separates the cost line); +0x19 = four state tile ids; +0x29 = x, y, w, h in 640×480 screen space.
- Tile ids number the GRAPH_INT bitmap groups in order, row-major within each group (e.g. 246–257 the mode buttons, 258–261 the order button frames, group 1 the console).
- SIMBOLO_<side>_640 (0x4b1580): 19-byte records `{u8, i32 typeIcon, u16 typeId, i32 commandIcon, i32 hotIndex, i32}`; icon ids continue after GRAPH_SPR (GRAPH_INT sprite = id − 13121).
- FONT_<side>_640 (0x536020): 244-byte records `{u32 firstSprite, u8 height, u8 lineHeight, u16 glyphs, 12 runtime bytes, u8 widths[224]}` for characters 32–255.
- Interface bitmaps use two colour keys: 0xf81f (magenta) and 0x07ff (cyan).
- Minimize Interface (HOT 173, tile 265) and the Open Menu plate (HOT 175, tile 269) sit at
  (8, 314) / (34, 314), on the console's transparent top band.
- CONST_<side>_640 (0x52bef0): u32 count, then i16 pairs the interface reads at fixed offsets
  (extracted as `layout`). The selection frame is a 48×24 nine-slice at 0x11c (wide 0x124…0x144
  with nothing or several types selected and on the lab / intelligence list pages, narrow
  0x148…0x168 otherwise, 0x4b3480 / 0x4c00d0); title in font 2 at 0x100 (narrow) or 0xf8 (wide);
  miniature at 0xc0 in a 0xc4 box; HP `%d/%d` centred at 0xd4; "Maintenance %d%%" (or "Built
  %d%%") centred at 0xd0/0xca; credits in font 2, palette +0 (hover), right-aligned at 0x1d0.
- Icon palettes (0x441010): the greyscale icons go through 255-entry ramps of a colour — normal
  (200,140,0) / robots (32,188,200), hover (255,172,0) / (32,240,255), active (255,255,0) /
  (172,255,255), disabled (112,108,88). Buttons tint by HOT state (0x4b1a80, icon at x+1, y+1);
  the "on" toggles 51, 58, 63, 92, 97, 98, 107, 110, 127, 138 always use the active ramp.
  Small unit icons (queue 0x4bfa90, cargo 0x4bfc10, group slots 0x4b1de0) are not tinted: a
  SIMBOLO record whose first byte is 0 draws through the type's team palette (0x4b20f0).
- Stat slots (0x4bc730 → 0x4b4370): HOT 312–317, tile 262, icon = SIMBOLO record field +0xf
  (active ramp, disabled ramp while the research is missing, 0x4b1ce0), value in font 0 at CONST
  0xdc + 4k. Every unit: weapon (0x4b71e0, base damage × research × maintenance), armor
  (0x4b77c0: Plating, Keratin Scales for Vampire/Abominable, Armor for the Soldier), then — own
  units only — load, ability meters (%, research-gated and hidden when the research is not in the
  game), Time Bomb, Force Field, Domination, Queued Orders. Buildings show energy received /
  necessary, credits not refined / recycled / extracted, purity, ICBM / Hologram / Clone charge,
  research priority and cost, intelligence levels, energy produced and network energy. Several
  selected: title "Squad", "Units N", up to five type groups (small type icon = the type's SIMBOLO
  field +0xf) and "Others". Locked buildings show only the lock time.
- Production queue / cargo: HOT 159–164 / 165–170 (20×20 at y 446), the types' small icons.
- Console top: HOT 171 shows the game time (`%02d:%02d:%02d`, 0x429f50), alternating with "Pause" (string 75) while paused, and toggles
  pause. The blink (0x45a040, flag `+0x3f99`) is on while running and flips whenever more than 60
  ticks of the 120 Hz wall timer have passed, so "Pause" shows first and each phase lasts ~0.5 s; Help "?" is HOT 172. Labels (0x526d50) are font 2, centred, normal ramp, active ramp on
  hover / press (pressed shifts 1 px), disabled ramp in state 3. Mode buttons HOT 13–16 have no normal tile (the console art
  shows through); F9 Information is the selection panel and is pressed by default.
- Tooltips (0x53f010…0x53f480): after 60 ticks of a 1/120 s clock on one HOT (kept 120 ticks after
  leaving), font 0 lines split at `\x02`, `\x03…\x03` and the `\x01` hotkey letter in yellow, white
  1 px border on 0x2104, 3 px padding, centred over the HOT, below it when there is no room. The
  ability buttons' texts come from STRING 481–533 (toggles read "Status: Activated" when on);
  production and build buttons add "$cost" (`%s\x02$%d`, 0x5061f0; the type's payload 0x230 via
  the SIMBOLO HOT→type map). Other second lines: Install Land Mine "$<Builder 0x265> per Mine",
  Dominate / Incubate Vampire Dominator 0x265 / 0x267, Release Nova Electro 0x269, Teleport
  Twister u32 0x268, Install Freeze Devices "$<Morpher 0x265>"; human spy missions (HOT 140–144)
  "$<intelligence +0xc34[hot−140]>", robot ones (146–151) "<same> Virus", Create Virus
  "$<+0xc4c>". Disarm ICBM (HOT 145, 0x481170 / 0x481540): "$<+0xc34[5]>", and while an enemy
  ICBM flies a third line "Success probability: <0x482410 chance, 0–100>%" (STRING 240),
  rewritten only when the chance differs from the stored one (+0x50ea, 0 at start), so a "0%"
  line stays after its missile is gone. 0x4817f0 runs it whenever exactly one Intelligence Center
  (any owner) is selected and the command panel is on page 0, whether or not HOT 145 shows.
  A button whose RESEARCH_BUTTON gate is not met reads "<name>\x02Not Researched"
  (STRING 363; abilities use their noun, the STRING after the tip, 485 for the mine; Advanced
  Factory STRING 532 instead).
- Credits display (0x42f800 draw, 0x42fe60 states, 0x430720 clicks): Open (HOT 285) slides the
  top-right box down 4 px per 1/120 s from CONST 0x1d6 to 0x1da (group 3 art; closed it is group
  4), revealing Maintenance (STRING 296) and Research (297) in font 2 with −/+ arrows (HOT 280 /
  279 and 283 / 282, steps of 10) and bars (281, 284; a click rounds to tens). The values are the
  player's maintenance setting and research percentage. HOTs and text sit 9 px left of the art,
  which is flush with the screen edge. Bars (0x5272c0): 4 px segments every 6 px, red→yellow
  (robots blue→cyan), segments past the value at ¼ brightness.
- In-game menu (0x458620 states, 0x459530 clicks, 0x5263b0 panel): the Menu tab (HOT 175, label
  "Menu" / "Close" at +CONST 0x35c) raises a panel at screen x 0 from CONST 0x2a (314) to the
  page's top (0x2e + 4·(page−1)) at 4 px per 1/120 s; tile 0x64 then 0x64+1 every 0x62 px down to
  0x5e. Changing page lowers it and raises it again. Pages: 1 main (176–180 Save, Load, Options,
  Objectives, Exit), 2/3 save/load lists (rows 188–192 / 204–208 on tiles 0x6c, Save/Load, Delete,
  Previous), 4 Options (215–219 Resolutions, Gamma, Speeds, Sounds, Previous), 5 Exit (181–184
  Restart, Surrender, Exit Game, Previous), 6–8 Yes / No / Previous confirmations titled "Restart
  Game?" / "Surrender?" / "Exit Game?", 9 Resolutions, 10 Gamma (9 steps), 11 Speeds (game 5,
  mouse 5, scroll 6 steps), 12 Sounds (narration, SFX, music, 17 steps). Titles are STRING 60–70 at
  CONST 0x84–0x96. ESC / Alt+M toggle it. Save/Load lists (0x50b8b0 / 0x50b8f0): names of up to
  0x46 bytes, saved as `Players\<player>\<name>.SAV`; saving under a listed name overwrites it,
  otherwise the name is inserted. Rows scroll with arrows 193 / 194 and track 195 (209–211 on
  the Load page); HOT 185 / 201 is the name box; Yes / No 196 / 197 (also 198 / 199) and
  212 / 213 share Delete's row. Single Player → Load (0x49dec0 / 0x49e410, MENU_INFO 4) lists
  the player's single-player saves in the Custom Map list (Delete 50 asks STRING 122, Ok 51,
  Previous 52); 0x499bc0 describes the selection: map name, Tileset, Size, Max Teams, Game
  Time, then the kind (STRING 115 + 0x593c1f) and mode (119 + 0x593c1e).
- Messages (0x429760 queue of 8, 0x429910 timing, 0x429ae0 draw): a repeat of the last message is
  dropped; up to four lines in font 0, the newest at CONST 0x180 (186, 315), older ones 0x18a (15)
  higher; each fades in through 7 white shade ramps every 4 ticks, holds 480 ticks and fades out.
- Minimize Interface (HOT 173, PgDn; 0x45bd80) hides the console; Maximize (HOT 174, PgUp) restores
  it.
- World markers (0x5243xx, 0x4d9c60, 0x5275f0 / 0x527e30): selected units (entity flag 2) and the
  one under the pointer get the ellipse sprite of INFOTIPO payload 0x20f (+2 + digit for a control
  group; greyscale, remapped to the owner's colour) at draw origin + 0x211 / 0x213 on the ground
  layer, and the HP bar sprite CONST 0x10 (GRAPH_SPR 9049) + class offset {0, 9, 22} + lit, lit =
  hp·(N−1)/max + 1 with N = {8, 12, 30} for size class payload 0x21d (255: none), at + 0x219 /
  0x21b; a charge bar (CONST 0x14, 9102) sits 3 px lower; the hovered unit uses palette 1.
- Power grid display (0x44cc30, 0x42eef0, 0x42f050): placing a human building shows all the
  player's grids; one selected human building with supply, or a Transmission Substation, shows its
  grid. Suppliers get the payload 0x355 disc, each grid link a line in the owner's colour over a
  dark 0x4208 one between the two cell centres.
- Minimap (0x426cc0 layout, 0x427530 / 0x4276b0 terrain, 0x427880 / 0x427bc0 dots, 0x427e50
  frame): a wider map spans 128 px, a taller one 96, a square one the whole 128×96 window,
  centred. Each cell takes its terrain tile's RGB565 colour (TERRAIN record +8). Over terrain and
  dots alike, a fog pass (0x4276b0, unless fog is off) blacks out unexplored cells and halves
  explored ones out of sight (c >> 1 & 0x7bef, fog of war flag 0x3f65, on by default). Dots are drawn buildings, then aircraft, then ground
  units, in the owner's colour (neutral objects: payload 0x23b), sized by payload 0x23a (1–2
  small, 3–4 medium from one cell up-left, 5 large from two; 0 / −1 none) using tables 0x55bd44…
  indexed by (larger map side / 32 − 2)·3 + resolution. The view frame is 0x3a00 (0xfd60 humans,
  0x279f robots), a fixed box per map size (0x55bd14 / 0x55bd2c: 27×22 down to 9×7).
  Dots are rebuilt once per 15 simulation ticks (scheduler table 0x55e958, task 0x65). A hit on
  one of the player's units (0x4281d0, from 0x415270) blinks its dot red on the 1st and 3rd
  rebuild after it (0x428280, red = 0xf800); a new hit restarts the count. An order aimed at a
  unit of any owner (0x447500 → 0x42c210 case 1, unless it is the one selected unit) blinks its
  dot the same way in its own colour at ¾ brightness; a red blink stays red.
- Minimap pings (0x4288b0 / 0x428ba0 / 0x428cd0): 8 slots; the ring GRAPH_SPR 9212 (CONST 0x238)
  plays 46 frames (0x240), one per 8 ticks of 1/120 s (0x244), once, tinted red 0xf800 or green
  0x7e0, centred on the unit's dot or the cell. Unforced pings for a unit already pinged or within
  5 cells of a ping are dropped; forced ones replace the least advanced slot. Red: the player's
  unit hit by an attacker (0x415270; buildings also post "Base under attack", sound 439, at most
  every 300 ticks, 0x4287e0), and an ally's building hit by one (not a leak): "Allied Base under
  attack", sound 441, on its own 300-tick timer. Green (forced): ICBM / Hologram / Clone ready at the building
  (STRING 454–456, sounds 429 / 431 / 433), a completed Open Sight or Lock mission at its target
  (0x484800), and each short human grid at the mean cell of its consumers with "Insufficient
  Energy" (sound 427) at most every 900 ticks (0x42d710 / 0x42e750); robots get only the message.
- Fonts (0x536250): a glyph advances its width plus the record's spacing byte (+7).
- Command panel (0x43a000 builds the list, 0x439cb0 applies it): INFOTIPO payload 0x168 + 24·page
  holds up to 12 HOT ids per page, counts at 0x1c8 + page. Page 0 is the main panel, 1 target
  selection (Cancel 158), 2–3 the Builder / Morpher build menus. Labs, Market and intelligence
  centres switch to their own pages. Buildings 15–17, 19, 22–24 and 44 list nothing (no human
  Demolish); robot buildings list Self-Repair 109 and Demolish 111. Only Explorer, Transporter,
  Chopper, Fighter, Raider, Twister, Avenger, Thunder, Apocalypse and Abominable have Explore (26).
  - The refresh at 0x439b40 preserves the armed HOT (+0x3adb) on a stable targeting page.
    In Information, 0x439b7b clears it when the previous page was 1 and the new page differs.
    The list builder also clears it directly at 0x43a0d0 when orders are locked, the console leaves
    Information, or there is no selection (except the empty-selection page 4). A sole selection
    also hits that reset when under construction, demolishing, owned by another player, a paralysed
    building, or a Market whose allocated energy rounds to zero (0x48a030 → 0x42e690).
    Research buildings force a research page (0x43a1a4). The intelligence mission, training and
    stolen-research pages clear the HOT directly (0x43a23c / 0x43a264), while idle intelligence
    targeting retains it on page 0x14. Sole selection removal clears the HOT at 0x44d23a.
    Removing a member of a group leaves it armed if the remaining selection keeps its targeting page.
  - A mixed selection keeps the ids every type has, Patrol 21 becomes Scatter 22, and 77, 78, 156
    go.
  - Toggles swap to their "on" id when more than half of the selection has the state (+0x83, the
    force field and self-repair +0x84): 50→51, 54→138, 56→127, 57→58, 62→63, 91→92, 95→97,
    108→98, 106→107, 109→110.
  - Holograms only (flag 0x80000000): Explore is added, work buttons become Escort / Harass,
    abilities and build menus go.
- Advanced Options (HOT 28, page 6, HOT 342–351, 0x4c07e0): retreat level 0–100 step 5, help
  range 0–200 step 25, automatic special ability (348, not for holograms), Retreat Point, Apply,
  Cancel; the page opens on the selection's averages (0x4c05d0). Order 0x1a stores them per unit
  (+0x75 help range, +0x76 level, +0x77/+0x78 point, flag 0x100000 auto) and derives +0x70 help
  radius = range·5/100 cells (0 for Builder, Gatherer, Morpher, Marauder; added to the target
  search, 0x406aa0) and +0x71 = level·maxHP/100. Damage below +0x71 orders one retreat (flag
  0x200000, 0x415270), except during Hold or when flag 8 is clear. The 5 Hz pass clears the flag only once HP reaches twice the threshold, capped by max HP (0x401000). Factories keep the options and pass them to their units.
  createEntity (0x4d1870) starts every unit at help range 100% (the Vampire 150%, the four
  workers 0) with the automatic special ability on; produced units take the factory's flag. When the whole selection is workers, the help range buttons and bar (HOT 345–347)
  are disabled and the bar drawn grey (0x439cb0, 0x4c07e0); both bars print "%d%%".
- Current order (0x4b2180 → 0x4b2260): when the whole selection carries out the same order, its
  button draws with the active palette — Stop when idle at its cell, Move while walking (Attack
  on attack-move), Hold, Attack, Patrol, Escort, Harass, Explore (order 0x17 → HOT 26), Scatter,
  Retreat and the work orders.
- Production queue: six slots; a seventh is refused with STRING 370 "Can't queue more units"
  before the price is checked (STRING 361 "Insufficient credits"; 0x44db60 case 0x2f, 0x407860).
- Placement (0x436740): building cells (footprint 1) must be inside the map on passable,
  building-free ground; unexplored cells refuse, fogged ones count terrain and buildings only,
  cells in sight also refuse a ground unit unless it is selected. At least one work cell (2–4)
  must be off the map edge and, for humans (or on a mine), on passable terrain. Only building
  cells are marked green/red. A human ghost links to up to 32 grid buildings within its sight
  range whose own sight range reaches the cursor cell (0x4358f0 → 0x42d850, drawn by 0x42f240).
- Mining buildings (0x436740 cases 0x10/0x11/0x28/0x29): the cell must be exactly one of up to
  32 mines listed from the remembered-object records (type 0xff, not wholly unexplored, +0xa1) in
  the screen's rows and columns plus one (0x437440). Each listed mine shows the building's
  silhouette (grid stage 7 and parts), palette bank 4 / 6 alternating every CONST 0x39c (40) ticks
  of 1/120 s (0x4375e0, 0x435d80). The ghost at the cursor is drawn opaque (0x435f60).
- Land Mine / Freeze Device targeting (0x436740 cases 0x4f / 0xcd) uses the same ghost: the
  device sprite and a green/red mark on each cell of the 2×2 square from the cursor (mines) or
  the cross around it (devices). Unexplored or off-map cells refuse the site; so does a
  device centre on rough or fogged-building ground, or holding an unselected occupant in sight.
  In sight, a mine cell must be empty (or hold a selected unit) on passable, non-excluded
  ground; a device cell must just not hold a building. Fogged cells check terrain, buildings
  and exclusion. Otherwise the site is refused only when every cell is red, and then a
  refused click only plays the denial sound and keeps the mode (0x456030).
- Cursor (MOUSE_ANIM_<side>_<res>, loader 0x5392a0): 17 records {hotX, hotY, frames, ping-pong,
  delay in 1/120 s ticks, tiles[32]}, tiles from GRAPH_INT group 0. 0–7 scroll arrows, 8/9
  pointer, 10 yellow dashed ring, 11 fast red ring, 12 red ring, 13 yellow ring, 14 help, 15
  rubber band (0x3abf), 16 unused. 0x444090 sets the hover region (0 none, 1 minimap with
  0x444ad0's category, 2 a hotspot — edge hotspots 0–11 or arrow keys via table 0x55c9a0, 3
  ground, 4/5 an entity the player may not / may attack (0x4fff50), 6/7 a remembered object of a
  non-enemy / enemy owner, 8 a path end marker); 0x444e80 picks the record from the region and
  the pending command's HOT id (0x3adb). Edge hotspots show table 0x55ca58's arrow, the pointer
  where the view cannot scroll further.
- Order feedback (0x42c210 add, 0x42ca30 animate, at most 32 on the 1/120 s clock): an order aimed
  at the ground plays GRAPH_SPR CONST 0x230 + 0…CONST 0x234 − 1 (9280–9284) through the player's
  palette at the clicked point less (24, 12), one frame per 60 / 5 ticks, over the map (0x42d4c0).
  One aimed at a unit (not the one selected unit) blinks its minimap dot and draws its selection
  ellipse in player-palette bank 8 → 0 → 8, a step per 60/18 ticks, three times (0x42d260); bank n
  is the colour at (8 − n)/8 (table +0x77ee1, built at 0x440d70), bank 8 already the next player's.
- A building that dies out of sight after being seen keeps its remembered record (flag +0x93,
  entity id cleared, 0x42a3b0) until its area is seen again. The pick (0x42b6e0 / 0x42b930)
  returns the record (result 2): owner, type and cell. A left click keeps the selection; the
  cursor uses regions 6 / 7; a right-click (0x456a10 case 7) moves the selection to the cell when
  the owner is an enemy (or it is scenery; a selected tower says STRING 366) or sends Gatherers /
  Marauders to scraps, else does nothing; pending commands follow the record table of 0x447500
  cases 2/3 (ground-type commands as on the ground, some a move with feedback kind 2, the rest a
  refusal such as STRING 440). Spy missions take the record's owner and race (0x483420). Order
  feedback kind 2 flashes the record's ellipse (0x42d380) until the record changes or goes.
- Espionage hint (0x4817f0 → 0x481d20, drawn by 0x4822d0 like a tooltip, placed by 0x482210):
  while a single intelligence building's target is chosen, a box 12 px above the cursor reads
  the refusal (STRING 229–235) or "Success probability: N%" (0x482410 kept within 0–100), over
  an object, or over ground for Open Sight / Lock Buildings / ICBM missions.
- Order 10 (build) goes to every selected unit; a Builder heading for a site where its owner's
  building of that type already stands helps build it instead (order 0xb, 0x418210), so it is
  paid once.
- HQ (12), Research Lab (19), and Tech Center (44) are strategic singleton building types: a
  second building of an already-owned type is refused before placement or payment.
- Energy Received/Necessary prints demand · grid supply / grid demand and Network Energy
  supply · 100 / demand %, both uncapped ("Maximum", STRING 200, without demand; 0x4bb9d0,
  0x4bba80 → 0x42e690).
- Remembered buildings (0x42a630 / 0x42b320 records, map 0x42c070, minimap 0x42abe0, forgetting
  0x42bb50): while any cell of another player's building is in sight (0x4d8ef0) its look (grid
  stage, part frames) is copied; out of sight the map draws that frozen copy and the minimap its
  dot, and a destroyed one is dropped only once its area is seen again. The browser save keeps
  these copies next to the simulation state.
- Acquisition lists (manager 0x4f2d80): an entity with an attack range keeps a candidate list
  while it stands still. 0x4f4800 registers it when it is created (0x4d1870) or a move ends
  (0x4060a0), walking the range disc around its cell — GUARD_MSK's offset lists (0x4f3400:
  `u16 count[16][9]`, `u32 offset[16][9]`, then (dx, dy) byte pairs; entry 8 is the full disc,
  dx-major then dy, the same cells as the mask) — and listing each cell's air, then ground
  occupant (0x4f4a30), off its own cell (payload 0x224 = 0). 0x4f4910 drops the list and target
  when a move starts. When an entity's occupant id crosses into a cell (0x4cbf60), each
  registered watcher whose range covers the cell left (0x4f8060: from its cell, a building from
  any blocking footprint cell) removes it, the list's last entry filling the hole (0x4f5f70 →
  0x4f30e0), and each watcher covering the cell entered appends it if absent (0x4f5730 →
  0x4f2e90); both re-pick. Native walks its entity list newest first (0x4d1650 pushes at the head).
- Target acquisition (0x4f8250, over that list): it takes one with an enabled weapon (0x40d000)
  whose mask covers the scanner's layer, else any other (buildings without weapons, units that
  cannot hit that layer), else an invulnerable Heavy Tank; within each group the lowest HP, the
  first listed on a tie. A Flamethrower puts burning targets (+0x37) and every scanner puts a hurt
  neutral Abominable (state 0x1c) in the second group; a unit dominated away from the scanner's
  side (+0x35 link) counts the link's strength (150) instead of HP. A defeated owner, a tower
  under construction, a stealthed Fighter, a camouflaged Raider and an Abominable that is not
  provoked (+0xa1, set by 0x4ecdf0 when hit, firing, frozen or called for help, cleared at 5 Hz by
  0x4ecbc0 when it stands with nothing listed and no attack target in reach) acquire nothing.
- On the move a unit instead re-picks at every cell boundary (0x4c7930 state 4 → 0x4fb7b0, entity
  +0x6d) with the same rule over the range disc around the cell entered, air then ground occupant
  per cell; an attack order keeps its own target while it is in reach of that cell; exploring
  units, Abominables and camouflaged Raiders pick nothing. It fires at +0x6d whatever its order
  and calls for help every tick it has one (0x4060a0). Call for help (0x406aa0) also runs on
  hostile damage regardless of the victim’s weapons or whether it is walking (0x415270).
  Eligible helpers retain their previous order and help origin. Normal helpers pursue within
  attack range plus help radius from that origin; an escort uses its leader’s current sight
  range. Acquisition can keep a helper fighting a closer armed enemy instead of chasing the
  reported attacker. An idle victim with flag 8, path status 0 and no acquired target flees
  hostile damage even if unarmed or airborne: order 0x54 saves its order (0x4df110) and runs the
  0x4cb170 flood fill, then resumes. The Scatter button uses the same flood fill.
- Abominables (0x4d1870 → state 0x3a) hatch on the 15 Hz pass after part 1's animation 2 reaches
  its 0xfd hold (0x4ed110, 10 ticks): a neutral one roams (state 0x1a, order 0x11, +0x47 = 0x40),
  others stand (order 1). Hostility (0x4ffe50, classes 0x500150, table 0x55f900): calm Abominables
  of any owner (and camouflaged Raiders) are not acquired; a provoked neutral one attacks every
  player but no Abominable; a provoked owned one is a normal enemy.
- Neutral states (0x4ece20, 15 Hz): 0x1a below a quarter of its HP → 0x1c (provoked); otherwise
  when +0x47 runs out, 1 in 4 turns it (0x4ec220: a random facing 1 in 5, else its quadrant's
  diagonal; already facing it, an idle animation that clears part 0's bit 0x2000) and waits 0x80,
  else it waits 64–127 and sets its order cell within ±2 of the nearest camouflaged Raider, else
  Abominable, in sight (0x4ed260, Manhattan), or within ±4 of itself, then the nearest free cell
  (0x4fc800). 0x1b returns to 0x1a once calm. 0x1c returns to 0x1a (calm) above half its HP, and
  while anything it could hit is in sight (0x4fb7b0) runs to a random cell of the map.
- Order 0x11 (0x41d770): each tick, while part 0's bit 0x2000 is set, 0x1b with chance
  `0x55f7c0[map header 0xe48]` in 1 000 000 (0, 37, 56, 111, 556, 1667, 1 000 000; King 556,
  Twenty-One 111, other maps 0); it walks to its order cell and, in 0x1b only, fights there.
  Order 1 (0x417ca0) walks to its cell and fights there.
- Hit (0x415270), a hatched Abominable is provoked; a neutral one hit by an Abominable attacks it,
  by anything else drops an attack (order 1), goes 0x1a → 0x1b, or 0x1c below a quarter of its HP.
  Called for help (0x406aa0) it is provoked and goes 0x1b; fleeing ones and Abominables against an
  Abominable never answer. A stuck neutral Abominable keeps its order.
- Every 32 ticks, when (id ^ 32-tick count) & 7 = 0, an Abominable or camouflaged Raider standing
  on order 1 with nothing listed walks to a random cell within two half the time, else turns
  (0x405700 → 0x4ec220).
- Regeneration (0x4de810, 5 Hz, units only): non-robot units heal payload 0x261 (6000; Vampire
  1200, Abominable 12000) · maintenance / 100 HP in 16.16 up to their maximum; holograms do not.
- Progress (0x4b5aa0 production, 0x4b6070 research → 0x4bf820): name at CONST 0x114, bar in HOT 318
  (0x4bf6a0: at least one segment, the last only at 100%) and "%d%% done" (STRING 105)
  right-aligned at CONST 0x10c. Clicking queue slot k (HOT 159 + k) sends order 9: the slot's type
  cost is refunded, the queue closes up and slot 0's progress is dropped.
- Laboratory pages: 8 lists the research menus and Auto-Research (HOT 491/492, robots 493/494 with
  Self-Repair/Demolish), only the Tech Center's own buttons once nothing is left (0x5082e0);
  15 while researching: Stop Research (327) and Auto-Research (0x50b750). Any new order to the lab
  clears its research and Auto-Research (cleanup 0x40c550, state 0x32).
- Communication display (0x431d00 add, 0x434420 slide, 0x4338e0 draw, 0x434ea0 clicks, 0x433770
  timeout): up to 16 notices, one shown at a time in MAPA_CEL's second grid, sliding from CONST
  0x1f6 to 0x1fa by CONST 0xb4 px per timer step (sounds CONST 0x3b4 / 0x3b0); a shown notice
  closes after 150 slow ticks. A completed research without Auto-Research continuing adds kind 1:
  STRING 299 title, "STRING 307 \x03name\x03 STRING 308. STRING 309 \x03suggestion\x03help" (or
  STRING 306 when chooseAutoResearch finds nothing), wrapped to five justified lines of CONST
  0x214 px, with Accept (353, command 0x6c: start it), Always Accept (354, 0x6d: start it and turn
  Auto-Research on), Zoom (355: select the lab) and Close (356). The first two are disabled
  without a suggestion; starting a research at the lab withdraws its notices (0x4335e0).
- Espionage Completed notice (0x431d00 kinds 5–10, text 0x431280 cases 5–10, queued by
  resolveIntelligenceMission 0x484800 for the spying player only): STRING 302 title; the body is
  STRING 310/311 (human FAILED, escaped/captured) or 324 (robot virus FAILED) on failure, else per
  mission STRING 312/313 (Steal Information, success/captured; Open Sight 314 always, it never
  fails), 319/320 (Steal Research, found/no useful research), 315/316 (Monitor Player), 317/318
  (Lock Buildings), 321/322 (ICBM Disarm/Redirect) — robots 325/326/329–330/327/328/331–332. The
  text wraps to CONST 0x218; the icon is CONST 0x228 + 2 (robots + 0x13); the only buttons are
  Zoom into Espionage Building (357, selects the Intelligence/Information Center) and Close (356).
  A successful Steal Information adds the report (0x431d00 kind 5, drawn by 0x434020) 1½ lines
  under the text's top, in columns at the text's left and 9/16 of its width: "Name: <target>",
  "Credits: $<n>"; "Air/Ground Units: <0x35>/<0x34>", "Buildings/Towers: <0x36 − towers>/
  <Defense Towers + Defense + Anti-Aircraft Cannons>"; "Allies/Neutrals:" then each other
  non-defeated player the target isn't at war with as its Diplomacy "on" tile (CONST 0x198) at
  HOT 360 + k, tooltip "<name>\x02STRING 344/345" — or STRING 341 "no alliance" when none.
  Native sends no chat line for it. Not reproduced: stealing research from an ally (STRING 334).

## Still open

Special abilities, research tree effects (RESEARCH section), market, intelligence, animation timing, sound event mapping.

### Vision after death

- The death handler 0x403c50 removes the object's sight and spawns effect 0x54 on its cell with
  that sight radius; 0x4f1510 shrinks it by one every type 84 payload 0x169 slow ticks until it
  is gone, so the area closes ring by ring. Every vision source draws GUARD_MSK discs
  (0x4f3400 → 0x4f34e0), and allies' 0x54/0x88 effects are shared like their units (0x4f3830).
- Every shot (0x4da650) from a cell outside the target's sight disc (GUARD_MSK, target cell and
  sight) spawns effect 0x54 there for the target's owner: radius 1, held 10 slow ticks, then
  closed by 0x4f1510, so a side hit from beyond its sight briefly sees the shooter.

### Fog palette rendering

- Renderer 0x525460 shifts a fogged sprite's palette by 0x200 bytes when payload 0x1e4 is 2,
  otherwise by 0x800 bytes. Remembered objects retain their team palette, construction stage,
  and part frames (0x42ad10, 0x42b0f0, 0x42b320). Extraction writes the original dim palette
  banks for both grid bodies and parts; remembered buildings draw these opaque atlases.
- Visibility memory covers every kind-1 object, including mines, scraps and trees (0x42a630),
  after it is observed. Fogged mines retain their last observed richness and ore type on the
  main map and their native minimap dot (0x42abe0); hidden changes are learned only when the
  site is seen again. These records are included in the existing client save memory.

## Diplomacy

- Stances (player record +0x44, 0x422830 / 0x4227e0): every player declares 0 enemy, 1 neutral or 2
  ally toward each other player; 0x41dc40 starts everyone as enemies but themselves. The relation
  of two players is the lesser of their two declarations (0x422870), so an alliance needs both.
- Command 'j' (0x4ce480): sets the sender's stance; the target is told "<sender> has changed
  diplomatic status to <Ally/Neutral/Enemy>" (STRINGs 295, 286–288, CONST 0x3f4, chat history).
  Becoming or ceasing to be allies with the local player adds or removes the other's vision
  (0x4f3830 / 0x4f3e40) and that of the players it monitors (0x439a70 / 0x439ad0).
- Command 'i' (0x4ce290): moves credits (no income statistics); the receiver is told
  "<n> credits received from <sender>" (CONST 0x3b8); refused for too few credits (STRING 361) or
  an eliminated receiver (STRING 463), CONST 0x3a0.
- F12 console (0x4c56a0 / 0x4c6880 / 0x4c5930): tabs for the other players still in the game,
  name / team / race / allied credits, Status, Ally / Neutral / Enemy buttons with both stances
  marked, and Transfer Credits (100–10 000 in hundreds, Send plays CONST 0x3b8).
- Computer players (module 11, 0x480140, level ≥ 2): 0x480250 ranks sides by 0x480970 strength
  (own mines' ore value, credits, units, buildings, each capped; allies counted in full, neutrals
  half). After 9000 − (strongest − weakest) / 2 ticks, the two weakest sides that together are
  still weaker than the strongest, both at war with it and allowed by 0x480c50 (only computer
  players friendly with either, each with two or more enemies), ally: everyone allied to one side
  becomes allied to everyone allied to the other, unannounced. 0x4804d0 then shares credits with
  poor allies through command 'i'.

### Denied-action feedback

- Refused commands use `CONST +0x3a0` = SOUND 1 in both factions' HUD tables.
  The command handler (0x44db60) and arriving Builder/Morpher construction checks
  (0x4e3060 / 0x4e2730: unique building, 100-building cap, insufficient credits)
  pass it to `queueMessage` (0x429760). Construction notices are local-owner only.
- This is a non-positional voice-channel sound (`playVoice`, 0x502200), so it follows
  voice volume. A duplicate of the last message suppresses the text but explicitly
  replays the sound. The port uses the same denial cue for rejected UI command
  results and carries the CONST offset in deferred construction failure events.

## Map events (triggers)

Ported in `public/sim/triggers.mjs`; map data read by `parseEvents` (`tools/maps.mjs`).

- **Records.** An event (0x8b bytes: name, +0x86 player mask, +0x88 fired bits, +0x89/+0x8a counts) owns condition and action records (0x1d bytes: +4 type, bit 7 action; +5/+7 player masks; +9 unit; +0xb/+0xc locations; +0xd research; +0xe value; +0xf mode; +0x10/+0x11 minutes/seconds; +0x12 compare 0 ≥, 1 ≤, 2 =; +0x13 counter, +0x14 counter offset by player; +0x15 number; string). Masks: bits 0–7 players, 0x100 current, 0x1000 all (0x51b090); allies/neutrals/enemies name nobody. Actions resolve "the player" as the first named one still in (0x51b1b0), so "all players" alone names nobody there.
- **Pass (0x51ae00).** Once before the battle loop, then scheduler task 0x68 on fast ticks 5 and 13 of every 15 (table 0x55e958). Every event's conditions are tested for each of its players (from mask with current = player 0) not yet fired for; then the actions of the met ones run in event order, skipped for a player already decided this pass; the event is marked fired unless an action is Preserve (15). Location tallies (0x521840, per cell: a building once per blocking cell and only when finished) are kept for the whole pass.
- **Settling (0x51dce0).** Per pass result 2 playing, 1 lost (action 3), 0 won (action 19). If anyone won, everyone still playing loses with STRING 446. Decided players leave (+0xdcd6, AI event 1 level 0); with nobody winning, a loser is announced "was eliminated!".
- **State.** 32 counters, 256 switches, 32 timers (−1 off; action 4 sets (min·60+s)·5, 0x51e8f0 counts down at 5 Hz, zero fires for one pass and becomes −1).
- **Game types.** Only Map defaults reads locations and events (0x422c70); Conquest/Free for all (0x51f630/0x51fd40: victory when all survivors are allied; defeat with no finished buildings after 5:00 or nothing left; Free for all also locks diplomacy) and Deathmatch (0x51f100: defeat with nothing left) build theirs, plus timer 1 at 10:00 raising the Abominable provocation to index 3.
- Action 8 "change to" subtracts |target − credits| (both branches call 0x42f4e0). Action 42 reveals with effect 0x54 for 25 slow ticks (radius 255 for the whole map), held while its switch is off (state 0x9a).
