import { startCommon } from '../common';
import type { LanguageReader } from '../readers';
import { shape } from './shape';
import { spec } from './spec';

/** The grammar also wants a new row behind `param(...)`. */
function rows(text: string): string {
  let out = '';
  let done = 0;
  for (const { index, 0: said } of text.matchAll(/\bparam\s*\(/gi)) {
    if (index < done) continue;
    let depth = 0;
    let at = index + said.length - 1;
    const most = Math.min(text.length, at + 20_000);
    for (; at < most; at++) {
      if (text[at] === '(') depth++;
      else if (text[at] === ')' && --depth === 0) break;
    }
    if (depth !== 0 || !/^[ \t]+[^\s}#;]/.test(text.slice(at + 1, at + 40))) continue;
    out += `${text.slice(done, at + 1)}\n`;
    done = at + 2;
  }
  return out + text.slice(done);
}

/** An empty block that's handed over: `Mock Get-Tin { }`, and not the one behind an `else`. */
const NO_BLOCK = /(?<!@)\{(\s*)\}(?=[ \t]*(?:[\r\n,;|)}]|-\w|$))/g;
const OWN =
  /(?:[)\]]|\b(?:else|try|catch|finally|do|begin|process|end|clean|default)|^[ \t]*(?:function|filter|class|enum)\b[^\n]*)[ \t]*$/i;

export const reader: LanguageReader = {
  tree: {
    shape,
    ready: (text) =>
      rows(text)
        // And one in front of the `default` of a `switch`.
        .replace(/(\})[ \t]([ \t]*default\b)/gi, '$1\n$2')
        // `$PSScriptRoot/lib/Tools.ps1` without quotes, and `"collection$"`, are only text.
        .replace(/(?<=[ \t])\$(?=\w+[\\/][\w.*])|\$(?=["'|)\s])/g, '_')
        .replace(NO_BLOCK, (said, room: string, at: number, whole: string) =>
          OWN.test(whole.slice(Math.max(whole.lastIndexOf('\n', at - 1) + 1, at - 300), at))
            ? said
            : `'${room}'`,
        ),
  },
  start: startCommon(spec),
};
