/** The menu under the right mouse button. */
import {
  ArrowsInLineVertical,
  ArrowsOutLineVertical,
  ChatCircle,
  ClipboardText,
  ClockCounterClockwise,
  Columns,
  Copy,
  CopySimple,
  FilePlus,
  FolderOpen,
  FolderPlus,
  LinkSimple,
  MagnifyingGlass,
  NotePencil,
  PencilSimpleLine,
  Scissors,
  Trash,
  TreeStructure,
  TreeView,
} from '@phosphor-icons/react';
import { system } from '../../../shared';
import { api } from '../../api';
import { useGraph } from '../../state/graph';
import { useProject } from '../../state/project';
import { type MenuItem, toastError } from '../../ui';
import { keysHere } from '../../workspace/keys';
import { goTo, openView } from '../../workspace/store';
import { askAgent } from '../chat/public';
import { debugMenu } from '../debug/public';
import { writeNote } from '../notes/public';
import { takeApart } from '../parts/public';
import { copyPath, duplicate, hold, paste, rowBeside, trash } from './actions';
import type { Arrange, Row } from './rows';
import { openSearch } from './searchState';
import { collapseAll, revealInTree, startNew, startRename, toggle, useTree } from './tree';

/** A closing menu gives the keyboard back to where it was, so what needs it has to wait for that. */
const afterMenu = (work: () => unknown) => () => void setTimeout(work, 40);

export function menuFor(
  rows: readonly Row[],
  { arrange, isFinding, all }: { arrange: Arrange; isFinding: boolean; all: readonly Row[] },
): MenuItem[] {
  const [row, ...others] = rows;
  const { held } = useTree.getState();
  const pasteInto = (folder: string): MenuItem[] =>
    held ? [{ label: 'Paste', icon: ClipboardText, keys: 'Ctrl+V', run: () => void paste(folder) }] : [];
  if (!row) {
    return [
      { label: 'New file', icon: FilePlus, run: afterMenu(() => startNew('new-file', '')) },
      { label: 'New folder', icon: FolderPlus, run: afterMenu(() => startNew('new-folder', '')) },
      ...pasteInto(''),
      'divider',
      { label: 'Close all folders', icon: ArrowsInLineVertical, run: () => collapseAll([]) },
    ];
  }
  if (row.kind === 'group') {
    return [{ label: row.open ? 'Close this group' : 'Open this group', run: () => toggle(row.key) }];
  }
  const paths = rows.map((r) => r.path);
  const { path } = row;
  if (row.removed) {
    const { momentId } = row.removed;
    return [
      {
        label: 'See it on the timeline',
        icon: ClockCounterClockwise,
        run: () => openView('timeline', { momentId, path }),
      },
    ];
  }
  const handling: MenuItem[] = [
    { label: 'Cut', icon: Scissors, keys: 'Ctrl+X', run: () => hold(paths, true) },
    { label: 'Copy', icon: Copy, keys: 'Ctrl+C', run: () => hold(paths, false) },
    ...(row.kind === 'folder' && others.length === 0 ? pasteInto(path) : []),
    { label: 'Duplicate', icon: CopySimple, keys: 'Ctrl+D', run: () => void duplicate(paths) },
  ];
  const bin: MenuItem = {
    label: `Move to ${system.trash}`,
    icon: Trash,
    keys: keysHere('Delete'),
    danger: true,
    run: afterMenu(() => trash(paths, rowBeside(all, paths))),
  };
  if (others.length > 0) {
    const files = rows.filter((r) => r.kind === 'file');
    const ask: MenuItem[] =
      files.length > 0
        ? [
            {
              label: `Ask an agent about ${files.length === 1 ? files[0]?.names[0] : `these ${files.length} files`}`,
              icon: ChatCircle,
              run: afterMenu(() => askAgent({ attach: files.map((f) => ({ kind: 'file', path: f.path })) })),
            },
            'divider',
          ]
        : [];
    return [...ask, ...handling, bin];
  }

  const rename: MenuItem = {
    label: 'Rename',
    icon: PencilSimpleLine,
    keys: 'F2',
    run: afterMenu(() => startRename(path)),
  };
  const inWindows: MenuItem[] =
    useProject.getState().app.platform === 'web'
      ? []
      : [
          {
            label: system.showInFolders,
            icon: FolderOpen,
            run: () => void api.app.revealInFolder(path).catch(toastError),
          },
        ];
  const elsewhere: MenuItem[] = [
    { label: 'Copy path', icon: LinkSimple, run: () => void copyPath(path, true) },
    ...(arrange === 'folders' && !isFinding
      ? []
      : [{ label: 'Show in folders', icon: TreeView, run: afterMenu(() => revealInTree(path)) }]),
    ...inWindows,
  ];
  if (row.kind === 'folder') {
    return [
      { label: 'New file here', icon: FilePlus, run: afterMenu(() => startNew('new-file', path)) },
      { label: 'New folder here', icon: FolderPlus, run: afterMenu(() => startNew('new-folder', path)) },
      {
        label: 'Search in this folder',
        icon: MagnifyingGlass,
        run: afterMenu(() => openSearch({ include: path })),
      },
      'divider',
      ...handling,
      rename,
      bin,
      'divider',
      ...elsewhere,
    ];
  }
  const inBlueprint: MenuItem[] = useGraph.getState().graph.files[path]
    ? [
        { label: 'Show in the blueprint', icon: TreeStructure, run: () => goTo({ blueprint: path }) },
        { label: 'Take it apart', icon: ArrowsOutLineVertical, run: () => takeApart(path) },
      ]
    : [];
  return [
    {
      label: 'Open beside',
      icon: Columns,
      keys: 'Ctrl+Enter',
      run: afterMenu(() => goTo({ path }, { beside: true })),
    },
    ...inBlueprint,
    ...debugMenu(path),
    {
      label: 'See its changes',
      icon: ClockCounterClockwise,
      run: () => openView('timeline', { path }),
    },
    { label: 'Write a note', icon: NotePencil, run: afterMenu(() => writeNote({ path })) },
    {
      label: 'Ask an agent about it',
      icon: ChatCircle,
      run: afterMenu(() => askAgent({ attach: [{ kind: 'file', path }] })),
    },
    'divider',
    ...handling,
    rename,
    bin,
    'divider',
    ...elsewhere,
  ];
}
