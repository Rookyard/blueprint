/** The organizer without a mouse. */
import type { KeyboardEvent } from 'react';
import { duplicate, hold, paste, trash } from './actions';
import { openRow } from './open';
import type { Row } from './rows';
import {
  askForFocus,
  find,
  placeForNew,
  revealInTree,
  selectOnly,
  selectTo,
  startRename,
  toggle,
  useTree,
} from './tree';

const MOST_OPENED = 12;

export function onTreeKey(
  event: KeyboardEvent,
  { rows, focused, page }: { rows: readonly Row[]; focused: number; page: number },
): void {
  const { key, shiftKey, altKey } = event;
  const ctrl = event.ctrlKey || event.metaKey;
  const { selected, finding, held, arrange } = useTree.getState();
  const typing = event.target instanceof HTMLInputElement;
  const row = rows[focused];
  const picked = rows.filter((r) => selected.has(r.key) && r.kind !== 'group' && !r.removed);
  const paths = picked.map((r) => r.path);

  const go = (to: number, step: 1 | -1 = 1) => {
    let at = Math.max(0, Math.min(rows.length - 1, to));
    if (rows[at]?.kind === 'naming') at += step;
    const target = rows[at];
    if (!target) return;
    const keys = rows.map((r) => r.key);
    if (shiftKey) selectTo(target.key, keys);
    else selectOnly(target.key);
  };
  const act = (): boolean => {
    if (altKey) return false;
    if (ctrl && !typing) {
      switch (key.toLowerCase()) {
        case 'c':
        case 'x':
          hold(paths, key.toLowerCase() === 'x');
          return paths.length > 0;
        case 'v':
          void paste(placeForNew());
          return held !== null;
        case 'd':
          void duplicate(paths);
          return true;
        case 'a':
          useTree.setState({ selected: new Set(rows.filter((r) => r.kind !== 'group').map((r) => r.key)) });
          return true;
      }
    }
    if (ctrl && key !== 'Enter') return false;
    switch (key) {
      case 'ArrowDown':
        go(focused + 1);
        return true;
      case 'ArrowUp':
        go(focused === -1 ? rows.length - 1 : focused - 1, -1);
        return true;
      case 'PageDown':
        go(focused + page);
        return true;
      case 'PageUp':
        go(focused - page, -1);
        return true;
      case 'Enter':
        if (picked.length > 1) for (const r of picked.slice(0, MOST_OPENED)) openRow(r, 'stay');
        else if (row) openRow(row, ctrl ? 'beside' : 'stay');
        return true;
      case 'Escape':
        if (finding !== null) {
          find(null);
          if (row && arrange === 'folders') void revealInTree(row.path).then(askForFocus);
          else askForFocus();
        } else if (held) useTree.setState({ held: null });
        else selectOnly(row?.key ?? null);
        return true;
      case 'F2':
        if (row?.kind === 'file' || row?.kind === 'folder') startRename(row.path);
        return true;
    }
    if (typing) return false;
    switch (key) {
      case 'Home':
        go(0);
        return true;
      case 'End':
        go(rows.length - 1, -1);
        return true;
      case 'ArrowRight':
        if (row?.open === false) toggle(row.key);
        else if (row?.open && (rows[focused + 1]?.depth ?? 0) > row.depth) go(focused + 1);
        return true;
      case 'ArrowLeft':
        if (row?.open) toggle(row.key);
        else if (row) go(rows.findLastIndex((r, i) => i < focused && r.depth < row.depth));
        return true;
      case ' ':
        if (row) openRow(row, 'glance');
        return true;
      case 'Delete':
        void trash(paths);
        return true;
    }
    // Any letter starts finding, so there's no need to know a shortcut for it.
    if (key.length === 1 && key !== '/') {
      find(key);
      return true;
    }
    return false;
  };
  if (act()) {
    event.preventDefault();
    event.stopPropagation();
  }
}
