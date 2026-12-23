import { startCommon } from '../common';
import type { LanguageReader } from '../readers';
import { spec } from './spec';

export const reader: LanguageReader = { start: startCommon(spec) };
