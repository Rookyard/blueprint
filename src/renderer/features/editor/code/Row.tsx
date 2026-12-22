import { memo } from 'react';
import { showTricky } from '../../../../shared';
import { cx } from '../../../ui';
import css from './Code.module.css';
import type { TokenLine } from './tokens';

export type Tone = 'added' | 'changed' | 'removed' | 'focus';
export const SIGN: Record<Tone, string> = { added: '+', changed: '~', removed: '−', focus: '›' };

export const Pieces = memo(function Pieces({ line }: { line: TokenLine }) {
  return line.map((token, index) =>
    token.look ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of a line have no other name
      <span key={index} className={token.look}>
        {showTricky(token.text)}
      </span>
    ) : (
      showTricky(token.text)
    ),
  );
});

/** One line of code with its number. */
export const Row = memo(function Row({
  line,
  number,
  other,
  tone,
  signs,
  caret,
  column,
}: {
  line: TokenLine;
  number?: number;
  /** A second number, for a diff in one column. */
  other?: number | null;
  tone?: Tone;
  /** Keep room for the sign even when this line has none. */
  signs?: boolean;
  caret?: boolean;
  column?: 'left' | 'right';
}) {
  return (
    <span className={cx(css.row, tone && css[tone])} data-line={number} data-column={column}>
      {other !== undefined && <span className={css.number} data-n={other ?? ''} />}
      <span className={css.number} data-n={number ?? ''} />
      {signs && <span className={css.sign} data-sign={tone ? SIGN[tone] : ''} />}
      <span>
        <Pieces line={line} />
        {caret && <span className={css.caret} />}
        {'\n'}
      </span>
    </span>
  );
});
