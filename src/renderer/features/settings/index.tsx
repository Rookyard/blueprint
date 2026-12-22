/** The settings screen. Owned by the `appearance` area. */
import {
  Binoculars,
  ClockCounterClockwise,
  Code,
  Folder,
  GearSix,
  House,
  Info,
  Keyboard as KeyboardIcon,
  Note,
  Palette,
  TerminalWindow,
  User,
  UsersThree,
} from '@phosphor-icons/react';
import { THEME_IDS } from '../../../shared';
import { changeSettings } from '../../state/settings';
import { themes } from '../../styles/themes';
import { registerCommands, registerSettings, registerView } from '../../workspace/registry';
import { About } from './About';
import { Keyboard } from './Keyboard';
import { openSettings, openThemes } from './public';
import { Settings } from './Settings';
import * as sections from './sections';

for (const section of [
  { id: 'you', title: 'You', icon: User, component: sections.You },
  { id: 'appearance', title: 'Appearance', icon: Palette, component: sections.Appearance },
  { id: 'home', title: 'Home', icon: House, component: sections.HomeScreen },
  { id: 'editor', title: 'Editor', icon: Code, component: sections.EditorSettings },
  { id: 'watch', title: 'Watch', icon: Binoculars, component: sections.WatchSettings },
  { id: 'agents', title: 'Agents', icon: UsersThree, component: sections.AgentSettings },
  { id: 'timeline', title: 'Timeline', icon: ClockCounterClockwise, component: sections.TimelineSettings },
  { id: 'notes', title: 'Notes', icon: Note, component: sections.NoteSettings },
  { id: 'files', title: 'Files', icon: Folder, component: sections.FileSettings },
  { id: 'terminal', title: 'Terminal', icon: TerminalWindow, component: sections.TerminalSettings },
  { id: 'keyboard', title: 'Keyboard', icon: KeyboardIcon, component: Keyboard, keywords: 'shortcuts keys' },
  { id: 'about', title: 'About', icon: Info, component: About, keywords: 'version' },
].map((section, index) => ({ ...section, order: (index + 1) * 10 }))) {
  registerSettings(section);
}

registerView<{ section?: string }>({
  type: 'settings',
  icon: GearSix,
  title: () => 'Settings',
  key: () => 'settings',
  component: ({ params }) => <Settings request={params} />,
});

// They work on the home screen and while typing too, for whoever listens to the keys.
const everywhere = { anywhere: true, home: true };
registerCommands(
  {
    id: 'settings.open',
    title: 'Settings',
    group: 'App',
    keys: 'Ctrl+,',
    icon: GearSix,
    run: () => openSettings(),
    ...everywhere,
  },
  {
    id: 'settings.keys',
    title: 'Keyboard shortcuts',
    group: 'App',
    icon: KeyboardIcon,
    run: () => openSettings('keyboard'),
    ...everywhere,
  },
  {
    id: 'theme.change',
    title: 'Change theme',
    group: 'Theme',
    icon: Palette,
    run: openThemes,
    ...everywhere,
  },
  {
    id: 'theme.auto',
    title: 'Theme: follow the time of day',
    group: 'Theme',
    run: () => changeSettings({ appearance: { theme: 'auto' } }),
    ...everywhere,
  },
  ...THEME_IDS.map((id) => ({
    id: `theme.${id}`,
    title: `Theme: ${themes[id].name}`,
    group: 'Theme',
    run: () => changeSettings({ appearance: { theme: id } }),
    ...everywhere,
  })),
);
