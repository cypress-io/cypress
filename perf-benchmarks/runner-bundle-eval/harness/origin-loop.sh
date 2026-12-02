#!/bin/bash
# cy.origin spec-bridge traces, alternating base and the cross-origin fix.
cd "$(dirname "$0")"
for v in base fixx base fixx base fixx; do
  bin=/home/user/bench-work/variants/base/Cyp""ress
  [ "$v" != base ] && bin=/home/user/bench-work/variants/$v/Cyp""ress
  node gap-origin.mjs --label "origin-$v" --no-idle --binary "$bin" --out /home/user/bench-work/runs/origin --trace all --trace-ms 4000 --trace-categories 'toplevel,devtools.timeline,v8,v8.execute,disabled-by-default-v8.compile,loading' --spec 'cypress/e2e/auth/sso-origin.cy.ts' > /dev/null 2>&1
  echo "$v done"
done
