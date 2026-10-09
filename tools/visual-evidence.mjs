// Offline contact sheets of original decoded graphics; no artwork is synthesized.
import fs from 'node:fs/promises';
import { parseSprites } from './archive.mjs';
import { parseUnitMetadata } from './metadata.mjs';
import { parseSubpalettes, composeUnit } from './unit-images.mjs';
import { encodePNG } from './png.mjs';
const raw = n => fs.readFile(`public/assets/raw/${n}.bin`);
const graphics = parseSprites(await raw('GRAPH_SPR')),
  units = parseUnitMetadata(await raw('INFOTIPO')),
  palettes = parseSubpalettes(await raw('SUBPALETA'));
await fs.mkdir('artifacts/visual', { recursive: true });
function sheet(images, columns, cellWidth, cellHeight) {
  const width = columns * cellWidth,
    height = Math.ceil(images.length / columns) * cellHeight,
    rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) rgba.set([40, 48, 43, 255], i * 4);
  images.forEach((im, i) => {
    if (!im) return;
    const ox = (i % columns) * cellWidth,
      oy = Math.floor(i / columns) * cellHeight;
    for (let y = 0; y < im.height; y++)
      for (let x = 0; x < im.width; x++) {
        const s = (y * im.width + x) * 4;
        if (im.rgba[s + 3]) rgba.set(im.rgba.subarray(s, s + 4), ((oy + y) * width + ox + x) * 4);
      }
  });
  return encodePNG(width, height, rgba);
}
for (const id of [12, 13, 36, 47]) {
  const unit = units.find(u => u.id === id),
    images = unit.construction.map((frame, state) =>
      composeUnit(unit, graphics, palettes, 4, 0, { state, shadows: false, overlays: false }),
    );
  await fs.writeFile(`artifacts/visual/building-${id}-states.png`, sheet(images, 5, 288, 192));
  const healthy = composeUnit(unit, graphics, palettes, 4);
  await fs.writeFile(
    `artifacts/visual/building-${id}-healthy.png`,
    encodePNG(healthy.width, healthy.height, healthy.rgba),
  );
}
for (const id of [0, 1, 6, 7, 9, 25, 26, 33]) {
  const unit = units.find(u => u.id === id),
    images = Array.from({ length: 16 }, (_, i) => composeUnit(unit, graphics, palettes, 4, i));
  await fs.writeFile(`artifacts/visual/unit-${id}-directions.png`, sheet(images, 8, 128, 112));
}
