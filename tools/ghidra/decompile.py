"""Read the raw or annotated //==== NAME @ address export format."""
from pathlib import Path
import json
import re

HEADER = re.compile(r'^//==== (\S+) @ ([0-9a-fA-F]+)\s*$', re.M)


def functions(path):
    source = Path(path).read_text()
    headers = list(HEADER.finditer(source))
    if not headers:
        raise ValueError('No Ghidra export headers found')
    return [(int(header[2], 16), header[1], source[header.start():headers[i+1].start() if i+1 < len(headers) else len(source)])
            for i, header in enumerate(headers)]


def resolve(blocks, query, export=None):
    for address, name, body in blocks:
        if name == query:
            return address, name, body
    address = int(query.removeprefix('0x'), 16)
    for block in blocks:
        if block[0] == address:
            return block
    # Use real Ghidra function body ranges, including non-contiguous bodies.
    # The preceding entry alone cannot distinguish code from padding or data.
    if export is not None:
        manifest = Path(str(export) + '.functions.json')
        if manifest.exists():
            for entry in json.loads(manifest.read_text()):
                if any(start <= address <= end for start, end in entry['ranges']):
                    for block in blocks:
                        if block[0] == entry['address'] and block[1] == entry['name']:
                            return block
    raise ValueError(f'No function starts at {query}; use an entry address or name')
