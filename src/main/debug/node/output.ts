/**
 * What a program prints. The same words come twice: as text through its output, and as a call of
 * `console.log` through the debugger, which knows the line of code and the values. The text is what's
 * shown, because it's exactly what a terminal would show, in the right order. What the debugger knows is
 * put beside it when both are clearly the same.
 */
import type { DriverEvents } from '../driver';
import { isChatter } from './hook';
import { LASTING, type OpenedValues } from './opened';
import type { Protocol } from './protocol';
import type { Thread } from './thread';
import { hasInside, messageOf, wordsFor } from './values';

type Kind = 'output' | 'error';
interface Printed {
  kind: Kind;
  text: string;
}
interface Call {
  kind: Kind;
  thread: Thread;
  /** What its first line begins with, and whether that's all there is on it. */
  head: string;
  whole: boolean;
  /** The one thing in it that can be looked into. */
  value?: Protocol.RemoteObject;
  at?: Protocol.Location;
  time: number;
}

/** Lines are handed on together, this often. */
const TOGETHER = 40;
/** A call whose text never came, because the program sends its output somewhere else. */
const FORGOTTEN = 3000;
/** A question without a line break at its end is shown after this long. */
const HALF_LINE = 120;
const MOST_WAITING = 4000;

/** Colors and movements of the cursor, which mean nothing outside a terminal. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: these are what it looks for
const TERMINAL = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\-_])/g;
export function plain(line: string): string {
  const text = line.replace(TERMINAL, '').replace(/\r$/, '');
  // A progress bar writes over itself. The last one is what a person would have seen.
  return text.slice(text.lastIndexOf('\r') + 1);
}

export class Output {
  private half: Record<Kind, string> = { output: '', error: '' };
  private halfTimers: Partial<Record<Kind, NodeJS.Timeout>> = {};
  private printed: Printed[] = [];
  private calls: Call[] = [];
  private timer: NodeJS.Timeout | null = null;
  private work: Promise<void> = Promise.resolve();
  /** The lines of an object that's shown as one value. */
  private folding = 0;
  /** Stops waiting for the debugger, because the program waits for us. */
  private hurry: () => void = () => {};

  constructor(
    private line: DriverEvents['line'],
    private opened: OpenedValues,
    /** Only the debugger is connected, so there's no text to go by. */
    private onlyCalls: boolean,
    private hold: (on: boolean) => void = () => {},
    /** Resolves once the debugger has told of everything the program did until now. */
    private heardAll: () => Promise<void> = async () => {},
  ) {}

  text(chunk: string, kind: Kind) {
    clearTimeout(this.halfTimers[kind]);
    const lines = (this.half[kind] + chunk).split('\n');
    this.half[kind] = lines.pop() ?? '';
    for (const line of lines) this.print(line, kind);
    if (this.half[kind]) this.halfTimers[kind] = setTimeout(() => this.endHalf(kind), HALF_LINE);
    if (this.printed.length > MOST_WAITING) {
      // It stands still now and can't answer its debugger either.
      this.hold(true);
      this.hurry();
    }
  }
  private endHalf(kind: Kind) {
    clearTimeout(this.halfTimers[kind]);
    const text = this.half[kind];
    this.half[kind] = '';
    if (text) this.print(text, kind);
  }
  private print(raw: string, kind: Kind) {
    const text = plain(raw);
    if (kind === 'error' && isChatter(text)) return;
    this.printed.push({ kind, text });
    this.timer ??= setTimeout(() => void this.flush(), TOGETHER);
  }

  called(thread: Thread, call: Protocol.Events['Runtime.consoleAPICalled']) {
    if (!/^(log|debug|info|error|warning|dir|trace|assert)$/.test(call.type)) return;
    const kind = /^(error|warning|trace|assert)$/.test(call.type) ? 'error' : 'output';
    const frame = call.stackTrace?.callFrames.find(
      ({ url }) => url && !/^node:|[\\/]node_modules[\\/]/.test(url),
    );
    const entry: Call = {
      kind,
      thread,
      ...headOf(call.args),
      ...(frame ? { at: frame } : {}),
      time: Date.now(),
    };
    if (this.onlyCalls) {
      this.work = this.work.then(async () => {
        const args = await Promise.all(call.args.map((one) => looked(thread, one)));
        const text = args
          .map((one) => (one.type === 'string' ? String(one.value) : wordsFor(one).value))
          .join(' ');
        await this.tell({ kind, text }, { ...entry, ...headOf(args) });
      });
      return;
    }
    this.calls.push(entry);
    if (this.calls.length > MOST_WAITING) this.calls.shift();
  }

  /** Hands on everything that came so far. */
  flush(all = false): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (all) {
      this.endHalf('output');
      this.endHalf('error');
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
    }
    const lines = this.printed;
    this.printed = [];
    this.work = this.work.then(async () => {
      // The two ways take different times. Node tells the debugger first, so by now it's on its way.
      const enough = new Promise<void>((resolve) => {
        this.hurry = resolve;
      });
      if (lines.length > 0 && lines.length <= MOST_WAITING && this.printed.length <= MOST_WAITING)
        await Promise.race([this.heardAll(), enough]);
      for (const line of lines) await this.show(line);
      this.hold(false);
    });
    return this.work;
  }
  private async show(line: Printed) {
    if (this.folding > 0) {
      this.folding = /^[}\]]/.test(line.text) ? 0 : this.folding - 1;
      return;
    }
    const old = Date.now() - FORGOTTEN;
    while (this.calls[0] && this.calls[0].time < old) this.calls.shift();
    // The nearest calls only: far behind, the same words are more likely to be from somewhere else.
    const at = this.calls
      .slice(0, 200)
      .findIndex(
        (c) => c.kind === line.kind && (c.whole ? line.text === c.head : line.text.startsWith(c.head)),
      );
    if (at === -1) return this.line(line);
    const [call] = this.calls.splice(at, 1) as [Call];
    if (call.value && call.value.subtype !== 'error' && /[{[(]$/.test(line.text)) {
      // Spread over lines by Node, and shown as one that can be opened.
      this.folding = 5000;
      const before = call.head.slice(0, call.head.length - startOf(call.value).length);
      return this.tell({ kind: line.kind, text: before + wordsFor(call.value).value }, call);
    }
    return this.tell(line, call);
  }
  private async tell(line: Printed, call: Call) {
    const { thread, at, value } = call;
    // Its code is still known after it ended. Its values aren't.
    const place = at ? await thread.spot(at).catch(() => null) : null;
    this.line({
      ...line,
      ...(value && !thread.over ? { value: this.opened.value(thread, '', value, LASTING) } : {}),
      ...(place?.spot ? { file: place.spot.file, line: place.spot.line } : {}),
    });
  }
}

/**
 * What a program wrote before anybody joined comes without a look inside. The things are often still there,
 * so they're asked for what they have. Nothing runs for that: a program that's about to pause would stop in it.
 */
async function looked(thread: Thread, one: Protocol.RemoteObject): Promise<Protocol.RemoteObject> {
  const plain = one.type === 'object' && (!one.subtype || one.subtype === 'array');
  if (!plain || !hasInside(one) || one.preview || thread.over) return one;
  const found = await thread.talk
    .ask('Runtime.getProperties', { objectId: one.objectId as string, ownProperties: true })
    .catch(() => null);
  if (!found) return one;
  const properties = found.result
    .filter(({ enumerable }) => enumerable)
    .map(({ name, value }) => ({
      name,
      type: value?.type ?? ('accessor' as const),
      ...(value?.subtype && { subtype: value.subtype }),
      value:
        value?.type === 'string' ? String(value.value) : value && (value.description ?? `${value.value}`),
    }));
  const { type, subtype, description } = one;
  return { ...one, preview: { type, subtype, description, overflow: false, properties } };
}

/** How the text of a call begins, as far as that's certain. */
export function headOf(args: Protocol.RemoteObject[]): Pick<Call, 'head' | 'whole' | 'value'> {
  const things = args.filter(hasInside);
  const value = things.length === 1 ? { value: things[0] as Protocol.RemoteObject } : {};
  const first = args[0];
  // `%s` and the like are replaced by what comes behind.
  const format = first?.type === 'string' ? String(first.value).search(/%[sdifjoOc%]/) : -1;
  if (format !== -1 && args.length > 1)
    return { head: firstLine(String(first?.value).slice(0, format)), whole: false, ...value };
  let head = '';
  for (const [i, one] of args.entries()) {
    if (i > 0) head += ' ';
    if (hasInside(one)) return { head: firstLine(head + startOf(one)), whole: false, ...value };
    head += one.type === 'string' ? String(one.value) : wordsFor(one).value;
    if (head.includes('\n')) break;
  }
  return { head: firstLine(plain(head)), whole: true, ...value };
}
const firstLine = (text: string) => text.split('\n', 1)[0] as string;
/** What Node writes first for a thing: `{` for a plain object, the name of its class for others. */
function startOf(value: Protocol.RemoteObject): string {
  if (value.type === 'function') return '[';
  if (value.subtype === 'error') return firstLine(messageOf(value.description ?? ''));
  if (value.subtype === 'array') return value.className === 'Array' ? '[' : (value.className ?? '');
  if (value.subtype === 'date' || value.subtype === 'regexp' || value.subtype === 'proxy') return '';
  return value.className && value.className !== 'Object' ? value.className : '';
}
