# Native tick comparison probe

The tick probe executes original Outlive machine code and compares its result with
`Simulation.tick()` after **every tick**. Each engine starts once and keeps its own
state throughout the run. The port is never copied back into the native process
between ticks.

This is the first, deliberately limited scenario runner. It supports small worlds
of friendly Builders and Tanks, movement, idle turning, cooldowns, paralysis, and
regeneration. It is not yet an arbitrary native save loader or a complete skirmish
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

This builds the C worker in a temporary directory and runs ten scenarios, totaling
4,902 ticks. There are single-tick cases and longer runs for movement, detours,
crossing units, redirects, Stop, paralysis, regeneration, and idle RNG/wind.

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
| `units` | Up to 32 units, assigned IDs 1, 2, … in input order, all owned by player 0. Starts must be distinct clear interior cells. |
| `commands` | Move/Stop commands applied immediately before the specified absolute tick. Same-tick commands retain array order. |
| `wind` | Optional initial `dir`, `speed`, `dirTarget`, `speedTarget`, `dirWait`, `speedWait`. Defaults: directions 0, speeds 50, waits 0. |

A unit accepts `type` (0 Builder or 6 Tank, default 6), `x`, `y`, `dir` (default 0),
an optional initial `move: [x,y]`, and an optional `state` object. Supported state
fields are `hp`, `hpFrac` (the 16-bit regeneration fraction), `dir1`, `wantDir`,
`wantDir1`, `turnWait`, `turnWait1`, `paralysis`, and `cooldowns: [primary,secondary]`.
HP must be positive and no greater than the type's maximum. Use turret fields for
Tanks; Builders do not have the same turret behavior.

Commands are either `{ "tick": 60, "id": 1, "kind": "move", "x": 18, "y": 8 }`
or `{ "tick": 140, "id": 1, "kind": "stop" }`. They must fall within the run.
There is no Shift queue, formation, selection/UI, or network command transport.
Unknown fields, unit types, and command kinds fail validation rather than being
silently ignored.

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
and `binary` options; see `tests/native-tick.test.mjs`.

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
  weapon cooldowns, paralysis counter, path status, and active movement phase.
- Ground occupancy IDs and reservation bits across the map interior, independently
  of the per-unit coordinates.

These are exact comparisons, without floating-point tolerances. The port's cell
coordinates are converted to the original integer sprite pixel coordinates.
Pointers, rendering dirty bits, and unused bytes are not compared. Native movement
phase `+0x91` can retain a stale value after movement ends; both snapshots normalize
that field to zero unless path status is 3. This does not reset native memory.

The snapshot is a **defined subset**, not proof that all hidden state matches.
Path pool contents, animation frames, order internals, reconnaissance/fog, player
accounting, and targeting lists are not yet fully compared. Future scenarios should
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
X Y` (KIND 1 Move, 0 Stop), or `quit`. Every step/command emits one JSON line; an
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
every third tick, followed by `0x402730` on every tick. The slow-before-fast order
matches the sync-frame branch of `runMainLoop` (`0x43c920`). Initial scan/turn phases
are aligned with the port. The native entity list runs newest entities first.
Move/Stop use the native cleanup and order handlers (`0x40c550`, `0x40d140`).

The executable entry point and Windows APIs are not called. Audio is disabled via
native state. AI, enemies, buildings, projectiles, spawning/death, research,
production, market refresh, and scenario events are outside this fixture contract.
Subsystem globals use synthetic empty state; market refresh is deferred beyond the
supported run length, and no entity/effect allocation is available. Player economy
and complete game initialization are not parity claims of this version.

The next expansion should initialize the required allocation/targeting/player
state, add snapshots for the relevant subsystem, and introduce focused fixtures
before allowing additional unit types or commands. Do not bypass a new native
simulation dependency with a no-op to get a passing comparison.

The older `tools/verify-movement-native.mjs` and `tools/native-movement-probe.c`
remain useful for isolated routine comparisons. They are separate from this
persistent dispatcher-based harness.
