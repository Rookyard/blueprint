/**
 * One box to go anywhere. It opens out of the field in the title bar.
 * Files and functions together, `>` for commands, `@` for this file, `:` for a line.
 */
import { ArrowElbowDownLeft, MagnifyingGlass } from '@phosphor-icons/react';
import { Dialog } from 'radix-ui';
import {
  type KeyboardEvent,
  type ReactNode,
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ProjectGraph, ProjectPath, SymbolKind, SymbolNode } from '../../shared';
import { usePhase } from '../app/phase';
import { fileIcon } from '../features/files/public';
import { useGraph } from '../state/graph';
import { settingsNow } from '../state/settings';
import { cx, Keys } from '../ui';
import { useCommandBox } from './box-state';
import css from './CommandBox.module.css';
import { useFileList } from './file-list';
import { focusFront } from './focus';
import { availableCommands, keysOf, runCommand, worksAtHome } from './keys';
import type { Command } from './registry';
import {
  type Found,
  fileRow,
  type Index,
  indexOf,
  type Marked,
  readQuery,
  searchCommands,
  searchSymbols,
} from './search';
import { activeTab, goTo, pathOfTab, useWorkspace } from './store';

interface Row {
  id: string;
  /** A line of text above the first row of a group. */
  heading?: string;
  /** Files and functions have one. Commands don't, so the list stays even. */
  icon?: ReactNode;
  name: Marked;
  detail?: Marked;
  /** Quiet words at the end. */
  end?: string;
  keys?: string | null;
  indent?: boolean;
  /** `go` moves the keyboard to where it leads, `act` leaves it where it was. */
  does: 'go' | 'act';
  run: (beside: boolean) => void;
}
interface Answer {
  rows: Row[];
  /** Said when there are no rows. */
  nothing: string;
  hint?: string;
  /** The project was only just opened, so an empty list doesn't mean that there's nothing. */
  isEarly?: boolean;
}

export function CommandBox() {
  const { open, asked, hide } = useCommandBox();
  const after = useRef<Row | null>(null);
  const beside = useRef(false);
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && hide()}>
      <Dialog.Portal>
        <Dialog.Overlay className={css.around} />
        <Dialog.Content
          className={css.box}
          data-command-box
          aria-describedby={undefined}
          // The field takes the keyboard itself, with the cursor at the end.
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => {
            const row = after.current;
            after.current = null;
            e.preventDefault();
            const { before } = useCommandBox.getState();
            if (row?.does !== 'go' && before instanceof HTMLElement) before.focus({ preventScroll: true });
            // The box is gone by now, so whatever the row does can take the keyboard.
            if (!row) return;
            row.run(beside.current);
            if (row.does === 'go') focusFront();
          }}
        >
          <Dialog.Title className="visually-hidden">Go anywhere</Dialog.Title>
          <Inside
            key={asked}
            onPick={(row, side) => {
              after.current = row;
              beside.current = side;
              hide();
            }}
          />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
function Inside({ onPick }: { onPick: (row: Row, beside: boolean) => void }) {
  const [query, setQuery] = useState(() => useCommandBox.getState().text);
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  /** The pointer only counts once it moves, or a box opening under it would steal the choice. */
  const pointed = useRef(false);
  const id = useId();
  const inProject = usePhase((s) => s.phase === 'workspace');
  // On the home screen there are no files yet, so everything typed looks for a command.
  const wanted = inProject || query.startsWith('>') ? query : `>${query}`;
  const later = useDeferredValue(wanted);
  const { rows, nothing, hint, isEarly } = useAnswer(later);
  /** Enter came before the answer did. The rows are still those of fewer letters, so it waits for its own. */
  const [early, setEarly] = useState<{ beside: boolean } | null>(null);
  useEffect(() => {
    if (!early || later !== wanted || isEarly) return;
    setEarly(null);
    if (rows[0]) onPick(rows[0], early.beside);
  }, [early, later, wanted, rows, isEarly, onPick]);
  const chosen = Math.min(at, rows.length - 1);

  useLayoutEffect(() => {
    const field = input.current;
    field?.focus();
    field?.setSelectionRange(field.value.length, field.value.length);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new question starts at the first answer
  useLayoutEffect(() => {
    setAt(0);
    pointed.current = false;
    list.current?.scrollTo(0, 0);
  }, [later]);
  useEffect(() => {
    const row = list.current?.querySelector('[aria-selected="true"]');
    if (chosen === 0) list.current?.scrollTo(0, 0);
    else if (!pointed.current) row?.scrollIntoView({ block: 'nearest' });
  }, [chosen]);

  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 9, PageUp: -9 }[e.key];
    if (step !== undefined && rows.length > 0) {
      e.preventDefault();
      pointed.current = false;
      const next = chosen + step;
      const last = rows.length - 1;
      // Arrows go around at the ends. Pages stop there.
      setAt(Math.abs(step) === 1 ? (next + rows.length) % rows.length : Math.max(0, Math.min(last, next)));
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      const beside = e.ctrlKey || e.metaKey;
      if (later !== wanted || isEarly) return setEarly({ beside });
      const row = rows[chosen];
      if (row) onPick(row, beside);
    }
  };
  return (
    <>
      <div className={css.field}>
        <MagnifyingGlass size={15} aria-hidden="true" />
        <input
          ref={input}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setEarly(null);
          }}
          onKeyDown={onKeyDown}
          placeholder={inProject ? 'Go to a file or function' : 'Run a command'}
          aria-label={inProject ? 'Go to a file or function' : 'Run a command'}
          role="combobox"
          aria-expanded={rows.length > 0}
          aria-controls={`${id}-list`}
          aria-activedescendant={rows[chosen] ? `${id}-${chosen}` : undefined}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
          maxLength={300}
        />
      </div>
      <div
        ref={list}
        className={css.rows}
        role="listbox"
        id={`${id}-list`}
        aria-label="Answers"
        hidden={rows.length === 0}
      >
        {rows.map((row, index) => (
          <RowLine
            key={row.id}
            row={row}
            id={`${id}-${index}`}
            on={index === chosen}
            onPoint={() => {
              pointed.current = true;
              if (index !== chosen) setAt(index);
            }}
            onPick={(side) => onPick(row, side)}
          />
        ))}
      </div>
      {rows.length === 0 && (
        <div className={css.nothing} role="status">
          <p>{nothing}</p>
          {hint && <small>{hint}</small>}
        </div>
      )}
      <Footer
        inProject={inProject}
        does={rows[chosen]?.does}
        onMode={(mark) => {
          setQuery(mark);
          input.current?.focus();
        }}
      />
    </>
  );
}

function RowLine({
  row,
  id,
  on,
  onPoint,
  onPick,
}: {
  row: Row;
  id: string;
  on: boolean;
  onPoint: () => void;
  onPick: (beside: boolean) => void;
}) {
  return (
    <>
      {row.heading && (
        <div className={css.heading} role="presentation">
          {row.heading}
        </div>
      )}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/useFocusableInteractive: the field keeps the keyboard and says which row is chosen */}
      <div
        id={id}
        role="option"
        aria-selected={on}
        className={cx(css.row, row.indent && css.indent)}
        onPointerMove={onPoint}
        onClick={(e) => onPick(e.ctrlKey || e.metaKey)}
      >
        {row.icon}
        <span className={css.name}>
          <Marks {...row.name} />
        </span>
        {row.detail && (
          <span className={css.detail}>
            <Marks {...row.detail} />
          </span>
        )}
        {row.end && <span className={css.end}>{row.end}</span>}
        {row.keys && <Keys keys={row.keys} />}
      </div>
    </>
  );
}
/** The letters that matched, a little stronger. */
function Marks({ text, hits }: Marked) {
  if (hits.length === 0) return text;
  const wanted = new Set(hits);
  const parts: ReactNode[] = [];
  let from = 0;
  while (from < text.length) {
    const marked = wanted.has(from);
    let to = from + 1;
    while (to < text.length && wanted.has(to) === marked) to++;
    const part = text.slice(from, to);
    parts.push(marked ? <mark key={from}>{part}</mark> : part);
    from = to;
  }
  return parts;
}

function Footer({
  inProject,
  does,
  onMode,
}: {
  inProject: boolean;
  /** What Enter does with the chosen row. Nothing is chosen when nothing was found. */
  does: Row['does'] | undefined;
  onMode: (mark: string) => void;
}) {
  const progress = useGraph((s) => (s.graph.status === 'reading' ? s.graph.progress : undefined));
  return (
    <div className={css.footer}>
      {inProject &&
        (
          [
            ['>', 'commands'],
            ['@', 'this file'],
            [':', 'line'],
          ] as const
        ).map(([mark, text]) => (
          <button key={mark} type="button" tabIndex={-1} onClick={() => onMode(mark)}>
            <kbd>{mark}</kbd> {text}
          </button>
        ))}
      <span className={css.fill} />
      {progress && progress.total > 0 ? (
        <span>Still reading the project, {Math.round((progress.done / progress.total) * 100)}%</span>
      ) : (
        <>
          {does === 'go' && inProject && (
            <span className={css.tip}>
              <Keys keys="Ctrl+Enter" /> side by side
            </span>
          )}
          {does && (
            <span className={css.tip}>
              <ArrowElbowDownLeft size={13} aria-hidden="true" /> {does === 'go' ? 'go' : 'run'}
            </span>
          )}
        </>
      )}
    </div>
  );
}

/* ---- What to show ---- */

const BOX_COLORS: Record<SymbolKind, string> = {
  function: 'var(--box-function)',
  method: 'var(--box-function)',
  component: 'var(--box-component)',
  hook: 'var(--box-hook)',
  class: 'var(--box-class)',
  type: 'var(--box-value)',
  value: 'var(--box-value)',
  style: 'var(--box-value)',
  file: 'var(--box-file)',
};
const boxIcon = (kind: SymbolKind) => (
  <span className={css.symbol} aria-hidden="true">
    <i style={{ background: BOX_COLORS[kind] }} />
  </span>
);
const pathIcon = (path: ProjectPath) => {
  const Glyph = fileIcon(path);
  return <Glyph size={16} aria-hidden="true" />;
};

/** Kept between openings, and made again only when the project changed. */
let index: { paths: ProjectPath[]; symbols: ProjectGraph['symbols']; made: Index } | null = null;
function useIndex(symbols: ProjectGraph['symbols']): Index {
  const paths = useFileList((s) => s.paths);
  const made = useMemo(() => {
    if (index?.paths !== paths || index.symbols !== symbols) {
      index = { paths, symbols, made: indexOf(paths, Object.values(symbols)) };
    }
    return index.made;
  }, [paths, symbols]);
  // The first search in a big project is the slow one, so it runs before the first letter.
  useEffect(() => {
    const timer = setTimeout(() => made.search('e', []), 40);
    return () => clearTimeout(timer);
  }, [made]);
  return made;
}

function foundRow(found: Found, line: number | null, heading?: string): Row {
  if (found.kind === 'symbol') {
    return {
      id: found.id,
      heading,
      icon: boxIcon(found.type),
      name: found.name,
      detail: found.folder,
      end: found.type,
      does: 'go',
      run: (beside) => goTo({ symbolId: found.symbolId }, { beside }),
    };
  }
  const range = line ? { start: { line, column: 0 }, end: { line, column: 0 } } : undefined;
  return {
    id: found.id,
    heading,
    icon: pathIcon(found.path),
    name: found.name,
    detail: found.folder,
    end: line ? `line ${line}` : undefined,
    does: 'go',
    run: (beside) => goTo({ path: found.path, range }, { beside }),
  };
}

function useAnswer(query: string): Answer {
  // While the box is open the list stands still, even when agents are busy.
  const [symbols, setSymbols] = useState(() => useGraph.getState().graph.symbols);
  const answer = useAnswerFrom(useIndex(symbols), query);
  // With nothing in it, there's nothing to hold still: a function that was just written still turns up.
  const latest = useGraph((s) => (answer.rows.length === 0 ? s.graph.symbols : symbols));
  useEffect(() => setSymbols(latest), [latest]);
  return answer;
}
function useAnswerFrom(index: Index, query: string): Answer {
  const paths = useFileList((s) => s.paths);
  const ready = useFileList((s) => s.ready);
  return useMemo(() => {
    const asked = readQuery(query);
    if (asked.mode === 'command') return commandRows(asked.text);
    if (asked.mode === 'inFile') return symbolRows(asked.text);
    if (asked.mode === 'line') return lineRow(asked.line, asked.column);

    const s = useWorkspace.getState();
    const here = pathOfTab(activeTab(s));
    if (!asked.text) {
      const known = new Set(paths);
      // The file you're in is the one place you don't need to go to.
      const recent = s.recentFiles.filter((path) => path !== here && known.has(path)).slice(0, 12);
      const rest = paths.filter((path) => path !== here && !recent.includes(path)).slice(0, 40);
      return {
        rows: [
          ...recent.map((path, i) => foundRow(fileRow(path), null, i === 0 ? 'Opened lately' : undefined)),
          ...rest.map((path, i) => foundRow(fileRow(path), null, i === 0 ? 'All files' : undefined)),
        ],
        nothing: ready ? 'There are no files in this project yet.' : 'Looking through the project…',
      };
    }
    const rows = index.search(asked.text, s.recentFiles).map((found) => foundRow(found, asked.line));
    if (rows.length === 0 && !ready) return { rows, nothing: 'Looking through the project…', isEarly: true };
    return {
      rows,
      nothing: `Nothing here is called "${asked.text}".`,
      hint: "Files the project ignores or hides aren't listed.",
    };
  }, [query, index, paths, ready]);
}

const LATELY = 'commands:lately';
function latelyRun(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(LATELY) ?? '[]');
    return Array.isArray(list) ? list.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}
function noteRun(id: string) {
  try {
    localStorage.setItem(LATELY, JSON.stringify([id, ...latelyRun().filter((i) => i !== id)].slice(0, 6)));
  } catch {
    // Only a convenience.
  }
}
const ORDER = [
  'Go',
  'File',
  'Edit',
  'Selection',
  'Code',
  'Tabs',
  'View',
  'Blueprint',
  'Agents',
  'Notes',
  'Timeline',
  'Terminal',
  'Project',
  'Theme',
  'App',
  'Help',
];
/** With no project open, projects and looks come first. */
const HOME_ORDER = ['Project', 'Theme', 'App', 'View', 'Help'];
const rankIn = (order: string[], group: string) =>
  order.includes(group) ? order.indexOf(group) : order.length - 2.5;
function listedCommands(): Command[] {
  const inProject = usePhase.getState().phase === 'workspace';
  const rank = (group: string) => rankIn(inProject ? ORDER : HOME_ORDER, group);
  return availableCommands()
    .filter((c) => c.id !== 'go.command' && (inProject || worksAtHome(c)))
    .sort(
      (a, b) =>
        rank(a.group) - rank(b.group) ||
        a.group.localeCompare(b.group) ||
        // Getting around the whole project before getting around one file.
        Number(b.id.startsWith('go.')) - Number(a.id.startsWith('go.')),
    );
}
function commandRows(text: string): Answer {
  const commands = listedCommands();
  const lately = latelyRun();
  const own = settingsNow().keys;
  const toRow = (command: Command, name: Marked, end?: string, heading?: string): Row => {
    return {
      id: command.id,
      heading,
      name,
      end,
      keys: keysOf(command, own),
      does: 'act',
      run: () => {
        noteRun(command.id);
        void runCommand(command);
      },
    };
  };
  if (text) {
    return {
      rows: searchCommands(text, commands, lately).map((f) => toRow(f.command, f.title, f.command.group)),
      nothing: `No command matches "${text}".`,
    };
  }
  const first = lately.flatMap((id) => commands.find((c) => c.id === id) ?? []).slice(0, 4);
  const rest = commands.filter((c) => !first.includes(c));
  return {
    rows: [
      ...first.map((c, i) =>
        toRow(c, { text: c.title, hits: [] }, undefined, i === 0 ? 'Used lately' : undefined),
      ),
      ...rest.map((c, i) =>
        toRow(
          c,
          { text: c.title, hits: [] },
          undefined,
          c.group !== rest[i - 1]?.group ? c.group : undefined,
        ),
      ),
    ],
    nothing: 'There are no commands here.',
  };
}

const symbolsIn = (path: ProjectPath): SymbolNode[] => {
  const { graph } = useGraph.getState();
  const ids = graph.files[path]?.symbols ?? [];
  return ids
    .flatMap((id) => graph.symbols[id] ?? [])
    .filter((s) => s.kind !== 'file')
    .sort((a, b) => a.range.start.line - b.range.start.line || a.range.start.column - b.range.start.column);
};
function symbolRows(text: string): Answer {
  const path = pathOfTab(activeTab());
  if (!path) return { rows: [], nothing: 'Open a file first, then find your way around in it here.' };
  const symbols = symbolsIn(path);
  const rows = searchSymbols(text, symbols).map(
    ({ symbol, name }): Row => ({
      id: symbol.id,
      icon: boxIcon(symbol.kind),
      name,
      indent: !text && symbols.some((s) => s.id === symbol.parentId),
      end: `line ${symbol.nameRange.start.line}`,
      does: 'go',
      run: (beside) => goTo({ symbolId: symbol.id }, { beside }),
    }),
  );
  return {
    rows,
    nothing:
      symbols.length === 0
        ? 'No functions were found in this file.'
        : `Nothing in this file is called "${text}".`,
  };
}
function lineRow(line: number | null, column: number): Answer {
  const path = pathOfTab(activeTab());
  if (!path) return { rows: [], nothing: 'Open a file first, then jump to a line in it here.' };
  const lines = useGraph.getState().graph.files[path]?.lines;
  if (!line)
    return { rows: [], nothing: lines ? `Type a line number, up to ${lines}.` : 'Type a line number.' };
  const wanted = lines ? Math.min(line, lines) : line;
  const place = { line: wanted, column };
  return {
    rows: [
      {
        id: 'line',
        icon: pathIcon(path),
        name: { text: `Go to line ${wanted}`, hits: [] },
        end: lines && line > lines ? 'the last one' : undefined,
        does: 'go',
        run: (beside) => goTo({ path, range: { start: place, end: place } }, { beside }),
      },
    ],
    nothing: '',
  };
}
