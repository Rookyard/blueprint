/** The program on the blueprint: where it stands, the wires it came along, and the breakpoints. */

import { Record as DotIcon, CircleDashed as DotOffIcon } from '@phosphor-icons/react';
import type { ProjectPath, SymbolId } from '../../../shared';
import { api } from '../../api';
import { useDebug } from '../../state/debug';
import { useGraph } from '../../state/graph';
import { useSettings } from '../../state/settings';
import type { MenuItem } from '../../ui';
import { toastError } from '../../ui';
import { fits } from '../../workspace/room';
import { activeTab, togglePanel, useWorkspace } from '../../workspace/store';
import { type BlueprintMarks, followInBlueprint, markBlueprint } from '../blueprint/public';
import { currentSession, showLine } from './actions';
import { onStop, useLook } from './look';
import { firstLineIn, symbolAt } from './where';
import { sayBreakpoint } from './words';

const NOW = 'var(--changed)';
const ERROR = 'var(--removed)';
const QUIET = 'color-mix(in srgb, var(--changed) 45%, var(--paper))';
type Wires = BlueprintMarks['wires'];

/** From one function to the next. The same one twice in a row is one stop. */
export function pairs(ids: readonly SymbolId[], color: string): Wires {
  return ids.flatMap((to, i) => {
    const from = ids[i - 1];
    return from && from !== to ? [{ from, to, color }] : [];
  });
}
/** The way in from outside, then where it stands. */
export function programMarks(
  way: readonly SymbolId[],
  went: readonly SymbolId[],
  error: boolean,
  wholeWay: boolean,
): BlueprintMarks | null {
  const here = way.at(-1);
  if (!here) return null;
  const boxes: BlueprintMarks['boxes'] = {};
  if (wholeWay) for (const id of way) boxes[id] = { color: NOW, look: 'way' };
  boxes[here] = { color: error ? ERROR : NOW, label: error ? 'Error' : 'Paused' };
  // The calls that led here come first. A wire that's in both is lit up by them.
  return { boxes, wires: wholeWay ? [...pairs(way, NOW), ...pairs(went, QUIET)] : [] };
}
function pointMarks(): BlueprintMarks | null {
  const { graph } = useGraph.getState();
  const boxes: BlueprintMarks['boxes'] = {};
  for (const point of useDebug.getState().breakpoints) {
    if (!point.on) continue;
    const more = sayBreakpoint(point);
    boxes[symbolAt(graph, point.path, point.line)] = {
      color: ERROR,
      look: 'point',
      label: `Breakpoint on line ${point.line}${more ? `, ${more}` : ''}`,
    };
  }
  return Object.keys(boxes).length > 0 ? { boxes, wires: [] } : null;
}
function programNow(): BlueprintMarks | null {
  const session = currentSession();
  const { frames, sessionId } = useLook.getState();
  if (!session || session.state === 'ended') return null;
  const { paused } = session;
  // While a step is on its way the last stop stays, as everywhere else on the screen.
  const mine = sessionId === session.id ? frames : [];
  if (!paused && mine.length === 0) return null;
  const way = mine.filter((f) => f.from === 'project' && f.path).map((f) => f.symbolId ?? f.path ?? '');
  way.reverse();
  const at = paused?.at;
  if (way.length === 0 && at) way.push(at.symbolId ?? at.path);
  return programMarks(
    way,
    useDebug.getState().path,
    paused?.why === 'exception',
    useSettings.getState().debug.path,
  );
}

export function startMarking(): void {
  let was = { points: '', now: '' };
  const draw = () => {
    const points = pointMarks();
    const now = programNow();
    const says = { points: JSON.stringify(points), now: JSON.stringify(now) };
    if (says.now !== was.now) markBlueprint('debug', now);
    if (says.points !== was.points) markBlueprint('breakpoints', points);
    was = says;
  };
  useLook.subscribe((now, before) => now.frames !== before.frames && draw());
  useDebug.subscribe(draw);
  useSettings.subscribe((now, before) => now.debug !== before.debug && draw());
  // Lines belong to other functions once the code is read again.
  useGraph.subscribe(({ graph }, before) => {
    if (graph.symbols !== before.graph.symbols && useDebug.getState().breakpoints.length > 0) draw();
  });
}

/** The screen goes where the program is: along the wires with a blueprint in front, to the line otherwise. */
export function startFollowing(): void {
  let shownFor: string | null = null;
  onStop((session) => {
    if (shownFor !== session.id) {
      shownFor = session.id;
      const state = useWorkspace.getState();
      // Beside the code. In a small window it would lie on top of it, so there it waits to be asked for.
      const room = fits(innerWidth, { ...state, right: { ...state.right, open: true } });
      if (!room.rightFloats && !room.tight) togglePanel('right', 'debug', true);
    }
    const at = session.paused?.at;
    if (!at) return;
    if (activeTab()?.type === 'blueprint') followInBlueprint(at.symbolId ?? at.path);
    else showLine(at.path, at.line, true);
  });
}

/** For the menu of a box: a breakpoint where the function begins. */
export function boxPointMenu(id: SymbolId, path: ProjectPath): MenuItem[] {
  const { graph } = useGraph.getState();
  const symbol = graph.symbols[id];
  const { language } = graph.files[path] ?? {};
  const stops = ['function', 'method', 'component', 'hook'].includes(symbol?.kind ?? '');
  if (!symbol || !stops || !['typescript', 'javascript', 'python', 'go'].includes(language ?? '')) return [];
  const mine = useDebug
    .getState()
    .breakpoints.filter((p) => p.path === path && symbolAt(graph, path, p.line) === id);
  if (mine.length > 0) {
    return [
      {
        label: mine.length === 1 ? 'Remove the breakpoint' : `Remove the ${mine.length} breakpoints`,
        icon: DotOffIcon,
        run: () => void Promise.all(mine.map((p) => api.debug.removeBreakpoint(p.id))).catch(toastError),
      },
    ];
  }
  return [
    {
      label: 'Stop here',
      icon: DotIcon,
      run: () =>
        void api.files
          .read(path)
          .then(({ text }) =>
            api.debug.setBreakpoint({
              path,
              line: text ? firstLineIn(text, symbol) : symbol.range.start.line,
            }),
          )
          .catch(toastError),
    },
  ];
}
