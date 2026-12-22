import { create } from 'zustand';

/** What's open over the home screen, or over the IDE for the short theme dialog. */
interface SettingsDialogState {
  open: 'settings' | 'theme' | null;
  /** New each time, so asking for the same section twice goes there twice. */
  request: { section?: string };
}
export const useSettingsDialog = create<SettingsDialogState>(() => ({ open: null, request: {} }));
export const closeSettingsDialog = () => useSettingsDialog.setState({ open: null });
