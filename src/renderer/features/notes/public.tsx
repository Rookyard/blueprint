/** What other areas may use from notes. v0: the props are the promise, the insides are not. */
import type { ReactElement } from 'react';
import type { ProjectPath, SymbolId } from '../../../shared';

export interface AboutProps {
  /** A box in the blueprint, or a whole file. */
  target: { symbolId: SymbolId } | { path: ProjectPath };
  children: ReactElement;
  side?: 'top' | 'bottom' | 'left' | 'right';
}
/**
 * Wrap anything that stands for a function or file. Hovering or focusing it shows what it connects
 * to, the notes agents and people left, who wrote them and when, and the last change.
 */
export function About({ children }: AboutProps) {
  return children;
}
/** The same card on its own, for places that position it themselves, such as the code editor. */
export function AboutCard(_props: Pick<AboutProps, 'target'>) {
  return null;
}
/** Opens the small form for a new note about something. */
export function writeNote(_target: AboutProps['target']): void {}
