// Game rules recovered from Outlive.exe (addresses in docs/MECHANICS.md):
// clock, movement timing, unit classes and economy constants.
// Native clock: 120 Hz timer (0x52c2b0); default speed 2 → 8 timer units per
// simulation tick (table 0x55f788) = 15 ticks/s. Every 3rd tick also runs the
// slow update (0x401000): production, construction, economy, target scans.
export const TICKS_PER_SECOND = 15;
export const STEP_SECONDS = 1 / TICKS_PER_SECOND;
export const SLOW_EVERY = 3;
// MOVE section speed curves: ticks to cross one map cell for speed index 0–15.
export const MOVE_TICKS = [52, 48, 44, 40, 36, 32, 28, 24, 20, 16, 12, 8, 8, 8, 4, 4];
export const BUILDINGS = new Set([
  ...Array.from({ length: 13 }, (_, i) => 12 + i),
  ...Array.from({ length: 13 }, (_, i) => 36 + i),
]);
export const BUILDERS = new Set([0, 25]);
export const GATHERERS = new Set([1, 31]);
export const AIR = new Set([8, 9, 10, 11, 32, 33, 34, 35]);
export const FACTORIES = {
  12: [0, 1, 8, 50],
  13: [0, 1, 2, 3, 4, 5, 6, 7],
  14: [8, 9, 10],
  36: [25, 31, 32],
  // Native production validation (0x407860, order 8), also INFOTIPO HOT 117.
  37: [25, 26, 27, 28, 31, 32, 33],
  38: [29, 30, 34, 35],
};
export const BUILD_LIST = {
  0: [12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24],
  25: [36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48],
};
export const DEPOTS = new Set([12, 15, 36, 39]),
  EXTRACTORS = new Set([16, 40]),
  PROCESSORS = new Set([17, 41]),
  MINE = 255,
  SCRAPS = 256;
// Scenery created in state 0x46 or 0x57 (0x4d3ce0, by the type's byte 0x36d: 0/4 and 3): the
// pick (0x444090) skips it and damage (0x415270) leaves it alone. Rocks, Buildings, Joe's, the
// Warehouse, Houses, the Traffic Light, Clocks, Posts, Airplanes, the ICBM Platform, the Force
// Field and the Outlive Starships; the other scenery (0x47 / 0x48) can be hit and destroyed.
export const INERT_SCENERY = new Set([
  260, 261, 262, 263, 264, 294, 295, 296, 297, 298,
  ...Array.from({ length: 23 }, (_, i) => 305 + i),
  337, 340, 341, 342, 343, 345, 346,
]);
export const COLORS = [
  '#d5d5d5',
  '#ff6666',
  '#6496fa',
  '#66e3e8',
  '#7edf78',
  '#e0da60',
  '#cc76e1',
  '#ec9861',
];
export const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
// Native 0x435880: maintenance keeps 25% of a value and scales the rest.
export const maintained = (value, level) => {
  const base = Math.floor((value * 25) / 100);
  return base + Math.floor(((value - base) * level) / 100);
};
// Native 0x500260 table 0x55f070: building efficiency by HP quarter, floor 25%.
export const HP_EFFICIENCY = [64, 192, 192, 256, 256];
export const ORE_DIVISOR = [60, 90, 40],
  REFINE_DIVISOR = 40; // tables 0x55f79c / 0x55f7a0

// One per owner (player +0xdd22–0xdd2c, kept from creation to death by 0x4d2d60 / 0x403c50):
// checked when the Builder (0x4e3060) or Morpher (0x4e2730) arrives, STRING 388–393.
export const UNIQUE_BUILDINGS = new Map([
  [12, "Can't build more than one Headquarters"],
  [19, "Can't build more than one Research Lab"],
  [21, "Can't build more than one Intelligence Center"],
  [36, "Can't build more than one Control Center"],
  [44, "Can't build more than one Tech Center"],
  [46, "Can't build more than one Information Center"],
]);
