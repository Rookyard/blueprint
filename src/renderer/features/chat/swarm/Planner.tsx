import { CaretDown, Plus, UsersThree, X } from '@phosphor-icons/react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { suggestions } from '../../../../core/agents/drivers/practice';
import type { CopyPlan } from '../../../../shared';
import { api } from '../../../api';
import { useAgents } from '../../../state/agents';
import { useGraph } from '../../../state/graph';
import { useProject } from '../../../state/project';
import { useSettings } from '../../../state/settings';
import { Button, Choice, IconButton, Menu, toastError, Working } from '../../../ui';
import { agentName, whoColor } from '../Rows';
import { count } from '../words';
import {
  addLane,
  clearPlan,
  editLane,
  type PlannedMember,
  partsProblem,
  readArea,
  removeLane,
  takeSuggestion,
  usePlan,
  whoJoins,
} from './plan';
import css from './Swarm.module.css';
import { Wires } from './wires';

/** Putting a swarm together: the goal, who's in it, and what each of them does. */
export function Planner() {
  const plan = usePlan();
  const connected = useAgents((s) => s.connected);
  const settings = useSettings((s) => s.agents);
  const { defaultAgentId: defaultId } = settings;
  const board = useRef<HTMLDivElement>(null);
  const goalBox = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState<string | null>(null);
  const [copy, setCopy] = useState<CopyPlan | null>(null);
  const workspace = plan.workspace ?? settings.workspace;
  const problem = partsProblem(plan);
  const planners = connected.filter((a) => a.kind !== 'practice');
  const waiting = Math.max(0, plan.members.length - settings.maxAtOnce);

  useEffect(() => goalBox.current?.focus(), []);
  useEffect(() => {
    if (workspace === 'own-copy' && !copy) api.agents.planCopy().then(setCopy).catch(toastError);
  }, [workspace, copy]);

  const suggest = async (agentId: string, name: string) => {
    setAsked(name);
    try {
      const parts = Math.max(2, plan.members.length);
      takeSuggestion(await api.agents.suggestSplit({ agentId, goal: plan.goal, parts }));
    } catch (error) {
      toastError(error);
    } finally {
      setAsked(null);
    }
  };
  const start = async () => {
    setBusy(true);
    try {
      await api.agents.startSwarm({
        goal: plan.goal,
        workspace,
        members: plan.members.map((m) => ({ agentId: m.agentId, brief: m.brief, area: readArea(m.area) })),
        ...(workspace === 'own-copy' ? { alsoCopy: plan.alsoCopy } : {}),
      });
      clearPlan();
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  };

  const [first] = planners;
  return (
    <div className={css.board} ref={board}>
      <Wires
        box={board}
        ends={[
          ...plan.members.map((m) => {
            const agent = connected.find((a) => a.id === m.agentId);
            return { id: m.id, color: agent ? `var(--agent-${agent.color})` : 'var(--ink-3)' };
          }),
          { id: 'add', color: 'var(--line-2)', loose: true },
        ]}
      />
      <div className={css.side}>
        <section className={`${css.box} ${css.goal}`} data-goal aria-label="The goal">
          <header className={css.head}>
            <strong>The goal</strong>
          </header>
          <div className={css.body}>
            <textarea
              ref={goalBox}
              className={`${css.field} voice`}
              aria-label="What they should build together"
              placeholder="What should they build together?"
              value={plan.goal}
              onChange={(e) => usePlan.setState({ goal: e.target.value })}
            />
            {first && (
              <div>
                {asked ? (
                  <Working kind="wire" label={`${asked} is planning who does what`} />
                ) : planners.length === 1 ? (
                  <Button disabled={!plan.goal.trim()} onClick={() => suggest(first.id, first.name)}>
                    Ask {first.name} to split it up
                  </Button>
                ) : (
                  <Menu
                    items={planners.map((a) => ({ label: a.name, run: () => void suggest(a.id, a.name) }))}
                  >
                    <Button disabled={!plan.goal.trim()}>
                      Ask an agent to split it up <CaretDown size={11} aria-hidden="true" />
                    </Button>
                  </Menu>
                )}
              </div>
            )}
            <div className={css.options}>
              <Choice
                label="Where they work"
                value={workspace}
                options={[
                  { value: 'shared', label: 'Same folder' },
                  { value: 'own-copy', label: 'A copy each' },
                ]}
                onChange={(value) => usePlan.setState({ workspace: value })}
              />
              <p className={css.about}>
                {workspace === 'shared'
                  ? 'Everyone works in the project at once. When two change the same function, you see it and the later one is told.'
                  : `Each gets a copy of the project${copy ? ` (${count(copy.files, 'file')}, ${size(copy.bytes)})` : ''}. When one is done, you bring its work in.`}
              </p>
              {workspace === 'own-copy' && copy && copy.leftOut.length > 0 && (
                <label className={css.check}>
                  <input
                    type="checkbox"
                    checked={plan.alsoCopy.length > 0}
                    onChange={(e) => usePlan.setState({ alsoCopy: e.target.checked ? copy.leftOut : [] })}
                  />
                  <span>
                    Copy {copy.leftOut.join(', ')} too.{' '}
                    {copy.leftOut.length === 1
                      ? 'It looks private, so normally it stays here.'
                      : 'They look private, so normally they stay here.'}
                  </span>
                </label>
              )}
            </div>
            <div className={css.options}>
              <div className={css.start}>
                <Button look="primary" icon={UsersThree} disabled={problem !== null || busy} onClick={start}>
                  Start {count(plan.members.length, 'agent')}
                </Button>
                <Button look="quiet" onClick={clearPlan}>
                  Never mind
                </Button>
              </div>
              <p className={css.about} role="status">
                {problem ??
                  (waiting > 0
                    ? `${settings.maxAtOnce} work at once. ${count(waiting, 'agent')} will wait for a free place.`
                    : 'The timeline keeps a point from right before they start.')}
              </p>
            </div>
          </div>
        </section>
      </div>
      <div className={css.lanes}>
        {plan.members.map((member) => (
          <PlannedLane key={member.id} member={member} last={plan.members.length === 1} />
        ))}
        <button
          type="button"
          className={css.add}
          data-lane="add"
          onClick={() => {
            const used = plan.members.map((m) => m.agentId);
            const all = whoJoins(connected, defaultId);
            const again = used.findLast((id) => connected.some((a) => a.id === id));
            const next = all.find((id) => !used.includes(id)) ?? again ?? all[0];
            if (next) addLane(next);
          }}
        >
          <Plus size={14} aria-hidden="true" />
          Add an agent
        </button>
      </div>
    </div>
  );
}
const size = (bytes: number) =>
  bytes < 1_000_000
    ? `${Math.max(1, Math.round(bytes / 1000))} KB`
    : `${Math.round(bytes / 100_000) / 10} MB`;

function PlannedLane({ member, last }: { member: PlannedMember; last: boolean }) {
  const connected = useAgents((s) => s.connected);
  const files = useGraph((s) => s.graph.files);
  const agent = connected.find((a) => a.id === member.agentId);
  const id = useId();
  const stay = useRef<HTMLDivElement>(null);
  const folders = useMemo(() => {
    const found = new Set<string>();
    for (const path of Object.keys(files)) {
      const parts = path.split('/');
      for (let i = 1; i < parts.length; i++) found.add(parts.slice(0, i).join('/'));
    }
    return [...found].sort();
  }, [files]);
  const name = agentName(agent);
  const isSample = useProject((s) => s.current?.isSample ?? false);
  const taken = usePlan((s) => s.members.map((m) => m.brief).join('\n'));
  // It follows a script, so it says which parts it knows. In any other project it knows none.
  const knows = agent?.kind === 'practice' && member.brief === '' && isSample ? suggestions() : [];
  return (
    <article className={`${css.box} ${css.lane}`} data-lane={member.id} style={whoColor(agent)}>
      <header className={css.head}>
        <Menu
          items={connected.map((a) => ({
            label: a.name,
            checked: a.id === member.agentId,
            run: () => editLane(member.id, { agentId: a.id }),
          }))}
        >
          <button type="button" className={css.pick} aria-label={`Agent: ${name}. Change`}>
            <span>{name}</span>
            <CaretDown size={11} aria-hidden="true" />
          </button>
        </Menu>
        {!last && (
          <IconButton
            icon={X}
            size="s"
            className={css.drop}
            label={`Take ${name} out`}
            onClick={() => removeLane(member.id)}
          />
        )}
      </header>
      <div className={css.body}>
        <textarea
          className={`${css.field} voice`}
          aria-label={`${name}'s part`}
          placeholder={`What does ${name} do?`}
          value={member.brief}
          onChange={(e) => editLane(member.id, { brief: e.target.value })}
        />
        {agent?.kind === 'practice' && !isSample && (
          <p className={css.about}>It follows a script and only knows the practice project.</p>
        )}
        {knows.length > 0 && (
          <div className={css.knows}>
            {knows
              .filter((part) => !taken.includes(part))
              .map((part) => (
                <button key={part} type="button" onClick={() => editLane(member.id, { brief: part })}>
                  {part}
                </button>
              ))}
          </div>
        )}
        <div ref={stay} className={css.stay}>
          <label htmlFor={id}>Stays in</label>
          <input
            id={id}
            value={member.area}
            placeholder="anywhere"
            spellCheck={false}
            onChange={(e) => editLane(member.id, { area: e.target.value })}
          />
          {folders.length > 0 && (
            <Menu
              align="end"
              under={stay}
              items={folders.map((f) => ({ label: f, run: () => editLane(member.id, { area: f }) }))}
            >
              <IconButton icon={CaretDown} size="s" label="Pick a folder" />
            </Menu>
          )}
        </div>
      </div>
    </article>
  );
}
