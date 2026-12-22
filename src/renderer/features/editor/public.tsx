/** What other areas may use from the editor. v0: the props are the promise, the insides are not. */
import type { ProjectPath, Range } from '../../../shared';

export interface CodeBoxProps {
  path: ProjectPath;
  /** Show only these lines, with their real line numbers. */
  range?: Range;
  /** Use this text instead of the file, for example what an agent is typing. */
  text?: string;
  editable?: boolean;
  /** Lines to mark, for example the ones that just changed. */
  marks?: Array<{ range: Range; tone: 'added' | 'changed' | 'removed' | 'focus' }>;
  /** Keep the last changed line in view while `text` grows. */
  follow?: boolean;
  /** Grow with the code instead of scrolling. */
  fit?: boolean;
  onJump?: () => void;
}
/** A piece of code anywhere: in a box of the blueprint, in the watch panel, in a note. */
export function CodeBox({ text }: CodeBoxProps) {
  return <pre className="selectable">{text}</pre>;
}

export interface DiffViewProps {
  path: ProjectPath;
  before: string | null;
  after: string | null;
  layout?: 'inline' | 'side-by-side';
  /** Hide long runs of unchanged lines. */
  fold?: boolean;
  /** Grow with the code instead of scrolling. */
  fit?: boolean;
}
export function DiffView({ after }: DiffViewProps) {
  return <pre className="selectable">{after}</pre>;
}
