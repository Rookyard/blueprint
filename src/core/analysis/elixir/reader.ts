import { startCommon } from '../common';
import type { LanguageReader } from '../readers';
import { shape } from './shape';
import { spec } from './spec';

export const reader: LanguageReader = { tree: { shape }, start: startCommon(spec) };
