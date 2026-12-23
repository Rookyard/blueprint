import { startCommon } from '../common';
import type { LanguageReader } from '../readers';
import { ready, repairs } from './ready';
import { spec } from './spec';

export const reader: LanguageReader = {
  tree: { texts: true, ready, repairs },
  start: startCommon(spec),
};
