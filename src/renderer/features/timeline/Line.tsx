/** The line through time: a wire down the page with a stop for every change. */
import { FlagPennant } from '@phosphor-icons/react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  type CSSProperties,
  Fragment,
  type KeyboardEvent,
  memo,
  type PointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Moment } from '../../../shared';
import { baseName } from '../../../shared';
import { useAgents } from '../../state/agents';
import { type MenuItem, RightClickMenu, useActor, Who, Working } from '../../ui';
import { showSession } from '../chat/public';
import { About } from '../notes/public';
import { GUTTER, NodeMark, TRUNK } from './drawing';
import css from './Line.module.css';
import {
  arcs,
  nearestStop,
  nextStop,
  offsets,
  type Row,
  rowAt,
  sayClock,
  sayDay,
  sayMoment,
  totals,
} from './rows';
import { compareWith, loadMore, lookAt, pick } from './store';

type StopRow = Extract<Row, { type: 'stop' }>;

export function Line({
  rows,
  picked,
  visible,
  menu,
  against,
  onOpen,
}: {
  rows: Row[];
  picked: Moment | null;
  visible: boolean;
  menu: (moment: Moment) => MenuItem[];
  /** The other end when two points are compared. */
  against: string | null;
  /** A click or Enter. With Enter the keyboard wants to go along into the change. */
  onOpen: (withKeyboard: boolean) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const tops = useMemo(() => offsets(rows), [rows]);
  const wires = useMemo(() => arcs(rows), [rows]);
  const index = useMemo(
    () => (picked ? rows.findIndex((r) => r.type === 'stop' && r.moment.id === picked.id) : -1),
    [rows, picked],
  );
  const otherIndex = useMemo(
    () => (against ? rows.findIndex((r) => r.type === 'stop' && r.moment.id === against) : -1),
    [rows, against],
  );
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => rows[i]?.height ?? 0,
    getItemKey: (i) => rows[i]?.key ?? i,
    overscan: 10,
    enabled: visible,
  });
  const items = virtual.getVirtualItems();

  const lastItem = items.at(-1)?.index ?? 0;
  useEffect(() => {
    if (rows[rows.length - 1]?.type === 'more' && lastItem > rows.length - 40) void loadMore();
  }, [lastItem, rows]);

  // The picked stop stays in view, whoever picked it.
  const pickedId = picked?.id;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when another stop is picked, not when rows arrive
  useLayoutEffect(() => {
    const at = otherIndex >= 0 ? otherIndex : index;
    if (at >= 0 && visible) virtual.scrollToIndex(at, { align: 'auto' });
  }, [pickedId, against, visible]);

  const go = useCallback(
    (to: number | null, extend = false) => {
      const row = to === null ? undefined : rows[to];
      if (row?.type !== 'stop') return;
      if (extend) compareWith(row.moment.id);
      else pick(row.moment.id);
    },
    [rows],
  );
  const onKeyDown = (e: KeyboardEvent) => {
    const page = Math.max(1, Math.floor((scroller.current?.clientHeight ?? 400) / 60));
    const jump = (step: 1 | -1, count: number) => {
      let at = e.shiftKey && otherIndex >= 0 ? otherIndex : index;
      for (let i = 0; i < count; i++) at = nextStop(rows, at, step) ?? at;
      return at;
    };
    const target = {
      ArrowDown: () => jump(1, 1),
      ArrowUp: () => jump(-1, 1),
      PageDown: () => jump(1, page),
      PageUp: () => jump(-1, page),
      Home: () => nextStop(rows, -1, 1),
      End: () => nextStop(rows, rows.length, -1),
    }[e.key];
    if (target) {
      e.preventDefault();
      go(target(), e.shiftKey);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      onOpen(true);
    }
  };

  // Dragging along the wire, with the page moving on when the pointer reaches an edge.
  const drag = useRef<{ y: number; frame: number } | null>(null);
  const follow = useCallback(() => {
    const element = scroller.current;
    const now = drag.current;
    if (!element || !now) return;
    const box = element.getBoundingClientRect();
    const over =
      now.y < box.top + 28 ? now.y - box.top - 28 : now.y > box.bottom - 28 ? now.y - box.bottom + 28 : 0;
    if (over !== 0) element.scrollTop += Math.max(-26, Math.min(26, over / 2));
    go(nearestStop(rows, rowAt(tops, now.y - box.top + element.scrollTop)));
    now.frame = over === 0 ? 0 : requestAnimationFrame(follow);
  }, [rows, tops, go]);
  const stopDrag = useCallback(() => {
    if (drag.current) cancelAnimationFrame(drag.current.frame);
    drag.current = null;
  }, []);
  const onDrag = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { y: e.clientY, frame: 0 };
      follow();
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (!drag.current) return;
      drag.current.y = e.clientY;
      if (drag.current.frame === 0) follow();
    },
    onPointerUp: stopDrag,
    onPointerCancel: stopDrag,
  };
  useEffect(() => stopDrag, [stopDrag]);

  const from = items[0]?.index ?? 0;
  const middle = (i: number) => (tops[i] ?? 0) + nodeTop(rows[i]);
  return (
    <RightClickMenu items={() => (picked ? menu(picked) : [])}>
      <div
        ref={scroller}
        className={css.scroller}
        role="listbox"
        tabIndex={0}
        aria-label="Changes, newest first"
        aria-activedescendant={pickedId ? `stop-${pickedId}` : undefined}
        onKeyDown={onKeyDown}
      >
        <div className={css.page} style={{ height: virtual.getTotalSize() }}>
          <svg className={css.arcs} width={GUTTER} height={virtual.getTotalSize()} aria-hidden="true">
            {wires
              .filter((w) => w.from <= lastItem && w.to >= from)
              .map((w) => {
                const x = TRUNK - 19 - w.lane * 5;
                const a = middle(w.from);
                const b = middle(w.to);
                const end = TRUNK - reach(rows[w.to]);
                return (
                  <g key={w.id} className={css.arc} data-picked={w.id === pickedId}>
                    <path
                      d={`M${TRUNK - 10} ${a} C${x} ${a} ${x} ${a + 4} ${x} ${a + 16} V${b - 16} C${x} ${b - 4} ${x} ${b} ${end} ${b}`}
                    />
                    <path className={css.head} d={`M${end - 4} ${b - 4} l5 4 l-5 4`} />
                  </g>
                );
              })}
          </svg>
          {items.map((item) => {
            const row = rows[item.index];
            if (!row) return null;
            return (
              <div
                key={item.key}
                className={css.row}
                style={{ height: row.height, transform: `translateY(${item.start}px)` }}
              >
                <RowView
                  row={row}
                  rows={rows}
                  index={item.index}
                  picked={row.key === pickedId || row.key === against}
                  onOpen={onOpen}
                />
              </div>
            );
          })}
          <div className={css.rail} style={{ width: GUTTER }} title="" {...onDrag}>
            {index >= 0 && otherIndex >= 0 && (
              <div
                className={css.span}
                style={{
                  transform: `translateY(${middle(Math.min(index, otherIndex))}px)`,
                  height: Math.abs(middle(index) - middle(otherIndex)),
                }}
              />
            )}
            {[index, otherIndex]
              .filter((at) => at >= 0)
              .map((at) => (
                <div
                  key={at}
                  className={css.marker}
                  style={{ transform: `translateY(${middle(at)}px)` }}
                  aria-hidden="true"
                >
                  <svg width="20" height="16" viewBox="0 0 20 16" aria-hidden="true">
                    <path d="M1 3 a2 2 0 0 1 2 -2 h9 l7 7 -7 7 h-9 a2 2 0 0 1 -2 -2 z" />
                  </svg>
                </div>
              ))}
          </div>
        </div>
      </div>
    </RightClickMenu>
  );
}

/** How far a mark reaches to the left of the wire, so an arrow stops before it. */
const reach = (row: Row | undefined): number =>
  row?.type !== 'stop'
    ? 8
    : { turn: 14, back: 12, start: 18, point: 9, edit: 8, outside: 8, safety: 7 }[row.kind];

/** Where the mark sits in a row, from its top. */
function nodeTop(row: Row | undefined): number {
  if (!row) return 0;
  if (row.type === 'live') return 20;
  if (row.type !== 'stop') return row.height / 2;
  return { turn: 20, safety: 15, start: 25, edit: 18, outside: 18, point: 18, back: 18 }[row.kind];
}

const RowView = memo(function RowView({
  row,
  rows,
  index,
  picked,
  onOpen,
}: {
  row: Row;
  rows: Row[];
  index: number;
  picked: boolean;
  onOpen: (withKeyboard: boolean) => void;
}) {
  if (row.type === 'now') {
    return (
      <div className={css.now} aria-hidden="true">
        <span className={css.nowMark} />
        Now
      </div>
    );
  }
  if (row.type === 'more') {
    return (
      <div className={css.more}>
        <Working kind="read" label="Reading older changes" />
      </div>
    );
  }
  if (row.type === 'day') {
    const next = rows[index + 1];
    return (
      <div className={css.day} aria-hidden="true">
        <Wire moment={row.first ? null : previousStop(rows, index)} from={0} to={row.height} />
        <span className={css.tick} aria-hidden="true" />
        <span className={css.dayName}>{sayDay(row.at)}</span>
        {next && <span className={css.dayRule} aria-hidden="true" />}
      </div>
    );
  }
  if (row.type === 'live') return <Live row={row} />;
  return <Stop row={row} isLast={isLastStop(rows, index)} picked={picked} onOpen={onOpen} />;
});
const isLastStop = (rows: Row[], index: number) => index === rows.length - 1;
function previousStop(rows: Row[], index: number): Moment | null {
  for (let i = index - 1; i >= 0; i--) {
    const row = rows[i];
    if (row?.type === 'stop') return row.moment;
  }
  return null;
}

/** A stretch of the wire, in the color of whoever made the change it leads up to. */
function Wire({ moment, from, to }: { moment: Moment | null; from: number; to: number }) {
  const { color } = useActor(moment?.actor ?? { kind: 'you' });
  const kind = moment
    ? moment.kind === 'agent-turn'
      ? 'agent'
      : moment.kind === 'outside'
        ? 'outside'
        : 'you'
    : 'top';
  const style: CSSProperties = { top: from, height: to - from, left: TRUNK - 1 };
  if (kind === 'agent') style.color = color;
  return <span className={css.wire} data-kind={kind} style={style} aria-hidden="true" />;
}

function Live({ row }: { row: Extract<Row, { type: 'live' }> }) {
  const { session } = row;
  const focus = useAgents((s) => s.focus[session.id]);
  const agent = useAgents((s) => s.connected.find((a) => a.id === session.agentId));
  const actor = {
    kind: 'agent' as const,
    agentId: session.agentId,
    sessionId: session.id,
    name: agent?.name ?? 'Agent',
  };
  const { color } = useActor(actor);
  return (
    <div className={css.stop} data-kind="live" aria-hidden="true" onClick={() => showSession(session.id)}>
      <Wire moment={null} from={0} to={row.height} />
      <NodeMark kind="turn" actor={actor} open />
      <div className={css.words}>
        <p className={css.title}>
          <span>{session.title}</span>
        </p>
        <p className={css.meta}>
          <Who actor={actor} />
          {session.status === 'asking' ? (
            <span>Waiting for your answer</span>
          ) : (
            <Working
              color={color}
              kind={focus?.doing === 'edit' ? 'write' : 'think'}
              label={focus?.title ?? 'Getting started'}
            />
          )}
        </p>
      </div>
    </div>
  );
}

/** Whoever makes this change isn't done: still at it, or waiting for a yes. */
function StillOpen({ moment, color }: { moment: Moment; color: string }) {
  const sessionId = moment.actor.kind === 'agent' ? moment.actor.sessionId : '';
  const asking = useAgents((s) => s.sessions[sessionId]?.status === 'asking');
  if (asking) return <span>Waiting for your answer</span>;
  return <Working kind="write" label="Working" color={color} quiet />;
}

function Stop({
  row,
  isLast,
  picked,
  onOpen,
}: {
  row: StopRow;
  isLast: boolean;
  picked: boolean;
  onOpen: (withKeyboard: boolean) => void;
}) {
  const { moment, kind, above, height } = row;
  const { plus, minus } = totals(moment);
  const node = nodeTop(row);
  const [isNew] = useState(() => Date.now() - Date.parse(moment.at) < 1500);
  const name = moment.label ?? moment.title;
  const isPoint = moment.pinned && kind !== 'point';
  const symbols = moment.files.flatMap((f) =>
    f.symbols.map(({ id, name }) => ({ name, path: f.path, symbolId: id })),
  );
  const { color } = useActor(moment.actor);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the list itself takes the keys
    <div
      id={`stop-${moment.id}`}
      className={css.stop}
      role="option"
      tabIndex={-1}
      aria-selected={picked}
      data-kind={kind}
      data-picked={picked}
      data-new={isNew}
      aria-label={spoken(moment, name)}
      onClick={(e) => {
        if (e.shiftKey) compareWith(moment.id);
        else pick(moment.id);
        const named = (e.target as HTMLElement).closest<HTMLElement>('[data-path]');
        if (named) lookAt(named.dataset.path ?? null, named.dataset.symbol);
        onOpen(false);
      }}
      onContextMenu={() => pick(moment.id)}
    >
      <Wire moment={above} from={0} to={node} />
      {!isLast && <Wire moment={moment} from={node} to={height} />}
      <NodeMark kind={kind} actor={moment.actor} open={moment.open} picked={picked} pinned={isPoint} />
      <div className={css.words}>
        <p className={css.title}>
          {isPoint && <FlagPennant size={13} weight="fill" aria-label="Pinned" />}
          <span>{name}</span>
        </p>
        {kind !== 'safety' && (
          <p className={css.meta}>
            {kind !== 'start' && <Who actor={moment.actor} />}
            {moment.open ? (
              <StillOpen moment={moment} color={color} />
            ) : (
              <time dateTime={moment.at}>{sayClock(moment.at)}</time>
            )}
            {kind === 'start' && <span>This is where the line begins</span>}
            {(kind === 'edit' || kind === 'outside') && symbols.length > 0 && (
              <span className={css.symbols}>
                <Names of={symbols} />
              </span>
            )}
          </p>
        )}
        {kind === 'turn' && (
          <p className={css.files}>
            {moment.files.length === 0 ? (
              'Changed something and put it back'
            ) : (
              <Names of={moment.files.map(({ path }) => ({ name: baseName(path), path }))} />
            )}
          </p>
        )}
      </div>
      {kind === 'safety' ? (
        <time className={css.quietTime} dateTime={moment.at}>
          {sayClock(moment.at)}
        </time>
      ) : (
        (plus > 0 || minus > 0) && (
          <p className={css.counts}>
            {plus > 0 && <ins>+{plus}</ins>}
            {minus > 0 && <del>−{minus}</del>}
          </p>
        )
      )}
    </div>
  );
}

/** What a screen reader says for a stop. The day above it is only drawn. */
function spoken(moment: Moment, name: string): string {
  const { plus, minus } = totals(moment);
  const who = {
    you: 'by you',
    agent: moment.actor.kind === 'agent' ? `by ${moment.actor.name}` : '',
    outside: 'by another program',
    app: '',
  };
  const count = moment.files.length;
  return [
    name,
    who[moment.actor.kind],
    moment.open ? 'still working' : sayMoment(moment.at),
    count > 0 && `${count === 1 ? '1 file' : `${count} files`}, ${plus} lines added, ${minus} removed`,
    moment.pinned && 'pinned',
  ]
    .filter(Boolean)
    .join(', ');
}

interface Mention {
  name: string;
  path: string;
  symbolId?: string;
}
/** "steep.ts, App.tsx and 3 more". A name has its card, and a click on it opens its own change. */
function Names({ of }: { of: Mention[] }) {
  const unique = [...new Map(of.map((m) => [m.name, m])).values()];
  const shown = unique.length <= 3 ? unique : unique.slice(0, 2);
  return (
    <>
      {shown.map(({ name, path, symbolId }, i) => (
        <Fragment key={name}>
          {i > 0 && ', '}
          <About target={symbolId ? { symbolId } : { path }} side="right">
            <span data-path={path} data-symbol={symbolId}>
              {name}
            </span>
          </About>
        </Fragment>
      ))}
      {shown.length < unique.length && ` and ${unique.length - shown.length} more`}
    </>
  );
}
