#!/usr/bin/env bash

# run_quiet "<what it does>" <command...>
# Runs the command with its output hidden and prints one line ("<what>: done"). If it fails, prints the failure, the lines
# that say "error:", the end of the output and where the whole log is, and returns the command's exit status.
run_quiet() {
  local label="$1"
  shift
  local log
  log="$(mktemp -t pm-install.XXXXXX)"
  local status=0
  "$@" >"$log" 2>&1 || status=$?
  if [[ $status -eq 0 ]]; then
    echo "$label: done"
    rm -f "$log"
    return 0
  fi
  echo "$label: FAILED (exit $status)" >&2
  grep -E 'error:|fatal error|Error:|FAILED' "$log" | awk '!seen[$0]++' | head -20 >&2 || true
  echo "--- end of the output (full log: $log) ---" >&2
  tail -n 30 "$log" >&2
  return "$status"
}
