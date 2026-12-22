/**
 * The strip over the work while a program runs: what's going on, in words, and what to do about it.
 * It has a place of its own, so it never lies on top of code.
 */
import {
  ArrowCounterClockwise,
  CaretDown,
  Code,
  Pause,
  Play,
  Stop,
  TextAlignLeft,
  TreeStructure,
  X,
} from '@phosphor-icons/react';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import type { DebugSession } from '../../../shared';
import { useDebug, useDebugSession } from '../../state/debug';
import { IconButton, Menu, Working } from '../../ui';
import { useKeysOf } from '../../workspace/keys';
import { activeTab, togglePanel, useWorkspace } from '../../workspace/store';
import {
  again,
  clear,
  goOn,
  isGoing,
  pause,
  putAway,
  showCode,
  showInBlueprint,
  showSession,
  step,
  stop,
  useDebugUi,
} from './actions';
import { StepInto, StepOut, StepOver } from './icons';
import { useLook } from './look';
import css from './Strip.module.css';
import { sayMore, sayState } from './words';

/** How long the good news stays before the strip makes room for the work again. */
const READ_IN = 4000;

export function Strip() {
  const session = useDebugSession();
  const put = useDebugUi((s) => s.put);
  const over = session?.state === 'ended';
  // Nothing went wrong, so nobody has to press anything to be rid of it.
  const fine = over && !session.exitCode;
  const id = session?.id;
  useEffect(() => {
    if (!fine || !id) return;
    const timer = setTimeout(() => putAway(id), READ_IN);
    return () => clearTimeout(timer);
  }, [fine, id]);
  if (!session || (over && put.has(session.id))) return null;
  return <Bar key={session.id} session={session} />;
}

function Bar({ session }: { session: DebugSession }) {
  const { state } = session;
  const top = useLook((s) => s.frames.find((f) => f.from === 'project') ?? s.frames[0]);
  const paused = state === 'paused';
  const going = isGoing(session);
  const onBlueprint = useWorkspace((s) => activeTab(s)?.type === 'blueprint');
  const why = session.paused?.why;
  const keys = {
    goOn: useKeysOf('debug.goOn'),
    pause: useKeysOf('debug.pause'),
    over: useKeysOf('debug.over'),
    into: useKeysOf('debug.into'),
    out: useKeysOf('debug.out'),
    again: useKeysOf('debug.again'),
    stop: useKeysOf('debug.stop'),
  };
  const bar = useRef<HTMLDivElement>(null);
  return (
    <section
      className={css.strip}
      data-part="debug"
      data-state={state}
      data-error={why === 'exception' || (state === 'ended' && Boolean(session.exitCode)) || undefined}
      aria-label="Debugging"
    >
      <button
        type="button"
        className={css.words}
        onClick={paused ? showCode : () => togglePanel('bottom', 'output', true)}
        title={paused ? 'Go there' : 'See what it says'}
      >
        <span className={css.mark} aria-hidden="true">
          {state === 'starting' || state === 'running' ? <Working kind="run" /> : <i />}
        </span>
        <b>{sayState(session, paused ? top : undefined)}</b>
        <small>{sayMore(session)}</small>
      </button>
      <Sessions />
      {/* biome-ignore lint/a11y/useSemanticElements: a toolbar has no element of its own */}
      <div ref={bar} role="toolbar" aria-label="Step through it" className={css.tools} onKeyDown={rove}>
        {going && (
          <>
            {paused ? (
              <IconButton icon={Play} label="Go on" keys={keys.goOn} onClick={() => void goOn()} />
            ) : (
              <IconButton
                icon={Pause}
                label="Pause"
                keys={keys.pause}
                disabled={state !== 'running'}
                onClick={() => void pause()}
              />
            )}
            <span className={css.steps}>
              <IconButton
                icon={StepOver}
                label="Step over"
                keys={keys.over}
                disabled={!paused}
                onClick={() => void step('over')}
              />
              <IconButton
                icon={StepInto}
                label="Step into the call"
                keys={keys.into}
                disabled={!paused}
                onClick={() => void step('into')}
              />
              <IconButton
                icon={StepOut}
                label="Step out"
                keys={keys.out}
                disabled={!paused}
                onClick={() => void step('out')}
              />
            </span>
            {paused &&
              (onBlueprint ? (
                <IconButton icon={Code} label="Show the code" onClick={showCode} />
              ) : (
                <IconButton icon={TreeStructure} label="Show in the blueprint" onClick={showInBlueprint} />
              ))}
          </>
        )}
        {!going && (
          <IconButton
            icon={TextAlignLeft}
            label="See what it said"
            onClick={() => togglePanel('bottom', 'output', true)}
          />
        )}
        <IconButton
          icon={ArrowCounterClockwise}
          label="Again"
          keys={keys.again}
          onClick={() => void again()}
        />
        {going ? (
          <IconButton
            icon={Stop}
            label="Stop it"
            keys={keys.stop}
            className={css.stop}
            onClick={() => void stop()}
          />
        ) : (
          <IconButton icon={X} label="Close" onClick={() => putAway(session.id)} />
        )}
      </div>
    </section>
  );
}

/** Left and right walk through the buttons, as in every toolbar. Tab does too. */
function rove(event: KeyboardEvent<HTMLElement>) {
  const by = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
  if (!by) return;
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
  buttons[(at + by + buttons.length) % buttons.length]?.focus();
  event.preventDefault();
}

/** Only when there's more than one program to talk about. */
export function Sessions() {
  const sessions = useDebug((s) => s.sessions);
  const current = useDebug((s) => s.current);
  const session = sessions.find((s) => s.id === current);
  if (sessions.length < 2 || !session) return null;
  const others = sessions.length - 1;
  return (
    <Menu
      align="end"
      items={() => [
        { heading: 'Programs' },
        ...sessions.map((s) => ({
          label: `${s.title}, ${STATE[s.state]}`,
          checked: s.id === current,
          run: () => showSession(s.id),
        })),
        ...(sessions.some((s) => s.state === 'ended')
          ? [
              'divider' as const,
              {
                label: 'Take the ended ones off the list',
                run: () => {
                  for (const s of sessions) if (s.state === 'ended') void clear(s.id);
                },
              },
            ]
          : []),
      ]}
    >
      <button type="button" className={css.others}>
        {others} more
        <CaretDown size={10} weight="bold" aria-hidden="true" />
      </button>
    </Menu>
  );
}
const STATE: Record<DebugSession['state'], string> = {
  starting: 'starting',
  running: 'running',
  paused: 'paused',
  ended: 'ended',
};

/** Tells people who listen instead of look when it stops, goes on or ends. */
export function DebugAloud({ say }: { say: (session: DebugSession) => string }) {
  const [said, setSaid] = useState<Array<{ id: number; text: string }>>([]);
  const words = useRef(say);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const add = (text: string) =>
      setSaid((all) => [...all.slice(-3), { id: (all.at(-1)?.id ?? 0) + 1, text }]);
    const off = useDebug.subscribe((now, before) => {
      if (now.sessions === before.sessions) return;
      const session = now.sessions.find((s) => s.id === now.current);
      const was = before.sessions.find((s) => s.id === session?.id);
      if (!session || session === was) return;
      clearTimeout(timer);
      if (session.state === 'paused') {
        const same = JSON.stringify(was?.paused) === JSON.stringify(session.paused);
        if (!same || was?.state !== 'paused') add(words.current(session));
      } else if (session.state !== was?.state) {
        // A step runs for an instant. Only what lasts is worth saying.
        timer = setTimeout(() => add(words.current(session)), session.state === 'ended' ? 0 : 600);
      }
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, []);
  return (
    <div className="visually-hidden" aria-live="polite" aria-relevant="additions" data-debug-aloud="">
      {said.map(({ id, text }) => (
        <p key={id}>{text}</p>
      ))}
    </div>
  );
}
