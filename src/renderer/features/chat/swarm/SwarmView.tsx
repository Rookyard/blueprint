/** Every agent at work, drawn as what it is: one goal, wired to the agents that share it. */
import { ArrowsMerge, ClockCounterClockwise, Stop, UsersThree } from '@phosphor-icons/react';
import { Fragment, useRef, useState } from 'react';
import type { Swarm } from '../../../../shared';
import { baseName, nameOfSymbol } from '../../../../shared';
import { api } from '../../../api';
import { useAgents } from '../../../state/agents';
import { settingsNow } from '../../../state/settings';
import { askPerson, Button, Empty, toastError, When } from '../../../ui';
import type { ViewProps } from '../../../workspace/registry';
import { goTo } from '../../../workspace/store';
import { connectAgent } from '../../agents/public';
import { agentName } from '../Rows';
import { count, isBusy } from '../words';
import { bringIn, Lane } from './Lane';
import { Planner } from './Planner';
import { startPlanning, usePlan, whoJoins } from './plan';
import css from './Swarm.module.css';
import { Wires } from './wires';

const ART = [
  '┌──────┐        ┌───────┐',
  '│ goal ├───┬────┤ timer │',
  '└──────┘   │    └───────┘',
  '           │    ┌───────┐',
  '           └────┤ shelf │',
  '                └───────┘',
].join('\n');

export function SwarmView(_props: ViewProps<unknown>) {
  // Not the whole store: that changes with every word an agent writes.
  const swarms = useAgents((s) => s.swarms);
  const sessions = useAgents((s) => s.sessions);
  const connected = useAgents((s) => s.connected);
  const planning = usePlan((s) => s.planning);
  const [opened, setOpened] = useState<string | null>(null);
  const all = Object.values(swarms).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const [newest] = all;
  const shown = all.filter(
    (s) =>
      s.status === 'working' ||
      s.status === 'merging' ||
      // Stopped, but there's still work in the copies that nobody brought in.
      isWaiting(s) ||
      s.id === opened ||
      s === newest,
  );
  const past = all.filter((s) => !shown.includes(s));
  const alone = Object.values(sessions).filter((s) => !s.swarmId && isBusy(s));
  const working = shown.filter((s) => s.status === 'working');
  const active = alone.length > 0 || working.length > 0;
  const merging = shown.some((s) => s.status === 'merging');
  const plan = () => startPlanning(whoJoins(connected, settingsNow().agents.defaultAgentId));

  return (
    <div className={css.view}>
      <div className={css.page}>
        <header className={css.top}>
          <h1>{planning ? 'Start a swarm' : 'Agents'}</h1>
          {working.length + alone.length > 1 && !planning && (
            <Button
              icon={Stop}
              onClick={async () => {
                try {
                  await Promise.all(working.map((s) => api.agents.stopSwarm(s.id)));
                  await Promise.all(alone.map((s) => api.agents.stop(s.id)));
                } catch (error) {
                  toastError(error);
                }
              }}
            >
              Stop everyone
            </Button>
          )}
          {!planning && connected.length > 0 && all.length + alone.length > 0 && (
            <Button look={active || merging ? 'plain' : 'primary'} icon={UsersThree} onClick={plan}>
              Start a swarm
            </Button>
          )}
        </header>
        {planning && <Planner />}
        {!planning && shown.map((swarm) => <Board key={swarm.id} swarm={swarm} />)}
        {!planning && alone.length > 0 && (
          <section className={css.group}>
            <h2>{shown.length > 0 ? 'Working on their own' : 'Working now'}</h2>
            <div className={css.alone}>
              {alone.map((session) => (
                <Lane key={session.id} id={session.id} session={session} />
              ))}
            </div>
          </section>
        )}
        {!planning && past.length > 0 && (
          <section className={css.group}>
            <h2>Before</h2>
            <ul className={css.past}>
              {past.map((swarm) => (
                <li key={swarm.id}>
                  <button type="button" className="voice" onClick={() => setOpened(swarm.id)}>
                    {swarm.goal}
                  </button>
                  <small>{count(swarm.members.length, 'agent')}</small>
                  <small>
                    <When at={swarm.startedAt} />
                  </small>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!planning && all.length === 0 && alone.length === 0 && (
          <div className={css.empty}>
            <Empty
              art={ART}
              title="Several agents, one goal"
              text="Give a few agents their own part of a bigger job and watch them side by side. When two get in each other's way, you'll see where."
            >
              {connected.length > 0 ? (
                <Button look="primary" icon={UsersThree} onClick={plan}>
                  Start a swarm
                </Button>
              ) : (
                <Button look="primary" onClick={connectAgent}>
                  Connect an agent
                </Button>
              )}
            </Empty>
          </div>
        )}
      </div>
    </div>
  );
}

/** There's work in the agents' own copies that isn't in the project yet. */
const isWaiting = (swarm: Swarm) =>
  swarm.workspace === 'own-copy' && swarm.members.some((m) => (m.changed?.length ?? 0) > 0);

/** How it went or is going, with nobody left out: also who failed, was stopped or ran into a limit. */
export const statusOf = (swarm: Swarm, asking: number): string => {
  const n = (state: string) => swarm.members.filter((m) => m.state === state).length;
  const trouble = [
    n('failed') > 0 && `${n('failed')} ran into a problem`,
    n('limit') > 0 && `${n('limit')} reached a limit`,
  ];
  const list = (parts: Array<string | false>) => parts.filter(Boolean).join(', ');
  if (swarm.status !== 'working') {
    const sum = (list: 'changed' | 'conflicts') =>
      swarm.members.reduce((all, m) => all + (m[list]?.length ?? 0), 0);
    const [toBringIn, toDecide] = [sum('changed'), sum('conflicts')];
    const own = swarm.workspace === 'own-copy';
    const files = new Set(swarm.members.flatMap((m) => (own ? m.merged : m.changed) ?? [])).size;
    const over = [
      swarm.status === 'stopped' ? 'Stopped' : 'Finished',
      files > 0 && `${count(files, 'file')} ${own ? 'brought in' : 'changed'}`,
      list([...trouble, swarm.status !== 'stopped' && n('stopped') > 0 && `${n('stopped')} stopped`]),
      isWaiting(swarm) &&
        (toDecide === toBringIn
          ? `${count(toDecide, 'file')} ${toDecide === 1 ? 'needs' : 'need'} a decision`
          : 'Bring in what you want to keep'),
    ].filter(Boolean);
    return over.length > 1 ? `${over.join('. ')}.` : over[0] || '';
  }
  return list([
    asking > 0 && (asking === 1 ? '1 needs an answer' : `${asking} need an answer`),
    n('working') > asking && `${n('working') - asking} working`,
    n('waiting') > 0 && `${n('waiting')} waiting`,
    n('done') > 0 && `${n('done')} done`,
    ...trouble,
    n('stopped') > 0 && `${n('stopped')} stopped`,
  ]);
};

function Board({ swarm }: { swarm: Swarm }) {
  const board = useRef<HTMLDivElement>(null);
  const sessions = useAgents((s) => s.sessions);
  const connected = useAgents((s) => s.connected);
  const [busy, setBusy] = useState(false);
  const asking = swarm.members.filter(
    (m) => m.sessionId && sessions[m.sessionId]?.status === 'asking',
  ).length;
  const laneId = (index: number) => `${swarm.id}-${index}`;
  const ready = swarm.members.filter(
    (m) =>
      swarm.workspace === 'own-copy' &&
      m.state !== 'working' &&
      m.state !== 'waiting' &&
      m.sessionId &&
      (m.changed ?? []).some((path) => !m.conflicts?.includes(path)),
  );
  const unmerged = isWaiting(swarm);
  const run = (work: Promise<unknown>) => {
    setBusy(true);
    work.catch(toastError).finally(() => setBusy(false));
  };
  const clear = async () => {
    if (unmerged) {
      const answer = await askPerson({
        title: 'Clear work that was never brought in?',
        text: "The agents' copies are deleted, and what's only in them goes with them. The conversations stay.",
        yes: 'Delete the copies',
        danger: true,
      });
      if (answer !== 'yes') return;
    }
    run(api.agents.clearSwarm(swarm.id));
  };
  const { momentId } = swarm;
  return (
    <div className={css.board} ref={board}>
      <Wires
        box={board}
        ends={swarm.members.map((m, index) => {
          const agent = connected.find((a) => a.id === m.agentId);
          return {
            id: laneId(index),
            color: agent ? `var(--agent-${agent.color})` : 'var(--ink-3)',
            loose: m.state === 'waiting',
          };
        })}
      />
      <div className={css.side}>
        <section className={`${css.box} ${css.goal}`} data-goal aria-label="The goal">
          <header className={css.head}>
            <strong>The goal</strong>
          </header>
          <div className={css.body}>
            <p className="voice selectable">{swarm.goal}</p>
            <p className={css.about} role="status">
              {statusOf(swarm, asking)}
            </p>
            <p className={css.about}>
              {swarm.workspace === 'own-copy' ? 'A copy each' : 'Same folder'}, started{' '}
              <When at={swarm.startedAt} />
            </p>
            <footer className={css.foot}>
              {swarm.status === 'working' ? (
                <Button
                  look="quiet"
                  icon={Stop}
                  disabled={busy}
                  onClick={() => run(api.agents.stopSwarm(swarm.id))}
                >
                  Stop them all
                </Button>
              ) : (
                <>
                  {ready.length > 1 && (
                    <Button
                      look="primary"
                      icon={ArrowsMerge}
                      disabled={busy}
                      onClick={() =>
                        run(
                          bringIn(
                            swarm.id,
                            ready.flatMap((m) => m.sessionId ?? []),
                          ),
                        )
                      }
                    >
                      Bring in all of it
                    </Button>
                  )}
                  <Button look="quiet" disabled={busy} onClick={() => void clear()}>
                    Clear this
                  </Button>
                </>
              )}
              {momentId && (
                <Button look="quiet" icon={ClockCounterClockwise} onClick={() => goTo({ momentId })}>
                  Timeline
                </Button>
              )}
            </footer>
          </div>
        </section>
        <Overlaps swarm={swarm} />
      </div>
      <div className={css.lanes}>
        {swarm.members.map((member, index) => (
          <Lane
            key={laneId(index)}
            id={laneId(index)}
            swarm={swarm}
            member={member}
            session={member.sessionId ? sessions[member.sessionId] : undefined}
          />
        ))}
      </div>
    </div>
  );
}

/** Names can hold a comma, like "Claude Code, work", so each one stands out by itself. */
const Names = ({ of }: { of: string[] }) =>
  of.map((name, i) => (
    <Fragment key={name}>
      {i > 0 && (i === of.length - 1 ? ' and ' : ', ')}
      <strong>{name}</strong>
    </Fragment>
  ));

function Overlaps({ swarm }: { swarm: Swarm }) {
  const connected = useAgents((s) => s.connected);
  if (swarm.overlaps.length === 0) return null;
  const name = (sessionId: string) => {
    const member = swarm.members.find((m) => m.sessionId === sessionId);
    return agentName(connected.find((a) => a.id === member?.agentId));
  };
  const sorted = [...swarm.overlaps].sort((a, b) => Number(a.settled) - Number(b.settled));
  return (
    <section className={css.overlaps} aria-label="Where they met">
      {sorted.map((o) => {
        const who = [...new Set(o.sessionIds.map(name))];
        const what = o.symbolId
          ? `${nameOfSymbol(o.symbolId)} in ${baseName(o.path)}`
          : `${baseName(o.path)}${o.settled ? ', in different places' : ''}`;
        return (
          <div
            key={`${o.path} ${o.symbolId ?? ''}`}
            className={css.overlap}
            data-settled={o.settled || undefined}
          >
            <p>
              {who.length > 1 ? <Names of={who} /> : 'Two of these agents'} {who.length > 2 ? 'all' : 'both'}{' '}
              changed {what}.{!o.settled && ' The later one checks it when its turn ends.'}
              {o.settled && o.symbolId && ' Checked.'}
            </p>
            <div>
              <Button
                look="quiet"
                onClick={() =>
                  goTo(o.symbolId ? { symbolId: o.symbolId } : { path: o.path }, { preview: true })
                }
              >
                Look at it
              </Button>
              {!o.settled && (
                <Button
                  look="quiet"
                  onClick={() => api.agents.settleOverlap(swarm.id, o.path, o.symbolId).catch(toastError)}
                >
                  It's fine
                </Button>
              )}
            </div>
          </div>
        );
      })}
    </section>
  );
}
