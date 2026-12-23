/** What the program says, and what you say to it: questions while it stands still, input while it runs. */
import { ArrowRight, Broom, Copy } from '@phosphor-icons/react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  type KeyboardEvent,
  memo,
  type ReactNode,
  useDeferredValue,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { DebugLine, DebugValue } from '../../../shared';
import { useDebug, useDebugSession } from '../../state/debug';
import { useProject } from '../../state/project';
import { Button, Empty, IconButton, toast, toastError } from '../../ui';
import { useFileList } from '../../workspace/file-list';
import { goTo } from '../../workspace/store';
import { placesIn } from '../terminal/public';
import { choose, isGoing, showLine } from './actions';
import css from './Output.module.css';
import { Sessions } from './Strip';
import { clearSaid, send, useAsked } from './said';
import { useOwnSource, ValueTree } from './Values';
import { sayState, withoutColors } from './words';

const NONE: never[] = [];

export function OutputPanel({ visible }: { visible: boolean }) {
  const session = useDebugSession();
  const id = session?.id ?? '';
  const lines = useDebug((s) => s.lines[id]) ?? NONE;
  const cleared = useAsked((s) => s.cleared[id]) ?? 0;
  // A program that talks a lot is drawn as fast as the screen can keep up, and typing stays quick.
  const late = useDeferredValue(lines);
  const all = useMemo(() => (cleared ? late.filter(({ n }) => n > cleared) : late), [late, cleared]);
  if (!session) {
    return (
      <div className={css.panel}>
        <Empty title="Nothing has run yet" text="What your program says shows up here, line by line.">
          <Button onClick={() => choose()}>Choose what to run</Button>
        </Empty>
      </div>
    );
  }
  const question = all.findLastIndex(({ kind }) => kind === 'asked');
  const answer = all.slice(question + 1).find(({ kind }) => kind === 'answer' || kind === 'problem');
  return (
    <div className={css.panel}>
      <div className={css.bar}>
        {/* While it runs, the strip above the work says how it's doing. */}
        <b>{isGoing(session) ? 'What it says' : sayState(session)}</b>
        <Sessions />
        <span className={css.tools}>
          <IconButton
            icon={Copy}
            size="s"
            label="Copy all of it"
            disabled={all.length === 0}
            onClick={() =>
              void navigator.clipboard
                .writeText(all.map((l) => withoutColors(l.text)).join('\n'))
                .then(() => toast('Copied.'), toastError)
            }
          />
          <IconButton
            icon={Broom}
            size="s"
            label="Clear it"
            disabled={all.length === 0}
            onClick={() => clearSaid(id)}
          />
        </span>
      </div>
      <Lines key={id} lines={all} visible={visible} />
      <p className="visually-hidden" aria-live="polite">
        {question >= 0 && answer ? answer.text : ''}
      </p>
      {isGoing(session) && <Prompt paused={session.state === 'paused'} />}
    </div>
  );
}

function Lines({ lines, visible }: { lines: DebugLine[]; visible: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  /** At the end already, so it goes along with what comes. Scrolling up stays where it is. */
  const atEnd = useRef(true);
  const list = useVirtualizer({
    count: lines.length,
    getScrollElement: () => box.current,
    estimateSize: () => 20,
    overscan: 24,
    getItemKey: (index) => lines[index]?.n ?? index,
  });
  const height = list.getTotalSize();
  // biome-ignore lint/correctness/useExhaustiveDependencies: whenever it got longer, or came into sight
  useLayoutEffect(() => {
    const element = box.current;
    if (element && visible && atEnd.current) element.scrollTop = element.scrollHeight;
  }, [height, visible]);
  return (
    <div
      ref={box}
      className={css.lines}
      role="log"
      aria-live="off"
      aria-label="What the program says"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, and the arrow keys need a way in
      tabIndex={0}
      onScroll={(e) => {
        const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
        atEnd.current = scrollHeight - scrollTop - clientHeight < 24;
      }}
    >
      {lines.length === 0 && <p className={css.nothing}>Nothing so far.</p>}
      <div style={{ position: 'relative', height }}>
        {list.getVirtualItems().map((item) => {
          const line = lines[item.index];
          return (
            line && (
              <div
                key={item.key}
                ref={list.measureElement}
                data-index={item.index}
                className={css.item}
                style={{ transform: `translateY(${item.start}px)` }}
              >
                <Line line={line} />
              </div>
            )
          );
        })}
      </div>
    </div>
  );
}

const Line = memo(function Line({ line }: { line: DebugLine }) {
  const { kind, value, at } = line;
  const text = withoutColors(line.text);
  return (
    <div className={css.line} data-kind={kind}>
      <span className={css.sign} aria-hidden="true">
        {kind === 'asked' ? <ArrowRight size={11} weight="bold" /> : <i />}
      </span>
      {value?.ref ? (
        <Opened sessionId={line.sessionId} value={value} id={`line ${line.n}`} />
      ) : (
        <pre className="code">
          <Words text={text} />
        </pre>
      )}
      {at && (
        <button type="button" className={css.at} title={at.path} onClick={() => showLine(at.path, at.line)}>
          {at.path.split('/').pop()}:{at.line}
        </button>
      )}
    </div>
  );
});
function Opened({ sessionId, value, id }: { sessionId: string; value: DebugValue; id: string }) {
  const source = useOwnSource(sessionId);
  const roots = useMemo(() => [{ way: id, value: { ...value, name: '' } }], [id, value]);
  return <ValueTree label={value.value} roots={roots} source={source} />;
}
/** The words as they are, with places in the project to go to. */
function Words({ text }: { text: string }): ReactNode {
  const root = useProject((s) => s.current?.root ?? null);
  const paths = useFileList((s) => s.paths);
  const places = useMemo(() => {
    if (!/\.\w/.test(text)) return NONE;
    return placesIn(text, root, (path) => paths.includes(path));
  }, [text, root, paths]);
  if (places.length === 0) return text;
  const parts: ReactNode[] = [];
  let from = 0;
  for (const place of places) {
    parts.push(text.slice(from, place.start));
    parts.push(
      <button
        key={place.start}
        type="button"
        className={css.place}
        onClick={() => (place.line ? showLine(place.path, place.line) : goTo({ path: place.path }))}
      >
        {text.slice(place.start, place.end)}
      </button>,
    );
    from = place.end;
  }
  parts.push(text.slice(from));
  return parts;
}

function Prompt({ paused }: { paused: boolean }) {
  const history = useAsked((s) => s.history);
  const [text, setText] = useState('');
  /** How far back in what was typed before. 0 is the line being written now. */
  const back = useRef(0);
  const unfinished = useRef('');
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const by = event.key === 'ArrowUp' ? 1 : event.key === 'ArrowDown' ? -1 : 0;
    if (!by) return;
    event.preventDefault();
    const next = back.current + by;
    if (next < 0 || next > history.length) return;
    if (back.current === 0) unfinished.current = text;
    back.current = next;
    setText(next === 0 ? unfinished.current : (history.at(-next) ?? ''));
  };
  return (
    <form
      className={css.prompt}
      data-paused={paused}
      onSubmit={(e) => {
        e.preventDefault();
        void send(text);
        setText('');
        back.current = 0;
      }}
    >
      <label htmlFor="debug-prompt">{paused ? 'Ask' : 'Type'}</label>
      <input
        id="debug-prompt"
        className="code"
        aria-label={paused ? 'Ask the program' : 'Type something for the program to read'}
        placeholder={
          paused ? 'Any value or line of code, like tea.steep * 2' : 'For a program that waits for something'
        }
        spellCheck={false}
        autoComplete="off"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
      />
    </form>
  );
}
