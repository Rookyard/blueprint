/** One agent at work: its part, what it's on right now, its files, and what came of it. */
import {
  ArrowCounterClockwise,
  ArrowsMerge,
  ChatCircle,
  ClockCounterClockwise,
  Stop,
} from '@phosphor-icons/react';
import { useState } from 'react';
import type { AgentSession, Swarm, SwarmMember } from '../../../../shared';
import { baseName } from '../../../../shared';
import { api } from '../../../api';
import { useAgents } from '../../../state/agents';
import { Button, toast, toastError, Working } from '../../../ui';
import { goTo, togglePanel } from '../../../workspace/store';
import { fileIcon } from '../../files/public';
import { About } from '../../notes/public';
import { agentName, FixButton, whoColor } from '../Rows';
import { openSession } from '../store';
import { count, focusWords, isBusy, markFor } from '../words';
import { ConflictDialog } from './Conflict';
import css from './Swarm.module.css';

const stateWords: Record<NonNullable<SwarmMember['state']>, string> = {
  waiting: 'Waiting for a free place',
  working: 'Working',
  done: 'Done',
  limit: 'Reached a limit',
  failed: 'Ran into a problem',
  stopped: 'Stopped',
};
/** Everything it made in its own copy is in the project now. */
const isIn = (member?: SwarmMember) => Boolean(member?.merged?.length) && !member?.changed?.length;
const openChat = (id: string) => {
  openSession(id, { focus: true });
  togglePanel('right', 'chat', true);
};

export function Lane({
  id,
  swarm,
  member,
  session,
}: {
  id: string;
  swarm?: Swarm;
  member?: SwarmMember;
  session?: AgentSession;
}) {
  const agentId = member?.agentId ?? session?.agentId;
  const agent = useAgents((s) => s.connected.find((a) => a.id === agentId));
  const busy = session ? isBusy(session) : member?.state === 'working';
  const state = busy ? 'working' : (member?.state ?? 'done');
  const asking = session?.status === 'asking';
  let words = asking ? 'Needs your answer' : stateWords[state];
  if (state === 'done' && isIn(member)) words = 'Brought in';
  if (state === 'done' && member?.conflicts?.length) words = 'Needs a decision';
  return (
    <article
      className={`${css.box} ${css.lane}`}
      data-lane={id}
      data-state={state}
      style={whoColor(agent)}
      aria-label={agentName(agent)}
    >
      <header className={css.head}>
        <strong>{agentName(agent)}</strong>
        <span className={css.state}>{words}</span>
      </header>
      <div className={css.body}>
        <p className={`${css.brief} voice`}>{member?.brief ?? session?.title}</p>
        {busy && session && !asking && <NowLine session={session} />}
        {asking && session && <Question sessionId={session.id} />}
        {busy && !session && (
          <p className={css.now}>
            <Working
              kind="wire"
              label={swarm?.workspace === 'own-copy' ? 'Making its own copy of the project' : 'Starting'}
              quiet
            />
          </p>
        )}
        {member?.problem && (
          <div className={css.trouble} data-bad={state === 'failed' || undefined}>
            <p>{member.problem}</p>
            {!busy && <FixButton fix={session?.problem?.fix} agent={agent} />}
          </div>
        )}
        <Files swarm={swarm} member={member} />
        {swarm && member && !busy && <OwnWork swarm={swarm} member={member} />}
        <footer className={css.foot}>
          {session && (
            <Button
              look={asking ? 'primary' : 'quiet'}
              icon={ChatCircle}
              onClick={() => openChat(session.id)}
            >
              {asking ? 'Answer' : 'Conversation'}
            </Button>
          )}
          {session && !busy && ['failed', 'limit', 'stopped'].includes(state) && (
            <Button
              look="quiet"
              icon={ArrowCounterClockwise}
              onClick={() => api.agents.retry(session.id).catch(toastError)}
            >
              Try again
            </Button>
          )}
          {member?.momentId && !busy && (
            <Button
              look="quiet"
              icon={ClockCounterClockwise}
              onClick={() => member.momentId && goTo({ momentId: member.momentId })}
            >
              Timeline
            </Button>
          )}
          {busy && session && (
            <Button look="quiet" icon={Stop} onClick={() => api.agents.stop(session.id).catch(toastError)}>
              Stop
            </Button>
          )}
        </footer>
      </div>
    </article>
  );
}

/** What it wants to know, so the person can tell which one to go to first. */
function Question({ sessionId }: { sessionId: string }) {
  const title = useAgents((s) => {
    const ask = s.items[sessionId]?.findLast((i) => i.type === 'ask' && i.answer === undefined);
    return ask?.type === 'ask' ? ask.title : null;
  });
  return title && <p className={css.question}>{title}</p>;
}

function NowLine({ session }: { session: AgentSession }) {
  const focus = useAgents((s) => s.focus[session.id]);
  const words = focusWords(focus, session.status);
  return (
    <p className={css.now}>
      <Working kind={focus ? markFor(focus.doing) : 'think'} label={focus?.path ? undefined : words} quiet />
      {focus?.path && (
        <button
          type="button"
          onClick={() => {
            const { path, symbolId, range } = focus;
            if (symbolId) goTo({ symbolId }, { preview: true });
            else if (path) goTo({ path, range }, { preview: true });
          }}
        >
          {words}
        </button>
      )}
    </p>
  );
}

function Files({ swarm, member }: { swarm?: Swarm; member?: SwarmMember }) {
  const files = [...new Set([...(member?.merged ?? []), ...(member?.changed ?? [])])];
  if (files.length === 0) return null;
  const clash = new Set(
    swarm?.overlaps
      .filter((o) => !o.settled && o.sessionIds.includes(member?.sessionId ?? ''))
      .map((o) => o.path),
  );
  const shown = files.slice(0, 6);
  return (
    <div className={css.files}>
      {shown.map((path) => {
        const Icon = fileIcon(path);
        return (
          <About key={path} target={{ path }}>
            <button
              type="button"
              data-shared={clash.has(path) || undefined}
              onClick={() => goTo({ path }, { preview: true })}
            >
              <Icon size={13} aria-hidden="true" />
              <span>{baseName(path)}</span>
            </button>
          </About>
        );
      })}
      {files.length > shown.length && <small>and {files.length - shown.length} more</small>}
    </div>
  );
}

/** Work in a copy of the project waits here until the person brings it in. */
function OwnWork({ swarm, member }: { swarm: Swarm; member: SwarmMember }) {
  const [busy, setBusy] = useState(false);
  const [compare, setCompare] = useState<string | null>(null);
  if (swarm.workspace !== 'own-copy' || !member.sessionId) return null;
  const { sessionId } = member;
  const conflicts = member.conflicts ?? [];
  const waiting = (member.changed ?? []).filter((path) => !conflicts.includes(path));
  return (
    <>
      {waiting.length > 0 && (
        <div>
          <Button
            icon={ArrowsMerge}
            disabled={busy}
            onClick={() => {
              setBusy(true);
              bringIn(swarm.id, [sessionId]).finally(() => setBusy(false));
            }}
          >
            {busy ? 'Bringing it in' : `Bring in ${count(waiting.length, 'file')}`}
          </Button>
        </div>
      )}
      {conflicts.length > 0 && (
        <div className={css.trouble}>
          <p>
            {conflicts.length === 1
              ? 'One file changed in the project too, in the same place. Nothing was overwritten.'
              : `${conflicts.length} files changed in the project too, in the same places. Nothing was overwritten.`}
          </p>
          <div className={css.files} style={{ marginTop: 6 }}>
            {conflicts.map((path) => (
              <button key={path} type="button" onClick={() => setCompare(path)}>
                <span>Compare {baseName(path)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {compare && (
        <ConflictDialog swarm={swarm} member={member} path={compare} onClose={() => setCompare(null)} />
      )}
    </>
  );
}
/** One after the other, with one message about all of it. */
export async function bringIn(swarmId: string, sessionIds: string[]): Promise<void> {
  const merged = new Set<string>();
  let undecided = 0;
  try {
    for (const id of sessionIds) {
      const result = await api.agents.mergeMember(swarmId, id);
      for (const path of result.merged) merged.add(path);
      undecided += result.conflicts.length;
    }
  } catch (error) {
    toastError(error);
  }
  if (merged.size > 0) {
    const decide = `${count(undecided, 'file')} still ${undecided === 1 ? 'needs' : 'need'} a decision.`;
    toast(`Brought in ${count(merged.size, 'file')}.`, { hint: undecided > 0 ? decide : undefined });
  } else if (undecided > 0) {
    toast(`${count(undecided, 'file')} changed on both sides.`, {
      hint: 'Compare them and pick, or let the agent put them together.',
    });
  }
}
