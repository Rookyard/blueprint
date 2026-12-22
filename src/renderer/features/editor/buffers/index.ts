/** Every file that's open right now, by path. */
import { baseName, folderOf, type ProjectPath, placeAfter } from '../../../../shared';
import { api } from '../../../api';
import { beforeClosing, type WorkKeeper } from '../../../app/closing';
import { settingsNow } from '../../../state/settings';
import { toast, toastError } from '../../../ui';
import { useWorkspace } from '../../../workspace/store';
import { Buffer, currentProjectId, type SaveOutcome } from './buffer';

export { Buffer, type BufferInfo, changedByOther, fromBuffer, useBufferInfo, useBuffers } from './buffer';

const open = new Map<ProjectPath, { buffer: Buffer; users: number }>();
let listening = false;

function listen() {
  if (listening) return;
  listening = true;
  api.on('files:changed', (changes) => {
    // The new name first, so unsaved text is waiting there before anyone opens it. Files that git
    // ignores aren't mentioned one by one, so a moved folder counts for everything in it.
    const moved = new Map(changes.flatMap((c) => (c.from ? [[c.from, c.path] as const] : [])));
    if (moved.size > 0) {
      for (const [path, { buffer }] of open) {
        const to = placeAfter(path, moved);
        if (to !== path) buffer.moveTo(to);
      }
    }
    for (const change of changes) {
      if (change.kind === 'file') void open.get(change.path)?.buffer.refresh(change.actor).catch(toastError);
    }
  });
  // Another project is another set of files, even when they have the same names.
  const letGo = () => {
    for (const { buffer } of open.values()) void buffer.close();
    open.clear();
  };
  api.on('projects:closed', letGo);
  api.on('projects:opened', (project) => {
    if ([...open.values()].some(({ buffer }) => buffer.projectId !== project.id)) letGo();
  });
  if (typeof window === 'undefined') return;
  const keepAll = () => {
    for (const { buffer } of open.values()) if (buffer.dirty) void buffer.keepDraft();
  };
  window.addEventListener('pagehide', keepAll);
  window.addEventListener('blur', () => {
    keepAll();
    if (settingsNow().editor.autosave) void saveAll('auto');
  });
}

/** Give it back with `release`. The file is let go when nobody uses it anymore. */
export function acquire(path: ProjectPath): Buffer {
  listen();
  const entry = open.get(path);
  if (entry) {
    entry.users++;
    return entry.buffer;
  }
  const buffer = new Buffer(path, currentProjectId());
  open.set(path, { buffer, users: 1 });
  return buffer;
}
export function release(path: ProjectPath, buffer: Buffer): void {
  const entry = open.get(path);
  if (entry?.buffer !== buffer) return;
  entry.users--;
  // React may take a view away and put it straight back, so wait a moment before letting go.
  setTimeout(() => {
    if (entry.users > 0 || open.get(path) !== entry) return;
    open.delete(path);
    if (buffer.dirty && buffer.info.status === 'ready' && !buffer.info.movedTo) {
      toast(`${baseName(path)} has changes that aren't saved.`, {
        hint: "They'll be here when you open it again.",
        action: { label: 'Save them', run: () => void saveLater(path) },
      });
    }
    void buffer.close();
  }, 0);
}
async function saveLater(path: ProjectPath) {
  const buffer = acquire(path);
  await buffer.opened;
  if (await saveFile(path)) toast(`Saved ${baseName(path)}.`);
  release(path, buffer);
}
export const bufferAt = (path: ProjectPath): Buffer | undefined => open.get(path)?.buffer;
export const unsaved = (): Buffer[] =>
  [...open.values()]
    .map((e) => e.buffer)
    .filter((b) => b.dirty && b.info.status === 'ready' && !b.info.movedTo);

/** True when the text is on disk. Otherwise the person has been told why not. */
export async function saveFile(path: ProjectPath): Promise<boolean> {
  const buffer = bufferAt(path);
  if (!buffer) return true;
  try {
    return explain(buffer, await buffer.save());
  } catch (error) {
    toastError(error);
    return false;
  }
}
function explain(buffer: Buffer, outcome: SaveOutcome): boolean {
  if (outcome === 'clash') {
    toast(`${baseName(buffer.path)} isn't saved yet.`, {
      hint: 'Someone changed the same lines as you. Choose what to keep first.',
    });
  }
  return outcome === 'saved';
}
export async function saveAll(how: 'asked' | 'auto' = 'asked'): Promise<boolean> {
  let all = true;
  for (const buffer of unsaved()) {
    if (how === 'auto') {
      const { clash, gone, readonly } = buffer.info;
      if (!clash && !gone && !readonly) await buffer.save('auto').catch(toastError);
    } else if (!(await saveFile(buffer.path))) all = false;
  }
  return all;
}

/** The files' part of "you have unsaved work", for closing a tab, a project or the window. */
export const unsavedWork: WorkKeeper = {
  unsaved: () =>
    unsaved().map(({ path }) => ({
      id: path,
      name: baseName(path),
      where: folderOf(path),
      tabs: Object.values(useWorkspace.getState().tabs)
        .filter((tab) => tab.type === 'editor' && (tab.params as { path?: ProjectPath }).path === path)
        .map((tab) => tab.id),
    })),
  save: async (ids) => {
    let all = true;
    for (const path of ids) all = (await saveFile(path)) && all;
    return all;
  },
  discard: async (ids) => {
    for (const path of ids) {
      const buffer = bufferAt(path);
      buffer?.discard();
      await buffer?.keepDraft();
    }
  },
};
beforeClosing(unsavedWork);
