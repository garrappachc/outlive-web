// Native constant-colour sprite blending, 0x531020 / 0x535d10.
// Sprite bytes are eight opacity levels, not palette indices (index >> 5).
export function blend565(background, color, level) {
  const eighth = n => (n >>> 3) & 0x18e3,
    quarter = n => (n >>> 2) & 0x39e7,
    half = n => (n >>> 1) & 0x7bef;
  switch (level) {
    case 0: return background + eighth(color) - eighth(background);
    case 1: return background + quarter(color) - quarter(background);
    case 2: return half(background) + eighth(background) + quarter(color) + eighth(color);
    case 3: return half(background) + half(color);
    case 4: return quarter(background) + eighth(background) + half(color) + eighth(color);
    case 5: return quarter(background) + color - quarter(color);
    case 6: return eighth(background) + color - eighth(color);
    default: return color;
  }
}

const masks = new WeakMap();
// Derived sprite sheets are built once and composited on the GPU: reading the main canvas back
// per sprite (getImageData) stalls the pipeline and drops the frame rate to a few fps.
// ponytail: GPU blending skips the 565 truncation of blend565 / paletteBlend565 (≤1 LSB off).
const derived = new WeakMap();
function derive(image, key, paint) {
  let byKey = derived.get(image);
  if (!byKey) derived.set(image, (byKey = new Map()));
  let canvas = byKey.get(key);
  if (!canvas) {
    const w = image.naturalWidth, h = image.naturalHeight, src = document.createElement('canvas');
    src.width = w; src.height = h;
    const sg = src.getContext('2d', { willReadFrequently: true });
    sg.drawImage(image, 0, 0);
    const pixels = sg.getImageData(0, 0, w, h), d = pixels.data;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3]) paint(d, i); else d[i] = d[i + 1] = d[i + 2] = 0;
    canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    canvas.getContext('2d').putImageData(pixels, 0, 0);
    byKey.set(key, canvas);
  }
  return canvas;
}

// blend565 level n is source-over with alpha (n + 1) / 8.
export function drawTintedSprite(ctx, image, sx, sy, w, h, color) {
  const r = Math.round((color >> 11 & 31) * 255 / 31), g = Math.round((color >> 5 & 63) * 255 / 63),
    b = Math.round((color & 31) * 255 / 31),
    sheet = derive(image, `tint${color}`, (d, i) => {
      d[i + 3] = ((d[i] >> 5) + 1) * 32 - 1;
      d[i] = r; d[i + 1] = g; d[i + 2] = b;
    });
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(sheet, sx, sy, w, h, 0, 0, w, h);
  ctx.restore();
}

// 0x5344d0: the palette has already scaled the foreground by (8-level)/8.
export function paletteBlend565(background, foreground, level) {
  return foreground + blend565(background, 0, 7 - level);
}
// fg + bg * level / 8: darken behind a black silhouette, then add the pre-scaled sprite.
export function drawTranslucentSprite(ctx, image, sx, sy, w, h, level) {
  const silhouette = derive(image, 'silhouette', (d, i) => {
    d[i] = d[i + 1] = d[i + 2] = 0; d[i + 3] = 255;
  });
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = (8 - level) / 8;
  ctx.drawImage(silhouette, sx, sy, w, h, 0, 0, w, h);
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = 1;
  ctx.drawImage(image, sx, sy, w, h, 0, 0, w, h);
  ctx.restore();
}

// Clouds animate sprite frames and transparency independently (0x4d8390).
export function cloudTransparency(type, age, fading = false) {
  const start = type.animStart[fading ? 2 : 1];
  let length = 0;
  while ((type.animFrames[start + length] ?? 0xff) < 0xfd) length++;
  return type.animFrames[start + Math.min(Math.max(0, age), Math.max(0, length - 1))];
}

// Refraction blit 0x535f20 (render modes 3 / 4, part 0): each sprite byte picks one of 49
// offsets in a 7×7 spiral (0x563bf0 / 0x563cb4); the pixel shows the screen that far away.
const SHIFT_X = [0, 0, 1, 1, 1, 0, -1, -1, -1, 0, 1, 2, 2, 2, 2, 2, 1, 0, -1, -2, -2, -2, -2, -2, -1,
    0, 1, 2, 3, 3, 3, 3, 3, 3, 3, 2, 1, 0, -1, -2, -3, -3, -3, -3, -3, -3, -3, -2, -1],
  SHIFT_Y = [0, -1, -1, 0, 1, 1, 1, 0, -1, -2, -2, -2, -1, 0, 1, 2, 2, 2, 2, 2, 1, 0, -1, -2, -2,
    -3, -3, -3, -3, -2, -1, 0, 1, 2, 3, 3, 3, 3, 3, 3, 3, 2, 1, 0, -1, -2, -3, -3, -3];
export function drawDisplacedSprite(ctx, image, sx, sy, w, h) {
  let mask = masks.get(image);
  if (!mask) {
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    const g = canvas.getContext('2d', { willReadFrequently: true });
    g.drawImage(image, 0, 0);
    mask = g.getImageData(0, 0, canvas.width, canvas.height);
    masks.set(image, mask);
  }
  const matrix = ctx.getTransform(), inverse = matrix.inverse(),
    a = matrix.transformPoint({ x: 0, y: 0 }), b = matrix.transformPoint({ x: w, y: h }),
    W = ctx.canvas.width, H = ctx.canvas.height,
    left = Math.max(0, Math.floor(Math.min(a.x, b.x))),
    top = Math.max(0, Math.floor(Math.min(a.y, b.y))),
    right = Math.min(W, Math.ceil(Math.max(a.x, b.x))),
    bottom = Math.min(H, Math.ceil(Math.max(a.y, b.y)));
  if (right <= left || bottom <= top) return;
  // The source may lie up to three sprite pixels outside the drawn box, clamped to the screen.
  const pad = Math.ceil(3 * Math.max(Math.abs(matrix.a), Math.abs(matrix.d))),
    l0 = Math.max(0, left - pad), t0 = Math.max(0, top - pad),
    src = ctx.getImageData(l0, t0, Math.min(W, right + pad) - l0, Math.min(H, bottom + pad) - t0),
    out = ctx.getImageData(left, top, right - left, bottom - top);
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
    const mx = Math.floor(inverse.a * (x + 0.5) + inverse.c * (y + 0.5) + inverse.e),
      my = Math.floor(inverse.b * (x + 0.5) + inverse.d * (y + 0.5) + inverse.f);
    if (mx < 0 || my < 0 || mx >= w || my >= h) continue;
    const m = ((sy + my) * mask.width + sx + mx) * 4;
    if (!mask.data[m + 3]) continue;
    const k = mask.data[m] % 49,
      px = Math.min(src.width - 1, Math.max(0, Math.round(x + SHIFT_X[k] * matrix.a) - l0)),
      py = Math.min(src.height - 1, Math.max(0, Math.round(y + SHIFT_Y[k] * matrix.d) - t0)),
      i = ((y - top) * out.width + x - left) * 4, j = (py * src.width + px) * 4;
    out.data[i] = src.data[j];
    out.data[i + 1] = src.data[j + 1];
    out.data[i + 2] = src.data[j + 2];
  }
  ctx.putImageData(out, left, top);
}
