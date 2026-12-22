import { type ReactNode, useEffect, useState } from 'react';
import { useMotion } from '../app/motion';
import css from './Working.module.css';

/**
 * Terminal-style "busy" marks: one letter wide, moving in steps. Each kind of work has its own.
 * They're drawn and not typed, because no two computers have the same font for such characters.
 */
const dot = (size: number) => <rect x={5 - size / 2} y={8 - size / 2} width={size} height={size} />;
const bar = (width: number) => <rect x="1" y="2" width={width} height="12" />;
/** Two of eight places, going around like one of the terminal's own dots. */
const PLACES = [0, 1, 2, 3, 3, 2, 1, 0].map((row, i) => ({ x: i < 4 ? 1.5 : 5.75, y: 1 + row * 3.75 }));
const specks = (at: number) =>
  [at, (at + 1) % PLACES.length].map((i) => <rect key={i} {...PLACES[i]} width="2.75" height="2.75" />);
const prompt = (cursor: boolean) => (
  <>
    <path d="M1.5 4 L5.5 8 L1.5 12" />
    {cursor && <rect x="7" y="11" width="6" height="2" />}
  </>
);
const boxes = (lit: 'left' | 'wire' | 'right' | null) => (
  <>
    <rect x="1" y="4" width="8" height="8" data-hollow={lit !== 'left'} />
    <path d="M9.75 8 H18.25" style={{ strokeWidth: lit === 'wire' ? 3 : 1.5 }} />
    <rect x="19" y="4" width="8" height="8" data-hollow={lit !== 'right'} />
  </>
);
const REELS: Record<Kind, { width: number; frames: ReactNode[] }> = {
  think: { width: 10, frames: [dot(2), dot(4), dot(6), dot(4)] },
  write: { width: 10, frames: [1.5, 3, 4.5, 6, 7.5, 6, 4.5, 3].map(bar) },
  read: { width: 10, frames: PLACES.map((_, i) => specks(i)) },
  run: { width: 14, frames: [prompt(false), prompt(true), prompt(true), prompt(false)] },
  wire: { width: 28, frames: [boxes(null), boxes('left'), boxes('wire'), boxes('right')] },
};
type Kind = 'think' | 'write' | 'read' | 'run' | 'wire';
/** For people who asked for calm: the frame that says the most on its own. */
const STILL: Record<Kind, number> = { think: 2, write: 3, read: 1, run: 1, wire: 1 };

interface Props {
  kind?: Kind;
  label?: string;
  /**
   * For what an agent is on. A screen reader finds it when it comes by, but isn't told at every step:
   * `AgentsAloud` and the watch panel say what's worth hearing.
   */
  quiet?: boolean;
  /** Whose work it is. Without it, the mark has the theme's accent. */
  color?: string;
}
export function Working({ kind = 'think', label, quiet = false, color }: Props) {
  const { calm } = useMotion();
  const { width, frames } = REELS[kind];
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (calm) return;
    const timer = setInterval(() => setStep((s) => s + 1), 140);
    return () => clearInterval(timer);
  }, [calm]);
  return (
    <span className={css.working} role={label && !quiet ? 'status' : undefined}>
      <svg
        className={css.mark}
        viewBox={`0 0 ${width} 16`}
        style={{ aspectRatio: `${width} / 16`, ...(color ? { color } : {}) }}
        aria-hidden="true"
      >
        {frames[calm ? STILL[kind] : step % frames.length]}
      </svg>
      {label ?? <span className="visually-hidden">Working</span>}
    </span>
  );
}
