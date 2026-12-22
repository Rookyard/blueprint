/** Putting a section back the way it came. */
import { defaultSettings, type SettingsPatch } from '../../../shared';
import { api } from '../../api';
import { changeSettings, settingsNow } from '../../state/settings';
import { toast, toastError } from '../../ui';

type Usual = Partial<ReturnType<typeof defaultSettings>>;
/** Which settings each section shows. Only those are put back. */
const OWNS: Record<string, (all: ReturnType<typeof defaultSettings>) => Usual> = {
  appearance: ({ appearance }) => ({ appearance }),
  home: ({ home }) => ({ home }),
  editor: ({ editor }) => ({ editor }),
  watch: ({ watch }) => ({ watch }),
  // The default agent belongs to the list of agents, not to these switches.
  agents: ({ agents: { defaultAgentId: _kept, ...agents } }) => ({ agents }) as Usual,
  timeline: ({ history }) => ({ history }),
  notes: ({ notes }) => ({ notes }),
  files: ({ files }) => ({ files }),
  terminal: ({ terminal }) => ({ terminal }),
  keyboard: ({ keys }) => ({ keys }),
};
const usual = defaultSettings();

export const canReset = (section: string) => Object.hasOwn(OWNS, section);
export function isUsual(section: string, now = settingsNow()): boolean {
  const own = OWNS[section];
  return !own || JSON.stringify(own(now)) === JSON.stringify(own(usual));
}

const put = async (patch: Usual) => {
  // A patch only adds shortcuts, so the old ones have to go first.
  if (patch.keys) await api.settings.reset('keys');
  await changeSettings(patch as SettingsPatch);
};
export async function resetSection(section: string, title: string): Promise<void> {
  const own = OWNS[section];
  if (!own) return;
  const before = own(settingsNow());
  try {
    await put(own(usual));
    toast(`${title} is back to normal.`, {
      action: { label: 'Undo', run: () => void put(before).catch(toastError) },
    });
  } catch (error) {
    toastError(error);
  }
}
