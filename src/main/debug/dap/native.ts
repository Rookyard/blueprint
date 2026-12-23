/**
 * Programs that were built for the computer itself: Rust, C, C++, Zig and Swift. LLDB follows them, through
 * `lldb-dap`, or GDB 14 and newer. Each language only says how its program is built (a `Recipe`).
 */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DebugProtocol } from '@vscode/debugprotocol';
import { AppError, type DebugLanguage, type DebugValue, type StopOnErrors } from '../../../shared';
import { programEnv, type Running, runOnce } from '../../agents/launch';
import type { DriverEvents, DriverFrame, DriverPause, DriverStart } from '../driver';
import { projectPathOf } from '../places';
import type { BuildKit } from './build';
import { DapClient } from './client';
import { getDebugger, type NativeDebugger, type NativeHome } from './native-home';
import { crashText, functionName, isCrash, lastWordsIn, plainValue, typeName } from './native-words';
import { launchDebugger, launchProgram, type Program, within } from './program';
import {
  DapSession,
  type Frame,
  type Held,
  type Peer,
  type Shown,
  type Stopped,
  type Variable,
} from './session';

export interface Built {
  file: string;
  args?: string[];
  cwd: string;
  env?: Record<string, string>;
  /** Functions of the person's own to stop in, for stopping at the start. */
  entry: string[];
  /** What the debugger is told before it opens the program. */
  setUp?: Partial<Record<NativeDebugger['kind'], string[]>>;
  /** Gone when the program is. */
  temporary?: string;
}
export type Recipe = (kit: BuildKit) => Promise<Built>;
/** Code without a source, which LLDB calls `tea-shop\`main` and puts beside the program. */
const isBare = ({ source }: Frame) => !!source?.path?.includes('`');
type Values = DebugProtocol.VariablesResponse['body'];

const PANIC = 'rust_panic';
const windows = process.platform === 'win32';
/** Names, fields and places in lists: what can be read without running anything. */
const ONLY_READS = /^[*&\s]*[A-Za-z_$][\w$]*(::[A-Za-z_$][\w$]*)*(\s*(\.|->)\s*[\w$]+|\s*\[\s*\d+\s*\])*$/;
/** Values that are looked into to say more about them than where they are. */
const MOST_LOOKED_INTO = 60;
const LONGEST = 110;

export class NativeSession extends DapSession {
  private program: Program | null = null;
  private debuggerItself: Running | null = null;
  private builder: Running | null = null;
  private built: Built | null = null;
  private begun = false;
  private pausing = false;
  private entry: string[] = [];
  /** The last lines of its error output. A program says there why it ends. */
  private lastWords: string[] = [];
  private problems = new Set<string>();
  /** Why it stopped just now, when that's no breakpoint of the person's own. */
  private because: DriverPause['why'] | null = null;
  /** One line can be several places in a program. The first one that's reached speaks for all. */
  private leader: { id: string; place: string; frame: string } | null = null;

  constructor(
    start: DriverStart,
    events: DriverEvents,
    title: string,
    private language: DebugLanguage,
    private home: NativeHome & { debugger: NativeDebugger },
  ) {
    super({ title, start, events });
  }
  private get isLldb() {
    return this.home.debugger.kind === 'lldb';
  }

  async open(recipe: Recipe): Promise<void> {
    const env = await programEnv({ set: this.start.input.env }, undefined, this.home.folders);
    this.begin(async () => {
      const hold = (running: Running) => {
        this.builder = running;
        return !this.stopping;
      };
      this.built = await recipe({ events: this.events, env, hold });
      this.builder = null;
      if (this.stopping) return this.endPrograms();
      if (this.start.input.stopAtStart) this.entry = this.built.entry;
      await this.connect(this.built, { ...env, ...this.built.env });
    });
  }

  private async connect(built: Built, env: Record<string, string>): Promise<void> {
    const { file, kind, args: first = [] } = this.home.debugger;
    // Away from the project: what lies in there could tell the debugger to run something.
    const cwd = path.dirname(file);
    const setUp = built.setUp?.[kind] ?? [];
    const version = this.isLldb ? 0 : await this.checkGdb(file, first, env, cwd);
    const { running, wire } = await launchDebugger({
      file,
      args: this.isLldb
        ? first
        : [...first, '--interpreter=dap', '-nx', '-q', ...setUp.flatMap((one) => ['-iex', one]), built.file],
      cwd,
      env,
    });
    this.debuggerItself = running;
    if (this.stopping) return this.endPrograms();
    const client = new DapClient(wire);
    client.onClose(() => {
      const why = running.complaints();
      if (!this.begun && !this.stopping && why) this.events.line({ kind: 'problem', text: why });
    });
    client.onRequest<DebugProtocol.RunInTerminalRequestArguments>('runInTerminal', async ({ args }) => {
      this.program = await launchProgram(
        { file, args: [...first, ...args.slice(1)], cwd: built.cwd, env },
        this.listening(),
      );
      if (this.stopping) await this.program.end(0);
      return { processId: this.program.pid };
    });
    const args = [...(built.args ?? []), ...(this.start.input.args ?? [])];
    await this.join(client, null, {
      command: 'launch',
      adapter: kind,
      args: this.isLldb
        ? {
            program: built.file,
            args,
            cwd: built.cwd,
            // It asks us to start the program then, so what people type can reach it. Not on Windows, yet.
            runInTerminal: !windows,
            ...(windows && { env: Object.entries(env).map(([name, value]) => `${name}=${value}`) }),
            enableAutoVariableSummaries: true,
            initCommands: [...this.stepAround(), ...this.likeElsewhere(), ...setUp],
            preRunCommands: this.sayAtOnce(),
          }
        : { args, cwd: built.cwd, env },
      last: !this.isLldb && version < 16,
    });
    if (windows && this.isLldb) await this.sayWhatWindowsMeans(built.file);
  }
  private async sayWhatWindowsMeans(program: string): Promise<void> {
    const say = (text: string) => this.events.line({ kind: 'app', text });
    say('On Windows this program can open a window of its own, to print and to read in.');
    // Microsoft's tools keep what a debugger needs beside the program. Rust uses them too, unless told otherwise.
    const beside = await fs.access(program.replace(/\.exe$/i, '.pdb')).then(
      () => true,
      () => false,
    );
    if (beside)
      say(
        "It was built with Microsoft's tools (MSVC). Lines, steps and simple values work. Lists, texts and maps can look raw.",
      );
  }
  protected override async configure(peer: Peer): Promise<void> {
    await super.configure(peer);
    // From here on, what's printed is the program's.
    this.begun = true;
  }
  private listening(): DriverEvents {
    return {
      ...this.events,
      line: (line) => {
        if (line.kind === 'error') this.heard(line.text);
        this.events.line(line);
      },
    };
  }
  private heard(text: string) {
    this.lastWords.push(text);
    if (this.lastWords.length > 60) this.lastWords.shift();
  }
  private async checkGdb(
    file: string,
    first: string[],
    env: Record<string, string>,
    cwd: string,
  ): Promise<number> {
    const { output } = await runOnce({ file, args: [...first, '-nx', '--version'], cwd, env });
    const version = Number(/GNU gdb.*?\s(\d+)\.\d/.exec(output)?.[1] ?? 0);
    if (version < 14) {
      const { what, fix } = getDebugger();
      throw new AppError(
        'needs',
        `This is GDB ${version || 'of an old version'}, and it takes 14 or newer. ${what} works too: ${fix}`,
      );
    }
    return version;
  }
  /** Steps into the standard library lead nowhere anybody wants to be. */
  private stepAround(): string[] {
    const library = { rust: '/rustc/x/library/std', swift: '/usr/lib/swift' }[this.language as string];
    if (!this.start.skip(library ?? '/usr/include/c++/v1/vector'))
      return ['settings clear target.process.thread.step-avoid-regexp'];
    const names = this.language === 'rust' ? 'std|core|alloc|hashbrown' : 'std|__gnu_cxx|__cxxabiv1|boost';
    return [`settings set target.process.thread.step-avoid-regexp ^<?(${names})::`];
  }

  /**
   * macOS tells a debugger about misused memory before the program hears of it, and going on from there
   * comes to the same place for ever. As a signal, like on other systems, it ends the program.
   */
  private likeElsewhere(): string[] {
    if (process.platform !== 'darwin') return [];
    const kinds = 'EXC_BAD_ACCESS|EXC_BAD_INSTRUCTION|EXC_ARITHMETIC';
    return [`settings set platform.plugin.darwin.ignored-exceptions ${kinds}`];
  }
  /** It stands at its own `abort`. */
  private gaveUp = false;
  /** On a Mac the program is told of its end again and again, unless LLDB lets go of that signal first. */
  override async goOn(threadId?: string): Promise<void> {
    if (this.gaveUp && this.isLldb && process.platform === 'darwin')
      await Promise.all(
        this.followed
          .filter((peer) => peer.paused)
          .map((peer) =>
            peer.client
              .request('evaluate', {
                expression: '`process handle SIGABRT --stop false --pass true --notify false',
                context: 'repl',
              })
              .catch(() => null),
          ),
      );
    this.gaveUp = false;
    return super.goOn(threadId);
  }
  /**
   * What C prints waits until there's enough of it, unless it goes to a terminal. Somebody who steps over
   * a `printf` wants to see it now.
   */
  private sayAtOnce(): string[] {
    if (this.language !== 'cpp' || windows) return [];
    const output = process.platform === 'darwin' ? '__stdoutp' : 'stdout';
    const call = `(int)setvbuf((void*)${output}, (char*)0, 2, (unsigned long)0)`;
    return [
      `breakpoint set --name main --one-shot true --auto-continue true --command 'expression -- ${call}'`,
    ];
  }
  /** GDB takes nothing new while the program runs, so it stands still for a moment nobody sees. */
  private standing: (() => void) | null = null;
  private async standingStill(work: () => Promise<void>): Promise<void> {
    const [peer] = this.followed;
    if (this.isLldb || !peer?.ready || !this.begun || peer.paused) return work();
    const still = new Promise<void>((resolve) => {
      this.standing = resolve;
    });
    await peer.client.request('pause', { threadId: 1 }, 5000).catch(() => {});
    await within(still, 3000);
    const byUs = this.standing === null && peer.paused;
    this.standing = null;
    try {
      await work();
    } finally {
      if (byUs) await this.quietly(peer, 'continue');
    }
  }
  override setBreakpoints(...of: Parameters<DapSession['setBreakpoints']>): Promise<void> {
    return this.standingStill(() => super.setBreakpoints(...of));
  }
  override setStopOnErrors(when: StopOnErrors): Promise<void> {
    return this.standingStill(() => super.setStopOnErrors(when));
  }

  // Why it stops.

  protected errorStops(when: StopOnErrors) {
    const thrown = this.isLldb ? { cpp: 'cpp_throw', swift: 'swift_throw' } : { cpp: 'throw' };
    const filter = when === 'all' ? (thrown as Record<string, string>)[this.language] : undefined;
    // A panic is told here before it goes anywhere, whether or not somebody catches it.
    const panics = this.language === 'rust' && when !== 'never' ? [PANIC] : [];
    return { filters: filter ? [filter] : [], functions: [...panics, ...this.entry] };
  }
  override async pause(): Promise<void> {
    this.pausing = true;
    await super.pause();
    if (this.isLldb) return;
    // GDB says yes and forgets it when the program is only just going on.
    const [peer] = this.followed;
    const { turn } = peer ?? {};
    setTimeout(() => {
      if (peer && this.pausing && !peer.paused && peer.turn === turn && !peer.client.closed)
        peer.client.request('pause', { threadId: peer.thread || 1 }, 5000).catch(() => {});
    }, 700).unref();
  }
  protected override why(stopped: Stopped, hit: string | undefined): DriverPause['why'] {
    return this.because && !(hit && this.because === 'start') ? this.because : super.why(stopped, hit);
  }
  protected override async passBy(peer: Peer, stopped: Stopped): Promise<boolean> {
    this.because = null;
    if (this.standing && !this.pausing && /^(pause|signal)$/.test(stopped.reason)) {
      this.standing();
      this.standing = null;
      return true;
    }
    const { pausing } = this;
    this.pausing = false;
    if (stopped.reason === 'signal') stopped.description ??= await this.signalOf(peer);
    const text = `${stopped.reason} ${stopped.description ?? ''} ${stopped.text ?? ''}`;
    const place = /breakpoint (\d+)\.(\d+)/.exec(text);
    if (place && !stopped.hitBreakpointIds?.length) stopped.hitBreakpointIds = [Number(place[1])];
    const onward = async () => {
      await this.goPast(peer);
      return true;
    };
    this.gaveUp = /SIGABRT/.test(text);
    if (stopped.reason === 'exception' || stopped.reason === 'signal') {
      if (pausing && !isCrash(text.replace('SIGTRAP', ''))) this.because = 'pause';
      else if (/breakpoint|throw|catch/i.test(text) || isCrash(text)) {
        if (this.errors === 'never') return onward();
        this.because = 'exception';
      } else return onward();
      return false;
    }
    if (/breakpoint/.test(stopped.reason)) {
      const ours = (stopped.hitBreakpointIds ?? []).flatMap((id) => peer.numbers.get(id) ?? []);
      const [top] = await this.rawStack(peer, peer.thread, 1).catch(() => []);
      if (ours.length) {
        const frame = `${peer.thread} ${top?.name} ${top?.line}`;
        const { leader } = this;
        const id = ours[0] as string;
        if (place && leader?.id === id && leader.frame === frame && leader.place !== place[2])
          return onward();
        this.leader = { id, place: place?.[2] ?? '', frame };
        return false;
      }
      this.leader = null;
      if (top?.name.includes(PANIC)) {
        this.because = 'exception';
        return false;
      }
      if (!this.entry.length) return false;
      // Others have functions with this name too, and so does what starts the program. The first thing it
      // does can be a piece of the library.
      const near = await this.rawStack(peer, peer.thread, 6).catch(() => []);
      const isOurs = (frame: Frame) =>
        !isBare(frame) && projectPathOf(this.start.root, frame.source?.path ?? '') !== null;
      if (!near.some(isOurs)) return onward();
      this.because = 'start';
      this.entry = [];
      void this.setStopOnErrors(this.errors).catch(() => {});
      return false;
    }
    if (pausing) {
      this.because = 'pause';
      return false;
    }
    this.leader = null;
    return this.aroundOthers(peer, stopped);
  }
  private signal = 0;
  private get lastSignal(): string {
    return Object.entries(os.constants.signals).find(([, number]) => number === this.signal)?.[0] ?? '';
  }
  /** GDB says that there was a signal, and not which. */
  private async signalOf(peer: Peer): Promise<string | undefined> {
    const [top] = await this.rawStack(peer, peer.thread, 1).catch(() => []);
    const body = await peer.client
      .request<DebugProtocol.EvaluateResponse['body']>('evaluate', {
        expression: '$_siginfo.si_signo',
        frameId: top?.id,
        context: 'watch',
      })
      .catch(() => null);
    this.signal = Number(body?.result) || 0;
    return this.lastSignal;
  }
  protected override async errorText(stopped: Stopped, peer: Peer): Promise<string | undefined> {
    const info = await peer.client
      .request<DebugProtocol.ExceptionInfoResponse['body']>('exceptionInfo', { threadId: peer.thread }, 3000)
      .catch(() => null);
    const told = [stopped.description, stopped.text, info?.description, info?.exceptionId]
      .filter((one) => one && !/^breakpoint \d/.test(one))
      .join(' ');
    if (/throw/i.test(told) && !isCrash(told)) return 'Something was thrown here.';
    // Its words come another way than the stop, and can be a moment later.
    for (let tries = 0; tries < 8; tries++) {
      const words = lastWordsIn(this.lastWords);
      if (words) return words;
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    return told.trim() ? crashText(told) : 'panic';
  }

  // What it shows.

  protected override isOthers(frame: Frame): boolean {
    return isBare(frame) ? this.start.skip('/usr/lib/system') : super.isOthers(frame);
  }
  protected showFrame(frame: Frame): Pick<DriverFrame, 'name' | 'file' | 'system'> {
    const { name, source, presentationHint } = frame;
    const file = isBare(frame) ? null : (source?.path ?? null);
    const system =
      !file ||
      presentationHint === 'subtle' ||
      !path.isAbsolute(file) ||
      /^\/rustc\/|[\\/]rustlib[\\/]src[\\/]|^\/usr\/(include|lib|src)\/|^\/build\/|[\\/](MacOSX[\d.]*\.sdk|VC[\\/]Tools|Windows Kits)[\\/]/.test(
        file,
      );
    return { name: functionName(name, this.language), file, system };
  }
  protected override showThread(name: string): string {
    return name.replace(/^Thread (\d+)( \(.*\))?$/, 'Thread $1');
  }
  protected override showScope({ name }: DebugProtocol.Scope) {
    if (/^(Locals|Arguments)$/.test(name)) return { name: name === 'Locals' ? 'Local' : name, open: true };
    return { name: name === 'Globals' ? 'Global' : name, open: false };
  }
  protected show(variable: Variable, parent: Held): Shown | null {
    const { name, value, type, variablesReference } = variable;
    return {
      name: name.replace(/^\[(\d+)\]$/, '$1').replace(/^__(\d+)$/, '$1'),
      value: plainValue(value, this.language),
      ...(type && { type: typeName(type, this.language) }),
      canSet:
        !variablesReference &&
        !isMap(parent.type ?? '') &&
        !/^["'<]|[{[]/.test(value) &&
        !/^&|\bstr$|String/.test(type ?? '') &&
        // Its value is shown there, but it's the place that would change.
        !(this.language === 'rust' && /\*$/.test(type ?? '')),
    };
  }
  protected override async variables(held: Held, page?: object): Promise<Variable[]> {
    const got = await super.variables(held, page);
    if (!this.isLldb && isMap(held.type ?? '')) return this.pairs(got, held.peer, 0);
    if (held.type === 'Registers') return got;
    const named = got.map((one) => ({ ...one, evaluateName: this.textFor(one, held) }));
    const words = (one: Variable) =>
      isMap(held.type ?? '') && /^\[\d+\]$/.test(one.name)
        ? this.entryOf(one, held.peer, 0)
        : this.readable(one, held.peer);
    const looked = await Promise.all(
      named.slice(0, MOST_LOOKED_INTO).map((one) => words(one).catch(() => one)),
    );
    return [...looked, ...named.slice(MOST_LOOKED_INTO)];
  }
  /** LLDB loses the way to things in lists. */
  private textFor({ name, evaluateName }: Variable, held: Held): string | undefined {
    if (!this.isLldb) return evaluateName;
    if (held.scope !== undefined) return name.replace(/ @ .*$/, '');
    if (!held.text) return evaluateName;
    if (/^\[\d+\]$/.test(name)) return `${held.text}${name}`;
    return /^[\w$]+$/.test(name) ? `${held.text}.${name}` : evaluateName;
  }
  /** What's in a value, each with what to type to get it. */
  private async inOf(from: Variable, peer: Peer, most = 0): Promise<Variable[]> {
    const count = Math.min(most, from.indexedVariables || from.namedVariables || (this.isLldb ? most : 0));
    const { variables = [] } = await peer.client.request<Values>('variables', {
      variablesReference: from.variablesReference,
      ...(count && { start: 0, count }),
    });
    const { evaluateName: way } = from;
    return variables.map((one) => ({
      ...one,
      evaluateName:
        !this.isLldb || !way
          ? one.evaluateName
          : /^\[/.test(one.name)
            ? `${way}${one.name}`
            : `${way}.${one.name}`,
    }));
  }
  /** One of a map: the thing, with its key for a name. */
  private async entryOf(one: Variable, peer: Peer, depth: number): Promise<Variable> {
    const [key, thing] = await this.inOf(one, peer, 2);
    if (!key || !thing) return this.readable(one, peer, depth);
    const [name, value] = await Promise.all([key, thing].map((half) => this.readable(half, peer, depth)));
    return { ...(value as Variable), name: (name as Variable).value };
  }
  /** GDB tells a map as a key, its thing, the next key, and so on. */
  private pairs(all: Variable[], peer: Peer, depth: number): Promise<Variable[]> {
    const keys = all.filter((_, index) => index % 2 === 0 && index + 1 < all.length);
    return Promise.all(
      keys.map(async (key, index) => {
        const [name, thing] = await Promise.all(
          [key, all[index * 2 + 1] as Variable].map((half) => this.readable(half, peer, depth)),
        );
        return { ...(thing as Variable), name: (name as Variable).value };
      }),
    );
  }
  /** What a pointer points to. */
  private async behind(pointer: Variable, peer: Peer): Promise<Variable | null> {
    const [target] = await this.inOf(pointer, peer, 1).catch(() => []);
    if (target && /^\*|^\$deref/.test(target.name)) return target;
    const top = peer.pause || peer.paused ? (await this.rawStack(peer, peer.thread, 1))[0] : undefined;
    if (!pointer.evaluateName || !this.isLldb || !top) return null;
    const body = await peer.client
      .request<DebugProtocol.EvaluateResponse['body']>('evaluate', {
        expression: `*${pointer.evaluateName}`,
        frameId: top.id,
        context: 'watch',
      })
      .catch(() => null);
    return body && { ...body, name: pointer.name, value: body.result, evaluateName: undefined };
  }

  /** The same thing with words a person would use for it, and only what's worth opening left to open. */
  private async readable(variable: Variable, peer: Peer, depth = 0): Promise<Variable> {
    const { value, type = '', variablesReference: inside } = variable;
    const rust = this.language === 'rust';
    // A letter's address comes with the text that begins there.
    const said = /^0x[0-9a-f]+ ((?:u8|u|U|L)?".*)$/is.exec(value)?.[1];
    if (said) return { ...variable, value: plainValue(said, this.language), variablesReference: 0 };
    if (!inside) return { ...variable, value: scalar(value, type, this.language) };
    // A text is a text, not a list of letters.
    if (/^(?:u8|u|U|L)?"/.test(value))
      return {
        ...variable,
        value: plainValue(value, this.language),
        variablesReference: 0,
        indexedVariables: 0,
      };
    const address = /^0x[0-9a-f]+(?= \{|$)/i.exec(value)?.[0];
    // On a Mac a `std::unique_ptr` comes as a thing with a pointer in it.
    if (!address && !rust && /^std::(?:__1::)?(?:unique|shared)_ptr</.test(type)) {
      const [kept] = await this.inOf(variable, peer, 1);
      if (kept?.name === 'pointer') return { ...variable, value: (await this.readable(kept, peer)).value };
    }
    if (address) {
      const plain = { ...variable, value: plainValue(address, this.language) };
      if (/^0x0*$/.test(address)) return { ...plain, variablesReference: 0 };
      // Rust people think of the thing, not of where it is.
      const target = rust ? await this.behind(variable, peer) : null;
      if (target && !/^0x/.test(target.value)) {
        const seen = await this.readable(target, peer, depth);
        return { ...seen, name: variable.name, type, evaluateName: variable.evaluateName };
      }
      if (rust || depth > 0) return plain;
      const inner = await this.inOf(variable, peer, 8);
      // `std::unique_ptr` and `std::shared_ptr` are what they keep.
      if (inner[0]?.name === 'pointer')
        return { ...variable, value: (await this.readable(inner[0], peer)).value };
      if (inner[0]?.name === 'value' && inner.length === 1) {
        const target = await this.readable(inner[0], peer, 1);
        const isThing = target.value.startsWith('{');
        return {
          ...plain,
          ...(isThing && { value: `${plain.value} ${target.value}` }),
          ...(target.variablesReference && { variablesReference: target.variablesReference }),
        };
      }
      if (!inner.length || /^(\*|\[)/.test(inner[0]?.name ?? '')) return plain;
      const items = await Promise.all(inner.map((one) => this.readable(one, peer, 2).catch(() => one)));
      return { ...plain, value: `${plain.value} ${fieldsOf(items, '', inner.length === 8)}` };
    }
    if (/^error: summary string/.test(value))
      return { ...variable, value: '(built without what says how to read it)' };
    const size = /^size=(\d+)|^std::.* (?:of length|with) (\d+)/.exec(value)?.slice(1).find(Boolean);
    const isTuple = rust && type.startsWith('(');
    if (!isTuple && size === undefined && !/^(\{|\S.* @ 0x|std::|$)/.test(value)) return variable;
    if (size === '0') return { ...variable, value: isMap(type) ? '{}' : '[]', variablesReference: 0 };
    const all = await this.inOf(variable, peer, 8);
    if (all[0]?.name === '$variants$') return this.variant(variable, all[0], peer, depth);
    const isList = all.length > 0 && all.every(({ name }) => /^(\[.*\]|\d+)$/s.test(name)) && !isTuple;
    const shut = isTuple ? '(…)' : isList && !isMap(type) ? '[…]' : '{…}';
    const name = rust && !isTuple && !isList ? `${lastName(type)} ` : '';
    if (!all.length) return { ...variable, value: isTuple ? '()' : `${name}{}`, variablesReference: 0 };
    if (depth > 2) return { ...variable, value: name + shut };
    const [only] = all;
    if (only?.name === 'get()')
      return { ...(await this.readable(only, peer, depth)), name: variable.name, type };
    const isEntries = isList && isMap(type);
    const words = (one: Variable) =>
      isEntries ? this.entryOf(one, peer, depth + 1) : this.readable(one, peer, depth + 1);
    const items =
      isEntries && !this.isLldb
        ? await this.pairs(all, peer, depth + 1)
        : await Promise.all(all.map((one) => words(one).catch(() => one)));
    const values = items.map((one) => (isEntries ? `${one.name}: ${one.value}` : one.value));
    const total = Number(size ?? variable.indexedVariables ?? items.length);
    if (isTuple) return { ...variable, value: `(${asMany(values, items.length)})` };
    if (isEntries) return { ...variable, value: `{${asMany(values, total)}}` };
    if (isList) return { ...variable, value: `[${asMany(values, total)}]` };
    return { ...variable, value: fieldsOf(items, name, all.length === 8) };
  }
  /**
   * An enum of Rust. LLDB shows every form it could have, each with the number that would mean it. Some
   * versions cut those numbers to half their length.
   */
  private async variant(whole: Variable, holder: Variable, peer: Peer, depth: number): Promise<Variable> {
    const forms = await this.inOf(holder, peer);
    let usual: Variable | null = null;
    let found: Variable | null = null;
    const isCut = !forms.some(({ name }) => Number(name.replace('$variant$', '') || 0) > 0xffffffff);
    for (const form of forms) {
      const parts = await this.inOf(form, peer);
      const value = parts.find(({ name }) => name === 'value') ?? null;
      const mark = parts.find(({ name }) => name === '$discr$');
      const number = form.name.replace('$variant$', '');
      if (!mark || !number) {
        usual = value ?? usual;
        continue;
      }
      const is = BigInt.asUintN(64, numberIn(mark.value));
      const wide = /long/.test(mark.type ?? '') && isCut;
      const same = wide ? (is & 0xffffffffn) === BigInt.asUintN(32, BigInt(number)) : is === BigInt(number);
      if (!same) continue;
      // The same numbers can be the room a text or a list has. Then it's the form with the text in it.
      const other = forms.find(({ name }) => name === '$variant$');
      if (wide && other && is < 0x100000000n && (is > 0n || (await this.hasRoom(other, peer)))) continue;
      found = value;
    }
    const value = found ?? usual;
    if (!value) return { ...whole, value: '{…}', variablesReference: 0 };
    const name = lastName(value.type ?? '');
    const fields = value.variablesReference ? await this.inOf(value, peer) : [];
    if (!fields.length) return { ...whole, value: name, variablesReference: 0 };
    const items = await Promise.all(
      fields.map((one) => this.readable(one, peer, depth + 1).catch(() => one)),
    );
    const text = /^(__)?\d+$/.test(fields[0]?.name ?? '')
      ? `${name}(${asMany(
          items.map((one) => one.value),
          items.length,
        )})`
      : fieldsOf(items, `${name} `, false);
    return {
      ...whole,
      value: text,
      variablesReference: value.variablesReference,
      evaluateName: value.evaluateName,
    };
  }
  private async hasRoom(form: Variable, peer: Peer): Promise<boolean> {
    let next: Variable | undefined = form;
    for (let depth = 0; depth < 4 && next; depth++) {
      const inside: Variable[] = await this.inOf(next, peer);
      if (inside.some(({ type }) => /\b(String|Vec|PathBuf|OsString|VecDeque)\b/.test(type ?? '')))
        return true;
      next = inside.find((one) => one.variablesReference);
    }
    return false;
  }

  // What it's asked.

  async evaluate(text: string, { frameId, look }: { frameId?: string; look?: boolean }): Promise<DebugValue> {
    const frame = await this.frameFor(frameId);
    const wanted = text.trim();
    if (look) {
      if (!ONLY_READS.test(wanted))
        throw new AppError(
          'may-change',
          'Looking at this could change something in the program, so it was left alone.',
        );
      // Finds it without running anything, or not at all.
      if (this.isLldb) await this.ask(wanted, frame, 'hover').catch((error) => this.plainly(error, wanted));
    }
    const body = await this.ask(wanted, frame, 'watch').catch((error) => this.plainly(error, wanted));
    const raw: Variable = { ...body, name: wanted, value: body.result, evaluateName: wanted };
    const seen = await this.readable(raw, frame.peer).catch(() => raw);
    return this.answer(wanted, frame, {
      ...body,
      result: seen.value,
      variablesReference: seen.variablesReference,
      indexedVariables: seen.indexedVariables,
    });
  }
  private plainly(error: unknown, text: string): never {
    if (error instanceof AppError && error.code !== 'debugger-refused') throw error;
    const [first = ''] = (error as Error).message
      .split('\n')
      .map((line) => line.replace(/^\s*error:\s*/, '').replace(/^<[^>]*>:\d+:\d+:\s*(error:\s*)?/, ''))
      // A Mac's LLDB begins with how it went about it.
      .filter((line) => line.trim() && !/^(note: )?Ran expression as /.test(line));
    if (/look up symbols/.test(first))
      throw new AppError('threw', "This function isn't in the program, because nothing in it calls it.");
    const isNobody = /^invalid value object$/.test(first) && /^[\w$]+$/.test(text);
    const nobody =
      (isNobody ? text : null) ??
      /undeclared identifier '(.*?)'/.exec(first)?.[1] ??
      /No symbol "(.*?)" in/.exec(first)?.[1] ??
      null;
    const calls = this.language !== 'cpp' && /[(!]/.test(text);
    throw new AppError(
      'threw',
      nobody ? `There's no ${nobody} here.` : first || 'That gives an error.',
      calls
        ? "Names, fields and sums can be asked for. The program's functions can't be called from here."
        : undefined,
    );
  }
  protected override afterText(times: number): string {
    return String(this.isLldb ? times : times - 1);
  }
  protected override logText(text: string): string {
    return text;
  }
  protected override logged(text: string): string {
    return text.replace(/<error: error: [\s\S]*?\n\s*\d+ \| (.*)\n[\s\S]*?\n>/g, '{$1?}');
  }
  protected override said({ category, output }: DebugProtocol.OutputEvent['body']): void {
    const condition = /error evaluating condition of breakpoint (\d+)[^:]*: "(.*?)"/.exec(output);
    if (condition) {
      const [, id = '', what] = condition;
      const ours = this.followed[0]?.numbers.get(Number(id)) ?? id;
      if (this.problems.has(ours + what)) return;
      this.problems.add(ours + what);
      this.events.breakpoint(ours, { state: 'set', why: "Its condition can't be worked out." });
      this.events.line({
        kind: 'problem',
        text: `The condition \`${what}\` can't be worked out, so it stopped there every time.`,
      });
      return;
    }
    // The program is ours to listen to, or the debugger passes on what it prints.
    if (this.program || !this.begun || (category !== 'stdout' && category !== 'stderr')) return;
    const kind = category === 'stderr' ? 'error' : 'output';
    for (const text of output.replace(/\r?\n$/, '').split(/\r?\n/)) {
      this.heard(text);
      this.events.line({ kind, text });
    }
  }

  async type(text: string): Promise<void> {
    if (!this.program)
      throw this.begun
        ? new AppError(
            'cannot-read',
            "What's typed here can't reach this program.",
            'It reads in its own window.',
          )
        : new AppError('not-ready', "The program hasn't begun yet, so it can't read anything.");
    await this.program.write(text.endsWith('\n') ? text : `${text}\n`);
  }

  // The end.

  protected override async whenOver(exitCode: number | undefined): Promise<number | null> {
    if (this.program) {
      this.program.endInput();
      const ended = await within(this.program.silent, 1500);
      // Ended by a signal, which a terminal tells like this.
      if (exitCode && ended && ended.code === null) return 128 + exitCode;
      return exitCode || (ended?.code ?? 1);
    }
    // GDB calls every end a good one.
    return exitCode === 0 && isCrash(this.lastSignal) ? 128 + this.signal : (exitCode ?? 1);
  }
  protected override async endPrograms(): Promise<void> {
    await this.builder?.end(0);
    const [root] = this.followed;
    // A program that stands still hears nothing. Its debugger can end it.
    if (root && !root.client.closed)
      await root.client.request('disconnect', { terminateDebuggee: true }, 1500).catch(() => {});
    await Promise.all([this.program?.end(0), this.debuggerItself?.end(0)]);
    if (this.built?.temporary)
      await fs.rm(this.built.temporary, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
}

/** `core::option::Option<alloc::string::String>::Some` is `Some`. */
function lastName(type: string): string {
  let depth = 0;
  let out = '';
  for (const sign of typeName(type, 'rust')) {
    if (sign === '<') depth++;
    if (depth === 0) out += sign;
    if (sign === '>') depth--;
  }
  return out.slice(out.lastIndexOf(':') + 1);
}
/** Numbers of one byte aren't letters, and `2` is `2.0` to somebody who writes Rust. */
function scalar(value: string, type: string, language: DebugLanguage): string {
  if (/^(unsigned char|signed char|u?int8_t|u8|i8)$/.test(type) && value.includes("'"))
    return String(type.startsWith('u') ? numberIn(value) : BigInt.asIntN(8, numberIn(value)));
  if (language === 'rust' && /^(double|float|f64|f32)$/.test(type) && /^-?\d+$/.test(value))
    return `${value}.0`;
  return plainValue(value, language);
}
const isMap = (type: string) =>
  /\b(Hash|BTree|Index)Map<|\bstd::(__\w+::)?(unordered_)?(multi)?map</.test(type);
/** `3`, and `'\\x03'` for numbers of one byte. */
function numberIn(value: string): bigint {
  const plain = /^-?\d+/.exec(value)?.[0];
  if (plain) return BigInt(plain);
  const inside = /'(.*)'/s.exec(value)?.[1] ?? '';
  const code = /^\\x([0-9a-f]+)$/i.exec(inside)?.[1];
  if (code) return BigInt(Number.parseInt(code, 16));
  const known = { '\\0': 0, '\\a': 7, '\\b': 8, '\\t': 9, '\\n': 10, '\\v': 11, '\\f': 12, '\\r': 13 }[
    inside
  ];
  return BigInt(known ?? inside.codePointAt(0) ?? 0);
}
function asMany(items: string[], total: number, longest = LONGEST): string {
  const shown: string[] = [];
  let length = 0;
  for (const item of items) {
    length += item.length + 2;
    if (shown.length && length > longest) break;
    shown.push(item);
  }
  if (shown.length < total) shown.push('…');
  return shown.join(', ');
}
function fieldsOf(items: Variable[], name: string, more: boolean): string {
  const fields = items.map((one) => `${one.name}: ${one.value}`);
  return `${name}{ ${asMany(fields, fields.length + (more ? 1 : 0))} }`;
}
