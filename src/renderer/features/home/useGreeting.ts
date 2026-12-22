/** Keeps the words on the home screen fresh, true and unhurried. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAgents } from '../../state/agents';
import { useProject } from '../../state/project';
import { useSettings } from '../../state/settings';
import { freshMemory, type Greeting, type HomeMemory, nextGreeting, stillTrue } from './greetings';

const PLACE = 'home:greetings';
export function readMemory(): HomeMemory {
  const fresh = freshMemory();
  try {
    const raw = JSON.parse(localStorage.getItem(PLACE) ?? 'null') as Partial<HomeMemory> | null;
    if (!raw) return fresh;
    return {
      day: typeof raw.day === 'string' ? raw.day : null,
      lastOn: Number.isFinite(raw.lastOn) ? (raw.lastOn as number) : null,
      visitsToday: Number.isFinite(raw.visitsToday) ? (raw.visitsToday as number) : 0,
      seen: Array.isArray(raw.seen) ? raw.seen.filter((id) => typeof id === 'string') : [],
    };
  } catch {
    return fresh;
  }
}
const writeMemory = (memory: HomeMemory) => {
  try {
    localStorage.setItem(PLACE, JSON.stringify(memory));
  } catch {
    // Without storage the lines only repeat sooner.
  }
};
const around = () => ({
  name: useSettings.getState().name,
  projects: useProject.getState().recent.length,
  agents: useAgents.getState().connected.length,
});

export function useGreeting(paused: boolean): { greeting: Greeting; first: string; another: () => void } {
  const seconds = useSettings((s) => s.home.shuffleSeconds);
  const name = useSettings((s) => s.name);
  const [state, setState] = useState(() => {
    const next = nextGreeting(new Date(), true, readMemory(), around());
    return { ...next, first: next.greeting.text };
  });
  const memory = useRef(state.memory);

  const another = useCallback(() => {
    const next = nextGreeting(new Date(), false, memory.current, around());
    memory.current = next.memory;
    setState((s) => ({ ...s, ...next }));
  }, []);

  useEffect(() => writeMemory(state.memory), [state.memory]);
  // Leaving is when the home screen was last on, not the last time the words changed.
  useEffect(() => () => writeMemory({ ...memory.current, lastOn: Date.now() }), []);

  const { greeting } = state;
  // biome-ignore lint/correctness/useExhaustiveDependencies: every new line starts the wait again
  useEffect(() => {
    if (paused || seconds === 0) return;
    let timer = 0;
    const wait = () => {
      window.clearTimeout(timer);
      if (!document.hidden) timer = window.setTimeout(another, seconds * 1000);
    };
    wait();
    document.addEventListener('visibilitychange', wait);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', wait);
    };
  }, [greeting, paused, seconds, another]);

  // Left open from morning to afternoon, "Good morning" has to go, whatever else is set.
  useEffect(() => {
    const check = () => {
      if (!document.hidden && !stillTrue(greeting.id, new Date())) another();
    };
    const timer = window.setInterval(check, 20_000);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [greeting, another]);

  // A new name in settings is used right away.
  const said = useRef(name);
  useEffect(() => {
    if (said.current === name) return;
    said.current = name;
    another();
  }, [name, another]);

  return { greeting, first: state.first, another };
}
