// Loading screens (0x501470 / 0x501580): a full-screen PICT picture with a message plate at
// (168, 419) of the 640×480 screen. The plates are pictures too, numbered alike in the MAIN,
// HUMAN and ROBOT sets (1 "Allocating memory..." … 22 "Synchronization failure!"); the startup
// INIT set has only "Loading...". Below the plate a bar shows the downloads finished so far.
import { $ } from './state.mjs';
import { watchProgress } from './assets.mjs';

export const PLATE = {
  loading: 1, // INIT
  unitInfo: 3,
  unitImages: 5,
  interfaceImages: 6,
  terrainImages: 14,
  map: 17,
  dataStructures: 18,
};
const SETS = {
  init: 'pict_init',
  main: 'pict_main_640',
  human: 'pict_human_640',
  robot: 'pict_robot_640',
};

// Shows `set`'s picture with plate `plate`; the bar restarts with each call.
export function showLoading(set, plate) {
  const name = SETS[set];
  $('loading-picture').src = `/assets/pictures/${name}-0.png`;
  $('loading-plate').src = `/assets/pictures/${name}-${plate}.png`;
  $('loading-bar').style.width = '0';
  $('loading').classList.remove('hidden');
  // ponytail: counts files, not bytes; a stage's bar can step back as it starts more downloads.
  watchProgress(
    ({ started, done }) => ($('loading-bar').style.width = `${(100 * done) / started}%`),
  );
}
export function hideLoading() {
  watchProgress(null);
  $('loading').classList.add('hidden');
}
