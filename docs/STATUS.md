# Fidelity checklist

The request is to preserve all game mechanics, assets and sounds. **That objective remains unfinished.** This workspace now contains a tested extractor and a playable browser skirmish milestone. A successful smoke test or matching asset count is not proof of a faithful port.

Current scope is skirmish: **campaign work is deferred at the user's request**.

The [movement/combat audit](MOVEMENT-AUDIT.md) records the latest original-code ports and 11,743 direct native comparisons. It also lists the remaining gaps; these checks do not establish whole-game parity.

## Recovered and implemented

| Subsystem | Evidence / implementation | Limits |
| --- | --- | --- |
| Archive | 114 section directory entries; each section copied and hashed | Decoding remains incomplete for many sections |
| Sprites | All 13,121 RLE records decode without writing outside their bounds | Some sprites use default/debug palettes until their owning object is known |
| Team colors | 60 SUBPALETA records; 322 composed object types | Palette variant timing, damage shading and special effects not implemented |
| Buildings/scenery | 6×8 column-major composition grids; tile stage 9 renders constructed buildings | Animated overlays, foundations, construction/damage states and exact anchors incomplete |
| Terrain | 2,373 forest and 1,584 urban 48×24 tiles | High terrain flag semantics other than horizontal mirror unresolved |
| Horizontal mirror | Editor.exe branch 0x42c75a; normal blitter 0x42d740, reversed 0x42d7a0 | Other flags are preserved, not interpreted |
| Installed maps | All 39 files; dimensions, terrain choice, player records, tiles, objects, spawns | Locations and events parsed and run (`public/sim/triggers.mjs`); presentation actions not shown |
| Unit metadata | 331 keyed records; names and numeric fields retained; base weapon fields checked against native instructions | HP/cost/armor meanings remain strongly inferred; no runtime validation |
| Base combat | Native target masks, two weapon slots, base damage/delay/range/sight fields; Fighter dual weapons; research gates for Chopper/Tempest/Avenger secondaries | Direct movement, order, aiming and ordinary-projectile comparisons are recorded in MOVEMENT-AUDIT.md; full combat/effect equivalence remains open |
| Text | Original help, strings, menu strings and editor strings exported | Original font renderer/control codes not reproduced |
| Audio | 489 sound + 3 menu entries wrapped as PCM WAV; seven music buffers retained and wrapped | Seven-track PCM settings inferred; gameplay event/voice associations unresolved |
| Videos | Original six PAF files preserved byte for byte | Decoder and playback not implemented |
| Browser | Canvas renderer, unit reference, 39-map selector, pan/zoom/minimap, selections, control groups, fullscreen | Original interface graphics are retained raw, but UI is a new implementation |
| Saves | Any number of browser saves (IndexedDB) with simulation state, both weapon counters and fixed-step remainder; in-game Save/Load pages scroll past five rows and confirm Delete with Yes/No; Single Player → Load Game (MENU_INFO 4) lists them with the 0x499bc0 description; the earlier localStorage slot migrates once | Names are generated (map + clock), not typed (HOT 185); no overwrite by name; browser confirm box instead of the native message box; no thumb drag in the in-game list; no original SAV interoperability |

## Recovered from the gameplay executable

See [MECHANICS.md](MECHANICS.md) for addresses and formulas. Now implemented from native code: 15 Hz simulation with a 5 Hz economy/state tick; MOVE-table movement timing; GUARD_MSK range and sight discs; firing delays in ticks; damage − armor (min 1) with maintenance scaling; upfront construction payment, last-worker refunds and demolition cancellation, paid reconstruction and fixed-point work/stalls; production time and power/HP efficiency; native power grids (incremental ids, links, splitting, HP-scaled supply); extractor/processor yield from mine richness, gatherer capacity/unload rates, refinery 40 ore per credit; unit upkeep; native sprite origins and shadows; terrain passability (water/cliff) and high ground (uphill −25%); native pathing (per-cell re-planning, waypoints, bucketed search with direction bias, path costs near fires and clouds, shared node budget) with native goal adjustment, native stepping along MOVE turn curves (turning on the move, cell reservation and occupant hand-over at cell edges); gatherers' native depot search; group-move offsets; work-cell approach for gathering, unloading, building and repair; fleeing from tree fires; aircraft takeoff; native draw lists; projectile flight, splash/cone impacts, impact and death effects; positional weapon/effect sounds and unit voices; the research tree with laboratory progress, Auto-Research, button gating and upgrade effects; the shared vehicle Market; espionage missions, viruses and their effects; ability energy with Nitro, Fast Repetition, Invulnerability, Stealth, Quad Damage, Amplifier, Domination, Time Bomb, Land Mines, Freeze Devices, Teleport, Camouflage and Nova; Transporter/Twister loading; Demolish, Self-Repair, Recycle Facility repair/recycling; Scatter, Retreat, Escort, Harass and Explore orders; the computer opponent's native planner and modules (difficulty select); per-type command panels from INFOTIPO with RESEARCH_BUTTON gating, toggles, hologram and mixed-selection rules; Advanced Options (retreat level and point, help range, automatic ability); Rally Point, Return Ore and the Builder's Demolish Buildings; gatherer and builder docking facings. Menu screens as HTML over the native art (0x495460: MENU_INFO frames over their backgrounds), controls placed and skinned from HOT_MENU/CONST_MENU, Tahoma sized to FONT_MENU's widths, and the animated menu pointer; loading screens from the PICT pictures and message plates (0x501580), with a download progress bar for the welcome screen (Player ID with the status text in place of the profile list, and the difficulty box), Main, Single Player, Custom Map (folder/map list with icons, scroll bar, Map Description) and Game Configuration (team race/player boxes, Game Type, Ok gating); closed teams and the player's slot reach the battle, races and game types do not yet. In battle the HUD follows the decoded interface code: the selection frame with per-type stat slots, icon palettes (greyed when disabled), native tooltips, the credits display with the maintenance and research budgets, the in-game menu panel with its pages and slide animation, fading message lines, Minimize Interface and the Advanced Options bars. Visual placement was checked against the original running under Wine on Duel.

## Still provisional

Animations tied to unimplemented systems (espionage, power-transmission events, paralysis) stay idle. F9 Information is the selection panel; Paths (F10) supports route points and modes, with renderer differences documented in the movement audit. Not yet native: the Help "?" mode and F1 shortcut list, the mission-objectives list (no selection), typed save names, the top-left status box, and the top communication panel's notices other than a completed research (and its Ctrl hotkeys).

## Not implemented

- Deferred: campaign selection, tutorials, briefings, story progression, scripted allies/enemies and mission victory conditions.
- Nuclear consequences.
- Full movement/combat equivalence (see the movement audit).
- All animation state transitions, full direction mappings, construction overlays, original HUD/hotspots/fonts, the Help "?" cursor and the menu cursor (MOUSE_ANIM_MENU), video playback and ability event sounds.
- Multiplayer, networking, replays, original saves and editor functionality.

## Evidence ledger

1. `public/assets/manifest.json` retains the SHA-256 of the installed `Outlive.dat` and each section's absolute offset, length and SHA-256. All decoding is against those bytes.
2. Read-only `objdump` of installed `Editor.exe`: archive graphics loader at 0x439b90; sprite descriptor relocation at 0x43a16f–0x43a191; palette conversion loop at 0x43a1b7; RLE decoder family at 0x43eaf0/0x43eb70/0x43ecd0; unit loader at 0x40fbc0. These are static findings, not observations of running gameplay.
3. REA/Ghidra 12.1.4 successfully decompiled Editor.exe 0x43b2b0. Evidence ID `ev_4684c87e407f7ca8dfc67ed78e4814d2da7f6cb544b37e8aa4b4b433b31d1378`; binary SHA-256 `fae7338f361391b2642dc463c98c5c7357ef466c2e3400ddb4af1fb27de1e63e`. This confirms the 20-byte descriptor stride, width/height fields, and dispatch to 8/16-bit sprite routines. It does not verify gameplay.
4. Static decompilation used REA with Ghidra 12.1.4 in read-only mode.
5. An earlier REA snapshot identifies the gameplay `Outlive.exe`, SHA-256 `facef6050d6eedb0b264c386a09202187e8e5008d9f29d31b3ee264b10fee984`. Its existence is a useful continuation lead, not proof of behavior in this port. The named installation's `Outlive.exe` is an Inno Setup loader; `OUTLIVE.BAK.EXE` is a protected gameplay executable. No license mechanism was modified.
6. Local headless-browser QA exercised actual menu loading, selecting a Builder, issuing movement, saving/loading, pause, reference browsing, and forest map exploration with no browser errors. Screenshots are in `artifacts/`.
7. Read-only gameplay binary disassembly confirms target classification at 0x405a65–0x405a82, mask tests at 0x405ac3/0x405adb, base range/sight loads at 0x403ed5/0x404192, firing delay assignment at 0x4da9ef–0x4da9f6, damage load at 0x4daa8a and weapon-enable dispatch at 0x40d000. `tools/verify-combat-native.mjs` checks the build hash, 12 instruction sites and the 52-type dispatch table. See FORMATS.md for offsets, research IDs and unresolved restrictions.
8. This continuation opened the recovered gameplay binary through REA, but its three requested pseudocode queries timed out during provider startup/analysis. Findings in item 7 come from direct static disassembly, not successful Ghidra pseudocode or observed gameplay. The REA skill's evidence-first workflow led to keeping the tick conversion and final combat formulas explicitly provisional. Session shutdown was requested, then the unresponsive workbench was interrupted; a process check confirmed no remaining workbench, REA server or headless Ghidra processes.

9. Continuation: a single headless Ghidra 12.1.4 pass (REA's engine, run directly because per-call REA CLI sessions re-analyse the binary and time out) decompiled all ~2,700 functions of `~/Outlive.exe`. Mechanics in MECHANICS.md come from that pseudocode plus objdump for float constants. The original was run from an isolated copy (`C:\\outlive-copy`, data symlinked read-only) in a Wine virtual desktop for visual comparison; the installation was not modified.

## Next fidelity work

1. Remaining special abilities, the menus' looping PAF animations (MENU00–02), applying the Game Configuration's races and game types, credits (CREDITS_INFO).
2. Resume campaigns only when requested.
