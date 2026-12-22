/** Which computers a Go file is for. The same function is often written once for each of them. */
import type { ProjectPath } from '../../../shared';
import { baseName } from '../../../shared';

/** The ones people build for most. A file for none of these still counts, only last. */
const COMMON = ['windows', 'linux', 'darwin'];
export const EVERYWHERE = 7;
const SYSTEMS = new Set(
  `aix android darwin dragonfly freebsd illumos ios js linux netbsd openbsd plan9 solaris wasip1 windows`.split(
    ' ',
  ),
);
const CHIPS = new Set(
  `386 amd64 arm arm64 loong64 mips mips64 mips64le mipsle ppc64 ppc64le riscv64 s390x wasm`.split(' '),
);
const TRUE_FOR_MOST = /^(amd64|gc|cgo|go1(\.\d+)?)$/;

/** Windows is 1, Linux 2, macOS 4. */
export function systemsOf(path: ProjectPath, text: string): number {
  const words = baseName(path)
    .replace(/(_test)?\.go$/, '')
    .split('_')
    .slice(1);
  const chip = CHIPS.has(words[words.length - 1] ?? '') ? words.pop() : undefined;
  const system = SYSTEMS.has(words[words.length - 1] ?? '') ? words.pop() : undefined;
  const head = text.slice(0, Math.max(0, text.search(/^package\s/m)));
  const rule = /^\/\/go:build\s+(.+)$/m.exec(head)?.[1];
  let found = 0;
  for (const [index, name] of COMMON.entries()) {
    if (system && system !== name) continue;
    if (chip && chip !== 'amd64') continue;
    if (!rule || holds(rule, name)) found |= 1 << index;
  }
  return found;
}

/** `(linux || darwin) && !race` */
function holds(rule: string, system: string): boolean {
  const words = rule.match(/\|\||&&|!|\(|\)|[\w.]+/g) ?? [];
  let at = 0;
  const one = (): boolean => {
    const word = words[at++];
    if (word === '!') return !one();
    if (word === '(') {
      const inside = either();
      at++;
      return inside;
    }
    return word === system || (word === 'unix' && system !== 'windows') || TRUE_FOR_MOST.test(word ?? '');
  };
  const both = (): boolean => {
    let result = one();
    while (words[at] === '&&') {
      at++;
      result = one() && result;
    }
    return result;
  };
  const either = (): boolean => {
    let result = both();
    while (words[at] === '||') {
      at++;
      result = both() || result;
    }
    return result;
  };
  return either();
}
