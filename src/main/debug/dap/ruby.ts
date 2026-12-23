/** Ruby, through `rdbg`, which comes with Ruby since 3.1. */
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
import { type Computer, findProgram, searchFolders, thisComputer } from '../../agents/find';
import { programEnv } from '../../agents/launch';
import type {
  DebugDriver,
  DriverBreakpoint,
  DriverEvents,
  DriverFrame,
  DriverPause,
  DriverStart,
} from '../driver';
import { DapClient, socketWire } from './client';
import { launchProgram, type Program, within } from './program';
import {
  findRubyTargets,
  idOf,
  isCaughtIn,
  type RubyFound,
  type RubyRun,
  rubyFile,
  runOf,
} from './ruby-targets';
import {
  DapSession,
  type Frame,
  type Held,
  type HeldFrame,
  type Peer,
  type Shown,
  type Stopped,
  type Variable,
} from './session';

const windows = process.platform === 'win32';
export interface RubyHome {
  ruby: string | null;
  rdbg: string | null;
  folders: string[];
  /** Before everything else, for tests. */
  args?: string[];
}
export async function findRuby(computer: Computer = thisComputer): Promise<RubyHome> {
  const { home, platform } = computer;
  const more =
    platform === 'win32'
      ? []
      : [
          path.posix.join(home, '.rbenv', 'shims'),
          path.posix.join(home, '.rvm', 'bin'),
          ...(platform === 'darwin' ? ['/opt/homebrew/opt/ruby/bin', '/usr/local/opt/ruby/bin'] : []),
        ];
  const folders = [...more, ...(await searchFolders(computer))];
  // The person's own order first: a Mac has an old Ruby of its own in `/usr/bin`.
  const [ruby, rdbg] = await Promise.all([
    findProgram(['ruby'], computer, folders),
    findProgram(['rdbg'], computer, folders),
  ]);
  return { ruby, rdbg, folders };
}
const GET_RDBG = 'gem install debug';
/** Ends of the program that nobody means as an error. */
const NO_ERRORS = /^#<(SystemExit|StopIteration|ClosedQueueError|SignalException|Interrupt)\b/;
/** What only `rdbg` says, about itself. */
const CHATTER = /^DEBUGGER\b/;
const NAMES = /^[A-Za-z_@$][\w]*[?!]?(::[A-Z]\w*)*$/;

class RubySession extends DapSession {
  private program: Program | null = null;
  private folder: string | null = null;
  private begun = false;
  private armed: string | null = null;
  private atStart: boolean;
  private pausing = false;
  /** How often each breakpoint was passed, because `rdbg` doesn't count. */
  private passed = new Map<string, number>();
  private trouble = '';

  constructor(
    start: DriverStart,
    events: DriverEvents,
    title: string,
    private run: RubyRun,
    private home: RubyHome & { ruby: string; rdbg: string },
  ) {
    super({ title, start, events });
    this.atStart = start.input.stopAtStart ?? false;
  }

  async open(): Promise<void> {
    const { root, input } = this.start;
    this.folder = await fs.mkdtemp(path.join(os.tmpdir(), `${PRODUCT.slug}-ruby-`));
    // Lines come when they're printed, not when there are enough of them.
    await fs.writeFile(path.join(this.folder, 'say_at_once.rb'), '$stdout.sync = true\n');
    const env = await programEnv({ set: input.env }, undefined, this.home.folders);
    const door = path.join(this.folder, 'door');
    // A file only this person can open. Windows has none that Ruby knows, so there it's a port of this computer.
    const open = windows ? ['--host=127.0.0.1', '--port=0'] : [`--sock-path=${door}`];
    const { how, what, args, flags } = this.run;
    let ready: (place: string) => void = () => {};
    const listening = new Promise<string>((resolve) => {
      ready = resolve;
    });
    try {
      this.program = await launchProgram(
        {
          file: this.home.rdbg,
          args: [
            ...(this.home.args ?? []),
            ...['--open', ...open, '--no-rc', '--command', '--', this.home.ruby, ...flags],
            ...(how === 'gem' ? ['-S', what] : [path.join(root, what)]),
            ...[...args, ...(input.args ?? [])],
          ],
          cwd: root,
          env: {
            ...env,
            RUBYLIB: [this.folder, env.RUBYLIB].filter(Boolean).join(path.delimiter),
            RUBYOPT: [...utf8(env), '-rsay_at_once', env.RUBYOPT].filter(Boolean).join(' '),
            RUBY_DEBUG_LOG_LEVEL: 'WARN',
          },
        },
        this.events,
        (line) => {
          if (!CHATTER.test(line)) return line;
          const place = /can attach via .*\((.*)\)\s*$/.exec(line)?.[1];
          if (place) ready(place);
          else if (/error/i.test(line)) this.trouble = line;
          return null;
        },
      );
      const place = await Promise.race([
        listening,
        this.program.silent.then(() => null),
        within(listening, 30_000),
      ]);
      if (!place) {
        const why = this.program
          .complaints()
          .split('\n')
          .filter((line) => !CHATTER.test(line));
        throw new AppError(
          'did-not-start',
          "Ruby's debugger didn't start.",
          why.slice(0, 6).join('\n') || undefined,
        );
      }
      const client = new DapClient(socketWire(await this.knock(place)));
      this.begin(async () => {
        await this.join(client, null, {
          command: 'attach',
          adapter: 'rdbg',
          args: { localfs: true, nonstop: !this.atStart },
        });
        this.begun = true;
      });
    } catch (error) {
      await this.endPrograms();
      throw error;
    }
  }

  /** It says where it can be reached a moment before it can. */
  private async knock(place: string): Promise<net.Socket> {
    const port = Number(/:(\d+)$/.exec(place)?.[1]);
    for (let tries = 0; ; tries++) {
      try {
        const socket = windows ? net.connect(port, '127.0.0.1') : net.connect(place);
        await new Promise<void>((resolve, reject) => socket.once('connect', resolve).once('error', reject));
        return socket;
      } catch (error) {
        if (tries > 60 || !this.program?.running) throw error;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
  }

  // Why it stops.

  protected errorStops(when: StopOnErrors) {
    return { filters: when === 'never' ? [] : ['any'] };
  }
  /** While it stands still, an error in what it's asked would count as one, and nobody would get an answer. */
  private async arm(peer: Peer, on: boolean): Promise<void> {
    const filters = on ? this.errorStops(this.errors).filters : [];
    const now = filters.join();
    if (this.armed === now || peer.client.closed) return;
    this.armed = now;
    await peer.client.request('setExceptionBreakpoints', { filters }, 5000);
  }
  override async setStopOnErrors(when: StopOnErrors): Promise<void> {
    const [peer] = this.followed;
    this.errors = when;
    if (peer?.ready && !peer.paused) await this.arm(peer, true);
  }
  protected override async quietly(peer: Peer, command: string, args: object = {}): Promise<void> {
    await this.arm(peer, true);
    await super.quietly(peer, command, args);
  }
  protected override async move(peer: Peer, command: string, thread: number): Promise<void> {
    await this.arm(peer, true);
    await super.move(peer, command, thread);
  }
  override async pause(): Promise<void> {
    this.pausing = true;
    await super.pause();
  }
  protected override why(stopped: Stopped, hit: string | undefined): DriverPause['why'] {
    if (stopped.reason === 'pause' && this.atStart) {
      this.atStart = false;
      return 'start';
    }
    return super.why(stopped, hit);
  }
  protected override async passBy(peer: Peer, stopped: Stopped): Promise<boolean> {
    const { pausing } = this;
    this.pausing = false;
    this.armed ??= this.errorStops(this.errors).filters.join();
    if (stopped.reason === 'exception') {
      const isCounted = this.errors === 'all' || !(await this.isCaught(peer, stopped));
      if (this.errors === 'never' || !isCounted) {
        await this.goPast(peer);
        return true;
      }
    } else if (stopped.reason === 'breakpoint' && !(await this.isMeant(peer))) {
      await this.goPast(peer);
      return true;
    } else if (!pausing && (await this.aroundOthers(peer, stopped))) return true;
    await this.arm(peer, false).catch(() => {});
    return false;
  }
  private leaving = '';
  /** Ruby stops once more where a function ends, still inside. From there another step leads out. */
  protected override wayOut(frames: Frame[], kind: StepKind): string {
    const here = `${frames.length} ${frames[0]?.name}`;
    const isEnd = this.leaving === here;
    this.leaving = isEnd ? '' : here;
    return isEnd ? (kind === 'into' ? 'stepIn' : 'next') : 'stepOut';
  }
  /** Somebody who takes a step still wants to get there. */
  private goPast(peer: Peer): Promise<void> {
    const command = this.stepsNow && { over: 'next', into: 'stepIn', out: 'stepOut' }[this.stepsNow];
    return this.quietly(peer, command ?? 'continue');
  }
  /** Whether the project, or a package it called, takes care of this error. */
  private async isCaught(peer: Peer, stopped: Stopped): Promise<boolean> {
    if (NO_ERRORS.test(stopped.description ?? '')) return true;
    const frames = await this.rawStack(peer, peer.thread, 200).catch(() => []);
    const isOurs = (file: string) => !this.start.skip(file) && file.startsWith(this.start.root);
    const first = frames.findIndex(({ source }) => isOurs(source?.path ?? ''));
    if (first < 0) return true;
    for (const [index, { source, line }] of frames.entries()) {
      const file = source?.path;
      if (!file || !path.isAbsolute(file) || (index > first && !isOurs(file))) continue;
      const text = await fs.readFile(file, 'utf8').catch(() => '');
      if (isCaughtIn(text, line)) return true;
    }
    return false;
  }
  /** `rdbg` knows no counting and no writing down, so both happen here. */
  private async isMeant(peer: Peer): Promise<boolean> {
    const [top] = await this.rawStack(peer, peer.thread, 1).catch(() => []);
    const here = [...this.files].find(([file]) => file === top?.source?.path)?.[1] ?? [];
    const points = here.filter(({ line }) => line === top?.line);
    if (!points.length) return true;
    let stops = false;
    for (const point of points) {
      const times = (this.passed.get(point.id) ?? 0) + 1;
      this.passed.set(point.id, times);
      if (times < (point.after ?? 1)) continue;
      if (point.log) await this.writeDown(peer, point, top as Frame);
      else stops = true;
    }
    return stops;
  }
  private async writeDown(
    peer: Peer,
    point: DriverBreakpoint,
    { id: frameId, source, line }: Frame,
  ): Promise<void> {
    await this.arm(peer, false);
    const parts = (point.log ?? '').split(/\{([^{}]*)\}/);
    const texts = await Promise.all(
      parts.map(async (part, index) => {
        if (index % 2 === 0) return part;
        const body = await peer.client
          .request<DebugProtocol.EvaluateResponse['body']>(
            'evaluate',
            { expression: part, frameId, context: 'watch' },
            5000,
          )
          .catch(() => null);
        return body && !isError(body) ? body.result.replace(/^"(.*)"$/s, '$1') : `{${part}?}`;
      }),
    );
    this.events.line({ kind: 'log', text: texts.join(''), file: source?.path, line });
    this.hit(point.id);
  }
  protected override async errorText(stopped: Stopped): Promise<string | undefined> {
    const told = stopped.description?.replace(/ is raised\.$/, '');
    return /^#<(.*)>$/s.exec(told ?? '')?.[1] ?? told;
  }

  // What it shows.

  protected showFrame({ name, source }: Frame): Pick<DriverFrame, 'name' | 'file' | 'system'> {
    const file = source?.path ?? null;
    const system =
      !file ||
      file.startsWith('<internal') ||
      name.startsWith('[C]') ||
      /[\\/]lib[\\/]ruby[\\/]\d[^\\/]*[\\/]/.test(file);
    return { name: name === '<main>' ? 'the file itself' : name.replace(/^\[C\] /, ''), file, system };
  }
  protected override showThread(name: string): string {
    const [, number, rest = ''] = /^#(\d+)\s*(.*)$/s.exec(name) ?? [];
    const place = /([^\\/]+:\d+)(?::in .*)?$/.exec(rest)?.[1];
    return number ? `Thread ${number}${place ? `, ${place}` : ''}` : name;
  }
  protected override showScope({ name }: DebugProtocol.Scope) {
    return { name: name === 'Local variables' ? 'Local' : 'Global', open: name === 'Local variables' };
  }
  protected show({ name, value, type }: Variable, parent: Held): Shown | null {
    if (name === '#class' || name === '%ancestors') return null;
    return {
      name: name === '%self' ? 'self' : name.replace(/^\[(\d+)\]$/, '$1'),
      value: value.replace(/#<([A-Z]\w*(?:::\w+)*):0x[0-9a-f]+/g, '#<$1'),
      ...(type && { type }),
      canSet: this.wayTo(name, parent) !== null,
    };
  }
  protected override toValue(variable: Variable, parent: Held): DebugValue | null {
    const { namedVariables = 0, indexedVariables = 0, type } = variable;
    // Everything has a class, and `rdbg` opens every number to show it.
    const isPlain = indexedVariables === 0 && namedVariables <= 1 && variable.name !== '%self';
    const way = this.wayTo(variable.name, parent)?.get;
    return super.toValue(
      {
        ...variable,
        evaluateName: way,
        ...((isPlain || /^(String|Symbol|Class|Module)$/.test(type ?? '')) && { variablesReference: 0 }),
      },
      parent,
    );
  }
  /** What to type to get a thing, and to change it. */
  private wayTo(name: string, parent: Held): { get: string; set(value: string): string } | null {
    if (parent.scope !== undefined)
      return NAMES.test(name) ? { get: name, set: (to) => `${name} = ${to}` } : null;
    const { text } = parent;
    if (!text) return null;
    if (/^@\w+$/.test(name))
      return {
        get: `${text}.instance_variable_get(:${name})`,
        set: (to) => `${text}.instance_variable_set(:${name}, ${to})`,
      };
    const key =
      parent.type === 'Array'
        ? /^\[?(\d+)\]?$/.exec(name)?.[1]
        : parent.type === 'Hash' && isKey(name)
          ? name
          : null;
    return key ? { get: `${text}[${key}]`, set: (to) => `${text}[${key}] = ${to}` } : null;
  }

  // What it's asked.

  async evaluate(text: string, { frameId, look }: { frameId?: string; look?: boolean }): Promise<DebugValue> {
    const frame = await this.frameFor(frameId);
    const wanted = text.trim();
    // A comma at the start would be an order to the debugger itself.
    if (wanted.startsWith(',')) throw new AppError('threw', "That isn't Ruby.");
    // In Ruby everything behind a dot runs something. Names alone are only looked up.
    if (look && !NAMES.test(wanted))
      throw new AppError(
        'may-change',
        'Looking at this could change something in the program, so it was left alone.',
      );
    const asked = look ? this.ask(wanted, frame, 'hover') : this.work(wanted, frame);
    const body = await asked.catch((error) => {
      if (error instanceof AppError && error.code !== 'debugger-refused') throw error;
      throw new AppError('threw', `There's no ${wanted} here.`);
    });
    if (isError(body))
      throw new AppError(
        'threw',
        body.result.replace(/^#<\w+(::\w+)*: (.*)>$/s, '$2').replace(/ for (an instance of|main).*$/s, ''),
      );
    return this.answer(wanted, frame, body);
  }
  /** Without breakpoints: `rdbg` would stop in the middle of working it out, and never answer. */
  private async work(text: string, frame: HeldFrame) {
    const { peer } = frame;
    const files = [...this.files.keys()];
    const clear = (file: string) =>
      peer.client.request('setBreakpoints', { source: { path: file }, breakpoints: [] }, 5000);
    await Promise.all(files.map(clear));
    try {
      return await this.ask(text, frame, 'repl');
    } finally {
      await Promise.all(files.map((file) => this.sendBreakpoints(peer, file)));
    }
  }
  override async setValue(ref: string, name: string, value: string): Promise<DebugValue> {
    const held = this.holding(ref);
    const way = this.wayTo(held.names?.get(name) ?? name, held);
    if (!way || !held.frame) throw new AppError('not-set', `${name} couldn't be changed.`);
    const body = await this.work(way.set(value), held.frame);
    if (isError(body))
      throw new AppError('not-set', `${name} couldn't be changed.`, body.result.replace(/^#<|>$/g, ''));
    const now = await this.work(way.get, held.frame);
    return { ...this.answer(name, held.frame, now), name, canSet: true };
  }

  async type(text: string): Promise<void> {
    if (!this.program || !this.begun)
      throw new AppError('not-ready', "The program hasn't begun yet, so it can't read anything.");
    await this.program.write(text.endsWith('\n') ? text : `${text}\n`);
  }
  protected override quit(): boolean {
    return true;
  }
  protected override async whenOver(): Promise<number | null> {
    if (!this.program) return 1;
    for (const { client } of this.followed) client.close();
    this.program.endInput();
    const ended = await within(this.program.silent, 5000);
    if (this.trouble && !ended?.code) this.events.line({ kind: 'problem', text: this.trouble });
    return ended?.code ?? 1;
  }
  protected override async endPrograms(): Promise<void> {
    await this.program?.end(0);
    if (this.folder)
      await fs.rm(this.folder, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
}
/** An app from the Dock has no language set, and Ruby then takes every `é` for a mistake. */
const utf8 = (env: Record<string, string>) =>
  windows || /utf-?8/i.test(env.LC_ALL || env.LC_CTYPE || env.LANG || '') ? [] : ['-EUTF-8'];
/** An error comes as an answer like any other. Its kind gives it away. */
const isError = ({ type, result }: DebugProtocol.EvaluateResponse['body']) =>
  /(Error|Exception)$/.test(type ?? '') && /^#<\w+(::\w+)*: /.test(result);
const isKey = (name: string) => /^(".*"|:[\w?!]+|:".*"|-?\d+)$/s.test(name);

function toTarget({ run, title, command, kind, path: file }: RubyFound, home: RubyHome): DebugTarget {
  return {
    id: idOf(run),
    language: 'ruby',
    title,
    command,
    kind,
    ...(file && { path: file }),
    ...(!home.ruby
      ? { needs: { what: 'Ruby' } }
      : !home.rdbg && { needs: { what: "Ruby's debugger", fix: GET_RDBG } }),
  };
}

/** Tests bring their own way to find it. */
export const rubyDriverWith = (look: () => Promise<RubyHome>): DebugDriver => ({
  language: 'ruby',
  find: async (project) => {
    const list = await findRubyTargets(project);
    if (!list.length) return [];
    const home = await look();
    return list.map((one) => toTarget(one, home));
  },
  forFile: async (project, file) => {
    const one = await rubyFile(project, file);
    return one && toTarget(one, await look());
  },
  start: async (start, events) => {
    const run = start.target && runOf(start.target.id);
    if (!run)
      throw new AppError('nothing-to-start', "There's nothing here to start.", 'Choose a script or a test.');
    const home = await look();
    const { ruby, rdbg } = home;
    if (!ruby) throw new AppError('needs', "Ruby isn't installed.");
    if (!rdbg) throw new AppError('needs', "Ruby's debugger isn't installed.", GET_RDBG);
    const session = new RubySession(start, events, start.target?.title ?? run.what, run, {
      ...home,
      ruby,
      rdbg,
    });
    await session.open();
    return session;
  },
});
export const rubyDriver = rubyDriverWith(() => findRuby());
