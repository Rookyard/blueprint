/** Moving the keyboard between the big parts of the window. */
import { showPane, useWorkspace } from './store';

const FOCUSABLE =
  '.cm-content, textarea, input:not([type="hidden"]), button, a[href], [tabindex]:not([tabindex="-1"])';

/** Puts the keyboard into a part of the window, on the thing a person would expect. */
export function focusInside(root: Element | null | undefined): boolean {
  if (!root) return false;
  const code = root.querySelector<HTMLElement>('.cm-content');
  const wanted =
    code ??
    root.querySelector<HTMLElement>('[data-first-focus], [aria-current="page"], [tabindex="0"]') ??
    root.querySelector<HTMLElement>(FOCUSABLE);
  if (!wanted) return false;
  wanted.focus({ preventScroll: true });
  return true;
}
export function focusSide(index: number) {
  const pane = useWorkspace.getState().panes[index];
  if (!pane) return;
  showPane(pane.id);
  requestAnimationFrame(() => {
    focusInside(document.querySelector(`[data-view="${CSS.escape(pane.active ?? '')}"]`));
  });
}
/** F6, like in other Windows apps: sidebar, tabs, panels, and around again. */
export function focusNextPart(by: 1 | -1) {
  const parts = [...document.querySelectorAll('[data-part]')].filter(
    (part) => part instanceof HTMLElement && part.offsetParent !== null,
  );
  const now = parts.findIndex((part) => part.contains(document.activeElement));
  for (let step = 1; step <= parts.length; step++) {
    const next =
      parts[
        ((((now === -1 && by === -1 ? 0 : now) + by * step) % parts.length) + parts.length) % parts.length
      ];
    if (focusInside(next)) return;
  }
}
