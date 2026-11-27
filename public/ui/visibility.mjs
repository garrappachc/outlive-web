// Native 0x4d8ef0: stationary objects remain visible while any footprint cell is in sight.
export function inSight(sim, e) {
  return !sim.fog || sim.cells(e.type, e.x, e.y).some(
    c => sim.inMap(c.x, c.y) && sim.visible[c.y * sim.map.width + c.x],
  );
}

export const visibleNow = (sim, e) =>
  sim.type(e).kind === 1 && e.owner !== sim.player ? inSight(sim, e) : sim.seen(e);

// UI update 0x449fc0 → 0x4d8ef0 → 0x44cd30 clears an out-of-sight selection.
// Apply before drawing, so remembered buildings cannot expose live panel information.
// A robot building's selection passes to the Morpher it leaves (0x403c50 → 0x44d1d0).
// A Morpher that was the only selection hands it to its building site (0x4e2730 →
// 0x44cd30 / 0x44ce30); within a larger selection it is just dropped.
export function pruneSelection(sim, ids) {
  if (ids.length === 1) ids = [sim.byId(ids[0])?.morphedInto ?? ids[0]];
  ids = ids.map(id => sim.byId(id)?.successor ?? id).filter((id, i, a) => a.indexOf(id) === i);
  return ids.filter(id => {
    const e = sim.entity(id);
    return e && e.hp > 0 && !e.carriedBy && !e.repairFacility && visibleNow(sim, e);
  });
}
