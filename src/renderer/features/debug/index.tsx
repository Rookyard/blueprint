/** The debugger: start something, stop it anywhere, and look at what it knows. */
import { Bug, TextAlignLeft } from '@phosphor-icons/react';
import { useDebug } from '../../state/debug';
import { useProject } from '../../state/project';
import { later } from '../../workspace/later';
import { registerPanel, registerSettings } from '../../workspace/registry';
import { addToEditor } from '../editor/public';
import './commands';
import { debugPart } from './editor';
import { startLooking, startOver } from './look';
import { startFollowing, startMarking } from './on-blueprint';
import { DebugSettings } from './Settings';
import { useAsked } from './said';

registerPanel({
  id: 'debug',
  side: 'right',
  title: 'Debug',
  icon: Bug,
  order: 4,
  component: later(() => import('./Panel').then((m) => m.DebugPanel)),
  useBadge: () => useDebug((s) => s.sessions.filter((x) => x.state === 'paused').length),
});
registerPanel({
  id: 'output',
  side: 'bottom',
  title: 'What it says',
  icon: TextAlignLeft,
  order: 2,
  component: later(() => import('./Output').then((m) => m.OutputPanel)),
});
registerSettings({
  id: 'debug',
  title: 'Debugging',
  order: 105,
  icon: Bug,
  component: DebugSettings,
  keywords: 'debugger breakpoint step exception',
});

addToEditor(debugPart);
startLooking();
startMarking();
startFollowing();
/** Each project has its own things to keep an eye on, and its own programs. */
useProject.subscribe((now, before) => {
  if (now.current?.id === before.current?.id) return;
  startOver();
  useAsked.setState({ mine: {}, cleared: {}, history: [] });
});
