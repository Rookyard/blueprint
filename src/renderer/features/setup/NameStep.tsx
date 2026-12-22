import { type CSSProperties, type Ref, useLayoutEffect, useRef, useState } from 'react';
import { useClearSky } from '../../app/Backdrop';
import { Button } from '../../ui';
import { fitName } from './name';
import css from './Setup.module.css';
import { SetWords } from './SetWords';

interface Props {
  input: Ref<HTMLInputElement>;
  /** Id of the question, which names the field. */
  labelledBy: string;
  name: string;
  onName: (name: string) => void;
  onContinue: () => void;
  onSkip: () => void;
}
/** One line to write on. Writing a name finishes the greeting. */
export function NameStep({ input, labelledBy, name, onName, onContinue, onSkip }: Props) {
  const line = useRef<HTMLDivElement>(null);
  const copy = useRef<HTMLSpanElement>(null);
  const caption = useRef<HTMLSpanElement>(null);
  useClearSky(line);
  useClearSky(caption);
  const [size, setSize] = useState({ fit: 1, written: 0 });
  const greeted = name.trim() !== '';

  // Long names are written smaller, so all of it stays in view.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new name has a new width
  useLayoutEffect(() => {
    const measure = () => {
      const room = line.current?.clientWidth ?? 0;
      const wanted = copy.current?.offsetWidth ?? 0;
      if (room === 0) return;
      const fit = Math.max(0.32, Math.min(1, (room - 24) / Math.max(1, wanted)));
      setSize({ fit, written: Math.min(room, wanted * fit) });
    };
    measure();
    if (!line.current) return;
    const watcher = new ResizeObserver(measure);
    watcher.observe(line.current);
    return () => watcher.disconnect();
  }, [name]);

  return (
    <form
      className={css.body}
      onSubmit={(e) => {
        e.preventDefault();
        onContinue();
      }}
    >
      <div
        ref={line}
        className={css.line}
        style={{ '--fit': size.fit, '--written': `${size.written}px` } as CSSProperties}
      >
        {greeted && (
          <span className={css.hi} aria-hidden="true">
            <SetWords text="Hi," />
          </span>
        )}
        <input
          ref={input}
          className={css.input}
          type="text"
          dir="auto"
          aria-labelledby={labelledBy}
          autoComplete="off"
          autoCapitalize="words"
          spellCheck={false}
          value={name}
          onChange={(e) => {
            // While a word is still being composed (Japanese, Chinese...) it isn't ours to cut.
            const composing = 'isComposing' in e.nativeEvent && e.nativeEvent.isComposing;
            onName(composing ? e.target.value : fitName(e.target.value));
          }}
          onCompositionEnd={(e) => onName(fitName(e.currentTarget.value))}
        />
        <span ref={copy} className={css.copy} aria-hidden="true">
          {greeted ? `Hi, ${name}` : name}
        </span>
        <svg className={css.wire} aria-hidden="true">
          <defs>
            <pattern id="setup-dots" width="9" height="3" patternUnits="userSpaceOnUse">
              <rect width="3" height="3" />
            </pattern>
          </defs>
          <rect y="3" width="100%" height="3" fill="url(#setup-dots)" />
          <rect y="3" className={css.written} height="3" />
        </svg>
      </div>
      <p className={css.caption}>
        <span ref={caption}>It's for greetings, and it stays on this computer.</span>
      </p>
      <div className={css.actions}>
        <div className={css.buttons}>
          <Button look="primary" size="l" type="submit">
            Continue
          </Button>
          <Button size="l" className={css.quiet} onClick={onSkip}>
            Skip
          </Button>
        </div>
      </div>
    </form>
  );
}
