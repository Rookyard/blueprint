import { describe, expect, it } from 'vitest';
import type { Part } from '../../shared';
import { boxesOf, readProject, wiresOf } from './testing';

const say = (parts: Part[], depth = 0): string[] =>
  parts.flatMap((part) => [
    `${'  '.repeat(depth)}${part.kind}: ${part.label}`,
    ...say(part.children, depth + 1),
  ]);

const files = {
  'release.sh': `#!/usr/bin/env bash
DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
. "$DIR/scripts/all.sh"
trap clean_up EXIT
main() {
  log_line "start"
  version=$(next_version "$1") || die "no version"
  if has_changes; then sudo -E push_all "$version"; fi
  "$DIR/scripts/notify.sh" "$version"
  docker push "$version"
}
clean_up() { rm -rf /tmp/x; }
main "$@"
`,
  'scripts/all.sh': 'source "$(dirname "$0")/log.sh"\nsource "$(dirname "$0")/git.sh"\n',
  'scripts/log.sh': `readonly RED='\\033[31m'
log_line() { echo "$RED$1"; }
die() { log_line "$1"; exit 1; }
`,
  'scripts/git.sh': `next_version() { echo "$1"; }
has_changes() { git status; }
push_all() { log_line "push"; }
`,
  'scripts/notify.sh': '#!/bin/sh\nmain() { log_line "hi"; }\nmain\n',
  'other/docker.sh': 'docker() { command docker "$@"; }\nmain() { docker ps; }\nlog_line() { :; }\nmain\n',
  'bin/tool.sh': '#!/bin/bash\nsource ../scripts/log.sh\nrun_it() { die "x"; }\nrun_it\n',
};

describe('Shell', () => {
  it('follows calls into the files a script brings in, and no further', async () => {
    const project = readProject(files);
    expect(await project.wires()).toEqual([
      'bin/tool.sh calls bin/tool.sh#run_it',
      'bin/tool.sh#run_it calls scripts/log.sh#die',
      'other/docker.sh calls other/docker.sh#main',
      'other/docker.sh#main calls other/docker.sh#docker',
      'release.sh calls release.sh#main',
      'release.sh uses release.sh#clean_up',
      'release.sh#main calls scripts/git.sh#has_changes',
      'release.sh#main calls scripts/git.sh#next_version',
      'release.sh#main calls scripts/git.sh#push_all',
      'release.sh#main calls scripts/log.sh#die',
      'release.sh#main calls scripts/log.sh#log_line',
      'scripts/log.sh#die calls scripts/log.sh#log_line',
      'scripts/log.sh#log_line uses scripts/log.sh#RED',
      'scripts/notify.sh calls scripts/notify.sh#main',
    ]);
    const graph = await project.service.get();
    expect(graph.files['release.sh']?.imports.sort()).toEqual(['scripts/all.sh', 'scripts/notify.sh']);
  });

  it('finds what is worth a box, and what a function is given', async () => {
    const text = `#!/bin/bash
NAME=a
export PATH="$PATH:/x"
declare -r MOST=3
function one { :; }
two() ( cd x )
three() {
  local from="$1" to=\${2:-main}
  local rest=("\${@:3}")
  local other=5
}
`;
    expect(await boxesOf({ 'a.sh': text })).toEqual([
      'value a.sh#MOST',
      'function a.sh#one',
      'function a.sh#two',
      'function a.sh#three',
    ]);
    const graph = await readProject({ 'a.sh': text }).service.get();
    expect(graph.symbols['a.sh#three']?.params).toEqual([
      { name: 'from' },
      { name: 'to', optional: true },
      { name: 'rest' },
    ]);
  });

  it('is only half written when something stays open, not when the grammar gives up', async () => {
    const problem = async (text: string) =>
      (await readProject({ 'a.sh': text }).service.get()).files['a.sh']?.problem;
    expect(await problem('a() {\n  if x; then\n    y\n}\n')).toMatch(/^Line \d+: this doesn't read as Shell/);
    expect(await problem('a() {\n  echo "x\n}\n')).toMatch(/Shell/);
    expect(
      await problem('a() {\n  case "$x" in\n    (a|b) y ;;\n    *) if z; then echo done; fi ;;\n  esac\n}\n'),
    ).toBeUndefined();
  });

  it('makes no wire for programs and for scripts that only share a name', async () => {
    expect(
      await wiresOf({
        'a.sh': 'go() { build; grep x; helper_one; }\n',
        'b.sh': 'build() { :; }\ngrep() { :; }\nhelper_one() { :; }\n',
        'c.sh': 'helper_one() { :; }\n',
      }),
    ).toEqual([]);
  });

  it('takes a function apart', async () => {
    const project = readProject({
      'a.sh': `log() { echo "$1"; }
deploy() {
  local target="$1"
  local count=0
  if [[ -z "$target" ]]; then
    echo "Usage: deploy <target>" >&2
    exit 1
  elif [ "$target" = "live" ]; then
    log "careful"
  else
    npm run build
  fi
  command -v docker >/dev/null || return 1
  # Everything that has to go out.
  for file in "$target"/*.js; do
    [ -f "$file" ] || continue
    cp "$file" out/
    count=$((count + 1))
  done
  while read -r line; do log "$line"; done < list.txt
  case "$target" in
    live|staging) git push origin main ;;
    *) log "nothing to push" ;;
  esac
  cd out && ls
  log "done $count"
}
`,
    });
    expect(say(await project.service.parts('a.sh#deploy'))).toMatchInlineSnapshot(`
      [
        "input: Take target",
        "step: Start with count at 0",
        "choice: Choose between 3 ways",
        "  choice: If target is missing",
        "    step: Print a message",
        "    error: Stop with an error",
        "  choice: If target is "live", log "careful"",
        "  choice: Otherwise, run npm run build",
        "check: Say no if docker isn't installed",
        "loop: Everything that has to go out",
        "  check: Skip if file is missing",
        "  step: Copy files",
        "  step: Work out count",
        "loop: For each line",
        "  step: Log the line",
        "choice: Choose by target",
        "  choice: When it's "live" or "staging": run git push origin main",
        "  choice: Otherwise: log "nothing to push"",
        "step: Go to another folder",
        "step: Run ls",
        "step: Log "done count"",
      ]
    `);
  });
  it('follows scripts that bring each other in', async () => {
    const wires = await wiresOf({
      'a.sh': 'source ./b.sh\none() { two; nobody; }\n',
      'b.sh': 'source ./c.sh\ntwo() { three; }\n',
      'c.sh': 'source ./a.sh\nthree() { one; }\n',
    });
    expect(wires).toEqual([
      'a.sh#one calls b.sh#two',
      'b.sh#two calls c.sh#three',
      'c.sh#three calls a.sh#one',
    ]);
  });
});
