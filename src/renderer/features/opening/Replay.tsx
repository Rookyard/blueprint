import { useLayoutEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { PRODUCT } from '../../../shared';
import { type Field, FieldView, type TownProject } from '../../field';
import { useProject } from '../../state/project';
import css from './Opening.module.css';
import { Show } from './Show';

export const useReplay = create<{ playing: boolean }>(() => ({ playing: false }));

/** Plays the opening again on top of whatever is open. Nothing underneath closes or changes. */
export const replayOpening = (): void => useReplay.setState({ playing: true });

/** Sits in the backdrop, so it works in every room. */
export function Replay() {
  const playing = useReplay((s) => s.playing);
  return playing ? <Curtain /> : null;
}

function Curtain() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [field, setField] = useState<Field | null>(null);
  const [projects] = useState<TownProject[]>(() =>
    useProject.getState().recent.map((p) => ({ id: p.id, name: p.name, files: p.fileCount })),
  );
  // A modal dialog keeps the keyboard out of the room underneath and gives focus back afterwards.
  // It has to close before it leaves the page, or focus is lost.
  useLayoutEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  const lift = () => {
    const el = dialog.current;
    const away = el?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: 'ease-in' });
    if (!away) useReplay.setState({ playing: false });
    else away.onfinish = () => useReplay.setState({ playing: false });
  };
  return (
    <dialog
      ref={dialog}
      className={css.curtain}
      aria-label={`The ${PRODUCT.name} opening`}
      onCancel={(event) => event.preventDefault()}
    >
      <FieldView className={css.paper} projects={projects} onReady={setField} />
      <Show field={field} onDone={() => {}} onGone={lift} />
    </dialog>
  );
}
