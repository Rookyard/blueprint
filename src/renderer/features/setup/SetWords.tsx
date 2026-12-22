import { useLayoutEffect, useRef } from 'react';
import { useMotion } from '../../app/motion';
import { cx } from '../../ui';
import { typeset } from './typeset';
import css from './typeset.module.css';

interface Props {
  text: string;
  /** Turn this on to send the words away. They stay gone until the text changes. */
  leaving?: boolean;
  className?: string;
}
/** Words that are set like type when they appear and when they change. Read aloud as plain text. */
export function SetWords({ text, leaving = false, className }: Props) {
  const words = useRef<HTMLSpanElement>(null);
  const layer = useRef<HTMLSpanElement>(null);
  const { calm } = useMotion();
  const still = useRef(calm);
  still.current = calm;

  // biome-ignore lint/correctness/useExhaustiveDependencies: new text is set again, though only the page's copy is read
  useLayoutEffect(() => {
    if (!words.current || !layer.current) return;
    if (!still.current) return typeset(words.current, layer.current, leaving ? 'leave' : 'arrive');
    const fade = words.current.animate?.(
      { opacity: leaving ? [1, 0] : [0, 1] },
      { duration: leaving ? 90 : 240 },
    );
    // Stopping it early is normal, not an error.
    fade?.finished.catch(() => {});
    words.current.style.opacity = leaving ? '0' : '';
    return () => fade?.cancel();
  }, [text, leaving]);

  return (
    <span className={cx(css.words, className)}>
      <span ref={words}>{text}</span>
      <span ref={layer} className={css.layer} aria-hidden="true" />
    </span>
  );
}
