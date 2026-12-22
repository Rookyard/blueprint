/** Every note in the project, drawn like remarks on a plan: the part on the left, a line to its notes. */
import { CaretDown, MagnifyingGlass, NotePencil, X } from '@phosphor-icons/react';
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import type { Note } from '../../../../shared';
import { baseName, folderOf, nameOfSymbol } from '../../../../shared';
import { useAgents } from '../../../state/agents';
import { useGraph } from '../../../state/graph';
import { useNotes } from '../../../state/notes';
import { useProject } from '../../../state/project';
import { useSettings } from '../../../state/settings';
import { Button, Choice, cx, Empty, IconButton, Menu, type MenuItem, useActor, Who } from '../../../ui';
import type { ViewProps } from '../../../workspace/registry';
import { goTo, togglePanel } from '../../../workspace/store';
import { fileIcon } from '../../files/public';
import { kindColor, kindWord } from '../card/facts';
import { About } from '../hover/About';
import { noteKinds } from '../sheet/kinds';
import { NoteSheet } from '../sheet/NoteSheet';
import { writeNote } from '../write/open';
import {
  type Arrange,
  arrange,
  isFiltered,
  matches,
  type NoteFilter,
  noFilter,
  type Row,
  type Section,
  sayDay,
  writerKey,
} from './arrange';
import css from './NotesView.module.css';

export interface NotesParams {
  /** Scrolls to one note and marks it for a moment. */
  noteId?: string;
}
const ARRANGE = 'notes.arrange';
const saved = (): Arrange => {
  const value = typeof localStorage === 'undefined' ? null : localStorage.getItem(ARRANGE);
  return value === 'newest' || value === 'writer' ? value : 'file';
};
/** Outside the component, so closing and opening the view changes nothing. */
const useNotesView = create<{ by: Arrange; filter: NoteFilter; project?: string }>(() => ({
  by: saved(),
  filter: noFilter,
}));
const setFilter = (patch: Partial<NoteFilter>) =>
  useNotesView.setState((s) => ({ filter: { ...s.filter, ...patch } }));
function setArrange(by: Arrange) {
  localStorage.setItem(ARRANGE, by);
  useNotesView.setState({ by });
}
/** How many sheets are drawn at first, and with every scroll to the end. */
const PAGE = 40;

export function NotesView({ params }: ViewProps<NotesParams>) {
  const all = useNotes((s) => s.notes);
  const graph = useGraph((s) => s.graph);
  const { by, filter } = useNotesView();
  const text = useDeferredValue(filter.text);
  const nameOf = useWriterNames();
  const sections = useMemo(() => {
    const wanted = { ...filter, text };
    const shown = Object.values(all).filter((n) => matches(n, wanted, nameOf(n)));
    return arrange(shown, by, graph);
  }, [all, graph, by, filter, text, nameOf]);

  // Another project has other writers, so what was picked there would hide everything here.
  const project = useProject((s) => s.current?.id);
  useEffect(() => {
    if (useNotesView.getState().project !== project) useNotesView.setState({ project, filter: noFilter });
  }, [project]);

  const [limit, setLimit] = useState(PAGE);
  const [marked, setMarked] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const total = Object.keys(all).length;
  const count = sections.reduce((n, s) => n + s.count, 0);

  // Asked to show one note: nothing may hide it, and it has to be drawn before it can be scrolled to.
  const asked = params.noteId && all[params.noteId] ? params : null;
  const handled = useRef<NotesParams | null>(null);
  useLayoutEffect(() => {
    if (!asked?.noteId || handled.current === asked) return;
    const element = scroller.current?.querySelector(`[data-note="${CSS.escape(asked.noteId)}"]`);
    if (!element) {
      if (isFiltered(filter) && !sections.some((s) => hasNote(s, asked.noteId ?? ''))) {
        useNotesView.setState({ filter: noFilter });
      } else setLimit(Number.POSITIVE_INFINITY);
      return;
    }
    handled.current = asked;
    element.scrollIntoView({ block: 'center' });
    setMarked(asked.noteId);
  });
  useEffect(() => {
    if (!marked) return;
    const timer = setTimeout(() => setMarked(null), 1800);
    return () => clearTimeout(timer);
  }, [marked]);

  if (total === 0) return <NothingYet />;
  return (
    <section
      className={css.view}
      aria-label="Notes"
      onKeyDown={(e) => {
        if (e.key.toLowerCase() !== 'f' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
        e.preventDefault();
        e.currentTarget.querySelector<HTMLInputElement>('input[type="search"]')?.select();
      }}
    >
      <Tools notes={Object.values(all)} />
      {count === 0 ? (
        <Empty title="No notes like that" text="Nothing matches what you typed and picked above.">
          <Button onClick={() => useNotesView.setState({ filter: noFilter })}>Show all {total} notes</Button>
        </Empty>
      ) : (
        <div className={css.scroll} ref={scroller}>
          <div className={css.sections}>
            {cutOff(sections, limit).map((section) => (
              <SectionView key={section.key} section={section} by={by} marked={marked} />
            ))}
            {count > limit && <More onSeen={() => setLimit((n) => n + PAGE)} />}
          </div>
        </div>
      )}
    </section>
  );
}
const hasNote = (section: Section, id: string) => section.rows.some((r) => r.notes.some((n) => n.id === id));

/** The first `limit` notes, without cutting a row in half. */
function cutOff(sections: Section[], limit: number): Section[] {
  const result: Section[] = [];
  let left = limit;
  for (const section of sections) {
    if (left <= 0) break;
    const rows: Row[] = [];
    for (const row of section.rows) {
      if (left <= 0) break;
      rows.push(row);
      left -= row.notes.length;
    }
    result.push({ ...section, rows });
  }
  return result;
}
function More({ onSeen }: { onSeen: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const seen = useRef(onSeen);
  useEffect(() => {
    seen.current = onSeen;
  });
  useEffect(() => {
    if (!ref.current) return;
    const watch = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && seen.current(), {
      rootMargin: '600px',
    });
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, []);
  return (
    <Button ref={ref} look="quiet" onClick={onSeen}>
      Show more
    </Button>
  );
}

function useWriterNames(): (note: Note) => string {
  const connected = useAgents((s) => s.connected);
  const me = useSettings((s) => s.name);
  return useMemo(
    () =>
      ({ author }) => {
        if (author.kind === 'agent')
          return connected.find((a) => a.id === author.agentId)?.name ?? author.name;
        return author.kind === 'you' ? me || 'You' : '';
      },
    [connected, me],
  );
}

function Tools({ notes }: { notes: Note[] }) {
  const { by, filter } = useNotesView();
  const nameOf = useWriterNames();
  const writers = new Map<string, { name: string; count: number }>();
  for (const note of notes) {
    const key = writerKey(note.author);
    const there = writers.get(key);
    if (there) there.count += 1;
    else writers.set(key, { name: nameOf(note) || 'Another program', count: 1 });
  }
  const older = notes.filter((n) => n.state === 'older').length;
  const lost = notes.filter((n) => n.state === 'lost').length;
  const writerItems: MenuItem[] = [
    { label: 'Everyone', checked: filter.writer === null, run: () => setFilter({ writer: null }) },
    'divider',
    ...[...writers]
      .sort((a, b) => b[1].count - a[1].count)
      .map(([key, w]) => ({
        label: `${w.name} (${w.count})`,
        checked: filter.writer === key,
        run: () => setFilter({ writer: key }),
      })),
  ];
  const kindItems: MenuItem[] = [
    { label: 'Every kind', checked: filter.kind === null, run: () => setFilter({ kind: null }) },
    'divider',
    ...noteKinds.map((k) => ({
      label: `${k.label} (${notes.filter((n) => n.kind === k.value).length})`,
      checked: filter.kind === k.value,
      run: () => setFilter({ kind: k.value }),
    })),
  ];
  const kindName = noteKinds.find((k) => k.value === filter.kind)?.label;
  const writerName = filter.writer ? writers.get(filter.writer)?.name : undefined;
  return (
    <header className={css.tools}>
      <div className={css.search}>
        <MagnifyingGlass size={15} aria-hidden="true" />
        <input
          type="search"
          aria-label="Search notes"
          placeholder={`Search ${notes.length} ${notes.length === 1 ? 'note' : 'notes'}`}
          value={filter.text}
          onChange={(e) => setFilter({ text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || !filter.text) return;
            e.stopPropagation();
            setFilter({ text: '' });
          }}
        />
        {filter.text && (
          <IconButton icon={X} size="s" label="Clear the search" onClick={() => setFilter({ text: '' })} />
        )}
      </div>
      <Choice<Arrange>
        label="Arrange notes"
        value={by}
        options={[
          { value: 'file', label: 'By file' },
          { value: 'newest', label: 'Newest' },
          { value: 'writer', label: 'By writer' },
        ]}
        onChange={setArrange}
      />
      <Button icon={NotePencil} className={css.write} onClick={() => writeNote(null)}>
        <span>Write a note</span>
      </Button>
      <div className={css.filters}>
        <Menu items={writerItems}>
          <Button look="quiet" className={cx(filter.writer !== null && css.on)}>
            {writerName ?? 'Everyone'}
            <CaretDown size={11} aria-hidden="true" />
          </Button>
        </Menu>
        <Menu items={kindItems}>
          <Button look="quiet" className={cx(filter.kind !== null && css.on)}>
            {kindName ?? 'Every kind'}
            <CaretDown size={11} aria-hidden="true" />
          </Button>
        </Menu>
        {(older > 0 || filter.state === 'older') && (
          <Button
            look="quiet"
            aria-pressed={filter.state === 'older'}
            className={cx(filter.state === 'older' && css.on)}
            onClick={() => setFilter({ state: filter.state === 'older' ? null : 'older' })}
          >
            <span>
              Older<span className={css.wide}> than the code</span>
            </span>
            <b>{older}</b>
          </Button>
        )}
        {(lost > 0 || filter.state === 'lost') && (
          <Button
            look="quiet"
            aria-pressed={filter.state === 'lost'}
            className={cx(filter.state === 'lost' && css.on)}
            onClick={() => setFilter({ state: filter.state === 'lost' ? null : 'lost' })}
          >
            Lost <b>{lost}</b>
          </Button>
        )}
      </div>
    </header>
  );
}

function SectionView({ section, by, marked }: { section: Section; by: Arrange; marked: string | null }) {
  return (
    <section className={css.section}>
      <h3 className={css.heading}>
        <Heading heading={section.heading} />
        <span className={css.count}>{section.count}</span>
      </h3>
      {section.rows.map((row) => (
        <div key={row.key} className={css.row}>
          <Subject row={row} withFile={by !== 'file'} />
          <ul className={css.sheets}>
            {row.notes.map((note) => (
              <li key={note.id} data-note={note.id} data-marked={marked === note.id}>
                <NoteSheet note={note} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function Heading({ heading }: { heading: Section['heading'] }) {
  if (heading.kind === 'day') return <span>{sayDay(heading.date)}</span>;
  if (heading.kind === 'writer') return <Who actor={heading.author} />;
  const { path } = heading;
  const Icon = fileIcon(path);
  return (
    <About target={{ path }} side="bottom">
      <button type="button" className={css.file} onClick={() => goTo({ path })}>
        <Icon size={15} aria-hidden="true" />
        {baseName(path)}
        <small>{folderOf(path)}</small>
      </button>
    </About>
  );
}

/** What the notes are about, with the line that leads to them. */
function Subject({ row, withFile }: { row: Row; withFile: boolean }) {
  const symbol = useGraph((s) => (row.symbolId ? s.graph.symbols[row.symbolId] : undefined));
  const lost = row.notes.some((n) => n.state === 'lost');
  const { symbolId, path } = row;
  if (lost) {
    return (
      <div className={css.subject} data-lost>
        <span className={css.lost}>
          <s className="code">{symbolId ? nameOfSymbol(symbolId) : baseName(path)}</s>
          <small>Not in the code anymore</small>
        </span>
      </div>
    );
  }
  const kind = symbolId ? (symbol?.kind ?? 'function') : 'file';
  if (!symbolId && !withFile) {
    return (
      <div className={css.subject}>
        <button type="button" className={css.wholeFile} onClick={() => goTo({ path })}>
          The whole file
        </button>
        <span className={css.pin} style={{ background: kindColor.file }} aria-hidden="true" />
      </div>
    );
  }
  const detail = !symbolId
    ? folderOf(path) || 'Top of the project'
    : `${kindWord[kind]}${withFile ? ` in ${baseName(path)}` : symbol ? `, line ${symbol.nameRange.start.line}` : ''}`;
  return (
    <div className={css.subject}>
      <About target={symbolId ? { symbolId } : { path }} side="bottom">
        <button type="button" onClick={() => goTo(symbolId ? { symbolId } : { path })}>
          <span className="code">
            {symbolId ? nameOfSymbol(symbolId).replace(/~\d+$/, '') : baseName(path)}
          </span>
          <small>{detail}</small>
        </button>
      </About>
      <span className={css.pin} style={{ background: kindColor[kind] }} aria-hidden="true" />
    </div>
  );
}

/** A part, a line, and an empty sheet waiting for words. */
const Drawing = () => (
  <svg width="216" height="96" viewBox="0 0 216 96" fill="none" aria-hidden="true">
    <path d="M38 40.5H78" stroke="var(--ink-3)" />
    <rect x="0.5" y="28.5" width="32" height="24" rx="4" fill="var(--box-function)" />
    <circle cx="38" cy="40.5" r="4" fill="var(--box-function)" />
    <rect x="78.5" y="12.5" width="137" height="76" rx="2" fill="var(--panel-2)" stroke="var(--line-2)" />
    <rect x="92" y="7" width="30" height="9" fill="var(--accent)" transform="rotate(-2 107 11)" />
    <path d="M94 34h72M94 50h104M94 62h88" stroke="var(--line-2)" strokeWidth="3" />
  </svg>
);

function NothingYet() {
  const off = useSettings((s) => s.agents.notes === 'off');
  const { name } = useActor({ kind: 'you' });
  return (
    <section className={css.nothing} aria-label="Notes">
      <Drawing />
      <h2>Nothing written down yet{name === 'You' ? '' : `, ${name}`}</h2>
      <p>
        {off
          ? 'Agents are set to leave no notes. You can change that in the settings, or write one yourself about any function or file.'
          : 'When an agent builds something, it leaves a note here: why it did it that way, how it works, and what to be careful with. You can write your own about any function or file.'}
      </p>
      <div>
        <Button look="primary" onClick={() => writeNote(null)}>
          Write the first one
        </Button>
        <Button onClick={() => togglePanel('right', 'chat', true)}>Chat with your agents</Button>
      </div>
    </section>
  );
}
