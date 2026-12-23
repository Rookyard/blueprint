/** Everything the debugger adds to the code editor. */
import {
  ArrowLineDown,
  Bug,
  CircleDashed,
  Record as Dot,
  Eraser,
  ListNumbers,
  Note,
  Question,
} from '@phosphor-icons/react';
import { extensionOf, type ProjectPath } from '../../../../shared';
import type { MenuItem } from '../../../ui';
import { keysNow } from '../../../workspace/keys';
import type { EditorPart } from '../../editor/public';
import {
  changePoint,
  currentSession,
  debugFile,
  isPaused,
  pointAt,
  removePoint,
  runTo,
  togglePoint,
  useDebugUi,
} from '../actions';
import { valueCards } from './hover';
import { now } from './now';
import { points } from './points';
import { debugLook } from './theme';

/** Files a program can stop in. Others have no margin for it. */
const RUNS = new Set([
  'js',
  'jsx',
  'mjs',
  'cjs',
  'ts',
  'tsx',
  'mts',
  'cts',
  'py',
  'pyw',
  'go',
  'rs',
  ...['c', 'cc', 'cpp', 'cxx', 'h', 'hh', 'hpp', 'm', 'mm'],
  'zig',
  'swift',
  'cs',
  'fs',
  'rb',
  'vue',
  'svelte',
]);
export const canStopIn = (path: ProjectPath): boolean =>
  RUNS.has(extensionOf(path)) && !/\.d\.[cm]?ts$/.test(path);
const isTest = (path: ProjectPath) => /(^|[/_.])(tests?|spec)([/_.]|$)/i.test(path);
/** Files that can be started by themselves. A piece of a page runs with its page, unless it's a test. */
export const canStart = (path: ProjectPath): boolean =>
  canStopIn(path) && !/\.(h|hh|hpp)$/i.test(path) && (isTest(path) || !/\.(tsx|jsx|vue|svelte)$/i.test(path));

/** The same lines for the margin, the code and the panel. */
export function pointMenu(path: ProjectPath, line: number): MenuItem[] {
  const point = pointAt(path, line);
  const edit = (about: 'when' | 'log' | 'after') => () =>
    void setTimeout(() => useDebugUi.setState({ editing: { path, line, point, about } }), 40);
  const can = currentSession()?.state === 'ended' ? undefined : currentSession()?.can;
  const details: MenuItem[] = [
    ...(can?.conditions === false
      ? []
      : [
          {
            label: point?.when ? 'Change when it stops' : 'Stop only when',
            icon: Question,
            run: edit('when'),
          },
          { label: 'Stop from the nth time on', icon: ListNumbers, run: edit('after') },
        ]),
    ...(can?.logs === false
      ? []
      : [{ label: "Write something down, don't stop", icon: Note, run: edit('log') }]),
  ];
  if (!point) {
    return [
      {
        label: 'Stop here',
        icon: Dot,
        keys: keysNow('debug.breakpoint'),
        run: () => void togglePoint(path, line),
      },
      ...details,
    ];
  }
  return [
    ...details,
    {
      label: point.on ? 'Turn it off' : 'Turn it on',
      icon: point.on ? CircleDashed : Dot,
      run: () => void changePoint(point, { on: !point.on }),
    },
    {
      label: 'Remove the breakpoint',
      icon: Eraser,
      keys: keysNow('debug.breakpoint'),
      run: () => void removePoint(point.id),
    },
  ];
}
const runHere = (path: ProjectPath, line: number): MenuItem[] =>
  isPaused()
    ? [
        {
          label: 'Run to here',
          icon: ArrowLineDown,
          keys: keysNow('debug.runTo'),
          run: () => void runTo(path, line),
        },
      ]
    : [];

/** For the editor's menu and the one in the file list. */
export const fileMenu = (path: ProjectPath): MenuItem[] =>
  canStart(path)
    ? [
        {
          label: isTest(path) ? 'Debug this test' : 'Debug this file',
          icon: Bug,
          run: () => void setTimeout(() => void debugFile(path), 40),
        },
      ]
    : [];

export const debugPart: EditorPart = {
  id: 'debug',
  make: ({ path }) => (canStopIn(path) ? [now(path), points(path), valueCards(path), debugLook] : []),
  menu: ({ path, line, margin }) => {
    if (!canStopIn(path)) return [];
    if (margin) return [...pointMenu(path, line), ...runHere(path, line)];
    const point = pointAt(path, line);
    return [
      {
        label: point ? 'Remove the breakpoint' : 'Stop here',
        icon: point ? Eraser : Dot,
        keys: keysNow('debug.breakpoint'),
        run: () => void togglePoint(path, line),
      },
      ...runHere(path, line),
      ...fileMenu(path),
    ];
  },
};
