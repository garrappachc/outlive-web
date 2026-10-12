#!/usr/bin/env python3
"""Print a function by entry address or name, optionally from a specific export."""
import argparse
import os
from pathlib import Path
from decompile import functions, resolve

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('function')
parser.add_argument('export', nargs='?', type=Path)
args = parser.parse_args()
if args.export is None:
    state = Path(os.environ.get('OUTLIVE_GHIDRA_HOME', Path.home() / 'outlive-analysis'))
    args.export = Path((state / 'latest-run.txt').read_text().strip()) / 'outlive.c'
try:
    print(resolve(functions(args.export), args.function, args.export)[2], end='')
except ValueError as error:
    parser.exit(1, f'{error}\n')
