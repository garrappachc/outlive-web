import { BUILDINGS, INERT_SCENERY } from '../sim/rules.mjs';

// Native 0x444090, tables 0x55c958 / 0x55c97c: mobile occupancy near the
// pointer is tested first, air before ground in each cell. Only then are the
// building/scenery rows searched (0x42b6e0, table 0x55bdf8). That search walks the
// remembered-object records, so a building remembered under fog (`ghosts`, view.mjs)
// is hit at its remembered place and yields the live entity. Inert scenery (state 0x46 / 0x57)
// is never picked. One destroyed out of sight keeps
// its record (flag +0x93, 0x42a3b0), and the pick yields that record instead (result 2).
const NEIGHBORS = [[0, 0], [0, 1], [1, 0], [-1, 0], [1, 1], [-1, 1], [1, -1], [0, -1], [-1, -1]];
const ROWS = [0, 1, -1, 2, -2, 3, -3];

export function hitsEntity(sim, e, x, y) {
  const t = sim.type(e),
    row = Math.floor(y - (e.y * 24 + t.drawY + (e.alt ?? 0))),
    px = x - (e.x * 48 + t.drawX);
  return row >= 0 && row * 2 + 1 < (t.hitMask?.length ?? 0) &&
    t.hitMask[row * 2] <= px && px <= t.hitMask[row * 2 + 1];
}

// { entity } or { record } (a remembered object whose entity is gone), or null.
export function pickWorld(sim, x, y, ghosts = []) {
  const cx = Math.floor(x / 48), cy = Math.floor(y / 24),
    visible = sim.entities.filter(e => e.hp > 0 && !e.carriedBy && sim.seen(e) && !INERT_SCENERY.has(e.type)),
    mobile = visible.filter(e => !BUILDINGS.has(e.type) && sim.type(e).kind === 0);
  for (const [dx, dy] of NEIGHBORS) {
    for (const air of [true, false]) {
      const e = mobile.find(e => {
        const c = sim.cellOf(e);
        return c.x === cx + dx && c.y === cy + dy && sim.airborne(e) === air;
      });
      if (e && hitsEntity(sim, e, x, y)) return { entity: e };
    }
  }
  for (const dy of ROWS) {
    // 0x42a060 inserts by ascending cell X, before existing equal-X records.
    for (const e of [...visible, ...ghosts.filter(g => !INERT_SCENERY.has(g.type))].sort((a, b) => Math.round(a.x) - Math.round(b.x) || b.id - a.id)) {
      if (Math.round(e.y) !== cy + dy || !hitsEntity(sim, e, x, y)) continue;
      if (!ghosts.includes(e)) return { entity: e };
      const live = sim.entity(e.id);
      return live?.hp > 0 ? { entity: live } : { record: e };
    }
  }
  return null;
}
export const hitTestWorld = (sim, x, y, ghosts = []) => pickWorld(sim, x, y, ghosts)?.entity ?? null;
