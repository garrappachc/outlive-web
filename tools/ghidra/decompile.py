"""Read the raw or annotated //==== NAME @ address export format."""
from pathlib import Path
import re

HEADER = re.compile(r'^//==== (\S+) @ ([0-9a-fA-F]+)\s*$', re.M)


def functions(path):
    source = Path(path).read_text()
    headers = list(HEADER.finditer(source))
    if not headers:
        raise ValueError('No Ghidra export headers found')
    return [(int(header[2], 16), header[1], source[header.start():headers[i+1].start() if i+1 < len(headers) else len(source)])
            for i, header in enumerate(headers)]


def resolve(blocks, query):
    for address, name, body in blocks:
        if name == query:
            return address, name, body
    address = int(query.removeprefix('0x'), 16)
    for block in blocks:
        if block[0] == address:
            return block
    raise ValueError(f'No function starts at {query}; use an entry address or name')
