/**
 * The menu at the top of a Mac's screen. The main program draws it. This side says what's in it, with the
 * keys the person has now, and runs what they pick.
 */
import { isMac } from '../../shared';
import { api } from '../api';
import { useSettings } from '../state/settings';
import { keysOf, ownCommandFor, runFromMenu, STAND_IN } from '../workspace/keys';
import {
  allCommands,
  allPanels,
  allTiles,
  type Command,
  commandById,
  onNewCommands,
} from '../workspace/registry';
import { switchProject } from './closing';

export function menuBarNow() {
  const commandTo = (name: string) => ownCommandFor(name)?.id ?? commandById(`${STAND_IN}${name}`)?.id;
  const views = [
    ...allTiles().map((view) => ({ command: commandTo(view.type), label: view.tile?.label ?? view.type })),
    ...[...allPanels('bottom'), ...allPanels('right')].map(({ id, title }) => ({
      command: commandTo(id),
      label: title,
    })),
  ];
  return {
    keys: Object.fromEntries(allCommands().map((command) => [command.id, keysOf(command)])),
    views: views.flatMap(({ command, label }) => (command ? [{ command, label }] : [])),
  };
}

/** Does nothing on other systems, which have no such menu. */
export function startMenuBar(allowed: (command: Command) => boolean): () => void {
  if (!isMac) return () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tell = () => void api.app.menuBar(menuBarNow()).catch(() => {});
  // Features arrive one after the other, and one call for all of them is enough.
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(tell, 100);
  };
  const stops = [
    // Before the first `tell`: from then on the main program expects an answer to these.
    api.on('app:command', ({ id }) => runFromMenu(id, allowed)),
    api.on('app:open-folder', ({ root }) => void switchProject(root)),
    onNewCommands(soon),
    useSettings.subscribe((now, before) => {
      if (now.keys !== before.keys) soon();
    }),
  ];
  tell();
  return () => {
    clearTimeout(timer);
    for (const stop of stops) stop();
  };
}
