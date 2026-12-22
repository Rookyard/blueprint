#!/usr/bin/env bash
# Runs a heavy command when one of three slots is free, so many people can share one computer.
#   scripts/heavy.sh npm test -- src/core/history
set -euo pipefail
lock=/tmp/blueprint-heavy
exec 8>"$lock.1" 9>"$lock.2" 7>"$lock.3"
while true; do
  if flock -n 8; then exec 9>&- 7>&-; break; fi
  if flock -n 9; then exec 8>&- 7>&-; break; fi
  if flock -n 7; then exec 8>&- 9>&-; break; fi
  sleep 0.4
done
"$@"
