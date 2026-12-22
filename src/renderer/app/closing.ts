import { api } from '../api';
import { askPerson } from '../ui';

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
/** An area that holds unsaved work and knows how to save it. */
export interface WorkKeeper {
  unsaved(): Unsaved[];
  /** Answer false when something couldn't be saved, after telling the person why. */
  save(ids: string[]): Promise<boolean>;
  discard(ids: string[]): void | Promise<void>;
}
/** Asked before the window closes. Answer false to keep it open. */
type Guard = () => Promise<boolean>;
const guards = new Set<Guard>();
export function beforeClosing(work: Guard | WorkKeeper): () => void {
  const guard = typeof work === 'function' ? work : () => settle(work);
  guards.add(guard);
  return () => guards.delete(guard);
}
async function settle(keeper: WorkKeeper): Promise<boolean> {
  const items = keeper.unsaved();
  const [only] = items;
  if (!only) return true;
  const answer = await askPerson({
    title:
      items.length === 1
        ? `Save your changes to ${only.name}?`
        : `Save your changes to ${items.length} files?`,
    text: items.map((i) => i.name).join(', '),
    yes: items.length === 1 ? 'Save' : 'Save all',
    other: "Don't save",
  });
  if (answer === 'no') return false;
  const ids = items.map((i) => i.id);
  if (answer === 'yes') return keeper.save(ids);
  await keeper.discard(ids);
  return true;
}
/** True when nothing is left unsaved, or the person said it's fine. */
export async function settleEverything(): Promise<boolean> {
  for (const guard of guards) if (!(await guard())) return false;
  return true;
}
export async function closeSafely(): Promise<void> {
  if (await settleEverything()) await api.app.confirmClose();
}
