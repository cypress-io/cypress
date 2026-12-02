#!/bin/bash
# Interleaved A/B batch: ROUNDS rounds, each running every variant once, in a
# rotated order so no variant always follows the same neighbour.
#   ./batch.sh <outDir> <rounds> <variant>...
# A variant named "base" uses the shipped 16.5.0 binary; any other name uses
# /home/user/bench-work/variants/<name>/Cypress.
set -u
OUT=$1; ROUNDS=$2; shift 2
VARIANTS=("$@")
N=${#VARIANTS[@]}
cd "$(dirname "$0")"
grep -m1 'model name' /proc/cpuinfo > "$OUT.cpu.txt" 2>/dev/null || true
for ((r = 0; r < ROUNDS; r++)); do
  for ((k = 0; k < N; k++)); do
    v=${VARIANTS[$(((k + r) % N))]}
    bin=/root/.cache/Cypress/16.5.0/Cypress
    [ "$v" != base ] && bin=/home/user/bench-work/variants/$v/Cypress
    echo "round $r: $v $(date -u +%H:%M:%S)"
    node gap-electron.mjs --label "$v" --binary "$bin" --out "$OUT" --trace odd --cdp-port 9333 2>&1 | grep -E "exit|Error" | head -3
  done
done
echo BATCH DONE
