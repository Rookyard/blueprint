import { api } from '../../api';
import { useUpdates } from '../../state/updates';
import { toast, toastError } from '../../ui';

export const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1_000_000))} MB`;
export const percent = (part: number) => `${Math.floor(part * 100)}%`;

/** The one next step for a new version: download it, or open the page that has it. */
export function getUpdate(): void {
  const { update } = useUpdates.getState();
  if (update.kind === 'by-hand') void api.app.openExternal(update.page).catch(toastError);
  if (update.kind !== 'found') return;
  useUpdates.setState({ wanted: true });
  void api.updates.get().catch(toastError);
}
/** Asks about unsaved work first, like closing does. */
export const restartNow = () => void api.updates.restart().catch(toastError);
export const lookNow = () => void api.updates.look().catch(toastError);

/** Someone who asked for it hears it when it didn't work. In all other cases Settings, About says it. */
export function sayWhenItFails(): () => void {
  return useUpdates.subscribe(({ update, wanted }) => {
    if (!wanted || (update.kind !== 'failed' && update.kind !== 'ready')) return;
    useUpdates.setState({ wanted: false });
    if (update.kind === 'failed') toast(update.why, { tone: 'problem' });
  });
}
