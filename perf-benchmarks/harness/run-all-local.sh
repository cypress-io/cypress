#!/usr/bin/env bash
# Runs every local (non-Cloud) measurement batch in order, one at a time,
# committing and pushing each batch's raw results as soon as it finishes so a
# container restart can't lose them. Batches already completed (a
# results/<batch>/DONE marker exists) are skipped, so the script can simply be
# started again after an interruption.
#
#   harness/run-all-local.sh [batch …]     (default: every local batch)
set -uo pipefail
cd "$(dirname "$0")/.."

BATCHES=("$@")
if [ ${#BATCHES[@]} -eq 0 ]; then
  # Most important first, so an interruption costs the least.
  BATCHES=(run-chrome startup-run open-startup open-run ct-webpack ct-vite run-electron verify ablation)
fi

BRANCH=claude/serene-ptolemy-xntxp0

commit_batch () {
  local batch=$1 status=$2
  local dir=results/$batch

  if [ -f "$dir/runs.jsonl" ]; then
    # Merge any earlier compressed records with the new plain ones.
    if [ -f "$dir/runs.jsonl.gz" ]; then
      { gunzip -c "$dir/runs.jsonl.gz"; cat "$dir/runs.jsonl"; } | gzip -9 > "$dir/runs.jsonl.gz.new" && mv "$dir/runs.jsonl.gz.new" "$dir/runs.jsonl.gz"
    else
      gzip -9 -c "$dir/runs.jsonl" > "$dir/runs.jsonl.gz"
    fi
    rm "$dir/runs.jsonl"
  fi

  git -C .. add "perf-benchmarks/$dir" >/dev/null 2>&1
  git -C .. commit -q -m "chore: record benchmark batch $batch ($status)

Raw per-run records and logs from harness/run.mjs on this container.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01WUv8r5MZpA4cbG6HNz7amo" -- "perf-benchmarks/$dir" || true

  for i in 1 2 3 4; do
    git -C .. push -q origin "$BRANCH" && return 0
    sleep $((2 ** i))
  done
  echo "push failed for $batch" >&2
}

for batch in "${BATCHES[@]}"; do
  if [ -f "results/$batch/DONE" ]; then
    echo "skip $batch (done)"
    continue
  fi

  echo "=== $batch $(date -u +%FT%TZ)"
  if [ -f "results/$batch/runs.jsonl" ] || [ -f "results/$batch/runs.jsonl.gz" ]; then
    node harness/run.mjs --batch "$batch" --append
  else
    node harness/run.mjs --batch "$batch"
  fi
  code=$?

  # A batch with a harness/gate-<batch>.mjs only counts as done once its gate
  # passes; a failed gate stops the chain for a person to look at.
  if [ $code -eq 0 ] && [ -f "harness/gate-$batch.mjs" ] && ! node "harness/gate-$batch.mjs"; then
    commit_batch "$batch" "gate failed"
    echo "batch $batch gate failed; giving up" >&2
    exit 3
  fi

  if [ $code -eq 0 ]; then
    date -u +%FT%TZ > "results/$batch/DONE"
    commit_batch "$batch" complete
  else
    commit_batch "$batch" "exit $code"
    echo "batch $batch exited $code; stopping" >&2
    exit $code
  fi
done

echo "=== all batches done $(date -u +%FT%TZ)"
