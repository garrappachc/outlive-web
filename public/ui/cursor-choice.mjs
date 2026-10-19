// Cursor choice of 0x444e80 for a pointer state (cursor.mjs) and the MOUSE_ANIM animation
// (0x539340 / 0x5393b0); no browser dependencies.

// MOUSE_ANIM records: 0–7 scroll arrows (up, then clockwise), 8 / 9 pointer, 10 yellow dashed
// ring, 11 fast red ring (a target on the ground), 12 red ring (an enemy target), 13 yellow
// ring (a friendly target), 14 help pointer, 15 rubber-band star.
const P = 8,
  Y = 10,
  G = 11,
  R = 12,
  F = 13;
export const SCROLL = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];

// Table 0x55ca58: the cursor of edge hotspot 0–11 by which scroll limits the view has reached
// (bit 0 bottom, 1 right, 2 top, 3 left); an arrow becomes the pointer where it cannot scroll.
const EDGE = [
  '0000888800008888', '1100228811002288', '1100228811002288', '2288228822882288',
  '3248324832483248', '3248324832483248', '4848484848484848', '5656565648484848',
  '5656565648484848', '6666666688888888', '7777666600008888', '7777666600008888',
].map(row => [...row].map(Number));

// 0x4fff50 / 0x5000c0: the player against an entity, through the acquisition table's
// owned-entity row (class 5).
const viewer = sim => ({ type: 0, owner: sim.player });
export const hostile = (sim, e) => sim.hostile(viewer(sim), e);
const allied = (sim, e) => sim.alliedEntities(viewer(sim), e);
const camouflaged = e => e.type === 51 || (e.type === 26 && !!e.active);
// Gather on scraps or on a neutral or own extractor / Mining Facility.
const gatherable = (sim, e, extractor) =>
  (e.type === 256 || e.type === extractor) && (e.owner === 8 || e.owner === sim.player);
// Sell Units: a human vehicle (not a Soldier, Abominable or Vampire).
const sellable = (sim, e) =>
  sim.type(e).kind === 0 && sim.type(e).faction === 0 && ![11, 49, 50].includes(e.type);

// Region 4: an entity the player may not attack.
function onFriendly(sim, cmd, e) {
  const t = sim.type(e),
    own = e.owner === sim.player;
  switch (cmd) {
    case 0x15: case 0x19: case 0x40: case 99: case 0x97:
      return G;
    case 0x11: case 0x1b: case 0x3c: case 0x68: case 0x69: case 0x8d: case 0x93: case 0x15d:
      return Y;
    case 0x14: case 0x37: case 100: case 0x89:
      return F;
    case 0x18: return t.kind === 1 ? Y : F;
    case 0x1d: return t.kind === 1 && e.owner !== 8 && t.faction !== 1 ? F : Y;
    case 0x1e: return t.kind === 1 && own ? F : Y;
    case 0x2f: return gatherable(sim, e, 16) ? F : Y;
    case 0x65: return gatherable(sim, e, 40) ? F : Y;
    case 0x31: case 0x3d: return t.kind === 1 ? F : G;
    case 0x34: return t.kind !== 1 && !own ? F : Y;
    case 0x35:
      if (e.type === 50) return own ? F : R;
      return camouflaged(e) && !allied(sim, e) ? R : Y;
    case 0x3b: case 0x67: return own && t.kind === 0 && t.ground ? F : Y;
    case 0x5e: return t.kind === 1 && e.owner !== 8 ? F : Y;
    case 0x70: case 0x71: return t.kind === 0 ? F : Y;
    case 0x7d: case 0x7e: return t.kind === 0 && t.faction === 1 ? F : Y;
    case 0x80: return sellable(sim, e) ? F : Y;
    case 0x8c: case 0x8e: case 0x92: case 0x94: return own ? Y : F;
    case 0x8f: case 0x90: case 0x95: case 0x96: return allied(sim, e) ? Y : F;
  }
  return P;
}
// Region 5: an entity the player may attack.
function onHostile(sim, cmd, e) {
  const t = sim.type(e);
  switch (cmd) {
    case 0x15: case 0x19: case 0x40: case 99: case 0x97:
      return G;
    case 0x14: case 0x37: case 100: case 0x89: case 0x8c: case 0x8e: case 0x8f: case 0x90:
    case 0x92: case 0x94: case 0x95: case 0x96:
      return R;
    case 0x11: case 0x18: case 0x1b: case 0x2f: case 0x3b: case 0x3c: case 0x65: case 0x67:
    case 0x68: case 0x69: case 0x7d: case 0x7e: case 0x80: case 0x8d: case 0x93: case 0x15d:
      return Y;
    case 0x70: case 0x71: return t.kind === 0 ? F : Y;
    case 0x5e: return t.kind === 1 ? R : Y;
    case 0x1d: return t.kind === 1 && e.owner !== 8 && t.faction !== 1 ? F : Y;
    case 0x1e: return t.kind === 1 && e.owner === sim.player ? F : Y;
    case 0x31: case 0x3d: return t.kind === 1 ? R : G;
    case 0x34: return t.kind !== 1 ? R : Y;
    case 0x35: return e.type === 50 || camouflaged(e) ? R : Y;
  }
  return P;
}
// Regions 6 / 7: a remembered object with no live entity behind it, of a non-enemy / enemy
// owner.
function onRemembered(cmd, owner, type, enemy) {
  switch (cmd) {
    case 0x15: case 0x19: case 0x40: case 99: case 0x97:
      return G;
    case 0x14: case 0x31: case 0x37: case 0x3d: case 100: case 0x89: case 0x8c: case 0x8e:
    case 0x8f: case 0x90: case 0x92: case 0x94: case 0x95: case 0x96:
      return enemy ? R : F;
    case 0x5e: return enemy ? R : owner !== 8 ? F : Y;
    case 0x1d: return owner !== 8 ? F : Y;
    case 0x2f: case 0x65: return !enemy && type === 256 ? F : Y;
    case 0x11: case 0x18: case 0x1b: case 0x1e: case 0x34: case 0x35: case 0x3b: case 0x3c:
    case 0x67: case 0x68: case 0x69: case 0x70: case 0x71: case 0x7d: case 0x7e: case 0x80:
    case 0x8d: case 0x93: case 0x15d:
      return Y;
  }
  return P;
}
// Region 3: open ground.
function onGround(cmd) {
  switch (cmd) {
    case 0x14: case 0x15: case 0x19: case 0x31: case 0x37: case 0x3d: case 0x40: case 99:
    case 0x89: case 0x97:
      return G;
    case 0x11: case 0x18: case 0x1b: case 0x1d: case 0x1e: case 0x2f: case 0x34: case 0x35:
    case 0x3b: case 0x3c: case 0x5e: case 100: case 0x65: case 0x67: case 0x68: case 0x69:
    case 0x70: case 0x71: case 0x7d: case 0x7e: case 0x80: case 0x8c: case 0x8d: case 0x8e:
    case 0x8f: case 0x90: case 0x92: case 0x93: case 0x94: case 0x95: case 0x96: case 0x15d:
      return Y;
  }
  return P;
}
// Region 8: a path's first or last marker.
function onRoute(cmd) {
  return { 0x11: Y, 0x14: R, 0x15: G, 0x19: G, 0x1b: Y, 0x15d: Y }[cmd] ?? P;
}
// Region 1: the minimap, by what 0x444ad0 found there — 0 / 1 a live entity the player may
// not / may attack, 2 / 3 a remembered object of a non-enemy / enemy owner, 4 nothing.
function onMinimap(sim, cmd, c, e, owner, type) {
  const t = e && sim.type(e),
    own = e?.owner === sim.player;
  switch (cmd) {
    case 0x11: case 0x1b: case 0x3c: case 0x68: case 0x69: case 0x8d: case 0x93: case 0x15d:
      return Y;
    case 0x14: case 0x15: case 0x19: case 0x40: case 99: case 0x97:
      return G;
    case 100: return [F, R, F, R, Y][c];
    case 0x37: case 0x89: return [F, R, F, R, G][c];
    case 0x18: return c === 0 && t.kind !== 1 ? F : Y;
    case 0x1d:
      if (c < 2) return t.kind === 1 && e.owner !== 8 && t.faction !== 1 ? F : Y;
      return c < 4 && owner !== 8 ? F : Y;
    case 0x1e: return c < 2 && t.kind === 1 && own ? F : Y;
    case 0x2f: case 0x65:
      if (c === 0) return gatherable(sim, e, cmd === 0x2f ? 16 : 40) ? F : Y;
      return c === 2 && type === 256 ? F : Y;
    case 0x31: case 0x3d:
      return [t?.kind === 1 ? F : G, t?.kind === 1 ? R : G, F, R, G][c];
    case 0x34:
      if (c === 0) return t.kind !== 1 && !own ? F : Y;
      return c === 1 && t.kind !== 1 ? R : Y;
    case 0x35:
      if (c === 0) {
        if (e.type === 50) return own ? F : R;
        return camouflaged(e) && !allied(sim, e) ? R : Y;
      }
      return c === 1 && (e.type === 50 || camouflaged(e)) ? R : Y;
    case 0x3b: case 0x67: return c === 0 && own && t.kind === 0 && t.ground ? F : Y;
    // Over a remembered object 0x444e80 reads entity 0's owner (no entity is hovered).
    case 0x5e: return [t?.kind === 1 && e.owner !== 8 ? F : Y, t?.kind === 1 ? R : Y, F, R, Y][c];
    case 0x70: case 0x71: return c < 2 && t.kind === 0 ? F : Y;
    case 0x7d: case 0x7e: return c === 0 && t.kind === 0 && t.faction === 1 ? F : Y;
    case 0x80: return c === 0 && sellable(sim, e) ? F : Y;
    // Over nothing these fall through to the Redirect ICBM case.
    case 0x8c: case 0x8e: case 0x92: case 0x94: return [own ? Y : F, R, F, R, G][c];
    case 0x8f: case 0x90: case 0x95: case 0x96: return [e && allied(sim, e) ? Y : F, R, F, R, G][c];
  }
  return P;
}

// 0x444e80: the cursor record for a pointer state, `h` as `hover()` describes it.
export function cursorFor(sim, cmd, h) {
  if (h.drag) return 15;
  switch (h.region) {
    case 1: return onMinimap(sim, cmd, h.category, h.entity, h.owner, h.type);
    case 2: return h.edge === null ? 9 : EDGE[h.edge][h.limits];
    case 3: return onGround(cmd);
    case 4: return onFriendly(sim, cmd, h.entity);
    case 5: return onHostile(sim, cmd, h.entity);
    case 6: case 7: return onRemembered(cmd, h.owner, h.type, h.region === 7);
    case 8: return onRoute(cmd);
  }
  return P;
}

// Animation 0x5393b0 on the 120 Hz clock: a new record starts at frame 0 (0x539340), then each
// `delay` ticks steps one frame, wrapping or, for ping-pong records, turning at the ends.
let anim = { id: -1, frame: 0, step: 1, at: 0 };
export function animateCursor(id, record, now) {
  if (anim.id !== id) anim = { id, frame: 0, step: 1, at: now };
  else if (now - anim.at >= record.delay) {
    anim.at = now;
    anim.frame += anim.step;
    if (anim.frame === record.tiles.length) {
      if (record.pingPong) {
        anim.step = -1;
        anim.frame--;
      } else anim.frame = 0;
    } else if (anim.frame === -1) {
      anim.step = 1;
      anim.frame = 0;
    }
  }
  return anim.frame;
}
