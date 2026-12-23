import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { PRODUCT } from '../../../shared';
import { useMotion } from '../../app/motion';
import { type Field, FieldView } from '../../field';
import { useTheme } from '../../styles/ThemeProvider';
import css from './Opening.module.css';
import { Show } from './Show';
import { townNow } from './town';

/** Few people ever see it from here, so it isn't loaded with the rest. */
const FirstOpening = lazy(() => import('./first/FirstOpening').then((m) => ({ default: m.FirstOpening })));

type Which = 'usual' | 'first';
const useReplay = create<{ playing: Which | null }>(() => ({ playing: null }));
const stop = () => useReplay.setState({ playing: null });

/**
 * Plays the opening again on top of whatever is open. Nothing underneath closes or changes. The first one
 * plays here only in the preview: the app has a window for it that covers the whole screen.
 */
export const replayOpening = (which: Which = 'usual'): void => useReplay.setState({ playing: which });

/** Sits in the backdrop, so it works in every room. */
export function Replay() {
  const playing = useReplay((s) => s.playing);
  return playing ? <Curtain key={playing} which={playing} /> : null;
}

function Curtain({ which }: { which: Which }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [field, setField] = useState<Field | null>(null);
  const [open, setOpen] = useState(false);
  const [town] = useState(townNow);
  // A modal dialog keeps the keyboard out of the room underneath and gives focus back afterwards.
  // It has to close before it leaves the page, or focus is lost.
  useLayoutEffect(() => {
    const el = dialog.current;
    el?.showModal();
    // A closed dialog has no size, and the picture needs to know its own from the start.
    setOpen(true);
    return () => el?.close();
  }, []);
  const lift = () => {
    const el = dialog.current;
    const away = el?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: 'ease-in' });
    if (!away) stop();
    else away.onfinish = stop;
  };
  const { theme } = useTheme();
  const motion = useMotion();
  if (which === 'first')
    return (
      <dialog ref={dialog} className={css.curtain} onCancel={(event) => event.preventDefault()}>
        {open && (
          <Suspense>
            <FirstOpening
              theme={theme}
              calm={motion.calm || !motion.liveArt}
              place={() => ({ x: 0, y: 0, width: innerWidth, height: innerHeight, corner: 0 })}
              ready={() => true}
              onCovered={() => {}}
              onLanding={() => {}}
              onGone={stop}
            />
          </Suspense>
        )}
      </dialog>
    );
  return (
    <dialog
      ref={dialog}
      className={css.curtain}
      aria-label={`The ${PRODUCT.name} opening`}
      onCancel={(event) => event.preventDefault()}
    >
      {open && <FieldView className={css.paper} projects={town.projects} onReady={setField} />}
      <Show field={field} first={town.first} onDone={() => {}} onGone={lift} />
    </dialog>
  );
}
