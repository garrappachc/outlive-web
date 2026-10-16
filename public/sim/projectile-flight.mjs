// 0x4f1b30 / 0x4f1c30. Pixel coordinates and line error are signed 16-bit;
// horizontal steps spend one speed unit, vertical/diagonal steps spend two.
const AXIS = [0, 6, 4, 6, 0, 2, 4, 2],
  DIAGONAL = [7, 7, 5, 5, 1, 1, 3, 3],
  DX = [0, 1, 1, 1, 0, -1, -1, -1],
  DY = [-1, -1, 0, 1, 1, 1, 0, -1],
  short = n => (n << 16) >> 16;

export function projectileLine(p) {
  const dx = p.gx - p.mx,
    dy = p.gy - p.my,
    x = Math.abs(dx),
    y = Math.abs(dy),
    octant = (dx > 0 ? 4 : 0) + (dy > 0 ? 2 : 0) + (y < x ? 1 : 0),
    minor = Math.min(x, y),
    major = Math.max(x, y);
  p.line = {
    axis: AXIS[octant],
    diagonal: DIAGONAL[octant],
    error: short(2 * minor - major),
    axisError: short(2 * minor),
    diagonalError: short(2 * (minor - major)),
  };
}

export function advanceProjectile(p, speed, width, height, trail) {
  const line = p.line;
  while (speed > 0) {
    const axis = line.error < 0,
      direction = axis ? line.axis : line.diagonal,
      spent = axis ? 1 + +(DY[direction] !== 0) : 2;
    line.error = short(line.error + (axis ? line.axisError : line.diagonalError));
    p.mx = short(p.mx + DX[direction]);
    p.my = short(p.my + DY[direction]);
    p.pixelX = short(p.pixelX + DX[direction]);
    p.pixelY = short(p.pixelY + DY[direction]);
    p.travelled = ((p.travelled ?? 0) + spent) & 255;
    speed -= spent;
    if (p.pixelX < p.gx && p.gx < p.pixelX + width && p.pixelY < p.gy && p.gy < p.pixelY + height)
      return true;
    trail?.(p);
  }
  return false;
}
