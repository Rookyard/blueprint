import { api } from '../api';

/** Asked before the window closes. Answer false to keep it open. */
type Guard = () => Promise<boolean>;
const guards = new Set<Guard>();
export function beforeClosing(guard: Guard): () => void {
  guards.add(guard);
  return () => guards.delete(guard);
}
/** True when nothing is left unsaved, or the person said it's fine. */
export async function settleEverything(): Promise<boolean> {
  for (const guard of guards) if (!(await guard())) return false;
  return true;
}
export async function closeSafely(): Promise<void> {
  if (await settleEverything()) await api.app.confirmClose();
}
