import { create } from 'zustand';
import { defaultSettings, type Settings, type SettingsPatch } from '../../shared';
import { api } from '../api';

const store = create<Settings>(() => defaultSettings());

/** `useSettings((s) => s.editor.fontSize)` */
export const useSettings = store;
export const settingsNow = store.getState;
/** Shows right away, then saves. Falls back to the saved value if saving fails. */
export async function changeSettings(patch: SettingsPatch): Promise<void> {
  store.setState(await api.settings.update(patch), true);
}
export async function startSettings(): Promise<void> {
  store.setState(await api.settings.get(), true);
  api.on('settings:changed', (next) => store.setState(next, true));
}
