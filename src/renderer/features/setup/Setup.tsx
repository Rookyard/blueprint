/** The first run: three questions on the same sky as the opening, then straight on to home. */
import { usePresence } from 'motion/react';
import { type CSSProperties, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useBackdrop } from '../../app/Backdrop';
import { beforeClosing } from '../../app/closing';
import { useMotion } from '../../app/motion';
import { useAgents } from '../../state/agents';
import { useProject } from '../../state/project';
import { changeSettings, settingsNow, useSettings } from '../../state/settings';
import { useTheme } from '../../styles/ThemeProvider';
import { toastError } from '../../ui';
import { AgentStep } from './AgentStep';
import { pictureInks } from './inks';
import { LookStep } from './LookStep';
import { NameStep } from './NameStep';
import { tidyName } from './name';
import { Progress } from './Progress';
import css from './Setup.module.css';
import { SetWords } from './SetWords';
import { type Place, question, STEPS, type Step, stepAfter, stepBefore } from './steps';

/** How long the words take to leave, and how long the goodbye stays. */
const LEAVING = 170;
const GOODBYE = 1500;

export function Setup({ onDone }: { onDone: () => void }) {
  const { theme } = useTheme();
  const { calm } = useMotion();
  const saved = useSettings((s) => s.name);
  const choice = useSettings((s) => s.appearance.theme);
  const agents = useAgents((s) => s.connected);

  const [place, setPlace] = useState<Place>(() => settingsNow().setupStep);
  const [leaving, setLeaving] = useState(false);
  const [name, setName] = useState(
    () => settingsNow().name || (useProject.getState().app.suggestedName ?? ''),
  );
  const seenAgents = useRef(false);
  if (place === 'agent') seenAgents.current = true;

  const id = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const input = useRef<HTMLInputElement>(null);

  /* Moving between questions. The last place asked for wins, however fast the keys come. */
  const target = useRef<Place>(place);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const go = useCallback(
    (to: Place) => {
      if (to === target.current) return;
      const moving = timer.current !== undefined;
      target.current = to;
      if (moving) return;
      setLeaving(true);
      timer.current = setTimeout(
        () => {
          timer.current = undefined;
          setPlace(target.current);
          setLeaving(false);
        },
        calm ? 90 : LEAVING,
      );
    },
    [calm],
  );
  useEffect(() => () => clearTimeout(timer.current), []);

  /* Saving as they go. Typing waits for a pause, everything else saves at once. */
  const draft = useRef<string | null>(null);
  const saveName = useCallback(async (next: string) => {
    draft.current = null;
    if (next !== settingsNow().name) await changeSettings({ name: next });
  }, []);
  const write = (next: string) => {
    setName(next);
    draft.current = tidyName(next);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: every new letter starts the wait again
  useEffect(() => {
    if (draft.current === null) return;
    const wait = setTimeout(() => {
      if (draft.current !== null) saveName(draft.current).catch(toastError);
    }, 500);
    return () => clearTimeout(wait);
  }, [name, saveName]);
  useEffect(
    () =>
      beforeClosing(async () => {
        // Nothing here is worth keeping a window open for.
        if (draft.current !== null) await saveName(draft.current).catch(() => {});
        return true;
      }),
    [saveName],
  );
  useEffect(() => {
    if (place !== 'done' && settingsNow().setupStep !== place) {
      changeSettings({ setupStep: place }).catch(toastError);
    }
  }, [place]);

  const answerName = (next: string, to: Place) => {
    saveName(next).catch(toastError);
    go(to);
  };
  const jump = (to: Step) => {
    if (target.current === 'done') return;
    if (target.current === 'name' && to !== 'name') answerName(tidyName(name), to);
    else go(to);
  };
  const finish = async () => {
    await changeSettings({ setupDone: true, setupStep: 'name' });
    go('done');
  };

  /* Each new question gets the keyboard, which also has it read aloud. */
  const pristine = useRef(true);
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
    if (place === 'name') {
      input.current?.focus({ preventScroll: true });
      // A suggested name is selected, so typing replaces it and Enter keeps it.
      if (pristine.current) input.current?.select();
    } else heading.current?.focus({ preventScroll: true });
    pristine.current = false;
  }, [place]);

  const back = useCallback(() => {
    const now = target.current;
    if (now === 'done') return;
    const before = stepBefore(now);
    if (before) go(before);
    // Someone who came back to look around again can simply leave.
    else if (settingsNow().setupDone) onDone();
  }, [go, onDone]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
      const active = document.activeElement;
      // Leaving a field with a half-typed key in it comes first.
      if (target.current === 'agent' && active instanceof HTMLInputElement) heading.current?.focus();
      else back();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [back]);

  /* A new sky starts printing at the choice that was made, instead of in the middle. */
  const { field } = useBackdrop();
  const shown = useRef(theme);
  useEffect(() => {
    if (shown.current === theme) return;
    shown.current = theme;
    const spot = document.activeElement?.getBoundingClientRect();
    if (!field || !spot || target.current !== 'look') return;
    field.setSky(theme.sky, {
      wipe: 'spread',
      origin: {
        x: (spot.left + spot.width / 2) / window.innerWidth,
        y: (spot.top + spot.height / 2) / window.innerHeight,
      },
    });
  }, [theme, field]);

  /* The goodbye. Any key or click goes on sooner. */
  useEffect(() => {
    if (place !== 'done') return;
    const wait = setTimeout(onDone, GOODBYE);
    const now = (e: Event) => {
      if (!(e instanceof KeyboardEvent && e.repeat)) onDone();
    };
    window.addEventListener('keydown', now);
    window.addEventListener('pointerdown', now);
    return () => {
      clearTimeout(wait);
      window.removeEventListener('keydown', now);
      window.removeEventListener('pointerdown', now);
    };
  }, [place, onDone]);

  /* Home arrives while these last words leave. */
  const [here, gone] = usePresence();
  useEffect(() => {
    if (here) return;
    const wait = setTimeout(gone, 260);
    return () => clearTimeout(wait);
  }, [here, gone]);

  const away = leaving || !here;
  const words = question(place, saved);
  return (
    <div
      className={css.setup}
      data-place={place}
      data-away={away}
      style={pictureInks(theme) as CSSProperties}
    >
      <div className={css.drag} aria-hidden="true" />
      <div ref={scroller} className={css.sky}>
        <div className={css.page}>
          <h1
            key={place}
            ref={heading}
            id={id}
            tabIndex={-1}
            className={css.question}
            data-long={words.length > 30}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.repeat && place === 'look') go('agent');
            }}
          >
            {place !== 'done' && (
              <span className="visually-hidden">
                {`Step ${STEPS.indexOf(place) + 1} of ${STEPS.length}. `}
              </span>
            )}
            <SetWords text={words} leaving={away} />
          </h1>
          {place === 'name' && (
            <NameStep
              input={input}
              labelledBy={id}
              name={name}
              onName={write}
              onContinue={() => answerName(tidyName(name), stepAfter('name'))}
              onSkip={() => answerName('', stepAfter('name'))}
            />
          )}
          {place === 'look' && <LookStep onContinue={() => go(stepAfter('look'))} />}
          {seenAgents.current && <AgentStep hidden={place !== 'agent'} onFinish={finish} />}
        </div>
      </div>
      <Progress
        place={place}
        answers={{ name: place === 'name' ? tidyName(name) : saved, theme: choice, agents }}
        onGo={jump}
      />
    </div>
  );
}
