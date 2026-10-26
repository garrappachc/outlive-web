#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assets, buildProbe, compareScenario } from './native-tick/harness.mjs';
import { scenarios } from './native-tick/fixtures.mjs';

const args = process.argv.slice(2),
  options = {};
for (let i = 0; i < args.length; i++) {
  const key = args[i];
  if (key === '--help') {
    console.log(
      'Usage: node tools/verify-ticks-native.mjs --exe /path/to/Outlive.exe [--fixture file.json] [--scenario name] [--out directory] [--assets directory]',
    );
    process.exit(0);
  }
  if (!['--exe', '--fixture', '--scenario', '--out', '--assets'].includes(key) || !args[i + 1])
    throw new Error(`Unknown or incomplete option: ${key}`);
  options[key.slice(2)] = args[++i];
}
const executable = options.exe ?? process.env.OUTLIVE_EXE;
if (!executable)
  throw new Error('Specify --exe or OUTLIVE_EXE (the recovered gameplay executable).');
const fixtures = options.fixture
  ? [JSON.parse(fs.readFileSync(options.fixture, 'utf8'))]
  : options.scenario
    ? scenarios.filter(f => f.name === options.scenario)
    : scenarios;
if (!fixtures.length) throw new Error(`Unknown scenario: ${options.scenario}`);
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'outlive-tick-build-'));
try {
  const binary = buildProbe(directory),
    data = assets(options.assets);
  let total = 0;
  for (const [i, fixture] of fixtures.entries()) {
    const name = fixture.name ?? `fixture-${i + 1}`;
    const failureDirectory = path.resolve(
      options.out ?? 'artifacts/native-tick',
      `${Date.now()}-${i}`,
    );
    try {
      const { ticks } = await compareScenario(fixture, {
        executable,
        binary,
        data,
        failureDirectory,
      });
      total += ticks;
      console.log(`PASS ${name}: ${ticks} ticks`);
    } catch (error) {
      console.error(`FAIL ${name}: ${error.message}\nDiagnostics: ${failureDirectory}`);
      process.exitCode = 1;
      break;
    }
  }
  if (!process.exitCode)
    console.log(`${fixtures.length} scenarios, ${total} native/port tick comparisons passed.`);
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}
