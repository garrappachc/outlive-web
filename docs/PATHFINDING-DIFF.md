# Pathfinding: port vs original (0x4c75c0–0x4cc300)

Comparison of `public/sim/pathfinding.mjs` (+ `public/sim/movement.mjs`) against the
decompiled native movement object, exported from the annotated Ghidra rebuild
(run-20261012T113704Z-pufWIO). Data tables verified directly from the exe.
Written 2026-10-14; re-verify line numbers after edits.

## Integration status, 2026-10-16

The notes below record the earlier main-branch review. The merged implementation is
tracked in [MOVEMENT-AUDIT.md](MOVEMENT-AUDIT.md), with direct native comparisons.
It now stores and incrementally updates per-direction masks (`staticBlocked`),
preserving overlapping bit clears and the air terrain residue (#7, #8, #13).
Old `staleAir` saves migrate to that representation. `fleeCell` lives in
`pathfinding.mjs` and uses the original weighted queue. Goal completion and Stop
are handled by the four-result order dispatcher (#6). The off-map quad regression
(#5) remains covered. Incremental path costs and saved layers (#10, #13) are now
implemented and directly compared with the executable, including saturation and
cloud fade lifetimes. Allocation guards remain a documented deviation.

## Function map

| Port | Native | Status |
|---|---|---|
| `followWaypoints` | 0x4c8fa0 | matches (Stop clamp N/A, see #6) |
| `searchPath` | 0x4c9c70 | matches (guards #9, #11) |
| `traceBack` | 0x4cbd20 | matches (guard #11) |
| `nearestReached` | 0x4cb630 | matches (guard #11) |
| `traceClear` | 0x4c99d0 (traceClearPath) | matches (uses `solid()`, see #8) |
| `pathSearch` | 0x4ca1a0 (checkDestinationCell) | fixed #1, #2, #4 |
| `safeWalk` | 0x4cae0f (tail of 0x4ca1a0) | matches (guard #11) |
| `quadReached` | 0x4cb080 | fixed #5 |
| `freeGround` | 0x4fc800 | matches (predicate composed slightly differently) |
| `gatherSpot` | 0x4c9700 | matches (guard #11) |
| `approach` | 0x4c9380 | matches |
| `refreshPathCosts` | 0x4cba00 / 0x4cbad0 callers | deviation #10 |
| `solid` | mask of 0x4cb810/0x4cb930/0x4cb980 | deviations #8, #9 + quirk #7 modeled |
| `fleeCell` (movement.mjs) | 0x4cb170 | re-verified 2026-10-15, fixed (see #12) |
| `ring` | ring walk of 0x4c9380 etc. | matches |
| `fleeCell` (movement.mjs) | 0x4cb170 | not re-checked this pass |

## Verified equal (tables read from the exe)

- Direction order 0x55e71c = 0x55e85c = [1,3,5,7,0,2,4,6] (diagonals first); BACK
  0x55e8f4 = [0,2,4,6,1,3,5,7]; DOWN = reverse iteration of 0x55e85c.
- Per-direction bit tables 0x55e73c / 0x55e87c / 0x55e6fc = 1<<d; the incremental
  mark table 0x55e8dc = 1<<opposite(d) is consistent with that layout.
- BIAS 0x55e75c: all 64 ints match the port's flat array.
- AXIS 0x55e6ec / DIAGONAL 0x55e6f4 match; dx 0x55be50 / dy 0x55be30 match DIR_DX/DIR_DY.
- Bucket queue: 256 buckets, 4095-node pool with identical free-list init (head 1,
  next[0xfff]=0), cursor scan, push bucket `(cursor + cur-to - w) & 0xff` math.
- First ring tests live occupancy (air 0x8000000 / ground 0x4000000 + terrain 0x30),
  later steps the static mask; entity id 0 treated as ground layer; flags bit 0x8
  (airstrike) makes cell cost 1 in both search and line trace.
- Budget: +1 per popped node in both searches; main tick subtracts 0x800 floored at 0.
- Budget wait (-2) only from movement state 0: native gates on `field_0x91 == 0`
  (field_0x91 is the stepEntityMovement state = port's `e.mv`/`first` flag).
- Every native pathSearch caller's mode and limit has a port counterpart:
  mode 0/1 limit 0 (ore processor state 0x15), mode 2 -range, mode 3 -24,
  mode 4 -5 (entity null), mode 5 -0x20, mode 6 -width·4.
- Fire cost: ground layer, disc radius 1, +10. Clouds: both layers, data radius, +10.
  Disc shape = GUARD_MSK (port uses the same native range mask in `disc()`).
- Native mode-3 aircraft returns 0x1010001 where the port returns 1; callers test
  only the low word (`(short)`), so no behavioral gap.

## Differences

Status after the 2026-10-14 fix pass (tests in `tests/pathfinding.test.mjs`):

### Fixed

1. **Mode 6 skipped the gather-approach** — native `checkDestinationCell` case
   `2: case 6:` both run `FUN_004c9380(..., 1)` (approach with scraps/trees
   allowed) and re-test start == target afterwards; the port applied it only for
   mode 2. Fixed in `pathSearch`.

2. **Mode 3 (explore) could early-return spuriously** — the port's first-ring
   target check (`mode !== 5`) wrongly covered mode 3, which is always called
   with tx=ty=0; a unit exploring from (1,1) matched the unused (0,0) target and
   returned 1 with no quads flooded. Native has the check only for cases 2/4/6.
   Fixed to `(mode === 2 || mode === 4 || mode === 6)`.

4. **Mode 0/1 missing early-out** — native first checks `FUN_00422480` stat
   +0x252: a per-type **alive count** (+1 at creation via the statistics switch,
   −1 on the removal cases, so construction sites count) and returns 0 without
   searching unless the player has a Refinery-or-HQ (humans) /
   Purification-Plant-or-Control-Center (robots) standing. Added to `pathSearch`
   as an entity scan (hp > 0, owner match, either type).

5. **`quadReached` treated off-map quad cells differently** — the cell grid is a
   zero-filled 0x60000 allocation and the loader (0x440b60) writes only
   width×height plus the outer ring's terrain 0x3000, so cells past the map edge
   read as free terrain the search never reached (dist 0xffff) and native fails
   the quad. The port `continue`d on `!inMap`, letting border quads complete.
   Fixed to `return false`.

6. **Goal clamp on arrival missing** — ORDER_0x01 is **Stop** (createEntity
   starts every ground unit on it; the stuck path gives it; MECHANICS.md:50).
   Two native clamps exist: 0x4c8fa0 clamps a Stop order's goal when the
   followed target was the order goal itself, and the plain-move handler
   0x417ca0 clamps `orderX/Y := cellX/Y` on arrival with nothing queued
   (attack-move 0x41ac50 and explore 0x41ae60 verified **not** to clamp). Port
   now clamps `e.goal` to the reached cell in `stuck()` for a finished 'move'
   order; the Stop variant has no port state to act on (a stopped unit here
   carries no goal or route), so it is documented instead.

7. **Air-layer stale-mask quirk not modeled** — 0x4cb930 marks a stopped unit's
   cell; 0x4cb980 clears the mark on move-start only when table 0x55e8ec
   (rows `[0,0,0,1]` air, `[0,1,1,1]` ground) is 0, so an **air**-layer mark over
   terrain 0x3000 is never cleared and the cell stays path-blocked until a
   map-load rebuild (0x4cb810 is called only there). Port now keeps a
   `staleAir` set (marked in `refreshUnitCells`, checked in `solid` layer 0,
   in memory only — the mask is rebuilt on map load).

### Fixed in the follow-up pass (2026-10-15)

12. **`fleeCell` (0x4cb170) was a plain BFS** — three mismatches, all fixed by
    rewriting it over the shared bucket search: native records only cells of
    **path cost 1** as flee candidates (a unit never flees into fire or cloud
    cost), later rings test the **static mask** so standing units block beyond
    the first ring, and the flood is cost-ordered with the **shared node
    budget** charged per popped node. The fifty-cell stop counts pushes, and
    with no candidate the unit keeps its own cell (no flee).

13. **The savegame carries the movement object's mask and cost layers** —
    `FUN_00518ed0` serializes, per column, `height` bytes of the ground mask
    (+0xb00), air costs (+0x20b00), air mask (+0x10b00) and ground costs
    (+0x30b00) (the decompiler's `undefined4*` arithmetic decodes to the
    x·0x100 / layer·0x10000 strides). So the 0x4cb980 stale air marks persist
    across save/load natively; `staleAir` is now serialized in save.mjs. The
    saved cost layers now also retain #10 saturation history across a load.

### Verified non-difference

3. **Depot score** — native sums `oreStock` (+0xbd) + work+0x21 (+0xc1) +
   work+0x25 (+0xc5) before the HQ multiplier, but for depots those two extra
   ints are always 0: `createEntity` zeroes the whole 0xd7-byte record, and the
   only writers of +0xc1/+0xc5 are `tickOreLoading`/`tickOreProcessor`/mine
   damage (the ore-mine fractional and depletion counters, types 0x10/0x11/
   0x28/0x29/0xFF) and production-building order handling — none of which touch
   Refinery/HQ/Plant/Center. The port's single `stock` term is exact.

### Deliberate, documented deviations (`ponytail:` comments)

8. **Static mask derived, not stored** — native keeps an 8-bit-per-direction mask
   built at map load (0x4cb810) and updated on stop/start/build events; the port
   computes `solid()` from current state per search. Native's mask can lag
   mid-tick; the port is always fresh. The code comment claims they differ only
   when two blockers share a cell — items 5 and 7 are where that claim leaks.

9. **Node-pool exhaustion** — port drops the push; native reuses node 0 and
   corrupts a bucket.

10. **Path costs recomputed per tick** — native applies +10/−10 per disc cell on
    fire/cloud appear/disappear (cap 250, floor 1). Repeated capped adds followed
    by removes differ from recomputation: 26 overlapping adds reach 250; removing
    one leaves 240 although 25 effects remain. The old example claiming residue
    after two effects expire was incorrect. Native also sees mid-tick changes
    immediately. **Resolved:** the port now applies these same events and saves
    the resulting arrays; cloud costs remain until their fade animation ends.

### Defensive guards vs native UB

11. `traceBack` breaks when no falling neighbor qualifies (native walks
    uninitialized locals); `safeWalk` breaks when no better neighbor exists
    (native would loop forever in theory); ring searches (`approach`,
    `gatherSpot`, `nearestReached`) are bounded where native loops unboundedly.

## Suggested fix order

#1–#7 and #12–#13 are resolved (see above; #3 needed no change). Remaining
known deviations are the deliberate ones (#8–#11): #9 (node-pool corruption)
and the residue half of #10 (capped-add drift, whose persistence through saves
follows from #13) are native bugs the port deliberately does not reproduce;
At the time of this review, #8's freshness gap and #10's per-tick cost refresh were architectural and only
observable within a tick.
