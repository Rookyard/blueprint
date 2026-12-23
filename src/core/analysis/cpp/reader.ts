import { isHalfWritten, withoutElse, withoutMiddle } from '../c/ready';
import { startCommon } from '../common';
import type { LanguageReader } from '../readers';
import { ready, withoutLoose, withoutMarks } from './ready';
import { cppSpec } from './spec';

const both = (text: string) => withoutLoose(withoutMarks(ready(text)));
const middle = (text: string) => withoutMiddle(both(text)) ?? both(text);

export const reader: LanguageReader = {
  tree: {
    texts: true,
    ready,
    // Whichever leaves the grammar the least to stumble over.
    repairs: [
      (text) => withoutMarks(ready(text)),
      both,
      (text) => withoutMiddle(both(text)),
      (text) => withoutElse(middle(text)),
      (text) => withoutMiddle(both(text), true),
    ],
    isBroken: isHalfWritten,
  },
  start: startCommon(cppSpec, 'c'),
};
