/**
 * Making a project, over the whole window. Left the building site, right the questions. Every answer runs
 * a wire into the picture, and with "Create project" the building is set down in the town while the project
 * opens behind it.
 */
import { ArrowLeft } from '@phosphor-icons/react';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AppError, type Baseplate } from '../../../shared';
import { api } from '../../api';
import { settleEverything } from '../../app/closing';
import { useAgents } from '../../state/agents';
import { sayFolder, useProject } from '../../state/project';
import { useSettings } from '../../state/settings';
import { askPerson, Button, cx, Select, TextField, toastError, Working } from '../../ui';
import { rememberFocus } from '../../ui/focus-back';
import { connectAgent } from '../agents/public';
import { type Arrival, arrive, pickPlace } from '../home/public';
import { Language, type Picked } from './Language';
import css from './NewProject.module.css';
import { Start, type StartOn } from './Start';
import { type Plan, Site, setDown } from './site';
import { closeNewProject, useNewProject } from './store';

export function NewProjectPage() {
  const arrival = useNewProject((s) => s.arrival);
  return arrival && createPortal(<Page arrival={arrival} />, document.body);
}

type Problem = { at: 'name' | 'place' | 'all'; message: string; hint?: string };
const inWords = (problem: { message: string; hint?: string }) =>
  [problem.message, problem.hint].filter(Boolean).join(' ');
const ABOUT_THE_PLACE = ['no-folder', 'no-access', 'disk-full', 'offline'];
const ABOUT_THE_NAME = ['bad-name', 'name-taken', 'path-too-long'];
const problemFrom = (error: AppError): Problem => ({
  at: ABOUT_THE_NAME.includes(error.code) ? 'name' : ABOUT_THE_PLACE.includes(error.code) ? 'place' : 'all',
  message: error.message,
  hint: error.hint,
});
const freshId = () =>
  [...crypto.getRandomValues(new Uint8Array(8))].map((n) => n.toString(16).padStart(2, '0')).join('');

/** What's wrong with this name in this place, a moment after the last key. */
function useCheck(parent: string, name: string) {
  const [found, setFound] = useState<{ problem: Problem | null; id: string | null }>({
    problem: null,
    id: null,
  });
  useEffect(() => {
    if (!name || !parent) return setFound({ problem: null, id: null });
    let late = false;
    const timer = setTimeout(async () => {
      try {
        const { problem, id } = await api.projects.checkNew({ parent, name });
        if (!late) setFound({ problem: problem && { at: 'name', ...problem }, id });
      } catch {
        // Making it asks again, and says what's wrong.
      }
    }, 140);
    return () => {
      late = true;
      clearTimeout(timer);
    };
  }, [parent, name]);
  return found;
}

function Page({ arrival }: { arrival: Arrival }) {
  const preview = useProject((s) => s.app.isPreview);
  const connected = useAgents((s) => s.connected);
  const defaultId = useSettings((s) => s.agents.defaultAgentId);
  const [fresh] = useState(freshId);
  const [typed, setName] = useState('');
  const [parent, setParent] = useState('');
  const [language, setLanguage] = useState<Picked>(undefined);
  const [start, setStart] = useState<StartOn>(null);
  const [message, setMessage] = useState(arrival.message ?? '');
  const [agentId, setAgentId] = useState<string | null>(null);
  const [plates, setPlates] = useState<Baseplate[]>([]);
  /** The place is there from the start. It counts as an answer once someone went past it or changed it. */
  const [placed, setPlaced] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  /** The questions are folded away, and the picture has the window. */
  const [away, setAway] = useState(false);
  const [busy, setBusy] = useState(false);

  const page = useRef<HTMLDivElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const languageField = useRef<HTMLInputElement>(null);
  const startHost = useRef<HTMLDivElement>(null);
  const messageField = useRef<HTMLTextAreaElement>(null);
  const createButton = useRef<HTMLButtonElement>(null);
  const title = useId();
  const messageId = useId();

  const name = typed.trim();
  const checked = useCheck(parent, name);
  const wrong = problem ?? (name ? checked.problem : null);
  const ofLanguage = plates.filter((plate) => plate.language === language);
  const agent =
    connected.find((a) => a.id === agentId) ?? connected.find((a) => a.id === defaultId) ?? connected[0];
  const onPlate = start !== null && start !== 'none' && ofLanguage.some((plate) => plate.id === start);

  const plan = useMemo(
    (): Plan => ({
      id: checked.id ?? fresh,
      name,
      language: language ?? null,
      baseplate: onPlate,
      message: message.trim(),
      settled: {
        name: name !== '' && !wrong,
        place: placed && parent !== '',
        language: language !== undefined,
        baseplate: start !== null,
        message: message.trim() !== '',
      },
    }),
    [checked.id, fresh, name, language, onPlate, message, wrong, placed, parent, start],
  );

  useEffect(() => {
    api.projects.newProjectPlace().then(setParent).catch(toastError);
    api.projects.baseplates().then(setPlates).catch(toastError);
  }, []);

  // While it's open, nothing behind it can be reached. Closing gives the keyboard back.
  const [back] = useState(() => rememberFocus());
  useEffect(() => {
    // The menu this was picked from holds on to the keyboard until it's gone.
    let looks = 16;
    let timer: ReturnType<typeof setTimeout>;
    const take = () => {
      if (!page.current?.contains(document.activeElement)) nameField.current?.focus();
      if (looks-- > 0) timer = setTimeout(take, 25);
    };
    take();
    return () => {
      clearTimeout(timer);
      setTimeout(back);
    };
  }, [back]);
  useEffect(() => {
    const behind = document.getElementById('root');
    if (!behind || away) return;
    behind.inert = true;
    return () => {
      behind.inert = false;
    };
  }, [away]);

  const leave = async () => {
    if (busy) return;
    if (name || (message.trim() && message !== arrival.message)) {
      const answer = await askPerson({
        title: name ? `Leave without making ${name}?` : 'Leave without making a project?',
        text: 'What you typed here is gone then.',
        art: 'project',
        yes: 'Leave',
        no: 'Stay here',
      });
      if (answer !== 'yes') return;
    }
    closeNewProject();
  };

  const say = (next: Problem) => {
    setProblem(next);
    const field = { name: nameField, place: null, all: createButton }[next.at];
    // Once it's back in sight, and reachable again.
    requestAnimationFrame(() => field?.current?.focus());
  };
  const create = async () => {
    if (busy) return;
    if (!name) return say({ at: 'name', message: 'It needs a name first.' });
    setProblem(null);
    setBusy(true);
    try {
      const check = await api.projects.checkNew({ parent, name });
      if (check.problem) return say({ at: 'name', ...check.problem });
      if (!(await settleEverything())) return;
      const first = ofLanguage[0];
      const making = api.projects.create({
        parent,
        name,
        id: plan.id,
        ...(onPlate
          ? { start: { baseplate: start, files: 'all' } as const }
          : first && start === 'none'
            ? { start: { baseplate: first.id, files: 'ignore' } as const }
            : {}),
      });
      setAway(true);
      // The picture is only a picture: whatever happens to it, the project is there.
      const picture = setDown({ plan, ready: making }).catch((error) =>
        console.error('[new project] the picture stopped:', error),
      );
      await making;
      const words = message.trim();
      // Its first conversation starts behind the picture.
      arrive(words ? { ...arrival, message: words, agentId: agent?.id } : arrival);
      await picture;
      closeNewProject();
    } catch (error) {
      setAway(false);
      if (error instanceof AppError) say(problemFrom(error));
      else {
        console.error(error);
        say({ at: 'all', message: "The project couldn't be made.", hint: 'Try it again.' });
      }
    } finally {
      setBusy(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Menus of this page are drawn elsewhere, and their keys are their own.
    if (event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      void leave();
    } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void create();
    } else if (event.key === 'Tab') stayInside(event);
  };

  const slash = parent.includes('\\') ? '\\' : '/';
  const place = sayFolder(parent.replace(/[\\/]+$/, ''));
  return (
    <div
      ref={page}
      role="dialog"
      aria-modal="true"
      aria-labelledby={title}
      tabIndex={-1}
      className={css.page}
      data-state="open"
      data-away={away || undefined}
      onKeyDown={onKeyDown}
    >
      <div className={css.site} aria-hidden="true">
        <Site plan={plan} />
      </div>
      <div className={cx(css.bar, 'on-frame')} inert={away}>
        <Button look="quiet" icon={ArrowLeft} onClick={() => void leave()}>
          Back
        </Button>
      </div>
      <form
        className={css.ask}
        inert={away}
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <Edge />
        <div className={css.column}>
          <h1 id={title} className="voice">
            New project
          </h1>

          <Question done={plan.settled.name} className={css.name}>
            <TextField
              ref={nameField}
              label="Name"
              placeholder="Bird book"
              value={typed}
              maxLength={120}
              onChange={(event) => {
                setName(event.target.value);
                setProblem(null);
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.ctrlKey || event.metaKey) return;
                event.preventDefault();
                if (event.nativeEvent.isComposing) return;
                if (!name) return say({ at: 'name', message: 'It needs a name first.' });
                if (wrong) return;
                setPlaced(true);
                languageField.current?.focus();
              }}
              problem={wrong?.at === 'name' ? inWords(wrong) : undefined}
            />
          </Question>

          <Question done={plan.settled.place}>
            <div className={css.where}>
              <span className={css.label}>Where it goes</span>
              <output className="selectable" title={`${place}${slash}${name}`}>
                <span>{place}</span>
                <b>
                  {slash}
                  {name || '…'}
                </b>
              </output>
              {!preview && (
                <Button
                  onClick={() =>
                    void pickPlace().then((next) => {
                      if (!next) return;
                      setParent(next);
                      setPlaced(true);
                      setProblem(null);
                    })
                  }
                >
                  Change
                </Button>
              )}
            </div>
            {wrong?.at === 'place' && (
              <p className={css.problem} role="alert">
                {inWords(wrong)}
              </p>
            )}
          </Question>

          <Question done={plan.settled.language} onReach={() => setPlaced(true)}>
            <Language
              field={languageField}
              picked={language}
              onPick={(next) => {
                setLanguage(next);
                // "No" stays "No". A yes was about the files of the language before.
                setStart((now) => {
                  const own = plates.filter((plate) => plate.language === next);
                  if (now === null || (now === 'none' && own.length > 0)) return now;
                  return now !== 'none' ? (own[0]?.id ?? null) : null;
                });
              }}
              onNext={() =>
                (startHost.current?.querySelector<HTMLElement>('button') ?? messageField.current)?.focus()
              }
            />
          </Question>

          <Question done={plan.settled.baseplate} onReach={() => setPlaced(true)}>
            <Start
              host={startHost}
              language={language}
              plates={ofLanguage}
              value={start}
              onChange={setStart}
              onNext={() => messageField.current?.focus()}
            />
          </Question>

          <Question done={plan.settled.message} className={css.message} onReach={() => setPlaced(true)}>
            <div className={css.head}>
              <label htmlFor={messageId} className={css.label}>
                {connected.length === 1 && agent ? `Message to ${agent.name}` : 'Message to your agent'}
              </label>
              {connected.length > 1 && agent && (
                <Select
                  label="Who gets it"
                  value={agent.id}
                  onChange={setAgentId}
                  options={connected.map((a) => ({ value: a.id, label: a.name }))}
                />
              )}
              {!agent && (
                <Button look="quiet" onClick={connectAgent}>
                  Connect one
                </Button>
              )}
            </div>
            <textarea
              ref={messageField}
              id={messageId}
              rows={2}
              value={message}
              placeholder="Make a page that shows the birds near me"
              aria-describedby={`${messageId}-about`}
              onChange={(event) => setMessage(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.metaKey) return;
                if (event.nativeEvent.isComposing) return;
                // The same as in the chat: Shift starts a new line.
                event.preventDefault();
                createButton.current?.focus();
              }}
            />
            <small id={`${messageId}-about`}>
              {agent
                ? `${agent.name} starts on this when the project opens.`
                : 'It waits in the chat until you connect an agent.'}
            </small>
          </Question>

          <div className={css.actions}>
            <div role="status">
              {busy && <Working kind="write" label="Making the project" />}
              {wrong?.at === 'all' && <p className={css.problem}>{inWords(wrong)}</p>}
            </div>
            <Button
              ref={createButton}
              look="primary"
              size="l"
              type="submit"
              disabled={busy}
              waits={!name && 'Type a name first'}
            >
              Create project
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}

/** One question, with a port that sends a wire into the picture once there's an answer. */
function Question({
  done,
  className,
  onReach,
  children,
}: {
  done: boolean;
  className?: string;
  /** The keyboard or a press got here. */
  onReach?: () => void;
  children: ReactNode;
}) {
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only notices that someone got here
    <div className={cx(css.question, className)} data-done={done || undefined} onFocus={onReach}>
      <i className={css.port} aria-hidden="true" />
      {children}
    </div>
  );
}
/** Where the picture ends: every other dot, like the shadow of a dialog. */
function Edge() {
  const id = useId();
  return (
    <svg className={css.edge} aria-hidden="true">
      <pattern id={id} width="8" height="8" patternUnits="userSpaceOnUse">
        <path d="M4 0h4v4h-4zM0 4h4v4h-4z" />
      </pattern>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  );
}

const REACHABLE =
  'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]';
/** Tab goes round in here, and never to the window's own things behind it. */
function stayInside(event: KeyboardEvent<HTMLDivElement>) {
  const all = [...event.currentTarget.querySelectorAll<HTMLElement>(REACHABLE)].filter(
    (one) => one.tabIndex >= 0,
  );
  const [first, last] = [all[0], all.at(-1)];
  const at = document.activeElement;
  if (event.shiftKey ? at !== first && at !== event.currentTarget : at !== last) return;
  event.preventDefault();
  (event.shiftKey ? last : first)?.focus();
}
