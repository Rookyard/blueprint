/** What a commit is about, before anyone reads a line: the functions it touches, as a small blueprint. */
import { CaretDown, CaretRight } from '@phosphor-icons/react';
import { useMemo } from 'react';
import type { ProjectPath, SymbolId } from '../../../shared';
import { useGraph } from '../../state/graph';
import { Working } from '../../ui';
import { goTo } from '../../workspace/store';
import { TouchedBlueprint, type TouchKind } from '../blueprint/public';
import { useTouches } from './readings';
import { lookAtSymbol, type Source, useGitView } from './store';
import css from './TouchMap.module.css';
import { many } from './words';

const FUNCTIONS: ReadonlySet<string> = new Set(['function', 'method', 'component', 'hook']);

export function TouchMap({
  source,
  paths,
  rows,
  of,
}: {
  source: Source;
  paths: ProjectPath[];
  rows: number;
  /** "This commit", or whatever holds these files. */
  of: string;
}) {
  const open = useGitView((s) => s.map);
  const picked = useGitView((s) => s.symbol);
  const known = useGraph((s) => s.graph.symbols);
  const { touches, reading } = useTouches(source, paths);
  const marks = useMemo(
    () =>
      Object.fromEntries(
        touches.filter((t) => known[t.id]).map((t): [SymbolId, TouchKind] => [t.id, t.change]),
      ),
    [touches, known],
  );
  const gone = touches.filter((t) => !known[t.id]);
  const count = Object.keys(marks).length;
  const pathOf = (id: SymbolId) => touches.find((t) => t.id === id)?.path;
  // Values and types are boxes too.
  const values = touches.some((t) => known[t.id] && !FUNCTIONS.has(known[t.id]?.kind ?? ''));
  const touched = values ? many(touches.length, 'box', 'boxes') : many(touches.length, 'function');
  const says =
    touches.length > 0
      ? `touches ${touched} in ${many(new Set(touches.map((t) => t.path)).size, 'file')}`
      : reading
        ? ''
        : "doesn't touch any function";
  return (
    <section className={css.map} aria-label={`What ${of.toLowerCase()} touches`}>
      <button
        type="button"
        className={css.head}
        aria-expanded={open}
        onClick={() => useGitView.setState({ map: !open })}
      >
        {open ? <CaretDown size={11} aria-hidden="true" /> : <CaretRight size={11} aria-hidden="true" />}
        <b>{of}</b> {says}
        {reading && touches.length === 0 && <Working kind="wire" label="Reading the functions" />}
      </button>
      {open && count > 0 && (
        <div className={css.sheet}>
          <TouchedBlueprint
            touched={marks}
            picked={picked}
            rows={rows}
            onPick={(id, touched) => {
              const path = pathOf(id);
              if (touched && path) lookAtSymbol(path, id, source);
              else goTo({ blueprint: id });
            }}
          />
        </div>
      )}
      {open && gone.length > 0 && (
        <p className={css.gone}>
          Not in the project now:{' '}
          <span className="code">
            {gone
              .slice(0, 6)
              .map((t) => t.name)
              .join(', ')}
          </span>
          {gone.length > 6 && ` and ${gone.length - 6} more`}
        </p>
      )}
    </section>
  );
}
