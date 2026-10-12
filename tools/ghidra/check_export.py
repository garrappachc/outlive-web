#!/usr/bin/env python3
"""Check meaningful readability in the five handoff acceptance functions."""
import sys
from decompile import functions, resolve

checks = {
    0x4e38c0: ('tickBuilderConstruction', ['entities[', '.state', 'maxHp', 'buildTicks']),
    0x4e6470: ('dockGathererAtSource', ['entities[', '.typeId', 'cellX', 'STATE_GATHER_LOADING']),
    0x43a000: ('buildCommandPanel', ['entities[', '.state', 'playerManager->', 'buttonCounts']),
    0x4171d0: ('spreadTreeFire', ['entities[', '.state', 'battle->windSpeed']),
    0x412650: ('tickWind', ['battle->windDirection', 'battle->windSpeed', 'randomBounded']),
}
blocks = functions(sys.argv[1])
if len({address for address, _, _ in blocks}) != len(blocks):
    raise SystemExit('Duplicate function entry addresses')
for _, name, body in blocks:
    if '// FAILED:' in body:
        raise SystemExit(f'Decompiler failed for {name}')
for address, (expected_name, tokens) in checks.items():
    _, name, body = resolve(blocks, hex(address))
    if name != expected_name:
        raise SystemExit(f'Wrong name at {address:x}: {name}')
    for token in tokens:
        if token not in body:
            raise SystemExit(f'Missing {token!r} in {name}')
    if 'DAT_00597a24' in body or '// FAILED:' in body:
        raise SystemExit(f'Unannotated or failed function: {name}')
    print(f'PASS {address:x} {name}')
print(f'{len(blocks)} exported functions; acceptance checks passed')
