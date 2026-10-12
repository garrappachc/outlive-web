#!/usr/bin/env python3
"""Find call paths to the 5 Hz / 15 Hz roots, using either old or annotated names."""
import argparse
import re
from collections import deque
from decompile import functions, resolve


def paths_to_roots(blocks, target, depth):
    names = {name for _, name, _ in blocks}
    callers = {name: set() for name in names}
    for _, name, body in blocks:
        for callee in set(re.findall(r'\b([A-Za-z_]\w*)\s*\(', body)) & names:
            if callee != name:
                callers[callee].add(name)
    roots = {name for address, name, _ in blocks if address in (0x401000, 0x402730)}
    queue = deque([(target,)])
    while queue:
        path = queue.popleft()
        if path[-1] in roots:
            yield path
        elif len(path) <= depth:
            for caller in sorted(callers[path[-1]]):
                if caller not in path:
                    queue.append((*path, caller))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('export')
    parser.add_argument('functions', nargs='+')
    parser.add_argument('--depth', type=int, default=8)
    parser.add_argument('--limit', type=int, default=4)
    args = parser.parse_args()
    blocks = functions(args.export)
    for query in args.functions:
        try:
            _, name, _ = resolve(blocks, query)
        except ValueError as error:
            parser.exit(1, f'{error}\n')
        print(name)
        found = False
        for i, path in enumerate(paths_to_roots(blocks, name, args.depth)):
            found = True
            print('  ' + ' <- '.join(path))
            if i + 1 >= args.limit:
                break
        if not found:
            print(f'  No direct call path within {args.depth} edges (indirect dispatch is not resolved).')


if __name__ == '__main__':
    main()
