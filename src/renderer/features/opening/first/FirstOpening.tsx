import { type CSSProperties, useLayoutEffect, useRef, useState } from 'react';
import { PRODUCT } from '../../../../shared';
import { Field } from '../../../field';
import { type Theme, themes } from '../../../styles/themes';
import css from './FirstOpening.module.css';
import { type Options, playFilm } from './film';
import { playStill } from './still';

type Stage = Pick<Options, 'place' | 'ready' | 'onCovered' | 'onLanding' | 'onGone'>;
interface Props extends Stage {
  theme: Theme;
  calm: boolean;
  /** Gets a way to skip, for someone outside who has to end it. */
  onPlaying?: (skip: () => void) => void;
}

const only = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'NumLock', 'ScrollLock']);
/** A key that's still held down would go on typing in the window. It gets this long to come up. */
const HELD = 700;
/** The mouse pointer isn't in the picture unless it's used. */
const POINTS = 1500;
/** Screens differ a lot in size, and the picture is made of dots. This many are plenty. */
const DOTS = 240_000;

/** The film of the very first start, over whatever is behind it. Any key or click goes to the window. */
export function FirstOpening({ theme, calm, onPlaying, ...stage }: Props) {
  const whole = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const skip = useRef(() => {});
  const [leaving, setLeaving] = useState(false);
  // The film keeps what it started with.
  const start = useRef({ theme, calm, stage, onPlaying });

  useLayoutEffect(() => {
    if (!canvas.current || !picture.current) return;
    const { theme, calm, stage, onPlaying } = start.current;
    const frame = picture.current;
    const box = frame.getBoundingClientRect();
    const dot = Math.max(3, Math.sqrt((box.width * box.height) / DOTS));
    const field = new Field(canvas.current, { frame, dot, calm, seeThrough: true });
    if (import.meta.env.DEV) Object.assign(window, { blueprintFilm: field });
    let held = '';
    let gone = false;
    let told = false;
    const tell = () => {
      if (!gone || told) return;
      told = true;
      stage.onGone();
    };
    const options: Options = {
      ...stage,
      field,
      theme,
      name: PRODUCT.name,
      onLanding: () => {
        setLeaving(true);
        stage.onLanding();
      },
      onGone: () => {
        gone = true;
        if (held) setTimeout(tell, HELD);
        else tell();
      },
    };
    const playing = calm ? playStill(options, frame) : playFilm(options);
    field.start();
    skip.current = playing.skip;
    onPlaying?.(playing.skip);
    whole.current?.focus({ preventScroll: true });

    const key = (event: KeyboardEvent) => {
      if (only.has(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      held = event.key;
      playing.skip();
    };
    const keyUp = (event: KeyboardEvent) => {
      if (event.key !== held) return;
      held = '';
      tell();
    };
    let resting: ReturnType<typeof setTimeout>;
    const hide = () => {
      if (whole.current) whole.current.style.cursor = 'none';
    };
    const move = () => {
      clearTimeout(resting);
      if (whole.current) whole.current.style.cursor = '';
      resting = setTimeout(hide, POINTS);
    };
    resting = setTimeout(hide, POINTS);
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('keydown', key, true);
    window.addEventListener('keyup', keyUp, true);
    window.addEventListener('pointerdown', playing.skip, true);
    return () => {
      clearTimeout(resting);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('keyup', keyUp, true);
      window.removeEventListener('pointerdown', playing.skip, true);
      playing.stop();
      field.destroy();
    };
  }, []);

  const { colors } = themes.cyanotype;
  const looks = {
    '--skip-ground': colors.frame,
    '--skip-hover': colors.frameActive,
    '--skip-ink': colors.frameInk,
  } as CSSProperties;
  return (
    <div
      ref={whole}
      className={css.whole}
      style={looks}
      role="dialog"
      aria-modal="true"
      aria-label={`${PRODUCT.name} opens with a short film without sound. Press any key to skip it.`}
      tabIndex={-1}
    >
      <div ref={picture} className={css.picture} aria-hidden="true">
        <canvas ref={canvas} />
      </div>
      <button type="button" className={css.skip} data-gone={leaving} onClick={() => skip.current()}>
        Skip
      </button>
    </div>
  );
}
