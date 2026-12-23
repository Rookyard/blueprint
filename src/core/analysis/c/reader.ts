import { startCommon } from '../common';
import type { LanguageReader } from '../readers';
import { isHalfWritten, withoutBoth, withoutCpp, withoutElse, withoutNotes } from './ready';
import { cSpec } from './spec';

export const reader: LanguageReader = {
  tree: {
    texts: true,
    ready: withoutCpp,
    repairs: [withoutNotes, withoutElse, withoutBoth].map((repair) => (text) => repair(withoutCpp(text))),
    isBroken: isHalfWritten,
  },
  start: startCommon(cSpec, 'c'),
};
