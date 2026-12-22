import type { Part, SymbolId } from '../../../shared';
import { useGraph } from '../../state/graph';
import { cx } from '../../ui';
import { goTo } from '../../workspace/store';
import { lookOf } from './kinds';
import css from './Parts.module.css';
import { linesOf, ownBox, type Subject, wholeLines, wordsFor } from './slicing';
import { useParts } from './use-parts';
import { Words } from './Words';

export interface PartsListProps {
  symbolId: SymbolId;
  onPick?: (part: Part) => void;
  /** Fewer words, for inside a box of the blueprint. */
  compact?: boolean;
}
const MOST = 8;

/** A function, component, class or file as a short list of named parts in reading order. */
export function PartsList({ symbolId, onPick, compact }: PartsListProps) {
  const { subject, parts, state } = useParts(symbolId);
  if (!subject || state === 'reading') return null;
  if (parts.length === 0) return compact ? null : <p className={css.none}>Short enough to read as it is.</p>;
  const pick =
    onPick ?? ((part: Part) => goTo({ path: subject.path, range: wholeLines(part.range), saved: true }));
  const shown = compact && parts.length > MOST ? parts.slice(0, MOST - 1) : parts;
  return (
    <div className={cx(css.list, compact && css.compact)}>
      <Rows parts={shown} subject={subject} compact={compact} depth={0} pick={pick} />
      {shown.length < parts.length && <p className={css.moreParts}>and {parts.length - shown.length} more</p>}
    </div>
  );
}

function Rows({
  parts,
  subject,
  compact,
  depth,
  pick,
}: {
  parts: Part[];
  subject: Subject;
  compact?: boolean;
  depth: number;
  pick: (part: Part) => void;
}) {
  const symbols = useGraph((s) => s.graph.symbols);
  const isMember = depth === 0 && (subject.kind === 'file' || subject.kind === 'class');
  return (
    <ol>
      {parts.map((part) => {
        const own = ownBox(part, symbols, subject.path);
        const look = lookOf(part.kind, own?.kind, isMember);
        const words = wordsFor(part, own, isMember);
        return (
          <li key={part.id}>
            <button
              type="button"
              className={cx(css.listRow, 'nodrag')}
              style={{ paddingLeft: 8 + depth * 18 }}
              title={compact ? `${part.label}, ${linesOf(part.range)}` : undefined}
              onClick={(e) => {
                // Inside a box of the blueprint, picking a part isn't picking the box.
                e.stopPropagation();
                pick(part);
              }}
            >
              <look.icon size={compact ? 12 : 15} color={look.color} aria-hidden="true" />
              <span className="visually-hidden">{look.word}: </span>
              <span className={css.listLabel}>
                <Words {...(compact && words.nameFirst ? { ...words, label: undefined } : words)} />
              </span>
              {!compact && <span className={css.listLines}>{part.range.start.line}</span>}
            </button>
            {!compact && part.children.length > 0 && depth < 2 && (
              <Rows parts={part.children} subject={subject} depth={depth + 1} pick={pick} />
            )}
          </li>
        );
      })}
    </ol>
  );
}
