/** Asking a program something, and typing into it. Both stand between what the program wrote. */
import { create } from 'zustand';
import { api } from '../../api';
import { useDebug } from '../../state/debug';
import { toastError } from '../../ui';
import { currentSession } from './actions';
import { readAgain, useLook } from './look';

interface Asked {
  /** Lines up to this one were cleared off the screen. */
  cleared: Record<string, number>;
  /** What was typed before, oldest first. */
  history: string[];
}
export const useAsked = create<Asked>(() => ({ cleared: {}, history: [] }));
const MOST_HISTORY = 100;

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
  const { frameId } = useLook.getState();
  // The answer comes as a line of its own, and so does what's wrong with the question.
  await api.debug.evaluate(session.id, text, frameId ? { frameId } : {}).catch(() => {});
  await readAgain();
}
export function clearSaid(sessionId: string): void {
  const last = useDebug.getState().lines[sessionId]?.at(-1)?.n ?? 0;
  useAsked.setState((s) => ({ cleared: { ...s.cleared, [sessionId]: last } }));
}
