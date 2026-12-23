/** Python, through debugpy, from the Python of the project or the person. */
import net from 'node:net';
import path from 'node:path';
import type { DebugProtocol } from '@vscode/debugprotocol';
import { AppError, type DebugTarget, type DebugValue, type StopOnErrors } from '../../../shared';
import { searchFolders } from '../../agents/find';
import { programEnv, type Running } from '../../agents/launch';
import { endAll, familyOf } from '../../family';
import type { DebugDriver, DebugProject, DriverEvents, DriverFrame, DriverStart } from '../driver';
import { DapClient, socketWire } from './client';
import { launchDebugger, launchProgram, type Program, within } from './program';
import { findPython, type Python } from './python-home';
import {
  argumentsOf,
  findPythonTargets,
  idOf,
  type PythonFound,
  type PythonRun,
  pythonFile,
  runOf,
} from './python-targets';
import {
  DapSession,
  type Frame,
  type Held,
  type HeldFrame,
  type Shown,
  type Stopped,
  type Variable,
} from './session';

/** Longer texts are cut, with an ellipsis that says so. */
const LONGEST_TEXT = 4000;
const PAGE = 100;

export const MAY_CHANGE = () =>
  new AppError('may-change', 'Looking at this could change something in the program, so it was left alone.');

const STRINGS = /("""|''')[\s\S]*?\1|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g;
/** These only ask an object about itself. */
const HARMLESS = /\b(len|type|isinstance|id|callable)\s*\(/g;
/**
 * Whether working this out runs a function or changes a name. Python has no way to promise that nothing
 * changes, so calls are out. Properties are looked for one by one, in the program itself.
 */
export function mayChange(text: string): boolean {
  if (/\b[rb]?f[rb]?(["'])/i.test(text)) return true;
  const plain = text.replace(STRINGS, '""').replace(HARMLESS, '(');
  return /[\w\])"]\s*\(|:=|\b(await|yield|lambda|for|import|del|exec)\b|(^|[^=!<>])=(?!=)/.test(plain);
}
/** `pot.lid.colour` and `teas[0].name`: every step of them that could be a property. */
export function attributesIn(text: string): Array<{ owner: string; name: string; whole: string }> {
  const plain = text.replace(STRINGS, (found) => found.replaceAll('.', '\u0000'));
  const found: Array<{ owner: string; name: string; whole: string }> = [];
  for (const [chain] of plain.matchAll(/(?<![\w.\])])[^\W\d]\w*(?:\s*\.\s*[^\W\d]\w*|\s*\[[^\][]*\])+/gu)) {
    for (const step of chain.matchAll(/\.\s*(\w+)/g)) {
      const owner = chain.slice(0, step.index).replaceAll('\u0000', '.');
      const name = step[1] as string;
      found.push({
        owner,
        name,
        whole: chain.slice(0, step.index + step[0].length).replaceAll('\u0000', '.'),
      });
    }
  }
  return found;
}

/** A traceback starts with how debugpy starts a program. That's nobody's business but its own. */
export function cleanTraceback(debugpy: string): (line: string) => string | null {
  const inside = path.dirname(debugpy);
  let skipping = false;
  return (line) => {
    const file = /^ {2}File "([^"]+)", line \d+/.exec(line)?.[1];
    if (file) {
      const full = path.normalize(file);
      skipping =
        full.startsWith(path.join(inside, 'debugpy') + path.sep) ||
        /(^<frozen |[\\/])runpy(\.py|>)$/.test(file);
    } else if (!line.startsWith('    ')) skipping = false;
    return skipping ? null : line;
  };
}

class PythonSession extends DapSession {
  program: Program | null = null;
  private debuggerItself: Running | null = null;
  private asking = 0;

  constructor(
    start: DriverStart,
    events: DriverEvents,
    title: string,
    private run: PythonRun,
    private python: Python & { file: string; debugpy: string },
  ) {
    super({ title, start, events });
  }

  async open(): Promise<void> {
    const { file, debugpy, folder } = this.python;
    // Away from the project: a `json.py` in there would be loaded in place of Python's own.
    const own = path.dirname(file);
    const { running, wire } = await launchDebugger({
      file,
      args: [path.join(debugpy, 'adapter')],
      cwd: own,
      env: await programEnv({ set: { PYTHONIOENCODING: 'utf-8' } }),
    });
    this.debuggerItself = running;
    const client = new DapClient(wire);
    client.onRequest<DebugProtocol.RunInTerminalRequestArguments>('runInTerminal', async (asked) => {
      const [program = file, ...args] = asked.args;
      const extra = Object.entries(asked.env ?? {}).filter(
        (entry): entry is [string, string] => entry[1] !== null,
      );
      const env = await programEnv(
        {
          set: {
            // Lines come when they're printed, not when there are enough of them.
            PYTHONUNBUFFERED: '1',
            PYTHONIOENCODING: 'utf-8',
            PYDEVD_DISABLE_FILE_VALIDATION: '1',
            ...(folder && !readsConda(folder.root) ? { VIRTUAL_ENV: folder.root } : {}),
            ...this.start.input.env,
            ...Object.fromEntries(extra),
          },
          unset: ['PYTHONHOME'],
        },
        undefined,
        [...(folder ? [folder.programs] : []), ...(await searchFolders())],
      );
      const cwd = asked.cwd || this.start.root;
      this.program = await launchProgram(
        { file: program, args, cwd, env },
        this.events,
        cleanTraceback(debugpy),
      );
      // Somebody pressed stop just before it was there.
      if (this.stopping) await this.program.end(0);
      return { processId: this.program.pid };
    });
    client.on<DebugProtocol.AttachRequestArguments>(
      'debugpyAttach',
      (body) => void this.follow(body).catch(() => {}),
    );

    const { how, what, args, folder: from } = this.run;
    const cwd = path.join(this.start.root, from);
    this.begin(() =>
      this.join(client, null, {
        command: 'launch',
        adapter: 'debugpy',
        args: {
          python: [file],
          ...(how === 'module' ? { module: what } : { program: path.resolve(cwd, what) }),
          args: [...args, ...(this.start.input.args ?? [])],
          cwd,
          // It asks us to start the program then, so what people type can reach it.
          console: 'integratedTerminal',
          stopOnEntry: this.start.input.stopAtStart ?? false,
          ...this.rules(),
        },
      }),
    );
  }
  private rules() {
    const { debugpy } = this.python;
    return {
      justMyCode: this.start.skip(path.join(path.dirname(debugpy), 'requests', 'api.py')),
      subProcess: true,
      showReturnValue: true,
      variablePresentation: { all: 'hide', protected: 'inline' },
    };
  }

  /** The program started another one with Python. debugpy holds it until somebody joins. */
  private async follow(body: DebugProtocol.AttachRequestArguments): Promise<void> {
    const { connect, subProcessId } = body as {
      connect?: { host?: string; port?: number };
      subProcessId?: number;
    };
    if (!connect?.port) return;
    const socket = net.connect({ host: '127.0.0.1', port: connect.port });
    await new Promise<void>((resolve, reject) => socket.once('connect', resolve).once('error', reject));
    const client = new DapClient(socketWire(socket));
    const name = `Program ${subProcessId ?? ''}`.trim();
    try {
      await this.join(client, name, {
        command: 'attach',
        adapter: 'debugpy',
        args: { ...body, ...this.rules() },
      });
    } catch (error) {
      client.close();
      throw error;
    }
  }

  protected errorStops(when: StopOnErrors) {
    // A test's error never gets out: whoever runs the tests catches it.
    const caughtOutside = this.start.target?.kind === 'test' ? ['uncaught', 'userUnhandled'] : ['uncaught'];
    return { filters: { never: [], uncaught: caughtOutside, all: ['raised', 'uncaught'] }[when] };
  }
  protected showFrame({ name, source }: Frame): Pick<DriverFrame, 'name' | 'file' | 'system'> {
    const file = source?.path ?? source?.name ?? null;
    return {
      name: name === '<module>' ? 'the file itself' : name,
      file,
      system: file !== null && this.isSystem(file),
    };
  }
  private isSystem(file: string): boolean {
    if (file.startsWith('<')) return true;
    if (/[\\/](site|dist)-packages[\\/]/.test(file)) return /[\\/](debugpy|_pytest|pluggy)[\\/]/.test(file);
    return (
      /[\\/]lib[\\/]python3[^\\/]*[\\/]/.test(file) || /[\\/]Python3?\d*[^\\/]*[\\/]Lib[\\/]/i.test(file)
    );
  }
  protected override showThread(name: string, peer: Parameters<DapSession['showThread']>[1]) {
    return super.showThread(name === 'MainThread' ? 'Main' : name, peer);
  }
  protected override showScope(scope: DebugProtocol.Scope) {
    const names: Record<string, string> = { Locals: 'Local', Globals: 'Global' };
    return { name: names[scope.name] ?? scope.name, open: scope.name === 'Locals' };
  }
  protected show(variable: Variable, parent: Held): Shown | null {
    const { type, name, value, presentationHint } = variable;
    const fixed = presentationHint?.attributes?.includes('readOnly') ?? false;
    if (fixed && name === 'len()') return null;
    const inList = /^\d+$/.test(name);
    return {
      name: inList ? String(Number(name)) : name,
      value: shorter(plainObject(value)),
      ...(type && { type }),
      canSet: !fixed && !/^(tuple|set|frozenset)$/.test(parent.type ?? '') && !name.startsWith('(return)'),
    };
  }
  protected override whyNever(message: string): string {
    if (/excluded by filters/i.test(message))
      return 'Steps go around this file, because it belongs to a package.';
    if (/does not exist/i.test(message)) return "The file isn't there.";
    return message;
  }
  protected override async errorText(stopped: Stopped): Promise<string | undefined> {
    const kind = stopped.text?.replace(/^builtins\./, '');
    return [kind, stopped.description].filter(Boolean).join(': ') || undefined;
  }
  protected override logText(text: string): string {
    return text.includes('{') ? super.logText(text) : text;
  }
  protected override said({ category, output }: DebugProtocol.OutputEvent['body']): void {
    // What the program prints comes from the program. This is debugpy telling it once more, or a log
    // that couldn't be worked out.
    if (category === 'stdout' && !this.asking && output.trim())
      this.events.line({ kind: 'problem', text: `A log couldn't be written: ${output.trim()}` });
  }

  /** debugpy gives lists a hundred at a time, each part inside the one before. */
  private parts = new WeakMap<Held, { got: Variable[]; next: number }>();
  override async inside(
    ref: string,
    from: number,
    count: number,
  ): Promise<{ values: DebugValue[]; more: boolean }> {
    const held = this.holding(ref);
    if (held.lazy && held.frame && held.text) {
      const { text, frame } = held;
      return { values: [this.answer(text, frame, await this.refusable(text, frame, 'watch'))], more: false };
    }
    const all = this.parts.get(held) ?? { got: [], next: await this.rawRef(held) };
    this.parts.set(held, all);
    while (all.next && all.got.length <= from + count) {
      const { variables = [] } = await held.peer.client.request<DebugProtocol.VariablesResponse['body']>(
        'variables',
        {
          variablesReference: all.next,
        },
      );
      const more = variables.find((v) => v.type === 'MoreItemsRange' && v.name === 'more');
      all.next = more?.variablesReference ?? 0;
      all.got.push(...variables.filter((v) => v !== more && !(v.name === 'len()' && v.presentationHint)));
      if (variables.length > PAGE * 100) break;
    }
    const values = this.toValues(all.got.slice(from, from + count), held);
    // Things in a set have no name. debugpy gives them their address.
    if (/^(set|frozenset)$/.test(held.type ?? ''))
      for (const [i, value] of values.entries()) value.name = String(from + i);
    return { values, more: all.got.length > from + count || all.next > 0 };
  }

  private async refusable(text: string, frame: HeldFrame, context: string) {
    this.asking++;
    try {
      return await this.ask(text, frame, context);
    } catch (error) {
      if (error instanceof AppError && error.code !== 'debugger-refused') throw error;
      // A whole traceback, of which the end says what's wrong.
      const lines = (error as Error).message.split('\n').filter((line) => /^\S/.test(line));
      throw new AppError('threw', lines.at(-1) ?? 'That gives an error.');
    } finally {
      // What it printed can be told a moment later than the answer.
      setTimeout(() => this.asking--, 200).unref();
    }
  }
  async evaluate(text: string, { frameId, look }: { frameId?: string; look?: boolean }): Promise<DebugValue> {
    const frame = await this.frameFor(frameId);
    if (look) {
      if (mayChange(text)) throw MAY_CHANGE();
      for (const { owner, name, whole } of attributesIn(text)) {
        if (!(await this.isComputed(owner, name, frame))) continue;
        if (whole !== text.trim()) throw MAY_CHANGE();
        const { peer } = frame;
        const ref = this.hold({ peer, frame, ref: 0, fresh: peer.fresh, text: whole, lazy: true });
        return { ref, name: text, value: '(…)', lazy: true };
      }
    }
    return this.answer(text, frame, await this.refusable(text, frame, look ? 'watch' : 'repl'));
  }
  /** Asks about the attribute without getting it, which would run the function behind a property. */
  private async isComputed(owner: string, name: string, frame: HeldFrame): Promise<boolean> {
    const inspect = `__import__("inspect").getattr_static(${owner}, "${name}", None)`;
    const kinds = `(property, __import__("functools").cached_property)`;
    const body = await this.refusable(`isinstance(${inspect}, ${kinds})`, frame, 'watch').catch(() => null);
    return body?.result === 'True';
  }
  /** debugpy's own way to change a value says nothing when it didn't work. An assignment does. */
  override async setValue(ref: string, name: string, value: string): Promise<DebugValue> {
    const held = this.holding(ref);
    const { frame, scope, type } = held;
    const text = held.texts?.get(name);
    if (!frame || !text) return super.setValue(ref, name, value);
    const global = scope !== undefined && type === 'Globals';
    const place = global ? `globals()[${JSON.stringify(text)}]` : text;
    try {
      await this.refusable(`${place} = ${value.trim()}`, frame, 'repl');
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== 'threw') throw error;
      const why = /^(NameError|SyntaxError)/.test(error.message) ? 'Text needs quotes around it.' : '';
      throw new AppError(
        'not-set',
        `${name} couldn't be changed.`,
        [error.message, why].filter(Boolean).join('. '),
      );
    }
    return { ...this.answer(text, frame, await this.refusable(place, frame, 'watch')), name, canSet: true };
  }

  async type(text: string): Promise<void> {
    if (!this.program)
      throw new AppError('not-ready', "The program hasn't begun yet, so it can't read anything.");
    await this.program.write(text.endsWith('\n') ? text : `${text}\n`);
  }
  protected override quit() {
    return this.program !== null && !this.program.running;
  }
  protected override async whenOver(exitCode: number | undefined): Promise<number | null> {
    const ended = this.program && (await within(this.program.silent, 3000));
    return exitCode ?? ended?.code ?? 1;
  }
  protected override async endPrograms(): Promise<void> {
    // The first program can be gone while one it started goes on.
    const others = this.followed.flatMap(({ pid, key }) => (pid && key > 0 ? [pid] : []));
    const families = process.platform === 'win32' ? [] : await Promise.all(others.map(familyOf));
    await Promise.all([this.program?.end(0), this.debuggerItself?.end(0)]);
    endAll([...others, ...families.flat()]);
  }
}

const readsConda = (folder: string) => folder === process.env.CONDA_PREFIX;
const shorter = (text: string) => (text.length > LONGEST_TEXT ? `${text.slice(0, LONGEST_TEXT)}…` : text);
/** `<__main__.Pot object at 0x7f2001cf4440>` says less than `Pot`. */
const plainObject = (text: string) =>
  /^<(?:[\w.<>]+\.)?(\w+) object at 0x[0-9a-fA-F]+>$/.exec(text)?.[1] ?? text;

function toTarget(root: string, found: PythonFound, python: Python): DebugTarget {
  const { run, title, kind } = found;
  const missing = [
    ...(python.debugpy ? [] : ['debugpy']),
    ...(found.needs && !python.has.includes(found.needs) ? [found.needs] : []),
  ];
  const words = [python.typed(path.join(root, run.folder)), ...argumentsOf(run)];
  const command = words
    .map((word, i) => (i > 0 && /[\s"']/.test(word) ? JSON.stringify(word) : word))
    .join(' ');
  return {
    id: idOf(run),
    language: 'python',
    title,
    command: run.folder ? `cd ${run.folder} && ${command}` : command,
    kind,
    ...(found.path && { path: found.path }),
    ...(!python.file
      ? { needs: { what: 'Python' } }
      : missing[0] && { needs: { what: missing[0], fix: python.install(missing) } }),
  };
}

export const pythonDriver: DebugDriver = {
  language: 'python',
  find: async (project: DebugProject) => {
    const found = await findPythonTargets(project);
    const pythons = new Map<string, Promise<Python>>();
    const pythonAt = (folder: string) => {
      const known = pythons.get(folder) ?? findPython(project.root, path.join(project.root, folder));
      pythons.set(folder, known);
      return known;
    };
    return Promise.all(found.map(async (one) => toTarget(project.root, one, await pythonAt(whereOf(one)))));
  },
  forFile: async (project, file) => {
    const found = await pythonFile(project, file);
    return (
      found &&
      toTarget(project.root, found, await findPython(project.root, path.join(project.root, whereOf(found))))
    );
  },
  start: async (start, events) => {
    const run = (start.target && runOf(start.target.id)) ?? fileRun(start);
    if (!run)
      throw new AppError('nothing-to-start', "There's nothing here to start.", 'Choose a file or a target.');
    const python = await findPython(start.root, path.join(start.root, folderIn(start, run)));
    if (!python.file)
      throw new AppError('needs', "Python isn't installed.", 'Get it from python.org, then try once more.');
    if (!python.debugpy)
      throw new AppError(
        'needs',
        "debugpy isn't installed, and Python needs it for this.",
        python.install(['debugpy']),
      );
    const title = start.target?.title ?? run.what;
    const session = new PythonSession(start, events, title, run, {
      ...python,
      file: python.file,
      debugpy: python.debugpy,
    });
    await session.open();
    return session;
  },
};
/** The folder whose Python counts: a project can hold another one with its own. */
const whereOf = ({ path: file, run }: PythonFound) =>
  run.folder || (file?.includes('/') ? path.posix.dirname(file) : '');
const folderIn = ({ target }: DriverStart, run: PythonRun) =>
  whereOf({
    run,
    path: target?.path ?? (run.how === 'file' ? run.what : undefined),
    title: '',
    kind: 'file',
  });
const fileRun = ({ input }: DriverStart): PythonRun | null =>
  input.path ? { folder: '', how: 'file', what: input.path, args: [] } : null;
