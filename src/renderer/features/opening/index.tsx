import { FilmSlate } from '@phosphor-icons/react';
import { usePresence } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PRODUCT } from '../../../shared';
import { useBackdrop } from '../../app/Backdrop';
import { useProject } from '../../state/project';
import { registerCommands } from '../../workspace/registry';
import css from './Opening.module.css';
import { replayOpening } from './Replay';
import { Show } from './Show';
import { rememberOpening, shouldPlayOpening } from './when';

export { replayOpening, shouldPlayOpening };

registerCommands({
  id: 'opening.replay',
  title: 'Play the opening again',
  group: 'Help',
  icon: FilmSlate,
  run: replayOpening,
});

/** The window's ink before anything is drawn. The same one as in index.html and main/window.ts. */
const WINDOW_INK = '#0e1628';

/** The first room. It hands over to the next one on the same sky, and stays until its last dot is gone. */
export function Opening({ onDone }: { onDone: () => void }) {
  const { field, setProjects } = useBackdrop();
  const [present, remove] = usePresence();
  const [plays] = useState(() => shouldPlayOpening());
  const [gone, setGone] = useState(!plays);

  // The town grows with the person's own projects in it, so nothing jumps when home comes in.
  useEffect(() => {
    const { recent } = useProject.getState();
    setProjects(recent.map((p) => ({ id: p.id, name: p.name, files: p.fileCount })));
  }, [setProjects]);
  useEffect(() => {
    if (!present && gone) {
      if (plays) focusNextRoom();
      remove();
    }
  }, [present, gone, plays, remove]);

  const next = useRef(onDone);
  next.current = onDone;
  const done = useCallback(() => {
    rememberOpening();
    next.current();
  }, []);

  if (!plays) return null;
  return (
    <div className={css.opening} data-opening="">
      {present && <h1 className="visually-hidden">{PRODUCT.name}</h1>}
      {present && <div className={css.handle} />}
      <Show field={field} from={WINDOW_INK} onDone={done} onGone={() => setGone(true)} />
    </div>
  );
}

/** Someone using a keyboard or a screen reader starts at the next room's heading, unless it chose better. */
function focusNextRoom() {
  if (document.activeElement && document.activeElement !== document.body) return;
  const heading = document.querySelector<HTMLElement>('h1:not([data-opening] h1)');
  if (!heading) return;
  heading.tabIndex = -1;
  heading.style.outline = 'none';
  heading.focus({ preventScroll: true });
}
