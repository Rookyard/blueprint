/** The same information as the picture, as a list: every box, what uses it and what it uses. */
import { CaretRight } from '@phosphor-icons/react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { type CSSProperties, type KeyboardEvent, useMemo, useRef, useState } from 'react';
import type { SymbolId, SymbolNode } from '../../../shared';
import { useNotes } from '../../state/notes';
import { cx } from '../../ui';
import { goTo } from '../../workspace/store';
import { About } from '../notes/public';
import { kindIcon } from './kindIcon';
import css from './ListView.module.css';
import type { Atlas, Link } from './model/atlas';
import type { Change } from './model/changes';
import { count, shortPath } from './model/scene';
import type { Scope } from './model/scope';
import { kindWord, sayConnections, verb } from './model/words';
import { kindColor } from './sheet';

export function boxesIn(scope: Scope, atlas: Atlas, changed?: ReadonlyMap<SymbolId, Change>): SymbolNode[] {
  const from = (paths: string[]) =>
    [...paths].sort((a, b) => a.localeCompare(b)).flatMap((path) => atlas.inFile(path));
  switch (scope.at) {
    case 'project':
      return from(Object.keys(atlas.graph.files));
    case 'area':
      return from(atlas.area(scope.area)?.files ?? []);
    case 'folder':
      return from((atlas.area(scope.area)?.files ?? []).filter((f) => f.startsWith(`${scope.folder}/`)));
    case 'file':
      return atlas.inFile(scope.path);
    case 'box': {
      const ids = [
        scope.id,
        ...atlas.usersOf(scope.id).map((l) => l.from),
        ...atlas.usedIn(scope.id).map((l) => l.to),
      ];
      return [...new Set(ids)].flatMap((id) => atlas.box(id) ?? []);
    }
    case 'changed':
      return [...(changed?.keys() ?? [])].flatMap((id) => atlas.box(id) ?? []);
  }
}

interface Props {
  scope: Scope;
  atlas: Atlas;
  changed?: ReadonlyMap<SymbolId, Change>;
  onOut: () => void;
  onShow: (id: SymbolId) => void;
}
type Line = { key: string; box: SymbolNode; link?: Link; side?: 'in' | 'out' };

export function ListView({ scope, atlas, changed, onOut, onShow }: Props) {
  const boxes = useMemo(() => boxesIn(scope, atlas, changed), [scope, atlas, changed]);
  const [open, setOpen] = useState<ReadonlySet<SymbolId>>(new Set());
  const [at, setAt] = useState(0);
  const notes = useNotes((s) => s.notes);
  const noted = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of Object.values(notes)) {
      if (n.symbolId && !n.done) counts.set(n.symbolId, (counts.get(n.symbolId) ?? 0) + 1);
    }
    return counts;
  }, [notes]);
  const lines = useMemo(
    () =>
      boxes.flatMap((box): Line[] => {
        const own: Line = { key: box.id, box };
        if (!open.has(box.id)) return [own];
        const under = (links: Link[], side: 'in' | 'out') =>
          links.flatMap((link): Line[] => {
            const other = atlas.box(side === 'in' ? link.from : link.to);
            return other ? [{ key: `${box.id} ${side} ${other.id}`, box: other, link, side }] : [];
          });
        return [own, ...under(atlas.usersOf(box.id), 'in'), ...under(atlas.usedIn(box.id), 'out')];
      }),
    [boxes, open, atlas],
  );
  const scroller = useRef<HTMLDivElement>(null);
  const rows = useVirtualizer({
    count: lines.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => 28,
    overscan: 12,
  });
  const current = Math.min(at, Math.max(0, lines.length - 1));

  const move = (to: number) => {
    const next = Math.max(0, Math.min(lines.length - 1, to));
    setAt(next);
    rows.scrollToIndex(next);
    requestAnimationFrame(() =>
      scroller.current?.querySelector<HTMLElement>(`[data-line="${next}"]`)?.focus({ preventScroll: true }),
    );
  };
  const toggle = (id: SymbolId, on?: boolean) =>
    setOpen((all) => {
      const next = new Set(all);
      if (on ?? !next.has(id)) next.add(id);
      else next.delete(id);
      return next;
    });
  const onKeyDown = (e: KeyboardEvent) => {
    const line = lines[current];
    if (!line) return;
    if (e.key === 'ArrowDown') move(current + 1);
    else if (e.key === 'ArrowUp') move(current - 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(lines.length - 1);
    else if (e.key === 'PageDown') move(current + 15);
    else if (e.key === 'PageUp') move(current - 15);
    else if (e.key === 'ArrowRight' && !line.link) toggle(line.box.id, true);
    else if (e.key === 'ArrowLeft') {
      if (line.link) move(lines.findLastIndex((l, i) => i < current && !l.link));
      else toggle(line.box.id, false);
    } else if (e.key === 'Enter') goTo({ symbolId: line.box.id });
    else if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey) onShow(line.box.id);
    else if (e.key === 'Escape') onOut();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className={css.list}>
      <div className={css.columns} aria-hidden="true">
        <span>{count(boxes.length, 'box', 'boxes')}</span>
        <span>Where</span>
        <span>Used by</span>
        <span>Uses</span>
      </div>
      <div ref={scroller} className={css.scroller}>
        <div
          role="tree"
          aria-label="Boxes and what they connect to"
          tabIndex={-1}
          style={{ height: rows.getTotalSize() }}
          onKeyDown={onKeyDown}
        >
          {rows.getVirtualItems().map((item) => {
            const line = lines[item.index];
            if (!line) return null;
            const { box, link, side } = line;
            const Glyph = kindIcon(box.kind);
            const noteCount = noted.get(box.id);
            const says = link
              ? `${side === 'in' ? 'Used by' : `${verb(link.kind)}`} ${box.name}, ${kindWord(box.kind, box.name, box)}`
              : `${box.name}, ${kindWord(box.kind, box.name, box)}, ${sayConnections(box.id, atlas)}${noteCount ? `, ${count(noteCount, 'note')}` : ''}, in ${shortPath(box.path)}`;
            return (
              // biome-ignore lint/a11y/useKeyWithClickEvents: the tree around it handles the keys
              <div
                key={line.key}
                role="treeitem"
                aria-level={link ? 2 : 1}
                aria-expanded={link ? undefined : open.has(box.id)}
                aria-selected={item.index === current}
                aria-label={says}
                tabIndex={item.index === current ? 0 : -1}
                data-line={item.index}
                className={css.line}
                data-under={link ? true : undefined}
                style={
                  { '--kind': kindColor(box.kind), transform: `translateY(${item.start}px)` } as CSSProperties
                }
                onClick={() => {
                  setAt(item.index);
                  if (!link) toggle(box.id);
                }}
                onDoubleClick={() => goTo({ symbolId: box.id })}
              >
                <span className={css.what}>
                  {link ? (
                    <small>{side === 'in' ? 'used by' : verb(link.kind)}</small>
                  ) : (
                    <CaretRight size={11} data-open={open.has(box.id) || undefined} aria-hidden="true" />
                  )}
                  <Glyph size={14} className={css.glyph} aria-hidden="true" />
                  <About target={{ symbolId: box.id }}>
                    <span className={cx('code', css.name)}>{box.name}</span>
                  </About>
                  <small>{kindWord(box.kind, box.name, box)}</small>
                  {noteCount && !link ? <small className={css.note}>{count(noteCount, 'note')}</small> : null}
                </span>
                <span className={css.where}>{shortPath(box.path)}</span>
                <span>{atlas.usersOf(box.id).length || ''}</span>
                <span>{atlas.usedIn(box.id).length || ''}</span>
              </div>
            );
          })}
        </div>
      </div>
      <p className={css.help}>Right arrow opens a box, Enter goes to its code, F shows it in the picture.</p>
    </div>
  );
}
