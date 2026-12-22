/** What other areas may use from settings. v0: the props are the promise. */
import { openView } from '../../workspace/store';

/** Theme choice with live samples. Used in setup and in settings. */
export function ThemePicker(_props: { size?: 'large' | 'normal' }) {
  return null;
}
/** Works from the home screen too, where it opens as a dialog. */
export function openSettings(section?: string): void {
  openView('settings', { section });
}
