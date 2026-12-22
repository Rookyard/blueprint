import { ArrowDown } from '@phosphor-icons/react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { AgentSession, ChatItem } from '../../../shared';
import { loadTranscript, useAgents } from '../../state/agents';
import { Button, toastError, Working } from '../../ui';
import css from './Conversation.module.css';
import { agentName, OnWire, RowView, whoColor } from './Rows';
import { guessHeight, toRows } from './rows';
import { useChat } from './store';
import { focusWords, markFor } from './words';

const none: ChatItem[] = [];

/** One conversation. Only the part on screen is drawn, however long it gets. */
export function Conversation({ session, visible }: { session: AgentSession; visible: boolean }) {
  const items = useAgents((s) => s.items[session.id]) ?? none;
  const agent = useAgents((s) => s.connected.find((a) => a.id === session.agentId));
  const rows = useMemo(() => toRows(items), [items]);
  const scroller = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  /** The person just opened or closed a line, which should stay where it is. */
  const [reading, setReading] = useState(0);
  useEffect(() => {
    if (reading === 0) return;
    const timer = setTimeout(() => setReading(0), 500);
    return () => clearTimeout(timer);
  }, [reading]);

  useEffect(() => {
    if (visible) loadTranscript(session.id).catch(toastError);
  }, [session.id, visible]);

  const list = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (index) => {
      const row = rows[index];
      return row ? guessHeight(row) : 28;
    },
    getItemKey: (index) => rows[index]?.key ?? index,
    overscan: 8,
    paddingStart: 4,
    // Stays at the newest entry while the person is there, and stays put when they scrolled up.
    anchorTo: reading > 0 ? 'start' : 'end',
    followOnAppend: true,
    scrollEndThreshold: 48,
    initialOffset: Number.MAX_SAFE_INTEGER,
    onChange: (self) => {
      const next = !self.isAtEnd(120);
      if (next !== away) setAway(next);
    },
  });
  const first = useRef(true);
  useEffect(() => {
    if (!first.current || rows.length === 0) return;
    first.current = false;
    list.scrollToEnd();
  }, [rows.length, list]);

  // A search result: go to it, and mark it for a moment.
  const jump = useChat((s) => (s.jump?.sessionId === session.id ? s.jump : null));
  const [marked, setMarked] = useState<string | null>(null);
  const target = jump ? rows.findIndex((r) => 'item' in r && r.item.id === jump.itemId) : -1;
  const jumpKey = jump?.count;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per jump, as soon as its row is there
  useEffect(() => {
    if (!jump || target === -1) return;
    first.current = false;
    list.scrollToIndex(target, { align: 'center' });
    setMarked(jump.itemId);
    useChat.setState({ jump: null });
    const timer = setTimeout(() => setMarked(null), 1600);
    return () => clearTimeout(timer);
  }, [jumpKey, target === -1]);

  const busy = session.status === 'working' || session.status === 'starting';
  const last = rows.at(-1);
  // A step that's still going on says it already.
  const said = last?.type === 'step' && (last.item.status === 'running' || last.item.status === 'waiting');
  return (
    <div className={css.conversation} style={whoColor(agent)}>
      <div
        ref={scroller}
        onClickCapture={(e) => {
          if ((e.target as Element).closest('[aria-expanded]')) setReading((n) => n + 1);
        }}
        className={css.scroller}
        role="log"
        aria-label={session.title}
        aria-live="off"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard needs a way in
        tabIndex={0}
      >
        <div className={css.inner} style={{ height: list.getTotalSize() }}>
          {list.getVirtualItems().map((item) => {
            const row = rows[item.index];
            if (!row) return null;
            const next = rows[item.index + 1];
            return (
              <div
                key={item.key}
                ref={list.measureElement}
                data-index={item.index}
                className={css.row}
                data-marked={('item' in row && row.item.id === marked) || undefined}
                style={{ transform: `translateY(${item.start}px)` }}
              >
                <RowView
                  row={row}
                  session={session}
                  agent={agent}
                  tail={next ? next.type === 'you' : !busy || said}
                />
              </div>
            );
          })}
        </div>
        {busy && !said && (
          <Now
            session={session}
            named={last !== undefined && last.type !== 'you'}
            writing={last?.type === 'said' && last.item.streaming}
            name={agentName(agent)}
          />
        )}
      </div>
      {away && (
        <div className={css.newest}>
          <Button icon={ArrowDown} onClick={() => list.scrollToEnd({ behavior: 'smooth' })}>
            {busy ? 'See what it is doing now' : 'To the newest'}
          </Button>
        </div>
      )}
      <Announcer session={session} name={agentName(agent)} />
    </div>
  );
}

/** The last line of a running turn: what the agent is on right now. */
const Now = memo(function Now({
  session,
  named,
  writing,
  name,
}: {
  session: AgentSession;
  named: boolean;
  writing: boolean;
  name: string;
}) {
  const focus = useAgents((s) => s.focus[session.id]);
  return (
    <>
      {!named && (
        <OnWire mark="start">
          <strong className={css.name}>{name}</strong>
        </OnWire>
      )}
      <OnWire mark="busy" tail>
        <p className={css.now}>
          {writing && !focus ? (
            <Working kind="write" label="Answering" />
          ) : (
            <Working
              kind={focus ? markFor(focus.doing) : 'think'}
              label={focusWords(focus, session.status)}
            />
          )}
        </p>
      </OnWire>
    </>
  );
});

/** Says the few things worth hearing out loud, and not every word as it streams. */
function Announcer({ session, name }: { session: AgentSession; name: string }) {
  const before = useRef(session.status);
  const [text, setText] = useState('');
  useEffect(() => {
    const was = before.current;
    before.current = session.status;
    if (was === session.status) return;
    if (session.status === 'asking') setText(`${name} has a question.`);
    else if (session.status === 'failed') setText(`${name} ran into a problem.`);
    else if (session.status === 'ready' && was === 'working') setText(`${name} is done.`);
  }, [session.status, name]);
  return (
    <div className="visually-hidden" aria-live="polite">
      {text}
    </div>
  );
}
