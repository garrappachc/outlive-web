# Movement and combat audit

This change corrects the movement/order boundary as well as the path searches. A correct search alone does not fix a unit whose destination, reservation, target or interrupted order is stale.

Evidence is the recovered gameplay executable with SHA-256 `facef6050d6eedb0b264c386a09202187e8e5008d9f29d31b3ee264b10fee984`, its annotated Ghidra export, and direct execution of selected original routines. No original executable bytes or decompiled source are included in the repository.

## Recovered behavior and changes

| Original routine | Implemented behavior |
| --- | --- |
| `0x407860`, `0x41d4a0`, `0x4ec410`, `0x4ec700`, `0x4df110`, `0x4df420` | Incinerator Beam validates at dispatch, approaches target footprints, aims before allocating projectile 166, spends charge/sets cooldown only on success and stops. Automatic use prepends native movement/Patrol/Harass continuation commands, including route expansion. |
| `0x4cba00`, `0x4cbad0`, `0x401000`, `0x402730`, `0x4d8390` | Fire/cloud costs change immediately per event with cap 250 and floor 1, include map borders, survive cloud fading, and persist across saves. Trees add on ignition and remove on smoking/death. Free turrets align with the hull only at movement boundaries. |
| `0x418d40`, `0x4eba40`, `0x4ebb40`, `0x4e06b0`, `0x40c550` | Energy Steal approaches footprint cells 2/3/4, completes movement and quadrant turning before attachment, adds grid demand immediately, gains Nova energy from the current grid/HP efficiency, and releases its cable/count immediately on cleanup. Building demand updates retain native active-list order. |
| `0x4c8fa0`, `0x4c99d0`, `0x4c9c70` | Existing biased bucket search, line stepping, first-step propagation and waypoint selection verified against the executable, including blocked goals and shared search budget. |
| `0x4cb170` | Replaced the unweighted flee flood with the original weighted queue, first-ring live occupancy, static occupancy beyond it, 50-enqueue stopping condition, cost-1 candidates and native random selection. |
| `0x4ca1a0` | All seven area modes compared with the executable. Corrected depot eligibility and unsigned scoring arithmetic, actual-cell early exits, mode-6 goal adjustment, and the original mode-5 unshifted quad write (including its spill into the air direction grid). |
| `0x41aec0`, `0x420580`, `0x4caf80` | Replaced arbitrary Explore destinations with bounded reachability, original region scoring and selection of a reached cell. The original score's repeated candidate-quad lookup and unusual boundary test are preserved. |
| `0x405700`, `0x4060a0` | Separate movement-start tick; moving, blocked-retry and stationary combat states; blocked retries staggered by unit id over 32 ticks; first blockage resets the counter; seven counted failures stop non-exempt orders. |
| `0x4c7930` | Re-evaluate orders after turning and at cell boundaries/centres; continue to the centre and re-plan after a blocked boundary; apply the first curve increment's facing delta. Movement and boundary targeting precede firing; graphics turning follows it. |
| `0x4cb810`, `0x4cb930`, `0x4cb980` | Incremental per-direction static masks, including overlapping single-bit clears and layer-specific terrain preservation. Persist masks across saves. |
| `0x4cbe70`, `0x4cbf60` | Update reservations immediately and occupied cells at the boundary. Preserve single-slot overwrites rather than recreating overwritten occupants each tick. Neutral mobile creatures use unit occupancy. Save both movement and targeting slots. |
| `0x40b1a0`, `0x417ca0`, `0x417d40` | Preserve the four decision results: action, wait, move and end. The outer dispatcher consumes END; movement curves only test MOVE. Refresh pursuit destinations; use target footprints and actual occupancy; finish adjacent blocked simple destinations; escort within radius 4. Stop keeps the reserved destination until turning/curves finish. |
| `0x418670`, `0x418a20` | Builder assistance/repair and demolition decisions, including invalid/full targets, approach versus working, terrain and reserved work cells. No guessed proximity fallback for targets without work cells. `0x418a20` is demolition, correcting its previous repair annotation. |
| `0x4190c0`, `0x4195f0`, `0x4e6790`, `0x4e6470`, `0x4e6990` | Gatherer source replacement, scraps-first disc search, capacity/empty transitions, depot search and invalidation, separate docking and working states, and exact source/depot docking turns and quadrant bits. |
| `0x418210`, `0x417eb0`, `0x4e3060`, `0x4e2730` | Construction site decisions: Builder work cells, Morpher centre entry, mining differences, temporary blockers, self-clearing and joining existing sites. Creation runs at 15 Hz; Morphers need no docking turn. Remove the Morpher/mine before installing the new building mask. |
| `0x4d53d0`, type `0xbb` | A persistent 3×3 construction exclusion mask, independent of movement passability, including save/load. |
| `0x45ca60`, `0x463b20` | AI site-clearing events carry a building type, not an entity id. Scan actual occupants in footprint row order and scatter eligible own units. |
| `0x4e4d50`, `0x4e53a0` | Fast Builder docking for assistance, repair and demolition; original crane animations, paid reconstruction of leaking human nuclear/ore buildings, production cancellation and grid disconnection at demolition entry. |
| `0x4e38c0`, `0x4e1210`, `0x4e5030`, `0x4e5810`, `0x4e1e20` | Per-worker 5 Hz construction/repair/demolition, eight-bit shared fractions, cumulative credit prices, insufficient-funds stalls and preserved combat damage during construction. Newest-first slow entity dispatch and immediate grid connection on completion. |
| `0x40c550`, `0x415270` | Shared construction/demolition worker counts, last-worker prepaid refunds to the building owner, and interrupted demolition restored as a construction site. Replacement orders, fleeing, boarding and lethal damage release worker state. Preserve full-health site state separately from numeric progress; completion restores command availability. |
| `0x419a60`/`0x419e10`, `0x41a270`/`0x41a6e0` | Four-valued pickup/boarding decisions at every movement boundary, reciprocal commands using the previous goal, original capacity/ownership gates, and unclamped rendezvous checks before clamping movement destinations. Arrived passengers WAIT and can fight while waiting. Docking research follows the carrier's original owner. |
| `0x41a140`, `0x41ab40`, `0x4fcd60`, `0x4fcf00` | Unload-all and selected-passenger decisions, live cargo validation, exact dock searches, reservation/terrain checks and completion after the final rise. |
| `0x40c550`, `0x44d8d0`, `0x40d140` | Cancelling a matching transport approach stops its partner while preserving an active movement reservation. Public transport commands defer while flag 8 is clear. Unload selects a ground destination; cargo HOTs 165–170 unload an individual passenger and append while already unloading. |
| `0x406aa0`, `0x415270`, `0x4df110` | Preserve the help origin and interrupted destination; restore the previous order after help/fleeing; moving victims can call helpers; help scans actual occupancy in row order, air before ground. Helpers prioritize an armed acquisition over chasing a distant attacker; escort help is bounded by the moving leader’s sight. |
| `0x417ca0`, `0x40d140` | Scatter reaches the same WAIT transition as simple movement, including adjacent blocked destinations. Repeated automatic flee requests retain the active escape path without new random draws. |
| `0x405fd0` | Preserve the help origin during the return trip, including save/load; clear it on arrival or leaving the original help-radius-plus-one disc. Returning idle helpers retain permission to answer calls, without extending the original leash. |
| `0x4d9d00`, `0x4db2d0` | Original building footprint aim cell, sprite/fire/source offsets, integer facing thresholds and impact jitter. Jitter consumes randomness before the facing and cooldown gates. |
| `0x4d53d0`, `0x4f1b30`, `0x4f1c30` | Ordinary flight-state projectiles now use signed integer pixel coordinates, persistent Bresenham error, whole-step speed consumption, strict hit boxes, source launch step and original trail counter. Rendering uses the resulting sprite origin. |
| `0x4d1870`, `0x4e0900`, `0x48ae30`, `0x4ef400` | Production, purchases and copies call the original layer-specific placement search around the exit; Vampire uses 0x4fc660, other aircraft 0x4fcd60, ground units 0x4fc800. |
| `0x4fc800`, `0x4fc660`, `0x4dfc40` | Ground/air restoration uses the original clockwise ring search, actual occupants and reservations, and resets movement coordinates. |
| `0x4e6bf0`, `0x4e7460`, `0x4e6f10`, `0x4e7660`, `0x4e7860` | Loading/unloading actions run after movement finishes. Preserve ascent and the following zero-altitude transition, one passenger per descent, and the next-decision completion tick. Removal retains passenger pixels separately from the carrier cell. Twister uses its fixed nine-cell unload scan; emergency ejection kills passengers if the nine exits are exhausted. The ejection loop bound was checked in assembly because the decompiler reconstructed it incorrectly. |
| `0x4e7150`, `0x401000`, `0x415270` | Teleport removes the old occupancy before restoration, resets an interrupted curve, and enters the original recovery timer with increased incoming damage. |
| `0x41ac50`, `0x41ad50`, `0x4de950`, `0x4dea80` | Patrol keeps both original endpoints. Harass has advance, firing, withdrawal and recovery phases, including shot/timeout transitions. |
| `0x41b0a0`, `0x4e7c40`, `0x4e7d30`, `0x407860`, `0x40c550` | Airstrike validates charge, original-owner research and distance when dispatched. Outbound movement checkpoints release the three bombs; arrival or nearby blockage begins the return to the original departure cell. Ported charge/recharge, partial-salvo cancellation, actual-cell impact coordinates and exact projectile spawn pixels/RNG. Commands defer through takeoff and Shift queues; HUD uses the separate charge meter. |
| `0x41b250` | Time Bomb approaches its site, vacates it, plants in the exact freed cell, then returns. A newly occupied site restarts approach. |
| `0x41c640`, `0x4e5bf0`, `0x40c550` | Land Mine orders visit the original four-cell pattern, check actual occupancy and the shared mine limit, and retain all decision results. Exact payment/work timing, current-owner research, paralysis and cancellation refunds; death does not refund. Commands use the deferred queue. |
| `0x41cb40`, `0x4edfc0`, `0x4ee180`, `0x4ee8f0` | Facility entrance cells, six removed repair occupants, fixed-point healing and cumulative credit cost, native exit restoration and release on facility death. Recycling deposits ore that must subsequently be refined. |
| `0x41c7c0`, `0x4e5e90`, `0x4e6160`, `0x4d8390`, `0x40c550` | Freeze Devices turn before payment, play the opening animation, work for the original interval, then play the closing animation before deployment consumes the Morpher. Any existing mine or Freeze Device in the cross is revealed and delays deployment. Preserve current-owner research, phase-specific cancellation refunds, shared mine count, and deferred commands. Gameplay animation advances off screen and survives saves. |
| `0x43bb00`–`0x43bca0`, `0x4dec50`, `0x4dee00` | Twelve player route lists, 99-point capacity, three-bit generations, finite/reflected/looped traversal, reverse starts, live edits and queued references; Move, Patrol and Harass integration and save/load. |
| `0x407780`, `0x4d08a0`, `0x4d0be0`, `0x402730` | Keep commands pending while loading, taking off or recovering from teleport; plain commands replace the queue and Shift appends. Takeoff restores flag 8 on the following zero-altitude tick. |
| `0x415270`, `0x401000`, `0x40d000` | Unarmed workers and aircraft can flee hostile damage while idle; victims call helpers regardless of their own weapons. Retreat rearms at twice its HP threshold, capped by maximum HP; Hold suppresses retreat. Disabled towers and defeated owners have no enabled weapons. |
| `0x4d8290`, `0x4d9830` | Exact half-turn direction, retained five-bit turn counters and Nitro turning delay. |
| `0x4d1870`, `0x40d140`, `0x4e0900`, `0x48ae30`, `0x4ef0d0`/`0x4ef400` | Default unit retreat point is the creation cell (buildings use their exit); production, purchases and copies inherit the source building’s point and options. Loaded Gatherers/Marauders select the slower movement row. |
| `0x4dcd70`, `0x4f0af0`, `0x4f0c60`, `0x402730` | Keep the original research owner during domination; reset orders, retreat point and acquisition when control changes. Original-owner defeat makes control permanent; controller defeat returns the unit. |
| `0x4d2d60`, `0x40d140`, `0x4e0900`, `0x4ee8f0` | Buildings default to an exit-cell rally; production queues attack-move, preserving route references through takeoff. Facility exit prepends its rally. |
| `0x4c1650`–`0x4c3770`, `0x444090`, `0x4564f0` | F10 route editor with original controls, labels and point sprites; endpoint priority and hit mask; forward/reverse orders; duplicate rejection, 99-point limit, mode changes and live edits. |
| `0x41ae60`, `0x4defc0` | Retreat follows a route once regardless of its mode. Robot retreat queues repair at an owned facility occupying the final point. |
| `0x4de390`, `0x401000`, `0x402730`, `0x486ab0` | One unsigned 16-bit paralysis counter shared by Freeze Devices and Lock Buildings. Decay at 5 Hz before work; preserve mobile movement, reservations, turning and animation while frozen; keep weapon cooldowns running. Ability recharging and building self-repair test the counter before decay. Buildings leave/rejoin power grids; old absolute-deadline saves migrate once. |
| `0x4f24e0`, `0x4151b0` | Land Mines check the actual ground occupant every fast tick, including driving units; revealed empty/allied cells detonate. Allied buildings remove mines without damage. Impact hits only the occupied slot and preserves civilian immunity; lethal mine hits suppress salvage. Radar updates from research on each fast tick and leaves fading sight when consumed. |
| `0x4d53d0`, `0x4f2940`, `0x4f1510`, `0x500010` | Land Mines and Freeze Devices share cell occupancy/revelation bits. Spawn retains native timer/radar initialization and RNG calls. Freeze Devices run before unit movement at 15 Hz, use actual ground occupants and allied-entity rules, ignore driving phases and preserve civilian immunity. Buildings remove them harmlessly; consumed devices leave a shrinking sight disc which survives save/load. |
| `0x52b950` | Replaced mulberry32/id-based facings with the original multiplicative RNG, including zero-bound behavior. |

`public/sim/unit-orders.mjs` owns destination and order decisions. `pathfinding.mjs` owns search state and weighted queues; `movement.mjs` owns reservations and MOVE curves. `routes.mjs` owns persistent player route lists and their packed command references. `projectile-flight.mjs` contains the independently verified integer flight primitive.

MOVE curves and GUARD_MSK discs require the original extracted data; the synthetic movement and circular-range fallbacks have been removed. Older version-2 repair admissions migrate to removed facility occupants; missing worker counts are recovered from active worker orders.

## Verification

Run the regular suite after extracting assets:

```sh
npm test
```

`tests/movement-native.test.mjs` adds 134 integration/golden tests covering blocked retries, occupancy and save/load, moving targets, help and escorts, weighted fleeing, Harass/Patrol, transport, teleport, Time Bombs, facility admission/repair/exit, turning, cargo speed, retreat hysteresis, idle damage reactions, deferred commands, rally queues, domination research ownership, route editing and retreat, aiming, projectile flight, dispatcher timing, retained help origins, source/depot loss, docking, construction blockage, Morpher placement, paid reconstruction, retained construction damage, shared work fractions, demolition entry and Scatter completion. Worker cleanup coverage includes shared jobs, paid resumption, death, fleeing, boarding and save/load. Freeze Device integration covers the full deployment sequence, mobile/building occupancy, mines, refunds, death and save/load; browser checks exercise its button, Shift queue and transformation frames. Energy Steal integration covers full movement/turning, friendly targets, persistent cable/save-load, Nova/HP/power charging, paralysis expiry, immediate cleanup, invalid buildings, original research ownership and deferred commands. A two-Electro test checks pending grid-demand accounting in both entity orders and across saves; browser checks exercise targeting and Shift queueing. Airstrike integration covers complete flights, separate charging, cancellation, deferred/Shift commands, execution-time range validation, save/load, old-order migration and its HUD meter; browser checks exercise its button and Shift targeting. Mine integration covers the full four-cell sequence, skipped cells, payment/refunds, death, command deferral, fast triggering, overwritten ground slots, revealed cells, harmless building removal, radar/save-load and mixed-trap ordering. Transport coverage includes waiting passengers returning fire, reciprocal cancellation, loading after movement, deferred transport commands, selected cargo and saved passenger coordinates. The existing simulation, AI, formats and regression suites also pass (330 tests total across seven files).

`tests/beam-costs.test.mjs` covers the complete Beam approach, aiming, charge/cooldown, allocation failure, cancellation, original research owner, deferred commands, automatic continuation and save/load. It also covers immediate costs, saturation history, map borders, all cloud fade types, tree transitions and saved cost validation. Browser checks exercise the Beam button, friendly-target acceptance and Shift queueing.

The Beam/cost follow-up adds **6,737 native comparisons**, including 3,875 complete-journey frames, 320 interrupted-command/route combinations, 128 action cases, 36 approach decisions, 16 command gates, 2,340 incremental cost events and 22 cloud fade states/removals. It can run independently with `--beam-costs-only`. Journey comparisons normalize the inactive curve byte after movement ends, as the earlier Energy Steal/Airstrike fixtures do; active movement, reserved/occupied cells, both facings, energy, cooldown and RNG are compared every tick.

The optional differential runner needs Linux x86 with 32-bit GCC/libc support and the recovered gameplay executable:

```sh
node tools/verify-movement-native.mjs /path/to/Outlive.exe
```

It verifies the executable hash, compiles an authored probe in a temporary directory, maps the PE sections, supplies synthetic state and invokes the original routines directly. It never invokes the game entry point. Temporary probe files are removed afterwards.

The current fixture suite passes **11,743 native/JavaScript comparisons**:

- 1,152 Airstrike decisions across outbound/return states, actual/reserved cells, movement checkpoints, path interruption and bomb counts.
- 192 Airstrike command gates covering charge, distance, holograms, partial strikes and original-owner research.
- 48 Airstrike charge comparisons and 32 cancellation comparisons for maintenance, paralysis, partial salvos and full/partial charge.
- 32 actual Airstrike bomb spawns comparing every initial pixel, destination, cell, facing, damage and RNG.
- 24 complete Airstrike flights comparing each tick through the return transition, including charge, movement checkpoints, dropped bombs, coordinates, active curve state and paralysis. The native inactive curve byte is normalized to zero because the port clears that unused field when stationary. The effect pool is exhausted for flight replays; actual spawning is compared separately.
- 576 complete movement sequences, comparing every intermediate pixel, facing, curve state and occupied/reserved cell across eight unit types: clear terrain, walls, occupants, mines, waiting, redirection, Stop, cargo, Nitro, speed research, paralysis at movement start/turns/curves and dominated units with asymmetric research ownership.
- 568 Energy Steal comparisons: 56 footprint/attachment decisions; 30 quadrant-facing and actual cable spawns, including pixels, both part animations, demand and RNG; 212 charge comparisons covering Nova, research owner, HP quarters, grid rounding/overflow and the 250-energy cap; six cancellation cases; 240 command gates; and 24 full journeys comparing every tick through arrival, turning and attachment, including paralysis. Decision-only attached fixtures use a placeholder effect and exclude its visual fields. Full journeys normalize the inactive completed-curve byte, as with Airstrike. The native probe supplies an available effect slot; allocation exhaustion remains unimplemented in the browser.

- 800 search, flee, line, waypoint, Explore and area-mode 2/3/4/5/6 comparisons on ground and air, using 32×32, 64×48, 128×128 and 256×256 maps. Results include budgets, complete distance/first-step grids, waypoints, reachable quads and RNG where applicable.
- 64 depot comparisons (modes 0/1), including stocks, construction, demolition, paralysis, ownership and absent depots.
- 160 static-direction replays for overlap, removal, terrain and borders.
- 160 placement comparisons for clockwise rings, occupants, reservations and map edges.
- 240 Harass phase comparisons for entry, timers, shots, acquisition and interruption.
- 1,080 route-list start/advance comparisons, including reflection, wrapping, shrinking lists and stale generations.
- 32 interrupted pickup sequences, comparing every ascent tick and the zero-altitude transition.
- 420 pickup/boarding decisions across rendezvous positions, map edges, reciprocal commands, capacity, research ownership and transition states.
- 240 unload decisions across selected/empty cargo, dock occupancy/reservations, terrain, map edges and original-owner research.
- 60 transport cancellations across matching/unmatched partners, movement reservations and loading phases.
- 32 loading/unloading action sequences through completion, comparing every descent/ascent tick, cargo slots/weight, command flags, passenger removal/restoration, cells and pixels. These synthetic fixtures disable sound and exhaust the effect pool to avoid platform calls; they do not compare visual/audio side effects.
- 72 help-order comparisons for stationary/moving acquisition, armed/unarmed targets and escort leash.
- 192 turning sequences, comparing every frame, including exact half turns, retained counters, overflow and Nitro.
- 128 facility entrance comparisons across terrain, reservations, layers, arrival and unavailable facilities.
- 256 attack/escort decisions across footprints, actual/reserved cells, range, dead targets and towers.
- 24 stationary dispatcher comparisons for acquisition, blocked waiting, combat status and aiming RNG.
- 360 help-origin cleanup comparisons across arrival, distance, orders and actual/reserved cells.
- 64 Scatter decisions across arrival, adjacent occupied/rough destinations and movement states on ground and air.
- 350 construction-placement decisions covering all building footprints, an invalid nonbuilding type, mines, terrain, actual occupancy/reservations, arrival, site joining and self-blockage.
- 168 Builder assistance, repair and demolition decisions across approach/working phases, work cells and invalid targets.
- 96 Gatherer loading, depot-search and unloading decisions, including vanished sources/depots and work-cell changes.
- 64 resource searches for scrap priority, distance ties, faction, ownership, construction and paralysis.
- 640 complete Gatherer/Marauder docking sequences, comparing every turn tick, facing, phase transition and dock bit.
- 192 complete Builder docking sequences for repair, construction and demolition across all facings and quadrants.
- 240 mine placement decisions across all four cells, existing mines/Freeze Devices, occupants/reservations, terrain, construction exclusions, paralysis and mine limits.
- 40 mine work sequences comparing every slow tick, payment, completion, movement, paralysis and current/original-owner research. The effect pool is exhausted; visual/audio spawning is not compared.
- 56 mine cleanup comparisons for progress, current-owner research, refunds and death.
- 48 Freeze Device decisions across phases, mine limits, actual/reserved cells and paralysis.
- 256 Freeze Device sequences comparing every fast/slow tick of turning, payment, opening/working/closing animations and current-owner research through the final hold marker before deployment.
- 48 original mine/device spawns comparing cell bits, reveal clearing, radar initialization, blink timer and RNG across both types, owners, research and seeds.
- 270 Freeze Device triggers across actual occupancy, allies, neutrals, buildings, aircraft, movement phases, revealed cells and civilian immunity. Effect allocation is exhausted for these trigger fixtures, so spawned visuals/audio are not compared.
- 336 Land Mine triggers across occupancy, movement, revelation, radar research, owners, buildings, aircraft, civilian immunity and armour-adjusted damage. Effect allocation is exhausted; spawned visuals/audio are covered by source-backed integration tests.
- 20 fading-sight sequences comparing every slow tick, radius reduction and final removal.
- 50 paralysis-counter sequences across ten mobile types, expiry, zero and 16-bit limits.
- 120 paralysed Freeze Device sequences compared with full simulation ticks across every phase, three facings, counter replacement, cooldowns, turning, animation, payment and work.
- 24 Freeze Device cleanup comparisons for every phase, work progress, refunds, death and part visibility.
- 780 Builder cleanup comparisons across all human building types, approach/working states, shared counts, prepayment, owners, dead targets and full-health sites. The synthetic observer player avoids the local refund message; UI/audio effects are not compared.
- 81 construction work sequences comparing every tick’s HP, fixed-point progress and credit accounting, including prior combat damage.
- 81 repair sequences for shared fractions, cumulative prices and insufficient funds.
- 123 Builder/autonomous robot demolition sequences for shared fractions and refunds.
- 512 aiming comparisons for return value, hull/turret facing, impact point and RNG.
- 140 projectile trajectories, comparing every tick through impact.

The spawn comparisons corrected an earlier fixture error: Freeze Devices also set cell bit `0x20000000` in `0x4d53d0`. Earlier synthetic mine fixtures omitted that bit. Both the port and fixture encoder now include it, so MOVE curves stop at a device cell centre before the device can trigger. Re-extract assets to include the effect-delay byte from INFOTIPO.

A separate stress fixture verifies an original failure: an unbounded weighted search on a 256×256 map leaves open nodes with no nonempty buckets and loops indefinitely. The probe diagnoses it with an alarm rather than counting it as a successful parity comparison. The port retains its exhausted-node allocation guard; this is an explicit remaining deviation.
Browser smoke checks cover loading, selection, movement, F10 point/mode editing and reverse orders, cargo-icon commands, ground-targeted Unload, Land Mine and Freeze Device commands, Shift queueing, transformation frames, save/load and console errors. An isolated server can use another port:

```sh
PORT=40437 npm start
BASE_URL=http://127.0.0.1:40437 PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node tools/browser-check.mjs
```

## Integration with main, 2026-10-16

Merged pushed main through `1bd7969`; the other session’s working tree and unpublished
commits were left untouched. Overlapping behavior was resolved from the executable:

- `0x4d1870` calls `0x4fc800`, `0x4fc660` or `0x4fcd60` before writing coordinates.
  Main’s free spawn placement was correct. This corrects this branch’s earlier claim
  of direct occupied-exit placement for production, purchases and copies.
- `0x40d140` sets flag `0x4000` for Escort (`0x12`) and Patrol (`0x13`). Helpers
  retain those eligible states; `0x406aa0` also allows pathStatus 4 to answer an
  armed attacker regardless of its interrupted order. Raw pathStatus remains the
  source of movement/combat state, rather than an inference from the preview path.
- The full incremental directional masks supersede main’s derived `solid()` and
  `staleAir` approximation. Old saves migrate their residue to the directional masks.
- Repair visitors use the six native slots and removed-unit lifecycle. Main’s
  facility-death release and watcher exclusion are retained through that lifecycle;
  stale legacy admission markers only migrate when their repair order and facility
  still exist. AI removal and controller-transfer events use the updated lifecycle.
- Main’s tower cooldown scaling, automatic ability selectors/state restrictions,
  sonic waves, diplomacy, reconnaissance, rendering and interface fixes are retained.
  Targeted automatic abilities now inspect native pathStatus and Harass phases.
- Transport load/unload sounds are preserved. The duplicate legacy Unload click
  handler was removed. A multi-passenger regression caught movement depending on a
  nonempty preview path after an unload action; MOVE now starts from the stored
  destination, as the native dispatcher does. Cargo order and Twister upgrade
  behavior are tested without assuming which simultaneous passenger arrives first.

Validation: 318 tests; browser movement, routes, transport, traps, Airstrike,
Energy Steal and save/load checks with no console errors; original routine
comparisons as detailed above. Regenerated local assets include the new chimney
metadata; generated game assets remain excluded from Git.

## Limits of the evidence

These comparisons establish agreement for the exercised routines and fixtures, not complete match-level equivalence. In particular:

- The original allocator failure described above is not reproduced in the browser. The port drops an allocation on exhaustion.
- The complete `0x40b1a0` special-order dispatch and all ability/combat states are not yet verified end to end. Direct two-endpoint and route-list Move/Patrol/Harass, route retreat, and the route-editor panel/endpoint-click UI are implemented. Other special-order handlers still need a complete dispatch audit.
- Teleport, bomb planting, damage reactions, facility repair arithmetic and some scheduler transitions have source-backed integration tests, but not whole-state-machine native execution coverage. Transport decisions, cancellation and stationary action sequences have native comparisons; combined multi-unit movement/combat transport replays remain open. The dispatcher preserves all four return values; several special-order handlers still adapt older boolean/action code. Construction placement, Builder docking, work arithmetic and worker cleanup now have direct native comparisons; complete worker lifecycle comparisons, all construction-completion side effects, ownership transitions and some ability transitions remain open. Mine placement decisions, work and cleanup now have native coverage. Freeze Device decisions, predeployment sequences and cleanup have native comparisons; deployment has source-backed integration tests. Full trap animation/rendering, effect allocation failure, consumption statistics, the complete placement UI and combined multi-worker minefield replays remain open. Freeze Device trigger and fading-vision state changes now have native comparisons; camouflage transitions and full visibility-grid side effects remain open. Paralysis counters and their mobile movement/transformation gates have native comparisons. Building grid reconnection, ability charging/draining during paralysis and save migration have source-backed integration tests; whole-scheduler and building power/ability replays remain open. Land Mine trigger state and nonlethal occupant damage now have native comparisons; lethal impacts and their wider statistics/death lifecycle still need complete native coverage.
- Energy Steal movement, facing, attachment, charge and cleanup now have direct native comparisons. Its per-building grid-update ordering and saved cable restoration have source-backed integration tests. Full power-network scheduling, controller-transfer lifecycle, effect allocation failure and allied-alarm UI execution remain outside the native fixture coverage.
- Incinerator Beam's command, decision, action, complete approach and automatic continuation queues now have native comparisons. The 4094-slot effect guard counts the port's represented live units/effects; the original shared allocator's delayed reclamation and reference-held dead entities are not implemented globally. Allocation-failure action behavior is directly verified, but whole-game pool exhaustion timing is not certified. Automatic selector logic is source-backed with integration coverage; mixed-battle automatic casting remains outside the complete replay fixtures.
- Cost arrays now persist exactly, including saturation history, and fading clouds remain in simulation until the native animation hold check removes them. Older version-2 saves without costs reconstruct once from surviving hazards; they cannot recover unrecorded saturation history or cloud fades discarded by older saves. Whole-effect-list scheduling (interleaving projectile impacts, clouds and other effects) is still not a native replay of the entire match.
- Command deferral is implemented for generic, transport, Land Mine and Freeze Device orders. Airstrike, Energy Steal and Incinerator Beam also use execution-time validation for deferred commands. Several other direct ability APIs still bypass that queue. Controller-transfer limits, neutral domination, and all ability research-owner gates have not been fully ported.
- Route markers and controls use original extracted assets. Connecting lines use the existing Canvas renderer, not the original software renderer’s three-pixel RGB565 blending routine.
- Ordinary flight state `0x81` uses the recovered flight primitive. Other projectile state machines and their impact/effect timing retain existing implementations; the trajectory comparisons do not certify those states.
- The RNG formula is exact for the tested integer seeds. Whole-game RNG call ordering still depends on unverified scheduling, effects and other systems. Old version-2 saves remain loadable but cannot reproduce their former mulberry32 sequence; old in-flight projectiles without integer line state retain the legacy flight path.

Old version-2 Airstrike orders did not save their departure cell or charge; loading one stops that unsupported order instead of inventing a return destination. New Airstrike orders and charge survive saves. Airstrike cheat-rate multipliers and complete impact/effect scheduling are not covered by the flight comparisons.

Full 1:1 movement/combat parity remains an open objective. This audit deliberately distinguishes direct native comparisons from source-backed integration changes and behavior still awaiting verification.
