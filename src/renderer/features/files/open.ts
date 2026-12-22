import { goTo, openView } from '../../workspace/store';
import type { Row } from './rows';
import { toggle } from './tree';

/** Opens what a row stands for. A single click only borrows the tab and leaves the keyboard here. */
export function openRow(row: Row, how: 'glance' | 'stay' | 'beside'): void {
  if (row.removed) openView('timeline', { momentId: row.removed.momentId, path: row.path });
  else if (row.kind === 'folder' || row.kind === 'group') toggle(row.key);
  else
    goTo(
      { path: row.path },
      how === 'glance' ? { preview: true, quietly: true } : { beside: how === 'beside' },
    );
}
