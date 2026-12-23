import { startCommon } from '../common';
import type { LanguageReader } from '../readers';
import { spec } from './spec';

export const reader: LanguageReader = {
  tree: {
    texts: true,
    // The grammar takes `&raw` for the start of `&raw const x`, although it's a name most of the time.
    ready: (text) => text.replace(/&raw(?!\s+(?:const|mut)\b)\b/g, '&row'),
  },
  start: startCommon(spec),
};
