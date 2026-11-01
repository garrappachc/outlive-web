# Native tick comparison probe

The tick probe executes original Outlive machine code and compares its result with
`Simulation.tick()` after **every tick**. Each engine starts once and keeps its own
state throughout the run. The port is never copied back into the native process
between ticks.

This deliberately limited scenario runner supports small worlds of Builders, Rocket Launchers, Flamethrowers, Tanks, Heavy Tanks, Chaos units, Incinerators, and
airborne Choppers, Fighters, Thunders, and Apocalypses, movement, idle turning, cooldowns, paralysis, regeneration, and two-player
mixed battles through acquisition, firing, projectile flight, delayed impacts, splash
damage, death, and scraps. It is not yet an arbitrary native save loader or a complete skirmish
oracle.

## Requirements

- Linux x86 with 32-bit executable support; GCC with its 32-bit headers/libraries
  (`gcc-multilib` and `libc6-dev-i386` on Debian/Ubuntu).
- Node.js 22 or newer.
- The **recovered gameplay** `Outlive.exe`, SHA-256
  `facef6050d6eedb0b264c386a09202187e8e5008d9f29d31b3ee264b10fee984`.
  The installation/setup executable is not interchangeable. The JS driver checks
  the hash before starting the worker.
- Extracted assets in `public/assets`: `units.json`, `raw/INFOTIPO.bin`,
  `raw/MOVE.bin`, and `raw/GUARD_MSK.bin`. Follow the repository extraction
  instructions, or pass `--assets /path/to/existing/assets`.

No original executable bytes, extracted assets, or decompiled code are included in
these tools. A Git worktree does not inherit ignored assets: use `--assets` or put
an existing extraction in its `public/assets` directory.

Some execution sandboxes reject 32-bit system calls with `SIGSYS`. Run the native
suite in an environment that permits Linux/i386 processes. A crash, timeout, or
missing compiler is a test failure when native execution was requested, not a skip.

## Run the supplied scenarios

From the worktree root:

```sh
node tools/verify-ticks-native.mjs --exe /path/to/Outlive.exe
```

This builds the C worker in a temporary directory and runs 258 scenarios, totaling
219,202 ticks. There are single-tick cases and longer runs for movement, detours,
crossing units, redirects, Stop, paralysis, regeneration, and idle RNG/wind. Combat
cases cover several RNG seeds, angled fire, movement, paralysis, low HP, three-
to six-unit battles, chosen attack targets, retargeting, Stop, and pursuit. Mixed
cases include Heavy Tank shells, Builder shots, splash damage, and salvage. Aircraft
cases cover rocket flight, trails, moving targets, pursuit, group fights, and Fighters
firing ground missiles at Tanks. Opposing Fighters cover guided and unguided
shots, research on one side, moving/redirected targets, pursuit, and target death.
Apocalypse cases cover reserve charging, paralysis, five-missile salvos, homing
flight, moving shooters and targets, retargeting, and targetless impacts.
Incinerator cases cover beam pulses, moving endpoints, cell crossings, shared targets,
shooter/target death, Stop, and mixed beam/shell timing.
Flamethrower cases cover idle RNG, eight cone directions, multiple victims, friendly
occupants, moving shooters/targets, death, Stop, and flame lifetime.
Thunder cases cover sonic-wave flight, all 16 cone facings, multiple victims,
friendly occupants, moving launches, shooter/target death, and Stop.
Napalm cases cover charging/draining, paralysis, ignition, weight-scaled damage,
reignition, moving attachments, shooter/target death, burning salvage, and expiry.

Run one scenario:

```sh
node tools/verify-ticks-native.mjs --exe /path/to/Outlive.exe \
  --scenario crossing-units
```

Run native integration tests, including deliberate mismatch detection and worker
error handling:

```sh
OUTLIVE_EXE=/path/to/Outlive.exe node --test tests/native-tick.test.mjs
```

`npm test` runs fixture-validation and diff tests without requiring the executable.
The native integration group skips unless `OUTLIVE_EXE` is set. With that variable
set, `npm test` also runs the native group. Native tests use `public/assets`.

## Write a fixture

Save this as `/tmp/move-stop.json`:

```json
{
  "name": "move-and-stop",
  "seed": 123,
  "ticks": 300,
  "units": [{ "type": 6, "x": 8, "y": 8, "move": [20, 17] }],
  "commands": [{ "tick": 140, "id": 1, "kind": "stop" }]
}
```

Then run:

```sh
node tools/verify-ticks-native.mjs --exe /path/to/Outlive.exe \
  --fixture /tmp/move-stop.json --out artifacts/native-tick
```

Fixture fields:

| Field | Meaning |
| --- | --- |
| `name` | Optional display name. |
| `width`, `height` | Map dimensions, 8–256; defaults to 32×32. The outer ring is blocked. |
| `seed` | Initial shared simulation RNG state, 1–2147483646; default 1. |
| `startTick` | Initial scheduler phase, 0–95; default 0. This creates a fresh world at that phase, **not** a world replayed up to that tick. |
| `ticks` | Number of ticks to compare, 0–10000; default 1. Zero compares initialization only. |
| `walls` | Interior `[x,y]` cells with cliff terrain. |
| `units` | Up to 32 units, assigned IDs 1, 2, … in input order, with owner 0 by default. Starts must be distinct clear interior cells. |
| `commands` | Move/Stop/Attack/Incendiary Missile/Radioactive Cloud/Corrosive Gas commands applied immediately before the specified absolute tick. Same-tick commands retain array order. |
| `guidedMissiles` | Owners with Air-Air Guided Missile research (43) completed, e.g. `[0,1]`; default `[]`. Research 38 is supported separately by `napalm`. |
| `napalm` | Owners with Napalm research (38), e.g. `[0]`; default `[]`. Flamethrower automatic activation is disabled in these fixtures. |
| `incendiary` | Owners with Incendiary Missile research (40), e.g. `[0]`; default `[]`. Chopper automatic activation defaults off; set its `state.auto` to `true` to enable it. |
| `radioactiveCloud` | Owners with Radioactive Cloud research (117), e.g. `[0]`; default `[]`. Chaos automatic activation defaults off; set its `state.auto` to `true` to enable it. |
| `corrosiveGas` | Owners with Corrosive Gas research (36), e.g. `[0]`; default `[]`. Researched Vampires leave gas on death. |
| `wind` | Optional initial `dir`, `speed`, `dirTarget`, `speedTarget`, `dirWait`, `speedWait`. Defaults: directions 0, speeds 50, waits 0. |

A unit accepts `type` (0 Builder, 4 Rocket Launcher, 5 Flamethrower, 6 Tank, 7 Heavy Tank,
9 Chopper, 10 Fighter, 11 Vampire, 29 Chaos, 30 Incinerator, 34 Thunder, or 35 Apocalypse; default 6), `owner` (0 or 1, enemies), `x`, `y`, `dir` (default 0),
an optional initial `move: [x,y]`, and an optional `state` object. Supported state
fields are `hp`, `hpFrac` (the 16-bit regeneration fraction), `dir1`, `wantDir`,
`wantDir1`, `turnWait`, `turnWait1`, `paralysis`, and `cooldowns: [primary,secondary]`.
A Flamethrower whose owner is listed in `napalm` also accepts `active` (boolean)
and `energy` (integer 16.16 charge, 0–19660800). This initializes the ability state;
manual toggle commands are not yet part of the protocol.
A researched Chopper accepts `energy` from 0 to 6553600 (100 in 16.16 units).
Choppers and Chaos units also accept `auto` (boolean) in `state`.
A researched Chaos accepts `energy` from 0 to 13762560 (210 in 16.16 units).
Apocalypse also accepts `missileReserve`, an integer 16.16 reserve from 0 to
655360 (ten salvos). It defaults to zero; 65536 precharges one salvo.
HP must be positive and no greater than the type's maximum. Use turret fields for
Tanks and Incinerators. Builders lack that turret behavior; Heavy Tank part 1 starts with the hull
facing but has independent turning disabled, as in native creation.
Choppers, Fighters, Thunders, and Apocalypses start airborne at altitude offset zero; takeoff, landing, and special
abilities other than Incendiary Missile and Radioactive Cloud are outside this contract. Explicit Rocket Launcher attacks must target aircraft.
Both engines start without completed research unless `guidedMissiles` enables
research 43, `napalm` enables research 38, `incendiary` enables research 40, `radioactiveCloud` enables research 117, or `corrosiveGas` enables research 36 for an owner. Without it, a Fighter still uses its air weapon slot and
cooldown against aircraft, but fires the first weapon's ordinary missile and damage.

Commands are either `{ "tick": 60, "id": 1, "kind": "move", "x": 18, "y": 8 }`
or `{ "tick": 140, "id": 1, "kind": "stop" }`. Attack uses
`{ "tick": 1, "id": 1, "kind": "attack", "targetId": 2 }`, with any supported attacker
and an opposing initial unit as the target. Use `targetId` instead of coordinates;
targets use fixture IDs, not native allocator slots. Commands must fall within the run.
Commands to dead attackers or dead targets are ignored.
There is no Shift queue, formation, selection/UI, or network command transport.
Unknown fields, unit types, and command kinds fail validation rather than being
silently ignored.

For a combat run, save this fixture and use the same `--fixture` command:

```json
{
  "name": "tank-duel",
  "seed": 1,
  "ticks": 900,
  "units": [
    { "owner": 0, "x": 10, "y": 10, "dir": 4 },
    { "owner": 1, "x": 14, "y": 10, "dir": 12 }
  ]
}
```

No attack command is needed: these enemies acquire each other automatically.
To force a particular target in a larger group, add:

```json
"commands": [
  { "tick": 1, "id": 1, "kind": "attack", "targetId": 3 },
  { "tick": 40, "id": 1, "kind": "attack", "targetId": 2 },
  { "tick": 70, "id": 1, "kind": "stop" }
]
```

This example needs at least three units, with IDs 2 and 3 on the opposing side.
Attack pursues a target outside range. Run `--scenario attack-selected-target`,
`--scenario attack-moving-target`, or `--scenario six-tanks-seed-1` for complete examples.

For the mixed-unit cases, run `--scenario heavy-splash` or
`--scenario mixed-group-seed-1`. A minimal Heavy Tank versus Tank fixture is:

```json
{
  "ticks": 900,
  "units": [
    { "type": 7, "x": 10, "y": 10, "dir": 4 },
    { "type": 6, "owner": 1, "x": 14, "y": 10, "dir": 12 }
  ]
}
```

Heavy Tank and Builder shots have no flight time, but they apply damage in the
**next tick's effect pass**, not during firing. Heavy Tank shells deal full damage
to the centre cell and a quarter to neighboring occupied cells, subject to armor
and hostility. Visual footprint cells do not count as occupants.

For rockets against aircraft, run:

```sh
node tools/verify-ticks-native.mjs --exe /path/to/Outlive.exe \
  --scenario rocket-moving-aircraft
```

A minimal fixture is:

```json
{
  "ticks": 900,
  "units": [
    { "type": 4, "x": 10, "y": 10, "dir": 4 },
    { "type": 10, "owner": 1, "x": 14, "y": 10, "dir": 12 }
  ]
}
```

Use `fighter-attacks-tank` to exercise ground missiles and idle victims fleeing.
Use `rocket-aircraft-group` for multiple launchers and aircraft.

For Fighter-versus-Fighter tracking missiles, use:

```json
{
  "ticks": 900,
  "guidedMissiles": [0, 1],
  "units": [
    { "type": 10, "x": 10, "y": 10, "dir": 4 },
    { "type": 10, "owner": 1, "x": 14, "y": 10, "dir": 5, "move": [20, 17] }
  ]
}
```

The equivalent supplied scenario is `fighter-guided-moving`. Use
`fighter-guided-target-death` to check missiles releasing a dead target and
continuing along their last flight line, or `fighter-guided-one-side` to compare
upgraded and ordinary shots in the same fight.

For an Apocalypse homing salvo, use:

```json
{
  "ticks": 900,
  "units": [
    { "type": 35, "x": 10, "y": 10, "dir": 4,
      "state": { "missileReserve": 65536 } },
    { "type": 6, "owner": 1, "x": 14, "y": 10 }
  ]
}
```

Run `--scenario homing-salvo-1` for this case, `homing-retarget` for replacing a
dead target, and `homing-last-target-death` for a missile losing its final target.
Without a precharged reserve, `apocalypse-tank` first fires at tick 303. The reserve
charges separately from Force Field energy, pauses under paralysis, and spends
one unit per five-missile salvo.

## Use from tests

```js
import { compareScenario } from '../tools/native-tick/harness.mjs';

await compareScenario(
  {
    startTick: 2,
    ticks: 1,
    units: [{ x: 8, y: 8, state: { paralysis: 17, cooldowns: [5, 20] } }],
  },
  { executable: process.env.OUTLIVE_EXE, failureDirectory: '/tmp/tick-failure' },
);
```

`compareScenario` checks the initial state, then advances both engines and stops at
the first difference. It rejects on mismatch or worker failure. For many fixtures,
reuse `assets()` and a binary from `buildProbe(temporaryDirectory)` via the `data`
and `binary` options; see `tests/native-tick.test.mjs`. An optional
`onSnapshot(frame)` callback receives each matching native snapshot (including tick
zero), useful for asserting that a scenario actually fired shots or reached death.

For interactive stepping, `createScenario(fixture, data)` returns the port
simulation, and `NativeTick.start({ executable, simulation, data, binary,
directory })` returns a persistent native worker. Its `initial`, `step()`, and
`command(command)` results are normalized snapshots. Compare them with
`snapshot(simulation)` using `differences(native, port)`. Advance the port explicitly
with `simulation.tick()`; always close the worker with `close()` in `finally`.
Use only simulations created from supported fixtures; this API is not a general
`Simulation.save()` importer.

## What is compared

- Tick number and RNG state.
- All six wind state fields, including wait counters.
- Every unit's integer and fractional HP, pixel position, actual occupied cell,
  reserved destination cell, current/wanted hull and turret facing, turn counters,
  weapon cooldowns, paralysis counter, path status, active movement phase, and
  aircraft altitude offset and Apocalypse missile reserve.
- Orders and their goals/targets, acquisition target, ordered candidate lists,
  waypoint queues, and pathfinding budget.
- Active ordinary and Fighter tracking projectiles: type, owner, source/target, damage, aim, facing,
  logical and sprite pixel positions, line-stepping accumulators, distance, and
  trail countdown (the final, 21st field of each projectile row).
- Active trails in `trails`, sorted `[type, pixelX, pixelY]` rows for types 101,
  102, and 159. Their presence across ticks also checks their lifetime.
- Homing missiles (168), separately sorted in `homingMissiles` as
  `[type, owner, sourceId, targetId, attack, targetCellX, targetCellY, heading,
  logicalX, logicalY, aimX, aimY, spriteX, spriteY, turnWait, trailCountdown]`.
  Heading uses 32 directions. Native fixed-point direction vectors are truncated
  to integer pixel movement at each step; there is no retained fractional position.
- Incinerator beams (165), sorted in `beams` as
  `[type, owner, sourceId, targetId, attackPerPulse, remainingHits,
  sourcePixelX, sourcePixelY, targetPixelX, targetPixelY, spritePixelX, spritePixelY]`.
  Endpoints are recorded during the effect pass, before units move. Each beam has
  three slow-pass pulses; it can finish dealing damage after its shooter dies.
- Flamethrower flames (112), sorted in `flames` as
  `[type, owner, sourceId, targetId, attackPerPulse, remainingHits,
  sourceCellX, sourceCellY, facing, spritePixelX, spritePixelY]`.
  Source cell and facing are cached in the fast effect pass. The next slow pass
  uses that cache for cone damage. Flames survive either linked unit's death,
  and disappear when their animation ends, not immediately after the last pulse.
- Sonic waves (169), sorted in `sonicWaves` as
  `[type, owner, sourceId, targetId, attack, sourceCellX, sourceCellY, heading,
  originPixelX, originPixelY, logicalPixelX, logicalPixelY, spritePixelX, spritePixelY,
  reach, travelled]`.
  Heading uses 32 directions (even headings for the 16 cone facings). The wave
  starts at the shooter's pixel position plus `(24,12)`; its cone separately uses
  the occupied cell captured at launch. Damage happens only after travel exceeds
  reach, even if the shooter or original target has died.
- Per-unit `queuedOrders` counts include saved automatic and flee continuations.
- Chaos Radioactive Cloud charge in `radioactiveEnergy`.
- Radioactive `clouds` and Corrosive Gas `gasClouds` as `[x,y,attack,remainingSlowTicks,radius,state]`, where state is 137 while active and 138 while fading.
- Sparse `pathCosts` rows `[layer,x,y,cost]` for both layers, including cloud cost increases and removal. Cells costing 1 are omitted.
- Chopper Incendiary Missile charge in `incendiaryEnergy`.
- Flamethrower ability state in `napalm: [active, energy]` on its unit snapshot.
- Attached fires in `fires`, sorted `[targetId, type, damagePerSlowTick,
  remainingSlowTicks, spritePixelX, spritePixelY]` rows. These include fires on
  dead targets until native removes them and fires on salvage from later pulses.
  Native uses neutral, armor-compensated damage and processes fires alongside
  beam/flame effects, newest first. A zero lifetime counter still exists until
  the following slow pass removes the fire. Attachments follow unit movement in
  the final fast effect pass; smoke RNG/lifetime is exercised by burning salvage.
- Pending non-travelling impacts (Builder type 64 and Heavy Tank type 81), as
  `[type, owner, sourceId, targetId, attack, targetX, targetY]` rows in
  `pendingImpacts`. These remain in the snapshot until the next effect pass.
- Deaths and spawned scraps, including resource amount and HP.
- Ground (`occupancy`) and air (`airOccupancy`) occupancy IDs and reservation
  bits across the map interior, independently of per-unit coordinates. Both use
  `[x, y, unitId, reserved]` rows.

These are exact comparisons, without floating-point tolerances. The port's cell
coordinates are converted to the original integer sprite pixel coordinates.
Pointers, rendering dirty bits, and unused bytes are not compared. Native movement
phase `+0x91` can retain a stale value after movement ends; both snapshots normalize
that field to zero unless path status is 3. This does not reset native memory.
The native 0/1 idle hover animation shares the altitude byte; snapshots normalize
that visual offset to zero. Takeoff/landing offsets remain outside the fixture contract.
An active flee order is normalized to 24; a completed flee is normalized to idle
order 1 while movement finishes.

Native units and effects share an allocator; the port uses separate IDs. Snapshots
assign canonical unit IDs in creation order and remap references and occupancy.
Projectiles are sorted by their semantic fields, not allocator slot. Dead units
remain `{id, alive: false}` tombstones: stale fields in native freed/dead records
are not compared. Moving units use their separate movement target (`+0x6d`);
stationary units use the targeting manager's selected target.

The snapshot is a **defined subset**, not proof that all hidden state matches.
Path pool free lists, animation frames, auxiliary order state, reconnaissance/fog,
player accounting, and visual effects are not fully compared. Future scenarios should
extend the snapshot to include the state relevant to their behavior.

## Diagnose a mismatch

The CLI exits nonzero and prints the first differing tick, field paths such as
`entities.0.reserved.0`, and the diagnostics directory. On a behavioral mismatch it
writes:

- `fixture.json`: replayable scenario, including its commands.
- `fixture.bin`: exact native initialization payload.
- `mismatch.json`: executable hash, differences, both current snapshots, and the
  previous matching pair of snapshots.
- `port-save.json`: port state at the mismatch, for inspection.
- `requests.txt`: exact native worker requests up through the failure.
- `error.json`: error, last attempted tick, native stderr, and previous snapshots.

Worker crashes/timeouts also preserve the fixture, available binary input, request
history, and error report. A mismatch at initialization has no previous tick.
Library callers should use a fresh diagnostics directory for each run; the CLI
creates a separate timestamped directory.

Replay a saved fixture with `--fixture /path/to/fixture.json`. For native debugging:

```sh
gcc -m32 -g -O2 -fno-strict-aliasing -fno-pie -no-pie \
  tools/native-tick-probe.c -o /tmp/native-tick-probe
/tmp/native-tick-probe /path/to/Outlive.exe /path/to/fixture.bin \
  < /path/to/requests.txt
```

The C binary's inputs are internal debugging artifacts; use the JS runner for
hash checking and fixture validation. A worker request is `step`, `command ID KIND
X Y` (KIND 1 Move, 0 Stop, 2 Attack; for Attack, X is the target fixture ID and Y is 1), or `quit`. Every step/command emits one JSON line; an
initial snapshot is emitted at startup. Native work has a 10-second alarm, and the
JS client has a 15-second response timeout.

When fixing a difference, first check initialization and field normalization,
then inspect the original routine responsible for the first divergent field.
Retain the reproducing fixture as a regression test. Do not resynchronize either
engine from the other to make a longer run pass. The integration suite deliberately
changes the port's regeneration rate to verify that a real difference is detected
at tick 3 and produces the diagnostic artifacts.

## Implementation and current boundary

`tools/native-tick-probe.c` loads PE sections at their original addresses, initializes
synthetic globals, and calls the unchanged native `0x401000` slow dispatcher on
every third tick, preceded by queued-command dispatch (`0x407780`) and followed
by `0x402730` on every tick. The original command-pool constructor (`0x4cca00`)
initializes its free list. The slow-before-fast order
matches the sync-frame branch of `runMainLoop` (`0x43c920`). Initial scan/turn phases
are aligned with the port. The native entity list runs newest entities first.
Move/Stop/Attack/Incendiary Missile/Radioactive Cloud use the native cleanup and order handlers (`0x40c550`, `0x40d140`).

The executable entry point and Windows APIs are not called. Audio is disabled via
native state, but sound-variant selection still consumes the original gameplay RNG.
The native allocator, targeting manager, full type table, and empty death-related
bookkeeping are initialized; effects and scraps use real allocation routines.
The internal binary fixture format is TCK3 (research-43 owner bits 0–1, research-36 owner bits 2–3, and research-38 owner bits 8–9, and research-40 owner bits 16–17, and research-117 owner bits 24–25);
old TCK1/TCK2 payloads must be regenerated
from their JSON fixtures.

AI, buildings, research progression, production, market refresh, and scenario events remain
outside this fixture contract. Combat coverage includes small ground and air battles, not full armies.
Snapshots normalize ordinary Tank shells, Rocket Launcher rockets (106), Fighter
ground missiles (104), their trails, and pending Builder/Heavy Tank impacts.
Fighter tracking missiles (74) also compare their updated target cell, aim pixels,
facing, and rebuilt line accumulators on every tick. Apocalypse homing missiles
(168) compare their separate 32-heading flight state and retargeting.
Other unit types and special abilities remain outside this contract. Subsystem globals use synthetic empty state; market refresh is deferred
beyond the supported run length. Player economy and complete game initialization
are not parity claims of this version.

The combat fixtures exposed and fixed port differences in slow-pass/impact order,
newest-first projectile resolution, gameplay RNG draws for sounds, and the order
of impact effects, death effects, and salvage generation. Frozen native checkpoints
also run without the executable to protect these corrections.

Multi-target fixtures also protect target-list removal before scraps spawn and
release of dead projectile targets at the next flight update. Native registration
uses the attack-range byte at type offset `+0x223`. An uninvolved local-player slot and an empty remembered-building display
cache keep UI bookkeeping separate from combat execution.

The mixed-unit fixtures also protect next-pass impact timing, occupancy-based
splash damage, Heavy Tank part initialization, and default help radius (zero for
Builders, five cells for Tanks). Pending hits survive save/load without becoming
visible flying projectiles.

Rocket and aircraft fixtures also protect trail countdowns and six-tick trail
lifetimes, path-budget decay before impact processing, and idle units remaining at
their flee destination instead of receiving a manufactured return order.

Tracking fixtures protect the native state-0x82 update: refresh the target's
fire point, rebuild the line, then advance. These missiles change heading directly;
they do not use the separate turn-limited homing routine. Frozen checkpoints also
verify target release and research-dependent payload selection.

Homing comparisons exposed and fixed the missing Apocalypse missile reserve,
four-versus-five salvo count, per-missile sound RNG, target-cell tracking, and direct
target damage (targetless missiles leave replacement scraps intact). Retargeting
also exposed dead-unit path-blocking bits being cleared after salvage spawned;
the port now clears those bits first.

Beam comparisons exposed missed hits on cell-crossing targets: native beams damage
their linked target directly. They also protect newest-first beam pulses and stored
endpoint timing, including beams whose shooter has died. A mixed shell case exposed
help responses being skipped after the shell's shooter died; native retains that
source and dispatches the help order before movement. Frozen checkpoints cover both
corrections without requiring the executable.

To reproduce those cases:

```sh
node tools/verify-ticks-native.mjs --exe /path/to/Outlive.exe --scenario beam-crossing-0
node tools/verify-ticks-native.mjs --exe /path/to/Outlive.exe --scenario beam-shooter-death
node tools/verify-ticks-native.mjs --exe /path/to/Outlive.exe --scenario beam-shell-25
```

This covers the ordinary Incinerator weapon, not its special ability. Beam rendering
colors/animation and arbitrary mixed effect ordering are not fully compared.
Flame comparisons exposed a missing idle RNG draw for the Flamethrower's unused
part, an early flame removal, and attachment/damage using the shooter's latest
position instead of the cached effect-pass position. Rendering now follows the
same stored coordinates and facing. Normal flames and Napalm ignition are covered; frame-by-frame animation and
multi-spot building fires remain outside this fixture contract.

```sh
node tools/verify-ticks-native.mjs --exe /path/to/Outlive.exe --scenario flame-moving-shooter
node tools/verify-ticks-native.mjs --exe /path/to/Outlive.exe --scenario flame-shooter-death
node tools/verify-ticks-native.mjs --exe /path/to/Outlive.exe --scenario flame-area
```

Sonic comparisons exposed a moving-launch discrepancy: the port rounded the
shooter to a cell center, shifting the wave's origin. The port now preserves the
pixel launch position independently of the occupied cell used for cone damage.
Frozen checkpoints also cover travel/impact timing and damage after shooter death.
The ordinary Thunder weapon is covered; the Sonic Amplifier ability and multi-cell
building victims remain outside this fixture contract.

```sh
node tools/verify-ticks-native.mjs --exe /path/to/Outlive.exe --scenario sonic-moving-fire
node tools/verify-ticks-native.mjs --exe /path/to/Outlive.exe --scenario sonic-shooter-death
node tools/verify-ticks-native.mjs --exe /path/to/Outlive.exe --scenario sonic-target-death
```

Napalm comparisons corrected premature burning damage/expiry, repeated replacement
fire sprites, effect-pass ordering, charging while active, silent energy exhaustion,
ignition of the actual flame victim, and salvage fire anchors. Attached fire now
persists through save/load, including its ordering relative to flame pulses.
Regenerate `public/assets/units.json` after updating: the metadata decoder now reads
attached-fire anchors from the original type records.

```sh
node tools/verify-ticks-native.mjs --exe /path/to/Outlive.exe --scenario napalm-source-death
node tools/verify-ticks-native.mjs --exe /path/to/Outlive.exe --scenario napalm-target-death
node tools/verify-ticks-native.mjs --exe /path/to/Outlive.exe --scenario napalm-moving-target
```

Incendiary Missile comparisons corrected pixel-line launch, friendly splash ignition,
occupied-cell visitation order, delayed Chopper weapon impacts, and fleeing from a
move order when unable to retaliate. With queued dispatch now included, the victim
correctly resumes its interrupted move on a later sync tick. Twenty cases cover charging, paralysis,
cell/entity aim, angled shots, movement, overlapping fires, death, and relaunch.
Frozen native checkpoints run without the executable.

A minimal manual launch fixture:

```json
{
  "ticks": 900,
  "incendiary": [0],
  "units": [
    { "type": 9, "x": 10, "y": 10, "dir": 4, "state": { "energy": 6553600 } },
    { "type": 6, "owner": 1, "x": 14, "y": 10 }
  ],
  "commands": [{ "tick": 1, "id": 1, "kind": "incendiary", "x": 14, "y": 10 }]
}
```

Use `"targetId": 2` instead of `x`/`y` for an entity aim point. The missile retains
that aim point after launch; it does not track the entity. Commands use the native
order handler directly, so UI eligibility checks are not part of this comparison.
Run `--scenario incendiary-area`, `--scenario incendiary-moving-target`, or
`--scenario incendiary-repeat` for larger examples.

Automatic selection is covered by 20 additional scenarios: idle/disabled/uncharged
states, aircraft exclusion, friendly avoidance, anti-air priority, tie order,
clusters, map edges, paralysis, movement, explicit attacks, overlapping sources,
burning targets, and recharge followed by a second launch. Enable it with:

```json
"state": { "energy": 6553600, "auto": true }
```

Use this on a type-9 unit with its owner in `incendiary`. Omit the manual command.
Run `--scenario auto-incendiary-priority`, `--scenario auto-incendiary-burning-priority`,
or `--scenario auto-incendiary-repeat` for complete examples.

These comparisons exposed missing command-pool initialization and queued dispatch
in the probe, and early or lost order restoration in the port. Saved continuations
now dispatch before the slow pass on sync ticks, including the order beneath a help
response interrupted by an automatic cast. Frozen native checkpoints cover priority,
restoration and save/load. The earlier conclusion that fleeing discards a move
was caused by the incomplete probe; the move resumes with queued dispatch enabled.

Radioactive Cloud comparisons cover 18 scenarios: charging, paralysis, cell launch,
ground/air and friendly victims, movement, overlapping clouds, shooter/target death,
map edges, fade expiry, and relaunch. The probe compares both path-cost layers through
expiry, as well as cloud lifetime and damage. Chaos ordinary weapon impacts are also
covered, including their ten scattered projectiles.

```json
{
  "ticks": 900,
  "radioactiveCloud": [0],
  "units": [
    { "type": 29, "x": 10, "y": 10, "dir": 4, "state": { "energy": 13762560 } },
    { "type": 6, "owner": 1, "x": 14, "y": 10 }
  ],
  "commands": [{ "tick": 1, "id": 1, "kind": "radioactiveCloud", "x": 14, "y": 10 }]
}
```

Radioactive Cloud takes coordinates, not a target ID. Automatic Chaos casting is enabled separately with `state.auto: true`. Run `--scenario cloud-overlap`, `--scenario cloud-source-death`,
or `--scenario cloud-moving-target` for complete examples.

The port now uses native pixel-line flight, launch cooldown and impact sound draws.
Radiation damages ground occupants only, including friendly units, with neutral damage
attribution. Each pulse snapshots its victims so scraps created by that pulse are not
hit again. Chaos scatter shots preserve native cell selection, variants, jitter, damage,
and next-tick flight. Frozen checkpoints cover cloud fade/cost removal, save/load,
aircraft exclusion, overlapping damage and scattered projectiles.

Automatic Radioactive Cloud is covered by 21 additional scenarios. These compare
charge and order gating, ground/air victims, friendly-safe placement or refusal,
concentration and scan-order ties, map edges, movement, paralysis, multiple casters,
existing-cloud costs, and a second launch after recharge. Use the manual example
above with `"auto": true` added to the Chaos unit's `state` and omit `commands`.

```sh
node tools/verify-ticks-native.mjs --exe /path/to/Outlive.exe --scenario auto-cloud-spread
node tools/verify-ticks-native.mjs --exe /path/to/Outlive.exe --scenario auto-cloud-existing-cloud
node tools/verify-ticks-native.mjs --exe /path/to/Outlive.exe --scenario auto-cloud-repeat
```

No target-selection mismatch was found in these cases. The comparisons exposed a
probe initialization error: entity byte `+0x2c` incorrectly enabled the Airstrike
path-cost bypass. Fixtures now use the native creation flag, and the regression
matrix includes ordinary movement through cloud costs. Automatic order `0x58` is
reported separately from manual order `0x4f`. Frozen checkpoints cover target cells,
saved-order counts, path search, and save/load while waiting for an existing cloud.
Building targets, concealment and defeated-owner scoring remain outside the fixture
contract.

Corrosive Gas is covered by 16 scenarios, each running 900 ticks: manual bursts,
combat deaths with and without research, friendly and hostile ground/air victims,
Vampire immunity, diagonals and outside-range controls, map edges, lethal pulses,
moving sources and victims, and overlapping clouds.

```json
{
  "ticks": 900,
  "corrosiveGas": [0],
  "units": [
    { "type": 11, "x": 10, "y": 10 },
    { "type": 6, "x": 11, "y": 10 }
  ],
  "commands": [{ "tick": 1, "id": 1, "kind": "corrosiveGas" }]
}
```

The command takes neither coordinates nor a target ID. Both adapters aim it at the
Vampire's current movement cell; a moving Vampire finishes travelling to that cell
before bursting. Use `--scenario gas-moving-source`, `--scenario gas-combat-death`,
or `--scenario gas-overlap` to exercise these cases.

These comparisons found two behavioral mismatches: gas damage used rounded unit
positions instead of native occupancy, and fleeing reused the preliminary escape
cell instead of drawing a second destination in the order handler. Gas pulses now
visit the center and clockwise neighbors, air before ground, with neutral damage
attribution. Frozen native checkpoints cover damage, victim order, flee RNG,
60 slow pulses, and path costs retained through fade until tick 195 for a tick-1
burst. Save/load tests cover both active damage and fading clouds.

For the next expansion, add radiation-leak comparisons, including the native
initialization needed for the mine that produces the leak.
Multi-spot building fires and takeoff/landing remain outside these fixtures.
Do not bypass a new native simulation dependency with a no-op to get a passing
comparison.

The older `tools/verify-movement-native.mjs` and `tools/native-movement-probe.c`
remain useful for isolated routine comparisons. They are separate from this
persistent dispatcher-based harness.
