/** Search in files: a view of its own, live while typing. */
import { CaretRight, MagnifyingGlass, TextAa, X } from '@phosphor-icons/react';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef } from 'react';
import { Button, cx, Empty, IconButton, Tooltip, Working } from '../../ui';
import { withCtrl } from '../../workspace/keys';
import { registerView, type ViewProps } from '../../workspace/registry';
import { About } from '../notes/public';
import { fileKind, iconForKind } from './icons';
import css from './Search.module.css';
import {
  amount,
  ask,
  countOf,
  jumpTo,
  keepFresh,
  leaveOut,
  MOST_HITS,
  piecesOf,
  type ResultRow,
  replaceAll,
  resultRows,
  searchNow,
  toggleFile,
  useSearch,
} from './searchState';

interface SearchParams {
  text?: string;
  /** A folder or pattern to look in. */
  include?: string;
}
const ROW = 26;

function Search({ params, visible }: ViewProps<SearchParams | undefined>) {
  const state = useSearch();
  const { hits, closed, leftOut, focus, asked, text, replacement } = state;
  const rows = useMemo(() => resultRows({ hits, closed, leftOut }), [hits, closed, leftOut]);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => (visible ? keepFresh() : undefined), [visible]);
  useEffect(() => {
    if (params?.text === undefined && params?.include === undefined) return;
    ask({
      ...(params.text === undefined ? {} : { text: params.text }),
      ...(params.include === undefined ? {} : { include: params.include }),
    });
  }, [params]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `asked` goes up to ask for the keyboard again
  useEffect(() => {
    if (!visible) return;
    field.current?.focus();
    field.current?.select();
  }, [visible, asked]);

  const at = rows.findIndex((row) => row.key === focus);
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => list.current,
    estimateSize: () => ROW,
    overscan: 14,
    getItemKey: (i) => rows[i]?.key ?? i,
    rangeExtractor: (range) => {
      const seen = defaultRangeExtractor(range);
      return at === -1 || seen.includes(at) ? seen : [...seen, at].sort((a, b) => a - b);
    },
  });
  useEffect(() => {
    if (at !== -1) virtual.scrollToIndex(at);
  }, [at, virtual]);

  const go = (to: number) => {
    const row = rows[Math.max(0, Math.min(rows.length - 1, to))];
    if (row) useSearch.setState({ focus: row.key });
  };
  const onListKey = (event: KeyboardEvent) => {
    const row = rows[at];
    const page = Math.floor((list.current?.clientHeight ?? 0) / ROW) - 1;
    const moves: Record<string, () => void> = {
      ArrowDown: () => go(at + 1),
      ArrowUp: () => (at <= 0 ? field.current?.focus() : go(at - 1)),
      PageDown: () => go(at + page),
      PageUp: () => go(at - page),
      Home: () => go(0),
      End: () => go(rows.length - 1),
      Escape: () => field.current?.focus(),
      Enter: () => row && jumpTo(row, withCtrl(event) ? 'beside' : 'stay'),
      Delete: () => {
        if (!row) return;
        leaveOut(row.key);
        go(at + 1 < rows.length ? at + 1 : at - 1);
      },
      ArrowRight: () => {
        if (row?.kind === 'file' && !row.open) toggleFile(row.path);
        else go(at + 1);
      },
      ArrowLeft: () => {
        if (row?.kind === 'file' && row.open) toggleFile(row.path);
        else if (row?.kind === 'line') go(rows.findIndex((r) => r.key === row.path));
      },
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    move();
  };
  const count = countOf(rows);
  const isReplacing = replacement !== null;

  return (
    <section className={css.search} aria-label="Search in files">
      <form
        className={css.form}
        onSubmit={(event) => {
          event.preventDefault();
          void searchNow();
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' || rows.length === 0) return;
          event.preventDefault();
          if (at === -1) go(0);
          list.current?.focus();
        }}
      >
        <div className={css.fields}>
          <div className={css.box} data-problem={state.problem !== null}>
            <MagnifyingGlass size={16} aria-hidden="true" />
            <input
              ref={field}
              aria-label="Search for"
              aria-invalid={state.problem !== null}
              placeholder="Search every file"
              value={text}
              className={cx(state.regex && 'code')}
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => ask({ text: event.target.value })}
            />
            <Option
              label="Capital letters matter"
              on={state.caseSensitive}
              set={(caseSensitive) => ask({ caseSensitive })}
            >
              <TextAa size={16} aria-hidden="true" />
            </Option>
            <Option label="Whole words only" on={state.wholeWord} set={(wholeWord) => ask({ wholeWord })}>
              <span className={css.word} aria-hidden="true" />
            </Option>
            <Option
              label="Use a pattern (regular expression)"
              on={state.regex}
              set={(regex) => ask({ regex })}
            >
              <span className="code" aria-hidden="true">
                .*
              </span>
            </Option>
          </div>
          {isReplacing && (
            <div className={css.box}>
              <input
                aria-label="Replace with"
                placeholder={state.regex ? 'Replace with, for example $1' : 'Replace with'}
                value={replacement}
                className={cx(state.regex && 'code')}
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => ask({ replacement: event.target.value })}
              />
            </div>
          )}
          <div className={css.places}>
            <label>
              <span>Look in</span>
              <input
                value={state.include}
                placeholder="everything, or src, *.ts"
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => ask({ include: event.target.value })}
              />
            </label>
            <label>
              <span>Leave out</span>
              <input
                value={state.exclude}
                placeholder="nothing, or *.test.ts"
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => ask({ exclude: event.target.value })}
              />
            </label>
          </div>
        </div>
      </form>
      <div className={css.bar}>
        <p className={css.summary} role="status">
          {state.busy && !state.answered ? (
            <Working kind="read" label="Looking through the files" />
          ) : state.problem ? (
            <span className={css.wrong}>{state.problem}</span>
          ) : count.matches > 0 ? (
            <>
              <strong>{amount(count.matches, 'match', 'matches')}</strong> in{' '}
              {amount(count.files, 'file', 'files')}
              {state.more && `. There are more than ${MOST_HITS.toLocaleString()}, so narrow it down.`}
            </>
          ) : null}
        </p>
        {isReplacing ? (
          <>
            <Button look="quiet" onClick={() => ask({ replacement: null })}>
              Only search
            </Button>
            <Button
              look="primary"
              disabled={count.matches === 0 || state.replacing || state.busy}
              onClick={() => void replaceAll()}
            >
              {count.matches === 0
                ? 'Replace'
                : `Replace ${amount(count.matches, 'match', 'matches')} in ${amount(count.files, 'file', 'files')}`}
            </Button>
          </>
        ) : (
          <Button look="quiet" onClick={() => ask({ replacement: '' })}>
            Replace
          </Button>
        )}
      </div>
      {rows.length === 0 ? (
        <NoRows />
      ) : (
        <div
          ref={list}
          role="tree"
          aria-label="Matches"
          aria-activedescendant={at === -1 ? undefined : resultId(at)}
          tabIndex={0}
          className={css.results}
          onKeyDown={onListKey}
          onFocus={(event) => {
            // Arriving with the keyboard starts at the top. A click says itself where it wants to be.
            if (at === -1 && event.currentTarget.matches(':focus-visible')) go(0);
          }}
        >
          <div className={css.sizer} style={{ height: virtual.getTotalSize() }}>
            {virtual.getVirtualItems().map(({ index, key, start }) => {
              const row = rows[index];
              return row && <Result key={key} row={row} index={index} top={start} active={index === at} />;
            })}
          </div>
        </div>
      )}
    </section>
  );
}
const resultId = (index: number) => `search-result-${index}`;

function Option({
  label,
  on,
  set,
  children,
}: {
  label: string;
  on: boolean;
  set: (on: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Tooltip text={label}>
      <button
        type="button"
        className={css.option}
        aria-label={label}
        aria-pressed={on}
        onClick={() => set(!on)}
      >
        {children}
      </button>
    </Tooltip>
  );
}

function Result({
  row,
  index,
  top,
  active,
}: {
  row: ResultRow;
  index: number;
  top: number;
  active: boolean;
}) {
  const Icon = iconForKind(fileKind(row.path));
  const isFile = row.kind === 'file';
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the list around it handles the keys
    // biome-ignore lint/a11y/useFocusableInteractive: the list keeps the focus and points here
    <div
      role="treeitem"
      id={resultId(index)}
      aria-level={isFile ? 1 : 2}
      aria-selected={active}
      aria-expanded={isFile ? row.open : undefined}
      className={css.row}
      data-kind={row.kind}
      data-active={active}
      style={{ transform: `translateY(${top}px)` }}
      onClick={(event) => {
        if (isFile) {
          useSearch.setState({ focus: row.key });
          toggleFile(row.path);
        } else jumpTo(row, withCtrl(event) ? 'beside' : 'glance');
      }}
      onDoubleClick={() => jumpTo(row, 'stay')}
      onMouseDown={(event) => event.button === 1 && event.preventDefault()}
      onAuxClick={(event) => event.button === 1 && jumpTo(row, 'beside')}
    >
      {isFile ? (
        <>
          <CaretRight size={11} weight="bold" className={css.caret} data-open={row.open} aria-hidden="true" />
          <Icon size={15} aria-hidden="true" />
          <About target={{ path: row.path }} side="right">
            <span className={css.name}>{row.name}</span>
          </About>
          <span className={css.folder}>{row.folder}</span>
          <span className={css.count}>{row.count}</span>
        </>
      ) : (
        <>
          <span className={css.number}>{row.line}</span>
          <code className={css.code}>
            {piecesOf(row.hits).map((piece, i) =>
              piece.hit ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: pieces of one line never move
                <span key={i}>
                  {piece.becomes === undefined ? (
                    <mark>{piece.text}</mark>
                  ) : (
                    <>
                      <del>{piece.text}</del>
                      {piece.becomes !== '' && <ins>{piece.becomes}</ins>}
                    </>
                  )}
                </span>
              ) : (
                piece.text
              ),
            )}
          </code>
        </>
      )}
      <IconButton
        icon={X}
        size="s"
        tabIndex={-1}
        className={css.leave}
        label={isFile ? 'Leave this file out' : 'Leave this line out'}
        onClick={(event) => {
          event.stopPropagation();
          leaveOut(row.key);
        }}
      />
    </div>
  );
}

function NoRows() {
  const { text, answered, problem, include, exclude, caseSensitive, wholeWord, hits } = useSearch();
  if (text === '') {
    return (
      <Empty
        title="Find words in every file"
        text="Results come in while you type. Files that .gitignore leaves out aren't searched."
      />
    );
  }
  if (!answered || problem) return <div className={css.results} />;
  if (hits.length > 0) {
    return (
      <Empty title="You left out every match">
        <Button onClick={() => ask({})}>Show them again</Button>
      </Empty>
    );
  }
  const narrowed = include !== '' || exclude !== '';
  const strict = caseSensitive || wholeWord;
  return (
    <Empty
      title={`Nothing matches "${text.length > 40 ? `${text.slice(0, 40)}…` : text}"`}
      text={
        narrowed
          ? 'Only some files were searched.'
          : strict
            ? 'Capitals or whole words may be keeping something out.'
            : undefined
      }
    >
      {narrowed && <Button onClick={() => ask({ include: '', exclude: '' })}>Search every file</Button>}
      {strict && (
        <Button onClick={() => ask({ caseSensitive: false, wholeWord: false })}>Be less strict</Button>
      )}
    </Empty>
  );
}

registerView<SearchParams | undefined>({
  type: 'search',
  icon: MagnifyingGlass,
  title: () => 'Search',
  key: () => 'files',
  component: Search,
  tile: { order: 4, params: {}, label: 'Search in files' },
});
