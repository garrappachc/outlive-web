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
function compositeSprite(ctx, image, sx, sy, w, h, blend) {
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
    left = Math.max(0, Math.floor(Math.min(a.x, b.x))),
    top = Math.max(0, Math.floor(Math.min(a.y, b.y))),
    right = Math.min(ctx.canvas.width, Math.ceil(Math.max(a.x, b.x))),
    bottom = Math.min(ctx.canvas.height, Math.ceil(Math.max(a.y, b.y)));
  if (right <= left || bottom <= top) return;
  const pixels = ctx.getImageData(left, top, right - left, bottom - top), data = pixels.data;
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
    const mx = Math.floor(inverse.a * (x + 0.5) + inverse.c * (y + 0.5) + inverse.e),
      my = Math.floor(inverse.b * (x + 0.5) + inverse.d * (y + 0.5) + inverse.f);
    if (mx < 0 || my < 0 || mx >= w || my >= h) continue;
    const m = ((sy + my) * mask.width + sx + mx) * 4;
    if (!mask.data[m + 3]) continue;
    const i = ((y - top) * pixels.width + x - left) * 4,
      background = (data[i] >> 3) * 2048 + (data[i + 1] >> 2) * 32 + (data[i + 2] >> 3),
      blended = blend(background, mask.data, m);
    data[i] = Math.round((blended >> 11 & 31) * 255 / 31);
    data[i + 1] = Math.round((blended >> 5 & 63) * 255 / 63);
    data[i + 2] = Math.round((blended & 31) * 255 / 31);
  }
  ctx.putImageData(pixels, left, top);
}

export function drawTintedSprite(ctx, image, sx, sy, w, h, color) {
  compositeSprite(ctx, image, sx, sy, w, h, (background, data, i) =>
    blend565(background, color, data[i] >> 5));
}

// 0x5344d0: the palette has already scaled the foreground by (8-level)/8.
export function paletteBlend565(background, foreground, level) {
  return foreground + blend565(background, 0, 7 - level);
}
export function drawTranslucentSprite(ctx, image, sx, sy, w, h, level) {
  compositeSprite(ctx, image, sx, sy, w, h, (background, data, i) =>
    paletteBlend565(background, (data[i] >> 3) * 2048 + (data[i + 1] >> 2) * 32 + (data[i + 2] >> 3), level));
}

// Clouds animate sprite frames and transparency independently (0x4d8390).
export function cloudTransparency(type, age, fading = false) {
  const start = type.animStart[fading ? 2 : 1];
  let length = 0;
  while ((type.animFrames[start + length] ?? 0xff) < 0xfd) length++;
  return type.animFrames[start + Math.min(Math.max(0, age), Math.max(0, length - 1))];
}
