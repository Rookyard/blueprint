/** Go, through Delve, with the person's own Go. */
import { promises as fs } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { DebugProtocol } from '@vscode/debugprotocol';
import {
  AppError,
  type DebugTarget,
  type DebugValue,
  PRODUCT,
  type StepKind,
  type StopOnErrors,
} from '../../../shared';
import { programEnv } from '../../agents/launch';
import type { DebugDriver, DriverEvents, DriverFrame, DriverPause, DriverStart } from '../driver';
import { DapClient, socketWire } from './client';
import { findGo, GET_DELVE, type GoHome } from './go-home';
import {
  commandOf,
  entryOf,
  findGoTargets,
  type GoFound,
  type GoRun,
  goFile,
  idOf,
  runOf,
} from './go-targets';
import { launchProgram, type Program, within } from './program';
import {
  DapSession,
  type Frame,
  type Held,
  type Peer,
  type Shown,
  type Stopped,
  type Variable,
} from './session';

const PANIC = 'runtime.gopanic';
/** Going into and out of packages on one line ends somewhere, even in very long lines. */
const MOST_DETOURS = 40;

class GoSession extends DapSession {
  private program: Program | null = null;
  private folder: string | null = null;
  /** Where Go's own code is. Every stack ends in there. */
  private library: string | null = null;
  /** Functions to stop at once, for stopping at the start. */
  private entry: string[] = [];
  private functions = new Map<number, string>();
  /** The function of ours it stopped at just now. */
  private at: string | undefined;
  private stepping: { kind: StepKind; detours: number; back: boolean } | null = null;

  constructor(
    start: DriverStart,
    events: DriverEvents,
    title: string,
    private run: GoRun,
    private home: GoHome & { dlv: string },
  ) {
    super({ title, start, events });
  }

  async open(): Promise<void> {
    const { root, input } = this.start;
    const { mode, what, only } = this.run;
    const module = path.join(root, this.run.folder);
    const target = path.join(module, what);
    if (input.stopAtStart) {
      const names =
        mode === 'test' ? (await fs.readdir(target)).filter((name) => name.endsWith('_test.go')) : [];
      this.entry = entryOf(
        mode,
        await Promise.all(names.map((name) => fs.readFile(path.join(target, name), 'utf8'))),
        only,
      );
    }
    // Delve would leave what it builds in the project.
    this.folder = await fs.mkdtemp(path.join(os.tmpdir(), `${PRODUCT.slug}-go-`));
    const server = net.createServer();
    await new Promise<void>((resolve, reject) =>
      server.once('error', reject).listen(0, '127.0.0.1', resolve),
    );
    const called = new Promise<net.Socket>((resolve) => server.once('connection', resolve));
    try {
      const { port } = server.address() as net.AddressInfo;
      // Delve calls us, so there's no open door anybody else could walk through. The program gets its pipes.
      this.program = await launchProgram(
        {
          file: this.home.dlv,
          args: ['dap', `--client-addr=127.0.0.1:${port}`],
          cwd: module,
          env: await programEnv({ set: input.env }, undefined, this.home.folders),
        },
        this.events,
      );
      const socket = await Promise.race([
        called,
        this.program.silent.then(() => null),
        within(called, 20_000),
      ]);
      if (!socket)
        throw new AppError('did-not-start', "Delve didn't start.", this.program.complaints() || undefined);
      const client = new DapClient(socketWire(socket));
      const args = [
        ...(mode === 'test' ? ['-test.v', ...(only ? [`-test.run=${only}`] : [])] : []),
        ...(input.args ?? []),
      ];
      this.begin(() =>
        this.join(client, null, {
          command: 'launch',
          adapter: 'go',
          args: {
            mode,
            program: what,
            args,
            output: path.join(
              this.folder as string,
              process.platform === 'win32' ? 'program.exe' : 'program',
            ),
            // Tests run in the folder of their package, like `go test` does it.
            cwd: mode === 'test' ? target : module,
            hideSystemGoroutines: true,
            showGlobalVariables: true,
            stackTraceDepth: 200,
          },
        }),
      );
    } catch (error) {
      await this.endPrograms();
      throw error;
    } finally {
      server.close();
    }
  }

  protected errorStops(when: StopOnErrors) {
    // Delve always stops at a panic nobody catches. See `passBy` for "never".
    return { filters: [], functions: [...(when === 'all' ? [PANIC] : []), ...this.entry] };
  }
  protected override async sendFunctions(peer: Peer, names: string[]): Promise<void> {
    const body = await peer.client.request<DebugProtocol.SetFunctionBreakpointsResponse['body']>(
      'setFunctionBreakpoints',
      {
        breakpoints: names.map((name) => ({ name })),
      },
    );
    this.functions.clear();
    body.breakpoints.forEach(({ id }, index) => {
      if (id !== undefined) this.functions.set(id, names[index] as string);
    });
  }
  private functionOf = (stopped: Stopped) =>
    (stopped.hitBreakpointIds ?? []).map((id) => this.functions.get(id)).find((name) => name !== undefined);
  protected override why(stopped: Stopped, hit: string | undefined): DriverPause['why'] {
    if (!hit && this.at) return this.at === PANIC ? 'exception' : 'start';
    return super.why(stopped, hit);
  }

  override async step(kind: StepKind, threadId?: string): Promise<void> {
    this.stepping = { kind, detours: 0, back: false };
    await super.step(kind, threadId);
  }
  protected override async passBy(peer: Peer, stopped: Stopped): Promise<boolean> {
    if (stopped.reason === 'exception' && this.errors === 'never') {
      await this.quietly(peer, 'continue');
      return true;
    }
    this.at = this.functionOf(stopped);
    if (this.at && this.at !== PANIC) {
      this.entry = [];
      void this.setStopOnErrors(this.errors).catch(() => {});
    }
    const { stepping } = this;
    if (stopped.reason !== 'step' || !stepping) {
      this.stepping = null;
      return false;
    }
    // Delve knows no "my code only". A step that ends in a package goes back out, and further in from there.
    const frames = await this.rawStack(peer, peer.thread, 200).catch(() => []);
    const skipped = (frame: Frame | undefined) => !!frame?.source?.path && this.start.skip(frame.source.path);
    if (stepping.detours < MOST_DETOURS && skipped(frames[0])) {
      stepping.detours++;
      stepping.back = true;
      // Nothing of the project is left below: the function that was stepped through has ended.
      await this.quietly(peer, frames.every(skipped) ? 'continue' : 'stepOut');
      return true;
    }
    if (stepping.back && stepping.kind === 'into') {
      stepping.back = false;
      await this.quietly(peer, 'stepIn');
      return true;
    }
    this.stepping = null;
    return false;
  }

  protected override async errorText(stopped: Stopped, peer: Peer): Promise<string | undefined> {
    if (this.at === PANIC) {
      const [top] = await this.rawStack(peer, peer.thread, 1).catch(() => []);
      const value = await peer.client
        .request<DebugProtocol.EvaluateResponse['body']>('evaluate', {
          expression: 'e',
          frameId: top?.id,
          context: 'watch',
        })
        .catch(() => null);
      return value ? `panic: ${panicText(value.result)}` : 'panic';
    }
    const info = await peer.client
      .request<DebugProtocol.ExceptionInfoResponse['body']>('exceptionInfo', { threadId: peer.thread })
      .catch(() => null);
    return info?.description?.trim() || stopped.text || stopped.description;
  }

  protected showFrame({
    name,
    source,
    presentationHint,
  }: Frame): Pick<DriverFrame, 'name' | 'file' | 'system'> {
    const file = source?.path ?? null;
    if (file && /^runtime\./.test(name))
      this.library ??= /^(.*[\\/]src[\\/])runtime[\\/]/.exec(file)?.[1] ?? null;
    const system =
      presentationHint === 'subtle' || (!!file && !!this.library && file.startsWith(this.library));
    return { name, file, system };
  }
  override async stack(threadId?: string): Promise<DriverFrame[]> {
    const frames = await super.stack(threadId);
    // Where Go's own code is only shows at the end of the first stack.
    return frames.map((f) => ({
      ...f,
      system: f.system || (!!f.file && !!this.library && f.file.startsWith(this.library)),
    }));
  }
  protected override showThread(name: string): string {
    // `* [Go 18] main.worker (Thread 31677)`
    const found = /^\*?\s*\[Go (\d+)[^\]]*\]\s*(.*?)(\s*\(Thread \d+\))?$/.exec(name);
    return found ? `Goroutine ${found[1]}${found[2] ? `, ${found[2]}` : ''}` : name;
  }
  protected override showScope({ name }: DebugProtocol.Scope) {
    if (/^Locals/.test(name)) return { name: 'Local', open: true };
    return { name: name.replace(/^Globals \(package (.+)\)$/, 'Package $1'), open: /^Arguments/.test(name) };
  }
  protected show(variable: Variable, parent: Held): Shown | null {
    const { name, value, type, variablesReference } = variable;
    if (name === 'len()') return null;
    const settable = !variablesReference && !/^map\[/.test(parent.type ?? '') && isPlain(type, value);
    return {
      name: /^\[\d+\]$/.test(name) ? name.slice(1, -1) : name || '*',
      value: plainValue(value),
      ...(type && { type }),
      canSet: settable,
    };
  }
  protected override whyNever(message: string): string {
    if (/could not find statement/.test(message)) return "There's no code on this line that runs.";
    if (/could not find file/.test(message)) return "This file isn't part of the program that runs.";
    if (/^\d+:\d+: |expected/.test(message))
      return `The condition can't be read: ${message.replace(/^\d+:\d+: /, '')}.`;
    return message;
  }
  protected override logged(text: string): string {
    return text.replace(/\{eval err: &\{%!e\(string=(.*?)\)\}\}/g, '{$1?}');
  }
  protected override whyNotStarted(message: string): string {
    if (/build error/i.test(message)) return "It doesn't build yet. The lines above say why.";
    const why = message.replace(/^Failed to launch:\s*/, '');
    return /version of (Go|Delve)/i.test(why) ? `${why}\nThis gets the newest Delve: ${GET_DELVE}` : why;
  }
  protected override said({ category, output }: DebugProtocol.OutputEvent['body']): void {
    if (category !== 'stderr') return;
    // What Go says about code that doesn't build. Every line can be opened.
    for (const line of output.split(/\r?\n/)) {
      if (!line.trim() || /^exit status \d+$/.test(line)) continue;
      const [, file, at] = /^(?:vet: )?(\S.*?\.go):(\d+):/.exec(line) ?? [];
      const full = file && path.resolve(this.start.root, this.run.folder, file);
      this.events.line({ kind: 'error', text: line, ...(full && { file: full, line: Number(at) }) });
    }
  }

  async evaluate(text: string, { frameId, look }: { frameId?: string; look?: boolean }): Promise<DebugValue> {
    const frame = await this.frameFor(frameId);
    const { peer } = frame;
    const wanted = text.trim();
    // Without `call`, Delve only reads. That's a promise Go can keep.
    if (look) {
      if (/^(call|dlv)\s/.test(wanted))
        throw new AppError(
          'may-change',
          'Looking at this could change something in the program, so it was left alone.',
        );
      return this.answer(text, frame, await this.ask(wanted, frame, 'watch').catch(plainly));
    }
    const isAssignment = /^[^="'`(]+[^=!<>:"'`(]=(?!=)/.test(wanted);
    if (!isAssignment && !/^call\s/.test(wanted)) {
      try {
        return this.answer(text, frame, await this.ask(wanted, frame, 'repl'));
      } catch (error) {
        if (!/without using 'call'|function call/i.test((error as Error).message)) plainly(error);
      }
    }
    try {
      const body = await this.ask(/^call\s/.test(wanted) ? wanted : `call ${wanted}`, frame, 'repl').finally(
        () => {
          // The program ran for a moment, and Delve gave everything new numbers.
          peer.fresh++;
        },
      );
      return this.answer(text, frame, body);
    } catch (error) {
      return plainly(error);
    }
  }
  protected override async whyNotSet(error: Error, _held: Held, value: string): Promise<string | undefined> {
    const why = error.message.replace(/^Unable to set variable:\s*/, '');
    return /could not find symbol/.test(why) && !/^["`]/.test(value)
      ? `${why}. Text needs quotes around it.`
      : why;
  }

  async type(text: string): Promise<void> {
    if (!this.program)
      throw new AppError('not-ready', "The program hasn't begun yet, so it can't read anything.");
    await this.program.write(text.endsWith('\n') ? text : `${text}\n`);
  }
  protected override async whenOver(exitCode: number | undefined): Promise<number | null> {
    // Delve stays until it's told to go. Its pipes are the program's, so they close when all is said.
    const [root] = this.followed;
    if (root && !root.client.closed)
      void root.client.request('disconnect', { terminateDebuggee: true }, 1000).catch(() => {});
    if (this.program) {
      this.program.endInput();
      await within(this.program.silent, 1500);
    }
    return exitCode ?? 1;
  }
  protected override async endPrograms(): Promise<void> {
    await this.program?.end(0);
    if (this.folder)
      await fs.rm(this.folder, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
}

const plainly = (error: unknown): never => {
  if (error instanceof AppError && error.code !== 'debugger-refused') throw error;
  throw new AppError('threw', (error as Error).message.replace(/^Unable to evaluate expression:\s*/, ''));
};
/** Numbers, texts and yes or no. Delve can put nothing else in from outside. */
const isPlain = (type: string | undefined, value: string) =>
  /^(u?int\d*|uintptr|float\d+|complex\d+|bool|string|byte|rune)$/.test(type ?? '') ||
  /^("|-?\d|true$|false$)/.test(value);
/** `[]int len: 1000, cap: 1000, [0,0]` says twice what's shown beside it. */
export const plainValue = (text: string) =>
  text
    .replace(/^\S+ len: \d+, cap: \d+, (?=\[)/, '')
    .replace(/^map\[\S+ \[(.*?)(?:, )?\]$/s, '[$1]')
    .replace(/^(\d+) = 0x[0-9a-f]+$/, '$1');
/** `interface {}(string) "no tea"` and `error(*errors.errorString) *{s: "no tea left"}` */
export const panicText = (text: string) =>
  /^(?:interface \{\}|any|error)\([^)]*\) (?:\*?\{s: )?(.*?)\}?$/s.exec(text)?.[1] ?? text;

function toTarget({ run, title, kind, path: file }: GoFound, home: GoHome): DebugTarget {
  const command = commandOf(run);
  return {
    id: idOf(run),
    language: 'go',
    title,
    command: run.folder ? `cd ${run.folder} && ${command}` : command,
    kind,
    ...(file && { path: file }),
    ...(!home.go ? { needs: { what: 'Go' } } : !home.dlv && { needs: { what: 'Delve', fix: GET_DELVE } }),
  };
}

export const goDriver: DebugDriver = {
  language: 'go',
  find: async (project) => {
    const found = await findGoTargets(project);
    if (!found.length) return [];
    const home = await findGo();
    return found.map((one) => toTarget(one, home));
  },
  forFile: async (project, file) => {
    const found = await goFile(project, file);
    return found && toTarget(found, await findGo());
  },
  start: async (start, events) => {
    const run = start.target && runOf(start.target.id);
    if (!run)
      throw new AppError(
        'nothing-to-start',
        "There's nothing here to start.",
        'Choose a package or its tests.',
      );
    const home = await findGo();
    if (!home.go)
      throw new AppError('needs', "Go isn't installed.", 'Get it from go.dev, then try once more.');
    if (!home.dlv) throw new AppError('needs', "Delve isn't installed, and Go needs it for this.", GET_DELVE);
    const session = new GoSession(start, events, start.target?.title ?? run.what, run, {
      ...home,
      dlv: home.dlv,
    });
    await session.open();
    return session;
  },
};
