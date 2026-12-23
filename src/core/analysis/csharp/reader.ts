import { startCommon } from '../common';
import type { LanguageReader } from '../readers';
import { spec } from './spec';

/** Of `#if A ... #else ... #endif` the first half, when both together make no sense. */
function withoutElse(text: string): string | undefined {
  let depth = 0;
  let hidden = 0;
  let isChanged = false;
  const lines = text.split('\n').map((line) => {
    const word = /^\s*#\s*(if|elif|else|endif)\b/.exec(line)?.[1];
    if (word === 'if') depth++;
    else if ((word === 'else' || word === 'elif') && !hidden) {
      hidden = depth;
      return line;
    } else if (word === 'endif') {
      if (hidden === depth) hidden = 0;
      depth--;
      return line;
    }
    if (!hidden) return line;
    isChanged = true;
    return line.replace(/[^\r]/g, ' ');
  });
  return isChanged ? lines.join('\n') : undefined;
}

export const reader: LanguageReader = {
  tree: { texts: true, repairs: [withoutElse] },
  start: startCommon(spec),
};
