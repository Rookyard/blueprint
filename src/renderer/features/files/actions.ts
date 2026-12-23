/** What a person can do with files in the organizer, with the words for when it doesn't work. */
import type { FileEntry, ProjectPath } from '../../../shared';
import { baseName, folderOf, isInside, joinPath, system } from '../../../shared';
import { api } from '../../api';
import { useAgents } from '../../state/agents';
import { useGraph } from '../../state/graph';
import { useProject } from '../../state/project';
import { useSettings } from '../../state/settings';
import { askPerson, takeToastAway, toast, toastError } from '../../ui';
import { goTo, useWorkspace } from '../../workspace/store';
import { askAgent } from '../chat/public';
import { saveFile } from '../editor/public';
import type { Naming, Row } from './rows';
import { askForFocus, selectOnly, stopNaming, useTree } from './tree';

const some = (paths: readonly ProjectPath[], what = 'files') =>
  paths.length === 1 ? baseName(paths[0] ?? '') : `${paths.length} ${what}`;
/** Without what's already covered by a folder that's also in the list. */
const outermost = (paths: readonly ProjectPath[]) =>
  paths.filter((path) => !paths.some((other) => other !== path && isInside(path, other)));

/** Files with edits that aren't saved, somewhere in these paths. */
function unsavedIn(paths: readonly ProjectPath[]): ProjectPath[] {
  return Object.values(useWorkspace.getState().tabs)
    .filter((tab) => tab.dirty && tab.type === 'editor')
    .map((tab) => (tab.params as { path: ProjectPath }).path)
    .filter((path) => paths.some((place) => isInside(path, place)));
}
/**
 * Moving a file under an editor with unsaved text could lose that text. With `goOn` the message can save it
 * and do what was asked, so nobody has to type the new name again.
 */
export function refusesUnsaved(paths: readonly ProjectPath[], goOn?: () => Promise<void>): boolean {
  const unsaved = unsavedIn(paths);
  if (unsaved.length === 0) return false;
  const said = `Save ${some(unsaved)} first.`;
  const saveAndGoOn = async () => {
    takeToastAway(said);
    for (const path of unsaved) if (!(await saveFile(path))) return;
    // The dot on a tab goes a moment after the file is saved.
    for (let i = 0; i < 40 && unsavedIn(paths).length > 0; i++) await new Promise((r) => setTimeout(r, 25));
    await goOn?.().catch(toastError);
  };
  toast(said, {
    tone: 'problem',
    hint: 'There are edits in it that would be left behind.',
    action: goOn && { label: 'Save and go on', run: () => void saveAndGoOn() },
  });
  return true;
}
/** Files outside these paths that import something in them. */
function usersOf(paths: readonly ProjectPath[]): ProjectPath[] {
  const within = (path: ProjectPath) => paths.some((place) => isInside(path, place));
  return Object.values(useGraph.getState().graph.files)
    .filter((file) => !within(file.path) && file.imports.some(within))
    .map((file) => file.path);
}

/** What Ctrl+Z in the list takes back: the last thing done here, once. The file's own text has its own undo. */
let undoLast: (() => Promise<void>) | null = null;
function canUndo(work: () => Promise<void>, said?: string): () => void {
  const once = async () => {
    if (undoLast === once) undoLast = null;
    if (said) takeToastAway(said);
    await work();
  };
  undoLast = once;
  return () => void once();
}
/** False when there's nothing to take back. */
export function undoInList(): boolean {
  if (!undoLast) return false;
  void undoLast();
  return true;
}
/** The row to be on once these are gone, so the keyboard isn't lost: the next one, or the one before. */
export function rowBeside(rows: readonly Row[], paths: readonly ProjectPath[]): string | null {
  const goes = (row: Row) => paths.some((path) => isInside(row.path, path));
  const stays = (row: Row | undefined) =>
    row && (row.kind === 'file' || row.kind === 'folder') && !row.removed && !goes(row);
  const last = rows.findLastIndex(goes);
  if (last === -1) return null;
  const next = rows.slice(last + 1).find(stays);
  return (next ?? rows.slice(0, last).findLast(stays))?.key ?? null;
}

// Making and naming

export async function finishNaming(naming: Naming, typed: string): Promise<void> {
  const name = typed.replace(/\\/g, '/').replace(/\/+$/, '');
  try {
    if (naming.kind === 'rename') {
      const to = joinPath(folderOf(naming.path), name);
      stopNaming();
      if (to !== naming.path) await moveOne(naming.path, to);
      askForFocus();
      return;
    }
    const path = joinPath(naming.folder, name);
    const wantsFolder = naming.kind === 'new-folder' || /[\\/]$/.test(typed);
    if (wantsFolder) await api.files.createFolder(path);
    else await api.files.createFile(path);
    stopNaming();
    selectOnly(path);
    if (wantsFolder) askForFocus();
    else goTo({ path });
  } catch (error) {
    stopNaming();
    askForFocus();
    toastError(error);
  }
}

// Moving

async function moveOne(from: ProjectPath, to: ProjectPath): Promise<void> {
  if (refusesUnsaved([from], () => moveOne(from, to))) return;
  const users = usersOf([from]);
  await api.files.move(from, to);
  selectOnly(to);
  canUndo(() => moveBack([{ from, to }]));
  tellUsers(users, [{ from, to }]);
}
/** Moves or copies into a folder. Moving can be undone from the message it leaves. */
export async function putInto(
  sources: readonly ProjectPath[],
  folder: ProjectPath,
  copy: boolean,
): Promise<void> {
  const paths = outermost(sources).filter((path) => copy || folderOf(path) !== folder);
  if (paths.length === 0 || (!copy && refusesUnsaved(paths, () => putInto(sources, folder, copy)))) return;
  const users = copy ? [] : usersOf(paths);
  const done: Array<{ from: ProjectPath; to: ProjectPath }> = [];
  try {
    for (const from of paths) {
      if (copy) done.push({ from, to: (await api.files.copy(from, folder)).path });
      else {
        const to = joinPath(folder, baseName(from));
        await api.files.move(from, to);
        done.push({ from, to });
      }
    }
  } catch (error) {
    toastError(error);
  }
  if (done.length === 0) return;
  selectMany(done.map(({ to }) => to));
  if (copy) return;
  const place = folder === '' ? 'the top of the project' : baseName(folder);
  const said = `Moved ${some(done.map(({ to }) => to))} to ${place}.`;
  toast(said, {
    hint: users.length > 0 ? stillUse(users) : undefined,
    action: { label: 'Undo', run: canUndo(() => moveBack(done), said) },
  });
}
async function moveBack(done: Array<{ from: ProjectPath; to: ProjectPath }>): Promise<void> {
  if (
    refusesUnsaved(
      done.map(({ to }) => to),
      () => moveBack(done),
    )
  )
    return;
  try {
    for (const { from, to } of [...done].reverse()) await api.files.move(to, from);
    selectMany(done.map(({ from }) => from));
  } catch (error) {
    toastError(error);
  }
}
const selectMany = (paths: ProjectPath[]) =>
  useTree.setState({ selected: new Set(paths), focus: paths[0] ?? null, anchor: paths[0] ?? null });
/** "a.ts and b.ts", or "a.ts, b.ts and 3 more". */
const sayUsers = (users: readonly ProjectPath[]) => {
  const names = users.slice(0, 2).map(baseName);
  return users.length > 2 ? `${names.join(', ')} and ${users.length - 2} more` : names.join(' and ');
};
const stillUse = (users: readonly ProjectPath[]) => {
  return `${sayUsers(users)} still ${users.length === 1 ? 'looks' : 'look'} for it in the old place.`;
};
function tellUsers(users: ProjectPath[], moved: Array<{ from: ProjectPath; to: ProjectPath }>): void {
  if (users.length === 0) return;
  const [first] = moved;
  const canAsk = useAgents.getState().connected.length > 0;
  toast(stillUse(users), {
    action: canAsk
      ? {
          label: 'Ask an agent',
          run: () =>
            askAgent({
              text: `I renamed ${first?.from} to ${first?.to}. Please update the imports.`,
              attach: users.map((path) => ({ kind: 'file', path })),
            }),
        }
      : undefined,
  });
}

// Copying

export async function duplicate(paths: readonly ProjectPath[]): Promise<void> {
  try {
    const made: ProjectPath[] = [];
    for (const path of outermost(paths)) made.push((await api.files.duplicate(path)).path);
    selectMany(made);
  } catch (error) {
    toastError(error);
  }
}
/** Keeps files for pasting here. Their paths also go to the clipboard, to paste into a message. */
export function hold(paths: readonly ProjectPath[], cut: boolean): void {
  if (paths.length === 0) return;
  useTree.setState({ held: { paths: outermost(paths), cut } });
  void navigator.clipboard?.writeText(paths.join('\n')).catch(() => {});
}
export async function paste(folder: ProjectPath): Promise<void> {
  const { held } = useTree.getState();
  if (!held) return;
  if (held.cut) useTree.setState({ held: null });
  await putInto(held.paths, folder, !held.cut);
}
export async function copyPath(path: ProjectPath, whole: boolean): Promise<void> {
  const root = useProject.getState().current?.root ?? '';
  const slash = root.includes('\\') ? '\\' : '/';
  const text = whole ? [root.replace(/[\\/]$/, ''), ...path.split('/')].join(slash) : path;
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied the path.');
  } catch {
    toast("The path couldn't be copied.", { tone: 'problem' });
  }
}

// The Recycle Bin

export async function trash(sources: readonly ProjectPath[], next: string | null = null): Promise<void> {
  const paths = outermost(sources);
  if (paths.length === 0) return;
  const unsaved = unsavedIn(paths);
  if (useSettings.getState().files.confirmTrash || unsaved.length > 0) {
    const users = usersOf(paths);
    const lines = [
      unsaved.length > 0 && `${some(unsaved)} has edits that aren't saved. They will be lost.`,
      users.length > 0 &&
        `${sayUsers(users)} ${users.length === 1 ? 'uses' : 'use'} ${paths.length === 1 ? 'it' : 'them'}.`,
      `You can bring it back from the timeline or the ${system.trash}.`,
    ];
    const answer = await askPerson({
      title: `Move ${some(paths, 'things')} to the ${system.trash}?`,
      text: lines.filter(Boolean).join(' '),
      yes: `Move to ${system.trash}`,
      danger: unsaved.length > 0,
      enter: unsaved.length === 0,
    });
    if (answer !== 'yes') return;
  }
  const kept = await contentsOf(paths);
  try {
    await api.files.trash(paths);
    selectOnly(next);
    if (next) askForFocus();
    const said = `${some(paths, 'things')} ${paths.length === 1 ? 'is' : 'are'} in the ${system.trash}.`;
    toast(said, {
      action: { label: 'Undo', run: canUndo(() => bringBack(paths, kept), said) },
    });
  } catch (error) {
    toastError(error);
  }
}
type Kept = Map<ProjectPath, { text: string | null; hash: string; eol: 'lf' | 'crlf' }>;
const MOST_KEPT = 400;
/**
 * What the files had in them, also those in folders, to be sure that undoing gives back exactly that: the
 * timeline may not know yet about something that was made or named a second ago.
 */
async function contentsOf(paths: readonly ProjectPath[]): Promise<Kept> {
  const kept: Kept = new Map();
  const read = async (path: ProjectPath): Promise<boolean> => {
    const file = await api.files.read(path).catch(() => null);
    if (file?.hash) kept.set(path, file);
    return file !== null;
  };
  const folders: ProjectPath[] = [];
  for (const path of paths.slice(0, MOST_KEPT)) if (!(await read(path))) folders.push(path);
  for (let folder = folders.shift(); folder !== undefined; folder = folders.shift()) {
    for (const entry of await api.files.list(folder).catch(() => [])) {
      if (kept.size >= MOST_KEPT) return kept;
      // What's ignored can be made again, and there may be a hundred thousand of them.
      if (entry.ignored || entry.isLink) continue;
      if (entry.kind === 'folder') folders.push(entry.path);
      else await read(entry.path);
    }
  }
  return kept;
}
/** Takes one change to these files back out, and goes back for them when that can't be done neatly. */
export async function undoMoment(momentId: string, files: ProjectPath[]): Promise<void> {
  try {
    const result = await api.history.undoOnly(momentId, files);
    if (result.ok) return;
    const scope = { kind: 'files' as const, paths: files };
    const plan = await api.history.planGoBack({ momentId, side: 'before', scope });
    await api.history.goBack(plan.id);
  } catch (error) {
    toastError(error);
  }
}
/** Undo, from the copies on the timeline. */
async function bringBack(paths: readonly ProjectPath[], kept: Kept): Promise<void> {
  try {
    const { moments } = await api.history.list({ limit: 50 });
    const gone = moments.find((moment) =>
      moment.files.some((f) => f.change === 'removed' && paths.some((path) => isInside(f.path, path))),
    );
    if (gone) {
      const files = gone.files
        .filter((f) => f.change === 'removed' && paths.some((path) => isInside(f.path, path)))
        .map((f) => f.path);
      await undoMoment(gone.id, files);
    }
    for (const [path, { text, hash, eol }] of kept) {
      const now = await api.files.read(path).catch(() => null);
      if (text === null || now?.hash === hash) continue;
      await api.files.save({ path, text, eol, baseHash: now?.hash ?? null });
    }
    const wanted = [...new Set([...paths, ...kept.keys()])];
    const folders = [...new Set(wanted.map(folderOf))];
    const lists = await Promise.all(folders.map((folder) => api.files.list(folder).catch(() => [])));
    const there = new Set(lists.flat().map((entry: FileEntry) => entry.path));
    const missing = wanted.filter((path) => !there.has(path));
    if (missing.length > 0) {
      toast(`${some(missing)} isn't on the timeline.`, {
        tone: 'problem',
        hint: `You can still bring it back from the ${system.trash}.`,
      });
    }
    selectMany(paths.filter((path) => !missing.includes(path)));
  } catch (error) {
    toastError(error);
  }
}
