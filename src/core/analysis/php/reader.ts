import { startCommon } from '../common';
import type { LanguageReader } from '../readers';
import { spec } from './spec';

/** The grammar doesn't know that `list: $teas` can name an argument. */
const KEYWORD_AS_NAME =
  /\b(?:list|array|class|function|fn|match|default|for|if|print|use)(?=\s*:(?!:))(?<=[(,]\s*\w+)/g;

export const reader: LanguageReader = {
  tree: { ready: (text) => text.replace(KEYWORD_AS_NAME, (word) => `${word.slice(0, -1)}_`) },
  start: startCommon(spec),
};
