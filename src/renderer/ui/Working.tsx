import { useEffect, useState } from 'react';
import { useMotion } from '../app/motion';
import css from './Working.module.css';

/** Terminal-style "busy" marks, drawn from characters. Each kind of work has its own. */
const REELS = {
  think: ['·', '∙', '•', '∙'],
  write: ['▏', '▎', '▍', '▌', '▋', '▌', '▍', '▎'],
  read: ['⠁', '⠂', '⠄', '⡀', '⢀', '⠠', '⠐', '⠈'],
  run: ['>', '>_', '>', '> '],
  wire: ['□─□', '■─□', '□━□', '□─■'],
} as const;

interface Props {
  kind?: keyof typeof REELS;
  label?: string;
  /**
   * For what an agent is on. A screen reader finds it when it comes by, but isn't told at every step:
   * `AgentsAloud` and the watch panel say what's worth hearing.
   */
  quiet?: boolean;
}
export function Working({ kind = 'think', label, quiet = false }: Props) {
  const { calm } = useMotion();
  const reel = REELS[kind];
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (calm) return;
    const timer = setInterval(() => setStep((s) => s + 1), 140);
    return () => clearInterval(timer);
  }, [calm]);
  return (
    <span className={css.working} role={label && !quiet ? 'status' : undefined}>
      <span className={css.mark} aria-hidden="true">
        {reel[step % reel.length]}
      </span>
      {label ?? <span className="visually-hidden">Working</span>}
    </span>
  );
}
