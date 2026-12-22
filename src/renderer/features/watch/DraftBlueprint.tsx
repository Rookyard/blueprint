/** The blueprint around a function that isn't saved yet: a new box, wired as soon as it mentions others. */
import { motion } from 'motion/react';
import { useMemo } from 'react';
import type { SymbolNode } from '../../../shared';
import { useMotion } from '../../app/motion';
import { goTo } from '../../workspace/store';
import { About } from '../notes/public';
import type { Place } from './locate';
import { boxColor, mentioned } from './scenes';
import css from './Watch.module.css';

const ROW = 34;
const SHOWN = 4;

export function DraftBlueprint({
  place,
  text,
  boxes: drafted,
  color,
}: {
  place: Place;
  text: string;
  /** Everything in the draft, so new things can point at each other. */
  boxes?: SymbolNode[];
  color: string;
}) {
  const { calm } = useMotion();
  const all = useMemo(() => mentioned(text, place, drafted), [text, place, drafted]);
  const boxes = all.slice(0, SHOWN);
  const height = Math.max(1, boxes.length) * ROW;
  const middle = height / 2;
  return (
    <div className={css.draft}>
      <div className={css.draftBox} style={{ borderColor: color }}>
        <span className={css.kind} style={{ background: boxColor(place.kind) }} />
        <span className="code">{place.name}</span>
        <small>new</small>
      </div>
      <svg className={css.draftWires} viewBox={`0 0 56 ${height}`} style={{ height }} aria-hidden="true">
        {boxes.map((box, i) => {
          const y = i * ROW + ROW / 2;
          return (
            <motion.path
              key={box.id}
              d={`M0 ${middle} C28 ${middle} 28 ${y} 56 ${y}`}
              fill="none"
              stroke={color}
              strokeWidth={1.75}
              initial={calm ? false : { pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.42, ease: [0.2, 0.8, 0.2, 1] }}
            />
          );
        })}
      </svg>
      <ul className={css.draftUses} style={{ gridAutoRows: ROW }}>
        {boxes.map((box) => (
          <motion.li key={box.id} initial={calm ? false : { opacity: 0 }} animate={{ opacity: 1 }}>
            <About target={{ symbolId: box.id }} side="top">
              <button type="button" className={css.chip} onClick={() => goTo({ symbolId: box.id })}>
                <span className={css.kind} style={{ background: boxColor(box.kind) }} />
                <span className="code">{box.name}</span>
              </button>
            </About>
          </motion.li>
        ))}
      </ul>
      {boxes.length === 0 && <p className={css.quiet}>Wires show up here when it uses something.</p>}
      {all.length > SHOWN && <p className={css.quiet}>and {all.length - SHOWN} more</p>}
    </div>
  );
}
