import { CaretDown, DotsThree, MagnifyingGlass, Plus, Trash } from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as practice from '../../../core/agents/drivers/practice';
import type { AgentSession, ChatHit, ConnectedAgent, Project } from '../../../shared';
import { api } from '../../api';
import { useAgents } from '../../state/agents';
import { useGraph } from '../../state/graph';
import { useProject } from '../../state/project';
import { useSettings } from '../../state/settings';
import { askPerson, Button, IconButton, Menu, toastError, When, Working } from '../../ui';
import { useKeysOf } from '../../workspace/keys';
import { openView } from '../../workspace/store';
import { connectAgent } from '../agents/public';
import { AllowedDialog } from './Allowed';
import css from './ChatPanel.module.css';
import { Composer } from './Composer';
import { Conversation } from './Conversation';
import { agentName, FixButton, hintFor, whoColor } from './Rows';
import { addToDraft, enterProject, NEW, newConversation, openAt, openSession, useChat } from './store';
import { isBusy, statusWords } from './words';

export const PRACTICE = 'practice';

export function ChatPanel({ visible }: { visible: boolean }) {
  const connected = useAgents((s) => s.connected);
  const sessions = useAgents((s) => s.sessions);
  const { open, listing, agentId } = useChat();
  const defaultId = useSettings((s) => s.agents.defaultAgentId);
  const project = useProject((s) => s.current);

  // Pick up where the person left off: the newest conversation of this project.
  const projectId = project?.id;
  const chosenFor = useRef<string | null>(null);
  useEffect(() => {
    if (projectId) enterProject(projectId);
  }, [projectId]);
  const [since] = useState(() => new Date().toISOString());
  const newest = useMemo(() => {
    const all = Object.values(sessions).sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt));
    return all.find((s) => !s.swarmId) ?? all[0];
  }, [sessions]);
  useEffect(() => {
    if (!projectId || chosenFor.current === projectId || !newest) return;
    chosenFor.current = projectId;
    // Something that started just now, a swarm for example, doesn't take over the panel.
    if (newest.startedAt > since) return;
    const { open: now, drafts } = useChat.getState();
    if (now === NEW && !drafts[NEW]) openSession(newest.id);
  }, [projectId, newest, since]);

  /** Ctrl+F looks through what was said, which the list of conversations does. */
  const [finding, setFinding] = useState(false);
  useEffect(() => {
    if (!listing) setFinding(false);
  }, [listing]);

  const session = open === NEW ? undefined : sessions[open];
  useEffect(() => {
    if (open !== NEW && !sessions[open]) useChat.setState({ open: NEW });
  }, [open, sessions]);

  const has = (id?: string | null) => connected.find((a) => a.id === id);
  const agent = session
    ? has(session.agentId)
    : (has(agentId) ??
      has(defaultId) ??
      (newest?.swarmId ? undefined : has(newest?.agentId)) ??
      connected[0]);

  if (connected.length === 0 && !newest) return <NobodyYet project={project} />;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: listens for Ctrl+F from anything inside
    <div
      className={css.panel}
      onKeyDown={(e) => {
        if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'f') return;
        e.preventDefault();
        setFinding(true);
        useChat.setState({ listing: true });
      }}
    >
      <Header session={session} listing={listing} />
      {listing ? (
        <SessionList current={open} finding={finding} />
      ) : (
        <>
          {session ? (
            <Conversation key={`read-${session.id}`} session={session} visible={visible} />
          ) : (
            <Beginning agent={agent} project={project} />
          )}
          {session?.problem && <Problem session={session} agent={agent} />}
          {agent ? (
            <Composer key={`write-${session?.id ?? NEW}`} session={session} agent={agent} />
          ) : (
            <NotConnected />
          )}
        </>
      )}
    </div>
  );
}

function Header({ session, listing }: { session?: AgentSession; listing: boolean }) {
  const newKeys = useKeysOf('chat.new');
  const others = useAgents(
    (s) => Object.values(s.sessions).filter((x) => x.id !== session?.id && x.status === 'asking').length,
  );
  const [renaming, setRenaming] = useState(false);
  const [allowed, setAllowed] = useState(false);
  const title = listing ? 'Conversations' : (session?.title ?? 'New conversation');
  return (
    <header className={css.header}>
      {renaming && session ? (
        <Rename session={session} onDone={() => setRenaming(false)} />
      ) : (
        <button
          type="button"
          className={css.title}
          aria-expanded={listing}
          onClick={() => useChat.setState({ listing: !listing })}
          onDoubleClick={() => session && !listing && setRenaming(true)}
        >
          <span>{title}</span>
          <CaretDown size={11} aria-hidden="true" data-open={listing} />
          {others > 0 && !listing && (
            <em>{others === 1 ? '1 needs an answer' : `${others} need an answer`}</em>
          )}
        </button>
      )}
      <IconButton icon={Plus} label="New conversation" keys={newKeys} onClick={() => newConversation()} />
      <Menu
        align="end"
        items={[
          ...(session
            ? [
                { label: 'Rename', run: () => setRenaming(true) },
                {
                  label: 'Delete this conversation',
                  danger: true,
                  run: () => void removeSession(session),
                },
                'divider' as const,
              ]
            : []),
          { label: 'See all agents at work', run: () => void openView('swarm', {}) },
          { label: 'What you always allow', run: () => setAllowed(true) },
          { label: 'Connect another agent', run: connectAgent },
        ]}
      >
        <button type="button" className={css.dots} aria-label="More">
          <DotsThree size={18} weight="bold" aria-hidden="true" />
        </button>
      </Menu>
      <AllowedDialog open={allowed} onClose={() => setAllowed(false)} />
    </header>
  );
}
function Rename({ session, onDone }: { session: AgentSession; onDone: () => void }) {
  const [title, setTitle] = useState(session.title);
  const save = () => {
    if (title.trim() && title !== session.title) api.agents.rename(session.id, title).catch(toastError);
    onDone();
  };
  return (
    <input
      className={css.rename}
      aria-label="Name of this conversation"
      value={title}
      // biome-ignore lint/a11y/noAutofocus: it opens because the person asked to type here
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setTitle(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter') save();
        if (e.key === 'Escape') onDone();
      }}
    />
  );
}
async function removeSession(session: AgentSession) {
  // An agent with its own copy of the project may have work in there that was never brought in.
  const { swarms } = useAgents.getState();
  const swarm = session.workspace === 'own-copy' ? swarms[session.swarmId ?? ''] : undefined;
  const left = swarm?.members.find((m) => m.sessionId === session.id)?.changed?.length ?? 0;
  const answer = await askPerson({
    title: `Delete "${session.title}"?`,
    text:
      left > 0
        ? `The conversation goes for good, and so does what the agent changed in ${left === 1 ? '1 file' : `${left} files`} of its own copy. That was never brought into the project.`
        : 'The conversation goes for good. Everything it changed stays in the project and on the timeline.',
    yes: isBusy(session) ? 'Stop it and delete' : 'Delete',
    danger: true,
  });
  if (answer === 'yes') await api.agents.end(session.id).catch(toastError);
}

function SessionList({ current, finding }: { current: string; finding: boolean }) {
  const sessions = useAgents((s) => s.sessions);
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (finding) search.current?.focus();
  }, [finding]);
  const all = Object.values(sessions).sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt));
  const words = query.trim().toLowerCase();
  const found = words ? all.filter((s) => s.title.toLowerCase().includes(words)) : all;
  const [hits, setHits] = useState<ChatHit[]>([]);
  useEffect(() => {
    let here = true;
    const timer = setTimeout(() => {
      const looking = words.length < 2 ? Promise.resolve([]) : api.agents.find(words);
      looking.then((next) => here && setHits(next)).catch(toastError);
    }, 140);
    return () => {
      here = false;
      clearTimeout(timer);
    };
  }, [words]);
  const busy = found.filter(isBusy);
  const rest = found.filter((s) => !isBusy(s));
  if (all.length === 0) {
    return (
      <div className={css.quiet}>
        <p>Nothing here yet. Conversations about this project are kept here, on this computer.</p>
      </div>
    );
  }
  return (
    <div ref={list} className={css.list}>
      <label className={css.search}>
        <MagnifyingGlass size={14} aria-hidden="true" />
        <input
          ref={search}
          value={query}
          placeholder="Find something you talked about"
          aria-label="Find something you talked about"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              // The writing box takes the keyboard next, and this Enter isn't meant for it.
              e.preventDefault();
              if (words) list.current?.querySelector<HTMLElement>('li button')?.click();
            }
            if (e.key !== 'Escape') return;
            e.preventDefault();
            if (query) setQuery('');
            else useChat.setState((s) => ({ listing: false, focus: s.focus + 1 }));
          }}
        />
      </label>
      {busy.length > 0 && <SessionGroup title="Going on now" sessions={busy} current={current} />}
      {rest.length > 0 && (
        <SessionGroup title={busy.length > 0 ? 'Before' : ''} sessions={rest} current={current} />
      )}
      {words && hits.length > 0 && (
        <section>
          <h3>Said in conversations</h3>
          <ul>
            {hits.map((hit) => (
              <li key={hit.itemId}>
                <button type="button" className={css.hit} onClick={() => openAt(hit.sessionId, hit.itemId)}>
                  <span className="voice">
                    {hit.line.slice(0, hit.from)}
                    <mark>{hit.line.slice(hit.from, hit.to)}</mark>
                    {hit.line.slice(hit.to)}
                  </span>
                  <small>
                    {sessions[hit.sessionId]?.title}, <When at={hit.at} />
                  </small>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {words && found.length + hits.length === 0 && <p className={css.none}>Nobody said that here.</p>}
    </div>
  );
}
function SessionGroup({
  title,
  sessions,
  current,
}: {
  title: string;
  sessions: AgentSession[];
  current: string;
}) {
  const connected = useAgents((s) => s.connected);
  return (
    <section>
      {title && <h3>{title}</h3>}
      <ul>
        {sessions.map((session) => {
          const agent = connected.find((a) => a.id === session.agentId);
          return (
            <li key={session.id} style={whoColor(agent)}>
              <button
                type="button"
                className={css.session}
                aria-current={session.id === current || undefined}
                onClick={() => openSession(session.id, { focus: true })}
              >
                <span className={css.mark} aria-hidden="true" />
                <span className={css.sessionTitle}>{session.title}</span>
                <span className={css.sessionAbout}>
                  <span>{agentName(agent)}</span>
                  {statusWords(session) ? (
                    <span data-status={session.status}>
                      {session.status === 'working' && <Working kind="think" />}
                      {statusWords(session)}
                    </span>
                  ) : (
                    <When at={session.lastActiveAt} />
                  )}
                </span>
              </button>
              <IconButton
                icon={Trash}
                size="s"
                className={css.trash}
                label="Delete this conversation"
                onClick={() => void removeSession(session)}
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** What the practice agent can do comes from its own area. These are here in case it says nothing. */
function practiceIdeas(): string[] {
  const { suggestions } = { ...practice } as { suggestions?: () => unknown };
  const given: unknown = suggestions?.();
  const texts = Array.isArray(given)
    ? given.map((s) => (typeof s === 'string' ? s : (s?.text ?? s?.prompt ?? s?.title)))
    : [];
  const good = texts.filter((t): t is string => typeof t === 'string' && t !== '');
  return good.length > 0 ? good : ['Add a second cup with a longer steep'];
}
function useIdeas(agent: ConnectedAgent | undefined, isSample: boolean): string[] {
  const graph = useGraph((s) => s.graph);
  const into = useGraph((s) => s.into);
  return useMemo(() => {
    if (!agent) return [];
    if (agent.kind === PRACTICE) return isSample ? practiceIdeas() : [];
    const busiest = Object.values(graph.symbols)
      .filter((s) => s.kind !== 'type' && s.kind !== 'file')
      .sort((a, b) => (into.get(b.id)?.length ?? 0) - (into.get(a.id)?.length ?? 0))[0];
    return [
      'Show me around this project',
      ...(busiest ? [`What does ${busiest.name} do, and who uses it?`] : []),
      'Find one thing worth tidying up, and tell me why before you change it',
    ];
  }, [agent, isSample, graph, into]);
}
/** A conversation that hasn't started: who it's with, and a few ways to begin. */
function Beginning({ agent, project }: { agent?: ConnectedAgent; project: Project | null }) {
  const ideas = useIdeas(agent, project?.isSample ?? false);
  const empty = useChat((s) => !s.drafts[NEW]?.text);
  if (!agent) return <div className={css.beginning} />;
  const outside = agent.kind === PRACTICE && !project?.isSample;
  return (
    <div className={css.beginning} style={whoColor(agent)}>
      <h2 className="voice">Where should {agent.name} start?</h2>
      <p>
        {outside
          ? 'It follows a script and only knows the practice project. Connect a real agent to work on this one.'
          : agent.kind === PRACTICE
            ? 'It follows a script, and really changes the practice project. Try one of these.'
            : 'Type @ to point at a file or a function. Everything it changes lands on the timeline, so you can always go back.'}
      </p>
      {outside && (
        <Button look="primary" onClick={connectAgent}>
          Connect an agent
        </Button>
      )}
      {ideas.length > 0 && empty && (
        <ul>
          {ideas.map((idea) => (
            <li key={idea}>
              <button type="button" className="voice" onClick={() => addToDraft(NEW, { text: idea })}>
                {idea}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Problem({ session, agent }: { session: AgentSession; agent?: ConnectedAgent }) {
  const quiet = useAgents((s) => Boolean(s.items[session.id]?.length));
  // Once something was said, the conversation itself shows what went wrong.
  if (quiet || !session.problem) return null;
  return (
    <div className={css.problem} role="alert">
      <p>{session.problem.message}</p>
      {hintFor(session.problem, agent) && <small>{session.problem.hint}</small>}
      <FixButton fix={session.problem.fix} agent={agent} />
    </div>
  );
}
function NotConnected() {
  return (
    <div className={css.notConnected}>
      <p>This agent isn't connected anymore. You can still read what was said.</p>
      <div>
        <Button onClick={() => newConversation()}>New conversation</Button>
        <Button look="quiet" onClick={connectAgent}>
          Connect an agent
        </Button>
      </div>
    </div>
  );
}

const art = ['+-----+      +-----+', '| you |------|  ?  |', '+-----+      +-----+'].join('\n');
function NobodyYet({ project }: { project: Project | null }) {
  const [busy, setBusy] = useState(false);
  const practiceAgent = () => {
    setBusy(true);
    api.agents
      .connect({ kind: PRACTICE, auth: 'none' })
      .then((agent) => newConversation(agent.id))
      .catch(toastError)
      .finally(() => setBusy(false));
  };
  return (
    <div className={css.nobody}>
      <pre aria-hidden="true">{art}</pre>
      <h2>Nobody to talk to yet</h2>
      <p>
        Connect an agent you already use, or bring an API key. It works in this project, and you see every
        step.
      </p>
      <Button look="primary" onClick={connectAgent}>
        Connect an agent
      </Button>
      {project?.isSample && (
        <Button look="quiet" disabled={busy} onClick={practiceAgent}>
          Try it with the practice agent
        </Button>
      )}
    </div>
  );
}
