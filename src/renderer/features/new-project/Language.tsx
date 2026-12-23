/** Which language: the ones most people start with as tiles, all others by typing in the same field. */
import { type CSSProperties, type KeyboardEvent, type Ref, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { LanguageId } from '../../../shared';
import { cx, TextField } from '../../ui';
import { findLanguages, type Offered, shownWith } from './languages';
import css from './NewProject.module.css';

/** `undefined` until something was picked, and null for "Not sure yet". */
export type Picked = LanguageId | null | undefined;

const NOT_SURE = { id: null, name: 'Not sure yet' };

export function Language({
  picked,
  onPick,
  onNext,
  field,
}: {
  picked: Picked;
  onPick: (language: LanguageId | null) => void;
  /** Enter: this one, and on to the next question. */
  onNext: () => void;
  field: Ref<HTMLInputElement>;
}) {
  const [words, setWords] = useState('');
  const tiles = useRef<HTMLDivElement>(null);
  const label = useId();
  const found = words.trim() ? findLanguages(words) : shownWith(picked ?? null);
  const shown: Array<Offered | typeof NOT_SURE> = words.trim() ? found : [...found, NOT_SURE];
  // One of them is in the order of the keyboard. The arrows go to the others.
  const inReach = Math.max(
    0,
    shown.findIndex((one) => one.id === picked),
  );

  const choose = (one: (typeof shown)[number]) => {
    // Drawn at once, so the next question is there when the keyboard goes on to it.
    flushSync(() => {
      onPick(one.id);
      setWords('');
    });
  };
  const focusTile = (index: number) =>
    tiles.current?.querySelectorAll<HTMLElement>('[role="radio"]')[index]?.focus();
  const onType = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusTile(inReach);
    } else if (event.key === 'Escape' && words) {
      event.preventDefault();
      setWords('');
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const [first] = shown;
      if (words.trim() && !first) return;
      if (words.trim() && first) choose(first);
      onNext();
    }
  };
  const onTiles = (event: KeyboardEvent<HTMLElement>) => {
    const all = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
    const at = all.indexOf(event.target as HTMLElement);
    const row = (event.currentTarget.firstElementChild as HTMLElement | null)?.offsetTop ?? 0;
    const across = Math.max(1, all.filter((tile) => tile.offsetTop === row).length);
    const to = {
      ArrowRight: at + 1,
      ArrowLeft: at - 1,
      ArrowDown: at + across,
      ArrowUp: at - across,
      Home: 0,
      End: all.length - 1,
    }[event.key];
    if (event.key === 'Enter') {
      event.preventDefault();
      const one = shown[at];
      if (one) choose(one);
      onNext();
      return;
    }
    if (to === undefined) return;
    event.preventDefault();
    const next = all[Math.max(0, Math.min(all.length - 1, to))];
    next?.focus();
    const one = shown[next ? all.indexOf(next) : -1];
    // Without words in the field the tiles stay where they are, so moving can pick at once.
    if (one && !words.trim()) onPick(one.id);
  };

  return (
    <>
      <TextField
        ref={field}
        label="Language"
        placeholder="Type to find any other"
        value={words}
        onChange={(event) => setWords(event.target.value)}
        onKeyDown={onType}
      />
      <span id={label} className="visually-hidden">
        Language of the project
      </span>
      <div ref={tiles} role="radiogroup" aria-labelledby={label} className={css.tiles} onKeyDown={onTiles}>
        {shown.map((one, index) => (
          // biome-ignore lint/a11y/useSemanticElements: a tile with a flag, not the browser's own dot
          <button
            key={one.id ?? 'none'}
            type="button"
            role="radio"
            aria-checked={picked === one.id}
            tabIndex={index === inReach ? 0 : -1}
            className={css.tile}
            onClick={() => choose(one)}
          >
            <Flag language={one} />
            <span>{one.name}</span>
          </button>
        ))}
        {shown.length === 0 && (
          <p className={css.none} role="status">
            None is called that. With "Not sure yet" your agent can help you choose.
          </p>
        )}
      </div>
    </>
  );
}

/** Its letters on a small flag, in the color it has on the building site too. */
function Flag({ language }: { language: Offered | typeof NOT_SURE }) {
  if (!('mark' in language)) return <i className={cx(css.flag, css.noFlag)} aria-hidden="true" />;
  const { hue, mark } = language;
  const colors = { '--flag': `var(--agent-${hue})`, '--on-flag': `var(--agent-${hue}-ink)` } as CSSProperties;
  return (
    <i
      className={cx(css.flag, 'code')}
      style={colors}
      data-long={mark.length > 2 || undefined}
      aria-hidden="true"
    >
      {mark}
    </i>
  );
}
