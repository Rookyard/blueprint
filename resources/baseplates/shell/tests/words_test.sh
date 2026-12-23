#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$here/../lib/words.sh"

test_the_most_used_word_comes_first() {
  local first
  first="$(printf 'The boat, the tide and the boat' | count_words | awk 'NR == 1')"
  if [ "$first" != 'the 3' ]; then
    echo "Expected 'the 3' and got '$first'" >&2
    return 1
  fi
  echo 'The most used word comes first'
}

test_the_most_used_word_comes_first
