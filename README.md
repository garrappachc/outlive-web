# Outlive for the browser — reconstruction in progress

A local browser reconstruction of the 2001 game, using assets extracted from your installed copy. **This is a playable development milestone, not a complete or behaviorally equivalent port.** See [the fidelity checklist](docs/STATUS.md) before treating any mechanic as original.

## Run

Requires Node.js 22 or newer; the game and extractor have no npm dependencies.

```sh
npm run extract -- "/path/to/Outlive"
npm start
```

Open <http://127.0.0.1:3030>. Extraction is already complete in this workspace; you can start with `npm start`. The server binds only to loopback. Set `PORT` to change the port.

The extractor reads the installation without modifying it, writes generated assets under `public/assets`, and retains every archive section and original map/video. Generated assets are ignored by Git. Do not publish the extracted game assets as part of the source repository.

## Docker

CI pushes `ghcr.io/garrappachc/outlive-web` (nginx, game code only) on every push to `main`. The extracted assets are never in the image; mount them:

```sh
docker run -d --restart unless-stopped -p 8080:80 \
  -v /path/to/public/assets:/usr/share/nginx/html/assets:ro \
  ghcr.io/garrappachc/outlive-web
```

Serve it at a domain root: asset URLs are absolute (`/assets/...`).

## Umami analytics

To enable analytics, copy `.env.example` to `.env` and set these values:

- `UMAMI_SCRIPT_URL` is the URL of your Umami tracking script.
- `UMAMI_WEBSITE_ID` is the website ID from Umami.
- `UMAMI_DOMAINS` is an optional comma-separated list of domains to track.

`npm start` loads the project’s `.env` at startup. For Docker, add `--env-file .env` to the
`docker run` command. Restart the local server or recreate the container to apply edits
to the file. If either required value is missing or empty, the page omits the analytics tag.

## Playing this milestone

The game opens on a welcome screen built on the original Player ID screen: the reconstruction's status where the profiles were listed, and the computer difficulty in its box (profiles themselves aren't kept); Ok, or Main Menu → Change Player to return, leads on. Single Player → Custom Map lists the 39 installed maps as the original does; Ok opens Game Configuration, where each team is Computer or Closed and taking your name in another team's box moves you there. Races can be chosen but are not yet applied to battles. Starting units, positions, terrain, and credits come from that map. The map's events (triggers) run as in the original for Map defaults — objectives (shown with nothing selected), notices, the scoreboard, boxes and flags, heroes — and Conquest, Free for all and Deathmatch use the original's built-in events; campaign-only actions and maps' own sounds are not supported (see [GAPS.md](docs/GAPS.md)). “Explore map” (top right of Game Configuration) lets you inspect the recovered terrain and objects without a running simulation.

Campaigns are deferred. Core rules come from the decompiled game ([MECHANICS.md](docs/MECHANICS.md)): 15 simulation ticks/s with a 5 Hz economy tick, original movement speeds, ranges, firing delays, damage/armor, construction and production times, power grids, mining/refining rates and unit upkeep. Terrain passability and the core pathfinding routines follow the original code; the [movement audit](docs/MOVEMENT-AUDIT.md) records direct comparisons and remaining gaps. Buildings are paid in full when construction starts: a human Builder must stay on site, while a robot Morpher turns into the building, which then completes itself. Human power travels through connected buildings; robot power is wireless. Unpowered buildings work at 25%.

The battle screen uses the original interface graphics and button layout (HOT/SIMBOLO/FONT sections). Pause, save, music and leaving the battle are in the original **Menu** tab above the console.

- Click a unit, or drag to select several. Shift adds to the selection.
- Right-click to move or attack; a squad gathers around the clicked cell, Alt+right-click keeps its formation. Right-click an extractor/scraps with a Gatherer/Marauder to collect ore; a damaged allied building with a Builder/Morpher to repair.
- Select a Builder/Morpher to place buildings; select a Headquarters/Control Center/factory to queue units. Mining buildings must be placed on a mine. Robot construction consumes the Morpher.
- Stop suspends construction; right-click the unfinished building with a compatible Builder/Morpher to resume it without paying again.
- M: move; A: attack-move; S: stop; H: hold; P: patrol; R: repair. Escape cancels placement or selection.
- Arrow keys or middle-drag pan. Home returns to your starting base. Click the minimap to navigate.
- Ctrl+1–9 assigns control groups; 1–9 recalls them. Space pauses.
- Menu → Save adds a saved game in this browser (IndexedDB), named after the map and game clock; Menu → Load and Single Player → Load list them newest first, with Delete. The single save of earlier builds moves into the list on first start; saves with guessed timings are still rejected. Typed save names and original `.SAV` files are not supported.
- The music button enables an extracted original track. Weapons, impacts and explosions play their original positional sounds; units answer with their original voices.
- Research at a Research Lab / Tech Center (category buttons, Auto-Research); combat units and upgrades need research as in the original. Intelligence centres run spy missions; the Market buys and sells vehicles.
- Ability buttons appear once researched (Nitro, Invulnerability, Stealth, Domination, Time Bomb, Land Mine, Teleport, Camouflage, Nova, …). Transporters and Twisters load and unload units.
- F10 edits paths A–L (up to 99 steps): click the map to add points and use the original panel buttons to remove points or change the path mode. Leave the editor, then order units onto the first or last marker to follow it forward or backward. Paths also work as rally and retreat destinations.
- F9–F12 switch the console between Information, Paths, Messages and Diplomacy. Options (computer difficulty, also on the welcome screen, game speed, scroll speed, volumes) are at the top right of the menu and in the battle Menu.

Desktop mouse and keyboard are the primary supported controls.

## Verification

```sh
npm test
npm run format   # Prettier via npx; no installed dependencies
```

Tests check every sprite, all maps and terrain indices, unit identities, composition, malformed inputs, pathfinding, construction, Morpher consumption, production/refunds, resource delivery, ground/air combat, weapon gates/delays, fog, save restoration/migration, and simulation consistency across display frame rates. They verify this implementation and the recovered formats; they do not establish gameplay equivalence with the original.

Optional read-only native evidence check (requires the recovered executable, not the installation's setup loader): `node tools/verify-combat-native.mjs /path/to/Outlive.exe`.

For direct movement/combat comparisons against original routines, run `node tools/verify-movement-native.mjs /path/to/Outlive.exe` (Linux x86, GCC with 32-bit support). See [the movement audit](docs/MOVEMENT-AUDIT.md) for covered routines, results and remaining fidelity gaps.

For complete native dispatcher ticks in small movement and mixed ground/air combat scenarios, run `node tools/verify-ticks-native.mjs --exe /path/to/Outlive.exe`. The [native tick probe guide](docs/NATIVE-TICK-PROBE.md) covers custom fixtures, single-tick tests, longer comparisons, diagnostics, and current limitations.

For browser QA, use an existing Playwright installation:

```sh
PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs node tools/browser-check.mjs
```

Browser verification covers loading, selection, movement, route editing/reverse orders, save/load, pause, weapon/reference details and a second terrain set. Screenshots are generated in `artifacts/`.

## Project layout

- `tools/`: extraction from the installed game (archive, sprites, palettes, units, maps, terrain, interface, audio), the local HTTP server, browser QA and the Ghidra export scripts (`tools/ghidra/`).
- `public/simulation.mjs`: the skirmish simulation core (entities, 15 Hz / 5 Hz loop). Each concern lives in `public/sim/`: `rules`, `pathfinding`, `movement`, `combat`, `weapons`, `projectiles`, `power`, `economy`, `research`, `market`, `intelligence`, `abilities`, `transport`, `orders`, `ai`, `save`.
- `public/app.mjs`: browser entry point (menus, battle start/stop, frame loop). The client lives in `public/ui/`: `state` (shared game state), `assets`, `view` (camera, rendering, minimap), `sprites`, `animation`, `input`, `panel`, `feedback`, `reference`, `audio`, `settings`. `public/hud.mjs` draws the original in-game interface.
- `public/assets/manifest.json`: source hash, section offsets and hashes, asset indexes.
- `docs/MECHANICS.md`: game rules recovered from the executable, with addresses.
- `docs/FORMATS.md`: recovered binary layouts and evidence.
- `docs/STATUS.md`: original request coverage and remaining work.

The investigation uses the [REA skill](https://github.com/morluto/rea/blob/main/skill-src/reverse-engineer-anything/SKILL.md), direct binary inspection and REA/Ghidra decompilation. No game executable is served to or executed by the browser.
