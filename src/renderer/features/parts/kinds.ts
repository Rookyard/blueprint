/** How each kind of part looks and what it's called. */
import {
  Anchor,
  ArrowElbowDownRight,
  ArrowLineDown,
  ArrowLineUp,
  ArrowsSplit,
  BracketsCurly,
  Browser,
  CircleHalf,
  Cube,
  CursorClick,
  Diamond,
  Equals,
  Function as FunctionIcon,
  type Icon,
  PaintBrush,
  Pulse,
  Repeat,
  Warning,
} from '@phosphor-icons/react';
import type { PartKind, SymbolKind } from '../../../shared';

interface Look {
  icon: Icon;
  /** Said to screen readers before the label, and shown on hover. */
  word: string;
  color: string;
}
export const looks: Record<PartKind, Look> = {
  input: { icon: ArrowLineDown, word: 'Takes in', color: 'var(--box-value)' },
  output: { icon: ArrowLineUp, word: 'Gives back', color: 'var(--box-value)' },
  state: { icon: CircleHalf, word: 'Remembers', color: 'var(--box-hook)' },
  effect: { icon: Pulse, word: 'Reacts', color: 'var(--box-hook)' },
  handler: { icon: CursorClick, word: 'Answers', color: 'var(--box-hook)' },
  check: { icon: Diamond, word: 'Can stop here', color: 'var(--box-class)' },
  choice: { icon: ArrowsSplit, word: 'One way or the other', color: 'var(--box-class)' },
  loop: { icon: Repeat, word: 'Repeats', color: 'var(--box-class)' },
  step: { icon: ArrowElbowDownRight, word: 'Step', color: 'var(--box-function)' },
  markup: { icon: Browser, word: 'Shows', color: 'var(--box-component)' },
  error: { icon: Warning, word: 'Goes wrong', color: 'var(--removed)' },
  member: { icon: Cube, word: 'Part', color: 'var(--box-file)' },
};

export function boxColor(kind: SymbolKind): string {
  if (kind === 'component') return 'var(--box-component)';
  if (kind === 'hook') return 'var(--box-hook)';
  if (kind === 'class') return 'var(--box-class)';
  if (kind === 'value' || kind === 'type' || kind === 'style') return 'var(--box-value)';
  if (kind === 'file') return 'var(--box-file)';
  return 'var(--box-function)';
}
export const kindWord: Record<SymbolKind, string> = {
  function: 'function',
  component: 'component',
  hook: 'hook',
  method: 'method',
  class: 'class',
  type: 'type',
  value: 'value',
  style: 'style',
  file: 'file',
};
const kindIcons: Record<SymbolKind, Icon> = {
  function: FunctionIcon,
  method: FunctionIcon,
  component: Browser,
  hook: Anchor,
  class: Cube,
  type: BracketsCurly,
  value: Equals,
  style: PaintBrush,
  file: Cube,
};
/** In a file or a class, a piece looks like what it is: a function, a type, a value. */
export function lookOf(kind: PartKind, own: SymbolKind | undefined, isMember = kind === 'member'): Look {
  if (!isMember || !own) return looks[kind];
  const word = kindWord[own];
  return { icon: kindIcons[own], word: word.charAt(0).toUpperCase() + word.slice(1), color: boxColor(own) };
}
