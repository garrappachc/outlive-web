// Shared mutable state of the browser client. Modules read and write it through `game`.
export const $ = id => document.getElementById(id);

export const game = {
  // Loaded once at startup.
  manifest: null,
  types: null,
  help: null,
  rangeMask: null,
  move: null,
  hud: null,
  // Current battle.
  map: null,
  sim: null,
  exploring: false,
  terrainImage: null,
  minimapImage: null,
  fogCanvas: null,
  // Player interaction.
  selected: [],
  routeSlot: 0, // selected F10 path, A–L
  hovered: null, // entity under the pointer (gets a dimmed ellipse and bar)
  action: null, // order waiting for a map click, e.g. 'move'
  placement: null, // building being placed: { builder, type }
  hudMenu: null, // open build submenu: 'basic' | 'resource'
  groups: new Map(), // control groups 0–9
  keys: new Set(), // keys held down
  pointer: { x: 0, y: 0 },
  pointerOut: true, // pointer off the canvas (no cursor, no edge scrolling)
  messages: [], // HUD message lines: { text, at } (seconds)
  drag: null,
  // Viewport (CSS pixels) and camera (world pixels).
  width: 1,
  height: 1,
  camera: { x: 0, y: 0, zoom: 1 } // zoom: the 640×480 fit, set by resize(),
};
