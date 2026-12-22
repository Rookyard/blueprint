/** Moving the keyboard between the big parts of the window. */
import { activeTab, showPane, useWorkspace } from './store';

const FOCUSABLE = 'button, a[href], textarea, input:not([type="hidden"]), [tabindex]:not([tabindex="-1"])';

/** Into a view: the code if there is any, the thing it asked for, or the view itself. */
function focusView(view: HTMLElement) {
  const wanted =
    view.querySelector<HTMLElement>('.cm-content') ?? view.querySelector<HTMLElement>('[data-first-focus]');
  (wanted ?? view).focus({ preventScroll: true });
}
/** The view in front. A new one takes a moment to appear, and may take the keyboard by itself. */
export function focusFront(tries = 12) {
  requestAnimationFrame(() => {
    const id = activeTab()?.id;
    const view = id ? document.querySelector<HTMLElement>(`[data-view="${CSS.escape(id)}"]`) : null;
    if (view?.contains(document.activeElement) && document.activeElement !== view) return;
    if (view) focusView(view);
    // The code arrives after the view does, so look again.
    if (tries > 0 && !view?.querySelector('.cm-content, [data-first-focus]')) {
      setTimeout(() => {
        const at = document.activeElement;
        if (!at || at === document.body || at === view) focusFront(tries - 1);
      }, 30);
    }
  });
}
/** After the thing with the keyboard went away, gives the keyboard to the view in front. */
export function focusIfLost() {
  requestAnimationFrame(() => {
    const at = document.activeElement;
    if (!at || at === document.body || at.closest('[data-view][hidden]')) focusFront();
  });
}
export function focusSide(index: number) {
  const pane = useWorkspace.getState().panes[index];
  if (!pane) return;
  showPane(pane.id);
  focusFront();
}
/** F6, like in other Windows apps: the views, tabs, files, work and panels, and around again. */
export function focusNextPart(by: 1 | -1) {
  const parts = [...document.querySelectorAll<HTMLElement>('[data-part]')].filter(
    (p) => p.offsetParent !== null,
  );
  const now = parts.findIndex((part) => part.contains(document.activeElement));
  const start = now === -1 && by === -1 ? 0 : now;
  for (let step = 1; step <= parts.length; step++) {
    const next = parts[(start + by * step + parts.length * 2) % parts.length];
    if (!next) continue;
    if (next.dataset.part === 'stage') return focusFront(0);
    const wanted =
      next.querySelector<HTMLElement>('[data-first-focus], [aria-current="page"], [tabindex="0"]') ??
      next.querySelector<HTMLElement>(FOCUSABLE);
    if (wanted) return wanted.focus();
  }
}
