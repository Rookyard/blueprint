import { FilmSlate, FilmStrip } from '@phosphor-icons/react';
import { usePresence } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PRODUCT } from '../../../shared';
import { api } from '../../api';
import { useBackdrop } from '../../app/Backdrop';
import { useProject } from '../../state/project';
import { registerCommands } from '../../workspace/registry';
import css from './Opening.module.css';
import { replayOpening } from './Replay';
import { Show } from './Show';
import { townNow } from './town';
import { behindTheFilm, filmIsOver, rememberOpening, shouldPlayOpening } from './when';

export { replayOpening, shouldPlayOpening };

registerCommands({
  id: 'opening.replay',
  title: 'Play the opening again',
  group: 'Help',
  icon: FilmSlate,
  run: () => replayOpening(),
});
registerCommands({
  id: 'opening.first',
  title: 'Play the very first opening',
  group: 'Help',
  icon: FilmStrip,
  home: true,
  run: async () => {
    // A web page has no screen to take over, so there it plays on the page.
    if (useProject.getState().app.isPreview) replayOpening('first');
    else await api.app.playFirstOpening();
  },
});

/** The window's ink before anything is drawn. The same one as in index.html and main/window.ts. */
const WINDOW_INK = '#0e1628';

/** The first room. Behind the film of the very first start it only waits, on a sky that's already there. */
export function Opening({ onDone }: { onDone: () => void }) {
  const [behind] = useState(behindTheFilm);
  return behind ? <Behind onDone={onDone} /> : <Usual onDone={onDone} />;
}
function Behind({ onDone }: { onDone: () => void }) {
  const next = useRef(onDone);
  next.current = onDone;
  useEffect(() => {
    let here = true;
    const go = () => {
      if (!here) return;
      filmIsOver();
      rememberOpening();
      next.current();
    };
    // The film also ends when nobody can be asked about it.
    api.app.behindFirstOpening().then(go, go);
    return () => {
      here = false;
    };
  }, []);
  return null;
}

/** It hands over to the next room on the same sky, and stays until its last dot is gone. */
function Usual({ onDone }: { onDone: () => void }) {
  const { field, setProjects } = useBackdrop();
  const [present, remove] = usePresence();
  const [plays] = useState(() => shouldPlayOpening());
  const [gone, setGone] = useState(!plays);

  // The town grows with the person's own projects in it, so nothing jumps when home comes in.
  const [town] = useState(townNow);
  useEffect(() => setProjects(town.projects), [setProjects, town]);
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
    <div className={css.opening} data-opening="" style={present ? undefined : { pointerEvents: 'none' }}>
      {present && <h1 className="visually-hidden">{PRODUCT.name}</h1>}
      {present && <div className={css.handle} />}
      <Show field={field} first={town.first} from={WINDOW_INK} onDone={done} onGone={() => setGone(true)} />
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
