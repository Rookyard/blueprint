/** What the chat panel is showing, and what the person is in the middle of writing. */
import { create } from 'zustand';
import type { Picture, PromptInput } from '../../../shared';
import { useWorkspace } from '../../workspace/store';

export type Attachment = NonNullable<PromptInput['attach']>[number];
export interface Draft {
  text: string;
  attach: Attachment[];
  pictures: Picture[];
}
/** The key for a conversation that hasn't started yet. */
export const NEW = 'new';
const blank: Draft = { text: '', attach: [], pictures: [] };

interface ChatState {
  /** Whose conversations these are. Null until a project's chat was open. */
  projectId: string | null;
  /** The conversation on screen, or `NEW`. */
  open: string;
  /** The list of conversations is showing instead. */
  listing: boolean;
  /** Who a new conversation is with. Null means the default agent. */
  agentId: string | null;
  drafts: Record<string, Draft>;
  /** The model and mode picked last, by agent. */
  choices: Record<string, { model?: string; mode?: string }>;
  /** An entry to scroll to, from a search. */
  jump: { sessionId: string; itemId: string; count: number } | null;
  /** Goes up when the writing box should take the keyboard. */
  focus: number;
}
export const useChat = create<ChatState>(() => ({
  projectId: null,
  open: NEW,
  listing: false,
  agentId: null,
  drafts: {},
  choices: {},
  jump: null,
  focus: 0,
}));

/**
 * Half-written messages point at one project's files, so they don't follow into the next. They wait
 * for the person to come back, also after a restart.
 */
export function enterProject(projectId: string) {
  useChat.setState((s) => {
    if (s.projectId === projectId) return s;
    const drafts = keptDrafts(projectId);
    if (s.projectId === null) {
      // Something may be waiting already, such as a message from the home screen. It goes below.
      for (const [key, draft] of Object.entries(s.drafts)) {
        const text = [drafts[key]?.text.trimEnd(), draft.text].filter(Boolean).join('\n\n');
        drafts[key] = { ...draft, text, attach: [...(drafts[key]?.attach ?? []), ...draft.attach] };
      }
      return { projectId, drafts };
    }
    return { projectId, open: NEW, listing: false, drafts, jump: null };
  });
}

const keyFor = (projectId: string) => `chat-drafts:${projectId}`;
function keptDrafts(projectId: string): Record<string, Draft> {
  try {
    const kept = JSON.parse(localStorage.getItem(keyFor(projectId)) ?? '{}') as Record<
      string,
      Partial<Draft>
    >;
    return Object.fromEntries(
      Object.entries(kept).flatMap(([key, { text, attach }]) =>
        typeof text === 'string'
          ? [[key, { ...blank, text, attach: Array.isArray(attach) ? attach : [] }]]
          : [],
      ),
    );
  } catch {
    return {};
  }
}
function keepDrafts({ projectId, drafts }: ChatState) {
  if (projectId === null) return;
  // Pictures are too big to keep this way.
  const kept = Object.entries(drafts).flatMap(([key, { text, attach }]) =>
    text.trim() || attach.length > 0 ? [[key, { text, attach }] as const] : [],
  );
  try {
    if (kept.length === 0) localStorage.removeItem(keyFor(projectId));
    else localStorage.setItem(keyFor(projectId), JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Storage is full or off. The words are still in the box.
  }
}
let keeping: ReturnType<typeof setTimeout> | undefined;
useChat.subscribe((now, before) => {
  if (now.projectId !== before.projectId) {
    clearTimeout(keeping);
    keepDrafts(before);
  } else if (now.drafts !== before.drafts) {
    clearTimeout(keeping);
    keeping = setTimeout(() => keepDrafts(useChat.getState()), 300);
  }
});
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => keepDrafts(useChat.getState()));
}

/** The person has this conversation on screen. */
export function isInFront(sessionId: string): boolean {
  const { right, focusMode } = useWorkspace.getState();
  const { open, listing } = useChat.getState();
  return right.open && !focusMode && right.panel === 'chat' && open === sessionId && !listing;
}
/** A question of this one doesn't go unseen: Watch and the Agents view name everyone who's waiting. */
export function isInSight(sessionId: string): boolean {
  if (isInFront(sessionId)) return true;
  const { right, focusMode, panes, tabs } = useWorkspace.getState();
  if (right.open && !focusMode && right.panel === 'watch') return true;
  return panes.some((p) => p.active && ['watch', 'swarm'].includes(tabs[p.active]?.type ?? ''));
}

export const draftOf = (state: ChatState, key: string): Draft => state.drafts[key] ?? blank;
export const setDraft = (key: string, patch: Partial<Draft>) =>
  useChat.setState((s) => ({ drafts: { ...s.drafts, [key]: { ...draftOf(s, key), ...patch } } }));
export const clearDraft = (key: string) =>
  useChat.setState((s) => {
    const { [key]: _gone, ...drafts } = s.drafts;
    return { drafts };
  });

export function openSession(id: string, options: { focus?: boolean } = {}) {
  useChat.setState((s) => ({ open: id, listing: false, focus: options.focus ? s.focus + 1 : s.focus }));
}
export function openAt(sessionId: string, itemId: string) {
  openSession(sessionId);
  useChat.setState((s) => ({ jump: { sessionId, itemId, count: (s.jump?.count ?? 0) + 1 } }));
}
export function newConversation(agentId?: string) {
  useChat.setState((s) => ({
    open: NEW,
    listing: false,
    agentId: agentId ?? s.agentId,
    focus: s.focus + 1,
  }));
}

export const sameAttachment = (a: Attachment, b: Attachment): boolean =>
  JSON.stringify(a) === JSON.stringify(b);
/** Adds to what's being written, without ever replacing the person's own words. */
export function addToDraft(key: string, input: Partial<PromptInput>) {
  useChat.setState((s) => {
    const now = draftOf(s, key);
    const more = (input.attach ?? []).filter((a) => !now.attach.some((b) => sameAttachment(a, b)));
    const text = [now.text.trimEnd(), input.text ?? ''].filter(Boolean).join('\n\n');
    return {
      drafts: {
        ...s.drafts,
        [key]: {
          text,
          attach: [...now.attach, ...more],
          pictures: [...now.pictures, ...(input.pictures ?? [])],
        },
      },
      listing: false,
      focus: s.focus + 1,
    };
  });
}
