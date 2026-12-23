import { startCommon } from '../common';
import type { LanguageReader } from '../readers';
import { shape } from './shape';
import { spec } from './spec';

export const reader: LanguageReader = {
  tree: {
    shape,
    indented: true,
    // `$%Health` is `%Health` to the grammar.
    ready: (text) => text.replace(/\$(?=%[\w"])/g, ' '),
  },
  start: startCommon(spec),
};
