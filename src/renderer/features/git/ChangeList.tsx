/** The changed files: what goes in the next commit on top, what doesn't yet below. */
import { ArrowSquareOut, CheckSquare, MinusSquare, Trash } from '@phosphor-icons/react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  type KeyboardEvent,
  type MouseEvent,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { GitReady } from '../../../shared';
import { baseName, folderOf } from '../../../shared';
import { type MenuItem, RightClickMenu } from '../../ui';
import { goTo } from '../../workspace/store';
import { kindColor } from '../blueprint/public';
import { fileIcon } from '../files/public';
import { About } from '../notes/public';
import { choose, choosePart, drop, unchoose } from './actions';
import css from './ChangeList.module.css';
import { type ChangeRow, nextRow, toChangeRows } from './change-rows';
import { partsOf } from './pieces';
import { type Reading, useReading } from './readings';
import { keyOf, pathOfKey, type Side, useGitView } from './store';
import { CLASH_WORDS, GitWord, MARK_WORDS, many, toneOf } from './words';

const HEADS = {
  clash: { title: 'Both sides changed these', word: 'conflicts' },
  chosen: { title: 'In this commit', word: 'staged' },
  open: { title: 'Not in it yet', word: 'unstaged' },
} as const;

export function ChangeList({
  git,
  visible,
  onOpen,
}: {
  git: GitReady;
  visible: boolean;
  /** A click or Enter. With Enter the keyboard goes along into the lines. */
  onOpen: (withKeyboard: boolean) => void;
}) {
  const front = useGitView((s) => s.front);
  const picked = useGitView((s) => s.picked);
  const reading = useReading(front?.side ?? 'open', front?.path ?? null);
  const touches = reading?.touches;
  const rows = useMemo(
    () => toChangeRows(git, front && touches ? { ...front, touches } : null),
    [git, front, touches],
  );
  /** The keyboard can stand on a function under the file in front. */
  const [onTouch, setOnTouch] = useState<string | null>(null);
  const frontKey = front ? keyOf(front.side, front.path) : null;
  const active = onTouch && rows.some((r) => r.key === onTouch) ? onTouch : frontKey;
  const at = rows.findIndex((r) => r.key === active);
  const start = useRef<string | null>(null);

  const scroller = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => rows[i]?.height ?? 0,
    getItemKey: (i) => rows[i]?.key ?? i,
    overscan: 12,
    enabled: visible,
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: rows change height when the front does
  useLayoutEffect(() => virtual.measure(), [rows]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the keyboard is somewhere else
  useLayoutEffect(() => {
    if (at >= 0 && visible) virtual.scrollToIndex(at, { align: 'auto' });
  }, [active, visible]);

  const pick = useCallback((side: Side, path: string, more: 'only' | 'also' | 'until', list: ChangeRow[]) => {
    const key = keyOf(side, path);
    setOnTouch(null);
    useGitView.setState((s) => {
      let next = new Set([key]);
      if (more === 'also') {
        next = new Set(s.picked);
        if (!next.delete(key) || next.size === 0) next.add(key);
      } else if (more === 'until') {
        const files = list.filter((r) => r.type === 'file').map((r) => r.key);
        const [a, b] = [files.indexOf(start.current ?? key), files.indexOf(key)].sort((x, y) => x - y);
        next = new Set(files.slice(Math.max(0, a!), b! + 1));
      }
      if (more !== 'until') start.current = key;
      return { front: { path, side }, picked: next, symbol: null };
    });
  }, []);

  /** Ticks or unticks files. A picked row takes the other picked ones along. */
  const toggle = (row: Extract<ChangeRow, { type: 'file' }>) => {
    const keys = picked.has(row.key) ? [...picked] : [row.key];
    const paths = keys
      .map(pathOfKey)
      .filter((k) => k.side === row.side)
      .map((k) => k.path);
    void (row.side === 'open' ? choose(paths) : unchoose(paths));
  };
  const toggleTouch = (row: Extract<ChangeRow, { type: 'touch' }>, from: Reading | undefined) => {
    const change = from?.change;
    if (!change) return;
    if (change.before === null || change.after === null) {
      void (row.side === 'open' ? choose([row.path]) : unchoose([row.path]));
    } else void choosePart(row.path, row.side, partsOf(row.touch, change.pieces));
  };
  const act = (row: ChangeRow | undefined) => {
    if (row?.type === 'file') toggle(row);
    if (row?.type === 'touch') toggleTouch(row, reading);
  };
  const go = (to: number | null, extend: boolean) => {
    const row = to === null ? undefined : rows[to];
    if (row?.type === 'file') pick(row.side, row.file.path, extend ? 'until' : 'only', rows);
    if (row?.type === 'touch') {
      setOnTouch(row.key);
      useGitView.setState((s) => ({ symbol: row.touch.id, asked: s.asked + 1 }));
    }
  };
  const openPicked = () =>
    [...picked]
      .map(pathOfKey)
      .filter((k) => k.side === 'open')
      .map((k) => k.path);
  const onKeyDown = (e: KeyboardEvent) => {
    const files = rows.flatMap((r, i) => (r.type === 'file' ? [i] : []));
    const page = Math.max(1, Math.floor((scroller.current?.clientHeight ?? 400) / 30));
    const far = (step: 1 | -1) => {
      let to = at;
      for (let i = 0; i < page; i++) to = nextRow(rows, to, step) ?? to;
      return to;
    };
    const target = {
      ArrowDown: () => nextRow(rows, at, 1),
      ArrowUp: () => nextRow(rows, at, -1),
      PageDown: () => far(1),
      PageUp: () => far(-1),
      Home: () => files[0] ?? null,
      End: () => files.at(-1) ?? null,
    }[e.key];
    if (target) {
      e.preventDefault();
      go(target(), e.shiftKey);
    } else if (e.key === ' ') {
      e.preventDefault();
      act(rows[at]);
    } else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      onOpen(true);
    } else if (e.key === 'Delete' || (e.key === 'Backspace' && e.metaKey)) {
      e.preventDefault();
      void drop(openPicked());
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      // The group the keyboard is in. Pressed again, everything.
      const side = front?.side;
      const own = rows.filter((r) => r.type === 'file' && r.side === side).map((r) => r.key);
      const all = own.every((key) => picked.has(key)) ? files.map((i) => rows[i]!.key) : own;
      useGitView.setState({ picked: new Set(all) });
    }
  };
  const menu = (): MenuItem[] => {
    const keys = [...picked].map(pathOfKey);
    const open = keys.filter((k) => k.side === 'open').map((k) => k.path);
    const chosen = keys.filter((k) => k.side === 'chosen').map((k) => k.path);
    const [first] = keys;
    return [
      ...(open.length > 0
        ? [
            {
              label: `Add ${many(open.length, 'file')} to the commit`,
              icon: CheckSquare,
              run: () => void choose(open),
            },
          ]
        : []),
      ...(chosen.length > 0
        ? [
            {
              label: `Take ${many(chosen.length, 'file')} out of it`,
              icon: MinusSquare,
              run: () => void unchoose(chosen),
            },
          ]
        : []),
      ...(keys.length === 1 && first
        ? [{ label: 'Open the file', icon: ArrowSquareOut, run: () => goTo({ path: first.path }) }]
        : []),
      ...(open.length > 0
        ? [
            'divider' as const,
            { label: 'Throw the changes away', icon: Trash, danger: true, run: () => void drop(open) },
          ]
        : []),
    ];
  };
  const onClick = (e: MouseEvent, row: ChangeRow) => {
    if ((e.target as Element).closest('[data-tick]')) return act(row);
    if (row.type === 'file') {
      pick(row.side, row.file.path, e.shiftKey ? 'until' : e.ctrlKey || e.metaKey ? 'also' : 'only', rows);
    }
    if (row.type === 'touch') go(rows.indexOf(row), false);
    onOpen(false);
  };

  return (
    <RightClickMenu items={menu}>
      <div
        ref={scroller}
        className={css.scroller}
        role="listbox"
        aria-multiselectable="true"
        aria-label="Changed files"
        tabIndex={0}
        aria-activedescendant={at >= 0 ? `change-${at}` : undefined}
        onKeyDown={onKeyDown}
        data-changes=""
      >
        <div className={css.page} style={{ height: virtual.getTotalSize() }}>
          {virtual.getVirtualItems().map((item) => {
            const row = rows[item.index];
            if (!row) return null;
            return (
              <div
                key={item.key}
                className={css.place}
                style={{ height: row.height, transform: `translateY(${item.start}px)` }}
              >
                {row.type === 'head' ? (
                  <Head row={row} />
                ) : row.type === 'none' ? (
                  <p className={css.none}>{row.text}</p>
                ) : (
                  // biome-ignore lint/a11y/useKeyWithClickEvents: the list itself takes the keys
                  <div
                    id={`change-${item.index}`}
                    className={css.row}
                    role="option"
                    tabIndex={-1}
                    data-type={row.type}
                    data-active={row.key === active}
                    aria-selected={row.type === 'file' ? picked.has(row.key) : row.key === active}
                    aria-checked={row.side === 'chosen'}
                    aria-label={spoken(row)}
                    onClick={(e) => onClick(e, row)}
                    onContextMenu={() => {
                      if (row.type === 'file' && !picked.has(row.key))
                        pick(row.side, row.file.path, 'only', rows);
                    }}
                  >
                    {row.type === 'file' ? <FileCells row={row} /> : <TouchCells row={row} />}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </RightClickMenu>
  );
}

function Tick({ on, partly }: { on: boolean; partly?: boolean }) {
  return (
    <span className={css.tick} data-tick="" data-on={on} data-partly={partly || undefined} aria-hidden="true">
      <svg width="13" height="13" viewBox="0 0 13 13" aria-hidden="true">
        <path d={partly ? 'M3.5 6.5h6' : 'M3 6.8 5.4 9.2 10 4'} />
      </svg>
    </span>
  );
}
/** The keyboard does the same with "everything" and the space bar, so this is only for the pointer. */
function Head({ row }: { row: Extract<ChangeRow, { type: 'head' }> }) {
  const { title, word } = HEADS[row.group];
  const { group, files } = row;
  const paths = files.map((f) => f.path);
  return (
    <div className={css.head} data-group={group} aria-hidden="true">
      <span>{title}</span>
      <GitWord>{word}</GitWord>
      <i>{files.length > 0 && files.length.toLocaleString()}</i>
      {group !== 'clash' && files.length > 0 && (
        // biome-ignore lint/a11y/noStaticElementInteractions: see above
        // biome-ignore lint/a11y/useKeyWithClickEvents: see above
        <span className={css.all} onClick={() => void (group === 'open' ? choose(paths) : unchoose(paths))}>
          {group === 'open' ? 'Add all' : 'Take all out'}
        </span>
      )}
    </div>
  );
}
function FileCells({ row: { side, file } }: { row: Extract<ChangeRow, { type: 'file' }> }) {
  const Glyph = fileIcon(file.path);
  const mark = side === 'chosen' ? file.chosen : file.open;
  const word = file.clash ? '' : mark ? MARK_WORDS[mark] : '';
  return (
    <>
      {file.clash ? (
        <span className={css.clash} aria-hidden="true">
          !
        </span>
      ) : (
        <Tick on={side === 'chosen'} partly={side === 'chosen' && file.open !== null} />
      )}
      <About target={{ path: file.path }} side="right" patient>
        <span className={css.file} data-mark={toneOf(mark)}>
          <Glyph size={15} aria-hidden="true" />
          <span className={css.name}>
            {baseName(file.path)}
            <small>{folderOf(file.path)}</small>
          </span>
        </span>
      </About>
      {word && (
        <span className={css.word} data-mark={toneOf(mark)}>
          {word}
        </span>
      )}
      {/* The numbers are for the whole file, so they'd be wrong on both halves. */}
      {file.clash ? null : file.chosen && file.open ? (
        <span className={css.word}>part of it</span>
      ) : (
        <span className={css.counts}>
          {file.plus ? <ins>+{file.plus}</ins> : null}
          {file.minus ? <del>−{file.minus}</del> : null}
        </span>
      )}
    </>
  );
}
function TouchCells({ row: { side, touch } }: { row: Extract<ChangeRow, { type: 'touch' }> }) {
  return (
    <>
      <span className={css.branch} aria-hidden="true" />
      <Tick on={side === 'chosen'} />
      <span className={css.tile} style={{ background: kindColor(touch.kind) }} aria-hidden="true" />
      <span className={`code ${css.touch}`} data-gone={touch.change === 'removed'}>
        {touch.name}
      </span>
      {touch.change !== 'changed' && (
        <span className={css.word} data-mark={touch.change}>
          {touch.change === 'added' ? 'new' : 'gone'}
        </span>
      )}
    </>
  );
}
function spoken(row: Extract<ChangeRow, { type: 'file' | 'touch' }>): string {
  const where = row.side === 'chosen' ? 'in this commit' : 'not in it yet';
  if (row.type === 'touch') return `${row.touch.name}, function, ${row.touch.change}, ${where}`;
  const { file, side } = row;
  const mark = side === 'chosen' ? file.chosen : file.open;
  return [
    baseName(file.path),
    folderOf(file.path) && `in ${folderOf(file.path)}`,
    file.clash ? CLASH_WORDS[file.clash] : (mark && MARK_WORDS[mark]) || 'changed',
    file.chosen && file.open && 'part of it',
    !(file.chosen && file.open) &&
      file.plus !== undefined &&
      `${file.plus} lines added, ${file.minus ?? 0} removed`,
    !file.clash && where,
  ]
    .filter(Boolean)
    .join(', ');
}
