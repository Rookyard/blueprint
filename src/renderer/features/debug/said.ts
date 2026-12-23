/** Asking a program something, and typing into it. Questions stand between what the program wrote. */
import { create } from 'zustand';
import type { DebugLine } from '../../../shared';
import { api } from '../../api';
import { useDebug } from '../../state/debug';
import { toastError } from '../../ui';
import { currentSession } from './actions';
import { useLook } from './look';

export interface Said extends DebugLine {
  /** Unlike `n`, which these share with the line before them. */
  key: string;
}
interface Asked {
  /** By session. */
  mine: Record<string, Said[]>;
  /** Lines up to this one were cleared off the screen. */
  cleared: Record<string, number>;
  /** What was typed before, oldest first. */
  history: string[];
}
export const useAsked = create<Asked>(() => ({ mine: {}, cleared: {}, history: [] }));
const MOST_HISTORY = 100;
let count = 0;

const lastOf = (sessionId: string) => useDebug.getState().lines[sessionId]?.at(-1)?.n ?? 0;
function add(sessionId: string, line: Pick<DebugLine, 'kind' | 'text' | 'value'>): void {
  const said: Said = { ...line, sessionId, n: lastOf(sessionId), key: `mine ${++count}` };
  useAsked.setState((s) => ({ mine: { ...s.mine, [sessionId]: [...(s.mine[sessionId] ?? []), said] } }));
}

/** While it stands still this is a question to it. While it runs, it's what someone types for it to read. */
export async function send(text: string): Promise<void> {
  const session = currentSession();
  if (!session || !text.trim()) return;
  useAsked.setState((s) => ({
    history: [...s.history.filter((h) => h !== text), text].slice(-MOST_HISTORY),
  }));
  if (session.state !== 'paused') {
    await api.debug.type(session.id, text).catch(toastError);
    return;
  }
  add(session.id, { kind: 'asked', text });
  try {
    const { frameId } = useLook.getState();
    const value = await api.debug.evaluate(session.id, text, frameId ? { frameId } : {});
    add(session.id, { kind: 'answer', text: value.value, value });
  } catch (error) {
    add(session.id, { kind: 'problem', text: error instanceof Error ? error.message : String(error) });
  }
}
export function clearSaid(sessionId: string): void {
  useAsked.setState((s) => ({
    mine: { ...s.mine, [sessionId]: [] },
    cleared: { ...s.cleared, [sessionId]: lastOf(sessionId) },
  }));
}

/** What the program wrote and what was asked, in the order it happened. */
export function together(lines: readonly DebugLine[], mine: readonly Said[], cleared = 0): Said[] {
  const all: Said[] = [];
  let at = 0;
  for (const line of lines) {
    if (line.n <= cleared) continue;
    while (at < mine.length && (mine[at]?.n ?? 0) < line.n) all.push(mine[at++] as Said);
    // Questions and their answers are kept here. A second copy from the program's side says nothing new.
    if (line.kind !== 'asked' && line.kind !== 'answer') all.push({ ...line, key: String(line.n) });
  }
  return [...all, ...mine.slice(at)];
}
