/** The timeline: the line through time on the left, what one stop changed on the right. */
import {
  ArrowUUpLeft,
  ChatCircle,
  FlagPennant,
  FunnelSimple,
  GitDiff,
  PencilSimple,
  Scissors,
} from '@phosphor-icons/react';
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AgentSession, HistoryFilter, Moment } from '../../../shared';
import { useAgents } from '../../state/agents';
import { useHistory } from '../../state/history';
import { Button, Empty, type MenuItem, Splitter, useKeptSize } from '../../ui';
import type { ViewProps } from '../../workspace/registry';
import { showSession } from '../chat/public';
import { goBackTo, savePoint, setPinned, takeOut } from './actions';
import { Comparison } from './Comparison';
import { Detail } from './Detail';
import { Filters } from './Filters';
import { Line } from './Line';
import { NamePoint, nameMoment } from './NamePoint';
import { toRows } from './rows';
import {
  clearFilter,
  compare,
  findLikeNow,
  isFiltered,
  lookAt,
  pickedMoment,
  setFilter,
  showMoment,
  startTimeline,
  useTimeline,
} from './store';
import css from './Timeline.module.css';

export interface TimelineParams {
  momentId?: string;
  /** Only changes to this file. With a `momentId` it's the file to show. */
  path?: string;
  symbolId?: string;
}

/** Below this the line and the change take turns instead of sharing the room. */
const NARROW = 720;
const LINE_WIDTH = 372;

export function Timeline({ params, visible }: ViewProps<TimelineParams>) {
  const state = useTimeline();
  const { moments, more, filter, status } = state;
  const picked = pickedMoment(state);
  const everything = useHistory((s) => s.moments);
  const latest = everything[0]?.id;
  const sessions = useAgents((s) => s.sessions);
  const [width, setWidth] = useKeptSize('timeline.line', LINE_WIDTH);
  const [room, setRoom] = useState(1000);
  const [opened, setOpened] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(startTimeline, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: every change can make a point like now, or not
  useEffect(() => void findLikeNow(), [everything, moments]);
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const watch = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0) setRoom(entry.contentRect.width);
    });
    watch.observe(element);
    return () => watch.disconnect();
  }, []);

  // Every open from elsewhere is a new params object, so asking for the same place twice works.
  useEffect(() => {
    const { momentId, path, symbolId } = params ?? {};
    if (momentId) {
      lookAt(path ?? symbolId?.split('#')[0] ?? null, symbolId ?? null);
      setOpened(true);
      void showMoment(momentId);
    } else if (path || symbolId) {
      lookAt(path ?? symbolId?.split('#')[0] ?? null, symbolId ?? null);
      setFilter({ path: symbolId ? undefined : path, symbolId } satisfies Partial<HistoryFilter>);
    }
  }, [params]);

  const live = useMemo(() => {
    if (isFiltered(filter)) return [];
    const busy: AgentSession['status'][] = ['starting', 'working', 'asking'];
    return Object.values(sessions).filter((s) => busy.includes(s.status) && s.workspace === 'shared');
  }, [sessions, filter]);
  const rows = useMemo(() => toRows(moments, more, live), [moments, more, live]);
  const open = useCallback((withKeyboard: boolean) => {
    setOpened(true);
    if (!withKeyboard) return;
    requestAnimationFrame(() => {
      const find = (selector: string) => root.current?.querySelector<HTMLElement>(selector);
      const first = find('article nav button') ?? find('article header button');
      first?.focus();
    });
  }, []);
  /** Escape goes back to the line, from wherever the keyboard is in the change. */
  const leave = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !(e.target as HTMLElement).closest('article')) return;
    e.preventDefault();
    setOpened(false);
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('[role=listbox]')?.focus());
  };

  const other = state.against ? moments.find((m) => m.id === state.against) : undefined;
  const narrow = room < NARROW;
  const showLine = !narrow || !opened || !picked;
  const showDetail = !narrow || (opened && picked !== null);
  const back = narrow ? () => setOpened(false) : undefined;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only listens for Escape from what's inside
    <div ref={root} className={css.timeline} data-narrow={narrow} onKeyDown={leave}>
      <div
        className={css.side}
        style={{ width: narrow ? '100%' : Math.min(width, room - 380) }}
        hidden={!showLine}
      >
        <Filters onSave={() => void savePoint(nameMoment)} />
        {moments.length > 0 ? (
          <Line
            rows={rows}
            picked={picked}
            visible={visible && showLine}
            menu={momentMenu}
            against={state.against}
            onOpen={open}
          />
        ) : (
          status === 'ready' && (
            <Empty title="Nothing here" text="No change on the timeline fits this.">
              <Button onClick={clearFilter}>Show everything</Button>
            </Empty>
          )
        )}
      </div>
      {!narrow && (
        <Splitter
          axis="x"
          label="Width of the line"
          size={width}
          min={280}
          max={560}
          grows="forward"
          usual={LINE_WIDTH}
          onResize={setWidth}
        />
      )}
      {showDetail &&
        picked &&
        (other ? (
          <Comparison
            earlier={other.seq < picked.seq ? other : picked}
            later={other.seq < picked.seq ? picked : other}
            onBack={back}
          />
        ) : (
          <Detail
            moment={picked}
            isLatest={picked.id === latest}
            isNow={state.likeNow.has(picked.id)}
            onBack={back}
            menu={momentMenu}
          />
        ))}
      <NamePoint />
    </div>
  );
}

/** What can be done with a stop, on the right mouse button and behind the dots. */
function momentMenu(moment: Moment): MenuItem[] {
  const { actor } = moment;
  const hasFiles = moment.files.length > 0;
  const [newest] = useHistory.getState().moments;
  const isNow = useTimeline.getState().likeNow.has(moment.id);
  return [
    ...(isNow
      ? []
      : [
          {
            label: 'Go back to here',
            icon: ArrowUUpLeft,
            run: () => void goBackTo({ momentId: moment.id, side: 'after', scope: { kind: 'project' } }),
          },
        ]),
    ...(hasFiles
      ? [
          {
            label: 'Go back to before this',
            icon: ArrowUUpLeft,
            run: () => void goBackTo({ momentId: moment.id, side: 'before', scope: { kind: 'project' } }),
          },
          { label: 'Take out just this change', icon: Scissors, run: () => void takeOut(moment) },
        ]
      : []),
    ...(newest && newest.id !== moment.id && !isNow
      ? [{ label: 'Compare with now', icon: GitDiff, run: () => compare(moment.id, newest.id) }]
      : []),
    ...(isNow && !hasFiles ? [] : ['divider' as const]),
    {
      label: moment.label ? 'Change its name' : 'Name this point',
      icon: PencilSimple,
      run: () => nameMoment(moment),
    },
    {
      label: moment.pinned ? 'Unpin' : 'Pin',
      icon: FlagPennant,
      run: () => void setPinned(moment, !moment.pinned),
    },
    ...(actor.kind === 'agent'
      ? ([
          'divider',
          ...(useAgents.getState().sessions[actor.sessionId]
            ? [{ label: 'Open the conversation', icon: ChatCircle, run: () => showSession(actor.sessionId) }]
            : []),
          {
            label: `Only changes by ${actor.name}`,
            icon: FunnelSimple,
            run: () => setFilter({ actor: { agentId: actor.agentId } }),
          },
          {
            label: 'Only this conversation',
            icon: FunnelSimple,
            run: () => setFilter({ sessionId: actor.sessionId }),
          },
        ] satisfies MenuItem[])
      : []),
  ];
}
