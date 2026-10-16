// 0x444090: route endpoints take precedence over entities. Outside the editor
// they use this scanline mask (0x55c9e0); in the editor the whole cell counts.
const LEFT = [255, 14, 11, 9, 7, 5, 4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 3, 4, 5, 7, 9, 11, 14, 255];

export function routeEndpoint(sim, world, { editing = -1, shown = true, action = null } = {}) {
  // 0x444e20: Move, Attack, Patrol, Harass, Rally and Retreat Point.
  if (!shown && editing < 0) return null;
  if (
    action &&
    !['move', 'attackMove', 'patrol', 'harass', 'rally', 'retreatPoint'].includes(action)
  )
    return null;
  const x = Math.floor(world.x / 48),
    y = Math.floor(world.y / 24);
  if (editing < 0) {
    const left = LEFT[Math.floor(world.y) - y * 24],
      px = Math.floor(world.x) - x * 48;
    if (left === undefined || px < left || px > 47 - left) return null;
  }
  for (let slot = 0; slot < 12; slot++) {
    const points = sim.routes?.[sim.player]?.[slot]?.points;
    if (slot === editing || !points || points.length < 2) continue;
    for (const index of [0, points.length - 1])
      if (points[index].x === x && points[index].y === y) return { slot, reverse: index !== 0 };
  }
  return null;
}

// 0x4c2ce0 / 0x4c3070: duplicates anywhere in this list and other route
// endpoints suppress the preview and append command. Terrain and fog do not.
export function routePreview(sim, slot, world, endpoint = null) {
  if (endpoint) return null;
  const x = Math.floor(world.x / 48),
    y = Math.floor(world.y / 24),
    points = sim.routes?.[sim.player]?.[slot]?.points ?? [];
  if (
    x < 0 ||
    y < 0 ||
    x >= sim.map.width ||
    y >= sim.map.height ||
    points.length >= 99 ||
    points.some(p => p.x === x && p.y === y)
  )
    return null;
  return { x, y };
}
