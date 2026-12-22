/** Moving the keyboard between the big parts of the window. */
import { activeTab, showPane, useWorkspace } from './store';

const FOCUSABLE = 'button, a[href], textarea, input:not([type="hidden"]), [tabindex]:not([tabindex="-1"])';

/** Into a view: the code if there is any, the thing it asked for, or the view itself. */
function focusView(view: HTMLElement) {
  const wanted =
    view.querySelector<HTMLElement>('.cm-content') ?? view.querySelector<HTMLElement>('[data-first-focus]');
  (wanted ?? view).focus({ preventScroll: true });
}
/** A dialog that opened meanwhile, the command box included, keeps the keyboard. */
const dialogOpen = () => document.querySelector('[role="dialog"][data-state="open"]') !== null;

/**
 * The view in front. A new one takes a moment to appear, and may take the keyboard by itself.
 * `gentle` when nobody asked for it: whoever started typing somewhere else meanwhile stays there.
 */
export function focusFront(tries = 12, from = document.activeElement, gentle = false) {
  requestAnimationFrame(() => {
    if (dialogOpen()) return;
    const now = document.activeElement;
    if (gentle && now && now !== document.body && now !== from && !now.closest('[data-view]')) return;
    const id = activeTab()?.id;
    const view = id ? document.querySelector<HTMLElement>(`[data-view="${CSS.escape(id)}"]`) : null;
    if (view?.contains(document.activeElement) && document.activeElement !== view) return;
    if (view) focusView(view);
    // The last tab was closed: what's there now offers ways on.
    else if (!id) firstIn(document.querySelector('[data-stage]'))?.focus();
    // The code arrives after the view does, so look again.
    if (tries > 0 && !view?.querySelector('.cm-content, [data-first-focus]')) {
      setTimeout(() => {
        const at = document.activeElement;
        // Whoever went elsewhere meanwhile stays there. Before the view is drawn, that's not `from`.
        const waiting = at === view || (!view && at === from);
        // Once it's in the view, finding it back at `from` means that the person went there again.
        const since = view && at === view ? view : from;
        if (!at || at === document.body || waiting) focusFront(tries - 1, since, true);
      }, 30);
    }
  });
}
/**
 * When another tab comes to the front, the keyboard goes with it, but only if it was in a view
 * already or nowhere at all. Someone typing in the chat or walking through the file list stays there.
 */
export function focusFollows() {
  requestAnimationFrame(() => {
    const at = document.activeElement;
    const nowhere = !at || at === document.body;
    const inOther = at?.closest<HTMLElement>('[data-view]')?.dataset.view !== activeTab()?.id;
    if (nowhere || (at.closest('[data-view]') && inOther)) focusFront(undefined, undefined, true);
  });
}
export function focusSide(index: number) {
  const pane = useWorkspace.getState().panes[index];
  if (!pane) return;
  showPane(pane.id);
  focusFront();
}
/** F6, like in other Windows apps: views, tabs, files, work, panels and messages, and around again. */
export function focusNextPart(by: 1 | -1) {
  const parts = [...document.querySelectorAll<HTMLElement>('[data-part]')].filter(
    (p) => p.getClientRects().length > 0 && (p.dataset.part !== 'messages' || p.childElementCount > 0),
  );
  const now = parts.findIndex((part) => part.contains(document.activeElement));
  const start = now === -1 && by === -1 ? 0 : now;
  for (let step = 1; step <= parts.length; step++) {
    const next = parts[(start + by * step + parts.length * 2) % parts.length];
    if (!next) continue;
    if (next.dataset.part === 'stage') return focusFront(0);
    const wanted = firstIn(next);
    if (wanted) return wanted.focus();
  }
}
const firstIn = (part: Element | null | undefined) =>
  part?.querySelector<HTMLElement>('[data-first-focus]') ??
  part?.querySelector<HTMLElement>('[aria-current="page"], [tabindex="0"]') ??
  part?.querySelector<HTMLElement>(FOCUSABLE);

/** Into the panel that a shortcut just opened. */
export function focusPanel(side: 'right' | 'bottom') {
  requestAnimationFrame(() => {
    const part = document.querySelector<HTMLElement>(`[data-part="${side}"]`);
    if (!part || part.hidden || part.contains(document.activeElement)) return;
    firstIn(part.querySelector('section:not([hidden])'))?.focus();
  });
}

/**
 * After a side was opened, closed or changed. The keyboard doesn't stay behind in something that's
 * out of sight now, or in the work under a panel that lies on top of it.
 */
export function focusSettles(covering: HTMLElement | null) {
  const at = document.activeElement;
  // Some panels take their insides away by themselves, and then it's already nowhere.
  const gone = !at || at === document.body || at.closest('[hidden]');
  const covered = covering !== null && at?.closest('[data-stage]');
  if (!gone && !covered) return;
  const part = covering ?? at?.closest<HTMLElement>('[data-part="right"], [data-part="bottom"]');
  if (!part || part.hidden) return focusFront();
  requestAnimationFrame(() => {
    // It may have taken the keyboard by itself, like the chat does.
    const now = document.activeElement;
    if (now && now !== at && now !== document.body) return;
    firstIn(part.querySelector('section:not([hidden])') ?? part)?.focus();
  });
}
