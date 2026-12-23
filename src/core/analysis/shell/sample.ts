import type { Sample } from '../sample';

export const sample: Sample = {
  files: {
    'deploy.sh': `#!/usr/bin/env bash
set -euo pipefail

source "$(dirname "$0")/lib/tins.sh"

start() {
  add_tin 3
  count_tins
}

start "$@"
`,
    'lib/tins.sh': `#!/usr/bin/env bash

readonly MOST=20
TINS=()

# Puts one more on it. There can be many.
add_tin() {
  local tin="$1"
  if [[ -z "$tin" ]]; then
    return 1
  fi
  TINS+=("$tin")
}

count_tins() {
  echo "\${#TINS[@]} of $MOST"
}
`,
  },
  boxes: {
    'deploy.sh#start': { kind: 'function', exported: true, signature: 'start()' },
    'lib/tins.sh#MOST': { kind: 'value', signature: 'readonly MOST=20' },
    'lib/tins.sh#add_tin': { kind: 'function', doc: 'Puts one more on it.', params: [{ name: 'tin' }] },
    'lib/tins.sh#count_tins': { kind: 'function' },
  },
  wires: [
    'deploy.sh calls deploy.sh#start',
    'deploy.sh#start calls lib/tins.sh#add_tin',
    'deploy.sh#start calls lib/tins.sh#count_tins',
    'lib/tins.sh#count_tins uses lib/tins.sh#MOST',
  ],
  edit: { path: 'lib/tins.sh', from: '-z "$tin"', to: '-n "$tin"', touched: ['add_tin'] },
  half: { path: 'lib/tins.sh', from: '  if [[ -z "$tin" ]]; then', to: '  if [[ -z "$tin" ; then (' },
  parts: {
    id: 'lib/tins.sh#add_tin',
    are: ['input: Take tin', 'check: Say no if tin is missing', 'step: Add tin to tins'],
  },
  many: (i, others) => ({
    path: `scripts/part${i % 40}/thing${i}.sh`,
    text: `#!/usr/bin/env bash
${others.map((n) => `source "$ROOT/scripts/part${n % 40}/thing${n}.sh"`).join('\n')}

# Thing number ${i}.
make_thing${i}() {
  local count="$1"
  local seen=()
  ${others.map((n) => `seen+=("$(grow_thing${n} "$((count + 1))")")`).join('\n  ')}
  for value in "\${seen[@]}"; do
    echo "$value $(grow_thing${i} "$value")"
  done
}

grow_thing${i}() {
  local by="$1"
  check_thing${i} "$by"
}

check_thing${i}() {
  if [ "$1" -gt 3 ]; then
    return 1
  fi
  echo "$1"
}
`,
  }),
};
