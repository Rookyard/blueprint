#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$here/lib/words.sh"

report() {
  printf '%s\n' "$1" | count_words | awk 'NR <= 3 { printf "%-12s %s\n", $1, $2 }'
}

main() {
  if [ "$#" -gt 0 ]; then
    report "$*"
  else
    report 'The boat, the tide and the boat'
  fi
}

main "$@"
