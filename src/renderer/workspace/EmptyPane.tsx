/** Nothing open: a box waiting for the next one to be drawn, and the three quickest ways on. */
import { useEffect, useMemo, useState } from 'react';
import { useMotion } from '../app/motion';
import { Keys } from '../ui';
import { useCommandBox } from './box-state';
import { STAND_IN } from './commands';
import css from './EmptyPane.module.css';
import { useKeysOf } from './keys';
import { openView, togglePanel } from './store';

/** Plain keyboard characters, because the app's typeface has no line-drawing ones. */
const DONE = [
  '+----------+                   ',
  '| ::::     |                   ',
  '| ::::::   o-----.             ',
  '| :::      |     |  . - - - - .',
  '+----------+     |  :         :',
  '                 |  :         :',
  "                 '--o         :",
  '                    :         :',
  "                    ' - - - - '",
];
/** The wire, in the order a pen would draw it: [row, column]. */
const WIRE: Array<[number, number]> = [
  ...[12, 13, 14, 15, 16, 17].map((column): [number, number] => [2, column]),
  ...[3, 4, 5, 6].map((row): [number, number] => [row, 17]),
  ...[18, 19, 20].map((column): [number, number] => [6, column]),
];

function drawing(steps: number): string {
  const rows = DONE.map((row) => [...row]);
  WIRE.forEach(([row, column], index) => {
    const line = rows[row];
    if (!line || index < steps) return;
    // Until the wire gets there, the second box has a plain edge.
    line[column] = index === steps ? '*' : column === 20 ? ':' : ' ';
  });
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
