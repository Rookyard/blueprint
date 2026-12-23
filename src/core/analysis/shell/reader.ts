import { startCommon } from '../common';
import type { LanguageReader } from '../readers';
import { spec } from './spec';
import { isWhole } from './whole';

/** Zsh has much of its own that the grammar has never seen. Nothing can be said about such a script. */
const ZSH =
  /\$\{[+(]|\b(zmodload|setopt|autoload|zstyle|compdef|bindkey)\b|\}\s*always\b|\*\([NDF./]+\)|\$\+\w/;

/** It's asked for each place where the grammar stumbles, always about the same text. */
let last = { text: '', isWhole: true };
export const reader: LanguageReader = {
  tree: {
    isBroken: (text) => {
      if (last.text !== text) last = { text, isWhole: ZSH.test(text) || isWhole(text) };
      return !last.isWhole;
    },
  },
  start: startCommon(spec),
};
