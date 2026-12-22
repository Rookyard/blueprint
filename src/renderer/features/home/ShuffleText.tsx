/**
 * Words that change like a terminal thinking out loud: letters run through code characters and settle,
 * one after the other, from code letterforms into the friendly ones.
 *
 * Nothing moves while it happens. Every letter keeps the room its final shape needs, so lines break
 * where they will end up, and the old and new words are two layers standing on the same baseline.
 */
import { memo, useLayoutEffect, useRef, useState } from 'react';
import css from './ShuffleText.module.css';

const MARKS = [...'{}[]()<>/\\|=+*&%$#@!?;:_-~^01'];
/** One change of character. Slow enough to read as separate characters. */
const BEAT = 48;
const SETTLE = 280;

interface Letter {
  text: string;
  /** Place in reading order, or -1 for a space. */
  order: number;
}
/** Scripts whose letters stand on their own. In the others letters join, so a word stays whole. */
const SEPARATE =
  /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Common}\p{Script=Inherited}]+$/u;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function lettersOf(text: string): Letter[][] {
  let order = 0;
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      const parts = SEPARATE.test(word) ? [...graphemes.segment(word)].map((g) => g.segment) : [word];
      return parts.map((part) => ({ text: part, order: order++ }));
    });
}

const Words = memo(function Words({ text }: { text: string }) {
  return lettersOf(text).map((word, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: the words of one line never change places
    <span key={index}>
      <span className={word.length > 14 ? css.longWord : css.word}>
        {word.map((letter) => (
          <span key={letter.order} className={css.letter} data-order={letter.order}>
            <span className={css.real}>{letter.text}</span>
            <span className={css.mark} />
          </span>
        ))}
      </span>{' '}
    </span>
  ));
});

/** Long lines are set smaller, so they take the room that two lines of big words would. */
export const sizeFor = (text: string): 'big' | 'middle' | 'small' =>
  text.length <= 27 ? 'big' : text.length <= 46 ? 'middle' : 'small';

interface Props {
  text: string;
  /** Fade instead of shuffling. */
  calm: boolean;
  className?: string;
}
export function ShuffleText({ text, calm, className }: Props) {
  const host = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState<{ now: string; before: string | null; turn: number }>({
    now: text,
    before: null,
    turn: 0,
  });
  if (shown.now !== text) setShown({ now: text, before: shown.now, turn: shown.turn + 1 });
  const { turn } = shown;

  useLayoutEffect(() => {
    const arriving = host.current?.querySelector<HTMLElement>(`[data-turn="${turn}"]`);
    const leaving = host.current?.querySelector<HTMLElement>(`[data-turn="${turn - 1}"]`) ?? null;
    if (!arriving) return;
    const done = () => setShown((s) => (s.turn === turn && s.before !== null ? { ...s, before: null } : s));
    const stop = (calm ? fade : shuffle)(arriving, leaving, done);
    return stop;
  }, [turn, calm]);

  return (
    <span ref={host} className={className} aria-hidden="true">
      {shown.before !== null && (
        <span key={turn - 1} data-turn={turn - 1} data-size={sizeFor(shown.before)} className={css.layer}>
          <Words text={shown.before} />
        </span>
      )}
      <span key={turn} data-turn={turn} data-size={sizeFor(shown.now)} className={css.layer}>
        <Words text={shown.now} />
      </span>
    </span>
  );
}

function fade(arriving: HTMLElement, leaving: HTMLElement | null, done: () => void): () => void {
  const show = arriving.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 520, easing: 'ease-in-out' });
  const hide = leaving?.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: 420,
    easing: 'ease-in-out',
    fill: 'forwards',
  });
  show.onfinish = done;
  return () => {
    show.cancel();
    hide?.cancel();
  };
}

interface Cue {
  letter: HTMLElement;
  mark: HTMLElement;
  text: string;
  /** Milliseconds from the start: first character, final letter, and the end. */
  from: number;
  settle: number;
  until: number;
  state: 'waiting' | 'shuffling' | 'settling' | 'done';
}
function shuffle(arriving: HTMLElement, leaving: HTMLElement | null, done: () => void): () => void {
  const cuesFor = (layer: HTMLElement, times: (order: number) => [number, number, number]): Cue[] =>
    [...layer.querySelectorAll<HTMLElement>('[data-order]')].flatMap((letter) => {
      const [real, mark] = letter.children as unknown as [HTMLElement, HTMLElement];
      const [from, settle, until] = times(Number(letter.dataset.order));
      return { letter, mark, text: real.textContent ?? '', from, settle, until, state: 'waiting' as const };
    });
  const out = leaving
    ? cuesFor(leaving, (order) => {
        const from = order * 13 + Math.random() * 60;
        const gone = from + BEAT * (2 + Math.floor(Math.random() * 2));
        return [from, gone, gone];
      })
    : [];
  const start = leaving ? 210 : 60;
  const into = cuesFor(arriving, (order) => {
    const from = start + order * 24 + Math.random() * 70;
    const settle = from + BEAT * (4 + Math.floor(Math.random() * 5));
    return [from, settle, settle + SETTLE];
  });
  for (const cue of into) cue.letter.dataset.state = 'empty';

  let frame = 0;
  let began = 0;
  let beat = -1;
  const tick = (now: number) => {
    began ||= now;
    const time = now - began;
    const nextBeat = Math.floor(time / BEAT) !== beat;
    beat = Math.floor(time / BEAT);
    let busy = false;
    for (const cue of out) {
      if (cue.state === 'done') continue;
      busy = true;
      if (time >= cue.until) {
        cue.state = 'done';
        cue.letter.dataset.state = 'empty';
      } else if (time >= cue.from && nextBeat) run(cue);
    }
    for (const cue of into) {
      if (cue.state === 'done') continue;
      busy = true;
      if (time >= cue.until) {
        cue.state = 'done';
        cue.letter.dataset.state = '';
      } else if (time >= cue.settle) {
        if (cue.state === 'settling') continue;
        cue.state = 'settling';
        cue.mark.textContent = cue.text;
        cue.letter.dataset.state = 'settling';
      } else if (time >= cue.from && nextBeat) run(cue);
    }
    if (busy) frame = requestAnimationFrame(tick);
    else done();
  };
  const run = (cue: Cue) => {
    cue.state = 'shuffling';
    cue.letter.dataset.state = 'running';
    cue.mark.textContent = MARKS[Math.floor(Math.random() * MARKS.length)] ?? '/';
  };
  frame = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(frame);
    // Whatever stopped it, the words must be left readable.
    for (const cue of into) cue.letter.dataset.state = '';
  };
}
