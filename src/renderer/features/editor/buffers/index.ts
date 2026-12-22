/** Every file that's open right now, by path. */
import type { ProjectPath } from '../../../../shared';
import { baseName } from '../../../../shared';
import { api } from '../../../api';
import { beforeClosing } from '../../../app/closing';
import { settingsNow } from '../../../state/settings';
import { askPerson, toast, toastError } from '../../../ui';
import { Buffer, currentProjectId, type SaveOutcome } from './buffer';

export { Buffer, changedByOther, fromBuffer, useBufferInfo, useBuffers } from './buffer';

const open = new Map<ProjectPath, { buffer: Buffer; users: number }>();
let listening = false;

function listen() {
  if (listening) return;
  listening = true;
  api.on('files:changed', (changes) => {
    for (const change of changes) {
      if (change.kind === 'file') void open.get(change.path)?.buffer.refresh(change.actor).catch(toastError);
    }
  });
  api.on('projects:closed', () => {
    for (const { buffer } of open.values()) void buffer.close();
    open.clear();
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
    if (buffer.dirty && buffer.info.status === 'ready') {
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
  [...open.values()].map((e) => e.buffer).filter((b) => b.dirty && b.info.status === 'ready');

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

/** Before the window closes: save, leave it, or stay. Text that's left is still kept as a draft. */
async function settleBeforeClosing(): Promise<boolean> {
  if (settingsNow().editor.autosave) await saveAll('auto');
  const waiting = unsaved();
  if (waiting.length === 0) return true;
  const one = waiting[0];
  const names = waiting.map((b) => baseName(b.path));
  const answer = await askPerson({
    title:
      waiting.length === 1 && one
        ? `Save your changes to ${baseName(one.path)}?`
        : `Save your changes to ${waiting.length} files?`,
    text:
      waiting.length === 1
        ? "They aren't on disk yet."
        : `${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''}`,
    yes: waiting.length === 1 ? 'Save' : 'Save all',
    no: 'Stay here',
    other: "Don't save",
  });
  if (answer === 'yes') return saveAll();
  if (answer === 'no') return false;
  for (const buffer of waiting) buffer.discard();
  await Promise.all(waiting.map((b) => b.keepDraft()));
  return true;
}
beforeClosing(settleBeforeClosing);
