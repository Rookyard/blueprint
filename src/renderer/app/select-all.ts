/**
 * Selecting everything means the text the person is in. Left alone, a browser would take every word of the
 * window that can be selected, down to the hints in empty fields.
 */
import { isMac } from '../../shared/system';

const TEXT = '.selectable';
const element = (node: Node | null | undefined): Element | null =>
  node instanceof Element ? node : (node?.parentElement ?? null);

/** What to select when the keyboard is on `target`, or nothing. */
export function scopeOf(target: Element | null, anchor: Node | null): Element | null {
  const clicked = element(anchor)?.closest(TEXT) ?? null;
  const own = target?.closest(TEXT);
  if (own) return own;
  if (!target || target === document.body) return clicked;
  if (clicked && target.contains(clicked)) return clicked;
  // Something made to be scrolled with the keyboard, with text in it.
  return target.hasAttribute('tabindex') ? target.querySelector(TEXT) : null;
}

export function startSelectAll(): () => void {
  const onKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.altKey || event.shiftKey) return;
    if (event.key.toLowerCase() !== 'a' || !(isMac ? event.metaKey : event.ctrlKey)) return;
    if (isMac && event.ctrlKey) return;
    const target = element(event.target as Node);
    if (target?.matches('input, textarea, select') || (target as HTMLElement | null)?.isContentEditable)
      return;
    event.preventDefault();
    const selection = window.getSelection();
    const scope = scopeOf(target, selection?.anchorNode ?? null);
    if (scope) selection?.selectAllChildren(scope);
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}
