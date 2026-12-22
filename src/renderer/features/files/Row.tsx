/** One row of the organizer, and the small marks at its end. */
import { CaretRight, Note } from '@phosphor-icons/react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Actor, FileEdit, Focus, IsoTime } from '../../../shared';
import { baseName, folderOf } from '../../../shared';
import { useAgents } from '../../state/agents';
import { cx, dateFormat, sayWhen, Tooltip, useActor, useDuring, Working } from '../../ui';
import { About } from '../notes/public';
import css from './Files.module.css';
import { fileKind, iconForKind } from './icons';
import { isJustNow, type Marks } from './marks';
import { checkTyped, type LastChange, type Naming, type Row, stemLength } from './rows';
import { askForFocus, stopNaming, useTree } from './tree';

export interface FileRowProps {
  row: Row;
  top: number;
  /** Which of the rows beside it this one is. */
  place: { place: number; of: number } | undefined;
  tabStop: boolean;
  selected: boolean;
  /** The file in the editor in front. */
  current: boolean;
  hasCurrent: boolean;
  cut: boolean;
  /** Pointed out just now. */
  shown: boolean;
  drop: 'target' | 'inside' | undefined;
  marks: Marks;
  now: number;
  naming: Naming | null;
  onName: (name: string) => void;
}
const INDENT = 14;

export function FileRow(props: FileRowProps) {
  const { row, top, place, tabStop, selected, current, hasCurrent, cut, shown, drop, naming } = props;
  const { kind, path, depth, names, hint, open, ignored, removed } = row;
  const line = {
    className: css.line,
    style: { transform: `translateY(${top}px)`, paddingLeft: 6 + depth * INDENT },
  };
  const guides = Array.from({ length: depth }, (_, level) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: a guide is nothing but its level
    <i key={level} className={css.guide} style={{ left: 13 + level * INDENT }} />
  ));
  if (naming) {
    const isFolder = naming.kind === 'new-folder' || (naming.kind === 'rename' && kind === 'folder');
    return (
      <div {...line} data-row data-key={row.key} data-naming>
        {guides}
        <NameField naming={naming} isFolder={isFolder} onName={props.onName} />
      </div>
    );
  }
  const item = (
    <div
      role="treeitem"
      id={rowId(row.key)}
      data-key={row.key}
      tabIndex={tabStop ? 0 : -1}
      aria-level={depth + 1}
      aria-posinset={place?.place}
      aria-setsize={place?.of}
      aria-expanded={open}
      aria-selected={selected}
      aria-current={current ? 'page' : undefined}
      aria-describedby={`${rowId(row.key)}-marks`}
      className={css.item}
    >
      {open !== undefined ? (
        <CaretRight size={11} weight="bold" className={css.caret} data-open={open} aria-hidden="true" />
      ) : (
        <Glyph path={path} plain={ignored || Boolean(removed)} />
      )}
      <span className={css.name}>
        <Name names={names} hits={row.hits} />
      </span>
      {hint && <span className={kind === 'group' ? css.count : css.hint}>{hint}</span>}
    </div>
  );
  return (
    <div
      {...line}
      data-row
      data-key={row.key}
      data-kind={kind}
      data-selected={selected}
      data-current={current}
      data-has-current={hasCurrent}
      data-ignored={ignored}
      data-removed={Boolean(removed)}
      data-cut={cut}
      data-drop={drop}
      draggable={kind !== 'group' && !removed}
    >
      {guides}
      {shown && <span className={css.shown} />}
      {kind === 'file' && !removed ? (
        <About target={{ path }} side="right">
          {item}
        </About>
      ) : (
        item
      )}
      <span className={css.marks} id={`${rowId(row.key)}-marks`}>
        <RowMarks row={row} marks={props.marks} now={props.now} />
      </span>
    </div>
  );
}
export const rowId = (key: string) => `files-${encodeURIComponent(key)}`;

function Glyph({ path, plain }: { path: string; plain?: boolean }) {
  const Icon = iconForKind(fileKind(path));
  return (
    <Icon size={15} className={css.glyph} aria-hidden="true" {...(plain ? { color: 'currentColor' } : {})} />
  );
}
function Name({ names, hits }: Pick<Row, 'names' | 'hits'>) {
  if (names.length > 1) {
    return names.map((name, i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: the same folder name can come twice in one path
      <span key={i}>
        {i > 0 && <span className={css.slash}>/</span>}
        {name}
      </span>
    ));
  }
  const [name = ''] = names;
  if (!hits || hits.length === 0) return name;
  const matched = new Set(hits);
  const pieces: ReactNode[] = [];
  for (let at = 0; at < name.length; ) {
    const hit = matched.has(at);
    let end = at + 1;
    while (end < name.length && matched.has(end) === hit) end++;
    pieces.push(hit ? <mark key={at}>{name.slice(at, end)}</mark> : name.slice(at, end));
    at = end;
  }
  return pieces;
}

function RowMarks({ row, marks, now }: { row: Row; marks: Marks; now: number }) {
  const { path, kind, open, at } = row;
  if (kind === 'group' || kind === 'naming') return null;
  // An open folder shows its files, which carry the marks themselves.
  const live = open ? undefined : marks.live.get(path);
  const last = at ? marks.changes.get(path) : open ? undefined : marks.news.get(path);
  const notes = marks.notes.get(path) ?? 0;
  return (
    <>
      {notes > 0 && (
        <span className={css.notes}>
          <Note size={12} aria-hidden="true" />
          {notes}
          <span className="visually-hidden">{notes === 1 ? 'note' : 'notes'}</span>
        </span>
      )}
      {live ? (
        live.slice(0, 2).map((focus) => <LiveMark key={focus.sessionId} focus={focus} />)
      ) : last ? (
        <ChangeMark last={last} now={now} inside={kind === 'folder'} />
      ) : null}
      {at && <span className={css.time}>{shortWhen(at, now)}</span>}
    </>
  );
}
const DOING: Partial<Record<Focus['doing'], { words: string; reel: 'read' | 'write' }>> = {
  read: { words: 'is reading', reel: 'read' },
  note: { words: 'is writing a note about', reel: 'write' },
  delete: { words: 'is removing', reel: 'write' },
  move: { words: 'is moving', reel: 'write' },
};
function LiveMark({ focus }: { focus: Focus }) {
  const agent = useAgents((s) => s.connected.find((a) => a.id === focus.agentId));
  const { words, reel } = DOING[focus.doing] ?? { words: 'is writing', reel: 'write' };
  const what = `${agent?.name ?? 'An agent'} ${words} ${baseName(focus.path ?? '')}`;
  const color = agent && `var(--agent-${agent.color})`;
  return (
    <Tooltip text={what} side="right">
      <span className={css.live}>
        <span aria-hidden="true">
          <Working kind={reel} label="" color={color} />
        </span>
        <span className="visually-hidden">{what}</span>
      </span>
    </Tooltip>
  );
}
const VERB: Record<FileEdit['change'], string> = {
  added: 'Added',
  changed: 'Changed',
  removed: 'Removed',
  moved: 'Moved',
};
const markColor = (actor: Actor, color: string) =>
  actor.kind === 'agent' ? color : actor.kind === 'you' ? 'var(--frame-ink)' : 'var(--frame-ink-2)';

function ChangeMark({ last, now, inside }: { last: LastChange; now: number; inside: boolean }) {
  const { name, color } = useActor(last.actor);
  const during = useDuring(last.actor);
  const when = `${during ? `${during}, ` : ''}${sayWhen(last.at, new Date(Math.max(now, Date.parse(last.at))))}`;
  const words = inside ? `Changed inside by ${name}, ${when}` : `${VERB[last.change]} by ${name}, ${when}`;
  return (
    <Tooltip text={words} side="right">
      <span
        className={css.change}
        data-who={last.actor.kind}
        data-new={isJustNow(last.at, now)}
        style={{ color: markColor(last.actor, color) }}
      >
        <span className="visually-hidden">{words}</span>
      </span>
    </Tooltip>
  );
}
const clock = dateFormat({ hour: 'numeric', minute: '2-digit' });
export function shortWhen(at: IsoTime, now: number): string {
  const minutes = Math.floor((now - Date.parse(at)) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  if (new Date(at).toDateString() === new Date(now).toDateString()) return `${Math.floor(minutes / 60)}h`;
  return clock.format(new Date(at));
}

/** A name being typed, in the place where it will be. Says what's wrong before Enter does. */
function NameField({
  naming,
  isFolder,
  onName,
}: {
  naming: Naming;
  isFolder: boolean;
  onName: (name: string) => void;
}) {
  const old = naming.kind === 'rename' ? baseName(naming.path) : '';
  const folder = naming.kind === 'rename' ? folderOf(naming.path) : naming.folder;
  const siblings = useTree((s) => s.folders[folder]) ?? [];
  const [name, setName] = useState(old);
  const [typed, setTyped] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const settled = useRef(false);
  const opened = useRef(0);
  useEffect(() => {
    opened.current = performance.now();
    field.current?.focus();
    field.current?.setSelectionRange(0, stemLength(old, isFolder));
  }, [old, isFolder]);

  const problem = checkTyped(name, siblings, naming.kind === 'rename' ? old : undefined);
  const said = typed && name !== '' ? problem : null;
  const finish = (keep: boolean, refocus: boolean) => {
    if (settled.current) return;
    if (keep && problem === null && name !== old) {
      settled.current = true;
      onName(name);
      return;
    }
    // Enter on a bad name keeps the field, so nothing typed is lost.
    if (keep && refocus && name !== '' && name !== old) return setTyped(true);
    settled.current = true;
    stopNaming();
    if (refocus) askForFocus();
  };
  return (
    <span className={css.naming}>
      {isFolder ? (
        <CaretRight size={11} weight="bold" className={css.caret} aria-hidden="true" />
      ) : (
        <Glyph path={name || 'new'} />
      )}
      <input
        ref={field}
        value={name}
        aria-label={naming.kind === 'rename' ? `New name for ${old}` : isFolder ? 'Folder name' : 'File name'}
        aria-invalid={said !== null}
        aria-describedby={said ? 'files-name-problem' : undefined}
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => {
          setName(event.target.value);
          setTyped(true);
        }}
        onBlur={() => {
          // Something that was still closing took the keyboard. That's not the person leaving.
          if (!typed && performance.now() - opened.current < 200) field.current?.focus();
          else finish(true, false);
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Enter') finish(true, true);
          if (event.key === 'Escape') finish(false, true);
        }}
      />
      {said && (
        <span id="files-name-problem" role="alert" className={cx(css.problem, css.lifted)}>
          {said}
        </span>
      )}
    </span>
  );
}
