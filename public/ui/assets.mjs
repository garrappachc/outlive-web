// Asset loading: cached images, JSON and the unit/building atlases.
import { game } from './state.mjs';

const images = new Map();

export function loadImage(url) {
  if (images.has(url)) return images.get(url);
  const im = new Image();
  im.src = url;
  images.set(url, im);
  return im;
}
export async function readyImage(url) {
  const im = loadImage(url);
  if (!im.complete) await im.decode();
  return im;
}
export async function getJSON(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.json();
}
// Atlases (tools/unit-images.mjs): units = 9 facings × animation frames with a
// separate shadow sheet; buildings = 10 stages plus an animated-overlay sheet.
export function atlas(type, color = 4, suffix = '') {
  const info = game.manifest.unitImages[type];
  if (!info) return null;
  return loadImage(
    `/assets/units/${type}-${info.colors > 1 ? color % info.colors : 0}${suffix}.png`,
  );
}
export const teamColor = owner =>
  game.manifest.teamColors[(game.sim.players[owner]?.color ?? 8) % game.manifest.teamColors.length] || '#ccc';
