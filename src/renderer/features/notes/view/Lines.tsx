/** A list of headings and notes: the part on the left, a line to each of its sheets. */
import { useVirtualizer } from '@tanstack/react-virtual';
import { memo, useEffect, useRef } from 'react';
import { baseName, folderOf, nameOfSymbol } from '../../../../shared';
import { useGraph } from '../../../state/graph';
import { Who } from '../../../ui';
import { goTo } from '../../../workspace/store';
import { fileIcon } from '../../files/public';
import { kindColor, kindWord } from '../card/facts';
import { About } from '../hover/About';
import { NoteSheet } from '../sheet/NoteSheet';
import { type Arrange, type Line, type Row, type Section, sayDay } from './arrange';
import css from './NotesView.module.css';

/** More lines than this and only the ones in sight are drawn. */
const PLENTY = 60;

export function Lines({ lines, by, marked }: { lines: Line[]; by: Arrange; marked: string | null }) {
  const scroller = useRef<HTMLDivElement>(null);
  const many = lines.length > PLENTY;
  const virtual = useVirtualizer({
    enabled: many,
    count: lines.length,
    getScrollElement: () => scroller.current,
    getItemKey: (i) => lines[i]?.key ?? i,
    estimateSize: (i) => (lines[i]?.kind === 'heading' ? 64 : 124),
    overscan: 5,
  });

  const latest = useRef({ lines, virtual, many });
  useEffect(() => {
    latest.current = { lines, virtual, many };
  });
  useEffect(() => {
    if (!marked) return;
    const now = latest.current;
    const index = now.lines.findIndex((line) => line.kind === 'note' && line.note.id === marked);
    if (now.many) now.virtual.scrollToIndex(index, { align: 'center' });
    else scroller.current?.querySelector(`[data-index="${index}"]`)?.scrollIntoView({ block: 'center' });
  }, [marked]);

  return (
    <div className={css.scroll} ref={scroller}>
      {many ? (
        <div className={css.sheet} style={{ height: virtual.getTotalSize() + 40 }}>
          {virtual.getVirtualItems().map((item) => {
            const line = lines[item.index];
            return (
              line && (
                <div
                  key={item.key}
                  ref={virtual.measureElement}
                  data-index={item.index}
                  className={css.placed}
                  style={{ transform: `translateY(${item.start}px)` }}
                >
                  <LineView line={line} by={by} marked={marked} />
                </div>
              )
            );
          })}
        </div>
      ) : (
        <div className={css.sheet}>
          {lines.map((line, index) => (
            <div key={line.key} data-index={index}>
              <LineView line={line} by={by} marked={marked} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const LineView = memo(function LineView({
  line,
  by,
  marked,
}: {
  line: Line;
  by: Arrange;
  marked: string | null;
}) {
  if (line.kind === 'heading') {
    return (
      <h3 className={css.heading}>
        <Heading heading={line.section.heading} />
        <span className={css.count}>{line.section.count}</span>
      </h3>
    );
  }
  return (
    <div
      className={css.row}
      data-first={line.first}
      data-last={line.last}
      data-marked={marked === line.note.id}
    >
      {line.first ? <Subject row={line.row} withFile={by !== 'file'} /> : <span />}
      <div className={css.branch}>
        <NoteSheet note={line.note} />
      </div>
    </div>
  );
});

function Heading({ heading }: { heading: Section['heading'] }) {
  if (heading.kind === 'day') return <span>{sayDay(heading.date)}</span>;
  if (heading.kind === 'writer') return <Who actor={heading.author} />;
  const { path } = heading;
  const Icon = fileIcon(path);
  return (
    <About target={{ path }} side="bottom" notes={false}>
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
      <About target={symbolId ? { symbolId } : { path }} side="bottom" notes={false}>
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
