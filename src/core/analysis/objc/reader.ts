import { isHalfWritten, withoutBoth, withoutElse, withoutMiddle, withoutNotes } from '../c/ready';
import { startCommon } from '../common';
import type { LanguageReader } from '../readers';
import { ready } from './ready';
import { objcSpec } from './spec';

export const reader: LanguageReader = {
  tree: {
    texts: true,
    ready,
    repairs: [
      ...[withoutNotes, withoutElse, withoutBoth, withoutMiddle].map(
        (repair) => (text: string) => repair(ready(text)),
      ),
      (text) => withoutMiddle(ready(text), true),
    ],
    // `.m` is also what MATLAB calls its files. Nothing in there is half written Objective-C.
    isBroken: (text) => /^[ \t]*[#@]/m.test(text) && isHalfWritten(text),
  },
  start: startCommon(objcSpec, 'c'),
};
