/** Ctrl+Tab: hold Ctrl, tap Tab, let go. The tabs used last come first. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { cx } from '../ui';
import { hintsFor, titleOf } from './names';
import css from './Overlays.module.css';
import { showTab, type Tab, useWorkspace } from './store';
import { TabIcon } from './TabIcon';

const useSwitcher = create<{ ids: string[]; at: number }>(() => ({ ids: [], at: 0 }));
let ctrlHeld = false;

export function switchTab(by: 1 | -1) {
  const { ids, at } = useSwitcher.getState();
  if (ids.length > 0) {
    useSwitcher.setState({ at: (at + by + ids.length) % ids.length });
    return;
  }
  const { tabs, recent } = useWorkspace.getState();
  const known = recent.filter((id) => tabs[id]);
  const all = [...known, ...Object.keys(tabs).filter((id) => !known.includes(id))];
  if (all.length < 2) return;
  useSwitcher.setState({ ids: all, at: (by + all.length) % all.length });
  // Run from the command box there's no key to let go of.
  if (!ctrlHeld) finish();
}
function finish(go = true) {
  const { ids, at } = useSwitcher.getState();
  if (ids.length === 0) return;
  useSwitcher.setState({ ids: [], at: 0 });
  const id = ids[at];
  if (go && id) showTab(id);
}

export function Switcher() {
  const { ids, at } = useSwitcher();
  const tabs = useWorkspace((s) => s.tabs);
  const open = ids.length > 0;
  const [slow, setSlow] = useState(false);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      ctrlHeld = e.ctrlKey || e.key === 'Control';
      if (e.key === 'Escape' && useSwitcher.getState().ids.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.key !== 'Control') return;
      ctrlHeld = false;
      finish();
    };
    const away = () => {
      ctrlHeld = false;
      finish();
    };
    addEventListener('keydown', down, { capture: true });
    addEventListener('keyup', up, { capture: true });
    addEventListener('blur', away);
    return () => {
      removeEventListener('keydown', down, { capture: true });
      removeEventListener('keyup', up, { capture: true });
      removeEventListener('blur', away);
      finish(false);
    };
  }, []);
  // A quick tap switches without showing anything.
  useEffect(() => {
    if (!open) return setSlow(false);
    const timer = setTimeout(() => setSlow(true), 130);
    return () => clearTimeout(timer);
  }, [open]);
  useEffect(() => {
    if (slow) list.current?.children[at]?.scrollIntoView({ block: 'nearest' });
  }, [at, slow]);

  const shown = useMemo(
    () => ids.map((id) => tabs[id]).filter((t): t is Tab => t !== undefined),
    [ids, tabs],
  );
  const hints = useMemo(() => hintsFor(shown), [shown]);
  if (!open || !slow) return null;
  return (
    <div className={css.switcher} role="presentation">
      <ul ref={list} aria-label="Tabs you used last">
        {shown.map((tab, index) => (
          <li
            key={tab.id}
            className={cx(css.row, index === at && css.on)}
            aria-current={index === at || undefined}
            onPointerEnter={() => useSwitcher.setState({ at: index })}
          >
            <TabIcon tab={tab} />
            <span className={css.name}>{titleOf(tab)}</span>
            {hints.has(tab.id) && <span className={css.quiet}>{hints.get(tab.id)}</span>}
            {tab.dirty && <span className={css.unsaved} role="img" aria-label="Not saved" />}
          </li>
        ))}
      </ul>
    </div>
  );
}
