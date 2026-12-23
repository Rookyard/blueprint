/**
 * Leaving without losing anything: closing the window, quitting, switching project, going home and
 * closing a tab all come through here. The person is asked once, with everything unsaved in one list.
 */
import { createElement } from 'react';
import { api } from '../api';
import { openProject } from '../features/home/public';
import { useProject } from '../state/project';
import { askPerson, toastError } from '../ui';
import { titleOf } from '../workspace/names';
import { closeTabs, pathOfTab, type Tab, useWorkspace } from '../workspace/store';
import css from './closing.module.css';
import { usePhase } from './phase';

/** One thing that isn't saved yet, usually a file. */
export interface Unsaved {
  id: string;
  /** What the list calls it: "steep.ts". */
  name: string;
  /** Where it is, shown quietly beside the name. */
  where?: string;
  /** Tabs that show it. It's safe to close one as long as another stays open. */
  tabs: string[];
}
/** A feature that holds unsaved work and knows how to save it. */
export interface WorkKeeper {
  unsaved(): Unsaved[];
  /** Answer false when something couldn't be saved, after telling the person why. */
  save(ids: string[]): Promise<boolean>;
  discard(ids: string[]): void | Promise<void>;
}
/** Asked before the window closes. Answer false to keep it open. */
type Guard = () => Promise<boolean>;

const guards = new Set<Guard>();
const keepers = new Set<WorkKeeper>();
/**
 * Features with unsaved work hand in a `WorkKeeper`, so the question can list all of it at once.
 * A plain function works too: it's called after the list is settled and asks for itself.
 */
export function beforeClosing(guard: Guard | WorkKeeper): () => void {
  if (typeof guard === 'function') {
    guards.add(guard);
    return () => guards.delete(guard);
  }
  keepers.add(guard);
  return () => keepers.delete(guard);
}

const count = (n: number) => (n === 1 ? 'One file has' : `${n} files have`);
const SHOWN = 8;
function listOf(items: Unsaved[]) {
  const more = items.length - SHOWN;
  return createElement(
    'span',
    { className: css.list },
    ...items
      .slice(0, SHOWN)
      .map((item) =>
        createElement(
          'span',
          { key: item.id },
          createElement('b', null, item.name),
          item.where ? createElement('small', null, item.where) : null,
        ),
      ),
    more > 0 ? createElement('span', { key: 'more' }, `and ${more} more`) : null,
  );
}

type Work = { keeper: WorkKeeper; items: Unsaved[] };
/** Asks about these and does what the person says. False means: stay where you are. */
async function settle(work: Work[]): Promise<boolean> {
  const items = work.flatMap((w) => w.items);
  const [only] = items;
  if (!only) return true;
  const alone = items.length === 1;
  const answer = await askPerson({
    art: 'note',
    title: alone ? `Save your changes to ${only.name}?` : `${count(items.length)} changes you haven't saved`,
    text: alone ? 'Your last changes are only here until you save them.' : listOf(items),
    yes: alone ? 'Save' : 'Save all',
    enter: true,
    other: "Don't save",
    no: 'Cancel',
  });
  if (answer === 'no') return false;
  for (const { keeper, items: mine } of work) {
    const ids = mine.map((i) => i.id);
    try {
      if (answer === 'other') await keeper.discard(ids);
      else if (!(await keeper.save(ids))) return false;
    } catch (error) {
      toastError(error);
      return false;
    }
  }
  return true;
}

/** Tabs that say they're unsaved while nobody can save them. Better to ask than to lose them. */
function orphansIn(tabs: Tab[]): Tab[] {
  const known = new Set([...keepers].flatMap((k) => k.unsaved().flatMap((u) => u.tabs)));
  return tabs.filter((t) => t.dirty && !known.has(t.id));
}
async function settleOrphans(orphans: Tab[]): Promise<boolean> {
  if (orphans.length === 0) return true;
  const answer = await askPerson({
    title: orphans.length === 1 ? 'Close without saving?' : `Close ${orphans.length} tabs without saving?`,
    text: listOf(orphans.map((t) => ({ id: t.id, name: titleOf(t), where: pathOfTab(t) ?? '', tabs: [] }))),
    yes: 'Close without saving',
    no: 'Keep open',
    danger: true,
  });
  return answer === 'yes';
}

let asking: Promise<boolean> | null = null;
/** True when nothing is left unsaved, or the person said it's fine. Asking twice gives one question. */
export function settleEverything(): Promise<boolean> {
  asking ??= (async () => {
    const work = [...keepers].map((keeper) => ({ keeper, items: keeper.unsaved() }));
    const orphans = orphansIn(Object.values(useWorkspace.getState().tabs));
    if (!(await settle(work.filter((w) => w.items.length > 0)))) return false;
    for (const guard of guards) if (!(await guard())) return false;
    return settleOrphans(orphans);
  })().finally(() => {
    asking = null;
  });
  return asking;
}

/** Closes tabs, asking first about files that aren't saved and aren't open anywhere else. */
export async function closeTabsSafely(ids: string[]): Promise<boolean> {
  const { tabs } = useWorkspace.getState();
  const going = new Set(ids);
  const orphans = orphansIn(ids.flatMap((id) => tabs[id] ?? []));
  const work = [...keepers].map((keeper) => ({
    keeper,
    items: keeper
      .unsaved()
      .filter((u) => u.tabs.some((id) => going.has(id)) && u.tabs.every((id) => going.has(id) || !tabs[id])),
  }));
  if (!(await settle(work.filter((w) => w.items.length > 0)))) return false;
  if (!(await settleOrphans(orphans))) return false;
  closeTabs(ids);
  return true;
}

export async function closeSafely(): Promise<void> {
  if (await settleEverything()) await api.app.confirmClose();
}

/** How long the workspace takes to put itself away. The project stays open until it's out of sight. */
const PUT_AWAY = 320;
/** Closes the project and goes back to the home screen. */
export async function goHome(): Promise<void> {
  const project = useProject.getState().current;
  if (!project || usePhase.getState().leaving || !(await settleEverything())) return;
  usePhase.setState({ phase: 'home', from: 'workspace', leaving: project.id });
  await new Promise((resolve) => setTimeout(resolve, PUT_AWAY));
  try {
    // Someone quick may have opened the next one already.
    if (useProject.getState().current?.id === project.id) await api.projects.close();
  } catch (error) {
    toastError(error);
  } finally {
    usePhase.setState({ leaving: null });
  }
}
/** Opens another project from inside this one. */
export async function switchProject(root: string): Promise<void> {
  if (root === useProject.getState().current?.root) return;
  await openProject(root);
}
