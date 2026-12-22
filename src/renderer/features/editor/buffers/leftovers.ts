/**
 * Text from an earlier time that no tab shows. A tab offers its own text back, but one that was closed,
 * or whose file is gone by now, would keep it to itself.
 */
import { baseName, type ProjectPath } from '../../../../shared';
import { api } from '../../../api';
import { useProject } from '../../../state/project';
import { takeToastAway, toast } from '../../../ui';
import { goTo } from '../../../workspace/store';
import { currentProjectId } from './buffer';
import { drafts } from './drafts';
import { bufferAt } from './index';

/** Tabs come back first. What they show doesn't have to be offered. */
const AFTER_TABS = 2500;
const MOST = 20;

/** The message on screen, to take it away with its project. */
let said = '';
export async function offerLeftovers(projectId: string): Promise<void> {
  const left: ProjectPath[] = [];
  for (const path of (await drafts.store.paths(projectId).catch(() => [])).slice(0, MOST)) {
    if (bufferAt(path)) continue;
    const draft = await drafts.store.read(projectId, path).catch(() => null);
    const file = await api.files.read(path).catch(() => null);
    if (currentProjectId() !== projectId) return;
    if (!draft) continue;
    if (file && file.text === draft.text) await drafts.store.remove(projectId, path).catch(() => {});
    else if (!bufferAt(path)) left.push(path);
  }
  const [first] = left;
  if (first === undefined) return;
  const one = left.length === 1;
  said = `${one ? `${baseName(first)} has` : `${left.length} files have`} changes you never saved.`;
  toast(said, {
    hint: 'They were kept from last time.',
    stays: true,
    action: {
      label: one ? 'Open it' : 'Open them',
      run: () => {
        for (const path of left) goTo({ path }, { preview: false });
      },
    },
  });
}

export function watchForLeftovers(): void {
  const look = () => {
    const id = useProject.getState().current?.id;
    if (id) setTimeout(() => currentProjectId() === id && void offerLeftovers(id), AFTER_TABS);
  };
  useProject.subscribe((now, before) => {
    if (now.current?.id === before.current?.id) return;
    takeToastAway(said);
    look();
  });
  look();
}
