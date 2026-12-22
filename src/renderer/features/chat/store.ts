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

/** Half-written messages point at one project's files, so they don't follow into the next. */
export function enterProject(projectId: string) {
  useChat.setState((s) => {
    if (s.projectId === projectId) return s;
    if (s.projectId === null) return { projectId };
    return { projectId, open: NEW, listing: false, drafts: {}, jump: null };
  });
}

/** The person has this conversation on screen. */
export function isInFront(sessionId: string): boolean {
  const { right, focusMode } = useWorkspace.getState();
  const { open, listing } = useChat.getState();
  return right.open && !focusMode && right.panel === 'chat' && open === sessionId && !listing;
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
