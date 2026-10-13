# Readable Outlive decompile

These scripts rebuild an annotated **Ghidra 12.1.4** project from the recovered,
unprotected 2001 `Outlive.exe`, then export every function as C. This is analysis
output, not a recompilable source port. The executable must have SHA-256
`facef6050d6eedb0b264c386a09202187e8e5008d9f29d31b3ee264b10fee984`.
The protected installation executable and `Editor.exe` are different binaries.

## Rebuild

Install Ghidra outside this repository, with a compatible JDK (tested with system
OpenJDK 26), Python 3, and the extracted assets produced by `npm run extract`.
No Python packages or additional Ghidra plugins are needed.

```sh
tools/ghidra/rebuild.sh /path/to/Outlive.exe
```

Defaults:

- Ghidra: `~/tools/ghidra/ghidra_12.1.4_PUBLIC` (`GHIDRA_HOME` overrides it).
- Output: `~/outlive-analysis` (`OUTLIVE_GHIDRA_HOME` overrides it).
- Binary, when omitted: `$OUTLIVE_GHIDRA_HOME/Outlive.exe`.
- Assets: `public/assets`; an optional second argument selects another directory.

Every invocation creates a new `runs/run-…` directory, imports and auto-analyzes
the binary, applies annotations, exports `outlive.c`, and checks five known
functions. Existing runs are preserved. The script prints progress; full output
is in `console.log`, `headless.log`, and `scripts.log`. A successful run updates
`latest-run.txt`. Open its `project/outlive.gpr` with Ghidra to inspect the types
and labels interactively. Ghidra can exit successfully after a script error, so
the wrapper also requires annotation/export completion files and readability
checks before declaring success.

The original project and scratch extracts from the handoff were preserved in
`~/outlive-analysis/raw/`, and the binary was copied into the output
root. These are backups, not prerequisites for rebuilding.

## What is applied

- `annotations.json`: packed structures, explicit overlays, enums, global pointer
  types, known data arrays, and a small set of verified parameter types/storage.
  Offsets are in bytes. Array dimensions use C order. Unknown storage stays
  undefined; Ghidra displays neutral offset-based names.
- `symbols.csv`: `address,name,comment`, with evidence from repository docs and
  source comments. Empty names retain Ghidra's symbol but add the evidence.
  Exact function entries are renamed; interior instruction addresses receive
  comments/labels without renaming the surrounding function. `EDITOR_ONLY:`
  rows are intentionally excluded from this executable.
- `prepare.py`: verifies the binary hash and layout bounds/overlaps, then adds
  type, HOT, and research enums from **local** `units.json`,
  `interface/hud-hum-640.json`, and `research.json`. Sparse IDs are retained; duplicate
  display names get stable ID prefixes. Generated names stay in the run directory.
- `AnnotateOutlive.java`: applies real Ghidra data types and symbols. The entity
  global is an `Entity *` stored at `0x597a24`, not an inline array in the executable.
  Player, research, battle and map globals follow the same indirection rule.
- `ExportDecomp.java`: exports actual decompiler C with the stable header
  `//==== NAME @ address`. It does not rewrite C text. Errors/cancellation leave
  a `.partial` export, not a success marker.

The research table starts with 256 reserved 75-byte records at offset zero.
`+0x12` is a record's prerequisite count, `+0x2c` its value. Status records start
at `+0x4b00`, with flags at `+5`: masks 1 available, 2 researched, 4 researchable.
Entity tails and several INFOTIPO ranges overlap by entity/type class; unions
preserve those interpretations instead of assigning contradictory offsets.

Only evidence-backed names are semantic. State/order values without a confirmed
meaning use `STATE_0xNN` / `ORDER_0xNN`. ID/state enums are applied through record
fields and verified parameters, so matching comparisons and switches become
symbolic. Numeric constants unrelated to those typed values stay numeric;
there is no blanket substitution or equate application across unrelated operands.
Decompiler temporaries, casts, indirect calls and untyped areas still need work.
The x87 runtime helper at `0x54cfb2` has an inferred custom parameter layout
that causes an overlapping-input-varnodes error. Its inferred parameters are
reset to DEFAULT dynamic storage so the decompiler can recover them again.
This does not assert a zero-argument prototype or remove local variables;
the helper's low-level floating-point code remains imperfectly recovered.

## Inspect an export

```sh
# Defaults to the last successful rebuild; both address and name work.
tools/ghidra/fn.sh 4e6470
tools/ghidra/fn.sh dockGathererAtSource /path/to/outlive.c
python3 tools/ghidra/callers.py /path/to/outlive.c 4e6470 tickWind
python3 tools/ghidra/check_export.py /path/to/outlive.c
```

`fn.sh` accepts entry addresses (with or without `0x`) or names. For interior
addresses it uses Ghidra's real function ranges from the adjacent
`outlive.c.functions.json`, including non-contiguous bodies, and rejects gaps.
Old exports without that sidecar support exact entries and names. `callers.py`
supports original `FUN_…` exports and renamed exports, resolves
the tick roots by address, and reports direct call paths only; indirect dispatch
cannot be reconstructed reliably from C text alone.

For a fast iteration, use a **copy** of an existing project and run headless with
`-process Outlive.exe -noanalysis`, then the same two post-scripts. The annotation
script takes generated JSON, `symbols.csv`, and a report output path; the export
script takes an output path and optionally function entry addresses in hex.
Re-run `prepare.py` into a new file after changing the schema.

## Validation

```sh
python3 tools/ghidra/test_tools.py
```

The helper checks cover binary identity, layout bounds and overlaps, enum width, both export name
formats, cyclic call graphs, non-contiguous function bodies, and failed exports.
The rebuild separately checks real decompiler output for `0x4e38c0`, `0x4e6470`,
`0x43a000`, `0x4171d0`, and `0x412650`. These checks establish annotation/readability
correctness, not runtime equivalence of every inferred field or mechanic.

Validated on the supported binary with Ghidra 12.1.4 / OpenJDK 26.0.2.1:
a clean rebuild exported **2,702 functions with zero failures**, all five
readability checks passed, and all nine helper tests passed.

## Keep generated content private

Commit only these authored scripts, layouts, symbol annotations and documentation.
Never commit/publish the executable, Ghidra projects, exported C/assembly,
extracted assets, generated enum input, or logs containing game data. The rebuild
wrapper refuses an output root inside the repository. Git ignores common binary,
project and export filenames as a second safeguard.
