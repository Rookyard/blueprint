/** Where the keyboard was, so it can go back there when something that floats is closed. */

/** The last places outside a menu, and outside a dialog too. Those may be gone when it's time. */
let outsideMenus: Element | null = null;
let onPage: Element | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener(
    'focusin',
    ({ target }) => {
      if (!(target instanceof Element) || target.closest('[role="menu"]')) return;
      outsideMenus = target;
      if (!target.closest('[role="dialog"]')) onPage = target;
    },
    { capture: true },
  );
}

const withParents = (from: Element | null): HTMLElement[] => {
  const all: HTMLElement[] = [];
  for (let at = from; at && at !== document.body; at = at.parentElement) {
    if (at instanceof HTMLElement) all.push(at);
  }
  return all;
};

/** Remembers the place now. What it gives back returns the keyboard, unless something else took it. */
export function rememberFocus(): () => void {
  const now = document.activeElement;
  const menu = now?.closest('[role="menu"]');
  const opener = menu && document.getElementById(menu.getAttribute('aria-labelledby') ?? '');
  const from = menu ? (opener ?? outsideMenus) : now;
  // The thing itself may be gone by then, like a file that was deleted. What it was in is next best.
  const places = [...withParents(from), ...withParents(onPage)];
  return () => {
    const at = document.activeElement;
    if (at && at !== document.body) return;
    for (const place of places) {
      if (!place.isConnected) continue;
      place.focus({ preventScroll: true });
      if (document.activeElement === place) return;
    }
  };
}
