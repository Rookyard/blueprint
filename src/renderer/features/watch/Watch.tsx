/** "Watch your agent build": the exact thing an agent is on, not the whole project. */
import { ArrowsOut, DotsThree, HandPalm } from '@phosphor-icons/react';
import { type KeyboardEvent, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AgentSession, ToolKind } from '../../../shared';
import { api } from '../../api';
import { useMotion } from '../../app/motion';
import { useAgents } from '../../state/agents';
import { changeSettings, useSettings } from '../../state/settings';
import { Button, cx, IconButton, Menu, type MenuItem, toastError, When, Working } from '../../ui';
import { beforeAnswering, showSession } from '../chat/public';
import { followAgain, followWho, lookBack, type Scene, useWatch, watchBig } from './engine';
import { Idle } from './Idle';
import type { Place } from './locate';
import { ReplayView } from './ReplayView';
import { changedMarks, clipOf, placeWhile, textAt } from './replay';
import { Around, Code, Headline, type Marks, Output, Slide, Travelled } from './Stage';
import { Summary } from './Summary';
import {
  direction,
  isBusy,
  sayScene,
  useAgent,
  useDoing,
  useItems,
  useShownSession,
  useStepPlace,
  useStepPlaces,
  useTurn,
  WAITING,
} from './scenes';
import { openAsk, type Step } from './steps';
import { sayStep, Trail } from './Trail';
import css from './Watch.module.css';
import { count, type Saying, sayDone, sayNow, sentence } from './words';

const mark = (doing: ToolKind): 'write' | 'read' | 'run' | 'think' => {
  if (doing === 'edit' || doing === 'note' || doing === 'move' || doing === 'delete') return 'write';
  if (doing === 'read' || doing === 'search' || doing === 'fetch') return 'read';
  return doing === 'run' ? 'run' : 'think';
};

export function Watch({ visible, big = false }: { visible: boolean; big?: boolean }) {
  const session = useShownSession();
  const turn = useTurn(session?.id ?? null);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !useWatch.getState().back) return;
    e.stopPropagation();
    lookBack(null);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape goes back to now from anywhere inside
    <div className={cx(css.watch, big && css.big)} data-watch tabIndex={-1} onKeyDown={onKeyDown}>
      <Agents shown={session?.id ?? null} />
      <Asks shown={session?.id ?? null} />
      {session && turn && (turn.steps.length > 0 || isBusy(session)) ? (
        <Following key={session.id} session={session} visible={visible} big={big} />
      ) : (
        <Idle visible={visible} />
      )}
    </div>
  );
}

const NO_STEPS: Step[] = [];
const backToNow = () => (useWatch.getState().held ? followAgain() : lookBack(null));

function Following({ session, visible, big }: { session: AgentSession; visible: boolean; big: boolean }) {
  const agent = useAgent(session.agentId);
  const turn = useTurn(session.id);
  const { scene, from, moves, passing, held, back, replaying } = useWatch();
  const focus = useAgents((s) => s.focus[session.id]);
  const [playingStep, setPlayingStep] = useState<string | null>(null);
  const live = scene?.sessionId === session.id ? scene : null;
  const steps = turn?.steps ?? NO_STEPS;
  const places = useStepPlaces(steps);
  const looking = steps.find((s) => s.id === back?.id) ?? null;
  const onStep = useCallback((id: string) => setPlayingStep(id), []);
  const nowLine = useDoing(session);
  // What's still going on is the first line already.
  const past = useMemo(() => steps.filter((s) => s.status === 'done' || s.status === 'failed'), [steps]);
  if (!turn) return null;

  // On screen the trail and the headline agree, also in the moment before the view moves on.
  const here = live && focus && !held && !looking && session.status !== 'asking';
  const ended = Boolean(turn.end) && !isBusy(session);
  const isReplaying = replaying === turn.id && ended;
  let body = null;
  if (isReplaying) {
    body = <ReplayView turn={turn} color={agent.color} visible={visible} onStep={onStep} />;
  } else if (looking) {
    body = <LookBack step={looking} color={agent.color} tools={<Tools big={big} />} />;
  } else if (ended) {
    body = <Summary session={session} turn={turn} tools={<Tools big={big} />} />;
  } else {
    body = (
      <Live
        scene={live}
        from={from}
        moves={moves}
        doing={focus?.doing ?? null}
        asking={session.status === 'asking'}
        passing={passing}
        color={agent.color}
        steps={steps}
        big={big}
      />
    );
  }

  return (
    <>
      {held && !ended && <Held name={agent.name} now={nowLine} />}
      {looking && !isReplaying && (
        <div className={css.bar}>
          <span>
            Looking back
            {!ended && (
              <small>
                {agent.name}: {nowLine}
              </small>
            )}
          </span>
          <Button look="quiet" onClick={() => lookBack(null)}>
            {ended ? 'Back to the summary' : 'Back to now'}
          </Button>
        </div>
      )}
      <div className={css.body}>{body}</div>
      <Trail
        steps={ended ? steps : past}
        places={places}
        current={isReplaying ? playingStep : (looking?.id ?? null)}
        live={ended ? undefined : here ? sentence(sayScene(live)) : nowLine}
        color={agent.color}
        onPick={lookBack}
        onLive={backToNow}
      />
    </>
  );
}

/** The newest words, but never more than once in this many milliseconds. For reading out loud. */
function useUnhurried(words: string, pause: number): string {
  const [said, setSaid] = useState('');
  const last = useRef(Number.NEGATIVE_INFINITY);
  useEffect(() => {
    if (words === said) return;
    const wait = Math.max(0, last.current + pause - performance.now());
    const timer = setTimeout(() => {
      last.current = performance.now();
      setSaid(words);
    }, wait);
    return () => clearTimeout(timer);
  }, [words, said, pause]);
  return said;
}

function Live({
  scene,
  from,
  moves,
  doing,
  asking,
  passing,
  color,
  steps,
  big,
}: {
  scene: Scene | null;
  from: Scene | null;
  moves: number;
  /** Null while it isn't on anything. */
  doing: ToolKind | null;
  asking: boolean;
  passing: number;
  color: string;
  steps: Step[];
  big: boolean;
}) {
  const liveTyping = useSettings((s) => s.watch.liveTyping);
  const reach = useSettings((s) => s.watch.reach);
  const place = scene?.place ?? null;
  // The agent went on while the view held still.
  const away = useWatch((s) => {
    const at = scene && s.at[scene.sessionId]?.place;
    return s.held && Boolean(at) && at?.symbolId !== place?.symbolId;
  });
  const about = scene && { ...scene, path: place?.path, name: place?.name, isNew: place?.isNew };
  const say = (): Saying => {
    if (asking) return { verb: WAITING, what: '' };
    if (!about) return { verb: 'Getting started', what: '' };
    if (away) return sayDone(about);
    // The trail says it's thinking. The headline still names the code on the stage.
    if (doing === null && about.finished) return sayDone(about);
    if (doing === null) return { verb: 'Working out what’s next', what: '' };
    if (passing > 2) return { verb: 'Looking around quickly', what: '' };
    return sayNow(about);
  };
  const saying = say();
  // A question is told to the whole window already, by `AgentsAloud`.
  const aloud = useUnhurried(scene && !asking ? sentence(saying) : '', 10_000);
  const pan = scene ? direction(from, scene) : 'none';
  const running = steps.findLast((s) => s.doing === 'run');
  return (
    <div className={css.sheet}>
      <Headline
        saying={saying}
        place={place}
        busy={asking || away ? null : scene && doing ? mark(scene.doing) : 'think'}
        color={color}
      >
        <Tools big={big} />
      </Headline>
      <p className="visually-hidden" aria-live="polite">
        {aloud}
      </p>
      <div className={css.stage}>
        <Slide id={moves} pan={pan}>
          {place && scene ? (
            <>
              {/* The small blueprint below draws the same wire, so it's only here without one. */}
              {reach === 0 && <Travelled from={from?.place ?? null} to={place} color={color} />}
              <Writing place={place} scene={scene} liveTyping={liveTyping} />
            </>
          ) : scene?.command ? (
            <Output
              title={sayNow({ doing: 'run', title: scene.command }).what}
              text={asking ? undefined : running?.output}
              running={running ? running.status === 'running' : true}
              waiting={asking}
            />
          ) : (
            <div className={css.waiting}>
              <Working kind="think" />
            </div>
          )}
        </Slide>
      </div>
      <Around
        place={place}
        from={from?.place}
        text={liveTyping ? scene?.text : undefined}
        boxes={scene?.boxes}
        color={color}
      />
    </div>
  );
}

function Writing({ place, scene, liveTyping }: { place: Place; scene: Scene; liveTyping: boolean }) {
  const { calm } = useMotion();
  const { text, before = null, finished, whole } = scene;
  const marks = useMemo(
    () => (finished && text !== undefined ? changedMarks(before, text) : undefined),
    [finished, before, text],
  );
  if (text === undefined) return <Code place={place} />;
  if (!liveTyping && !finished) {
    return place.isNew || before === null ? (
      <div className={css.waiting}>
        <Working kind="write" label="The code shows here when it’s finished" />
      </div>
    ) : (
      <Code place={place} text={before} />
    );
  }
  if (whole && liveTyping && !calm)
    return <TypedIn place={place} before={before} text={text} marks={marks} />;
  // While letters are still coming, the caret shows the place. Marks come when the edit is in.
  return <Code place={place} text={text} marks={marks} follow />;
}

let lastTypedIn = '';
/** Some agents hand over an edit in one go. Typing it in quickly shows where it went and what it was. */
function TypedIn({
  place,
  before,
  text,
  marks,
}: {
  place: Place;
  before: string | null;
  text: string;
  marks?: Marks;
}) {
  const clip = useMemo(() => clipOf(before, text), [before, text]);
  const id = `${place.path}|${text.length}|${clip?.typed}`;
  const [progress, setProgress] = useState(() => (lastTypedIn === id ? 1 : 0));
  useEffect(() => {
    if (!clip || lastTypedIn === id) return setProgress(1);
    lastTypedIn = id;
    const length = Math.min(1800, clip.length / 3);
    const start = performance.now();
    setProgress(0);
    const timer = setInterval(() => {
      const now = Math.min(1, (performance.now() - start) / length);
      setProgress(now);
      if (now === 1) clearInterval(timer);
    }, 32);
    return () => clearInterval(timer);
  }, [clip, id]);
  if (!clip || progress >= 1) return <Code place={place} text={text} marks={marks} follow />;
  const typed = textAt(clip, progress);
  return <Code place={placeWhile(clip, place, typed)} text={typed.text} follow />;
}

function LookBack({ step, color, tools }: { step: Step; color: string; tools: React.ReactNode }) {
  const found = useStepPlace(step);
  const place = found?.place ?? null;
  const saying = sayStep(step, place);
  const marks = useMemo(
    () => (step.edit ? changedMarks(step.edit.before, step.edit.after) : undefined),
    [step.edit],
  );
  return (
    <div className={css.sheet}>
      <Headline saying={saying} place={place} color={color}>
        <When at={step.at} className={css.quietInline} />
        {tools}
      </Headline>
      <div className={css.stage}>
        <div className={css.slide}>
          {place && found ? (
            <Code place={place} text={found.text} marks={marks} />
          ) : found ? (
            <Output
              title={saying.what || step.title}
              text={step.output}
              running={step.status === 'running'}
            />
          ) : null}
        </div>
      </div>
      <Around place={place} text={found?.text} color={color} />
    </div>
  );
}

function Held({ name, now }: { name: string; now: string }) {
  return (
    <div className={css.bar} data-tone="held" role="status">
      <HandPalm size={15} aria-hidden="true" />
      <span>
        Holding still while you work
        <small>
          {name}: {now}
        </small>
      </span>
      <Button onClick={followAgain}>Follow again</Button>
    </div>
  );
}

/** Everyone who waits for an answer. Whoever has waited longest comes first. */
function useAsking(): string[] {
  const ids = useAgents((s) =>
    Object.values(s.sessions)
      .flatMap(({ id, status }) => {
        const ask = status === 'asking' ? openAsk(s.items[id] ?? []) : null;
        return ask ? [{ id, at: ask.at }] : [];
      })
      .sort((a, b) => a.at.localeCompare(b.at))
      .map(({ id }) => id)
      .join(' '),
  );
  return useMemo(() => (ids === '' ? [] : ids.split(' ')), [ids]);
}

/** A second press that was meant for the question before must not answer the next one. */
const SECOND_PRESS = 500;

/**
 * Questions belong where the person is looking, so they never have to hunt for the chat. That goes for
 * every agent's question, also while the view follows somebody else.
 */
function Asks({ shown }: { shown: string | null }) {
  const asking = useAsking();
  const sessions = useAgents((s) => s.sessions);
  const busy = Object.values(sessions).filter(isBusy).length;
  const follow = useWatch((s) => s.follow);
  const [open, setOpen] = useState<string | null>(null);
  const answeredAt = useRef(Number.NEGATIVE_INFINITY);
  // It stays until it's answered, also when the view goes on to another agent in the meantime.
  const current = [open, shown].find((id) => id !== null && asking.includes(id)) ?? asking[0] ?? null;
  useEffect(() => setOpen(current), [current]);
  // Picking an agent also picks its question.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the person picks one
  useEffect(() => {
    if (asking.includes(follow)) setOpen(follow);
  }, [follow]);
  const session = current === null ? undefined : sessions[current];
  if (!session) return null;
  return (
    <Ask
      session={session}
      asking={asking.flatMap((id) => sessions[id] ?? [])}
      named={busy > 1}
      onStage={session.id === shown}
      onPick={setOpen}
      answeredAt={answeredAt}
    />
  );
}

function Ask({
  session,
  asking,
  named,
  onStage,
  onPick,
  answeredAt,
}: {
  session: AgentSession;
  asking: AgentSession[];
  /** There are more agents than this one, so it has to say whose question it is. */
  named: boolean;
  /** The view is on this agent already. */
  onStage: boolean;
  onPick: (sessionId: string) => void;
  answeredAt: RefObject<number>;
}) {
  const { name } = useAgent(session.agentId);
  const ask = openAsk(useItems(session.id));
  const hasCode = useWatch((s) => Boolean(s.at[session.id]?.place));
  const [sent, setSent] = useState<string | null>(null);
  const card = useRef<HTMLElement>(null);
  const askId = ask?.id;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each question
  useEffect(() => {
    // Right after an answer the keyboard is on the panel, and goes on with the next question.
    const next = performance.now() - answeredAt.current < 2000;
    if (next && document.activeElement?.matches('[data-watch]')) card.current?.focus({ preventScroll: true });
  }, [askId]);
  if (!ask) return null;
  const answer = (optionId: string, button: HTMLElement) => {
    if (performance.now() - answeredAt.current < SECOND_PRESS) return;
    answeredAt.current = performance.now();
    setSent(ask.id);
    // This is about to go, and the keyboard shouldn't go with it.
    button.closest<HTMLElement>('[data-watch]')?.focus({ preventScroll: true });
    api.agents.answer(session.id, ask.id, optionId).catch((error) => {
      setSent(null);
      toastError(error);
    });
  };
  const first = ask.options.find((o) => o.meaning === 'allow') ?? ask.options[0];
  const { warnings, always } = beforeAnswering(ask, name);
  return (
    <section ref={card} className={css.ask} aria-label={`${name} is asking`} tabIndex={-1}>
      {named && (
        <header className={css.askers}>
          {asking.length > 1 ? (
            <fieldset aria-label={`${count(asking.length, 'question')} for you`}>
              {asking.map((one) => (
                <button
                  key={one.id}
                  type="button"
                  aria-pressed={one.id === session.id}
                  title={one.title}
                  onClick={() => onPick(one.id)}
                >
                  <AgentName session={one} short />
                </button>
              ))}
            </fieldset>
          ) : (
            <span>
              <AgentName session={session} /> has a question
            </span>
          )}
          {!onStage && hasCode && (
            <Button look="quiet" onClick={() => followWho(session.id)}>
              See its code
            </Button>
          )}
        </header>
      )}
      <div className={css.question}>
        <p>{ask.title}</p>
        {ask.detail &&
          (ask.always !== undefined ? (
            <pre className="selectable">{ask.detail}</pre>
          ) : (
            <p className="selectable">{ask.detail}</p>
          ))}
        {warnings.map((words) => (
          <small key={words}>{words}</small>
        ))}
        <div className={css.actions}>
          {ask.options.map((o) => (
            <Button
              key={o.id}
              look={o === first && ask.risk === 'low' ? 'primary' : o.meaning === 'deny' ? 'quiet' : 'plain'}
              disabled={sent === ask.id}
              onClick={(e) => answer(o.id, e.currentTarget)}
            >
              {o.label}
            </Button>
          ))}
        </div>
        {always && <small>{always}</small>}
      </div>
    </section>
  );
}
/** `short`: when the name alone won't do, only the part, because there's no room for both. */
function AgentName({ session, short = false }: { session: AgentSession; short?: boolean }) {
  const { name, color } = useAgent(session.agentId);
  // One agent can have two parts of a job. Then its name alone doesn't say which of them this is.
  const twice = useAgents((s) =>
    Object.values(s.sessions).some(
      (o) =>
        o.id !== session.id &&
        o.agentId === session.agentId &&
        (isBusy(o) || (o.swarmId !== undefined && o.swarmId === session.swarmId)),
    ),
  );
  return (
    <span className={css.agentName}>
      <span className={css.dot} style={{ background: color }} />
      {twice && short ? session.title : name}
      {twice && !short && <small>{session.title}</small>}
    </span>
  );
}

function Tools({ big }: { big: boolean }) {
  const watch = useSettings((s) => s.watch);
  const session = useShownSession();
  const set = (patch: Partial<typeof watch>) => void changeSettings({ watch: patch }).catch(toastError);
  const items = (): MenuItem[] => [
    { label: 'Open this by itself', checked: watch.follow, run: () => set({ follow: !watch.follow }) },
    {
      label: 'Hold still while I work',
      checked: watch.pauseWhenIAct,
      run: () => set({ pauseWhenIAct: !watch.pauseWhenIAct }),
    },
    {
      label: 'Show letters as they’re typed',
      checked: watch.liveTyping,
      run: () => set({ liveTyping: !watch.liveTyping }),
    },
    'divider',
    { heading: 'Blueprint around it' },
    ...(['None', '1 step', '2 steps', '3 steps'] as const).map((label, reach) => ({
      label,
      checked: watch.reach === reach,
      run: () => set({ reach }),
    })),
    ...(session
      ? (['divider', { label: 'Open the conversation', run: () => showSession(session.id) }] as MenuItem[])
      : []),
  ];
  return (
    <>
      {!big && <IconButton icon={ArrowsOut} label="Watch on the big stage" onClick={watchBig} />}
      <Menu items={items} align="end">
        <button type="button" className={css.more} aria-label="How watching works">
          <DotsThree size={16} weight="bold" aria-hidden="true" />
        </button>
      </Menu>
    </>
  );
}

/** One tile per agent at work, when there's more than one. */
function Agents({ shown }: { shown: string | null }) {
  const sessions = useAgents((s) => s.sessions);
  const follow = useWatch((s) => s.follow);
  const swarms = useAgents((s) => s.swarms);
  const busy = Object.values(sessions).filter(isBusy);
  // A swarm keeps the order it has in the Agents view, whoever got going first.
  const since = (s: AgentSession) => swarms[s.swarmId ?? '']?.startedAt ?? s.startedAt;
  const place = (s: AgentSession) =>
    swarms[s.swarmId ?? '']?.members.findIndex((m) => m.sessionId === s.id) ?? 0;
  const list = Object.values(sessions)
    .filter(
      (s) => isBusy(s) || s.id === shown || (busy.length > 0 && s.swarmId && s.swarmId === busy[0]?.swarmId),
    )
    .sort((a, b) => since(a).localeCompare(since(b)) || place(a) - place(b));
  if (list.length < 2) return null;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset can't be a scrolling strip
    <div className={css.agents} role="group" aria-label="Which agent to follow">
      <button
        type="button"
        className={css.latest}
        aria-pressed={follow === 'latest'}
        onClick={() => followWho('latest')}
      >
        Whoever moved last
      </button>
      {list.map((s) => (
        <AgentTile key={s.id} session={s} shown={s.id === shown} chosen={follow === s.id} />
      ))}
    </div>
  );
}
function AgentTile({ session, shown, chosen }: { session: AgentSession; shown: boolean; chosen: boolean }) {
  const agent = useAgent(session.agentId);
  const doing = useDoing(session);
  const end = useAgents((s) => {
    const swarm = s.swarms[session.swarmId ?? ''];
    const last = s.items[session.id]?.at(-1);
    const said = last?.type === 'turn-end' ? last.reason : undefined;
    return swarm?.members.find((m) => m.sessionId === session.id)?.state ?? said;
  });
  const asking = session.status === 'asking';
  const ended = isBusy(session) ? undefined : ENDED[end ?? ''];
  return (
    <button
      type="button"
      className={css.agent}
      aria-pressed={chosen}
      data-shown={shown}
      data-asking={asking || undefined}
      title={session.title}
      style={{ '--agent': agent.color } as React.CSSProperties}
      onClick={() => followWho(session.id)}
    >
      <AgentName session={session} />
      <span className={css.agentDoing}>{asking ? 'Has a question' : (ended ?? doing)}</span>
    </button>
  );
}
const ENDED: Record<string, string | undefined> = {
  done: 'Done',
  stopped: 'Stopped',
  limit: 'Reached a limit',
  refused: 'Chose not to do this',
  failed: 'Ran into a problem',
};
