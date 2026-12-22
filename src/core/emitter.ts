import type { ApiEvents, EventName, Unsubscribe } from '../shared';

type Listener = (payload: never) => void;

/** Typed events, used by core services and by the browser preview. */
export class Emitter {
  private listeners = new Map<string, Set<Listener>>();

  on = <E extends EventName>(event: E, listener: (payload: ApiEvents[E]) => void): Unsubscribe => {
    const set = this.listeners.get(event) ?? new Set<Listener>();
    set.add(listener as Listener);
    this.listeners.set(event, set);
    return () => set.delete(listener as Listener);
  };

  emit = <E extends EventName>(event: E, payload: ApiEvents[E]): void => {
    for (const listener of [...(this.listeners.get(event) ?? [])]) {
      (listener as (p: ApiEvents[E]) => void)(payload);
    }
  };
}
