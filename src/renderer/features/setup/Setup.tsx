/** The first run: three questions on the same sky as the opening, then straight on to home. */
import { usePresence } from 'motion/react';
import { type CSSProperties, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useBackdrop, useClearSky } from '../../app/Backdrop';
import { beforeClosing } from '../../app/closing';
import { useMotion } from '../../app/motion';
import type { Field } from '../../field';
import { pictureInks } from '../../field/inks';
import { useAgents } from '../../state/agents';
import { useProject } from '../../state/project';
import { changeSettings, settingsNow, useSettings } from '../../state/settings';
import { useTheme } from '../../styles/ThemeProvider';
import { toastError } from '../../ui';
import { AgentStep } from './AgentStep';
import { LookStep } from './LookStep';
import { NameStep } from './NameStep';
import { tidyName } from './name';
import { Progress } from './Progress';
import css from './Setup.module.css';
import { SetWords } from './SetWords';
import { type Place, question, STEPS, type Step, stepAfter, stepBefore } from './steps';

/** How long the words take to leave, how long the goodbye stays, and how long the boxes take to sink. */
const LEAVING = 170;
const GOODBYE = 1500;
const SINKING = 280;

/** A ring of dots runs out over the sky from where an answer was given. */
function ring(field: Field | null, from: Element | null) {
  const sky = field as (Field & { ripple?: (x: number, y: number) => void }) | null;
  const box = from?.getBoundingClientRect();
  if (box) sky?.ripple?.(box.left, box.top + box.height / 2);
}

export function Setup({ onDone }: { onDone: () => void }) {
  const leave = useRef(onDone);
  leave.current = onDone;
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
  /** Skipping leaves the name as it was before: empty the first time, the old one after that. */
  const [nameBefore] = useState(() => (settingsNow().setupDone ? settingsNow().name : ''));
  /** The last question they've seen. Its answers stay in the boxes when they go back. */
  const reached = useRef(0);
  if (place !== 'done') reached.current = Math.max(reached.current, STEPS.indexOf(place));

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

  const { field } = useBackdrop();
  const asked = useRef<HTMLSpanElement>(null);
  useClearSky(asked, place);
  const answerName = (next: string, to: Place) => {
    if (next) ring(field, input.current);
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
    ring(field, document.activeElement);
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
    else if (settingsNow().setupDone) {
      if (draft.current !== null) saveName(draft.current).catch(toastError);
      leave.current();
    }
  }, [go, saveName]);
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
  const shown = useRef(theme);
  useEffect(() => {
    if (shown.current === theme) return;
    shown.current = theme;
    if (!field || target.current !== 'look') return;
    // Under the pointer first: some choices already show themselves while it rests on them.
    const choices = [...(scroller.current?.querySelectorAll('[role="radio"]') ?? [])];
    const choice =
      choices.find((c) => c.matches(':hover')) ??
      choices.find((c) => c === document.activeElement) ??
      choices.find((c) => c.getAttribute('aria-checked') === 'true');
    if (!choice) return;
    const spot = choice.getBoundingClientRect();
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
    let going = false;
    const goHome = () => {
      if (going) return;
      going = true;
      // The words go first, so home's greeting arrives on an empty sky.
      setLeaving(true);
      timers.push(setTimeout(() => leave.current(), LEAVING));
    };
    const timers = [setTimeout(goHome, GOODBYE)];
    const onInput = (e: Event) => {
      if (!(e instanceof KeyboardEvent && e.repeat)) goHome();
    };
    window.addEventListener('keydown', onInput);
    window.addEventListener('pointerdown', onInput);
    return () => {
      for (const t of timers) clearTimeout(t);
      window.removeEventListener('keydown', onInput);
      window.removeEventListener('pointerdown', onInput);
    };
  }, [place]);

  /* Home is already arriving while the boxes sink into the ground. */
  const [here, gone] = usePresence();
  useEffect(() => {
    if (here) return;
    const wait = setTimeout(gone, SINKING);
    return () => clearTimeout(wait);
  }, [here, gone]);

  const away = leaving || !here;
  const words = question(place, saved);
  return (
    <div
      className={css.setup}
      data-place={place}
      data-away={away}
      data-gone={!here}
      style={pictureInks(theme) as CSSProperties}
    >
      <div className={css.drag} aria-hidden="true" />
      <main ref={scroller} className={css.sky}>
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
            <span ref={asked} className={css.asked}>
              <SetWords text={words} leaving={away} />
            </span>
          </h1>
          {place === 'name' && (
            <NameStep
              input={input}
              labelledBy={id}
              name={name}
              onName={write}
              onContinue={() => answerName(tidyName(name), stepAfter('name'))}
              onSkip={() => answerName(nameBefore, stepAfter('name'))}
            />
          )}
          {place === 'look' && <LookStep onContinue={() => go(stepAfter('look'))} />}
          {/* Stays when they go back, so a half-typed key is still there. */}
          {reached.current === STEPS.length - 1 && <AgentStep hidden={place !== 'agent'} onFinish={finish} />}
        </div>
      </main>
      <Progress
        place={place}
        reached={reached.current}
        answers={{ name: place === 'name' ? tidyName(name) : saved, theme: choice, agents }}
        onGo={jump}
      />
    </div>
  );
}
