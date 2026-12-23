import { startCommon } from '../common';
import type { LanguageReader } from '../readers';
import { shape } from './shape';
import { spec } from './spec';

export const reader: LanguageReader = {
  tree: {
    shape,
    // Newer than the grammar, and the same to anyone who only looks at it.
    ready: (text) => text.replace(/\bbitpack(?=\s+(?:struct|union|enum)\b)/g, 'packed '),
  },
  start: startCommon(spec),
};
