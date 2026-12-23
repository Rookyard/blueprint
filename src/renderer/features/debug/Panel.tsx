/** The debugger on the right: where the program is, what everything is right now, and where it stops. */
import { CaretRight, DotsThree, Pause, Play, Plus, X } from '@phosphor-icons/react';
import { type CSSProperties, type KeyboardEvent, type ReactNode, useMemo, useState } from 'react';
import {
  type Breakpoint,
  baseName,
  type DebugFrame,
  type DebugPause,
  nameOfSymbol,
  type StopOnErrors,
} from '../../../shared';
import { api } from '../../api';
import { useDebug, useDebugSession } from '../../state/debug';
import { useGraph } from '../../state/graph';
import { Button, Choice, IconButton, Keys, Menu, RightClickMenu, toast, toastError, Working } from '../../ui';
import { useKeysOf } from '../../workspace/keys';
import { activeTab, pathOfTab, useWorkspace } from '../../workspace/store';
import { followInBlueprint, kindColor } from '../blueprint/public';
import {
  changePoint,
  choose,
  isGoing,
  pause,
  removeAllPoints,
  removePoint,
  run,
  showLine,
  turnAll,
} from './actions';
import { askAboutStop } from './ask';
import { pointMenu } from './editor';
import { shapeOf } from './editor/points';
import { PointIcon } from './icons';
import { pickFrame, pickThread, unwatch, useLook, watch, watchWay, wayTo } from './look';
import css from './Panel.module.css';
import { remembered } from './remembered';
import { Sessions } from './Strip';
import { type Root, useStopSource, ValueTree } from './Values';
import { symbolAt } from './where';
import { plainly, sayBreakpoint } from './words';

export function DebugPanel() {
  const session = useDebugSession();
  const paused = session?.state === 'paused' ? session.paused : undefined;
  // Between two steps the last stop stays, so nothing jumps while someone walks through the code.
  const lingers = useLook((s) => s.sessionId !== null && s.sessionId === session?.id);
  const going = isGoing(session);
  const stands = going && (paused || lingers);
  // Beside the code it says the same, right below the line.
  const inCode = useWorkspace((s) => {
    const tab = activeTab(s);
    return tab?.type === 'editor' && pathOfTab(tab) === paused?.at?.path;
  });
  return (
    <div className={css.panel}>
      <header className={css.head}>
        <h2>Debug</h2>
        <Sessions />
        {going && <IconButton icon={Plus} label="Run something else too" onClick={() => choose()} />}
      </header>
      <div className={css.body}>
        {!going && <Idle />}
        {going && !stands && (
          <Running title={session?.title ?? ''} starting={session?.state === 'starting'} />
        )}
        {paused?.why === 'exception' && !inCode && <Trouble paused={paused} />}
        {stands && (
          <>
            <Section title="Where it is">
              <Threads />
              <Way />
            </Section>
            <Section title="Values">
              <Values />
            </Section>
          </>
        )}
        <Section title="Keep an eye on">
          <Watches stands={Boolean(stands)} />
        </Section>
        <Points />
      </div>
    </div>
  );
}

const folded = new Set<string>();
function Section({
  title,
  count,
  tools,
  children,
}: {
  title: string;
  count?: number;
  tools?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(!folded.has(title));
  const toggle = () => {
    if (open) folded.add(title);
    else folded.delete(title);
    setOpen(!open);
  };
  return (
    <section className={css.section} aria-label={title}>
      <div className={css.sectionHead}>
        <h3>
          <button type="button" aria-expanded={open} onClick={toggle}>
            <CaretRight size={10} weight="bold" aria-hidden="true" data-open={open} />
            {title}
            {count !== undefined && count > 0 && <small>{count}</small>}
          </button>
        </h3>
        {tools}
      </div>
      {open && children}
    </section>
  );
}

function Idle() {
  const { last } = remembered();
  const keys = useKeysOf('debug.start');
  return (
    <div className={css.idle}>
      <p>
        Run your code and stop it on any line. You see every value it has there, and the way it came lights up
        in the blueprint.
      </p>
      <div>
        {last && (
          <Button look="primary" icon={Play} onClick={() => void run(last.start, last.title)}>
            <span className={css.cut}>Run {last.title}</span>
          </Button>
        )}
        <Button look={last ? 'plain' : 'primary'} icon={last ? undefined : Play} onClick={() => choose()}>
          {last ? 'Something else' : 'Choose what to run'}
        </Button>
      </div>
      {keys && (
        <small>
          <Keys keys={keys} /> {last ? 'runs it again' : 'does the same'}
        </small>
      )}
    </div>
  );
}
function Running({ title, starting }: { title: string; starting: boolean }) {
  return (
    <div className={css.running}>
      <Working kind="run" />
      <p>{starting ? `Starting ${title}` : 'It runs until it gets to a breakpoint.'}</p>
      {!starting && (
        <Button icon={Pause} onClick={() => void pause()}>
          Pause it now
        </Button>
      )}
    </div>
  );
}
function Trouble({ paused }: { paused: DebugPause }) {
  const text = paused.text?.trim() || 'It stopped at an error.';
  const plain = plainly(text);
  return (
    <div className={css.trouble}>
      <p>{plain ?? text.split('\n')[0]}</p>
      {(plain || text.includes('\n')) && <pre className="code">{text}</pre>}
      <Button onClick={askAboutStop}>Ask your agent about this</Button>
    </div>
  );
}

function Threads() {
  const session = useDebugSession();
  const chosen = useLook((s) => s.threadId);
  const threads = session?.threads ?? [];
  if (threads.length < 2) return null;
  const now = threads.find((t) => t.id === chosen);
  return (
    <div className={css.threads}>
      <Menu
        items={() =>
          threads.map((t) => ({
            label: `${t.name}, ${t.paused ? 'paused' : 'running'}`,
            checked: t.id === chosen,
            disabled: !t.paused,
            run: () => void pickThread(t.id),
          }))
        }
      >
        <Button look="quiet">
          {now?.name ?? 'Thread'}, one of {threads.length}
        </Button>
      </Menu>
    </div>
  );
}

/** Calls through packages in a row are one line, until someone wants to see them. */
export function foldFrames(frames: readonly DebugFrame[]): Array<DebugFrame | DebugFrame[]> {
  const rows: Array<DebugFrame | DebugFrame[]> = [];
  for (const frame of frames) {
    const last = rows.at(-1);
    if (frame.from === 'project') rows.push(frame);
    else if (Array.isArray(last)) last.push(frame);
    else rows.push([frame]);
  }
  return rows;
}
/** The way it came, drawn like the blueprint: each function is a box on one wire, the newest at the top. */
function Way() {
  const frames = useLook((s) => s.frames);
  const chosen = useLook((s) => s.frameId);
  const symbols = useGraph((s) => s.graph.symbols);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const rows = useMemo(() => foldFrames(frames), [frames]);
  const pick = (frame: DebugFrame) => {
    void pickFrame(frame.id);
    if (!frame.path) return;
    if (activeTab()?.type === 'blueprint') followInBlueprint(frame.symbolId ?? frame.path);
    else showLine(frame.path, frame.line, true);
  };
  const row = (frame: DebugFrame) => {
    const kind = symbols[frame.symbolId ?? '']?.kind ?? 'function';
    const where = frame.path ? baseName(frame.path) : baseName(frame.source ?? '');
    return (
      <li key={frame.id} data-from={frame.from} style={{ '--kind': kindColor(kind) } as CSSProperties}>
        <button
          type="button"
          aria-current={frame.id === chosen || undefined}
          tabIndex={frame.id === chosen ? 0 : -1}
          title={`${frame.path ?? frame.source ?? ''}:${frame.line}`}
          onClick={() => pick(frame)}
        >
          <i aria-hidden="true" />
          <span className="code">
            {/^(<module>|\(top level\)|the file itself)$/.test(frame.name)
              ? where
              : frame.name || 'without a name'}
          </span>
          <small>
            {where}:{frame.line}
          </small>
        </button>
      </li>
    );
  };
  if (frames.length === 0) return <p className={css.nothing}>Finding out how it got here.</p>;
  return (
    <ul className={css.way} onKeyDown={walk} aria-label="How it got here, newest first">
      {rows.flatMap((one) => {
        if (!Array.isArray(one)) return [row(one)];
        const [first] = one;
        const id = first?.id ?? '';
        if (one.length === 1 || open.has(id)) return one.map(row);
        return [
          <li key={id} data-from="folded">
            <button type="button" tabIndex={-1} onClick={() => setOpen((s) => new Set([...s, id]))}>
              <i aria-hidden="true" />
              {one.length} calls in{' '}
              {one.some((f) => f.from === 'package') ? 'packages' : 'the language itself'}
            </button>
          </li>,
        ];
      })}
    </ul>
  );
}
/** Up and down through the buttons of a list. */
function walk(event: KeyboardEvent<HTMLElement>) {
  const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
  if (!by) return;
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-row], li > button')];
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
  buttons[Math.max(0, Math.min(buttons.length - 1, at + by))]?.focus();
  event.preventDefault();
}

function Values() {
  const scopes = useLook((s) => s.scopes);
  const frame = useLook((s) => s.frames.find((f) => f.id === s.frameId));
  const reading = useLook((s) => s.reading);
  const source = useStopSource();
  const roots = useMemo(
    () =>
      scopes.map(
        (scope): Root => ({
          way: wayTo(frame, scope.name),
          value: scope,
          open: scope.open,
          scope: true,
        }),
      ),
    [scopes, frame],
  );
  if (roots.length === 0)
    return <p className={css.nothing}>{reading ? 'Asking the program.' : 'No values here.'}</p>;
  return <ValueTree label="Values" roots={roots} source={source} />;
}

function Watches({ stands }: { stands: boolean }) {
  const watches = useLook((s) => s.watches);
  const watched = useLook((s) => s.watched);
  const source = useStopSource();
  const [text, setText] = useState('');
  const roots = useMemo(
    () =>
      watches.map((name): Root => {
        const { value, problem } = watched[name] ?? {};
        return {
          way: watchWay(name),
          value: value ? { ...value, name } : { ref: null, name, value: '' },
          onRemove: () => unwatch(name),
          ...(stands && problem ? { problem: 'not here' } : {}),
        };
      }),
    [watches, watched, stands],
  );
  return (
    <>
      {roots.length > 0 && <ValueTree label="What you keep an eye on" roots={roots} source={source} />}
      <form
        className={css.add}
        onSubmit={(e) => {
          e.preventDefault();
          void watch(text).catch(toastError);
          setText('');
        }}
      >
        <input
          className="code"
          aria-label="Keep an eye on"
          placeholder={watches.length ? 'One more' : 'A name, like tea.steep'}
          spellCheck={false}
          autoComplete="off"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </form>
    </>
  );
}

const ERRORS: Array<{ value: StopOnErrors; label: string }> = [
  { value: 'uncaught', label: 'Uncaught' },
  { value: 'all', label: 'All' },
  { value: 'never', label: 'None' },
];
export function StopAtErrors() {
  const value = useDebug((s) => s.stopOnErrors);
  const change = (when: StopOnErrors) => {
    useDebug.setState({ stopOnErrors: when });
    api.debug.stopOnErrors(when).catch(toastError);
  };
  return <Choice label="Stop at errors" value={value} options={ERRORS} onChange={change} />;
}
function Points() {
  const points = useDebug((s) => s.breakpoints);
  const sorted = useMemo(
    () => [...points].sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line),
    [points],
  );
  const anyOn = points.some((p) => p.on);
  const clearAll = async () => {
    const old = [...points];
    await removeAllPoints();
    toast(`${old.length} breakpoints removed.`, {
      action: {
        label: 'Undo',
        run: () => {
          for (const { path, line, on, when, log, after } of old) {
            void api.debug
              .setBreakpoint({
                path,
                line,
                on,
                ...(when && { when }),
                ...(log && { log }),
                ...(after && { after }),
              })
              .catch(toastError);
          }
        },
      },
    });
  };
  return (
    <Section
      title="Breakpoints"
      count={points.length}
      tools={
        points.length > 1 && (
          <Menu
            align="end"
            items={[
              {
                label: anyOn ? 'Turn all of them off' : 'Turn all of them on',
                run: () => void turnAll(!anyOn),
              },
              { label: 'Remove all of them', run: () => void clearAll() },
            ]}
          >
            <IconButton icon={DotsThree} size="s" label="All breakpoints" />
          </Menu>
        )
      }
    >
      {sorted.length === 0 ? (
        <p className={css.nothing}>Click beside a line number, and the program waits there.</p>
      ) : (
        <ul className={css.points} onKeyDown={walk} aria-label="Breakpoints">
          {sorted.map((point) => (
            <Point key={point.id} point={point} />
          ))}
        </ul>
      )}
      <div className={css.errors}>
        <span>Stop at errors</span>
        <StopAtErrors />
      </div>
    </Section>
  );
}
function Point({ point }: { point: Breakpoint }) {
  const name = useGraph((s) => nameOfSymbol(symbolAt(s.graph, point.path, point.line)));
  const here = useDebugSession()?.paused?.breakpointId === point.id;
  const place = `${baseName(point.path)}:${point.line}`;
  const more = sayBreakpoint({ ...point, on: true });
  return (
    <RightClickMenu items={() => pointMenu(point.path, point.line)}>
      <li className={css.point} data-on={point.on} data-here={here || undefined}>
        <button
          type="button"
          role="switch"
          aria-checked={point.on}
          aria-label={`Stop at ${place}`}
          title={point.on ? 'Turn it off' : 'Turn it on'}
          className={css.shape}
          onClick={() => void changePoint(point, { on: !point.on })}
        >
          <PointIcon shape={shapeOf(point)} on={point.on} />
        </button>
        <button
          type="button"
          data-row=""
          className={css.goTo}
          title={point.path}
          onClick={() => showLine(point.path, point.line)}
          onKeyDown={(e) => {
            if (e.key !== 'Delete' && e.key !== 'Backspace') return;
            e.preventDefault();
            void removePoint(point.id);
          }}
        >
          <span className="code">{name}</span>
          <small>{place}</small>
          {point.hits ? <small title="Times it was reached">{point.hits}×</small> : null}
          {more && <em>{more}</em>}
        </button>
        <IconButton
          icon={X}
          size="s"
          label={`Remove the breakpoint at ${place}`}
          onClick={() => void removePoint(point.id)}
        />
      </li>
    </RightClickMenu>
  );
}
