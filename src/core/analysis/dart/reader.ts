import { startCommon } from '../common';
import type { LanguageReader } from '../readers';
import { ready } from './ready';
import { shape } from './shape';
import { spec } from './spec';

export const reader: LanguageReader = {
  tree: { texts: true, codeInTexts: true, ready, shape },
  start: startCommon(spec),
};
