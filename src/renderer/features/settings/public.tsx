/** What other features may use from settings. */
import { usePhase } from '../../app/phase';
import { openView } from '../../workspace/store';
import { useSettingsDialog } from './store';

/** For the sections other features add, and for something to set in one that's already there. */
export { ChoiceRow, Row, SwitchRow, save } from './Row';
export { SettingsDialog } from './SettingsDialog';
/** For zoom commands: changes the "Size of everything" setting by one step. */
export { zoomInterface } from './scale';
/** Theme choice with live samples. Used in setup and in settings. */
export { ThemePicker } from './ThemePicker';

/** Works from the home screen too, where it opens as a dialog. */
export function openSettings(section?: string): void {
  if (usePhase.getState().phase === 'workspace') openView('settings', { section });
  else useSettingsDialog.setState({ open: 'settings', request: { section } });
}
/** The theme samples on their own, over whatever is on the screen. */
export const openThemes = () => useSettingsDialog.setState({ open: 'theme' });
