#!/usr/bin/env bash
# Each invocation imports into a new persistent directory; previous runs remain intact.
set -euo pipefail
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo_dir=$(cd -- "$script_dir/../.." && pwd)
ghidra_dir=${GHIDRA_HOME:-"$HOME/tools/ghidra/ghidra_12.1.4_PUBLIC"}
state_dir=${OUTLIVE_GHIDRA_HOME:-"$HOME/outlive-analysis"}
binary=${1:-"$state_dir/Outlive.exe"}
assets=${2:-"$repo_dir/public/assets"}
if [[ $# -gt 2 ]]; then
  echo 'Usage: rebuild.sh [Outlive.exe [extracted-assets-directory]]' >&2
  exit 2
fi
if [[ ! -x "$ghidra_dir/support/analyzeHeadless" ]]; then
  echo "Ghidra not found: $ghidra_dir (set GHIDRA_HOME)" >&2
  exit 1
fi
# Outputs must stay outside the source tree, even if a caller overrides the default.
state_dir=$(realpath -m -- "$state_dir")
case "$state_dir/" in "$repo_dir/"*) echo 'Choose OUTLIVE_GHIDRA_HOME outside the repository' >&2; exit 1;; esac
case "$state_dir/" in */.*) echo 'Ghidra project paths cannot contain hidden directories; choose another OUTLIVE_GHIDRA_HOME' >&2; exit 1;; esac
mkdir -p -- "$state_dir/runs"
run_dir=$(mktemp -d "$state_dir/runs/run-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX")
printf 'Rebuilding in %s\n' "$run_dir"
python3 "$script_dir/prepare.py" "$binary" "$run_dir/annotations.json" --assets "$assets"
mkdir -- "$run_dir/project"
"$ghidra_dir/support/analyzeHeadless" "$run_dir/project" outlive \
  -import "$binary" -scriptPath "$script_dir" \
  -postScript AnnotateOutlive.java "$run_dir/annotations.json" "$script_dir/symbols.csv" "$run_dir/annotations.txt" \
  -postScript ExportDecomp.java "$run_dir/outlive.c" \
  -log "$run_dir/headless.log" -scriptlog "$run_dir/scripts.log" \
  >"$run_dir/console.log" 2>&1 &
headless_pid=$!
trap 'kill "$headless_pid" 2>/dev/null || true' INT TERM
# Progress without hiding Ghidra's full log or treating its exit status as sufficient.
while kill -0 "$headless_pid" 2>/dev/null; do
  sleep 10
  tail -n 1 "$run_dir/console.log"
done
if ! wait "$headless_pid" || [[ ! -s "$run_dir/annotations.txt" || ! -s "$run_dir/outlive.c.ok" ]]; then
  tail -n 25 "$run_dir/console.log" >&2
  printf 'Rebuild failed; inspect %s\n' "$run_dir/console.log" >&2
  exit 1
fi
python3 "$script_dir/check_export.py" "$run_dir/outlive.c"
printf '%s\n' "$run_dir" > "$state_dir/latest-run.txt"
printf 'Project: %s/project/outlive.gpr\nExport: %s/outlive.c\n' "$run_dir" "$run_dir"
