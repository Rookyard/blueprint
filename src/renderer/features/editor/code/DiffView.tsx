import { type CSSProperties, useEffect, useMemo, useState } from 'react';
import type { ProjectPath } from '../../../../shared';
import { baseName } from '../../../../shared';
import { useSettings } from '../../../state/settings';
import { Button, cx } from '../../../ui';
import css from './Code.module.css';
import { type DiffRow, pairUp, planDiff } from './diff';
import { Row } from './Row';
import { markInside, type TokenLine, useTokens } from './tokens';

export interface DiffViewProps {
  path: ProjectPath;
  before: string | null;
  after: string | null;
  layout?: 'inline' | 'side-by-side';
  /** Hide long runs of unchanged lines. */
  fold?: boolean;
  /** Grow with the code instead of scrolling. */
  fit?: boolean;
}

/** Rows drawn before asking. A diff longer than this is a list of files, not something to read. */
const PAGE = 1200;

/** The timeline gives a file as it was on disk, and the editor works with one kind of line ending. */
const plain = (text: string | null) => (text?.includes('\r') ? text.replace(/\r\n?/g, '\n') : text);

export function DiffView({ layout = 'inline', fold = true, path, fit, ...given }: DiffViewProps) {
  const settings = useSettings((s) => s.editor);
  const before = useMemo(() => plain(given.before), [given.before]);
  const after = useMemo(() => plain(given.after), [given.after]);
  const plan = useMemo(() => planDiff(before, after, fold), [before, after, fold]);
  const [opened, setOpened] = useState<ReadonlySet<number>>(new Set());
  const [limit, setLimit] = useState(PAGE);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a different diff starts folded again
  useEffect(() => {
    setOpened(new Set());
    setLimit(PAGE);
  }, [before, after]);

  const all = useMemo(
    () =>
      plan.rows.flatMap((row): DiffRow[] =>
        row.kind === 'fold' && opened.has(row.b)
          ? Array.from({ length: row.count }, (_, i) => ({ kind: 'same', a: row.a + i, b: row.b + i }))
          : [row],
      ),
    [plan, opened],
  );
  const rows = all.length > limit ? all.slice(0, limit) : all;
  const left = useTokens(path, before ?? '');
  const right = useTokens(path, after ?? '');
  const digits = String(Math.max(left.length, right.length)).length;
  const open = (row: Extract<DiffRow, { kind: 'fold' }>) => setOpened((s) => new Set(s).add(row.b));

  const line = (row: Exclude<DiffRow, { kind: 'fold' }>): TokenLine => {
    if (row.kind === 'removed') return markInside(left[row.a - 1] ?? [], row.words, css.word ?? '');
    if (row.kind === 'added') return markInside(right[row.b - 1] ?? [], row.words, css.word ?? '');
    return right[row.b - 1] ?? [];
  };
  const more = all.length > limit && (
    <Button className={css.more} onClick={() => setLimit((n) => n + PAGE)}>
      Show {Math.min(PAGE, all.length - limit).toLocaleString()} more lines
    </Button>
  );
  const style = {
    '--digits': Math.max(2, digits),
    '--code-line': settings.lineHeight,
    '--code-tab': settings.tabSize,
  } as CSSProperties;

  // What scrolls by itself needs a way in for the keyboard.
  const reachable = fit ? {} : { tabIndex: 0, role: 'group', 'aria-label': 'Changed lines' };
  const name = `Changes in ${baseName(path)}: ${plan.plus} added, ${plan.minus} removed`;

  if (plan.plus + plan.minus === 0) {
    return (
      <p className={css.message}>
        {before === null && after === null
          ? 'There was no file here.'
          : before === null
            ? 'A new, empty file.'
            : before === after
              ? given.before === given.after
                ? 'Nothing changed in this file.'
                : 'Only the line endings changed.'
              : 'Only the line break at the end changed.'}
      </p>
    );
  }
  // One side only: two columns would leave half of it empty.
  if (layout === 'side-by-side' && before !== null && after !== null) {
    return (
      <figure
        className={css.box}
        data-fit={fit ?? false}
        style={style}
        aria-label={`${name}. Before on the left, after on the right`}
      >
        <div className={css.scroll} {...reachable}>
          <SideBySide rows={rows} line={line} onOpen={open} />
          {more}
        </div>
      </figure>
    );
  }
  return (
    <figure className={css.box} data-fit={fit ?? false} style={style} aria-label={name}>
      <pre className={cx(css.scroll, settings.wrap && css.wrap, 'selectable')} {...reachable}>
        <code>
          {rows.map((row) =>
            row.kind === 'fold' ? (
              <Fold key={`f${row.b}`} count={row.count} onOpen={() => open(row)} />
            ) : (
              <Row
                key={row.kind === 'removed' ? `a${row.a}` : `b${row.b}`}
                line={line(row)}
                other={before === null || after === null ? undefined : row.kind === 'added' ? null : row.a}
                number={row.kind === 'removed' ? (after === null ? row.a : undefined) : row.b}
                tone={row.kind === 'same' ? undefined : row.kind}
                signs
              />
            ),
          )}
        </code>
        {more}
      </pre>
    </figure>
  );
}

const Fold = ({ count, onOpen }: { count: number; onOpen: () => void }) => (
  <button type="button" className={css.fold} onClick={onOpen}>
    <span>{count.toLocaleString()} unchanged lines</span>
  </button>
);

function SideBySide({
  rows,
  line,
  onOpen,
}: {
  rows: DiffRow[];
  line: (row: Exclude<DiffRow, { kind: 'fold' }>) => TokenLine;
  onOpen: (row: Extract<DiffRow, { kind: 'fold' }>) => void;
}) {
  const pairs = useMemo(() => pairUp(rows), [rows]);
  const [side, setSide] = useState<string>();
  return (
    <pre
      className={cx(css.sides, 'selectable')}
      data-side={side}
      onPointerDown={(e) =>
        setSide((e.target as Element).closest<HTMLElement>('[data-column]')?.dataset.column)
      }
    >
      {pairs.flatMap((pair, index) => {
        if ('fold' in pair)
          return [<Fold key={`f${pair.fold.b}`} count={pair.fold.count} onOpen={() => onOpen(pair.fold)} />];
        const { left, right } = pair;
        return [
          left && 'a' in left ? (
            <Row
              // biome-ignore lint/suspicious/noArrayIndexKey: rows of one diff never move
              key={`l${index}`}
              line={line(left)}
              number={left.a}
              tone={left.kind === 'same' ? undefined : left.kind}
              signs
              column="left"
            />
          ) : (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows of one diff never move
            <span key={`l${index}`} className={cx(css.row, css.empty)} data-column="left" />
          ),
          right && 'b' in right ? (
            <Row
              // biome-ignore lint/suspicious/noArrayIndexKey: rows of one diff never move
              key={`r${index}`}
              line={line(right)}
              number={right.b}
              tone={right.kind === 'same' ? undefined : right.kind}
              signs
              column="right"
            />
          ) : (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows of one diff never move
            <span key={`r${index}`} className={cx(css.row, css.empty)} data-column="right" />
          ),
        ];
      })}
    </pre>
  );
}
