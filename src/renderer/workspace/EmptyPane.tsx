/** Nothing open: a box waiting for the next one to be drawn, and the three quickest ways on. */
import { useEffect, useMemo, useState } from 'react';
import { useMotion } from '../app/motion';
import { Keys } from '../ui';
import { useCommandBox } from './box-state';
import { STAND_IN } from './commands';
import css from './EmptyPane.module.css';
import { useKeysOf } from './keys';
import { openView, togglePanel } from './store';

const DONE = [
  '┌──────────┐                  ',
  '│ ▪▪▪▪▪    │                  ',
  '│       ■──┼─────╮            ',
  '│          │     │  ┌╌╌╌╌╌╌╌╌╌┐',
  '└──────────┘     │  ╎         ╎',
  '                 ╰──□         ╎',
  '                    ╎         ╎',
  '                    └╌╌╌╌╌╌╌╌╌┘',
];
/** The wire, in the order a pen would draw it: [row, column]. */
const WIRE: Array<[number, number]> = [
  [2, 9],
  [2, 10],
  [2, 11],
  [2, 12],
  [2, 13],
  [2, 14],
  [2, 15],
  [2, 16],
  [2, 17],
  [3, 17],
  [4, 17],
  [5, 17],
  [5, 18],
  [5, 19],
  [5, 20],
];

function drawing(steps: number): string {
  const rows = DONE.map((row) => [...row]);
  WIRE.slice(steps).forEach(([row, column]) => {
    const line = rows[row];
    if (line) line[column] = row === 2 && column === 11 ? '│' : row === 5 && column === 20 ? '╎' : ' ';
  });
  const tip = WIRE[steps - 1];
  if (tip && steps < WIRE.length) (rows[tip[0]] ?? [])[tip[1]] = '▪';
  return rows.map((row) => row.join('')).join('\n');
}

export function EmptyPane() {
  const { calm } = useMotion();
  const [steps, setSteps] = useState(calm ? WIRE.length : 0);
  useEffect(() => {
    if (calm) return setSteps(WIRE.length);
    const timer = setInterval(() => setSteps((n) => Math.min(n + 1, WIRE.length)), 1000 / 18);
    return () => clearInterval(timer);
  }, [calm]);
  const art = useMemo(() => drawing(steps), [steps]);
  const show = useCommandBox((s) => s.show);
  return (
    <div className={css.empty}>
      <pre aria-hidden="true">{art}</pre>
      <ul>
        <Way text="Go to a file or function" id="go.anywhere" run={() => show('')} />
        <Way
          text="See the whole blueprint"
          id={`${STAND_IN}blueprint`}
          run={() => openView('blueprint', { focus: null })}
        />
        <Way
          text="Chat with your agents"
          id={`${STAND_IN}chat`}
          run={() => togglePanel('right', 'chat', true)}
        />
      </ul>
    </div>
  );
}
function Way({ text, id, run }: { text: string; id: string; run: () => void }) {
  const keys = useKeysOf(id);
  return (
    <li>
      <button type="button" onClick={run}>
        <span>{text}</span>
        {keys && <Keys keys={keys} />}
      </button>
    </li>
  );
}
