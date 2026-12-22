import { useEffect, useState } from 'react';
import { useMotion } from '../app/motion';
import css from './Working.module.css';

/** Terminal-style "busy" marks, drawn from characters. Each kind of work has its own. */
const REELS = {
  think: ['·', '∙', '•', '∙'],
  write: ['▏', '▎', '▍', '▌', '▋', '▌', '▍', '▎'],
  read: ['⠉⠉', '⠒⠒', '⠤⠤', '⣀⣀'],
  run: ['>', '>_', '>', '> '],
  wire: ['□─□', '■─□', '□━□', '□─■'],
} as const;

export function Working({
  kind = 'think',
  label,
  color,
}: {
  kind?: keyof typeof REELS;
  label?: string;
  /** Whose work it is. Without it, the mark has the theme's accent. */
  color?: string;
}) {
  const { calm } = useMotion();
  const reel = REELS[kind];
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (calm) return;
    const timer = setInterval(() => setStep((s) => s + 1), 140);
    return () => clearInterval(timer);
  }, [calm]);
  return (
    <span className={css.working} role="status">
      <span className={css.mark} style={color ? { color } : undefined} aria-hidden="true">
        {reel[step % reel.length]}
      </span>
      {label ?? <span className="visually-hidden">Working</span>}
    </span>
  );
}
