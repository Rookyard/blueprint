import { X } from '@phosphor-icons/react';
import { useEffect } from 'react';
import { usePhase } from '../../app/phase';
import { Dialog, IconButton } from '../../ui';
import { Settings } from './Settings';
import css from './Settings.module.css';
import { closeSettingsDialog, useSettingsDialog } from './store';
import { ThemePicker } from './ThemePicker';

/** Settings over the home screen, and the theme samples over anything. Lives once, in App. */
export function SettingsDialog() {
  const { open, request } = useSettingsDialog();
  const phase = usePhase((s) => s.phase);
  // In the IDE, settings are a tab. The dialog doesn't follow people from room to room.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the room changes
  useEffect(() => closeSettingsDialog, [phase]);
  // Last in the order, so the keyboard starts in the search field or on the current theme.
  const close = (
    <IconButton icon={X} label="Close" onClick={closeSettingsDialog} />
  );
  return (
    <>
      <Dialog
        open={open === 'settings'}
        onClose={closeSettingsDialog}
        title="Settings"
        art="settings"
        corner={close}
        className={css.dialog}
      >
        <Settings request={request} />
      </Dialog>
      <Dialog
        open={open === 'theme'}
        onClose={closeSettingsDialog}
        title="Change theme"
        art="sun"
        corner={close}
        className={css.themeDialog}
      >
        <ThemePicker />
      </Dialog>
    </>
  );
}
