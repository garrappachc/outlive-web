#!/usr/bin/env python3
"""Build local Ghidra input; never copy extracted names into the repository."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import unicodedata

ROOT = Path(__file__).resolve().parents[2]


def identifier(text):
    text = unicodedata.normalize('NFKD', text).encode('ascii', 'ignore').decode()
    return re.sub(r'[^A-Za-z0-9]+', '_', text).strip('_').upper()[:72]


def prepare(binary, assets):
    spec = json.loads((Path(__file__).with_name('annotations.json')).read_text())
    if hashlib.sha256(binary.read_bytes()).hexdigest() != spec['binary_sha256']:
        raise ValueError('Different executable build; annotations require re-analysis')
    for file, key, enum, prefix, id_key in [
        ('units.json', None, 'TypeId', 'TYPE', 'id'),
        ('research.json', None, 'ResearchId', 'RESEARCH', 'id'),
        ('interface/hud-hum-640.json', 'hotspots', 'HotId', 'HOT', 'i'),
    ]:
        path = assets / file
        if not path.exists():
            raise ValueError(f'Missing {path}; run npm run extract first or pass --assets')
        records = json.loads(path.read_text())
        if key:
            records = records[key]
        seen = set()
        for record in records:
            value = record[id_key]
            if value in seen:
                raise ValueError(f'Duplicate {enum} id {value}')
            seen.add(value)
            text = record.get('name', record.get('text', ''))
            name = identifier(text.split('\x02')[0])
            symbol = f'{prefix}_{value:03X}' + (f'_{name}' if name else '')
            spec['enums'][enum]['values'][symbol] = hex(value)
    validate(spec)
    return spec


def validate(spec):
    """Reject overlaps and size mistakes before changing a Ghidra project."""
    sizes = {'u8': 1, 'i8': 1, 'char': 1, 'u16': 2, 'i16': 2, 'u32': 4, 'i32': 4}
    sizes.update({name: data['size'] for name, data in spec['enums'].items()})
    sizes.update({name: int(data['size'], 0) for name, data in spec['structures'].items()})

    def size(type_name):
        match = re.fullmatch(r'(.+)\[(\d+)\]', type_name)
        if match:
            return size(match[1]) * int(match[2])
        if type_name.endswith('*'):
            if type_name[:-1] not in sizes:
                raise ValueError(f'Unknown pointer type {type_name}')
            return 4
        return sizes[type_name]

    for name, data in spec['structures'].items():
        occupied = set()
        names = set()
        for offset, type_name, field, _ in data['fields']:
            start = int(offset, 0)
            end = start + size(type_name)
            if start < 0 or end > sizes[name] or field in names:
                raise ValueError(f'Invalid field {name}.{field}: {start:#x}..{end:#x}')
            names.add(field)
            span = set(range(start, end))
            if data['union']:
                if start:
                    raise ValueError(f'Union member {name}.{field} has nonzero offset')
            elif occupied & span:
                raise ValueError(f'Overlapping field {name}.{field}')
            occupied |= span
    for data in spec['enums'].values():
        values = [int(v, 0) for v in data['values'].values()]
        if len(set(values)) != len(values):
            raise ValueError('Duplicate enum values')
        if any(v < 0 or v >= 1 << (8 * data['size']) for v in values):
            raise ValueError('Enum value exceeds storage size')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('binary', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--assets', type=Path, default=ROOT / 'public/assets')
    args = parser.parse_args()
    if args.output.resolve().is_relative_to(ROOT):
        parser.error('Generated enum input must be outside the repository')
    spec = prepare(args.binary, args.assets)
    # Rebuild supplies a new external run directory. Refuse to replace another file.
    with args.output.open('x') as out:
        json.dump(spec, out, indent=2)
        out.write('\n')


if __name__ == '__main__':
    main()
