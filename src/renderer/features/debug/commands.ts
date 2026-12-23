/** Every command of the debugger. The keys are the ones other editors have, as far as they were free. */
import {
  ArrowCounterClockwise,
  Bug,
  Record as Dot,
  Pause,
  Play,
  Stop,
  TextAlignLeft,
} from '@phosphor-icons/react';
import { useDebug } from '../../state/debug';
import { useProject } from '../../state/project';
import { focusPanel } from '../../workspace/focus';
import { type Command, registerCommands } from '../../workspace/registry';
import { togglePanel, useWorkspace } from '../../workspace/store';
import {
  again,
  canMove,
  changePoint,
  choose,
  currentSession,
  cursorPlace,
  debugFile,
  goOn,
  isGoing,
  isPaused,
  pause,
  pointAt,
  removeAllPoints,
  runTo,
  showCode,
  showInBlueprint,
  startOrChoose,
  step,
  stop,
  togglePoint,
  turnAll,
  useDebugUi,
} from './actions';
import { askAboutStop } from './ask';
import { canStart, canStopIn } from './editor';
import { StepInto, StepOut, StepOver } from './icons';

const inProject = () => useProject.getState().current !== null;
const place = () => {
  const at = cursorPlace();
  return at && canStopIn(at.path) ? at : null;
};
const atLine = () => place() !== null;
const pointHere = () => {
  const at = place();
  return at ? pointAt(at.path, at.line) : undefined;
};
const anyPoints = () => useDebug.getState().breakpoints.length > 0;
const command = (c: Omit<Command, 'group'>): Command => ({ group: 'Debug', ...c });
const edit = (about: 'when' | 'log') => () => {
  const at = place();
  if (at) useDebugUi.setState({ editing: { ...at, point: pointHere(), about } });
};
function toPrompt(): void {
  togglePanel('bottom', 'output', true);
  let tries = 0;
  const look = () => {
    const field = document.getElementById('debug-prompt');
    if (field) field.focus();
    else if (tries++ < 40) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

/** Before the frame's own commands, so F11 steps while a program stands still and fills the screen otherwise. */
registerCommands(
  command({
    id: 'debug.goOn',
    title: 'Go on until the next breakpoint',
    keys: 'F5',
    icon: Play,
    anywhere: true,
    when: canMove,
    run: goOn,
  }),
  command({
    id: 'debug.start',
    title: 'Run it and stop at breakpoints',
    keys: 'F5',
    icon: Bug,
    anywhere: true,
    when: () => inProject() && !canMove(),
    run: startOrChoose,
  }),
  command({ id: 'debug.choose', title: 'Choose what to run', when: inProject, run: () => choose() }),
  command({
    id: 'debug.file',
    title: 'Debug this file',
    when: () => canStart(place()?.path ?? ''),
    run: async () => {
      const at = place();
      if (at) await debugFile(at.path);
    },
  }),
  command({
    id: 'debug.pause',
    title: 'Pause the program',
    icon: Pause,
    when: () => currentSession()?.state === 'running',
    run: pause,
  }),
  command({
    id: 'debug.over',
    title: 'Step over',
    keys: 'F10',
    icon: StepOver,
    anywhere: true,
    when: canMove,
    run: () => step('over'),
  }),
  command({
    id: 'debug.into',
    title: 'Step into the call',
    keys: 'F11',
    icon: StepInto,
    anywhere: true,
    when: canMove,
    run: () => step('into'),
  }),
  command({
    id: 'debug.out',
    title: 'Step out of this function',
    keys: 'Shift+F11',
    icon: StepOut,
    anywhere: true,
    when: canMove,
    run: () => step('out'),
  }),
  command({
    id: 'debug.runTo',
    title: 'Run to the line you are on',
    keys: 'Ctrl+F10',
    when: () => isPaused() && atLine(),
    run: async () => {
      const at = place();
      if (at) await runTo(at.path, at.line);
    },
  }),
  command({
    id: 'debug.again',
    title: 'Run it again from the start',
    keys: 'Ctrl+Shift+F5',
    icon: ArrowCounterClockwise,
    anywhere: true,
    when: () => currentSession() !== undefined,
    run: again,
  }),
  command({
    id: 'debug.stop',
    title: 'Stop the program',
    keys: 'Shift+F5',
    icon: Stop,
    anywhere: true,
    when: () => isGoing(currentSession()),
    run: stop,
  }),
  command({
    id: 'debug.breakpoint',
    title: 'Stop on this line, or not anymore (breakpoint)',
    keys: 'F9',
    icon: Dot,
    when: atLine,
    run: async () => {
      const at = place();
      if (at) await togglePoint(at.path, at.line);
    },
  }),
  command({
    id: 'debug.onOff',
    title: 'Turn the breakpoint on this line on or off',
    when: () => pointHere() !== undefined,
    run: async () => {
      const point = pointHere();
      if (point) await changePoint(point, { on: !point.on });
    },
  }),
  command({
    id: 'debug.condition',
    title: 'Stop on this line only when something is true',
    when: atLine,
    run: edit('when'),
  }),
  command({
    id: 'debug.log',
    title: "Write something down on this line and don't stop",
    when: atLine,
    run: edit('log'),
  }),
  command({
    id: 'debug.allOnOff',
    title: 'Turn every breakpoint off, or on again',
    when: anyPoints,
    run: () => turnAll(!useDebug.getState().breakpoints.some((p) => p.on)),
  }),
  command({
    id: 'debug.removeAll',
    title: 'Remove every breakpoint',
    when: anyPoints,
    run: () => removeAllPoints(),
  }),
  command({ id: 'debug.where', title: 'Go to where the program is', when: isPaused, run: showCode }),
  command({
    id: 'debug.blueprint',
    title: 'Show where the program is in the blueprint',
    when: isPaused,
    run: showInBlueprint,
  }),
  command({
    id: 'debug.ask',
    title: 'Ask the program something, or type for it',
    when: () => isGoing(currentSession()),
    run: toPrompt,
  }),
  command({
    id: 'debug.askAgent',
    title: 'Ask your agent about where it stopped',
    when: isPaused,
    run: askAboutStop,
  }),
  command({
    id: 'debug.show',
    title: 'Show or hide the debugger',
    keys: 'Ctrl+Shift+D',
    icon: Bug,
    anywhere: true,
    when: inProject,
    run: () => {
      togglePanel('right', 'debug');
      if (useWorkspace.getState().right.open) focusPanel('right');
    },
  }),
  command({
    id: 'output.toggle',
    title: 'Show or hide what the program says',
    keys: 'Ctrl+Shift+Y',
    icon: TextAlignLeft,
    anywhere: true,
    when: inProject,
    run: () => togglePanel('bottom', 'output'),
  }),
);
