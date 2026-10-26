import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateFixture } from '../tools/native-tick/validate.mjs';
import {
  assets,
  buildProbe,
  compareScenario,
  differences,
  NativeTick,
  createScenario,
} from '../tools/native-tick/harness.mjs';
import { scenarios } from '../tools/native-tick/fixtures.mjs';

test('native tick fixtures reject unsupported or ambiguous state', () => {
  for (const fixture of scenarios) assert.equal(validateFixture(fixture), fixture);
  for (const bad of [
    { units: [{ type: 9, x: 8, y: 8 }] },
    { units: [{ x: 8, y: 8, state: { order: 'attack' } }] },
    {
      units: [
        { x: 8, y: 8 },
        { x: 8, y: 8 },
      ],
    },
    { walls: [[8, 8]], units: [{ x: 8, y: 8 }] },
    { units: [{ x: 8, y: 8, move: null }] },
    { ticks: -1 },
    { startTick: 100 },
    { seed: 0 },
    { units: [{ x: 8, y: 8 }], commands: [{ tick: 1, id: 1, kind: 'attack' }] },
  ])
    assert.throws(() => validateFixture(bad));
});

test('native tick differences identify missing fields and exact array paths', () => {
  assert.deepEqual(differences({ entities: [{ hp: 10 }], seed: 1 }, { entities: [{ hp: 9 }] }), [
    { field: 'entities.0.hp', native: 10, port: 9 },
    { field: 'seed', native: 1, port: undefined },
  ]);
});

test(
  'original native dispatchers match small scenarios tick by tick',
  {
    skip: !process.env.OUTLIVE_EXE && 'Set OUTLIVE_EXE to enable original-code execution',
  },
  async t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'native-tick-test-'));
    try {
      const data = assets(),
        binary = buildProbe(directory),
        executable = process.env.OUTLIVE_EXE;
      for (const fixture of scenarios)
        await t.test(fixture.name, async () => {
          await compareScenario(fixture, { executable, binary, data });
        });
      await t.test(
        'a changed port regeneration rate produces a replayable first divergence',
        async () => {
          const changed = { ...data, types: structuredClone(data.types) };
          changed.types.find(t => t.id === 0).regen = 65536;
          const failureDirectory = path.join(directory, 'failure');
          const fixture = { ticks: 6, units: [{ type: 0, x: 8, y: 8, state: { hp: 50 } }] };
          await assert.rejects(
            compareScenario(fixture, { executable, binary, data: changed, failureDirectory }),
            /Tick 3:/,
          );
          const report = JSON.parse(fs.readFileSync(path.join(failureDirectory, 'mismatch.json')));
          assert.equal(
            fs.readFileSync(path.join(failureDirectory, 'requests.txt'), 'utf8'),
            'step\nstep\nstep\n',
          );
          assert.equal(report.tick, 3);
          assert.equal(report.previous.native.tick, 2);
          assert(report.differences.some(d => d.field.startsWith('entities.0.hp')));
          assert.deepEqual(
            JSON.parse(fs.readFileSync(path.join(failureDirectory, 'fixture.json'))),
            fixture,
          );
          assert(fs.statSync(path.join(failureDirectory, 'fixture.bin')).size > 0);
          assert.equal(
            JSON.parse(fs.readFileSync(path.join(failureDirectory, 'port-save.json'))).tickCount,
            3,
          );
        },
      );
      await t.test(
        'persistent worker can advance a single tick and reports invalid requests',
        async () => {
          const simulation = createScenario({ units: [{ x: 8, y: 8 }] }, data);
          const native = await NativeTick.start({
            executable,
            simulation,
            data,
            binary,
            directory,
          });
          try {
            assert.equal(native.initial.tick, 0);
            assert.equal((await native.step()).tick, 1);
            native.child.stdin.write('unsupported\n');
            await assert.rejects(native.read(), /unknown request/);
          } finally {
            native.close();
          }
        },
      );
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  },
);
