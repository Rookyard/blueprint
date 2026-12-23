import { startCommon } from '../common';
import type { LanguageReader } from '../readers';
import { luau } from './luau';
import { spec } from './spec';

export const reader: LanguageReader = { tree: { repairs: [luau] }, start: startCommon(spec) };
