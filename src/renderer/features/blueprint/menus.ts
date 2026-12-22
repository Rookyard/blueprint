/** What the right mouse button offers, on a box and on the paper. */
import {
  ArrowBendUpLeft,
  ArrowsOutLineVertical,
  BoundingBox,
  Broom,
  ChatCircle,
  ClockCounterClockwise,
  Code,
  CornersOut,
  CrosshairSimple,
  FileSvg,
  FolderOpen,
  Image,
  ListBullets,
  Note,
  NotePencil,
  SidebarSimple,
  SignIn,
} from '@phosphor-icons/react';
import { useGraph } from '../../state/graph';
import { lastChangeTo, useHistory } from '../../state/history';
import { useNotes } from '../../state/notes';
import type { MenuItem } from '../../ui';
import { goTo } from '../../workspace/store';
import { askAgent } from '../chat/public';
import { boxPointMenu } from '../debug/public';
import { showInFiles } from '../files/public';
import { writeNote } from '../notes/public';
import { takeApart, worthTakingApart } from '../parts/public';
import type { Atlas } from './model/atlas';
import type { Scene, SceneBox } from './model/scene';
import type { Scope } from './model/scope';
import { savePicture } from './picture';

export function boxMenu(
  box: SceneBox,
  atlas: Atlas,
  go: {
    enter: (id: string) => void;
    focusOn: (id: string) => void;
    peek: (id: string) => void;
    frame: (id: string) => void;
    picked: string[];
    scope: Scope;
  },
): MenuItem[] {
  const many = go.picked.length > 1 && go.picked.includes(box.id);
  const frame: MenuItem = {
    label: many ? `Put a frame around these ${go.picked.length}` : 'Put a frame around this',
    icon: BoundingBox,
    keys: 'C',
    run: () => go.frame(box.id),
  };
  if (box.look === 'group' || box.kind === 'area' || box.kind === 'folder') {
    return [{ label: 'Go in', icon: SignIn, keys: 'Enter', run: () => go.enter(box.id) }, frame];
  }
  const isFile = !box.id.includes('#');
  const path = atlas.box(box.id)?.path ?? box.id;
  const target = isFile ? { path } : { symbolId: box.id };
  const notes = Object.values(useNotes.getState().notes).filter((n) =>
    isFile ? n.path === path && !n.symbolId : n.symbolId === box.id,
  );
  const change = lastChangeTo(
    useHistory.getState().moments.filter((m) => m.kind !== 'start'),
    path,
    isFile ? undefined : box.id,
  );
  const items: MenuItem[] = [];
  if (box.look === 'file')
    items.push({ label: 'Go in', icon: SignIn, keys: 'Enter', run: () => go.enter(box.id) });
  items.push({
    label: isFile ? 'Open the file' : 'Go to the code',
    icon: Code,
    keys: box.look === 'file' ? undefined : 'Enter',
    run: () => goTo(target),
  });
  if (box.look !== 'file') {
    items.push({
      label: 'Show the code beside this',
      icon: SidebarSimple,
      keys: 'Space',
      run: () => go.peek(box.id),
    });
  }
  if (box.look !== 'file' && !(go.scope.at === 'box' && go.scope.id === box.id)) {
    items.push({ label: 'Focus on this', icon: CrosshairSimple, keys: 'F', run: () => go.focusOn(box.id) });
  }
  const symbol = useGraph.getState().graph.symbols[box.id];
  if (symbol && worthTakingApart(symbol)) {
    items.push({ label: 'Take it apart', icon: ArrowsOutLineVertical, run: () => takeApart(box.id) });
  }
  if (!isFile) items.push(...boxPointMenu(box.id, path));
  items.push('divider');
  const first = notes[0];
  if (first) {
    items.push({
      label: notes.length === 1 ? 'Read the note' : `Read the ${notes.length} notes`,
      icon: Note,
      run: () => goTo({ noteId: first.id }),
    });
  }
  items.push(
    { label: 'Write a note', icon: NotePencil, run: () => writeNote(target) },
    {
      label: 'Ask an agent about this',
      icon: ChatCircle,
      run: () =>
        askAgent({ attach: [isFile ? { kind: 'file', path } : { kind: 'symbol', symbolId: box.id }] }),
    },
  );
  if (change) {
    items.push({
      label: 'What changed here',
      icon: ClockCounterClockwise,
      run: () => goTo({ momentId: change.id, path, ...(isFile ? {} : { symbolId: box.id }) }),
    });
  }
  items.push('divider', frame, {
    label: 'Show in the file list',
    icon: FolderOpen,
    run: () => showInFiles(path),
  });
  return items;
}

export function paperMenu(paper: {
  fit: () => void;
  out?: () => void;
  list: () => void;
  tidy: () => void;
  moved: boolean;
  scene: Scene;
  name: string;
  project: string;
}): MenuItem[] {
  const items: MenuItem[] = [];
  if (paper.out) items.push({ label: 'Go out', icon: ArrowBendUpLeft, keys: 'Esc', run: paper.out });
  items.push(
    { label: 'Fit to screen', icon: CornersOut, keys: '0', run: paper.fit },
    ...(paper.moved ? [{ label: 'Tidy up', icon: Broom, run: paper.tidy }] : []),
    { label: 'Show as a list', icon: ListBullets, run: paper.list },
    'divider',
    { label: 'Save picture as PNG', icon: Image, run: () => savePicture('png', paper) },
    { label: 'Save picture as SVG', icon: FileSvg, run: () => savePicture('svg', paper) },
  );
  return items;
}
