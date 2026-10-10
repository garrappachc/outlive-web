// 8-neighbour A* over map cells. New code: the original pathfinder is not yet recovered.
import { clamp, distance } from './rules.mjs';

export function findPath(width, height, start, end, blocked) {
  const sx = clamp(Math.round(start.x), 0, width - 1),
    sy = clamp(Math.round(start.y), 0, height - 1),
    ex = clamp(Math.round(end.x), 0, width - 1),
    ey = clamp(Math.round(end.y), 0, height - 1);
  const origin = sy * width + sx,
    target = ey * width + ex;
  if (origin === target) return [{ x: ex, y: ey }];
  const previous = new Int32Array(width * height).fill(-1),
    scores = new Float64Array(width * height).fill(Infinity),
    closed = new Uint8Array(width * height);
  const heap = [];
  function push(id, score) {
    let i = heap.length;
    heap.push({ id, score });
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p].score <= score) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  }
  function pop() {
    const first = heap[0],
      last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      while (true) {
        let c = i * 2 + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1].score < heap[c].score) c++;
        if (heap[c].score >= heap[i].score) break;
        [heap[i], heap[c]] = [heap[c], heap[i]];
        i = c;
      }
    }
    return first.id;
  }
  scores[origin] = 0;
  push(origin, 0);
  let nearest = origin,
    best = distance({ x: sx, y: sy }, { x: ex, y: ey });
  while (heap.length) {
    const id = pop();
    if (closed[id]) continue;
    closed[id] = 1;
    const x = id % width,
      y = Math.floor(id / width),
      d = Math.hypot(ex - x, ey - y);
    if (d < best) {
      best = d;
      nearest = id;
    }
    if (id === target) {
      nearest = id;
      break;
    }
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ]) {
      const nx = x + dx,
        ny = y + dy,
        n = ny * width + nx;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height || closed[n] || blocked(nx, ny)) continue;
      // Native 0x4ca1a0 tests only the destination cell, so diagonal steps may pass between
      // two blocked cells.
      // Native cell transitions take the same time in every direction.
      const cost = scores[id] + 1;
      if (cost < scores[n]) {
        scores[n] = cost;
        previous[n] = id;
        push(n, cost + Math.max(Math.abs(ex - nx), Math.abs(ey - ny)));
      }
    }
  }
  const path = [];
  for (let n = nearest; n !== origin && n !== -1; n = previous[n])
    path.push({ x: n % width, y: Math.floor(n / width) });
  return path.reverse();
}
