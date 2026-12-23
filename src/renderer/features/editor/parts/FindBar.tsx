import { ArrowDown, ArrowUp, TextAa, X } from '@phosphor-icons/react';
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { Button, IconButton, keysInWords } from '../../../ui';
import { keysHere, pressedKeys } from '../../../workspace/keys';
import {
  type Count,
  countMatches,
  emptyFind,
  type Find,
  findNext,
  findPrevious,
  isValid,
  replaceAll,
  replaceNext,
  showFirst,
  startFinding,
  stopFinding,
  wantedText,
} from '../view/find';
import { reveal } from '../view/jump';
import type { Session } from '../view/session';
import css from './Editor.module.css';

/** They switch a way of finding on and off while the bar is open. */
const WAY_KEYS = {
  caseSensitive: keysHere('Alt+C'),
  wholeWord: keysHere('Alt+W'),
  regexp: keysHere('Alt+R'),
};
/** The last thing looked for, so the next file starts with it. */
let last: Find = emptyFind;

export function FindBar({ session, replacing }: { session: Session; replacing: boolean }) {
  const { view } = session;
  const barCount = useStore(session.ui, (s) => s.barCount);
  const [find, setFind] = useState<Find>(() => ({
    ...last,
    text: (view && wantedText(view.state, last)) ?? last.text,
  }));
  const [count, setCount] = useState<Count>({ total: 0, at: 0, more: false });
  const input = useRef<HTMLInputElement>(null);
  const other = useRef<HTMLInputElement>(null);
  const from = useRef(view?.state.selection.main.from ?? 0);
  const valid = isValid(find);

  const refresh = () => view && setCount(countMatches(view.state, find));
  // biome-ignore lint/correctness/useExhaustiveDependencies: asking for the bar again starts over with the selection
  useEffect(() => {
    if (!view) return;
    // From inside the bar, what's selected in the file is only the match that shows. Their words stay.
    const inside = input.current?.closest('search')?.contains(document.activeElement);
    const text = inside ? null : wantedText(view.state, find);
    if (text) setFind((f) => ({ ...f, text }));
    if (!inside) from.current = view.state.selection.main.from;
    const field = inside && replacing && find.text ? other.current : input.current;
    field?.focus();
    field?.select();
  }, [barCount]);
  const opening = useRef(find);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new search is the only reason to look again
  useEffect(() => {
    if (!view) return;
    last = find;
    startFinding(view, find);
    // Only opening the bar moves nobody away from where they are.
    if (find !== opening.current) showFirst(view, find, from.current);
    refresh();
  }, [find]);
  // The count follows typing in the file and moving between matches.
  const cursor = useStore(session.ui, (s) => s.cursor);
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    const timer = setTimeout(refresh, 60);
    return () => clearTimeout(timer);
  }, [cursor]);
  useEffect(() => () => void (view && stopFinding(view)), [view]);

  if (!view) return null;
  const go = (forward: boolean) => {
    (forward ? findNext : findPrevious)(view);
    from.current = view.state.selection.main.from;
    refresh();
  };
  const close = () => {
    session.set({ bar: null });
    view.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'F3') {
      e.preventDefault();
      go(!e.shiftKey);
      return;
    }
    const pressed = pressedKeys(e.nativeEvent);
    const key = (Object.keys(WAY_KEYS) as Array<keyof typeof WAY_KEYS>).find((way) =>
      pressed.includes(WAY_KEYS[way]),
    );
    if (!key) return;
    e.preventDefault();
    setFind((f) => ({ ...f, [key]: !f[key] }));
  };
  const way = (key: 'caseSensitive' | 'wholeWord' | 'regexp', mark: ReactNode, label: string) => (
    <button
      type="button"
      className={css.way}
      aria-pressed={find[key]}
      aria-label={label}
      title={`${label} (${keysInWords(WAY_KEYS[key])})`}
      onClick={() => setFind((f) => ({ ...f, [key]: !f[key] }))}
    >
      {mark}
    </button>
  );
  const said = !valid
    ? 'Not a pattern yet'
    : find.text === ''
      ? ''
      : count.total === 0
        ? 'Not found'
        : `${count.at > 0 ? count.at.toLocaleString() : '?'} of ${count.total.toLocaleString()}${count.more ? '+' : ''}`;

  return (
    <search className={css.bar} onKeyDown={onKeyDown}>
      <div className={css.barRow}>
        <div className={css.barField} data-problem={!valid}>
          <input
            ref={input}
            value={find.text}
            placeholder="Find in this file"
            aria-label="Find in this file"
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setFind((f) => ({ ...f, text: e.target.value }))}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              go(!e.shiftKey);
            }}
          />
          {way('caseSensitive', <TextAa size={16} aria-hidden="true" />, 'Match capitals')}
          {way('wholeWord', <span className={css.wholeWord} aria-hidden="true" />, 'Whole words only')}
          {way('regexp', '.*', 'Use a pattern')}
        </div>
        <output className={css.count} data-none={said === 'Not found' || !valid}>
          {said}
        </output>
        <IconButton
          icon={ArrowUp}
          label="Match before this one"
          keys="Shift+Enter"
          size="s"
          onClick={() => go(false)}
        />
        <IconButton icon={ArrowDown} label="Next match" keys="Enter" size="s" onClick={() => go(true)} />
        <Button
          look="quiet"
          data-slim
          className={css.barEnd}
          aria-expanded={replacing}
          onClick={() => session.set({ bar: replacing ? 'find' : 'replace' })}
        >
          Replace
        </Button>
        <IconButton icon={X} label="Close" keys="Esc" size="s" onClick={close} />
      </div>
      {replacing && (
        <div className={css.barRow}>
          <div className={css.barField}>
            <input
              ref={other}
              value={find.replace}
              placeholder="Replace with"
              aria-label="Replace with"
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => setFind((f) => ({ ...f, replace: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                replaceNext(view);
                refresh();
              }}
            />
          </div>
          <Button
            data-slim
            disabled={count.total === 0}
            onClick={() => {
              replaceNext(view);
              refresh();
              if (countMatches(view.state, find).total === 0) input.current?.focus();
            }}
          >
            Replace this one
          </Button>
          <Button
            data-slim
            disabled={count.total === 0}
            onClick={() => {
              replaceAll(view);
              refresh();
              // The button turns itself off when nothing is left, and would take the keyboard with it.
              input.current?.focus();
            }}
          >
            Replace all
          </Button>
        </div>
      )}
    </search>
  );
}

export function LineBar({ session }: { session: Session }) {
  const { view } = session;
  const barCount = useStore(session.ui, (s) => s.barCount);
  const input = useRef<HTMLInputElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  // biome-ignore lint/correctness/useExhaustiveDependencies: asking for the bar again takes the keyboard back
  useEffect(() => input.current?.focus(), [barCount]);
  if (!view) return null;
  const { lines } = view.state.doc;
  const [, line, column] = /^\s*(\d+)(?:\s*[:,]\s*(\d+))?\s*$/.exec(text) ?? [];
  const wanted = line ? Number(line) : null;
  const valid = text === '' || (wanted !== null && wanted >= 1 && wanted <= lines);
  const close = () => {
    session.set({ bar: null });
    view.focus();
  };
  const go = () => {
    if (!valid || wanted === null) return;
    session.set({ bar: null });
    const at = { line: wanted, column: Math.max(0, Number(column ?? 1) - 1) };
    reveal(view, { start: at, end: at }, true);
  };
  return (
    <div ref={bar} className={css.bar}>
      <div className={css.barRow}>
        <div className={css.barField} style={{ flexBasis: 160 }} data-problem={!valid}>
          <input
            ref={input}
            value={text}
            placeholder={`Line, 1 to ${lines.toLocaleString()}`}
            aria-label={`Go to a line, 1 to ${lines}`}
            inputMode="numeric"
            autoComplete="off"
            onChange={(e) => setText(e.target.value)}
            onBlur={(e) => {
              // Anywhere else in the window closes it. Another window doesn't, and neither does its own button.
              if (!document.hasFocus() || bar.current?.contains(e.relatedTarget)) return;
              session.set({ bar: null });
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') go();
              else if (e.key === 'Escape') close();
              else return;
              e.preventDefault();
              e.stopPropagation();
            }}
          />
        </div>
        <span className={css.count} data-none={!valid}>
          {valid ? '' : `This file has ${lines.toLocaleString()} lines`}
        </span>
        <Button data-slim look="primary" disabled={!valid || wanted === null} onClick={go}>
          Go there
        </Button>
        <IconButton icon={X} label="Close" keys="Esc" size="s" className={css.barEnd} onClick={close} />
      </div>
    </div>
  );
}
