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

interface Word {
  letters: Letter[];
  /** False for the first half of "Anna-Maria": a line may break there, but there is no gap. */
  space: boolean;
}
export function wordsOf(text: string): Word[] {
  let order = 0;
  const words: Word[] = [];
  let joined: string[] = [];
  const add = (parts: string[], space: boolean) =>
    words.push({ letters: parts.map((part) => ({ text: part, order: order++ })), space });
  const addJoined = () => {
    // Side by side, so that a name written from right to left keeps its order.
    if (joined.length > 0) add([joined.join(' ')], true);
    joined = [];
  };
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (!SEPARATE.test(word)) {
      joined.push(word);
      continue;
    }
    addJoined();
    // "Anne-Sophie" stays whole. Only a name that's too long for that may break at its hyphen.
    const halves = word.length > 14 ? word.split(/(?<=\p{L}-)(?=\p{L})/u) : [word];
    for (const [i, half] of halves.entries())
      add(
        [...graphemes.segment(half)].map((g) => g.segment),
        i === halves.length - 1,
      );
  }
  addJoined();
  return words;
}

/** "Morning, Sam." and "What are we building?" each stay whole when the line has to break. */
const sentencesOf = (text: string) => text.split(/(?<=[.?!])\s+/);

const Words = memo(function Words({ text }: { text: string }) {
  let before = 0;
  return sentencesOf(text).map((sentence, index) => {
    const from = before;
    const words = wordsOf(sentence);
    before += words.reduce((sum, word) => sum + word.letters.length, 0);
    return (
      // biome-ignore lint/suspicious/noArrayIndexKey: the sentences of one line never change places
      <span key={index}>
        <span className={css.sentence}>
          <Sentence words={words} from={from} />
        </span>{' '}
      </span>
    );
  });
});
function Sentence({ words, from }: { words: Word[]; from: number }) {
  return words.map(({ letters, space }, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: the words of one line never change places
    <span key={index}>
      <span data-word className={letters.length > 14 ? css.longWord : css.word}>
        {letters.map((letter) => (
          <span key={letter.order} className={css.letter} data-order={from + letter.order}>
            <span className={css.real} data-text={letter.text}>
              {letter.text}
            </span>
            <span className={css.mark} />
          </span>
        ))}
      </span>
      {space && ' '}
    </span>
  ));
}

/** Long lines are set smaller, so they take the room that two lines of big words would. */
export const sizeFor = (text: string): 'big' | 'middle' | 'small' =>
  text.length <= 27 ? 'big' : text.length <= 46 ? 'middle' : 'small';

/** The room the words really take, in shares of the box around them. They stand at its bottom left. */
export interface WordsSize {
  width: number;
  height: number;
}
interface Props {
  text: string;
  /** Fade instead of shuffling. */
  calm: boolean;
  className?: string;
  onSize?: (size: WordsSize) => void;
}
export function ShuffleText({ text, calm, className, onSize }: Props) {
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

  useLayoutEffect(() => {
    const element = host.current;
    if (!element || !onSize) return;
    const measure = () => {
      const box = element.getBoundingClientRect();
      if (box.width === 0) return;
      let [right, top] = [box.left, box.bottom];
      for (const word of element.querySelectorAll(`[data-turn="${turn}"] [data-word]`)) {
        const at = word.getBoundingClientRect();
        right = Math.max(right, at.right);
        top = Math.min(top, at.top);
      }
      onSize({ width: (right - box.left) / box.width, height: (box.bottom - top) / box.height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [turn, onSize]);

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

/** The old words go before the new ones come, so the two are never read through each other. */
function fade(arriving: HTMLElement, leaving: HTMLElement | null, done: () => void): () => void {
  const hide = leaving?.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: 300,
    easing: 'ease-in',
    fill: 'forwards',
  });
  const show = arriving.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: 460,
    delay: leaving ? 240 : 0,
    easing: 'ease-out',
    fill: 'backwards',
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
