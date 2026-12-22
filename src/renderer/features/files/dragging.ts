/** Dragging files onto folders. */
import { type DragEvent, type RefObject, useEffect, useRef, useState } from 'react';
import type { ProjectPath } from '../../../shared';
import { baseName, folderOf, isInside } from '../../../shared';
import { putInto } from './actions';
import css from './Files.module.css';
import type { Row } from './rows';
import { openFolder, selectOnly, useTree } from './tree';

/** Other areas can take files dragged from here: a JSON list of paths. `text/plain` has them as lines. */
export const DRAGGED_FILES = 'application/x-project-files';
/** Resting on a closed folder this long opens it. */
const REST = 650;

interface Over {
  folder: ProjectPath;
  copy: boolean;
}
export function useDragging(rows: readonly Row[], scroller: RefObject<HTMLElement | null>) {
  const [over, setOver] = useState<Over | null>(null);
  const paths = useRef<ProjectPath[]>([]);
  const resting = useRef<{ folder: ProjectPath; timer: ReturnType<typeof setTimeout> } | null>(null);
  const rest = (folder: ProjectPath | null) => {
    if (resting.current?.folder === folder) return;
    if (resting.current) clearTimeout(resting.current.timer);
    resting.current =
      folder === null ? null : { folder, timer: setTimeout(() => void openFolder(folder), REST) };
  };
  const stop = () => {
    rest(null);
    setOver(null);
  };
  useEffect(() => () => clearTimeout(resting.current?.timer), []);

  const rowOf = (target: EventTarget) => {
    const key = (target as Element).closest<HTMLElement>('[data-row]')?.dataset.key;
    return rows.find((row) => row.key === key);
  };
  const { arrange, finding } = useTree.getState();
  const hasFolders = arrange === 'folders' && finding === null;
  /** Null when the files can't go there or are there already. */
  const place = (event: DragEvent): Over | null => {
    if (!hasFolders || paths.current.length === 0) return null;
    const row = rowOf(event.target);
    const folder = !row ? '' : row.kind === 'folder' ? row.path : folderOf(row.path);
    const copy = event.ctrlKey || event.altKey;
    if (paths.current.some((path) => isInside(folder, path))) return null;
    if (!copy && paths.current.every((path) => folderOf(path) === folder)) return null;
    return { folder, copy };
  };

  const pass = (event: DragEvent) => {
    const next = place(event);
    const row = rowOf(event.target);
    rest(next && row?.kind === 'folder' && !row.open ? row.path : null);
    if (next) {
      event.preventDefault();
      event.dataTransfer.dropEffect = next.copy ? 'copy' : 'move';
    }
    if (next?.folder !== over?.folder || next?.copy !== over?.copy) setOver(next);
  };

  const handlers = {
    onDragStart: (event: DragEvent) => {
      const row = rowOf(event.target);
      if (!row || row.kind === 'group' || row.kind === 'naming') return event.preventDefault();
      const { selected } = useTree.getState();
      const together = selected.has(row.key)
        ? rows.filter((r) => selected.has(r.key) && r.kind !== 'group' && !r.removed)
        : [row];
      if (!selected.has(row.key)) selectOnly(row.key);
      paths.current = together.map((r) => r.path);
      event.dataTransfer.effectAllowed = 'copyMove';
      event.dataTransfer.setData(DRAGGED_FILES, JSON.stringify(paths.current));
      event.dataTransfer.setData('text/plain', paths.current.join('\n'));
      const chip = document.createElement('div');
      chip.className = css.chip ?? '';
      chip.textContent = together.length === 1 ? baseName(row.path) : `${together.length} files`;
      document.body.append(chip);
      event.dataTransfer.setDragImage(chip, -10, 10);
      setTimeout(() => chip.remove(), 0);
    },
    onDragEnter: pass,
    onDragOver: pass,
    onDragLeave: (event: DragEvent) => {
      if (!scroller.current?.contains(event.relatedTarget as Node | null)) stop();
    },
    onDrop: (event: DragEvent) => {
      const target = place(event);
      stop();
      if (!target) return;
      event.preventDefault();
      void putInto(paths.current, target.folder, target.copy);
      paths.current = [];
    },
    onDragEnd: () => {
      paths.current = [];
      stop();
    },
  };
  return {
    handlers,
    /** Whether a row is the folder it would go into, or something in that folder. */
    over: (row: Row): 'target' | 'inside' | undefined => {
      if (!over) return undefined;
      if (over.folder !== '' && row.key === over.folder) return 'target';
      return isInside(row.path, over.folder) ? 'inside' : undefined;
    },
    hint: over && `${over.copy ? 'Copy' : 'Move'} to ${over.folder || 'the top of the project'}`,
  };
}
