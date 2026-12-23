/**
 * Speaks the Debug Adapter Protocol with one debugger, over its input and output or over a socket on this
 * computer. It only carries messages: requests with their answers, events, and what the debugger asks of
 * us. What they mean is for `session.ts`.
 */
import type { Socket } from 'node:net';
import type { DebugProtocol } from '@vscode/debugprotocol';
import { AppError } from '../../../shared';

/** What the messages travel through. */
export interface Wire {
  write(text: string): void;
  onData(take: (chunk: Buffer | string) => void): void;
  onClose(take: () => void): void;
  close(): void;
}

export function socketWire(socket: Socket): Wire {
  socket.setNoDelay(true);
  // Every error is followed by `close`, which is what counts.
  socket.on('error', () => {});
  return {
    write: (text) => {
      if (socket.writable) socket.write(text);
    },
    onData: (take) => void socket.on('data', take),
    onClose: (take) => void socket.once('close', take),
    close: () => void socket.destroy(),
  };
}

const HEAD_END = Buffer.from('\r\n\r\n');
/** Nothing a person looks at is this big. A debugger that says so has lost its way. */
const LONGEST = 256 * 1024 * 1024;
const LONGEST_HEAD = 64 * 1024;

/** Cuts a stream into messages. Lengths count bytes, and a message can come in any number of pieces. */
export function messageReader(take: (message: DebugProtocol.ProtocolMessage) => void) {
  let chunks: Buffer[] = [];
  let have = 0;
  let need = 0;
  return (chunk: Buffer | string) => {
    const bytes = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
    chunks.push(bytes);
    have += bytes.length;
    // A big answer comes in many pieces. Putting them together each time would take forever.
    if (have < need) return;
    let all = chunks.length === 1 ? bytes : Buffer.concat(chunks, have);
    need = 0;
    for (;;) {
      const end = all.indexOf(HEAD_END);
      if (end < 0) {
        // Something else than a message. The end is kept, in case a head has just begun.
        if (all.length > LONGEST_HEAD) all = all.subarray(all.length - 1024);
        break;
      }
      const length = Number(
        /content-length: *(\d+)/i.exec(all.toString('latin1', 0, end))?.[1] ?? Number.NaN,
      );
      const start = end + HEAD_END.length;
      if (!(length <= LONGEST)) {
        all = all.subarray(start);
        continue;
      }
      if (all.length < start + length) {
        need = start + length;
        break;
      }
      const text = all.toString('utf8', start, start + length);
      all = all.subarray(start + length);
      let message: DebugProtocol.ProtocolMessage;
      try {
        message = JSON.parse(text);
      } catch {
        continue;
      }
      if (message && typeof message === 'object') take(message);
    }
    chunks = all.length ? [all] : [];
    have = all.length;
  };
}

/** The debugger said no. The message is its own. */
export class DapRefusal extends AppError {
  constructor(
    readonly command: string,
    message: string,
  ) {
    super('debugger-refused', message);
  }
}

type Take = (body: never) => void;
/** For tests that failed on a computer nobody can look at: what was said, both ways. */
export const overheard: { take: ((way: '>' | '<', message: DebugProtocol.ProtocolMessage) => void) | null } =
  { take: null };
interface Waiting {
  command: string;
  done(body: unknown): void;
  fail(error: Error): void;
  timer?: NodeJS.Timeout;
}

export class DapClient {
  private seq = 0;
  private waiting = new Map<number, Waiting>();
  private events = new Map<string, Set<Take>>();
  private asked = new Map<string, (args: never) => Promise<object | undefined>>();
  private over: (() => void)[] = [];
  private isClosed = false;

  constructor(private wire: Wire) {
    wire.onData(messageReader((message) => this.take(message)));
    wire.onClose(() => this.closeNow());
  }

  get closed() {
    return this.isClosed;
  }

  /** Without `patience` it waits as long as the debugger needs: a program can take minutes to build. */
  request<T = unknown>(command: string, args?: object, patience?: number): Promise<T> {
    if (this.isClosed) return Promise.reject(gone());
    const seq = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      const waiting: Waiting = {
        command,
        done: (body) => resolve(body as T),
        fail: reject,
      };
      if (patience) {
        waiting.timer = setTimeout(() => {
          this.waiting.delete(seq);
          reject(new AppError('debugger-slow', "The debugger didn't answer in time.", 'Try it once more.'));
        }, patience);
        waiting.timer.unref();
      }
      this.waiting.set(seq, waiting);
      this.send({ seq, type: 'request', command, arguments: args } as DebugProtocol.Request);
    });
  }

  on<T>(event: string, take: (body: T) => void): () => void {
    const takers = this.events.get(event) ?? new Set();
    takers.add(take as Take);
    this.events.set(event, takers);
    return () => takers.delete(take as Take);
  }
  /** Things the debugger asks us to do, like starting a program where people can type into it. */
  onRequest<T>(command: string, answer: (args: T) => Promise<object | undefined>): void {
    this.asked.set(command, answer as (args: never) => Promise<object | undefined>);
  }
  onClose(take: () => void): void {
    if (this.isClosed) take();
    else this.over.push(take);
  }
  close(): void {
    this.wire.close();
    this.closeNow();
  }

  private send(message: DebugProtocol.ProtocolMessage) {
    overheard.take?.('>', message);
    const text = JSON.stringify(message);
    this.wire.write(`Content-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`);
  }

  private take(message: DebugProtocol.ProtocolMessage) {
    if (this.isClosed) return;
    overheard.take?.('<', message);
    if (message.type === 'response') {
      const response = message as DebugProtocol.Response;
      const waiting = this.waiting.get(response.request_seq);
      // An answer nobody waits for any more.
      if (!waiting) return;
      this.waiting.delete(response.request_seq);
      clearTimeout(waiting.timer);
      if (response.success) waiting.done(response.body ?? {});
      else waiting.fail(new DapRefusal(waiting.command, refusalText(response)));
    } else if (message.type === 'event') {
      const event = message as DebugProtocol.Event;
      for (const take of [...(this.events.get(event.event) ?? [])])
        (take as (body: unknown) => void)(event.body ?? {});
    } else if (message.type === 'request') void this.answer(message as DebugProtocol.Request);
  }

  private async answer(request: DebugProtocol.Request) {
    const reply = (rest: Partial<DebugProtocol.Response>) => {
      if (this.isClosed) return;
      this.send({
        seq: ++this.seq,
        type: 'response',
        request_seq: request.seq,
        command: request.command,
        success: true,
        ...rest,
      } as DebugProtocol.Response);
    };
    const handler = this.asked.get(request.command);
    if (!handler) return reply({ success: false, message: 'notSupported' });
    try {
      reply({ body: await handler((request.arguments ?? {}) as never) });
    } catch (error) {
      reply({ success: false, message: error instanceof Error ? error.message : String(error) });
    }
  }

  private closeNow() {
    if (this.isClosed) return;
    this.isClosed = true;
    for (const waiting of this.waiting.values()) {
      clearTimeout(waiting.timer);
      waiting.fail(gone());
    }
    this.waiting.clear();
    for (const take of this.over.splice(0)) take();
  }
}

const gone = () => new AppError('debugger-gone', 'The program has ended.');

/** `{ format: "Unable to eval {expr}", variables: {...} }`, or just a text. */
function refusalText(response: DebugProtocol.Response): string {
  const error = (response.body as DebugProtocol.ErrorResponse['body'] | undefined)?.error;
  const long = error?.format?.replace(
    /\{([^{}]+)\}/g,
    (whole, name: string) => error.variables?.[name] ?? whole,
  );
  return (long || response.message || 'The debugger refused.').trim();
}
