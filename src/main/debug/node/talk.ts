/** Questions and answers in the language of V8's inspector, to a program or to a worker inside one. */
import type { Protocol } from './protocol';

type Methods = Protocol.Methods;
type Events = Protocol.Events;

export class Refused extends Error {}

interface Waiting {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

const NUDGE = JSON.stringify({ id: 0, method: 'Runtime.getIsolateId', params: {} });

export class Talk {
  private last = 0;
  private waiting = new Map<number, Waiting>();
  private listeners = new Map<string, Array<(payload: never) => void>>();
  private over = false;
  private nudging: NodeJS.Immediate | null = null;

  constructor(
    private write: (text: string) => void,
    /** It goes over a connection of its own, and not through another one. */
    private direct = false,
  ) {}

  private send(text: string) {
    if (this.nudging) clearImmediate(this.nudging);
    this.nudging = null;
    this.write(text);
  }
  /**
   * Node holds a small message back until the one before it is known to have arrived, and a system says
   * so only after 40 to 200 ms, or together with the next thing that's sent. So something is sent. With
   * this a step takes a few milliseconds.
   */
  private nudge() {
    if (!this.direct || this.nudging) return;
    this.nudging = setImmediate(() => {
      this.nudging = null;
      if (!this.over) this.write(NUDGE);
    });
  }

  ask<M extends keyof Methods>(
    method: M,
    ...[params]: Methods[M]['params'] extends undefined ? [] : [Methods[M]['params']]
  ): Promise<Methods[M]['result']> {
    if (this.over) return Promise.reject(new Refused('The program has ended.'));
    const id = ++this.last;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (value: unknown) => void, reject });
      this.send(JSON.stringify({ id, method, params: params ?? {} }));
    });
  }
  /** For what an older Node may not know, or what doesn't matter when it fails. */
  async tell<M extends keyof Methods>(
    method: M,
    ...params: Methods[M]['params'] extends undefined ? [] : [Methods[M]['params']]
  ): Promise<Methods[M]['result'] | null> {
    return this.ask(method, ...params).catch(() => null);
  }
  on<E extends keyof Events>(event: E, listener: (payload: Events[E]) => void) {
    const list = this.listeners.get(event) ?? [];
    list.push(listener as (payload: never) => void);
    this.listeners.set(event, list);
  }

  heard(text: string) {
    let message: {
      id?: number;
      method?: string;
      params?: unknown;
      result?: unknown;
      error?: { message?: string };
    };
    try {
      message = JSON.parse(text);
    } catch {
      return;
    }
    if (message.id === 0) return;
    if (message.id !== undefined || /^(Debugger|NodeWorker)\./.test(message.method ?? '')) this.nudge();
    if (message.id !== undefined) {
      const waiting = this.waiting.get(message.id);
      this.waiting.delete(message.id);
      if (message.error) waiting?.reject(new Refused(message.error.message ?? 'It said no.'));
      else waiting?.resolve(message.result);
      return;
    }
    for (const listener of this.listeners.get(message.method ?? '') ?? []) {
      (listener as (payload: unknown) => void)(message.params);
    }
  }
  closed() {
    if (this.over) return;
    this.over = true;
    if (this.nudging) clearImmediate(this.nudging);
    for (const waiting of this.waiting.values()) waiting.reject(new Refused('The program has ended.'));
    this.waiting.clear();
  }
}
