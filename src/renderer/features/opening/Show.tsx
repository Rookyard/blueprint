import { useLayoutEffect, useRef } from 'react';
import { PRODUCT } from '../../../shared';
import { api } from '../../api';
import { useMotion } from '../../app/motion';
import type { Field } from '../../field';
import { useTheme } from '../../styles/ThemeProvider';
import css from './Opening.module.css';
import { openingInks, type Playing, play } from './play';

interface Props {
  /** The project whose house lights up first. */
  first?: string;
  /** The picture it plays on. Null for the first moment. */
  field: Field | null;
  /** The very first ink. Without it, the opening starts on its own. */
  from?: string;
  onDone: () => void;
  onGone: () => void;
}

const only = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'NumLock', 'ScrollLock']);

/** The performance itself. Any key, click or tap takes it to the end. */
export function Show({ field, first, from, onDone, onGone }: Props) {
  const stage = useRef<HTMLDivElement>(null);
  const { theme } = useTheme();
  const motion = useMotion();
  const calm = motion.calm || !motion.liveArt;
  // The show keeps the theme and the callbacks it started with.
  const start = useRef({ theme, calm, first, from, onDone, onGone });

  // Before the browser paints: a moment later, the finished sky would flash up before the empty page.
  useLayoutEffect(() => {
    if (!field || !stage.current) return;
    const { theme, calm, first, from, onDone, onGone } = start.current;
    let gone = false;
    // The native window buttons belong to the picture while it plays. The theme colors them first.
    const inks = openingInks(theme);
    const { colors, sky } = theme;
    const buttons = (background: string, symbols: string) =>
      void api.app.setTitleBar({ background, symbols });
    const bar = setTimeout(() => buttons(inks.paper, inks.line), 30);
    const playing: Playing = play({
      stage: stage.current,
      field,
      theme,
      calm,
      name: PRODUCT.name,
      first,
      from,
      onSky: () => {
        clearTimeout(bar);
        buttons(sky.bands[0] ?? colors.frame, colors.frameInk);
      },
      onDone,
      onGone: () => {
        gone = true;
        onGone();
      },
    });

    // The key that skips belongs to the opening. It must not type into the next room while it's held.
    let skippedWith = '';
    const key = (event: KeyboardEvent) => {
      if (skippedWith && event.key === skippedWith && event.repeat) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (gone || only.has(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
      if (skippedWith) return;
      skippedWith = event.key;
      event.preventDefault();
      event.stopPropagation();
      playing.skip();
    };
    const keyUp = (event: KeyboardEvent) => {
      if (event.key !== skippedWith) return;
      event.preventDefault();
      event.stopPropagation();
      if (gone) letGo();
      skippedWith = '';
    };
    const press = (event: PointerEvent) => {
      if (!gone) playing.skip(field.pointFrom(event.clientX, event.clientY));
    };
    const letGo = () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('keyup', keyUp, true);
      window.removeEventListener('pointerdown', press, true);
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('keyup', keyUp, true);
    window.addEventListener('pointerdown', press, true);
    return () => {
      clearTimeout(bar);
      buttons(colors.frame, colors.frameInk);
      playing.stop();
      if (skippedWith) setTimeout(letGo, 700);
      else letGo();
    };
  }, [field]);

  return (
    <>
      {!field && <div className={css.paper} style={{ background: from ?? openingInks(theme).paper }} />}
      <div ref={stage} className={css.stage} aria-hidden="true" />
    </>
  );
}
