/** Everything that can stand in a conversation. */
import {
  ArrowCounterClockwise,
  CaretRight,
  Check,
  ClockCounterClockwise,
  Scissors,
} from '@phosphor-icons/react';
import { type CSSProperties, memo, type ReactNode, useEffect, useMemo, useState } from 'react';
import type { AgentFix, AgentSession, ConnectedAgent, Moment } from '../../../shared';
import { api } from '../../api';
import { useAgents } from '../../state/agents';
import { useHistory } from '../../state/history';
import { useSettings } from '../../state/settings';
import { Button, cx, Tooltip, toast, toastError, When, Working } from '../../ui';
import { goTo } from '../../workspace/store';
import { connectAgent, signInTo } from '../agents/public';
import { DiffView } from '../editor/public';
import { fileIcon } from '../files/public';
import { About } from '../notes/public';
import { openSettings } from '../settings/public';
import { Attachments, Pictures } from './Attachments';
import { beforeAnswering } from './asking';
import { AgentText, CodeBlock, CopyButton } from './Markdown';
import css from './Rows.module.css';
import type { Ask, End, Plan, Row, Thought, Tool, You } from './row-list';
import { isLong, sameRow } from './row-list';
import {
  agentName,
  appName,
  count,
  filesOf,
  lasted,
  lineCounts,
  markFor,
  plainOutput,
  readWords,
  stepWords,
} from './words';

export interface RowProps {
  row: Row;
  session: AgentSession;
  /** Missing when the agent was disconnected since. */
  agent?: ConnectedAgent;
  /** The wire ends here. */
  tail: boolean;
}
export { agentName };

export const RowView = memo(
  function RowView({ row, session, agent, tail }: RowProps) {
    const name = agentName(agent);
    switch (row.type) {
      case 'you':
        return row.item.from === 'app' ? (
          <FromApp item={row.item} name={name} />
        ) : (
          <FromYou item={row.item} />
        );
      case 'who':
        return (
          <OnWire mark="start" tail={tail}>
            <p className={css.who}>
              <strong>{name}</strong>
              <When at={row.at} className={css.when} />
            </p>
          </OnWire>
        );
      case 'said':
        return (
          <OnWire tail={tail} className={css.copies}>
            <AgentText text={row.item.text} live={row.item.streaming} />
            {!row.item.streaming && <CopyWords text={row.item.text} />}
          </OnWire>
        );
      case 'thought':
        return <ThoughtRow item={row.item} tail={tail} />;
      case 'step':
        return <Step item={row.item} sessionId={session.id} tail={tail} />;
      case 'steps':
        return <Steps items={row.items} sessionId={session.id} tail={tail} />;
      case 'plan':
        return <PlanRow item={row.item} tail={tail} />;
      case 'ask':
        return <AskRow item={row.item} session={session} name={name} tail={tail} />;
      case 'end':
        return (
          <EndRow item={row.item} last={row.last} session={session} agent={agent} name={name} tail={tail} />
        );
    }
  },
  (a, b) =>
    sameRow(a.row, b.row) &&
    a.tail === b.tail &&
    a.agent === b.agent &&
    a.session.id === b.session.id &&
    (a.row.type !== 'end' || a.session.status === b.session.status),
);

type Mark = 'start' | 'step' | 'busy' | 'failed' | 'end' | 'none';
/** Things an agent says and does hang on a wire in its color. */
export function OnWire({
  mark = 'none',
  working,
  tail,
  children,
  className,
}: {
  mark?: Mark;
  /** What it's busy with. The mark for that takes the place of the square, so the words never move. */
  working?: ReturnType<typeof markFor>;
  tail?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cx(css.onWire, className)}
      data-mark={working ? 'none' : mark}
      data-working={working !== undefined || undefined}
      data-tail={tail || undefined}
    >
      {working && (
        <span className={css.working}>
          <Working kind={working} label="" />
        </span>
      )}
      {children}
    </div>
  );
}

/** How long something has been going on, once that's long enough to wonder. */
export function Elapsed({ since }: { since: string }) {
  const seconds = () => Math.floor((Date.now() - Date.parse(since)) / 1000);
  const [now, setNow] = useState(seconds);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `seconds` only reads the clock and `since`
  useEffect(() => {
    setNow(seconds());
    const timer = setInterval(() => setNow(seconds()), 1000);
    return () => clearInterval(timer);
  }, [since]);
  return now >= 5 ? <span className={css.elapsed}>{lasted(now)}</span> : null;
}

/** Out of the way until someone points at the words, or gets there with the keyboard. */
const CopyWords = ({ text }: { text: string }) => (
  <span className={css.copy}>
    <CopyButton text={text} label="Copy this message" />
  </span>
);

function FromYou({ item }: { item: You }) {
  const me = useSettings((s) => s.name);
  const [all, setAll] = useState(false);
  const long = isLong(item.input.text);
  return (
    <article className={cx(css.you, css.copies)}>
      <p className={css.who}>
        <strong>{me || 'You'}</strong>
        <When at={item.at} className={css.when} />
      </p>
      {item.input.text && (
        <p className={`${css.youText} voice selectable`} data-cut={(long && !all) || undefined}>
          {item.input.text}
        </p>
      )}
      {long && (
        <Button look="quiet" className={css.more} aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show less' : 'Show all of it'}
        </Button>
      )}
      {item.input.text && <CopyWords text={item.input.text} />}
      <Pictures list={item.input.pictures ?? []} />
      <Attachments list={item.input.attach ?? []} />
      {item.told && item.told !== item.input.text && (
        <Fold label="Everything it was told">
          <p className={`${css.told} selectable`}>{item.told}</p>
        </Fold>
      )}
    </article>
  );
}
function FromApp({ item, name }: { item: You; name: string }) {
  return (
    <article className={css.fromApp}>
      <Fold label={`${appName} told ${name} about a change`}>
        <p className={`${css.told} selectable`}>{item.input.text}</p>
      </Fold>
    </article>
  );
}

/** One quiet line that opens. */
function Fold({
  label,
  children,
  className,
  startOpen = false,
}: {
  label: ReactNode;
  children: ReactNode;
  className?: string;
  startOpen?: boolean;
}) {
  const [open, setOpen] = useState(startOpen);
  return (
    <div className={className}>
      <button type="button" className={css.line} aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className={css.label}>{label}</span>
        <CaretRight size={12} aria-hidden="true" className={css.caret} />
      </button>
      {open && <div className={css.inside}>{children}</div>}
    </div>
  );
}

function ThoughtRow({ item, tail }: { item: Thought; tail: boolean }) {
  return (
    <OnWire tail={tail} mark="step" working={item.streaming ? 'think' : undefined}>
      <Fold label={item.streaming ? 'Thinking' : 'Thought about it'}>
        <div className={css.thought}>
          <AgentText text={item.text} live={item.streaming} />
        </div>
      </Fold>
    </OnWire>
  );
}

function StepLabel({ item }: { item: Tool }) {
  const { verb, what, code } = stepWords(item);
  const { plus, minus } = lineCounts(item);
  return (
    <>
      {verb && <span className={css.verb}>{verb} </span>}
      {code ? <code>{what}</code> : <span>{what}</span>}
      {plus > 0 && <span className={css.plus}> +{plus}</span>}
      {minus > 0 && <span className={css.minus}> −{minus}</span>}
    </>
  );
}
function Step({ item, sessionId, tail }: { item: Tool; sessionId: string; tail: boolean }) {
  const busy = item.status === 'running' || item.status === 'waiting';
  const onWire = {
    mark: item.status === 'failed' ? ('failed' as const) : ('step' as const),
    working: busy ? markFor(item.kind) : undefined,
    tail,
  };
  const label = busy ? (
    <span className={css.busy}>
      <StepLabel item={item} /> <Elapsed since={item.at} />
    </span>
  ) : (
    <StepLabel item={item} />
  );
  const [file] = filesOf(item);
  if (item.edits.length === 0 && !item.output) {
    const place = item.places[0];
    return (
      <OnWire {...onWire}>
        {file ? (
          <About target={{ path: file }}>
            <button
              type="button"
              className={css.line}
              onClick={() => {
                const at = place?.line ? { line: place.line, column: 0 } : null;
                goTo({ path: file, range: at ? { start: at, end: at } : undefined }, { preview: true });
              }}
            >
              <span className={css.label}>{label}</span>
            </button>
          </About>
        ) : (
          <p className={css.line}>
            <span className={css.label}>{label}</span>
          </p>
        )}
      </OnWire>
    );
  }
  return (
    <OnWire {...onWire}>
      <Fold label={label}>
        {item.edits.map((edit) => (
          <div key={edit.path} className={css.diff}>
            <FileLine path={edit.path} />
            <DiffView path={edit.path} before={edit.before} after={edit.after} layout="inline" fold fit />
          </div>
        ))}
        {item.output && <Output item={item} sessionId={sessionId} />}
      </Fold>
    </OnWire>
  );
}
function Steps({ items, sessionId, tail }: { items: Tool[]; sessionId: string; tail: boolean }) {
  return (
    <OnWire mark="step" tail={tail}>
      <Fold label={readWords(items)}>
        <div className={css.nested}>
          {items.map((item, index) => (
            <Step key={item.id} item={item} sessionId={sessionId} tail={index === items.length - 1} />
          ))}
        </div>
      </Fold>
    </OnWire>
  );
}
function Output({ item, sessionId }: { item: Tool; sessionId: string }) {
  const [all, setAll] = useState<string | null>(null);
  const cut = item.outputLength !== undefined && all === null;
  const code = useMemo(() => plainOutput(all ?? item.output ?? ''), [all, item.output]);
  return (
    <>
      <CodeBlock
        code={code}
        label={item.kind === 'run' ? 'What it printed' : 'Result'}
        // How it ended is what someone wants to know, and commands say that last.
        fromEnd={item.kind === 'run'}
      />
      {cut && (
        <Button
          look="quiet"
          className={css.more}
          onClick={() => api.agents.output(sessionId, item.id).then(setAll).catch(toastError)}
        >
          Show all of it
        </Button>
      )}
    </>
  );
}
function FileLine({ path, children }: { path: string; children?: ReactNode }) {
  const Icon = fileIcon(path);
  const cut = path.lastIndexOf('/') + 1;
  return (
    <div className={css.file}>
      <About target={{ path }}>
        <button type="button" onClick={() => goTo({ path }, { preview: true })}>
          <Icon size={14} aria-hidden="true" />
          <span>{path.slice(cut)}</span>
          <small>{path.slice(0, Math.max(0, cut - 1))}</small>
        </button>
      </About>
      {children}
    </div>
  );
}

function PlanRow({ item, tail }: { item: Plan; tail: boolean }) {
  const done = item.steps.filter((s) => s.status === 'done').length;
  return (
    <OnWire mark="step" tail={tail}>
      <section className={css.plan} aria-label="Plan">
        <p>
          Plan{' '}
          <span>
            {done} of {item.steps.length}
          </span>
        </p>
        <ol>
          {item.steps.map((step, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a plan's steps keep their order
            <li key={index} data-status={step.status}>
              <span className={css.box} aria-hidden="true">
                {step.status === 'done' && <Check size={10} weight="bold" />}
              </span>
              <span className="voice">{step.text}</span>
              <span className="visually-hidden">
                {{ todo: 'to do', doing: 'working on it', done: 'done' }[step.status]}
              </span>
            </li>
          ))}
        </ol>
      </section>
    </OnWire>
  );
}

function AskRow({
  item,
  session,
  name,
  tail,
}: {
  item: Ask;
  session: AgentSession;
  name: string;
  tail: boolean;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  if (item.answer !== undefined) {
    const answer = item.options.find((o) => o.id === item.answer);
    // A question reads as it was asked, with the answer after it. It may take two lines.
    if (!item.dropped && item.always === undefined && answer) {
      return (
        <OnWire mark="step" tail={tail}>
          <p className={css.answered}>
            {item.title} <span>{answer.label}</span>
          </p>
        </OnWire>
      );
    }
    const words = item.dropped
      ? 'Not answered'
      : item.always === undefined
        ? 'Answered'
        : { allow: 'You said yes', always: 'You always allow this', deny: 'You said no' }[
            answer?.meaning ?? 'deny'
          ];
    const label = (
      <>
        <span className={css.verb}>{words}: </span>
        {item.always ?? item.title}
      </>
    );
    return (
      <OnWire mark="step" tail={tail}>
        {item.always === undefined && item.detail ? (
          <Fold label={label}>
            <AgentText text={item.detail} />
          </Fold>
        ) : (
          <p className={css.line}>
            <span className={css.label}>{label}</span>
          </p>
        )}
      </OnWire>
    );
  }
  const order = { allow: 0, always: 1, deny: 2 };
  const options = [...item.options].sort((a, b) => order[a.meaning] - order[b.meaning]);
  const isPermission = item.always !== undefined;
  const { warnings, always } = beforeAnswering(item, name);
  return (
    <OnWire mark="busy" tail={tail}>
      <section
        className={css.ask}
        data-risk={item.risk}
        data-asks={session.id}
        aria-label={`${name} asks`}
        tabIndex={-1}
      >
        <p className={css.askTitle}>{item.title}</p>
        {item.detail && isPermission && <pre className={`${css.askDetail} selectable`}>{item.detail}</pre>}
        {item.detail && !isPermission && (
          <div className={css.askWords}>
            <AgentText text={item.detail} />
          </div>
        )}
        {warnings.map((words) => (
          <p key={words} className={css.askNote}>
            {words}
          </p>
        ))}
        <div className={css.askButtons}>
          {options.map((option, index) => (
            <Button
              key={option.id}
              look={index === 0 ? 'primary' : option.meaning === 'deny' ? 'quiet' : 'plain'}
              disabled={picked !== null}
              onClick={(e) => {
                setPicked(option.id);
                // This is about to go, and the keyboard shouldn't go with it.
                e.currentTarget.closest<HTMLElement>('[role="log"]')?.focus({ preventScroll: true });
                api.agents.answer(session.id, item.id, option.id).catch((error) => {
                  setPicked(null);
                  toastError(error);
                });
              }}
            >
              {option.label}
            </Button>
          ))}
        </div>
        {always && <p className={css.askNote}>{always}</p>}
      </section>
    </OnWire>
  );
}

/** Undefined while it's being looked up, null when the timeline doesn't have it anymore. */
function useMoment(id?: string): Moment | null | undefined {
  const near = useHistory((s) => (id ? s.moments.find((m) => m.id === id) : undefined));
  const [far, setFar] = useState<Moment | null>();
  useEffect(() => {
    if (!id || near) return;
    let here = true;
    api.history.get(id).then(
      (moment) => here && setFar(moment),
      () => {},
    );
    return () => {
      here = false;
    };
  }, [id, near]);
  return near ?? far;
}
/** The button that puts a known problem right. */
export function FixButton({ fix, agent }: { fix?: AgentFix; agent?: ConnectedAgent }) {
  const info = useAgents((s) => s.catalog.find((c) => c.kind === agent?.kind));
  if (!fix || !agent) return null;
  if (fix === 'key') return <Button onClick={() => openSettings('agents')}>Change the key</Button>;
  if (fix === 'install') {
    return info?.install ? <Button onClick={connectAgent}>See how to get it</Button> : null;
  }
  return agent.auth === 'own-sign-in' && info?.signIn ? (
    <Button onClick={() => signInTo(agent)}>Sign in</Button>
  ) : null;
}
/** What to do, in words, unless a button beside it says the same. */
export const hintFor = (problem: { hint?: string; fix?: AgentFix }, agent?: ConnectedAgent) =>
  problem.fix === 'sign-in' && agent?.auth === 'own-sign-in' ? undefined : problem.hint;

/** Takes one turn's changes out again, and says plainly when that can't be done cleanly. */
export async function undoMoment(momentId: string): Promise<boolean> {
  const result = await api.history.undoOnly(momentId);
  if (result.ok) {
    toast('Taken out. Everything that came later is still there.', {
      action: { label: 'See it', run: () => goTo({ momentId: result.moment.id }) },
    });
    return true;
  }
  const [first] = result.conflicts;
  toast("This can't be taken out by itself.", {
    tone: 'problem',
    hint: first
      ? `Later changes in ${first.path} build on it. Go back to before it on the timeline instead.`
      : 'Later changes build on it. Go back to before it on the timeline instead.',
    action: { label: 'Timeline', run: () => goTo({ momentId }) },
  });
  return false;
}

function EndRow({
  item,
  last,
  session,
  agent,
  name,
  tail,
}: {
  item: End;
  last: boolean;
  session: AgentSession;
  agent?: ConnectedAgent;
  name: string;
  tail: boolean;
}) {
  const moment = useMoment(item.momentId);
  const [undone, setUndone] = useState(false);
  const failed = item.reason === 'failed' || item.reason === 'refused' || item.reason === 'limit';
  const title = {
    done: '',
    stopped: 'Stopped here',
    limit: `${name} reached a limit`,
    refused: `${name} wouldn't do this`,
    failed: 'This stopped with a problem',
  }[item.reason];
  // Short enough to be the headline itself.
  const plain = item.reason === 'failed' && item.message && item.message.length <= 110;
  const hint = hintFor(item, agent);
  const words =
    title || item.message ? (
      <div className={css.problem} data-problem={failed || undefined}>
        {title && <p className={plain ? 'selectable' : undefined}>{plain ? item.message : title}</p>}
        {item.message && !plain && <p className={`${css.askNote} selectable`}>{item.message}</p>}
        {hint && <p className={`${css.askNote} selectable`}>{hint}</p>}
        {last && session.status !== 'working' && item.reason !== 'done' && item.reason !== 'refused' && (
          <div className={css.askButtons}>
            <FixButton fix={item.fix} agent={agent} />
            <Button
              icon={ArrowCounterClockwise}
              onClick={() => api.agents.retry(session.id).catch(toastError)}
            >
              Try again
            </Button>
          </div>
        )}
      </div>
    ) : null;
  if (!moment) {
    return (
      <OnWire mark={failed ? 'failed' : 'end'} tail={tail}>
        {words}
        {item.momentId && moment === null && (
          <p className={css.askNote}>What this changed isn't kept on the timeline anymore.</p>
        )}
      </OnWire>
    );
  }
  const plus = moment.files.reduce((sum, f) => sum + f.plus, 0);
  const minus = moment.files.reduce((sum, f) => sum + f.minus, 0);
  const shown = moment.files.slice(0, 6);
  return (
    <OnWire mark={failed ? 'failed' : 'end'} tail={tail}>
      {words}
      <section className={css.card} aria-label="What changed">
        <header>
          <span>Changed {count(moment.files.length, 'file')}</span>
          <Counts plus={plus} minus={minus} />
        </header>
        <ul>
          {shown.map((file) => (
            <li key={file.path}>
              <FileLine path={file.path}>
                {file.change === 'added' ? <em>new</em> : file.change === 'removed' ? <em>removed</em> : null}
                <Counts plus={file.plus} minus={file.minus} />
              </FileLine>
            </li>
          ))}
          {moment.files.length > shown.length && (
            <li className={css.askNote}>and {moment.files.length - shown.length} more</li>
          )}
        </ul>
        <footer>
          <Button look="quiet" icon={ClockCounterClockwise} onClick={() => goTo({ momentId: moment.id })}>
            See it on the timeline
          </Button>
          <Tooltip text="Remove this change and keep everything after it">
            <Button
              look="quiet"
              icon={Scissors}
              disabled={undone}
              onClick={() => undoMoment(moment.id).then(setUndone).catch(toastError)}
            >
              {undone ? 'Taken out' : 'Take out'}
            </Button>
          </Tooltip>
        </footer>
      </section>
    </OnWire>
  );
}
export function Counts({ plus, minus }: { plus: number; minus: number }) {
  return (
    <span className={css.counts}>
      {plus > 0 && <span className={css.plus}>+{plus}</span>}
      {minus > 0 && <span className={css.minus}>−{minus}</span>}
    </span>
  );
}
export const whoColor = (agent?: ConnectedAgent) =>
  ({
    '--who': agent ? `var(--agent-${agent.color})` : 'var(--ink-3)',
    '--who-ink': agent ? `var(--agent-${agent.color}-ink)` : 'var(--panel)',
  }) as CSSProperties;
