/** What other features may use from notes. */
import { AboutBody } from './card/AboutBody';
import type { AboutProps } from './hover/About';

/**
 * Wrap anything that stands for a function or file. Hovering or focusing it shows what it connects
 * to, the notes agents and people left, who wrote them and when, and the last change.
 *
 * With the keyboard: focus it, then Alt+Enter. The child must be one element that takes pointer,
 * focus and key handlers (a plain tag, or a component that spreads its props onto one).
 */
export { About, type AboutProps } from './hover/About';
export { writeNote } from './write/open';

/**
 * The same card on its own, without a frame, for places that position it themselves, such as the
 * code editor. Give it about 430px of width. Works outside the app's own providers.
 */
export function AboutCard({ target }: Pick<AboutProps, 'target'>) {
  return <AboutBody target={target} />;
}
