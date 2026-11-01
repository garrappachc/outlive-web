import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { validateFixture } from './validate.mjs';
import { Simulation } from '../../public/simulation.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
export const executableHash = 'facef6050d6eedb0b264c386a09202187e8e5008d9f29d31b3ee264b10fee984';
export function assets(directory = path.join(root, 'public/assets')) {
  const read = name => fs.readFileSync(path.join(directory, name));
  return {
    types: JSON.parse(read('units.json')),
    raw: read('raw/INFOTIPO.bin'),
    move: read('raw/MOVE.bin'),
    guard: read('raw/GUARD_MSK.bin'),
  };
}
export function createScenario(fixture, data = assets()) {
  validateFixture(fixture);
  const width = fixture.width ?? 32,
    height = fixture.height ?? 32;
  const map = {
    width,
    height,
    source: { filename: 'native-tick' },
    objects: [],
    players: Array.from(
      { length: Math.max(1, ...(fixture.units ?? []).map(u => (u.owner ?? 0) + 1)) },
      (_, id) => ({ id, x: 8, y: 8 }),
    ),
    tiles: Array(width * height).fill(0),
  };
  for (const [x, y] of fixture.walls ?? []) map.tiles[y * width + x] = 0x2000;
  const s = new Simulation(map, data.types, {
    ai: false,
    research: [],
    fog: false,
    move: data.move,
    rangeMask: data.guard.subarray(0, 16384),
    seed: fixture.seed ?? 1,
  });
  for (const owner of fixture.guidedMissiles ?? []) {
    if (s.players[owner]) s.players[owner].research = [43];
  }
  for (const owner of fixture.napalm ?? []) {
    if (s.players[owner]) s.players[owner].research = [...(s.players[owner].research ?? []), 38];
  }
  for (const owner of fixture.incendiary ?? [])
    if (s.players[owner]) s.players[owner].research = [...(s.players[owner].research ?? []), 40];
  for (const owner of fixture.radioactiveCloud ?? [])
    s.players[owner].research = [...(s.players[owner].research ?? []), 117];
  for (const owner of fixture.corrosiveGas ?? [])
    s.players[owner].research = [...(s.players[owner].research ?? []), 36];
  s.tickCount = fixture.startTick ?? 0;
  s.slowCount = Math.floor(s.tickCount / 3);
  s.time = s.tickCount / 15;
  s.wind = {
    dir: 0,
    speed: 50,
    dirTarget: 0,
    speedTarget: 50,
    dirWait: 0,
    speedWait: 0,
    ...fixture.wind,
  };
  for (const u of fixture.units ?? []) {
    const e = s.add(u.type ?? 6, u.owner ?? 0, u.x, u.y, {
      dir: u.dir ?? 0,
      ...([9, 10, 11, 34, 35].includes(u.type) ? { alt: 0, takingOff: false } : {}),
      ...u.state,
      ...((u.type === 5 && fixture.napalm?.includes(u.owner ?? 0)) || u.type === 9 || u.type === 29
        ? { options: { auto: u.state?.auto ?? false } }
        : {}),
    });
    if (e.hp > e.maxHp) throw new Error('Initial HP exceeds type maximum');
    if (u.move) s.issue([e.id], 'move', { x: u.move[0], y: u.move[1] }, e.owner);
  }
  return s;
}
function compareRows(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}
function nativeSnapshot(line) {
  const s = JSON.parse(line);
  s.clouds.sort(compareRows);
  s.gasClouds.sort(compareRows);
  s.projectiles.sort(compareRows);
  s.pendingImpacts.sort(compareRows);
  s.trails.sort(compareRows);
  s.beams.sort(compareRows);
  s.flames.sort(compareRows);
  s.fires.sort(compareRows);
  s.sonicWaves.sort(compareRows);
  s.homingMissiles.sort(compareRows);
  return s;
}
export function snapshot(s) {
  const w = s.wind,
    occupancy = [],
    airOccupancy = [],
    pathCosts = [];
  for (let x = 1; x < s.map.width - 1; x++)
    for (let y = 1; y < s.map.height - 1; y++) {
      const key = y * s.map.width + x,
        id = s.occupants?.get(key) ?? s.footprintIds?.[key] ?? 0,
        reserved = +((s.unitCells?.has(key) ?? false) || !!s.obstacles?.[key]);
      if (id || reserved) occupancy.push([x, y, id, reserved]);
      const airKey = key + s.map.width * s.map.height,
        airId = s.occupants?.get(airKey) ?? 0,
        airReserved = +(s.unitCells?.has(airKey) ?? false);
      if (airId || airReserved) airOccupancy.push([x, y, airId, airReserved]);
    }
  for (let layer = 0; layer < 2; layer++)
    for (let x = 0; x < s.map.width; x++)
      for (let y = 0; y < s.map.height; y++) {
        const cost = s.pathCost(layer, x, y);
        if (cost !== 1) pathCosts.push([layer, x, y, cost]);
      }
  return {
    pathCosts,
    tick: s.tickCount,
    seed: s.seed,
    occupancy,
    airOccupancy,
    pathBudget: s.pathBudget ?? 0,
    gasClouds: (s.clouds ?? [])
      .filter(c => c.gas)
      .map(c => [
        c.x,
        c.y,
        c.attack,
        c.ticks,
        c.radius ?? 0,
        c.fadeAnimation === undefined ? 0x89 : 0x8a,
      ])
      .sort(compareRows),
    clouds: (s.clouds ?? [])
      .filter(c => !c.gas)
      .map(c => [
        c.x,
        c.y,
        c.attack,
        c.ticks,
        c.radius,
        c.fadeAnimation === undefined ? 0x89 : 0x8a,
      ])
      .sort(compareRows),
    trails: s.effects
      .filter(e => [101, 102, 159].includes(e.type))
      .map(e => {
        const t = s.types.get(e.type);
        return [e.type, Math.round(e.x * 48 + 24 + t.drawX), Math.round(e.y * 24 + 12 + t.drawY)];
      })
      .sort(compareRows),
    sonicWaves: s.projectiles
      .filter(p => p.wave)
      .map(p => {
        const t = s.types.get(p.type),
          mx = Math.round(p.x * 48 + 24),
          my = Math.round(p.y * 24 + 12);
        return [
          p.type,
          p.owner,
          p.sourceId,
          p.targetId,
          p.attack,
          p.cx,
          p.cy,
          p.heading,
          p.sx,
          p.sy,
          mx,
          my,
          mx + t.drawX,
          my + t.drawY,
          p.reach,
          p.travelled,
        ];
      })
      .sort(compareRows),
    fires: [...s.idMap.values()]
      .filter(e => e.burn)
      .map(e => {
        const b = e.burn;
        return [e.id, b.type ?? 0, b.damage, b.ticks, b.px ?? 0, b.py ?? 0];
      })
      .sort(compareRows),
    flames: s.beams
      .filter(b => b.flame)
      .map(b => [
        b.type,
        b.owner,
        b.sourceId,
        b.targetId,
        b.attack,
        b.left,
        b.tx,
        b.ty,
        b.dir,
        b.sx,
        b.sy,
      ])
      .sort(compareRows),
    beams: s.beams
      .filter(b => !b.flame)
      .map(b => {
        const t = s.types.get(b.type);
        return [
          b.type,
          b.owner,
          b.sourceId,
          b.targetId,
          b.attack,
          b.left,
          b.sx,
          b.sy,
          b.ex,
          b.ey,
          b.ex + t.drawX,
          b.ey + t.drawY,
        ];
      })
      .sort(compareRows),
    homingMissiles: s.projectiles
      .filter(p => p.homing)
      .map(p => {
        const t = s.types.get(p.type);
        return [
          p.type,
          p.owner,
          p.sourceId,
          p.targetId ?? 0,
          p.attack,
          p.tx,
          p.ty,
          p.heading,
          p.mx,
          p.my,
          p.gx,
          p.gy,
          p.mx + t.drawX,
          p.my + t.drawY,
          p.wait,
          p.trailIn,
        ];
      })
      .sort(compareRows),
    pendingImpacts: s.projectiles
      .filter(p => p.pendingImpact)
      .map(p => [p.type, p.owner, p.sourceId, p.targetId, p.attack, p.tx, p.ty])
      .sort(compareRows),
    projectiles: s.projectiles
      .filter(p => !p.pendingImpact && !p.homing && !p.wave)
      .map(p => [
        p.type,
        p.owner,
        p.sourceId,
        p.targetId,
        p.attack,
        p.tx,
        p.ty,
        p.dir,
        p.mx,
        p.my,
        p.gx,
        p.gy,
        p.pixelX,
        p.pixelY,
        p.line.axis,
        p.line.diagonal,
        p.line.error,
        p.line.axisError,
        p.line.diagonalError,
        p.travelled,
        p.trailIn ?? s.types.get(p.type).projectile.trailEvery,
      ])
      .sort(compareRows),
    wind: [w.dir, w.speed, w.dirTarget, w.speedTarget, w.dirWait, w.speedWait],
    entities: [...s.idMap.values()].map(e => {
      if (e.hp <= 0) return { id: e.id, alive: false };
      const t = s.type(e),
        c = s.occupiedCell(e),
        r = s.cellOf(e);
      if (e.type === 256)
        return {
          id: e.id,
          alive: true,
          queuedOrders: e.pending?.length ?? 0,
          type: e.type,
          owner: e.owner,
          hp: Math.floor(e.hp),
          hpFrac: e.hpFrac ?? 0,
          pixel: [Math.round(e.x * 48 + t.drawX), Math.round(e.y * 24 + t.drawY)],
          cell: [c.x, c.y],
          resource: e.resource,
        };
      return {
        id: e.id,
        alive: true,
        queuedOrders: e.pending?.length ?? 0,
        type: e.type,
        owner: e.owner,
        ...([9, 10, 11, 34, 35].includes(e.type) ? { altitude: e.alt ?? 0 } : {}),
        ...(e.type === 29 ? { radioactiveEnergy: e.energy ?? 0 } : {}),
        ...(e.type === 9 ? { incendiaryEnergy: e.energy ?? 0 } : {}),
        ...(e.type === 5 ? { napalm: [+!!e.active, e.energy ?? 0] } : {}),
        ...(e.type === 35 ? { missileReserve: e.missileReserve ?? 0 } : {}),
        order: [
          e.order?.kind === 'corrosiveGas'
            ? 0x3b
            : e.order?.kind === 'radioactiveCloud'
              ? e.order.automatic
                ? 0x58
                : 0x4f
              : e.order?.kind === 'incendiary'
                ? e.order.automatic
                  ? 0x55
                  : 0x3a
                : e.order?.kind === 'attack'
                  ? e.order.resume
                    ? 6
                    : 3
                  : e.order?.kind === 'hold'
                    ? 7
                    : e.order?.kind === 'flee' && !e.order.fleeComplete
                      ? 24
                      : 1,
          e.goal?.x ?? c.x,
          e.goal?.y ?? c.y,
          e.order?.targetId ?? 0,
        ],
        autoTarget: e.autoTarget?.id ?? 0,
        candidates: [...(e.cands ?? [])],
        waypoints: (e.waypoints ?? []).map(p => [p.x, p.y]),
        hp: Math.floor(e.hp),
        hpFrac: e.hpFrac ?? 0,
        pixel: [Math.round(e.x * 48 + t.drawX), Math.round(e.y * 24 + t.drawY)],
        cell: [c.x, c.y],
        reserved: [r.x, r.y],
        facing: [e.dir, e.wantDir ?? e.dir, e.dir1 ?? 0, e.wantDir1 ?? e.dir1 ?? 0],
        turnWait: [e.turnWait ?? 0, e.turnWait1 ?? 0],
        cooldowns: e.cooldowns,
        paralysis: e.paralysis ?? 0,
        pathStatus: e.pathStatus,
        movement: e.pathStatus === 3 ? (e.mv ?? 0) : 0,
      };
    }),
  };
}
export function encode(s, data) {
  const header = Buffer.alloc(64);
  [
    0x334b4354,
    s.map.width,
    s.map.height,
    s.entities.length,
    s.tickCount,
    s.seed,
    data.move.length,
    data.guard.length,
    ...snapshot(s).wind,
    s.players.length,
  ].forEach((v, i) => header.writeUInt32LE(v, i * 4));
  header.writeUInt32LE(
    s.players.reduce(
      (mask, p) =>
        mask |
        ((p.research?.includes(36) ? 1 << (p.id + 2) : 0) |
          (p.research?.includes(43) ? 1 << p.id : 0) |
          (p.research?.includes(38) ? 1 << (p.id + 8) : 0) |
          (p.research?.includes(40) ? 1 << (p.id + 16) : 0) |
          (p.research?.includes(117) ? 1 << (p.id + 24) : 0)),
      0,
    ),
    60,
  );
  const records = s.entities.map(e => {
    const t = s.type(e),
      b = Buffer.alloc(0xd7 + 907),
      c = s.cellOf(e),
      a = s.occupiedCell(e);
    b.writeUInt16LE(0x2000 | e.dir | ((e.wantDir ?? e.dir) << 4) | ((e.turnWait ?? 0) << 8));
    b.writeUInt16LE(
      (e.type === 7 ? 0 : 0x2000) |
        (e.dir1 ?? 0) |
        ((e.wantDir1 ?? e.dir1 ?? 0) << 4) |
        ((e.turnWait1 ?? 0) << 8),
      6,
    );
    for (let i = 0; i < 6; i++) {
      b.writeUInt16LE(15, i * 6 + 2);
      b.writeUInt16LE(15, i * 6 + 4);
    }
    // Ground unit, order enabled, idle acquisition/help flags (0x4d1870).
    b.writeUInt32LE(
      (e.order?.kind === 'move' ? 0x9008 : 0xf008) |
        ([9, 29].includes(e.type) && e.options?.auto ? 0x100000 : 0),
      0x28,
    );
    // createEntity sets graphics-dirty bit 2; bit 8 belongs to Airstrike and bypasses path costs.
    b[0x2c] = 2;
    b.writeInt16LE(Math.round(e.x * 48 + t.drawX), 0x2d);
    b.writeInt16LE(Math.round(e.y * 24 + t.drawY), 0x2f);
    b[0x40] = t.shadowPart;
    b.writeUInt16LE(e.type, 0x41);
    b[0x43] = b[0x44] = e.owner;
    b[0x45] = 1;
    b[0x4d] = 1;
    b[0x4e] = e.goal?.x ?? c.x;
    b[0x4f] = e.goal?.y ?? c.y;
    b[0x52] = 255;
    b[0x70] = e.type === 0 ? 0 : 5; // Native createEntity help radius (cells).
    b[0x79] = 255;
    b[0x80] = 15;
    b[0x59] = e.pathStatus;
    if (e.type === 35) b.writeUInt32LE(e.missileReserve ?? 0, 0xa0);
    b.writeUInt16LE(e.hp, 0x5a);
    if (e.type === 9 || e.type === 29) b.writeUInt32LE(e.energy ?? 0, 0x5c);
    if (e.type === 5) {
      b[0xa0] = +!!e.active;
      b.writeUInt32LE(e.energy ?? 0, 0x5c);
    }
    b[0x60] = a.x;
    b[0x61] = a.y;
    b[0x62] = c.x;
    b[0x63] = c.y;
    b[0x66] = e.cooldowns[0];
    b[0x67] = e.cooldowns[1];
    b.writeUInt16LE(e.paralysis ?? 0, 0x85);
    b[0x9c] = e.maint;
    b.writeUInt16LE(e.hpFrac ?? 0, 0x9d);
    data.raw.copy(b, 0xd7, t.source.offset + 4, t.source.offset + 4 + 907);
    return b;
  });
  const map = Buffer.alloc(0x60000),
    costs = Buffer.alloc(0x20000, 1);
  for (let x = 0; x < 256; x++)
    for (let y = 0; y < 256; y++) {
      const i = x * 256 + y;
      if (s.inMap(x, y)) map.writeUInt16LE(s.map.tiles[y * s.map.width + x], 0x40000 + i * 2);
      if (s.edge(x, y)) map.writeUInt32LE(0xc000000, i * 4);
    }
  const types = Buffer.alloc(384 * 907);
  for (const t of data.types)
    data.raw.copy(types, t.id * 907, t.source.offset + 4, t.source.offset + 4 + 907);
  return Buffer.concat([header, ...records, map, costs, data.move, data.guard, types]);
}
export function buildProbe(directory) {
  const binary = path.join(directory, 'native-tick-probe');
  execFileSync(
    'gcc',
    [
      '-m32',
      '-g',
      '-O2',
      '-fno-strict-aliasing',
      '-fno-pie',
      '-no-pie',
      '-Wall',
      '-Wextra',
      path.join(root, 'tools/native-tick-probe.c'),
      '-o',
      binary,
    ],
    { stdio: 'pipe' },
  );
  return binary;
}
export class NativeTick {
  static async start({ executable, simulation, data, binary, directory }) {
    if (
      crypto.createHash('sha256').update(fs.readFileSync(executable)).digest('hex') !==
      executableHash
    )
      throw new Error('Unsupported executable SHA-256');
    const input = path.join(directory, 'fixture.bin');
    fs.writeFileSync(input, encode(simulation, data));
    const native = new NativeTick(
      spawn(binary, [executable, input], { stdio: ['pipe', 'pipe', 'pipe'] }),
    );
    try {
      native.initial = await native.read();
      return native;
    } catch (error) {
      native.close();
      throw error;
    }
  }
  constructor(child) {
    this.child = child;
    this.requests = [];
    this.lines = [];
    this.pending = [];
    this.stderr = '';
    child.stderr.on('data', b => (this.stderr = (this.stderr + b).slice(-65536)));
    child.stdin.on('error', () => {});
    createInterface({ input: child.stdout }).on('line', line => {
      const waiter = this.pending.shift();
      if (waiter) waiter.resolve(line);
      else this.lines.push(line);
    });
    const failed = error => {
      this.error = error;
      for (const p of this.pending.splice(0)) p.reject(error);
    };
    child.on('error', failed);
    child.on('close', (code, signal) =>
      failed(new Error(`Native probe exited (${signal ?? code}): ${this.stderr}`)),
    );
  }
  async read() {
    if (this.lines.length) return nativeSnapshot(this.lines.shift());
    if (this.error) throw this.error;
    let timer;
    try {
      return nativeSnapshot(
        await Promise.race([
          new Promise((resolve, reject) => this.pending.push({ resolve, reject })),
          new Promise(
            (_, reject) =>
              (timer = setTimeout(() => {
                this.child.kill();
                reject(new Error('Native probe response timeout'));
              }, 15000)),
          ),
        ]),
      );
    } finally {
      clearTimeout(timer);
    }
  }
  async step() {
    this.requests.push('step');
    this.child.stdin.write('step\n');
    return this.read();
  }
  async command(command) {
    if (
      !['move', 'stop', 'attack', 'incendiary', 'radioactiveCloud', 'corrosiveGas'].includes(
        command.kind,
      )
    )
      throw new Error('Unsupported native command');
    const request = `command ${command.id} ${command.kind === 'corrosiveGas' ? 6 : command.kind === 'radioactiveCloud' ? 5 : command.kind === 'incendiary' ? (command.targetId ? 4 : 3) : command.kind === 'attack' ? 2 : command.kind === 'move' ? 1 : 0} ${command.targetId ?? command.x ?? 1} ${command.y ?? 1}`;
    this.requests.push(request);
    this.child.stdin.write(request + '\n');
    return this.read();
  }
  close() {
    this.child.kill();
  }
}
export function differences(expected, actual, prefix = '') {
  if (Object.is(expected, actual)) return [];
  if (expected && actual && typeof expected === 'object' && typeof actual === 'object')
    return [...new Set([...Object.keys(expected), ...Object.keys(actual)])].flatMap(key =>
      differences(expected[key], actual[key], prefix ? `${prefix}.${key}` : key),
    );
  return [{ field: prefix, native: expected, port: actual }];
}
export async function compareScenario(
  fixture,
  { executable, data = assets(), binary, failureDirectory, onSnapshot } = {},
) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'outlive-tick-'));
  let native,
    previous,
    currentTick = fixture.startTick ?? 0;
  try {
    const s = createScenario(fixture, data);
    native = await NativeTick.start({
      executable,
      simulation: s,
      data,
      binary: binary ?? buildProbe(directory),
      directory,
    });
    let expected = native.initial;
    for (let i = 0; i <= (fixture.ticks ?? 1); i++) {
      const actual = snapshot(s),
        diff = differences(expected, actual);
      if (diff.length) {
        const report = {
          executableHash,
          fixture,
          tick: s.tickCount,
          differences: diff,
          previous,
          native: expected,
          port: actual,
        };
        if (failureDirectory) {
          fs.mkdirSync(failureDirectory, { recursive: true });
          fs.writeFileSync(
            path.join(failureDirectory, 'mismatch.json'),
            JSON.stringify(report, null, 2),
          );
          fs.writeFileSync(
            path.join(failureDirectory, 'fixture.json'),
            JSON.stringify(fixture, null, 2),
          );
          fs.writeFileSync(path.join(failureDirectory, 'port-save.json'), s.save());
          fs.copyFileSync(
            path.join(directory, 'fixture.bin'),
            path.join(failureDirectory, 'fixture.bin'),
          );
        }
        throw new Error(`Tick ${s.tickCount}: ${JSON.stringify(diff.slice(0, 8))}`);
      }
      onSnapshot?.(expected);
      if (i < (fixture.ticks ?? 1)) {
        previous = { native: expected, port: actual };
        currentTick = s.tickCount + 1;
        for (const command of fixture.commands ?? [])
          if (command.tick === s.tickCount + 1) {
            await native.command(command);
            s.issue(
              [command.id],
              command.kind,
              command.targetId !== undefined
                ? s.byId(command.targetId)
                : command.kind === 'corrosiveGas'
                  ? s.cellOf(s.byId(command.id))
                  : ['move', 'incendiary', 'radioactiveCloud'].includes(command.kind)
                    ? { x: command.x, y: command.y }
                    : null,
              s.byId(command.id).owner,
            );
          }
        expected = await native.step();
        s.tick();
      }
    }
    return { ticks: fixture.ticks ?? 1 };
  } catch (error) {
    if (failureDirectory) {
      fs.mkdirSync(failureDirectory, { recursive: true });
      fs.writeFileSync(
        path.join(failureDirectory, 'fixture.json'),
        JSON.stringify(fixture, null, 2),
      );
      const input = path.join(directory, 'fixture.bin');
      if (fs.existsSync(input)) fs.copyFileSync(input, path.join(failureDirectory, 'fixture.bin'));
      fs.writeFileSync(
        path.join(failureDirectory, 'requests.txt'),
        (native?.requests ?? []).join('\n') + '\n',
      );
      fs.writeFileSync(
        path.join(failureDirectory, 'error.json'),
        JSON.stringify(
          { tick: currentTick, error: error.message, stderr: native?.stderr, previous },
          null,
          2,
        ),
      );
    }
    throw error;
  } finally {
    native?.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
}
