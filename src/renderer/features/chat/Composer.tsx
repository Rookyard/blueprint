import { At, CaretDown, Function as FunctionIcon, PaperPlaneRight, Stop, X } from '@phosphor-icons/react';
import {
  type DragEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { AgentSession, ConnectedAgent, PromptInput } from '../../../shared';
import { api } from '../../api';
import { startSession, useAgents } from '../../state/agents';
import { useGraph } from '../../state/graph';
import { useProject } from '../../state/project';
import { Button, cx, IconButton, Menu, type MenuItem, toast, toastError } from '../../ui';
import { useWorkspace } from '../../workspace/store';
import { fileIcon } from '../files/public';
import { Attachments, attachmentLabel, Pictures } from './Attachments';
import css from './Composer.module.css';
import { pastPrompts, rememberPrompt } from './history';
import {
  type Candidate,
  candidates,
  droppedPaths,
  findCandidates,
  insertMention,
  mentionAt,
} from './mention';
import { isPicture, MOST_BYTES, MOST_PICTURES, readPicture, whenReady } from './pictures';
import { whoColor } from './Rows';
import {
  type Attachment,
  addToDraft,
  clearDraft,
  draftOf,
  NEW,
  newConversation,
  openSession,
  sameAttachment,
  setDraft,
  useChat,
} from './store';
import { isBusy } from './words';

/** Where the person writes. It never waits for the agent: what's sent meanwhile gets in line. */
export function Composer({ session, agent }: { session?: AgentSession; agent: ConnectedAgent }) {
  const key = session?.id ?? NEW;
  const draft = useChat((s) => draftOf(s, key));
  const focus = useChat((s) => s.focus);
  const choice = useChat((s) => s.choices[agent.id]);
  const projectId = useProject((s) => s.current?.id ?? '');
  const area = useRef<HTMLTextAreaElement>(null);
  const [cursor, setCursor] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [dropping, setDropping] = useState(false);
  const [sending, setSending] = useState(false);
  const [active, setActive] = useState<string>();
  const listId = useId();
  const past = useRef<{ list: string[]; at: number; own: string } | null>(null);

  useEffect(() => {
    if (focus === 0) return;
    const box = area.current;
    box?.focus();
    box?.setSelectionRange(box.value.length, box.value.length);
  }, [focus]);

  const mention = mentionAt(draft.text, cursor);
  const open = mention !== null && mention.start !== dismissed;
  const setText = (text: string, at = text.length) => {
    setDraft(key, { text });
    setCursor(at);
    // After React has put the new text in, or the cursor would jump to the end.
    requestAnimationFrame(() => area.current?.setSelectionRange(at, at));
  };
  const attach = useCallback((list: Attachment[]) => addToDraft(key, { attach: list }), [key]);

  const pick = (found: Candidate) => {
    if (!mention) return;
    const next = insertMention(draft.text, mention.start, cursor, found.name);
    attach([found.attachment]);
    setText(next.text, next.cursor);
  };

  const addPictures = async (files: File[]) => {
    let at: AgentSession | null = session ?? null;
    try {
      if (!at) {
        // Only a running agent can say whether it takes pictures.
        const started = await startSession({ agentId: agent.id, ...choice });
        setDraft(started.id, draftOf(useChat.getState(), key));
        clearDraft(key);
        openSession(started.id, { focus: true });
        at = await whenReady(started.id);
      }
      if (!at?.pictures) {
        toast(`${agent.name} can't take pictures here.`, {
          hint: 'Put the file in the project and point at it with "@" instead.',
        });
        return;
      }
      if (files.some((f) => f.size > MOST_BYTES)) {
        toast('That picture is too big.', { hint: 'Up to 5 MB each works.' });
      }
      const small = files.filter((f) => f.size <= MOST_BYTES);
      const pictures = await Promise.all(small.map(readPicture));
      const now = draftOf(useChat.getState(), at.id).pictures;
      setDraft(at.id, { pictures: [...now, ...pictures].slice(0, MOST_PICTURES) });
    } catch (error) {
      toastError(error);
    }
  };

  const busy = session ? isBusy(session) : false;
  const ready = draft.text.trim() !== '' || draft.attach.length > 0 || draft.pictures.length > 0;
  const send = async () => {
    if (!ready || sending) return;
    const input: PromptInput = {
      text: draft.text.trim(),
      ...(draft.attach.length > 0 ? { attach: draft.attach } : {}),
      ...(draft.pictures.length > 0 ? { pictures: draft.pictures } : {}),
    };
    setSending(true);
    past.current = null;
    let id = session?.id;
    try {
      if (!id) {
        id = (await startSession({ agentId: agent.id, ...choice })).id;
        openSession(id, { focus: true });
      }
      clearDraft(key);
      setCursor(0);
      // What has to wait is shown right above this box, so then nothing moves.
      if (!busy) useChat.setState((s) => ({ sent: s.sent + 1 }));
      rememberPrompt(projectId, input.text);
      await api.agents.send(id, input);
    } catch (error) {
      // Nothing typed is ever lost to an error.
      const back = id ?? key;
      if (!draftOf(useChat.getState(), back).text) setDraft(back, draft);
      toastError(error);
    } finally {
      setSending(false);
    }
  };

  const recall = (step: 1 | -1): boolean => {
    past.current ??= { list: pastPrompts(projectId), at: -1, own: draft.text };
    const memory = past.current;
    const at = memory.at + step;
    if (at < -1 || at >= memory.list.length) return at < -1;
    memory.at = at;
    setText(at === -1 ? memory.own : (memory.list[at] ?? ''));
    return true;
  };
  const picker = useRef<PickerHandle>(null);
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (open && picker.current?.key(e.key)) {
      e.preventDefault();
      return;
    }
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      setDismissed(mention.start);
    } else if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      void send();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const { selectionStart, selectionEnd } = e.currentTarget;
      const untouched = past.current ? past.current.list[past.current.at] === draft.text : draft.text === '';
      if (e.ctrlKey || e.metaKey || e.shiftKey || selectionStart !== selectionEnd || !untouched) return;
      if (e.key === 'ArrowDown' && !past.current) return;
      if (recall(e.key === 'ArrowUp' ? 1 : -1)) e.preventDefault();
    }
  };

  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    setDropping(false);
    const dropped = [...e.dataTransfer.types]
      .filter((type) => type !== 'Files')
      .flatMap((type) => droppedPaths(e.dataTransfer.getData(type)));
    const pictures = [...e.dataTransfer.files].filter(isPicture);
    if (pictures.length > 0) {
      void addPictures(pictures);
      return;
    }
    const outside = e.dataTransfer.types.includes('Files');
    const files = new Set(await api.files.all().catch(() => []));
    const found = [...new Set(dropped.filter((path) => files.has(path)))];
    if (found.length > 0) attach(found.map((path) => ({ kind: 'file', path })));
    else if (outside) {
      toast('Only files from this project can go along.', { hint: 'Copy it into the project first.' });
    }
  };

  return (
    <div className={css.wrap} style={whoColor(agent)}>
      {session?.queue && <Queue session={session} />}
      {open && (
        <Picker
          ref={picker}
          query={mention.query}
          attached={draft.attach}
          onPick={pick}
          listId={listId}
          onActive={setActive}
        />
      )}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: dropping a file is an extra way, "@" does the same */}
      <div
        className={cx(css.box, dropping && css.dropping)}
        data-tour="composer"
        onDragOver={(e) => {
          e.preventDefault();
          setDropping(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
        }}
        onDrop={onDrop}
      >
        <Attachments
          list={draft.attach}
          onRemove={(a) => setDraft(key, { attach: draft.attach.filter((b) => !sameAttachment(a, b)) })}
        />
        <Pictures
          list={draft.pictures}
          onRemove={(p) => setDraft(key, { pictures: draft.pictures.filter((x) => x !== p) })}
        />
        <textarea
          ref={area}
          data-first-focus
          className="voice"
          rows={1}
          value={draft.text}
          placeholder={
            busy ? 'Add something. It goes out when this is done.' : `Tell ${agent.name} what you'd like`
          }
          aria-label={`Message to ${agent.name}`}
          aria-autocomplete="list"
          aria-controls={open && active ? listId : undefined}
          aria-activedescendant={open ? active : undefined}
          spellCheck
          onChange={(e) => {
            setDraft(key, { text: e.target.value });
            setCursor(e.target.selectionStart);
            setDismissed((was) => (mentionAt(e.target.value, e.target.selectionStart) ? was : null));
          }}
          onSelect={(e) => setCursor(e.currentTarget.selectionStart)}
          onPaste={(e) => {
            const pictures = [...e.clipboardData.files].filter(isPicture);
            if (pictures.length === 0) return;
            e.preventDefault();
            void addPictures(pictures);
          }}
          onKeyDown={onKeyDown}
        />
        <div className={css.bar}>
          <AgentChoice agent={agent} session={session} />
          {!busy && <ModelChoice agent={agent} session={session} />}
          <span className={css.space} />
          <IconButton
            icon={At}
            size="m"
            label="Attach a file or function"
            onClick={() => {
              const at = area.current?.selectionStart ?? draft.text.length;
              const before = draft.text.slice(0, at);
              const gap = before && !/\s$/.test(before) ? ' ' : '';
              setText(`${before}${gap}@${draft.text.slice(at)}`, at + gap.length + 1);
              setDismissed(null);
              area.current?.focus();
            }}
          />
          {busy && session && <StopButton session={session} />}
          {(!busy || ready) && (
            <Button
              look="primary"
              icon={PaperPlaneRight}
              disabled={!ready || sending}
              onClick={send}
              data-tour="send"
            >
              <span className={css.word}>{busy ? 'Queue' : 'Send'}</span>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function StopButton({ session }: { session: AgentSession }) {
  const [stopping, setStopping] = useState(false);
  return (
    <Button
      icon={Stop}
      disabled={stopping}
      onClick={() => {
        setStopping(true);
        api.agents
          .stop(session.id)
          .catch(toastError)
          .finally(() => setStopping(false));
      }}
    >
      {stopping ? 'Stopping' : 'Stop'}
    </Button>
  );
}

function Queue({ session }: { session: AgentSession }) {
  const held = !isBusy(session);
  return (
    <section className={css.queue} aria-label="Waiting to be sent">
      <p>
        {held ? 'Held back when it stopped' : 'Goes out when this is done'}
        {held && (
          <Button look="quiet" onClick={() => api.agents.sendQueued(session.id).catch(toastError)}>
            Send now
          </Button>
        )}
      </p>
      <ol>
        {session.queue?.map((q) => {
          const label = q.input.text || (q.input.attach ?? []).map(attachmentLabel).join(', ') || 'A picture';
          return (
            <li key={q.id}>
              <span className="voice">{label}</span>
              <IconButton
                icon={X}
                size="s"
                label="Don't send this"
                onClick={() => {
                  // Back into the writing box when that's empty, so the words aren't lost.
                  api.agents.unqueue(session.id, q.id).catch(toastError);
                  const now = draftOf(useChat.getState(), session.id);
                  if (!now.text && now.attach.length === 0) addToDraft(session.id, q.input);
                }}
              />
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function AgentChoice({ agent, session }: { agent: ConnectedAgent; session?: AgentSession }) {
  const connected = useAgents((s) => s.connected);
  const items: MenuItem[] = [
    { heading: session ? 'Start a new conversation with' : 'Who should do it' },
    ...connected.map(
      (a): MenuItem => ({
        label: a.name,
        checked: session ? undefined : a.id === agent.id,
        run: () => {
          if (session) {
            const now = draftOf(useChat.getState(), session.id);
            newConversation(a.id);
            if (now.text || now.attach.length > 0) {
              addToDraft(NEW, now);
              clearDraft(session.id);
            }
          } else useChat.setState({ agentId: a.id });
        },
      }),
    ),
  ];
  return (
    <Menu items={items} side="top">
      <button type="button" className={css.pick} aria-label={`Agent: ${agent.name}`}>
        <span className={css.mark} aria-hidden="true" />
        <span>{agent.name}</span>
        <CaretDown size={10} aria-hidden="true" />
      </button>
    </Menu>
  );
}
function ModelChoice({ agent, session }: { agent: ConnectedAgent; session?: AgentSession }) {
  const sessions = useAgents((s) => s.sessions);
  const choice = useChat((s) => s.choices[agent.id]);
  // Before the first message the program hasn't said what it offers. The last conversation knows.
  const known =
    session ??
    Object.values(sessions)
      .filter((s) => s.agentId === agent.id && (s.models || s.modes))
      .sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))[0];
  const model = (session ? session.model : (choice?.model ?? agent.model)) ?? known?.uses?.model;
  const mode = (session ? session.mode : choice?.mode) ?? known?.uses?.mode;
  const choose = (patch: { model?: string; mode?: string }) => {
    useChat.setState((s) => ({ choices: { ...s.choices, [agent.id]: { ...choice, ...patch } } }));
    if (!session) return;
    const work = patch.model
      ? api.agents.setModel(session.id, patch.model)
      : api.agents.setMode(session.id, patch.mode ?? '');
    work.catch(toastError);
  };
  const nameOf = (list: Array<{ id: string; name: string }>, id?: string) =>
    list.find((m) => m.id === id)?.name;
  return (
    <>
      {known?.models && known.models.length > 1 && (
        <Menu
          side="top"
          items={[
            { heading: 'Model' },
            ...known.models.map((m) => ({
              label: m.name,
              checked: m.id === model,
              run: () => choose({ model: m.id }),
            })),
          ]}
        >
          <button type="button" className={css.pick} aria-label="Model">
            <span>{nameOf(known.models, model) ?? 'Model'}</span>
            <CaretDown size={10} aria-hidden="true" />
          </button>
        </Menu>
      )}
      {known?.modes && known.modes.length > 1 && (
        <Menu
          side="top"
          items={[
            { heading: 'How it works' },
            ...known.modes.map((m) => ({
              label: m.name,
              checked: m.id === mode,
              run: () => choose({ mode: m.id }),
            })),
          ]}
        >
          <button type="button" className={css.pick} aria-label="Mode">
            <span>{nameOf(known.modes, mode) ?? 'Mode'}</span>
            <CaretDown size={10} aria-hidden="true" />
          </button>
        </Menu>
      )}
    </>
  );
}

interface PickerHandle {
  /** True when the list used this key. */
  key(name: string): boolean;
}
function Picker({
  query,
  attached,
  onPick,
  listId,
  onActive,
  ref,
}: {
  query: string;
  attached: Attachment[];
  onPick: (c: Candidate) => void;
  listId: string;
  /** The id of the marked option, for screen readers. */
  onActive: (id: string | undefined) => void;
  ref: React.RefObject<PickerHandle | null>;
}) {
  const graph = useGraph((s) => s.graph);
  const tabs = useWorkspace((s) => s.tabs);
  const [files, setFiles] = useState<string[]>([]);
  const [at, setAt] = useState(0);
  useEffect(() => {
    const load = () => void api.files.all().then(setFiles, () => {});
    load();
    // An agent saving its work changes nothing about which files there are.
    return api.on('files:changed', (changes) => {
      if (changes.some((c) => c.type !== 'changed')) load();
    });
  }, []);
  const all = useMemo(() => candidates(files, graph), [files, graph]);
  const found = useMemo(() => {
    const openFiles = Object.values(tabs)
      .filter((t) => t.type === 'editor')
      .map((t) => (t.params as { path?: string }).path ?? '');
    return findCandidates(all, query, openFiles).filter(
      (c) => !attached.some((a) => sameAttachment(a, c.attachment)),
    );
  }, [all, query, tabs, attached]);
  const active = Math.min(at, found.length - 1);
  useEffect(() => {
    onActive(active >= 0 ? `${listId}-${active}` : undefined);
    return () => onActive(undefined);
  }, [active, listId, onActive]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new word starts at the best match again
  useEffect(() => setAt(0), [query]);
  useEffect(() => {
    ref.current = {
      key: (name) => {
        if (found.length === 0) return false;
        if (name === 'ArrowDown') setAt((active + 1) % found.length);
        else if (name === 'ArrowUp') setAt((active - 1 + found.length) % found.length);
        else if (name === 'Enter' || name === 'Tab') {
          const choice = found[active];
          if (choice) onPick(choice);
        } else return false;
        return true;
      },
    };
    return () => {
      ref.current = null;
    };
  }, [found, active, onPick, ref]);
  if (found.length === 0) {
    return query ? <div className={css.picker}>Nothing here is called "{query}".</div> : null;
  }
  return (
    <div className={css.picker} id={listId} role="listbox" aria-label="Files and functions">
      {found.map((c, index) => {
        const Icon = c.kind === 'file' ? fileIcon(`${c.place}/${c.name}`) : FunctionIcon;
        return (
          <div
            key={JSON.stringify(c.attachment)}
            id={`${listId}-${index}`}
            role="option"
            tabIndex={-1}
            aria-selected={index === active}
            className={css.candidate}
            onPointerMove={() => setAt(index)}
            onPointerDown={(e) => {
              e.preventDefault();
              onPick(c);
            }}
          >
            <Icon size={14} aria-hidden="true" />
            <span>{c.name}</span>
            <small>{c.place}</small>
          </div>
        );
      })}
    </div>
  );
}
