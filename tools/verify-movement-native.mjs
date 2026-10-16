// Optional differential test: executes ONLY the original pure pathfinding routines in a
// Linux/i386 probe, on synthetic state, and compares the port. No native bytes are bundled.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Simulation } from '../public/simulation.mjs';
import { projectileLine, advanceProjectile } from '../public/sim/projectile-flight.mjs';
const exe = process.argv[2] ?? '/path/to/Outlive.exe';
assert.equal(
  crypto.createHash('sha256').update(fs.readFileSync(exe)).digest('hex'),
  'facef6050d6eedb0b264c386a09202187e8e5008d9f29d31b3ee264b10fee984',
);
const types = JSON.parse(fs.readFileSync(new URL('../public/assets/units.json', import.meta.url))),
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'outlive-native-path-')),
  probe = path.join(dir, 'probe'),
  input = path.join(dir, 'input.bin'),
  N = 65536;
const rawTypes = fs.readFileSync(new URL('../public/assets/raw/INFOTIPO.bin', import.meta.url)),
  guardData = fs.readFileSync(new URL('../public/assets/raw/GUARD_MSK.bin', import.meta.url)),
  rangeMask = guardData.subarray(0, 16384);
const moveData = fs.readFileSync(new URL('../public/assets/raw/MOVE.bin', import.meta.url));
const researchRecords = JSON.parse(
  fs.readFileSync(new URL('../public/assets/research.json', import.meta.url)),
);
function researchInput(s) {
  const bytes = Buffer.alloc(0x4b00 + 9 * 256 * 6);
  for (const record of s.researchInfo?.values() ?? [])
    bytes.writeInt32LE(record.value, record.id * 75 + 44);
  for (const player of s.players)
    for (const id of player.research ?? []) bytes[0x4b05 + (player.id * 256 + id) * 6] = 3;
  return bytes;
}
function aimInput(s, a, b, weapon, moving) {
  const bytes = Buffer.alloc(16 + 2 * 0xd7 + 1814 + 16384);
  [s.seed, weapon.slot, +moving, 0].forEach((v, i) => bytes.writeUInt32LE(v, i * 4));
  [a, b].forEach((e, i) => {
    const t = s.type(e),
      p = 16 + i * 0xd7,
      c = s.cellOf(e);
    bytes[p] = e.dir | ((e.wantDir ?? e.dir) << 4);
    bytes[p + 6] = (e.dir1 ?? 0) | ((e.wantDir1 ?? e.dir1 ?? 0) << 4);
    bytes.writeInt16LE(Math.round(e.x * 48 + t.drawX), p + 0x2d);
    bytes.writeInt16LE(Math.round(e.y * 24 + t.drawY), p + 0x2f);
    bytes.writeUInt16LE(e.type, p + 0x41);
    bytes[p + 0x60] = c.x;
    bytes[p + 0x61] = c.y;
    bytes[p + 0x80] = 15;
    const offset = t.source.offset + 4;
    rawTypes.copy(bytes, 16 + 2 * 0xd7 + i * 907, offset, offset + 907);
  });
  rangeMask.copy(bytes, 16 + 2 * 0xd7 + 1814);
  return bytes;
}
const hash = bytes => {
  let h = 2166136261;
  for (const b of bytes) h = Math.imul(h ^ b, 16777619) >>> 0;
  return h;
};
function fixture(seed, air) {
  let state = seed + 1;
  const random = n => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) % n;
  const [width, height] = [
      [32, 32],
      [64, 48],
      [128, 128],
      [256, 256],
    ][seed % 4],
    size = width * height;
  const map = {
    width,
    height,
    source: { filename: 'native-probe' },
    objects: [],
    players: [{ id: 0, x: 16, y: 8 }],
    tiles: Array(size).fill(0),
  };
  // Corridors, disconnected goals, diagonal gaps, static and moving occupants, weighted areas.
  for (let i = 0; i < size * 0.18; i++) map.tiles[random(size)] = 0x1000;
  const s = new Simulation(map, types, { ai: false, fog: false, rangeMask });
  const e = s.add(air ? 9 : 6, 0, 3 + random(width - 8), 3 + random(height - 8), {
    dir: 0,
    alt: 0,
    pathStatus: 3,
  });
  s.terrain[Math.round(e.y) * width + Math.round(e.x)] = 0;
  map.tiles[Math.round(e.y) * width + Math.round(e.x)] = 0;
  for (let i = 0; i < 25; i++) {
    const x = 1 + random(width - 2),
      y = 1 + random(height - 2);
    if (x !== e.x || y !== e.y)
      s.add(air ? 9 : 6, 0, x, y, { dir: 0, alt: 0, pathStatus: i % 3 ? 0 : 3 });
  }
  s.refreshUnitCells();
  s.initStaticDirections();
  s.pathCosts = new Uint8Array(size * 2).fill(1);
  for (let i = 0; i < size * 0.18; i++) s.pathCosts[random(size * 2)] = 1 + random(24) * 10;
  s.seed = seed + 1;
  for (const q of s.know(e.owner).quads) {
    q.eDpsG = random(3) ? 0 : 10;
    q.eDpsA = random(3) ? 0 : 10;
    q.flags = random(3) ? 0 : 1;
  }
  const target = { x: 1 + random(width - 2), y: 1 + random(height - 2) };
  if (target.x === e.x && target.y === e.y)
    target.x = target.x === width - 2 ? width - 3 : target.x + 1;
  return { s, e, target };
}
function encode(s, e, target, seed, budget, flat) {
  const b = Buffer.alloc(40 + N * 12 + 5120),
    c = s.cellOf(e),
    staticCells = new Uint32Array(N);
  for (const record of s.staticRecords.values())
    for (const p of record.cells)
      staticCells[p.x * 256 + p.y] |= record.layer ? 0x4000000 : 0x8000000;
  [s.map.width, s.map.height, c.x, c.y, target.x, target.y, s.layer(e), seed, budget, flat].forEach(
    (v, i) => b.writeUInt32LE(v >>> 0, i * 4),
  );
  for (let x = 0; x < 256; x++)
    for (let y = 0; y < 256; y++) {
      const i = x * 256 + y;
      b.writeUInt16LE(
        s.inMap(x, y) ? s.map.tiles[y * s.map.width + x] & 0x3000 : 0,
        40 + N * 0 + i * 2,
      );
      let live = 0,
        solid = staticCells[i];
      for (let layer = 0; layer < 2; layer++) {
        const flag = layer ? 0x4000000 : 0x8000000;
        if (s.liveBlocked(layer, x, y)) live |= flag;
        if (s.edge(x, y)) solid |= flag;
        b[40 + N * 10 + layer * N + i] = s.pathCost(layer, x, y);
      }
      b.writeUInt32LE(live, 40 + N * 2 + i * 4);
      b.writeUInt32LE(solid, 40 + N * 6 + i * 4);
    }
  s.know(e.owner).quads.forEach((q, i) => {
    b.writeUInt16LE(q.eDpsG, 40 + N * 12 + i * 2);
    b.writeUInt16LE(q.eDpsA, 40 + N * 12 + 2048 + i * 2);
    b[40 + N * 12 + 4096 + i] = q.flags;
  });
  return b;
}
function depotInput(s, e, mode) {
  const base = encode(s, e, s.cellOf(e), s.seed, 0, 0),
    entities = s.entities.filter(o => o.hp > 0),
    tail = Buffer.alloc(4 + entities.length * (4 + 0xd7 + 907));
  tail.writeUInt32LE(entities.length);
  entities.forEach((o, i) => {
    const p = 4 + i * (4 + 0xd7 + 907),
      t = s.type(o),
      c = s.cellOf(o);
    tail.writeUInt32LE(o.id, p);
    tail.writeUInt16LE(o.type, p + 4 + 0x41);
    tail[p + 4 + 0x43] = o.owner;
    tail[p + 4 + 0x45] = o.demolishing ? 0x11 : o.progress < 1 ? 0xc : 1;
    tail[p + 4 + 0x59] = o.pathStatus;
    tail[p + 4 + 0x60] = tail[p + 4 + 0x62] = c.x;
    tail[p + 4 + 0x61] = tail[p + 4 + 0x63] = c.y;
    tail.writeUInt16LE(s.locked(o) ? 1 : 0, p + 4 + 0x85);
    (o.ores ?? [o.stock || 0, 0, 0]).forEach((v, j) => tail.writeUInt32LE(v, p + 4 + 0xbd + j * 4));
    rawTypes.copy(tail, p + 4 + 0xd7, t.source.offset + 4, t.source.offset + 4 + 907);
  });
  for (let y = 0; y < s.map.height; y++)
    for (let x = 0; x < s.map.width; x++) {
      const o = s.entityAt(x, y);
      if (!o) continue;
      const p = 40 + N * 2 + (x * 256 + y) * 4;
      base.writeUInt32LE(base.readUInt32LE(p) | o.id, p);
    }
  return Buffer.concat([base, tail]);
}
function decisionInput(s, helper, pick) {
  // Construction refers to a type that need not yet have a live entity.
  const entities =
    helper.order.kind === 'construct'
      ? [
          ...s.entities,
          {
            id: 4095,
            type: helper.order.type,
            owner: 8,
            hp: 0,
            x: 0,
            y: 0,
            dir: 0,
            pathStatus: 0,
            cooldowns: [0, 0],
            progress: 1,
          },
        ]
      : s.entities;
  const base = encode(s, helper, helper.goal, s.seed, 0, 0),
    tail = Buffer.alloc(12 + entities.length * (4 + 0xd7 + 907) + guardData.length);
  tail.writeUInt32LE(entities.length);
  tail.writeUInt32LE(pick?.id ?? 0, 4);
  tail.writeUInt32LE(guardData.length, 8);
  entities.forEach((e, i) => {
    const p = 12 + i * (4 + 0xd7 + 907),
      t = s.type(e),
      c = s.cellOf(e),
      actual = s.occupiedCell(e);
    tail.writeUInt32LE(e.id, p);
    tail.writeUInt16LE(0x2000 | e.dir | ((e.wantDir ?? e.dir) << 4), p + 4);
    tail.writeUInt16LE(0x2000 | (e.dir1 ?? 0) | ((e.wantDir1 ?? e.dir1 ?? 0) << 4), p + 10);
    tail.writeInt16LE(Math.round(e.x * 48 + t.drawX), p + 4 + 0x2d);
    tail.writeInt16LE(Math.round(e.y * 24 + t.drawY), p + 4 + 0x2f);
    tail.writeUInt32LE(
      (0xc000 |
        (e.ordersEnabled === false ? 0 : 8) |
        (e.prepaid ? 0x1000000 : 0) |
        (e.carriedBy ? 0x400 : 0) |
        (e.hologram ? 0x80000000 : 0)) >>>
        0,
      p + 4 + 0x28,
    );
    tail.writeUInt16LE(e.type, p + 4 + 0x41);
    tail[p + 4 + 0x43] = e.owner;
    tail[p + 4 + 0x3f] = e.alt ?? 0;
    tail[p + 4 + 0x44] = s.researchOwner(e);
    tail[p + 4 + 0x45] =
      e.hp <= 0
        ? 3
        : e.demolishing
          ? 0x11
          : s.isConstructionSite(e)
            ? 0xc
            : e === helper && e.order.resume?.kind === 'escort'
              ? 0x1e
              : 1;
    tail[p + 4 + 0x59] = e.pathStatus;
    tail[p + 4 + 0x91] = e.mv ?? 0;
    tail[p + 4 + 0x60] = actual.x;
    tail[p + 4 + 0x61] = actual.y;
    tail[p + 4 + 0x62] = c.x;
    tail[p + 4 + 0x63] = c.y;
    tail[p + 4 + 0x66] = e.cooldowns[0];
    tail[p + 4 + 0x67] = e.cooldowns[1];
    tail.writeUInt16LE(e.paralysis ?? 0, p + 4 + 0x85);
    tail.writeUInt32LE(e.energy ?? 0, p + 4 + 0x5c);
    tail[p + 4 + 0xba] = e.leeches ?? 0;
    tail[p + 4 + 0x80] = 15;
    tail.writeUInt16LE(Math.max(0, Math.trunc(e.hp)), p + 4 + 0x5a);
    tail.writeUInt32LE(e.buildFixed ?? 0, p + 4 + 0xa9);
    tail.writeUInt32LE(e.buildPaid ?? 0, p + 4 + 0xad);
    tail[p + 4 + 0xb2] = e.demolitionWorkers ?? 0;
    tail[p + 4 + 0xb3] = e.constructionWorkers ?? 0;
    tail[p + 4 + 0x4d] = 1;
    tail[p + 4 + 0x4e] = e.goal?.x ?? c.x;
    tail[p + 4 + 0x4f] = e.goal?.y ?? c.y;
    tail[p + 4 + 0x52] = 255;
    if (e === helper) {
      tail[p + 4 + 0x4d] =
        e.order.kind === 'attack'
          ? e.order.resume
            ? 6
            : 3
          : ({
              hold: 7,
              move: 1,
              flee: 0x18,
              escort: 0x12,
              repairUnit: 0x47,
              recycle: 0x46,
              build: 0xb,
              repair: 0xb,
              demolish: 0xc,
            }[e.order.kind] ?? 1);
      if (['build', 'repair', 'demolish'].includes(e.order.kind)) {
        const site = e.order.workSite ?? s.occupiedCell(s.byId(e.order.targetId));
        tail[p + 4 + 0xa0] = site.x;
        tail[p + 4 + 0xa1] = site.y;
        tail.writeUInt16LE(e.order.targetId, p + 4 + 0xa2);
        tail[p + 4 + 0x45] =
          e.order.kind === 'demolish'
            ? e.order.working
              ? 0x10
              : 0xf
            : e.order.working
              ? e.order.constructing
                ? 0xb
                : 0xe
              : 0xd;
        if (e.order.working) tail.writeUInt16LE(tail.readUInt16LE(p + 4) & ~0x2000, p + 4);
        else tail.writeUInt16LE(tail.readUInt16LE(p + 10) & ~0x2000, p + 10);
      }
      tail[p + 4 + 0x4e] = e.goal.x;
      tail[p + 4 + 0x4f] = e.goal.y;
      tail.writeUInt16LE(e.order.targetId ?? 0, p + 4 + 0x50);
      if (e.order.working && e.order.constructing) {
        tail[p + 4 + 0x4d] = 0xa;
        tail.writeUInt16LE(s.byId(e.order.targetId).type, p + 4 + 0x50);
      }
      if (e.order.kind === 'construct') {
        tail[p + 4 + 0x4d] = e.type === 25 ? 0x3e : 0xa;
        tail[p + 4 + 0x45] = e.type === 25 ? 0x3b : 0xa;
        tail[p + 4 + 0xa0] = e.order.x;
        tail[p + 4 + 0xa1] = e.order.y;
        tail.writeUInt16LE(e.order.type, p + 4 + 0x50);
      }
      if (e.order.kind === 'layMine') {
        tail[p + 4 + 0x4d] = 0x1e;
        tail[p + 4 + 0x45] = 0x31;
        tail[p + 4 + 0xa0] = e.order.x;
        tail[p + 4 + 0xa1] = e.order.y;
        tail.writeUInt16LE(e.order.index ?? 0, p + 4 + 0xa2);
        tail.writeUInt16LE(e.order.progress ?? 0, p + 4 + 0xa4);
      }
      if (e.order.kind === 'freezeDevices') {
        tail[p + 4 + 0x4d] = 0x5c;
        tail[p + 4 + 0x45] = e.order.freezeState ?? 0x53;
        tail[p + 4 + 0x40] = e.order.animation === undefined ? t.shadowPart : 255;
        tail[p + 4 + 0xa0] = e.order.x;
        tail[p + 4 + 0xa1] = e.order.y;
        tail.writeUInt16LE(e.order.progress ?? 0, p + 4 + 0xa4);
        tail.writeUInt16LE(e.order.animation ?? 15, p + 4 + 8);
        if (e.order.animation === undefined) tail.writeUInt16LE(0, p + 4 + 6);
        else tail.writeUInt16LE(tail.readUInt16LE(p + 4) & ~0x2000, p + 4);
      }
      if (['move', 'attackMove', 'hold', 'patrol', 'harass'].includes(e.order.kind)) {
        const o = e.order;
        if (o.kind !== 'attackMove') tail.writeUInt32LE((tail.readUInt32LE(p + 4 + 0x28) & ~0x4000) >>> 0, p + 4 + 0x28);
        tail[p + 4 + 0x4d] = ({ hold: 7, patrol: 0x13, harass: 0x19 }[o.kind] ?? 1);
        tail[p + 4 + 0x45] = o.kind === 'patrol' ? 0x1f : o.kind === 'harass' ?
          ({ engage: 0x49, recover: 0x4a }[o.phase] ?? 0x29) : 1;
        tail[p + 4 + 0x52] = o.routeFlags ?? 255;
        tail[p + 4 + 0x9f] = o.routeIndex ?? 0;
        tail[p + 4 + 0x92] = o.origin?.x ?? 0;
        tail[p + 4 + 0x93] = o.origin?.y ?? 0;
      }
      if (e.order.kind === 'incineratorBeam') {
        tail[p + 4 + 0x4d] = 0x52;
        tail[p + 4 + 0x45] = 0x45;
      }
      if (e.order.kind === 'energySteal') {
        tail[p + 4 + 0x4d] = 0x51;
        tail[p + 4 + 0x45] = e.plugged ? 0x44 : 0x43;
        tail.writeUInt16LE(e.plugged ? 4 : 0, p + 4 + 0xa0);
      }
      if (e.order.kind === 'airstrike') {
        tail[p + 4 + 0x4d] = 0x1b;
        tail[p + 4 + 0x45] =
          e.order.phase === 'outbound' ? 0x2b : e.order.phase === 'return' ? 0x2c : 1;
        tail[p + 4 + 0xb1] = e.order.origin.x;
        tail[p + 4 + 0xb2] = e.order.origin.y;
        tail[p + 4 + 0xb3] = e.order.dropped ?? 0;
        tail.writeUInt32LE(e.airstrikeCharge ?? 0, p + 4 + 0xb4);
        tail[p + 4 + 0x9c] = e.maint;
        tail.writeUInt32LE(
          (tail.readUInt32LE(p + 4 + 0x28) |
            (e.movementCheckpoint ? 0x80000 : 0) |
            (e.pathInterrupted ? 0x40000 : 0)) >>>
            0,
          p + 4 + 0x28,
        );
      }
      if (e.order.kind === 'flee') tail[p + 4 + 0x45] = 0x4d;
      if (e.order.kind === 'gather') {
        const sourceId = e.order.sourceId ?? e.order.targetId ?? 0;
        tail[p + 4 + 0x4d] = e.order.unloading ? 0xf : 0xe;
        tail[p + 4 + 0x45] = e.order.unloading
          ? e.order.depotId
            ? e.order.working
              ? 0x17
              : 0x16
            : 0x15
          : e.order.working
            ? 0x13
            : 0x12;
        tail.writeUInt16LE(e.order.unloading ? (e.order.depotId ?? 0) : sourceId, p + 4 + 0x50);
        tail.writeUInt16LE(sourceId, p + 4 + 0xac);
        tail.writeUInt32LE(e.cargo, p + 4 + 0xa0);
      }
      tail[p + 4 + 0x52] = e.order.routeFlags ?? 255;
      tail.writeUInt16LE(e.order.resume?.targetId ?? 0, p + 4 + 0x56);
      tail[p + 4 + 0x64] = e.helpOrigin?.x ?? e.order.helpOrigin?.x ?? 0;
      tail[p + 4 + 0x65] = e.helpOrigin?.y ?? e.order.helpOrigin?.y ?? 0;
      tail.writeUInt16LE(pick?.id ?? 0, p + 4 + 0x6d);
      tail[p + 4 + 0x70] = s.helpRadius(e);
    }
    if (e.type === 8 || e.type === 32) {
      (e.passengers ?? []).forEach((id, i) => tail.writeUInt16LE(id, p + 4 + 0xa0 + i * 2));
      tail.writeUInt16LE(s.cargoWeight(e), p + 4 + 0xac);
      tail[p + 4 + 0xae] = e.passengers?.length ?? 0;
    }
    if (['pickup', 'board', 'unload'].includes(e.order?.kind)) {
      const carrier = e.order.kind === 'board' ? s.byId(e.order.targetId) : e,
        twister = carrier?.type === 32;
      tail[p + 4 + 0x4d] = {
        pickup: twister ? 0x41 : 0x14,
        board: twister ? 0x42 : 0x15,
        unload: twister ? 0x43 : 0x16,
      }[e.order.kind];
      tail[p + 4 + 0x45] =
        e.order.kind === 'board'
          ? twister
            ? 0x3d
            : 0x23
          : e.order.kind === 'unload'
            ? twister
              ? 0x3e
              : ({ lower: 0x25, rise: 0x26 }[e.order.phase] ?? 0x24)
            : twister
              ? e.order.phase === 'loaded'
                ? 0x51
                : 0x3c
              : ({ lower: 0x21, rise: 0x22 }[e.order.phase] ?? 0x20);
      tail.writeUInt16LE(e.order.targetId ?? 0, p + 4 + 0x50);
      if (e.order.kind === 'unload') {
        tail[p + 4 + 0xaf] = e.order.x;
        tail[p + 4 + 0xb0] = e.order.y;
      }
    }
    if (e.carriedBy) {
      tail[p + 4 + 0x45] = tail[p + 4 + 0x4d] = 0;
      tail[p + 4 + 0x4e] = tail[p + 4 + 0x4f] = 0;
    }
    if (e.hp <= 0) tail[p + 4 + 0x45] = 3;
    rawTypes.copy(tail, p + 4 + 0xd7, t.source.offset + 4, t.source.offset + 4 + 907);
  });
  guardData.copy(tail, tail.length - guardData.length);
  for (let y = 0; y < s.map.height; y++)
    for (let x = 0; x < s.map.width; x++) {
      const e = s.entityAt(x, y),
        i = y * s.map.width + x,
        p = 40 + N * 2 + (x * 256 + y) * 4;
      // Terrain and reservation are distinct bits in native mapCells.
      let word = base.readUInt32LE(p) & ~0x4000000;
      if (s.edge(x, y) || s.obstacles[i] || s.unitCells.has(i)) word |= 0x4000000;
      if (s.constructionExclusions[i]) word |= 0x80000000;
      if (s.minedCell(x, y)) word |= 0x20000000;
      if (s.mineCellRevealed(x, y)) word |= 0x40000000;
      const air = s.occupants.get(s.map.width * s.map.height + i) ?? 0;
      base.writeUInt32LE((word | (e?.id ?? 0) | (air << 12)) >>> 0, p);
    }
  return Buffer.concat([base, tail, researchInput(s)]);
}
try {
  execFileSync('gcc', [
    '-m32',
    '-O2',
    '-fno-pie',
    '-no-pie',
    fileURLToPath(new URL('./native-movement-probe.c', import.meta.url)),
    '-o',
    probe,
  ]);
  const orderFixture = () =>
    new Simulation(
      {
        width: 32,
        height: 32,
        tiles: Array(1024).fill(0),
        source: { filename: 'order-native' },
        players: [{ id: 0 }, { id: 1 }],
        objects: [],
      },
      types,
      { ai: false, fog: false, rangeMask, move: moveData },
    );
  if (process.argv.length <= 3 || process.argv.includes('--beam-costs-only')) {
    let checks = 0;
    const native = (s, e, mode, action = 0, tail = Buffer.alloc(0), full = false) => {
      const bytes = decisionInput(s, e, null);
      bytes.writeUInt32LE(action, 32); bytes.writeUInt32LE(+full, 36);
      fs.writeFileSync(input, Buffer.concat([bytes, tail]));
      return JSON.parse(execFileSync(probe, [exe, input, String(mode)], { timeout: 5000 }));
    };
    const setup = (type = 6) => {
      const s = orderFixture(), e = s.add(30, 0, 10, 10), b = s.add(type, 1, 14, 10);
      s.add(166, 8, 1, 1);
      s.initResearch(researchRecords); s.players[0].research.push(119);
      e.energy = s.energyMax(e) * 65536;
      e.order = { kind: 'incineratorBeam', targetId: b.id, x: b.x, y: b.y };
      s.pathTo(e, e.order);
      return { s, e, b };
    };
    for (const radius of [0, 1, 2, 3, 8, 15]) for (const centre of [[0, 0], [31, 31], [16, 16]]) {
      const { s, e } = setup(), ops = [];
      for (let i = 0; i < 130; i++) ops.push([...centre, radius, i % 2, i < 55 ? 1 : 0]);
      const tail = Buffer.alloc(4 + ops.length * 20); tail.writeUInt32LE(ops.length);
      ops.flat().forEach((v, i) => tail.writeUInt32LE(v, 4 + i * 4));
      const expected = native(s, e, 61, 0, tail), actual = [], costs = Buffer.alloc(2 * N, 1);
      for (const [x, y, r, layer, add] of ops) {
        s.changePathCost(layer, x, y, r, add ? 10 : -10);
        for (let l = 0; l < 2; l++) for (let xx = 0; xx < 32; xx++) for (let yy = 0; yy < 32; yy++)
          costs[l * N + xx * 256 + yy] = s.pathCost(l, xx, yy);
        actual.push(hash(costs));
      }
      assert.deepEqual(actual, expected, `cost events ${radius}/${centre}`); checks += ops.length;
    }
    for (const type of [93, 162, 171]) {
      const { s, e } = setup(); e.type = type;
      const expected = native(s, e, 62), c = s.spawnCloud({ x: 16, y: 16, radius: 2,
        attack: 0, ticks: 0, gas: type === 93, leak: type === 171, fadeAnimation: 2 });
      const actual = [];
      while (!(c.fadeAnimation & 8)) { s.cloudFadeTick(); actual.push(c.fadeAnimation); }
      assert.deepEqual(actual, expected, `cloud fade ${type}`);
      assert.equal(s.pathCost(0, 16, 16), 11);
      s.cloudFadeTick(); assert.equal(s.pathCost(0, 16, 16), 1); checks += actual.length + 1;
    }
    for (const type of [1, 6, 7, 12, 19, 224]) for (const position of [[12, 10], [25, 25], [10, 10]])
      for (const rangeResearch of [false, true]) {
        const { s, e, b } = setup(type);
        if (rangeResearch) s.players[0].research.push(141);
        s.restoreUnit(b, ...position);
        const expected = native(s, e, 60), result = s.incineratorDecision(e);
        assert.deepEqual([result, 0x45, e.goal.x, e.goal.y], expected.slice(0, 4), `beam decision ${type}/${position}`); checks++;
      }
    for (const research of [false, true]) for (const hologram of [false, true])
      for (const energy of [0, 359 * 65536, 360 * 65536, 360 * 65536 - 1]) {
        const { s, e, b } = setup();
        s.players[0].research = research ? [119] : []; e.hologram = hologram; e.energy = energy;
        assert.equal(+s.canIncineratorBeam(e, b), native(s, e, 60, 4), `beam gate ${research}/${hologram}/${energy}`); checks++;
      }
    for (const type of [6, 12]) for (let facing = 0; facing < 16; facing++)
      for (const full of [false, true]) for (const charged of [false, true]) {
        const { s, e, b } = setup(type); e.dir1 = facing; e.cooldowns[0] = 17;
        if (!charged) e.energy = 0;
        const expected = native(s, e, 60, 1, Buffer.alloc(0), full);
        if (full) s.effects = Array(4094).fill({});
        s.incineratorAction(e);
        const shot = s.projectiles[0], actual = [-1, e.order ? 0x45 : 1, e.goal.x, e.goal.y,
          e.dir1, e.wantDir1 ?? e.dir1, e.energy, e.cooldowns[0], +(!!e.fired), s.seed, +!!shot];
        if (shot) actual.push(shot.type, shot.attack, shot.tx, shot.ty, shot.mx, shot.my,
          shot.gx, shot.gy, shot.pixelX, shot.pixelY);
        assert.deepEqual(actual, expected, `beam action ${type}/${facing}/${full}/${charged}`); checks++;
      }
    for (const position of [[25, 25], [10, 20], [22, 10]]) for (const facing of [0, 5, 11])
      for (const paralysis of [0, 2]) {
        const { s, e, b } = setup(); s.restoreUnit(b, ...position);
        e.dir = facing; e.dir1 = facing; e.paralysis = paralysis; b.owner = 0; b.paralysis = 65535;
        s.seed = 1;
        const expected = native(s, e, 60, 5, moveData);
        // Isolate the same native fast dispatcher, with unrelated slow systems disabled.
        s.knowledgeTick = () => {}; s.slowTick = () => s.paralysisTick(e);
        for (let i = 0; i < expected.length; i++) {
          s.tick();
          const c = s.cellOf(e), a = s.occupiedCell(e), t = s.type(e);
          const actual = [e.order ? 0x45 : 1, e.goal.x, e.goal.y,
            Math.round(e.x * 48 + t.drawX), Math.round(e.y * 24 + t.drawY),
            e.dir, e.dir1, e.pathStatus === 3 ? e.mv ?? 0 : 0, e.pathStatus, a.x, a.y, c.x, c.y, e.paralysis ?? 0, e.energy, e.cooldowns[0], s.seed];
          if (expected[i][8] !== 3) expected[i][7] = 0; // Completed curve byte is inactive.
          assert.deepEqual(actual, expected[i], `beam journey ${position}/${facing}/${paralysis} tick ${i + 1}`); checks++;
        }
        assert.equal(e.order, null);
      }
    for (const kind of ['move', 'attackMove', 'hold', 'patrol', 'harass'])
      for (const phase of ['engage', 'recover']) for (const mode of [-1, 0, 1, 2])
        for (const reverse of [false, true]) for (const index of [0, 1, 3, 4]) {
          const { s, e } = setup(), routeBytes = Buffer.alloc(9 * 12 * 201),
            flags = mode < 0 ? 255 : reverse ? 128 : 0;
          for (const [i, point] of [[6, 5], [8, 6], [15, 8], [20, 12]].entries()) {
            s.appendRoutePoint(0, ...point); routeBytes[i * 2] = point[0]; routeBytes[i * 2 + 1] = point[1];
          }
          s.setRouteMode(0, Math.max(0, mode)); routeBytes[198] = Math.max(0, mode); routeBytes[199] = 4;
          e.order = { kind, phase, origin: { x: 4, y: 5 }, x: 12, y: 14, routeFlags: flags, routeIndex: index };
          e.goal = { x: 12, y: 14 };
          const expected = native(s, e, 63, 0, routeBytes), actual = s.incineratorContinuation(e).map(c => [
            { move: 2, attackMove: 3, patrol: 0x13, harass: 0x19 }[c.kind], c.x, c.y, c.returnLeg ? 1 : 0, c.routeFlags,
          ]);
          assert.deepEqual(actual, expected, `beam continuation ${kind}/${phase}/${mode}/${reverse}/${index}`); checks++;
        }
    console.log(`${checks} native/JavaScript Beam and path-cost comparisons passed.`);
  }
  if (process.argv.includes('--beam-costs-only')) process.exit(0);
  if (process.argv.length <= 3 || process.argv.includes('--energy-steal-only')) {
    let decisions = 0,
      attachments = 0,
      charges = 0,
      cleanups = 0,
      commands = 0,
      journeys = 0;
    const setup = (type = 12, owner = 1) => {
      const s = orderFixture(),
        e = s.add(27, 0, 10, 10, { dir: 0 }),
        b = s.add(type, owner, 16, 16);
      s.add(164, 0, 1, 1);
      s.initResearch(researchRecords);
      s.players[0].research.push(112, 113);
      e.order = { kind: 'energySteal', targetId: b.id, x: b.x, y: b.y };
      s.pathTo(e, e.order);
      s.updatePower();
      return { s, e, b };
    };
    const native = (s, e, b, mode) => {
      const bytes = decisionInput(s, e, null),
        G = s.grids(),
        g = G.of[b.id] ?? 0,
        grid = Buffer.alloc(16);
      [g, G.dem[b.id] ?? 0, G.supply[g], G.demand[g]].forEach((v, i) =>
        grid.writeUInt32LE(v, i * 4),
      );
      bytes.writeUInt32LE(mode, 32);
      fs.writeFileSync(input, Buffer.concat(mode === 5 ? [bytes, grid, moveData] : [bytes, grid]));
      return JSON.parse(execFileSync(probe, [exe, input, '59'], { timeout: 5000 }));
    };
    const state = (s, e, b, result, phase = e.plugged ? 0x44 : 0x43) => {
      const fx = s.effects.find(f => f.leechSource === e.id),
        G = s.grids(),
        g = G.of[b.id] ?? 0;
      return [
        result,
        phase,
        e.goal.x,
        e.goal.y,
        e.dir,
        e.wantDir ?? e.dir,
        b.leeches ?? 0,
        e.energy ?? 0,
        +!!fx,
        G.demand[g],
        G.dem[b.id] ?? 0,
        fx ? Math.round((fx.x + 0.5) * 48 + s.types.get(164).drawX) : 0,
        fx ? Math.round((fx.y + 0.5) * 24 + s.types.get(164).drawY) : 0,
        fx?.anim ?? 0,
        fx?.anim ?? 0,
        s.seed,
      ];
    };
    for (const type of [12, 18, 22, 36, 40, 47, 63])
      for (const variant of [
        'far',
        'near',
        'reserved',
        'blocked',
        'attached',
        'dead',
        'construction',
        'demolish',
      ]) {
        const { s, e, b } = setup(type),
          entrances = (s.type(b).footprintMask ?? []).flatMap((v, i) =>
            v >= 2 && v <= 4 ? [{ x: b.x - 3 + (i >> 3), y: b.y - 4 + (i & 7) }] : [],
          );
        if (['near', 'reserved'].includes(variant) && entrances.length) {
          Object.assign(e, entrances[0]);
          if (variant === 'reserved') {
            e.occ = { x: e.x - 1, y: e.y };
            e.next = { x: e.x, y: e.y };
            e.mv = 4;
          }
          s.syncUnitCells(e);
        }
        if (variant === 'blocked') for (const c of entrances) s.add(6, 0, c.x, c.y);
        if (variant === 'attached') {
          e.plugged = b.id;
          b.leeches = 1;
          s.addLeechEffect(e);
        }
        if (variant === 'dead') b.hp = 0;
        if (variant === 'construction') b.constructionSite = true;
        if (variant === 'demolish') b.demolishing = true;
        const expected = native(s, e, b, 0),
          actual = state(s, e, b, s.orderDecision(e));
        // Existing effects are represented by a placeholder in decision-only fixtures.
        const decisionFields = values => [...values.slice(0, 11), values[15]];
        assert.deepEqual(
          decisionFields(actual),
          decisionFields(expected),
          `Energy Steal decision ${type}/${variant}`,
        );
        decisions++;
      }
    for (const position of [
      [14, 14],
      [18, 14],
      [14, 18],
      [18, 18],
      [16, 16],
    ])
      for (const dir of [0, 2, 6, 10, 14, 15]) {
        const { s, e, b } = setup();
        Object.assign(e, { x: position[0], y: position[1], dir, wantDir: dir });
        s.syncUnitCells(e);
        const expected = native(s, e, b, 1);
        s.energyStealArrival(e);
        assert.deepEqual(
          state(s, e, b, -1),
          expected,
          `Energy Steal attachment ${position}/${dir}`,
        );
        attachments++;
      }
    for (const nova of [false, true])
      for (const hpQuarter of [0, 1, 2, 3, 4])
        for (const supply of [0, 1, 200, 600, 1000])
          for (const energy of [0, 250 * 65536 - 1, 250 * 65536, 251 * 65536]) {
            const { s, e, b } = setup();
            e.plugged = b.id;
            b.leeches = 1;
            e.energy = energy;
            b.hp = Math.floor((b.maxHp * hpQuarter) / 4);
            s.players[0].research = nova ? [112, 113] : [112];
            const G = s.grids(),
              g = G.of[b.id];
            G.dem[b.id] = 600;
            G.demand[g] = 600;
            G.supply[g] = supply;
            const expected = native(s, e, b, 2);
            s.energyStealTick(e);
            assert.equal(
              e.energy,
              expected[7],
              `Energy Steal charge ${nova}/${hpQuarter}/${supply}/${energy}`,
            );
            charges++;
          }
    for (const originalOwner of [0, 1])
      for (const nova of [false, true])
        for (const [demand, total, supply] of [
          [0, 0, 0],
          [601, 1801, 700],
          [65535, 65535, 65535],
        ]) {
          const { s, e, b } = setup();
          e.originalOwner = originalOwner;
          e.plugged = b.id;
          e.energy = 0;
          s.players[originalOwner].research = nova ? [112, 113] : [112];
          const G = s.grids(),
            g = G.of[b.id];
          G.dem[b.id] = demand;
          G.demand[g] = total;
          G.supply[g] = supply;
          const expected = native(s, e, b, 2);
          s.energyStealTick(e);
          assert.equal(
            e.energy,
            expected[7],
            `Energy Steal grid arithmetic ${originalOwner}/${nova}/${demand}/${total}/${supply}`,
          );
          charges++;
        }
    for (const attached of [false, true])
      for (const leeches of [1, 2, 255]) {
        const { s, e, b } = setup();
        b.leeches = leeches;
        if (attached) {
          e.plugged = b.id;
          s.addLeechEffect(e);
        }
        const expected = native(s, e, b, 3),
          phase = attached ? 0x44 : 0x43;
        s.cleanupOrder(e);
        assert.deepEqual(state(s, e, b, -1, phase), expected);
        cleanups++;
      }
    for (const type of [6, 12, 36, 63, 257])
      for (const owner of [0, 1, 8])
        for (const originalOwner of [0, 1])
          for (const researched of [false, true])
            for (const hologram of [false, true])
              for (const duplicate of [false, true]) {
                const { s, e, b } = setup(type, owner);
                e.originalOwner = originalOwner;
                e.hologram = hologram;
                s.players[originalOwner].research = researched ? [112] : [];
                if (!duplicate) {
                  e.order = { kind: 'hold' };
                }
                assert.equal(
                  +!!s.canEnergySteal(e, b),
                  native(s, e, b, 4),
                  `Energy Steal gate ${type}/${owner}/${originalOwner}/${researched}/${hologram}/${duplicate}`,
                );
                commands++;
              }
    for (const dir of [0, 4, 9, 15])
      for (const from of [
        [10, 10],
        [22, 10],
        [21, 23],
      ])
        for (const paralysis of [0, 4]) {
          const { s, e, b } = setup(12, 0);
          Object.assign(e, { x: from[0], y: from[1], dir, wantDir: dir, paralysis });
          s.syncUnitCells(e);
          s.pathTo(e, e.order);
          const expected = native(s, e, b, 5),
            t = s.type(e);
          for (const [index, frame] of expected.entries()) {
            s.tick();
            const actual = s.occupiedCell(e),
              reserved = s.cellOf(e);
            if (frame[8] !== 3) frame[7] = 0; // Completed curve byte is inactive.
            assert.deepEqual(
              [
                e.plugged ? 0x44 : 0x43,
                e.goal.x,
                e.goal.y,
                Math.round(e.x * 48 + t.drawX),
                Math.round(e.y * 24 + t.drawY),
                e.dir,
                e.wantDir ?? e.dir,
                e.pathStatus === 3 ? (e.mv ?? 0) : 0,
                e.pathStatus,
                actual.x,
                actual.y,
                reserved.x,
                reserved.y,
                e.paralysis ?? 0,
                b.leeches ?? 0,
                +!!e.plugged,
              ],
              frame,
              `Energy Steal journey ${from}/${dir}/${paralysis} tick ${index + 1}`,
            );
          }
          assert.equal(e.plugged, b.id);
          journeys++;
        }
    console.log(
      `${decisions} native/JavaScript Energy Steal decisions passed (footprints, reserved cells, attachment and invalid targets).`,
    );
    console.log(
      `${attachments} native/JavaScript Energy Steal attachments passed (quadrant facing, persistent effect, grid demand and RNG).`,
    );
    console.log(
      `${charges} native/JavaScript Energy Steal charge comparisons passed (Nova, HP quarters, grid supply and energy cap).`,
    );
    console.log(
      `${cleanups} native/JavaScript Energy Steal cleanups passed (approach, attached, shared demand and effect removal).`,
    );
    console.log(
      `${commands} native/JavaScript Energy Steal command gates passed (building types, owners, research, holograms and duplicates).`,
    );
    console.log(
      `${journeys} native/JavaScript Energy Steal journeys passed (every movement tick through footprint arrival, turn and attachment).`,
    );
  }
  if (process.argv.includes('--energy-steal-only')) {
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit(0);
  }
  if (process.argv.length <= 3 || process.argv.includes('--airstrike-only')) {
    let decisions = 0,
      charges = 0,
      cleanups = 0,
      drops = 0,
      commands = 0,
      flights = 0;
    const setup = (phase = 'outbound') => {
      const s = orderFixture(),
        e = s.add(8, 0, 15, 15, { alt: 0, dir: 4 });
      s.initResearch(researchRecords);
      s.players[0].research.push(34);
      e.airstrikeCharge = 100 * 65536;
      e.order = { kind: 'airstrike', phase, x: 20, y: 15, origin: { x: 5, y: 6 }, dropped: 0 };
      s.pathTo(e, e.order);
      return { s, e };
    };
    const state = (e, result) => [
      result,
      e.order.phase === 'outbound' ? 0x2b : e.order.phase === 'return' ? 0x2c : 1,
      e.goal.x,
      e.goal.y,
      e.order.origin.x,
      e.order.origin.y,
      e.order.dropped,
      e.airstrikeCharge,
      +!!e.movementCheckpoint,
      +!!e.pathInterrupted,
    ];
    const native = (s, e, mode) => {
      const bytes = decisionInput(s, e, null);
      bytes.writeUInt32LE(mode, 32);
      fs.writeFileSync(input, mode === 5 ? Buffer.concat([bytes, moveData]) : bytes);
      return JSON.parse(execFileSync(probe, [exe, input, '58'], { timeout: 5000 }));
    };
    for (const phase of ['outbound', 'return', 'other'])
      for (const distance of [0, 1, 2, 3, 5, 6])
        for (const reserved of [0, 1])
          for (const moving of [false, true])
            for (const checkpoint of [false, true])
              for (const interrupted of [false, true])
                for (const dropped of [0, 1, 2, 3]) {
                  const { s, e } = setup(phase);
                  e.order.x = 15 + distance;
                  e.order.dropped = dropped;
                  e.movementCheckpoint = checkpoint;
                  e.pathInterrupted = interrupted;
                  e.pathStatus = moving ? 3 : 0;
                  if (reserved) {
                    e.mv = 4;
                    e.occ = { x: 15, y: 15 };
                    e.next = { x: 16, y: 15 };
                  }
                  s.pathTo(e, e.order);
                  s.syncUnitCells(e);
                  const expected = native(s, e, 0),
                    actual = s.orderDecision(e);
                  assert.deepEqual(
                    state(e, actual),
                    expected,
                    JSON.stringify({
                      phase,
                      distance,
                      reserved,
                      moving,
                      checkpoint,
                      interrupted,
                      dropped,
                    }),
                  );
                  decisions++;
                }
    for (const maint of [0, 1, 25, 100])
      for (const charge of [0, 123, 100 * 65536 - 1, 100 * 65536])
        for (const paralysis of [0, 1, 65535]) {
          const { s, e } = setup();
          Object.assign(e, { maint, airstrikeCharge: charge, paralysis });
          const expected = native(s, e, 1);
          s.chargeAirstrike(e);
          assert.deepEqual(state(e, -1), expected);
          charges++;
        }
    for (const phase of ['outbound', 'return'])
      for (const dropped of [0, 1, 2, 3])
        for (const charge of [0, 123, 100 * 65536 - 1, 100 * 65536]) {
          const { s, e } = setup(phase);
          e.order.dropped = dropped;
          e.airstrikeCharge = charge;
          const expected = native(s, e, 2);
          s.cleanupAirstrike(e);
          assert.deepEqual(state(e, -1), expected);
          cleanups++;
        }
    for (const y of [1, 15, 29, 30])
      for (const direction of [0, 4, 9, 15])
        for (const fraction of [0, 0.5]) {
          const { s, e } = setup();
          Object.assign(e, {
            x: 15 + fraction,
            y: y + fraction,
            dir: direction,
            mv: 4,
            occ: { x: 15, y },
            next: { x: 16, y },
          });
          s.add(72, 0, 1, 1);
          s.syncUnitCells(e);
          const expected = native(s, e, 3);
          s.dropAirstrikeBomb(e);
          const p = s.projectiles.at(-1);
          assert.deepEqual(
            [p.mx, p.my, p.gx, p.gy, p.tx, p.ty, p.attack, 4, p.dir, p.pixelX, p.pixelY, s.seed],
            expected,
          );
          drops++;
        }
    for (const originalOwner of [0, 1])
      for (const researched of [false, true])
        for (const hologram of [false, true])
          for (const dropped of [0, 1])
            for (const charge of [0, 100 * 65536 - 1, 100 * 65536])
              for (const distance of [0, 2, 3, 8]) {
                const { s, e } = setup();
                e.originalOwner = originalOwner;
                e.hologram = hologram;
                e.order.dropped = dropped;
                e.airstrikeCharge = charge;
                e.order.x = 15 + distance;
                s.players[originalOwner].research = researched ? [34] : [];
                s.pathTo(e, e.order);
                assert.equal(+s.canAirstrike(e, e.order), native(s, e, 4));
                commands++;
              }
    for (const direction of [0, 4, 9, 15])
      for (const destination of [
        { x: 25, y: 15 },
        { x: 15, y: 25 },
        { x: 6, y: 6 },
      ])
        for (const paralysis of [0, 4]) {
          const { s, e } = setup();
          e.dir = e.wantDir = direction;
          e.paralysis = paralysis;
          Object.assign(e.order, destination, { origin: { x: 15, y: 15 } });
          s.pathTo(e, e.order);
          const expected = native(s, e, 5),
            origin = e.order.origin;
          let lastOrigin = origin;
          for (const [index, frame] of expected.entries()) {
            s.tick();
            if (e.order) lastOrigin = e.order.origin;
            const order = e.order,
              c = s.cellOf(e),
              actual = s.occupiedCell(e),
              t = s.type(e);
            // Native retains its completed curve byte while stationary;
            // the port clears it. It becomes live again only in pathStatus 3.
            if (frame[15] !== 3) frame[14] = 0;
            assert.deepEqual(
              [
                +(order?.kind === 'airstrike'),
                order?.phase === 'outbound' ? 0x2b : order?.phase === 'return' ? 0x2c : 1,
                e.goal.x,
                e.goal.y,
                lastOrigin.x,
                lastOrigin.y,
                order?.dropped ?? 0,
                e.airstrikeCharge,
                +!!e.movementCheckpoint,
                +!!e.pathInterrupted,
                Math.round(e.x * 48 + t.drawX),
                Math.round(e.y * 24 + t.drawY),
                e.dir,
                e.wantDir ?? e.dir,
                e.pathStatus === 3 ? (e.mv ?? 0) : 0,
                e.pathStatus,
                actual.x,
                actual.y,
                c.x,
                c.y,
                e.paralysis ?? 0,
              ],
              frame,
              `Airstrike flight ${direction}, ${JSON.stringify(destination)}, paralysis ${paralysis}, tick ${index + 1}`,
            );
          }
          assert.equal(e.order, null);
          flights++;
        }
    console.log(
      `${decisions} native/JavaScript Airstrike decisions passed (outbound/return, actual/reserved cells, checkpoints, interruption and bomb count).`,
    );
    console.log(
      `${charges} native/JavaScript Airstrike charge comparisons passed (maintenance, full meter, paralysis).`,
    );
    console.log(
      `${cleanups} native/JavaScript Airstrike cancellations passed (partial salvo, charge and both phases).`,
    );
    console.log(
      `${drops} native/JavaScript Airstrike bomb spawns passed (pixels, impact cell, map edge, facing, damage and RNG).`,
    );
    console.log(
      `${commands} native/JavaScript Airstrike command gates passed (charge, distance, holograms, partial strikes and research owner).`,
    );
    console.log(
      `${flights} native/JavaScript Airstrike flights passed (every tick through return, movement, checkpoints, salvo, charge and paralysis).`,
    );
  }
  if (process.argv.includes('--airstrike-only')) {
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit(0);
  }
  if (
    ![
      '--transport-only',
      '--worker-cleanup-only',
      '--mines-only',
      '--freeze-only',
      '--paralysis-only',
    ].some(flag => process.argv.includes(flag))
  ) {
    let spawns = 0,
      triggers = 0,
      reveals = 0,
      landTriggers = 0;
    for (const freeze of [false, true])
      for (const radar of [false, true])
        for (const owner of [0, 1, 8])
          for (const seed of [1, 17, 12345, 2147483646]) {
            const s = orderFixture(),
              helper = s.add(freeze ? 205 : 79, owner, 5, 5);
            s.initResearch(researchRecords);
            if (radar && owner < 8) s.players[owner].research = [29];
            helper.order = { kind: 'hold' };
            s.pathTo(helper, { x: 5, y: 5 });
            s.seed = seed;
            s.mines = [{ owner, x: 15, y: 15, revealed: true }];
            fs.writeFileSync(input, decisionInput(s, helper, null));
            const native = JSON.parse(execFileSync(probe, [exe, input, '55'], { timeout: 5000 })),
              m = s.spawnMine({ owner, x: 15, y: 15, freeze });
            assert.deepEqual(
              [
                1,
                (s.minedCell(15, 15) ? 0x20000000 : 0) |
                  (s.mineCellRevealed(15, 15) ? 0x40000000 : 0),
                m.radar,
                m.timer,
                s.seed,
              ],
              native,
              `Mine spawn freeze ${freeze}, radar ${radar}, owner ${owner}, seed ${seed}`,
            );
            spawns++;
          }
    for (const type of [-1, 0, 6, 9, 18, 50, 55, 62, 255])
      for (const owner of [0, 1, 8])
        for (const phase of [0, 1, 2, 4, 6])
          for (const revealed of [false, true]) {
            const s = orderFixture(),
              helper = s.add(205, 0, 5, 5);
            s.initResearch(researchRecords);
            helper.order = { kind: 'hold' };
            s.pathTo(helper, { x: 5, y: 5 });
            const u =
              type < 0
                ? null
                : s.add(type, owner, 15, 15, {
                    alt: 0,
                    paralysis: 7,
                    mv: phase,
                    pathStatus: phase ? 3 : 0,
                  });
            if (u && s.type(u).kind === 1) s.refreshObstacles();
            const m = { owner: 0, x: 15, y: 15, freeze: true, revealed };
            s.mines = [m];
            fs.writeFileSync(input, decisionInput(s, helper, null));
            const native = JSON.parse(execFileSync(probe, [exe, input, '54'], { timeout: 5000 })),
              keep = s.triggerFreezeDevice(m);
            if (!keep) s.mines = [];
            assert.deepEqual(
              [
                +keep,
                u?.paralysis ?? 0,
                (s.minedCell(15, 15) ? 0x20000000 : 0) |
                  (s.mineCellRevealed(15, 15) ? 0x40000000 : 0),
                s.mineCount(0),
              ],
              native,
              `Freeze trigger type ${type}, owner ${owner}, phase ${phase}, revealed ${revealed}`,
            );
            triggers++;
          }
    for (const type of [-1, 0, 6, 9, 18, 55, 62])
      for (const owner of [0, 1, 8])
        for (const phase of [0, 4])
          for (const revealed of [false, true])
            for (const radar of [false, true])
              for (const damage of [1, 300]) {
                const s = orderFixture(),
                  helper = s.add(79, 0, 5, 5);
                s.initResearch(researchRecords);
                s.player = 7;
                if (radar) s.players[0].research = [29];
                helper.order = { kind: 'hold' };
                s.pathTo(helper, { x: 5, y: 5 });
                const u =
                  type < 0
                    ? null
                    : s.add(type, owner, 15, 15, {
                        hp: 10000,
                        alt: 0,
                        mv: phase,
                        pathStatus: phase ? 3 : 0,
                      });
                if (u && s.type(u).kind === 1) s.refreshObstacles();
                const m = { owner: 0, x: 15, y: 15, damage, revealed };
                s.mines = [m];
                const bytes = decisionInput(s, helper, null);
                bytes.writeUInt32LE(damage, 32);
                fs.writeFileSync(input, bytes);
                const native = JSON.parse(
                    execFileSync(probe, [exe, input, '57'], { timeout: 5000 }),
                  ),
                  keep = s.triggerLandMine(m);
                if (!keep) s.mines = [];
                assert.deepEqual(
                  [
                    +keep,
                    u?.hp ?? 0,
                    m.radar,
                    (s.minedCell(15, 15) ? 0x20000000 : 0) |
                      (s.mineCellRevealed(15, 15) ? 0x40000000 : 0),
                    s.mineCount(0),
                  ],
                  native,
                  `Land mine trigger type ${type}, owner ${owner}, phase ${phase}, revealed ${revealed}, radar ${radar}, damage ${damage}`,
                );
                landTriggers++;
              }
    for (const radius of [0, 1, 2, 6, 255])
      for (const delay of [0, 1, 6, 50]) {
        const s = orderFixture(),
          helper = s.add(84, 0, 5, 5),
          r = { owner: 0, x: 15, y: 15, r: radius, ticks: delay };
        helper.order = { kind: 'hold' };
        s.pathTo(helper, { x: 5, y: 5 });
        s.reveals = [r];
        const bytes = decisionInput(s, helper, null);
        bytes.writeUInt32LE(radius, 32);
        bytes.writeUInt32LE(delay, 36);
        fs.writeFileSync(input, bytes);
        const native = JSON.parse(execFileSync(probe, [exe, input, '56'], { timeout: 5000 })),
          frames = [];
        for (let tick = 0; tick < native.length; tick++) {
          s.tickFadingReveals();
          frames.push([s.reveals.length, r.ticks, r.r]);
        }
        assert.deepEqual(frames, native, `Fading sight radius ${radius}, delay ${delay}`);
        reveals++;
      }
    console.log(
      `${spawns} native/JavaScript mine/device spawn comparisons passed (occupancy, reveal clearing, radar radius, blink timer and RNG).`,
    );
    console.log(
      `${triggers} native/JavaScript Freeze Device triggers passed (actual occupancy, allies, neutrals, buildings, air, movement phases, revelation and civilian immunity).`,
    );
    console.log(
      `${landTriggers} native/JavaScript Land Mine triggers passed (actual occupancy, movement, revelation, radar, ownership, buildings, aircraft, civilian immunity and damage).`,
    );
    console.log(
      `${reveals} native/JavaScript fading sight sequences passed (every slow tick, shrinking radius and removal).`,
    );
  }
  if (process.argv.includes('--traps-only')) {
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit(0);
  }
  if (
    !['--transport-only', '--worker-cleanup-only', '--mines-only', '--freeze-only'].some(flag =>
      process.argv.includes(flag),
    )
  ) {
    let counters = 0,
      states = 0;
    for (const type of [0, 1, 2, 6, 8, 25, 31, 32, 49, 50])
      for (const duration of [0, 1, 2, 17, 65535]) {
        const s = orderFixture(),
          e = s.add(type, 0, 15, 15, { paralysis: duration });
        e.order = { kind: 'hold' };
        s.pathTo(e, { x: 15, y: 15 });
        fs.writeFileSync(input, decisionInput(s, e, null));
        const native = JSON.parse(execFileSync(probe, [exe, input, '52'], { timeout: 5000 })),
          frames = [];
        for (let tick = 0; tick < 40; tick++) {
          s.paralysisTick(e);
          frames.push(e.paralysis);
        }
        assert.deepEqual(frames, native, `Paralysis counter type ${type}, duration ${duration}`);
        counters++;
      }
    for (const phase of [0x53, 0x54, 0x55, 0x56])
      for (const duration of [0, 1, 2, 17, 65535])
        for (const facing of [0, 6, 15])
          for (const reapply of [false, true]) {
            const s = orderFixture(),
              e = s.add(25, 0, 15, 15, { dir: facing, paralysis: duration });
            s.initResearch(researchRecords);
            s.players[0].maintenanceSetting = 0;
            e.cooldowns = [7, 23];
            e.order = {
              kind: 'freezeDevices',
              x: 15,
              y: 15,
              freezeState: phase,
              progress: 0,
              ...(phase !== 0x53 && { animation: phase === 0x54 ? 2 : phase === 0x55 ? 3 : 4 }),
            };
            s.pathTo(e, e.order);
            const bytes = decisionInput(s, e, null);
            bytes.writeUInt32LE(s.players[0].credits, 32);
            bytes.writeUInt32LE(+reapply, 36);
            fs.writeFileSync(input, bytes);
            const native = JSON.parse(execFileSync(probe, [exe, input, '53'], { timeout: 5000 })),
              frames = [];
            for (let tick = 1; tick <= native.length; tick++) {
              if (reapply && tick === 7) s.setParalysis(e, 17);
              s.tick();
              frames.push([
                e.paralysis,
                e.order.freezeState,
                e.dir,
                e.wantDir ?? e.dir,
                e.turnWait ?? 0,
                e.order.animation ?? 15,
                e.order.progress,
                s.players[0].credits,
                ...e.cooldowns,
              ]);
            }
            assert.deepEqual(
              frames,
              native,
              `Paralysed Freeze phase ${phase}, duration ${duration}, facing ${facing}, reapply ${reapply}`,
            );
            states++;
          }
    console.log(
      `${counters} native/JavaScript paralysis counter sequences passed (mobile types, zero, expiry and 16-bit limits).`,
    );
    console.log(
      `${states} native/JavaScript paralysed Freeze Device sequences passed (full simulation ticks, every phase, replacement, cooldowns, turning, animation, payment and work).`,
    );
  }
  if (process.argv.includes('--paralysis-only')) {
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit(0);
  }
  if (
    !['--transport-only', '--worker-cleanup-only', '--mines-only'].some(flag =>
      process.argv.includes(flag),
    )
  ) {
    let decisions = 0,
      sequences = 0,
      cleanup = 0;
    const setup = (research = 'none', facing = 0) => {
      const s = orderFixture(),
        e = s.add(25, 0, 15, 15, { dir: facing, originalOwner: 1 });
      s.initResearch(researchRecords);
      if (research === 'original' || research === 'both') s.players[1].research = [27];
      if (research === 'controller' || research === 'both') s.players[0].research = [27];
      e.order = { kind: 'freezeDevices', x: 15, y: 15, progress: 0, freezeState: 0x53 };
      s.pathTo(e, { x: 15, y: 15 });
      return { s, e };
    };
    for (const count of [0, 99, 100])
      for (const state of [0x53, 0x54, 0x55, 0x56])
        for (const position of ['here', 'elsewhere', 'reserved', 'paralysed']) {
          const { s, e } = setup();
          e.order.freezeState = state;
          if (position === 'elsewhere') e.goal = { x: 16, y: 15 };
          if (position === 'reserved') {
            e.next = { x: 16, y: 15 };
            e.goal = { ...e.next };
          }
          if (position === 'paralysed') e.paralysis = 10;
          s.mines = Array.from({ length: count }, () => ({ owner: 0, x: 25, y: 25 }));
          const bytes = decisionInput(s, e, null);
          bytes.writeUInt32LE(count, 32);
          fs.writeFileSync(input, bytes);
          assert.equal(
            s.orderDecision(e),
            JSON.parse(execFileSync(probe, [exe, input, '49'], { timeout: 5000 })),
            `Freeze decision count ${count}, state ${state}, ${position}`,
          );
          decisions++;
        }
    for (const research of ['none', 'original', 'controller', 'both'])
      for (let facing = 0; facing < 16; facing++)
        for (const credits of [0, 249, 250, 1000]) {
          const { s, e } = setup(research, facing),
            frames = [];
          s.players[0].credits = credits;
          const bytes = decisionInput(s, e, null);
          bytes.writeUInt32LE(credits, 32);
          fs.writeFileSync(input, bytes);
          const native = JSON.parse(execFileSync(probe, [exe, input, '50'], { timeout: 5000 }));
          for (let tick = 1; tick <= 900; tick++) {
            if (tick % 3 === 0) s.freezeTick(e);
            s.freezeAction(e);
            s.turn(e);
            s.freezeAnimationTick(e);
            const o = e.order;
            frames.push([
              o ? 0x5c : 1,
              o?.freezeState ?? 1,
              e.dir,
              e.wantDir ?? e.dir,
              e.turnWait ?? 0,
              o?.animation ?? 15,
              o?.progress ?? 0,
              s.players[0].credits,
              o?.animation === undefined ? s.type(e).shadowPart : 255,
            ]);
            if (!o || (o.freezeState === 0x56 && o.animation & 8)) break;
          }
          assert.deepEqual(
            frames,
            native,
            `Freeze sequence ${research}, facing ${facing}, credits ${credits}`,
          );
          sequences++;
        }
    for (const state of [0x53, 0x54, 0x55, 0x56])
      for (const progress of [0, 1, 199])
        for (const dying of [false, true]) {
          const { s, e } = setup();
          e.order.freezeState = state;
          e.order.progress = progress;
          if (state !== 0x53) e.order.animation = state === 0x54 ? 2 : state === 0x55 ? 3 : 4;
          const credits = s.players[0].credits,
            bytes = decisionInput(s, e, null);
          bytes.writeUInt32LE(+dying, 36);
          fs.writeFileSync(input, bytes);
          const native = JSON.parse(execFileSync(probe, [exe, input, '51'], { timeout: 5000 }));
          s.cleanupOrder(e, dying);
          assert.deepEqual(
            [e.order.progress, s.players[0].credits - credits, 1, 0],
            native,
            `Freeze cleanup state ${state}, progress ${progress}, dying ${dying}`,
          );
          cleanup++;
        }
    console.log(
      `${decisions} native/JavaScript Freeze Device decisions passed (phases, mine limit, reserved/actual positions and paralysis).`,
    );
    console.log(
      `${sequences} native/JavaScript Freeze Device transformation sequences passed (every fast/slow tick, facing, payment, research, animation and work progress before deployment).`,
    );
    console.log(
      `${cleanup} native/JavaScript Freeze Device cleanup comparisons passed (all phases, work progress, refunds, death and part visibility).`,
    );
  }
  if (process.argv.includes('--freeze-only')) {
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit(0);
  }
  if (
    !process.argv.includes('--transport-only') &&
    !process.argv.includes('--worker-cleanup-only')
  ) {
    let decisions = 0,
      work = 0,
      cleanup = 0;
    for (let index = 0; index <= 4; index++)
      for (const position of ['far', 'first', 'last', 'reserved'])
        for (const variant of [
          'clear',
          'first-occupied',
          'all-occupied',
          'building',
          'rough',
          'excluded',
          'mined',
          'freeze',
          'reserved-only',
          'limit',
          'paralysed',
          'partial',
        ]) {
          const s = orderFixture(),
            e = s.add(
              0,
              0,
              position === 'far' ? 10 : position === 'last' ? 16 : 15,
              position === 'far' ? 10 : position === 'last' ? 16 : 15,
              { dir: 0 },
            );
          e.order = {
            kind: 'layMine',
            x: 15,
            y: 15,
            index,
            progress: variant === 'partial' ? 30 : 0,
          };
          s.pathTo(e, { x: 12, y: 12 });
          if (position === 'reserved') e.next = { x: 16, y: 15 };
          if (variant === 'first-occupied' || variant === 'all-occupied')
            for (let i = 0; i < (variant === 'all-occupied' ? 4 : 1); i++)
              s.add(6, 0, 15 + (i & 1), 15 + (i >> 1));
          if (variant === 'building') {
            s.add(18, 0, 15, 15);
            s.refreshObstacles();
          }
          if (variant === 'reserved-only') s.add(6, 0, 14, 14, { next: { x: 15, y: 15 } });
          if (variant === 'rough') {
            s.map.tiles[15 * 32 + 15] = 0x1000;
            s.terrain[15 * 32 + 15] = 1;
          }
          if (variant === 'excluded') s.constructionExclusions[15 * 32 + 15] = 1;
          if (variant === 'mined' || variant === 'freeze')
            s.mines = [{ owner: 0, x: 15, y: 15, freeze: variant === 'freeze' }];
          if (variant === 'limit')
            s.mines = Array.from({ length: 100 }, () => ({ owner: 0, x: 25, y: 25 }));
          if (variant === 'paralysed') e.paralysis = 5;
          s.refreshUnitCells();
          const bytes = decisionInput(s, e, null);
          bytes.writeUInt32LE(s.mineCount(0), 32);
          fs.writeFileSync(input, bytes);
          const native = JSON.parse(execFileSync(probe, [exe, input, '46'], { timeout: 5000 })),
            result = s.orderDecision(e);
          assert.deepEqual(
            [result, e.goal.x, e.goal.y, e.order.index, e.order.progress],
            native,
            `Mine decision index ${index}, ${position}, ${variant}`,
          );
          decisions++;
        }
    for (const research of ['none', 'original', 'controller', 'both']) {
      const setup = () => {
        const s = orderFixture(),
          e = s.add(0, 0, 15, 15, { originalOwner: 1 });
        s.initResearch(researchRecords);
        if (research === 'original' || research === 'both') s.players[1].research = [27];
        if (research === 'controller' || research === 'both') s.players[0].research = [27];
        e.order = { kind: 'layMine', x: 15, y: 15, index: 0, progress: 0 };
        s.pathTo(e, { x: 15, y: 15 });
        return { s, e };
      };
      for (const variant of [
        'start',
        'partial',
        'last-tick',
        'no-credits',
        'short-credits',
        'mined',
        'freeze',
        'moving',
        'reserved',
        'paralysed',
      ]) {
        const { s, e } = setup(),
          o = e.order;
        if (variant === 'partial') o.progress = 30;
        if (variant === 'last-tick') o.progress = s.mineDuration(e) - 1;
        if (variant === 'mined' || variant === 'freeze')
          s.mines = [{ owner: 0, x: 15, y: 15, freeze: variant === 'freeze' }];
        if (variant === 'moving') e.pathStatus = 3;
        if (variant === 'reserved') {
          e.next = { x: 16, y: 15 };
          e.goal = { x: 16, y: 15 };
        }
        if (variant === 'paralysed') e.paralysis = 10;
        s.players[0].credits =
          variant === 'no-credits' ? 0 : variant === 'short-credits' ? 99 : 1000;
        const bytes = decisionInput(s, e, null),
          initialMines = s.mineCount(0);
        bytes.writeUInt32LE(s.players[0].credits, 32);
        fs.writeFileSync(input, bytes);
        const native = JSON.parse(execFileSync(probe, [exe, input, '47'], { timeout: 5000 })),
          frames = [];
        for (let tick = 0; tick < 120; tick++) {
          s.mineTick(e);
          frames.push([
            e.order?.kind === 'layMine' ? 0x1e : 1,
            o.index,
            o.progress,
            s.players[0].credits,
            s.mineCount(0) - initialMines,
          ]);
          if (o.index !== 0 || e.order?.kind !== 'layMine') break;
        }
        assert.deepEqual(frames, native, `Mine work ${research}, ${variant}`);
        work++;
      }
      for (const progress of [0, 1, 74, 75, 99, 100, 101])
        for (const dying of [false, true]) {
          const { s, e } = setup();
          e.order.progress = progress;
          const credits = s.players[0].credits,
            bytes = decisionInput(s, e, null);
          bytes.writeUInt32LE(+dying, 36);
          fs.writeFileSync(input, bytes);
          const native = JSON.parse(execFileSync(probe, [exe, input, '48'], { timeout: 5000 }));
          s.cleanupOrder(e, dying);
          assert.deepEqual(
            [e.order.progress, s.players[0].credits - credits],
            native,
            `Mine cleanup ${research}, progress ${progress}, dying ${dying}`,
          );
          cleanup++;
        }
    }
    console.log(
      `${decisions} native/JavaScript mine placement decisions passed (four cells, occupants, reservations, terrain, exclusions, existing mines, paralysis and mine limit).`,
    );
    console.log(
      `${work} native/JavaScript mine work sequences passed (every slow tick, completion, payment, owner research, movement and paralysis).`,
    );
    console.log(
      `${cleanup} native/JavaScript mine cleanup comparisons passed (progress, current-owner research, refunds and death).`,
    );
  }
  if (process.argv.includes('--mines-only')) {
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit(0);
  }
  if (!process.argv.includes('--transport-only')) {
    let workerCleanup = 0;
    for (let typeId = 12; typeId <= 24; typeId++)
      for (const phase of [
        'construction',
        'repair',
        'demolition',
        'assist-approach',
        'demolish-approach',
      ])
        for (const count of [1, 2, 3])
          for (const variant of ['prepaid', 'unpaid-other-owner', 'dead-target', 'full-health']) {
            const s = orderFixture(),
              e = s.add(0, 0, 10, 10),
              t = s.types.get(typeId),
              construction = phase === 'construction',
              demolition = phase === 'demolition',
              working = !phase.endsWith('approach'),
              full = variant === 'full-health',
              target = s.add(typeId, variant === 'unpaid-other-owner' ? 1 : 0, 15, 15, {
                hp: variant === 'dead-target' ? 0 : full ? t.hp : Math.floor(t.hp / 2) - 10,
                progress: construction && !full ? 0.5 : 1,
                constructionSite: construction,
                demolishing: demolition,
                prepaid: variant !== 'unpaid-other-owner',
                buildFixed: construction ? t.hp * (full ? 256 : 128) : 77,
                buildPaid: Math.floor(t.cost * (full ? 1 : 0.5)),
                constructionWorkers: count,
                demolitionWorkers: count,
                ordersEnabled: !demolition,
              });
            e.order = {
              kind: construction ? 'build' : phase.startsWith('demoli') ? 'demolish' : 'repair',
              targetId: target.id,
              working,
              constructing: construction,
            };
            s.pathTo(e, target);
            const credits = s.players.map(p => p.credits);
            fs.writeFileSync(input, decisionInput(s, e, null));
            const native = JSON.parse(execFileSync(probe, [exe, input, '45'], { timeout: 5000 }));
            s.cleanupOrder(e);
            assert.deepEqual(
              [
                target.hp <= 0
                  ? 3
                  : target.demolishing
                    ? 0x11
                    : s.isConstructionSite(target)
                      ? 0xc
                      : 1,
                +target.prepaid,
                target.buildFixed,
                target.buildPaid,
                target.constructionWorkers,
                target.demolitionWorkers,
                s.players[0].credits - credits[0],
                s.players[1].credits - credits[1],
                +!e.order.working,
                +e.order.working,
                +(target.ordersEnabled !== false),
              ],
              native,
              `Worker cleanup ${typeId}, ${phase}, count ${count}, ${variant}`,
            );
            workerCleanup++;
          }
    console.log(
      `${workerCleanup} native/JavaScript Builder cleanup comparisons passed (shared counts, prepaid refunds, owners, dead targets, full-health sites and crane visibility).`,
    );
  }
  if (process.argv.includes('--worker-cleanup-only')) {
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit(0);
  }
  const transportSnapshot = (s, e) => {
    if (!e) return [0, 0, 0, 0, 0, 0, 0];
    const o = e.order,
      carrier = o?.kind === 'board' ? s.byId(o.targetId) : e,
      twister = carrier?.type === 32,
      at = e.carriedBy ? { x: 0, y: 0 } : (e.goal ?? s.cellOf(e)),
      code = e.carriedBy
        ? 0
        : ({
            pickup: twister ? 0x41 : 0x14,
            board: twister ? 0x42 : 0x15,
            unload: twister ? 0x43 : 0x16,
          }[o?.kind] ?? 1),
      state =
        e.hp <= 0
          ? 3
          : e.carriedBy
            ? 0
            : o?.kind === 'board'
              ? twister
                ? 0x3d
                : 0x23
              : o?.kind === 'pickup'
                ? twister
                  ? o.phase === 'loaded'
                    ? 0x51
                    : 0x3c
                  : ({ lower: 0x21, rise: 0x22 }[o.phase] ?? 0x20)
                : o?.kind === 'unload'
                  ? twister
                    ? 0x3e
                    : ({ lower: 0x25, rise: 0x26 }[o.phase] ?? 0x24)
                  : 1;
    return [code, state, o?.targetId ?? 0, at.x, at.y, e.pathStatus, +(e.ordersEnabled !== false)];
  };
  let transportDecisions = 0;
  for (const typeId of [8, 32])
    for (const kind of ['pickup', 'board'])
      for (const position of ['far', 'exact', 'side', 'north-edge', 'south-edge', 'reserved'])
        for (const variant of [
          'normal',
          'idle-partner',
          'other-partner',
          'foreign',
          'full',
          'weight',
          'extra-load',
          'original-research',
          'controller-research',
          'disabled',
          'disabled-idle',
          'dead',
          'removed',
          'lower',
          'rise',
          'old-near',
          'old-far',
          'missing',
        ]) {
          // Passenger orders always reference a carrier. The native function
          // dereferences entity zero's null type for an impossible target zero.
          if (kind === 'board' && variant === 'missing') continue;
          const s = orderFixture();
          s.initResearch(researchRecords);
          const e = s.add(kind === 'pickup' ? typeId : 0, 0, 10, 10, { alt: 0 }),
            target = s.add(kind === 'pickup' ? 0 : typeId, 0, 10, kind === 'pickup' ? 12 : 8, {
              alt: 0,
            }),
            c = kind === 'pickup' ? e : target,
            u = kind === 'pickup' ? target : e;
          if (position === 'far') Object.assign(u, { x: 20, y: 20 });
          if (position === 'side') u.x++;
          if (position === 'north-edge') {
            c.y = 1;
            u.y = 1;
          }
          if (position === 'south-edge') {
            c.y = 30;
            u.y = 30;
          }
          if (position === 'reserved') {
            Object.assign(u, {
              x: 19.5,
              y: 19.5,
              occ: { x: 19, y: 19 },
              next: { x: c.x, y: c.y + 2 },
              mv: 2,
              pathStatus: 3,
            });
          }
          c.order = { kind: 'pickup', targetId: u.id, phase: 'approach' };
          u.order = { kind: 'board', targetId: c.id, phase: 'approach' };
          s.pathTo(c, s.transportDock(u, -2));
          s.pathTo(u, s.transportDock(c, 2));
          if (variant === 'idle-partner') target.order = null;
          if (variant === 'other-partner')
            target.order.targetId = s.add(e.type, 0, 6, 6, { alt: 0 }).id;
          if (variant === 'foreign') target.owner = 1;
          if (variant === 'full') {
            for (let n = 0; n < s.type(c).ability.data[2]; n++)
              (c.passengers ??= []).push(s.add(0, 0, 5, 5, { carriedBy: c.id }).id);
          }
          if (variant === 'weight' || variant === 'extra-load') {
            for (let n = 0; n < 3; n++)
              (c.passengers ??= []).push(s.add(7, 0, 5, 5, { carriedBy: c.id }).id);
            if (variant === 'extra-load') s.players[0].research.push(typeId === 8 ? 32 : 109);
          }
          if (variant === 'original-research' || variant === 'controller-research') {
            c.originalOwner = 1;
            s.players[variant === 'original-research' ? 1 : 0].research.push(110);
          }
          if (variant === 'disabled' || variant === 'disabled-idle') target.ordersEnabled = false;
          if (variant === 'disabled-idle') target.order = null;
          if (variant === 'dead') target.hp = 0;
          if (variant === 'removed') target.carriedBy = 999;
          if (variant === 'lower' || variant === 'rise') c.order.phase = variant;
          if (variant === 'old-near' || variant === 'old-far') {
            target.order = null;
            s.pathTo(c, variant === 'old-near' ? s.cellOf(c) : { x: 29, y: 29 });
          }
          if (variant === 'missing') e.order.targetId = 0;
          s.refreshUnitCells();
          s.initStaticDirections();
          fs.writeFileSync(input, decisionInput(s, e, null));
          const label = `transport ${typeId} ${kind} ${position} ${variant}`;
          let native;
          try {
            native = JSON.parse(execFileSync(probe, [exe, input, '42'], { timeout: 5000 }));
          } catch (error) {
            throw new Error(label, { cause: error });
          }
          const partner = s.byId(e.order.targetId),
            result = s.orderDecision(e);
          assert.equal(result, native.result, `${label}: decision`);
          assert.deepEqual(
            [transportSnapshot(s, e), transportSnapshot(s, partner)],
            native.units,
            `${label}: reciprocal order/goal`,
          );
          transportDecisions++;
        }
  console.log(
    `${transportDecisions} native/JavaScript transport decisions passed (rendezvous, map edges, reciprocal commands, capacity, research ownership and transition states).`,
  );
  let unloading = 0;
  for (const typeId of [8, 32])
    for (const research of ['none', 'original', 'controller'])
      for (const cargo of ['all', 'selected', 'absent', 'empty'])
        for (const variant of [
          'clear',
          'distant',
          'ground',
          'air',
          'reserved-air',
          'rough-ground',
          'rough-air',
          'edge',
          'lower',
          'rise',
        ]) {
          const s = orderFixture();
          s.initResearch(researchRecords);
          const e = s.add(typeId, 0, 10, 10, { alt: 0, originalOwner: 1 }),
            u = s.add(0, 0, 10, 10, { carriedBy: e.id, ordersEnabled: false });
          e.passengers = cargo === 'empty' ? [] : [u.id];
          e.order = {
            kind: 'unload',
            phase: ['lower', 'rise'].includes(variant) ? variant : 'approach',
            targetId: cargo === 'selected' ? u.id : cargo === 'absent' ? 999 : 0,
            x: 10,
            y: 10,
          };
          if (research !== 'none') s.players[research === 'original' ? 1 : 0].research.push(110);
          if (variant === 'distant') e.order.x = 20;
          if (variant === 'edge') {
            e.order.x = 30;
            e.order.y = 30;
          }
          if (variant === 'ground') s.add(6, 0, 10, 12);
          if (variant === 'air') s.add(9, 0, 10, 10, { alt: 0 });
          if (variant === 'reserved-air')
            s.add(9, 0, 11, 10, { alt: 0, next: { x: 10, y: 10 }, mv: 2 });
          if (variant === 'rough-ground') s.map.tiles[12 * 32 + 10] = 0x1000;
          if (variant === 'rough-air') s.map.tiles[10 * 32 + 10] = 0x3000;
          s.buildTerrain();
          s.refreshUnitCells();
          s.initStaticDirections();
          s.pathTo(e, e.order);
          fs.writeFileSync(input, decisionInput(s, e, null));
          const label = `unload ${typeId} research ${research} cargo ${cargo} ${variant}`,
            native = JSON.parse(execFileSync(probe, [exe, input, '42'], { timeout: 5000 })),
            partner = s.byId(e.order.targetId),
            result = s.orderDecision(e);
          assert.equal(result, native.result, `${label}: decision`);
          assert.deepEqual(
            [transportSnapshot(s, e), transportSnapshot(s, partner)],
            native.units,
            `${label}: destination`,
          );
          unloading++;
        }
  console.log(
    `${unloading} native/JavaScript unload decisions passed (selected cargo, empty carriers, dock obstacles/reservations, map edges and original-owner research).`,
  );
  let transportStops = 0;
  for (const typeId of [8, 32])
    for (const kind of ['pickup', 'board'])
      for (const phase of typeId === 8 ? ['approach', 'lower', 'rise'] : ['approach', 'loaded'])
        for (const partnerOrder of ['matching', 'different-target', 'idle'])
          for (const moving of [false, true]) {
            const s = orderFixture(),
              e = s.add(kind === 'pickup' ? typeId : 0, 0, 10, 10, { alt: 0 }),
              target = s.add(kind === 'pickup' ? 0 : typeId, 0, 12, 12, { alt: 0 }),
              other = s.add(e.type, 0, 20, 20, { alt: 0 }),
              c = kind === 'pickup' ? e : target,
              u = kind === 'pickup' ? target : e;
            c.order = { kind: 'pickup', phase, targetId: u.id };
            u.order = { kind: 'board', targetId: c.id };
            if (partnerOrder === 'idle') target.order = null;
            if (partnerOrder === 'different-target') target.order.targetId = other.id;
            if (moving) {
              e.pathStatus = target.pathStatus = 3;
              Object.assign(e, { next: { x: 11, y: 10 }, mv: 2, occ: { x: 10, y: 10 } });
            }
            s.pathTo(e, { x: 15, y: 15 });
            s.pathTo(target, { x: 16, y: 16 });
            s.refreshUnitCells();
            fs.writeFileSync(input, decisionInput(s, e, null));
            const native = JSON.parse(execFileSync(probe, [exe, input, '43'], { timeout: 5000 }));
            s.stopOrder(e);
            assert.deepEqual(
              [transportSnapshot(s, e), transportSnapshot(s, target)],
              native.units,
              `transport Stop ${typeId} ${kind} ${phase} ${partnerOrder} moving ${moving}`,
            );
            transportStops++;
          }
  console.log(
    `${transportStops} native/JavaScript transport cancellations passed (matching partners, movement reservations, descent/ascent and completed Twister loading).`,
  );
  let transportActions = 0;
  for (const typeId of [8, 32])
    for (const passengerType of [0, 6, 26, 31])
      for (const kind of ['pickup', 'unload'])
        for (const started of [false, true]) {
          const s = orderFixture(),
            e = s.add(typeId, 0, 10, 10, { alt: started && typeId === 8 ? 12 : 0 }),
            u = s.add(passengerType, 0, 10, 12);
          s.initResearch(researchRecords);
          e.order = {
            kind,
            targetId: kind === 'pickup' ? u.id : 0,
            x: 10,
            y: 10,
            phase: started && typeId === 8 ? 'lower' : 'approach',
          };
          u.order = { kind: 'board', targetId: e.id };
          s.pathTo(e, { x: 10, y: 10 });
          s.pathTo(u, { x: 10, y: 12 });
          if (started && typeId === 8) {
            e.ordersEnabled = u.ordersEnabled = false;
            if (kind === 'unload') e.unloadDock = 12 * 32 + 10;
          }
          if (kind === 'unload') s.storePassenger(e, u);
          s.refreshUnitCells();
          const bytes = decisionInput(s, e, null);
          bytes.writeUInt32LE(40, 32);
          fs.writeFileSync(input, bytes);
          const label = `transport action ${typeId} passenger ${passengerType} ${kind} started ${started}`;
          let native;
          try {
            native = JSON.parse(execFileSync(probe, [exe, input, '44'], { timeout: 5000 }));
          } catch (error) {
            throw new Error(label, { cause: error });
          }
          const frames = [];
          for (let tick = 0; tick < 40; tick++) {
            const decision = s.orderDecision(e);
            if (decision === 3) s.resumeOrder(e);
            else if (decision === 0) {
              s.movementStatus(e, 0);
              s.transportTick(e);
            }
            const cs = transportSnapshot(s, e),
              us = transportSnapshot(s, u),
              at = s.occupiedCell(u),
              t = s.type(u);
            frames.push([
              cs[1],
              cs[0],
              cs[2],
              e.alt,
              +(e.ordersEnabled !== false),
              s.cargoWeight(e),
              e.passengers?.[0] ?? 0,
              e.passengers?.length ?? 0,
              us[1],
              us[0],
              +(u.ordersEnabled !== false),
              +!!u.carriedBy,
              at.x,
              at.y,
              Math.round(u.x * 48 + t.drawX),
              Math.round(u.y * 24 + t.drawY),
              +s.unitCells.has(12 * 32 + 10),
            ]);
            if (!e.order) break;
          }
          assert.deepEqual(frames, native, label);
          transportActions++;
        }
  console.log(
    `${transportActions} native/JavaScript transport action sequences passed (every descent/ascent tick, removal/restoration, cargo slots, weight, cell/pixel coordinates and completion).`,
  );
  if (process.argv.includes('--transport-only')) {
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit(0);
  }
  let decisions = 0;
  for (const kind of ['attack', 'escort'])
    for (const ownType of [6, 18, 42, 43])
      for (const targetType of [6, 12])
        for (const distance of [2, 5, 6, 12])
          for (const reserving of [false, true])
            for (const dead of [false, true]) {
              const s = orderFixture(),
                e = s.add(ownType, 0, 10, 10),
                target = s.add(targetType, 1, 10 + distance, 10);
              e.order = { kind, targetId: target.id };
              s.pathTo(e, { x: 8, y: 8 });
              if (dead) target.hp = 0;
              if (reserving)
                Object.assign(target, {
                  mv: 2,
                  occ: { x: target.x, y: target.y },
                  next: { x: target.x + 1, y: target.y + 1 },
                });
              s.refreshUnitCells();
              fs.writeFileSync(input, decisionInput(s, e, null));
              const native = JSON.parse(execFileSync(probe, [exe, input, '23'], { timeout: 5000 })),
                label = `${kind} type ${ownType}, target ${targetType}, distance ${distance}, reserving ${reserving}, dead ${dead}`,
                order = e.order,
                decision = s.orderDecision(e);
              assert.equal(decision, native.result, `${label}: decision`);
              assert.equal(e.order, order, `${label}: decision leaves cleanup to dispatcher`);
              assert.deepEqual([e.goal.x, e.goal.y], native.goal, `${label}: goal`);
              decisions++;
            }
  console.log(
    `${decisions} native/JavaScript attack and escort decisions passed (footprints, actual/reserved cells, range, dead targets, towers).`,
  );
  let stationary = 0;
  for (const ownType of [6, 18])
    for (const status of [0, 1, 2, 4])
      for (const pickType of [null, 6, 12]) {
        const s = orderFixture(),
          e = s.add(ownType, 0, 10, 10),
          target = s.add(pickType ?? 6, 1, 12, 10),
          pick = pickType === null ? null : target;
        target.paralysis = 1;
        e.order = { kind: 'hold' };
        s.pathTo(e, s.cellOf(e));
        s.movementStatus(e, status);
        e.autoTarget = pick;
        e.cooldowns = [255, 255];
        fs.writeFileSync(input, decisionInput(s, e, pick));
        const native = JSON.parse(execFileSync(probe, [exe, input, '30'], { timeout: 5000 })),
          label = `stationary type ${ownType}, status ${status}, pick ${pickType}`;
        s.tick();
        assert.equal(native.result, 0, `${label}: no state action`);
        assert.equal(e.pathStatus, native.status, `${label}: combat status`);
        assert.equal(s.seed, native.seed, `${label}: aiming random draws`);
        stationary++;
      }
  console.log(
    `${stationary} native/JavaScript stationary dispatch comparisons passed (acquisition, blocked wait, combat state, aiming RNG).`,
  );
  let origins = 0;
  for (const kind of ['move', 'hold', 'attack', 'help', 'escort', 'flee'])
    for (const status of [0, 1, 2, 3, 4])
      for (const x of [0, 1, 5, 10, 11, 12])
        for (const arriving of [false, true]) {
          const s = orderFixture(),
            e = s.add(6, 0, 10, 10);
          e.order = { kind: kind === 'help' ? 'attack' : kind, x: arriving ? 10 : 20, y: 10 };
          if (kind === 'help') e.order.resume = { kind: 'move', x: 20, y: 10 };
          e.helpOrigin = x ? { x, y: 10 } : null;
          s.pathTo(e, e.order);
          s.movementStatus(e, status);
          if (status === 3)
            Object.assign(e, { mv: 2, occ: { x: 10, y: 10 }, next: { x: 11, y: 10 } });
          fs.writeFileSync(input, decisionInput(s, e, null));
          const native = JSON.parse(execFileSync(probe, [exe, input, '31'], { timeout: 5000 }));
          s.finishOrderDispatch(e);
          assert.deepEqual(
            [e.helpOrigin?.x ?? 0, e.helpOrigin?.y ?? 0],
            native,
            `help origin kind ${kind}, status ${status}, origin ${x}, arriving ${arriving}`,
          );
          origins++;
        }
  console.log(
    `${origins} native/JavaScript help-origin cleanup comparisons passed (arrival, distance, order, actual/reserved cells).`,
  );
  let scatterDecisions = 0;
  for (const typeId of [0, 6, 9, 25])
    for (const status of [0, 2, 3, 4])
      for (const variant of ['distant', 'arrived', 'occupied-neighbour', 'rough-neighbour']) {
        const s = orderFixture(),
          e = s.add(typeId, 0, 10, 10, { alt: 0 });
        e.order = {
          kind: 'flee',
          x: variant === 'distant' ? 20 : variant === 'arrived' ? 10 : 11,
          y: 10,
        };
        if (variant === 'occupied-neighbour') s.add(typeId, 0, 11, 10, { alt: 0 });
        if (variant === 'rough-neighbour') s.map.tiles[10 * 32 + 11] = 0x3000;
        s.buildTerrain();
        s.refreshUnitCells();
        s.initStaticDirections();
        s.pathTo(e, e.order);
        s.movementStatus(e, status);
        fs.writeFileSync(input, decisionInput(s, e, null));
        const native = JSON.parse(execFileSync(probe, [exe, input, '23'], { timeout: 5000 }));
        assert.equal(s.orderDecision(e), native.result, `Scatter ${typeId}, ${status}, ${variant}`);
        assert.deepEqual([e.goal.x, e.goal.y], native.goal);
        assert.equal(e.order.fleeComplete ? 1 : 0x18, native.order);
        scatterDecisions++;
      }
  console.log(
    `${scatterDecisions} native/JavaScript Scatter decisions passed (arrival, occupied/rough adjacent destinations, ground/air).`,
  );
  let sites = 0;
  for (const typeId of [
    ...Array.from({ length: 13 }, (_, i) => 12 + i),
    ...Array.from({ length: 14 }, (_, i) => 36 + i),
  ])
    for (const variant of [
      'clear',
      'arrival',
      'centre',
      'solid-unit',
      'solid-reserved',
      'solid-air',
      'solid-terrain',
      'excluded',
      'work-terrain',
      'work-held',
      'blocked-arrival',
      'no-mine',
      ...(typeId < 36 ? ['started', 'self-held'] : []),
    ]) {
      const s = orderFixture(),
        robot = typeId >= 36,
        e = s.add(robot ? 25 : 0, 0, 10, 10),
        cells = s.cells(typeId, 16, 16),
        solid = s.cells(typeId, 16, 16, true),
        work = cells.filter(c => !solid.some(p => p.x === c.x && p.y === c.y)),
        mining = [16, 17, 40, 41].includes(typeId);
      if (mining && variant !== 'no-mine') s.add(255, 8, 16, 16);
      if (variant === 'arrival' || variant === 'blocked-arrival')
        Object.assign(e, robot && !mining ? { x: 16, y: 16 } : work[0]);
      if (variant === 'centre' || variant === 'self-held') Object.assign(e, { x: 16, y: 16 });
      if (variant === 'solid-unit' || variant === 'blocked-arrival')
        s.add(6, 0, solid[0].x, solid[0].y);
      if (variant === 'solid-reserved')
        s.add(6, 0, 8, 8, { next: { ...solid[0] }, occ: { x: 8, y: 8 }, mv: 2 });
      if (variant === 'solid-air') s.add(9, 0, solid[0].x, solid[0].y, { alt: 0 });
      if (variant === 'solid-terrain') s.map.tiles[solid[0].y * 32 + solid[0].x] = 0x1000;
      if (variant === 'excluded') s.excludeConstruction(solid[0].x, solid[0].y);
      if (variant === 'work-terrain') for (const c of work) s.map.tiles[c.y * 32 + c.x] = 0x1000;
      if (variant === 'work-held' || variant === 'self-held')
        for (const c of work) s.add(6, 0, c.x, c.y);
      if (variant === 'started') s.add(typeId, 0, 16, 16, { progress: 0.5, hp: 1 });
      s.buildTerrain();
      s.refreshObstacles();
      s.initStaticDirections();
      e.order = { kind: 'construct', type: typeId, x: 16, y: 16 };
      s.pathTo(e, e.order);
      fs.writeFileSync(input, decisionInput(s, e, null));
      const label = `construction ${typeId}, ${variant}`;
      let native;
      try {
        native = JSON.parse(execFileSync(probe, [exe, input, '23'], { timeout: 5000 }));
      } catch (error) {
        throw new Error(label, { cause: error });
      }
      assert.equal(s.orderDecision(e), native.result, `${label}: decision`);
      assert.deepEqual([e.goal.x, e.goal.y], native.goal, `${label}: goal`);
      if (variant === 'started') {
        assert.equal(e.order.kind, 'build', label);
        assert.equal(native.order, 0xb, label);
      }
      sites++;
    }
  console.log(
    `${sites} native/JavaScript construction placement decisions passed (all building types, arrival, occupancy, reservations, terrain, work cells and mines).`,
  );
  let workers = 0;
  for (const kind of ['build', 'repair', 'demolish'])
    for (const typeId of [12, 16, 18, 6])
      for (const variant of [
        'clear',
        'terrain',
        'occupied',
        'arrival',
        'full',
        'dead',
        'demolishing',
      ])
        for (const working of [false, true]) {
          const s = orderFixture(),
            e = s.add(0, 0, 10, 10),
            target = s.add(typeId, 0, 15, 15);
          target.hp =
            variant === 'full'
              ? target.maxHp
              : variant === 'dead'
                ? 0
                : Math.floor(target.maxHp / 2);
          target.demolishing = variant === 'demolishing';
          const entrances = s.cells(target.type, 15, 15).filter(c => !s.blocked(c.x, c.y));
          for (const c of entrances) {
            if (variant === 'terrain') s.map.tiles[c.y * 32 + c.x] = 0x1000;
            if (variant === 'occupied') s.add(6, 0, c.x, c.y);
          }
          if (variant === 'arrival' && entrances.length) Object.assign(e, entrances[0]);
          s.buildTerrain();
          s.refreshUnitCells();
          s.initStaticDirections();
          e.order = { kind, targetId: target.id, working };
          s.pathTo(e, { x: 8, y: 8 });
          fs.writeFileSync(input, decisionInput(s, e, null));
          const native = JSON.parse(execFileSync(probe, [exe, input, '23'], { timeout: 5000 })),
            label = `worker ${kind}, target ${typeId}, ${variant}, working ${working}`;
          assert.equal(s.orderDecision(e), native.result, `${label}: decision`);
          assert.deepEqual([e.goal.x, e.goal.y], native.goal, `${label}: entrance`);
          workers++;
        }
  console.log(
    `${workers} native/JavaScript Builder decisions passed (repair, assist, demolition, working/approach, work cells and invalid targets).`,
  );
  let gatherers = 0;
  for (const workerType of [1, 31])
    for (const phase of [
      'source',
      'load',
      'full',
      'search',
      'emptySearch',
      'deadSource',
      'findDepot',
      'depot',
      'unload',
      'empty',
      'deadDepot',
      'paralysedDepot',
    ])
      for (const variant of ['clear', 'arrival', 'terrain', 'occupied']) {
        const s = orderFixture(),
          e = s.add(workerType, 0, 10, 10),
          source = s.add(workerType === 1 ? 16 : 40, 0, 15, 15),
          depot = s.add(workerType === 1 ? 15 : 39, 0, 22, 15),
          unloading = [
            'findDepot',
            'depot',
            'unload',
            'empty',
            'deadDepot',
            'paralysedDepot',
          ].includes(phase),
          working = ['load', 'unload'].includes(phase),
          target = unloading ? depot : source;
        e.cargo =
          phase === 'full' ? s.type(e).cargo : ['empty', 'emptySearch'].includes(phase) ? 0 : 100;
        const entrances = s
          .cells(target.type, target.x, target.y)
          .filter(c => !s.blocked(c.x, c.y));
        for (const c of entrances) {
          if (variant === 'terrain') s.map.tiles[c.y * 32 + c.x] = 0x1000;
          if (variant === 'occupied') s.add(6, 0, c.x, c.y);
        }
        if (variant === 'arrival' && entrances.length) Object.assign(e, entrances[0]);
        if (phase === 'deadSource' || phase === 'emptySearch') source.hp = 0;
        if (phase === 'deadDepot') depot.hp = 0;
        if (phase === 'paralysedDepot') depot.paralysis = 1;
        s.refreshObstacles();
        s.buildTerrain();
        s.refreshUnitCells();
        s.initStaticDirections();
        e.order = {
          kind: 'gather',
          sourceId: phase.includes('Search') || phase === 'search' ? 0 : source.id,
          targetId: phase.includes('Search') || phase === 'search' ? 0 : source.id,
          depotId: phase === 'findDepot' ? 0 : depot.id,
          unloading,
          working,
        };
        s.pathTo(e, { x: source.x, y: source.y });
        fs.writeFileSync(input, decisionInput(s, e, null));
        const label = `gatherer ${workerType} phase ${phase} ${variant}`;
        let native;
        try {
          native = JSON.parse(execFileSync(probe, [exe, input, '23'], { timeout: 5000 }));
        } catch (error) {
          throw new Error(`${label}: native execution failed`, { cause: error });
        }
        const decision = s.orderDecision(e);
        assert.equal(decision, native.result, `${label}: decision`);
        if (decision === 2) assert.deepEqual([e.goal.x, e.goal.y], native.goal, `${label}: goal`);
        const orderCode = !e.order ? 1 : e.order.unloading ? 0xf : 0xe,
          targetId = !e.order
            ? 0
            : e.order.unloading
              ? (e.order.depotId ?? 0)
              : (e.order.sourceId ?? e.order.targetId ?? 0);
        assert.equal(orderCode, native.order, `${label}: resulting order`);
        assert.equal(targetId, native.target, `${label}: resulting target`);
        gatherers++;
      }
  console.log(
    `${gatherers} native/JavaScript Gatherer decisions passed (loading, depot search, unloading, lost targets, source selection and work cells).`,
  );
  let sources = 0;
  for (const workerType of [1, 31])
    for (let seed = 0; seed < 32; seed++) {
      const s = orderFixture(),
        e = s.add(workerType, 0, 10 + (seed % 4), 10),
        own = s.add(workerType === 1 ? 16 : 40, 0, 15, 15),
        other = s.add(workerType === 1 ? 40 : 16, 0, 11, 13),
        scrap1 = s.add(256, 8, 12, 15),
        scrap2 = s.add(256, 8, 15, 12);
      if (seed & 1) own.paralysis = 1;
      if (seed & 2) own.progress = 0.5;
      if (seed & 4) own.owner = 1;
      if (seed & 8) scrap1.hp = 0;
      if (seed & 16) scrap2.hp = 0;
      other.demolishing = !!(seed & 1);
      s.refreshObstacles();
      e.order = { kind: 'gather', targetId: 0 };
      s.pathTo(e, { x: 15, y: 15 });
      fs.writeFileSync(input, decisionInput(s, e, null));
      const native = JSON.parse(execFileSync(probe, [exe, input, '32'], { timeout: 5000 }));
      assert.equal(
        s.gatherSource(e, e.goal)?.id ?? 0,
        native,
        `source search ${workerType} seed ${seed}`,
      );
      sources++;
    }
  console.log(
    `${sources} native/JavaScript resource searches passed (scrap priority, distance ties, faction, ownership, construction and paralysis).`,
  );
  let docking = 0;
  for (const workerType of [1, 31])
    for (const [targetType, unloading] of [
      [16, false],
      [40, false],
      [256, false],
      [12, true],
      [39, true],
    ])
      for (let corner = 0; corner < 4; corner++)
        for (let facing = 0; facing < 16; facing++) {
          const s = orderFixture(),
            e = s.add(workerType, 0, 8, 8, { dir: facing }),
            target = s.add(targetType, 0, 15, 15),
            entrances = [];
          s.type(target).footprintMask.forEach((v, i) => {
            if (v === 3) entrances.push({ x: 12 + Math.floor(i / 8), y: 11 + (i % 8) });
          });
          Object.assign(e, entrances[corner]);
          e.order = {
            kind: 'gather',
            targetId: target.id,
            sourceId: target.id,
            depotId: target.id,
            unloading,
          };
          s.pathTo(e, target);
          e.path = [];
          fs.writeFileSync(input, decisionInput(s, e, null));
          const native = JSON.parse(
              execFileSync(probe, [exe, input, unloading ? '34' : '33'], { timeout: 5000 }),
            ),
            frames = [];
          for (let tick = 0; tick < 200; tick++) {
            s.gatherArrived(e);
            s.turn(e);
            frames.push([
              unloading ? (e.order.working ? 0x17 : 0x16) : e.order.working ? 0x13 : 0x12,
              e.dir,
              e.wantDir ?? e.dir,
              e.turnWait ?? 0,
              e.docked?.bit ?? 0,
            ]);
            if (e.order.working) break;
          }
          assert.deepEqual(
            frames,
            native,
            `docking ${workerType}, target ${targetType}, corner ${corner}, facing ${facing}`,
          );
          assert.ok(e.order.working, 'docking completed');
          docking++;
        }
  console.log(
    `${docking} native/JavaScript Gatherer docking sequences passed (every facing, quadrant, turn tick and dock bit).`,
  );
  let builderDocking = 0;
  for (const phase of ['repair', 'construction', 'demolition'])
    for (let q = 0; q < 4; q++)
      for (let facing = 0; facing < 16; facing++) {
        const s = orderFixture(),
          e = s.add(0, 0, q & 2 ? 14 : 16, q & 1 ? 14 : 16, { dir: facing }),
          target = s.add(12, 0, 15, 15, { progress: phase !== 'repair' ? 0.5 : 1, hp: 400 });
        e.order = { kind: phase === 'demolition' ? 'demolish' : 'repair', targetId: target.id };
        s.pathTo(e, target);
        e.path = [];
        fs.writeFileSync(input, decisionInput(s, e, null));
        const native = JSON.parse(
            execFileSync(probe, [exe, input, phase === 'demolition' ? '40' : '35'], {
              timeout: 5000,
            }),
          ),
          frames = [];
        for (let tick = 0; tick < 200; tick++) {
          s.builderArrived(e);
          s.turn(e);
          frames.push([
            phase === 'demolition'
              ? e.order.working
                ? 0x10
                : 0xf
              : e.order.working
                ? e.order.constructing
                  ? 0xb
                  : 0xe
                : 0xd,
            phase === 'demolition' ? 0xc : e.order.constructing ? 0xa : 0xb,
            e.dir,
            e.wantDir ?? e.dir,
            e.turnWait ?? 0,
            e.craneAnim ?? 0,
          ]);
          if (e.order.working) break;
        }
        assert.deepEqual(
          frames,
          native,
          `Builder docking, ${phase}, quadrant ${q}, facing ${facing}`,
        );
        builderDocking++;
      }
  console.log(
    `${builderDocking} native/JavaScript Builder docking sequences passed (repair/construction/demolition, every quadrant and facing).`,
  );
  let buildingWork = 0;
  for (const typeId of [
    ...Array.from({ length: 13 }, (_, i) => 12 + i),
    ...Array.from({ length: 14 }, (_, i) => 36 + i),
  ])
    for (const damage of [0, 10, 50]) {
      const s = orderFixture(),
        e = s.add(0, 0, 10, 10),
        t = s.types.get(typeId),
        target = s.add(typeId, 0, 15, 15, {
          progress: 0.5,
          hp: Math.floor(t.hp / 2) - damage,
          buildFixed: t.hp * 128,
          buildPaid: Math.floor(t.cost / 2),
          prepaid: true,
          selfBuild: typeId >= 36,
        });
      e.order = { kind: 'build', targetId: target.id, working: true };
      s.pathTo(e, target);
      e.path = [];
      fs.writeFileSync(input, decisionInput(s, e, null));
      const native = JSON.parse(
          execFileSync(probe, [exe, input, target.selfBuild ? '37' : '36'], { timeout: 5000 }),
        ),
        frames = [];
      for (let tick = 0; tick < 20; tick++) {
        s.construct(target, t, s.players[0], e);
        frames.push([target.hp, target.buildFixed, target.buildPaid]);
      }
      assert.deepEqual(frames, native, `Construction ${typeId}, damage ${damage}`);
      buildingWork++;
    }
  console.log(
    `${buildingWork} native/JavaScript construction work sequences passed (all buildings, fixed-point HP/progress/cost and retained combat damage).`,
  );
  let repairs = 0,
    demolitions = 0;
  for (const typeId of [
    ...Array.from({ length: 13 }, (_, i) => 12 + i),
    ...Array.from({ length: 14 }, (_, i) => 36 + i),
  ])
    for (const kind of ['repair', 'demolish', ...(typeId >= 36 ? ['autonomous'] : [])])
      for (const variant of [0, 1, 2]) {
        const s = orderFixture(),
          e = s.add(0, 0, 10, 10),
          t = s.types.get(typeId),
          target = s.add(typeId, 0, 15, 15, {
            hp: Math.floor(t.hp / 2),
            buildFixed: [0, 77, 255][variant],
            demolishing: kind !== 'repair',
          }),
          credits = kind === 'repair' ? [0, 2, 10000][variant] : 10000;
        s.players[0].credits = credits;
        e.order = {
          kind: kind === 'repair' ? kind : 'demolish',
          targetId: target.id,
          working: true,
        };
        s.pathTo(e, target);
        e.path = [];
        const bytes = decisionInput(s, e, null);
        bytes.writeUInt32LE(credits, 32);
        fs.writeFileSync(input, bytes);
        const native = JSON.parse(
            execFileSync(
              probe,
              [exe, input, kind === 'repair' ? '38' : kind === 'demolish' ? '39' : '41'],
              { timeout: 5000 },
            ),
          ),
          frames = [];
        for (let tick = 0; tick < 20; tick++) {
          if (kind === 'repair') s.repair(e, s.players[0]);
          else if (kind === 'demolish') s.demolishTick(e, s.players[0]);
          else s.serviceBuilding(target, s.players[0]);
          frames.push([target.hp, target.buildFixed, s.players[0].credits]);
        }
        assert.deepEqual(
          frames,
          native,
          `${kind} ${typeId}, fraction ${variant}, credits ${credits}`,
        );
        if (kind === 'repair') repairs++;
        else demolitions++;
      }
  console.log(
    `${repairs} native/JavaScript repair sequences passed (shared fraction, cumulative prices, insufficient funds).`,
  );
  console.log(
    `${demolitions} native/JavaScript demolition sequences passed (Builder/robot work, shared fraction and refunds).`,
  );
  if (process.argv.includes('--orders-only')) {
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit(0);
  }
  let movementCases = 0;
  for (const typeId of [0, 1, 2, 6, 8, 9, 31, 32])
    for (const scenario of [
      'clear',
      'wall',
      'occupied',
      'mines',
      'wait',
      'redirect',
      'stop',
      'loaded',
      'nitro',
      'research',
      'dominated',
      'dominated-upgraded',
      'freeze-start',
      'freeze-turn',
      'freeze-curve',
    ])
      for (let facing = 0; facing < 16; facing++) {
        if (scenario !== 'clear' && facing >= 4) continue;
        const s = new Simulation(
          {
            width: 32,
            height: 32,
            tiles: Array(1024).fill(0),
            objects: [],
            source: { filename: 'movement-sequence' },
            players: [{ id: 0 }],
          },
          types,
          { ai: false, fog: false, rangeMask, move: moveData },
        );
        const e = s.add(typeId, 8, 12, 12, { dir: facing, alt: 0, pathStatus: 3 }),
          target = [
            { x: 21, y: 14 },
            { x: 12, y: 21 },
            { x: 3, y: 10 },
            { x: 14, y: 3 },
          ][facing % 4],
          type = s.type(e);
        if (scenario === 'wall') {
          for (let y = 5; y < 25; y++) if (y !== 19) s.map.tiles[y * 32 + 16] = 0x1000;
          s.buildTerrain();
        }
        if (scenario === 'occupied') s.add(typeId, 8, target.x, target.y, { dir: 0, alt: 0 });
        if (scenario === 'mines')
          s.mines = Array.from({ length: 9 }, (_, i) => ({
            x: 11 + Math.floor(i / 3),
            y: 11 + (i % 3),
          }));
        if (scenario === 'loaded' && [1, 31].includes(typeId)) e.cargo = 10;
        if (scenario === 'loaded' && [8, 32].includes(typeId)) {
          e.passengers = [];
          while (s.cargoWeight(e) <= s.capacity(e) / 2)
            e.passengers.push(s.add(6, 8, e.x, e.y, { dir: 0, carriedBy: e.id }).id);
        }
        if (scenario === 'nitro' && typeId === 2) e.active = true;
        if (['research', 'dominated', 'dominated-upgraded'].includes(scenario)) {
          for (let id = 0; id < 9; id++) s.players[id] ??= { id, research: [] };
          s.initResearch(researchRecords);
          for (const p of s.players) p.research = [];
          s.players[scenario === 'dominated-upgraded' ? 0 : 8].research = [32, 59, 64, 109, 139];
          if (scenario.startsWith('dominated')) e.originalOwner = 0;
        }
        e.order = { kind: 'move', ...target };
        s.pathTo(e, target);
        s.refreshUnitCells();
        s.initStaticDirections();
        const bytes = encode(s, e, target, s.seed, 0, 0),
          tail = Buffer.alloc(28 + 0xd7 + 907 + 16384 + moveData.length),
          p = 28,
          waitTicks = scenario === 'wait' ? 40 : 0,
          redirectTick = scenario === 'redirect' ? 20 : 0xffffffff,
          stopTick = scenario === 'stop' ? 20 : 0xffffffff,
          redirect = { x: 5, y: 24 };
        const freezeTick = { 'freeze-start': 0, 'freeze-turn': 7, 'freeze-curve': 31 }[scenario];
        if (freezeTick !== undefined) {
          bytes.writeUInt32LE(freezeTick, 32);
          bytes.writeUInt32LE(17, 36);
        }
        tail.writeUInt32LE(1000);
        tail.writeUInt32LE(moveData.length, 4);
        [waitTicks, redirectTick, redirect.x, redirect.y, stopTick].forEach((v, i) =>
          tail.writeUInt32LE(v, 8 + i * 4),
        );
        tail[p] = facing | (facing << 4);
        tail[p + 1] = 0x20;
        tail.writeUInt32LE(0x1008, p + 0x28);
        tail.writeInt16LE(e.x * 48 + type.drawX, p + 0x2d);
        tail.writeInt16LE(e.y * 24 + type.drawY, p + 0x2f);
        tail.writeUInt16LE(e.type, p + 0x41);
        tail[p + 0x43] = 8;
        tail[p + 0x44] = s.researchOwner(e);
        tail[p + 0x45] = tail[p + 0x4d] = 1;
        tail[p + 0x4e] = target.x;
        tail[p + 0x4f] = target.y;
        tail[p + 0x52] = 255;
        tail[p + 0x59] = 3;
        tail[p + 0x60] = tail[p + 0x62] = e.x;
        tail[p + 0x61] = tail[p + 0x63] = e.y;
        tail[p + 0x80] = 15;
        tail[p + 0xa0] = +!!e.active;
        tail.writeUInt16LE(e.cargo ?? 0, p + 0xae);
        tail.writeUInt16LE(e.passengers?.length ? s.cargoWeight(e) : 0, p + 0xac);
        rawTypes.copy(tail, p + 0xd7, type.source.offset + 4, type.source.offset + 4 + 907);
        rangeMask.copy(tail, p + 0xd7 + 907);
        moveData.copy(tail, p + 0xd7 + 907 + 16384);
        // Actual occupancy is independent of the reservation bits encoded above.
        const cell = 40 + N * 2 + (e.x * 256 + e.y) * 4;
        bytes.writeUInt32LE(bytes.readUInt32LE(cell) | (s.airborne(e) ? e.id << 12 : e.id), cell);
        for (const mine of s.mines ?? []) {
          const p = 40 + N * 2 + (mine.x * 256 + mine.y) * 4;
          bytes.writeUInt32LE(bytes.readUInt32LE(p) | 0x20000000, p);
        }
        fs.writeFileSync(input, Buffer.concat([bytes, tail, researchInput(s)]));
        const native = JSON.parse(execFileSync(probe, [exe, input, '29'], { timeout: 5000 }));
        let waited = 0,
          waitingCell;
        for (let tick = 0; tick < native.length; tick++) {
          if (tick === freezeTick) s.setParalysis(e, 17);
          if (tick === redirectTick) {
            Object.assign(e.order, redirect);
            s.updateMoveGoal(e, redirect);
          }
          if (tick === stopTick) {
            e.order = null;
            e.path = [];
          }
          if (waitTicks && e.mv === 2 && waited <= waitTicks) {
            waitingCell ??= s.cellKey(e, e.next.x, e.next.y);
            if (waited < waitTicks) s.occupants.set(waitingCell, 2);
            else s.occupants.delete(waitingCell);
            waited++;
          }
          s.tickCount++;
          if (s.tickCount % 3 === 0) s.paralysisTick(e);
          s.pathBudget = 0;
          if (!s.locked(e)) {
            s.travel(e);
            s.turn(e);
          }
          const n = native[tick],
            c = s.cellOf(e),
            o = s.occupiedCell(e),
            actual = [
              e.mv ?? 0,
              Math.round(e.x * 48) + type.drawX,
              Math.round(e.y * 24) + type.drawY,
              e.dir,
              e.wantDir ?? e.dir,
              e.turnWait ?? 0,
              e.prog ?? 0,
              o.x,
              o.y,
              c.x,
              c.y,
              +(e.stopAt ?? false),
              e.paralysis ?? 0,
            ];
          // 0/1/2/5 are consumed by 0x4060a0; travel also performs that wrapper's cleanup.
          if (n[0] === 3 || n[0] === 4)
            assert.deepEqual(
              actual,
              n.slice(1),
              `movement ${scenario} type ${typeId} facing ${facing} tick ${tick}`,
            );
          else
            assert.deepEqual(
              actual.slice(1, 6),
              n.slice(2, 7),
              `movement end type ${typeId} facing ${facing}`,
            );
        }
        assert.ok(native.length < 1000, `movement type ${typeId} reaches its destination`);
        movementCases++;
      }
  console.log(
    `${movementCases} native/JavaScript movement sequences passed (every pixel, facing, curve state and cell reservation).`,
  );
  if (process.argv.includes('--movement-only')) {
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit(0);
  }
  let routeCases = 0;
  const routeSim = new Simulation(
    {
      width: 32,
      height: 32,
      tiles: Array(1024).fill(0),
      source: { filename: 'route-native' },
      players: [{ id: 0 }],
      objects: [],
    },
    types,
    { ai: false, fog: false, rangeMask },
  );
  for (const count of [0, 1, 2, 5, 99])
    for (const mode of [0, 1, 2])
      for (const reverse of [false, true])
        for (const mismatch of [false, true])
          for (const index of [0, Math.max(0, count - 1), 98])
            for (const behavior of [
              [0, 1, 2],
              [1, 1, 2],
              [0, 0, 0],
            ])
              for (const action of [27, 28]) {
                const slot = 7,
                  owner = 0,
                  generation = 5,
                  flags = slot | ((mismatch ? 4 : generation) << 4) | (reverse ? 128 : 0),
                  points = Array.from({ length: count }, (_, i) => ({
                    x: 2 + (i % 28),
                    y: 2 + Math.floor(i / 28),
                  })),
                  goal = points[index] ?? { x: 20, y: 20 },
                  e = {
                    owner,
                    order: { routeFlags: flags, routeIndex: index, ...goal },
                    goal: { ...goal },
                    path: [],
                  },
                  bytes = Buffer.alloc(44 + 198);
                routeSim.routes = [[...Array(slot), { points, mode, generation }]];
                [flags, index, goal.x, goal.y, owner, mode, generation, count, ...behavior].forEach(
                  (value, i) => bytes.writeUInt32LE(value, i * 4),
                );
                points.forEach(({ x, y }, i) => {
                  bytes[44 + i * 2] = x;
                  bytes[45 + i * 2] = y;
                });
                fs.writeFileSync(input, bytes);
                const native = JSON.parse(
                    execFileSync(probe, [exe, input, String(action)], { timeout: 5000 }),
                  ),
                  result =
                    action === 27
                      ? routeSim.advanceRoute(e, behavior)
                      : routeSim.startRoute(e, e.order);
                assert.deepEqual(
                  {
                    result: +result,
                    flags: e.order.routeFlags,
                    index: e.order.routeIndex,
                    goal: [e.order.x, e.order.y],
                  },
                  native,
                  `route action ${action} count ${count} mode ${mode} reverse ${reverse} stale ${mismatch} index ${index} behaviors ${behavior}`,
                );
                routeCases++;
              }
  console.log(
    `${routeCases} native/JavaScript route-list comparisons passed (start, advance, reversal, loops, shrinking and stale lists).`,
  );
  let pickups = 0;
  for (const phase of ['lower', 'rise'])
    for (const altitude of [0, 1, 3, 4, 7, 12, 23, 24])
      for (const deadTarget of [false, true]) {
        const bytes = Buffer.alloc(16),
          c = {
            id: 1,
            type: 8,
            alt: altitude,
            order: { kind: 'pickup', phase, targetId: deadTarget ? 2 : null },
          };
        [phase === 'lower' ? 0x21 : 0x22, altitude, +deadTarget, 20].forEach((v, i) =>
          bytes.writeUInt32LE(v, i * 4),
        );
        fs.writeFileSync(input, bytes);
        const native = JSON.parse(execFileSync(probe, [exe, input, '26'], { timeout: 5000 })),
          frames = [];
        for (let i = 0; i < 20; i++) {
          routeSim.transportTick(c);
          frames.push([{ lower: 0x21, rise: 0x22, approach: 0x20 }[c.order.phase], c.alt]);
          if (c.order.phase === 'approach') break;
        }
        assert.deepEqual(
          frames,
          native,
          `pickup ${phase} altitude ${altitude} dead target ${deadTarget}`,
        );
        pickups++;
      }
  console.log(
    `${pickups} native/JavaScript interrupted pickup sequences passed (every ascent tick and zero-altitude transition).`,
  );
  let helpers = 0;
  for (const moving of [false, true])
    for (const targetType of [6, 12])
      for (const pickType of [null, 6, 12])
        for (const distance of [2, 7, 15])
          for (const escort of [false, true]) {
            const s = new Simulation(
              {
                width: 32,
                height: 32,
                tiles: Array(1024).fill(0),
                source: { filename: 'help-native' },
                players: [{ id: 0 }, { id: 1 }],
                objects: [],
              },
              types,
              { ai: false, fog: false, rangeMask },
            );
            const e = s.add(6, 0, 10, 10),
              target = s.add(targetType, 1, 10 + distance, 10),
              candidate = s.add(pickType ?? 6, 1, 10, 12),
              leader = s.add(2, 0, 20, 10),
              pick = pickType === null ? null : candidate;
            e.order = {
              kind: 'attack',
              targetId: target.id,
              helpOrigin: { x: 10, y: 10 },
              resume: escort
                ? { kind: 'escort', targetId: leader.id }
                : { kind: 'move', x: 10, y: 10 },
            };
            s.pathTo(e, { x: 8, y: 8 });
            s.movementStatus(e, moving ? 3 : 0);
            e.autoTarget = pick;
            s.listTarget = () => pick;
            fs.writeFileSync(input, decisionInput(s, e, pick));
            const native = JSON.parse(execFileSync(probe, [exe, input, '23'], { timeout: 5000 })),
              label = `helper moving ${moving}, target ${targetType}, pick ${pickType}, distance ${distance}, escort ${escort}`,
              order = e.order,
              decision = s.orderDecision(e);
            assert.equal(decision, native.result, `${label}: decision`);
            assert.equal(e.order, order, `${label}: decision leaves cleanup to dispatcher`);
            if (native.result === 2)
              assert.deepEqual([e.goal.x, e.goal.y], native.goal, `${label}: goal`);
            helpers++;
          }
  console.log(
    `${helpers} native/JavaScript help-order comparisons passed (moving/stationary acquisition, armed targets, escort leash).`,
  );
  let turns = 0;
  for (const [typeId, slot, active] of [
    [6, 0, false],
    [6, 1, false],
    [2, 0, false],
    [2, 0, true],
  ])
    for (let facing = 0; facing < 16; facing++)
      for (const initialWait of [0, 1, 31]) {
        const { s } = fixture(0, false),
          e = s.add(typeId, 0, 8, 8),
          t = s.type(e),
          wants = [
            facing,
            (facing + 8) & 15,
            facing,
            facing,
            ...Array.from({ length: 32 }, (_, i) => i >> 1),
          ],
          bytes = Buffer.alloc(8 + 0xd7 + 907 + wants.length);
        bytes.writeUInt32LE(slot);
        bytes.writeUInt32LE(wants.length, 4);
        bytes.writeUInt16LE(0x2000 | (initialWait << 8) | (facing << 4) | facing, 8 + slot * 6);
        bytes.writeUInt16LE(typeId, 8 + 0x41);
        bytes[8 + 0xa0] = +active;
        rawTypes.copy(bytes, 8 + 0xd7, t.source.offset + 4, t.source.offset + 4 + 907);
        bytes.set(wants, 8 + 0xd7 + 907);
        fs.writeFileSync(input, bytes);
        const native = JSON.parse(execFileSync(probe, [exe, input, '24'], { timeout: 5000 })),
          frames = [];
        e.dir = facing;
        e.turnWait = initialWait;
        e.active = active;
        for (const want of wants) {
          e.wantDir = want;
          s.turnPart(e, 'dir', 'wantDir', 'turnWait', slot);
          frames.push([e.dir, e.turnWait]);
        }
        assert.deepEqual(
          frames,
          native,
          `turn type ${typeId} slot ${slot} nitro ${active} facing ${facing} wait ${initialWait}`,
        );
        turns++;
      }
  console.log(
    `${turns} native/JavaScript turning sequences passed (half turns, retained counters, overflow, Nitro).`,
  );
  let entrances = 0;
  for (let seed = 0; seed < 16; seed++)
    for (const air of [false, true])
      for (const [x, y] of [
        [8, 8],
        [14, 14],
        [16, 16],
        [18, 15],
      ]) {
        const s = new Simulation(
            {
              width: 32,
              height: 32,
              tiles: Array(1024).fill(0),
              source: { filename: 'entrance-native' },
              players: [{ id: 0 }],
              objects: [],
            },
            types,
            { ai: false, fog: false, rangeMask },
          ),
          e = s.add(air ? 33 : 26, 0, x, y, { alt: 0 }),
          f = s.add(45, 0, 15, 15, { progress: seed === 14 ? 0.5 : 1, demolishing: seed === 15 });
        for (const [i, [cx, cy]] of [
          [14, 14],
          [16, 14],
          [14, 16],
          [16, 16],
        ].entries()) {
          s.map.tiles[cy * 32 + cx] = ((seed + i) % 4) << 12;
          if ((seed >> i) & 1) s.add(seed % 2 ? 9 : 6, 0, cx, cy, { alt: 0 });
        }
        s.buildTerrain();
        s.initStaticDirections();
        e.order = { kind: 'repairUnit', targetId: f.id };
        s.pathTo(e, f);
        fs.writeFileSync(input, decisionInput(s, e, null));
        const native = JSON.parse(execFileSync(probe, [exe, input, '25'], { timeout: 5000 })),
          order = e.order,
          decision = s.orderDecision(e),
          label = `entrance seed ${seed}, air ${air}, start ${x},${y}`;
        assert.equal(decision, native.result, `${label}: decision`);
        assert.equal(e.order, order, `${label}: decision leaves cleanup to dispatcher`);
        if (decision === 2)
          assert.deepEqual([e.goal.x, e.goal.y], native.goal, `${label}: work cell`);
        entrances++;
      }
  console.log(
    `${entrances} native/JavaScript facility entrance comparisons passed (terrain, reservations, air/ground, arrival, unavailable facility).`,
  );
  let checks = 0;
  for (let seed = 0; seed < 40; seed++)
    for (const air of [false, true]) {
      for (const mode of [0, 1, 2, 3, 6, 12, 13, 14, 15, 16]) {
        const { s, e, target } = fixture(seed, air),
          budget = seed % 4 === 0 ? 3000 : 0;
        s.pathBudget = budget;
        s.pathTo(e, target);
        if (seed % 2 && mode < 10 && mode !== 6) e.order = { kind: 'airstrike' };
        if (mode === 6) {
          e.order = { kind: 'explore', ...s.cellOf(e) };
          s.pathTo(e, e.order);
        }
        // Explore's real caller bounds mode 3 to 24 unit-cost steps. The unbounded
        // weighted 256x256 stress case below exposes an original queue corruption.
        const limit =
          mode === 13 ? -24 : mode === 15 ? -32 : mode >= 10 && seed % 3 === 0 ? -12 : 0;
        fs.writeFileSync(
          input,
          encode(s, e, target, s.seed, budget, mode >= 10 ? limit : seed % 2),
        );
        const label = `seed ${seed} ${air ? 'air' : 'ground'} mode ${mode}, ${s.map.width}x${s.map.height}`;
        let native;
        try {
          native = JSON.parse(execFileSync(probe, [exe, input, String(mode)], { timeout: 5000 }));
        } catch (error) {
          throw new Error(`${label}: native execution failed`, { cause: error });
        }
        let result, cell;
        if (mode === 0) result = +s.searchPath(e, target.x, target.y);
        else if (mode === 1) {
          cell = s.fleeCell(e);
          result = +!!cell;
        } else if (mode === 2) result = s.traceClear(e, target.x, target.y);
        else if (mode === 3) result = s.followWaypoints(e, true);
        else if (mode === 6) result = s.exploreDecision(e) ? 2 : 1;
        else
          result = s.pathSearch(
            mode === 15 ? null : e,
            mode - 10,
            target.x,
            target.y,
            limit,
            e.x,
            e.y,
          );
        assert.equal(result, native.result & (mode >= 10 ? 0xffff : -1), `${label}: return`);
        assert.equal(s.pathBudget, native.budget, `${label}: expanded nodes`);
        if (mode === 1) {
          assert.deepEqual(
            cell ?? s.cellOf(e),
            { x: native.x, y: native.y },
            `${label}: flee cell`,
          );
          assert.equal(s.seed, native.seed, `${label}: random state`);
        }
        if (mode === 3)
          assert.deepEqual(
            e.waypoints.map(c => [c.x, c.y]),
            native.waypoints,
            `${label}: waypoints`,
          );
        if (mode === 6) {
          assert.deepEqual(
            e.goal,
            { x: native.x, y: native.y },
            `${label}: exploration destination`,
          );
          assert.equal(s.seed, native.seed, `${label}: exploration random state`);
        }
        if (mode === 13 && !budget)
          assert.equal(hash(s.pf().quads), native.quads, `${label}: reachable quads`);
        if (mode === 15) {
          assert.equal(hash(s.pf().quads), native.quads, `${label}: reachable quads`);
          assert.equal(hash(s.staticDirections), native.mask, `${label}: unshifted start write`);
        }
        if (mode === 0 || mode === 1 || mode >= 10) {
          const b = Buffer.alloc(N * 4),
            P = s.pf();
          for (let i = 0; i < N; i++) {
            b.writeUInt16LE(P.dist[i], i * 4);
            b.writeUInt16LE(P.dir[i], i * 4 + 2);
          }
          assert.equal(hash(b), native.hash, `${label}: entire distance/first-step grid`);
        }
        checks++;
      }
    }
  console.log(
    `${checks} native/JavaScript comparisons passed (search, flee, line, waypoints, exploration, area modes 2/3/4/5/6; ground/air).`,
  );
  let depots = 0;
  for (let seed = 0; seed < 32; seed++)
    for (const mode of [0, 1]) {
      const { s, e } = fixture(seed, false),
        types = mode ? [39, 36] : [15, 12];
      if (seed % 8)
        for (let i = 0; i < 4; i++) {
          const x = 6 + ((seed * 7 + i * 11) % (s.map.width - 12)),
            y = 6 + ((seed * 3 + i * 7) % (s.map.height - 12)),
            o = s.add(types[i % 2], (seed + i) % 5 ? 0 : 1, x, y, {
              progress: (seed + i) % 7 ? 1 : 0.5,
              demolishing: (seed + i) % 11 === 0,
              lockedUntil: (seed + i) % 13 === 0 ? 100 : 0,
              ores: [seed * 1000, i * 12000, (seed + i) * 500],
            });
          o.stock = o.ores.reduce((a, b) => a + b, 0);
        }
      s.refreshObstacles();
      s.initStaticDirections();
      fs.writeFileSync(input, depotInput(s, e, mode));
      const native = JSON.parse(
        execFileSync(probe, [exe, input, String(10 + mode)], { timeout: 5000 }),
      );
      assert.equal(
        s.pathSearch(e, mode),
        native.result & 0xffff,
        `depot seed ${seed}, mode ${mode}`,
      );
      assert.equal(s.pathBudget ?? 0, native.budget, `depot budget seed ${seed}, mode ${mode}`);
      const b = Buffer.alloc(N * 4),
        P = s.pf();
      for (let i = 0; i < N; i++) {
        b.writeUInt16LE(P.dist[i], i * 4);
        b.writeUInt16LE(P.dir[i], i * 4 + 2);
      }
      assert.equal(hash(b), native.hash, `depot grid seed ${seed}, mode ${mode}`);
      depots++;
    }
  console.log(
    `${depots} native/JavaScript depot comparisons passed (both factions, stocks, unfinished/demolished/paralysed/enemy depots, absent depots).`,
  );
  let masks = 0;
  for (const terrain of [0, 0x1000, 0x2000, 0x3000]) {
    const { s, e, target } = fixture(0, false);
    s.map.tiles[10 * s.map.width + 10] = terrain;
    s.buildTerrain();
    s.initStaticDirections();
    const base = encode(s, e, target, 1, 0, 0),
      ops = [];
    for (const layer of [0, 1])
      for (const [x, y] of [
        [10, 10],
        [1, 1],
        [30, 30],
        [15, 16],
      ])
        for (const blocked of [true, true, false, true, false]) {
          ops.push([+blocked, layer, x, y]);
          const tail = Buffer.alloc(4 + ops.length * 16);
          [ops.length, ...ops.flat()].forEach((v, i) => tail.writeUInt32LE(v, i * 4));
          fs.writeFileSync(input, Buffer.concat([base, tail]));
          const native = JSON.parse(execFileSync(probe, [exe, input, '7']));
          s.changeStaticCell(layer, x, y, blocked);
          assert.equal(
            hash(s.staticDirections),
            native.mask,
            `static mask terrain ${terrain}, layer ${layer}, cell ${x},${y}, operation ${ops.length}`,
          );
          masks++;
        }
  }
  console.log(
    `${masks} native/JavaScript static-direction replays passed (overlap, removal, terrain, borders).`,
  );
  let placements = 0;
  for (let seed = 0; seed < 20; seed++)
    for (const air of [false, true]) {
      const { s, e, target } = fixture(seed, air);
      const occupied = s.entities[1];
      for (const goal of [target, s.cellOf(e), s.cellOf(occupied), { x: 0, y: 0 }]) {
        const b = encode(s, e, goal, s.seed, 0, 0);
        for (const [key, id] of s.occupants) {
          const n = s.map.width * s.map.height,
            layer = key >= n,
            cell = key % n,
            x = cell % s.map.width,
            y = Math.floor(cell / s.map.width),
            offset = 40 + N * 2 + (x * 256 + y) * 4;
          b.writeUInt32LE(b.readUInt32LE(offset) | (id << (layer ? 12 : 0)), offset);
        }
        fs.writeFileSync(input, b);
        const native = JSON.parse(execFileSync(probe, [exe, input, air ? '9' : '8']));
        assert.deepEqual(
          air ? s.freeAir(goal.x, goal.y) : s.freeGround(goal.x, goal.y),
          native,
          `placement seed ${seed} layer ${air}, goal ${goal.x},${goal.y}`,
        );
        placements++;
      }
    }
  console.log(
    `${placements} native/JavaScript placement comparisons passed (clockwise rings, occupants, reservations, map edges).`,
  );
  let harass = 0;
  const phases = ['advance', 'withdraw', 'engage', 'recover'],
    states = [0x29, 0x2a, 0x49, 0x4a];
  for (const mode of [20, 21, 22])
    for (let phase = 0; phase < 4; phase++)
      for (const ticks of [0, 1, 10])
        for (const fired of [false, true])
          for (const acquired of [false, true])
            for (const interrupted of [false, true]) {
              if (mode === 21 && phase < 2) continue; // 0x401000 dispatches only states 0x49/0x4a.
              const { s, e } = fixture(0, false),
                goal = s.cellOf(e);
              e.order = {
                kind: 'harass',
                phase: phases[phase],
                ticks,
                fired,
                ...goal,
                origin: { x: 8, y: 8 },
              };
              s.pathTo(e, goal);
              e.path = [];
              e.pathStatus = 0;
              e.pathInterrupted = interrupted;
              e.autoTarget = acquired ? s.add(6, 1, e.x + 1, e.y) : null;
              // A fixed acquisition result isolates the original phase routines from the list manager.
              s.listTarget = () => (acquired ? e.autoTarget : null);
              const tail = Buffer.alloc(24 + 16384);
              [states[phase], ticks, +fired, +interrupted, +acquired, 0].forEach((v, i) =>
                tail.writeUInt32LE(v, i * 4),
              );
              rangeMask.copy(tail, 24);
              fs.writeFileSync(input, Buffer.concat([encode(s, e, goal, s.seed, 0, 0), tail]));
              const native = JSON.parse(execFileSync(probe, [exe, input, String(mode)]));
              if (mode === 20) s.harassArrived(e);
              else if (mode === 21) s.harassSlowTick(e);
              else assert.equal(s.harassOrderDecision(e), native.result);
              assert.equal(states[phases.indexOf(e.order.phase)], native.state);
              assert.equal(e.order.ticks, native.ticks);
              assert.equal(+e.order.fired, native.fired);
              assert.equal(+e.pathInterrupted, native.interrupted);
              assert.deepEqual([e.order.x, e.order.y], native.goal);
              assert.deepEqual([e.order.origin.x, e.order.origin.y], native.origin);
              harass++;
            }
  console.log(
    `${harass} native/JavaScript Harass phase comparisons passed (entry, timers, shots, acquisition, interruption).`,
  );
  {
    const { s, e, target } = fixture(35, false);
    fs.writeFileSync(input, encode(s, e, target, s.seed, 0, 0));
    assert.throws(
      () =>
        execFileSync(probe, [exe, input, '13'], {
          timeout: 5000,
          stdio: ['ignore', 'pipe', 'pipe'],
        }),
      error =>
        error.status === 124 && /open=\d+ free=\d+ nonempty-buckets=0/.test(String(error.stderr)),
    );
    console.log(
      'Original unbounded weighted 256x256 stress search hangs with open nodes but empty buckets; port retains its allocation guard.',
    );
  }
  let aims = 0;
  for (const type of types.filter(t => t.id < 52 && t.weapons.some(w => w.targetMask)))
    for (const targetType of [6, 9, 12])
      for (const moving of [false, true])
        for (const [dx, dy] of [
          [2, 0],
          [-2, 1],
          [1, -2],
          [-1, -1],
        ]) {
          // Movement's 0x4da2a0 rejects these types before calling the aiming routine.
          if (moving && [25, 26, 27, 29, 49].includes(type.id)) continue;
          const s = new Simulation(
            {
              width: 32,
              height: 32,
              tiles: Array(1024).fill(0),
              source: { filename: 'native-aim' },
              players: [{ id: 0 }, { id: 1 }],
              objects: [],
            },
            types,
            { ai: false, fog: false, rangeMask },
          );
          const a = s.add(type.id, 0, 10, 10, { dir: 0, dir1: 0 }),
            b = s.add(targetType, 1, 10 + dx, 10 + dy, { dir: 0 });
          // Compare each enabled slot separately from identical random state.
          for (const weapon of s.weapons(a, b)) {
            s.seed = 1;
            a.wantDir = 0;
            a.wantDir1 = 0;
            delete a.aimPoint;
            fs.writeFileSync(input, aimInput(s, a, b, weapon, moving));
            const native = JSON.parse(execFileSync(probe, [exe, input, '4'], { timeout: 5000 }));
            const result = s.aimed(a, b, weapon, moving),
              label = `aim ${type.id}->${targetType}, ${dx},${dy}, slot ${weapon.slot}, moving ${moving}`;
            assert.equal(+result, native.result, `${label}: return`);
            assert.equal(a.wantDir, native.part0 >> 4, `${label}: hull facing`);
            assert.equal(a.wantDir1, native.part1 >> 4, `${label}: turret facing`);
            assert.equal(s.seed, native.seed, `${label}: random state`);
            if (a.aimPoint)
              assert.deepEqual(
                [a.aimPoint.x, a.aimPoint.y, a.aimPoint.px, a.aimPoint.py],
                native.point,
                `${label}: aim point`,
              );
            aims++;
          }
        }
  console.log(
    `${aims} native/JavaScript aiming comparisons passed (return, hull/turret facing, impact point, random state).`,
  );
  let flights = 0;
  for (const [dx, dy] of [
    [240, 0],
    [0, 120],
    [109, 51],
    [-153, 30],
    [300, -190],
    [-221, -13],
    [-13, -221],
  ])
    for (const speed of [1, 7, 24, 45, 120])
      for (const typeId of [0x42, 0x46, 0x68, 0x8a]) {
        const type = types.find(t => t.id === typeId),
          width = type.projectile.hitW,
          height = type.projectile.hitH,
          centred = [0x42, 0x8a].includes(typeId),
          p = {
            mx: 500,
            my: 500,
            gx: 500 + dx,
            gy: 500 + dy,
            pixelX: 500 + (centred ? -(width >> 1) : type.drawX),
            pixelY: 500 + (centred ? -(height >> 1) : type.drawY),
            travelled: 0,
          };
        const bytes = Buffer.alloc(16 + 0xd7 + 907);
        bytes.writeUInt32LE(speed, 0);
        bytes.writeUInt32LE(600, 4);
        for (const [offset, value] of [
          [0x5a, p.mx],
          [0x5c, p.my],
          [0x5e, p.gx],
          [0x60, p.gy],
          [0x2d, p.pixelX],
          [0x2f, p.pixelY],
          [0x41, typeId],
        ])
          bytes.writeInt16LE(value, 16 + offset);
        rawTypes.copy(bytes, 16 + 0xd7, type.source.offset + 4, type.source.offset + 4 + 907);
        fs.writeFileSync(input, bytes);
        const native = JSON.parse(execFileSync(probe, [exe, input, '5'], { timeout: 5000 })),
          frames = [];
        projectileLine(p);
        for (let tick = 0; tick < 600; tick++) {
          const hit = advanceProjectile(p, speed, width, height);
          frames.push([+hit, p.mx, p.my, p.pixelX, p.pixelY, p.line.error, p.travelled, tick]);
          if (hit) break;
        }
        assert.deepEqual(frames, native, `projectile ${typeId} delta ${dx},${dy} speed ${speed}`);
        flights++;
      }
  console.log(
    `${flights} native/JavaScript projectile trajectories passed (every tick through impact).`,
  );
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
