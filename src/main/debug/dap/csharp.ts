/** C# and F#, through `netcoredbg`, the debugger that isn't tied to one editor. Built with the person's .NET. */
import path from 'node:path';
import type { DebugProtocol } from '@vscode/debugprotocol';
import { AppError, type DebugTarget, type DebugValue, type StopOnErrors } from '../../../shared';
import { type Computer, findProgram, searchFolders, thisComputer, windowsFolders } from '../../agents/find';
import { programEnv, type Running, runOnce } from '../../agents/launch';
import type { DebugDriver, DebugProject, DriverEvents, DriverFrame, DriverStart } from '../driver';
import { DOES_NOT_BUILD, runStep } from './build';
import { DapClient } from './client';
import { launchDebugger } from './program';
import {
  DapSession,
  type Frame,
  type Held,
  type Peer,
  type Shown,
  type Stopped,
  type Variable,
} from './session';
import { folderOf, nameOf, nearTop, skim } from './skim';

export interface DotnetHome {
  dotnet: string | null;
  netcoredbg: string | null;
  folders: string[];
  /** Before everything else, for tests. */
  args?: string[];
}
export async function findDotnet(computer: Computer = thisComputer): Promise<DotnetHome> {
  const { home, platform } = computer;
  const more =
    platform === 'win32'
      ? [
          path.win32.join(windowsFolders(computer).programs, 'dotnet'),
          path.win32.join(windowsFolders(computer).programs, 'netcoredbg'),
          path.win32.join(home, 'scoop', 'apps', 'netcoredbg', 'current'),
        ]
      : [
          path.posix.join(home, '.dotnet'),
          '/usr/local/share/dotnet',
          '/usr/local/netcoredbg',
          '/opt/netcoredbg',
        ];
  const folders = [...(await searchFolders(computer)), ...more];
  const [dotnet, netcoredbg] = await Promise.all([
    findProgram(['dotnet'], computer, folders),
    findProgram(['netcoredbg'], computer, folders),
  ]);
  return { dotnet, netcoredbg, folders };
}

/** A project file by project path. */
const idOf = (file: string) => `csharp:${file}`;
const isProject = (file: string) => /\.(cs|fs)proj$/i.test(file);
/** Only programs can be started. Test projects run inside a program of their own that hides from debuggers. */
export const isStarted = (text: string) =>
  /<OutputType>\s*(Exe|WinExe)\s*</i.test(text) ||
  /Sdk="Microsoft\.NET\.Sdk\.(Web|Worker|BlazorWebAssembly)"/i.test(text);

export async function findProjects(project: DebugProject): Promise<string[]> {
  const texts = await skim(project, isProject);
  return [...texts]
    .filter(([, text]) => isStarted(text))
    .map(([file]) => file)
    .sort(nearTop);
}

class DotnetSession extends DapSession {
  protected override readonly countsItself = false;
  private debuggerItself: Running | null = null;
  private builder: Running | null = null;
  constructor(
    start: DriverStart,
    events: DriverEvents,
    title: string,
    private file: string,
    private home: DotnetHome & { dotnet: string; netcoredbg: string },
  ) {
    super({ title, start, events });
  }

  async open(): Promise<void> {
    const { root, input } = this.start;
    const { dotnet, netcoredbg, folders, args: first = [] } = this.home;
    const env = await programEnv({ set: input.env }, undefined, folders);
    const project = path.join(root, this.file);
    const cwd = path.dirname(project);
    this.begin(async () => {
      const hold = (running: Running) => {
        this.builder = running;
        return !this.stopping;
      };
      const args = ['build', project, '-c', 'Debug', '--nologo', '-v', 'quiet'];
      if (!(await runStep({ file: dotnet, args, cwd, env }, { events: this.events, env, hold })))
        throw DOES_NOT_BUILD();
      this.builder = null;
      const asked = await runOnce({
        file: dotnet,
        args: ['msbuild', project, '-getProperty:TargetPath', '-p:Configuration=Debug'],
        cwd,
        env,
        timeout: 60_000,
      });
      const program = asked.output
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => /\.dll$/i.test(line))
        .at(-1);
      if (!program)
        throw new AppError(
          'no-program',
          "It was built, but .NET didn't say where. It takes .NET 8 or newer.",
        );
      if (this.stopping) return;
      const { running, wire } = await launchDebugger({
        file: netcoredbg,
        args: [...first, '--interpreter=vscode'],
        cwd: path.dirname(netcoredbg),
        env,
      });
      this.debuggerItself = running;
      if (this.stopping) return this.endPrograms();
      await this.join(new DapClient(wire), null, {
        command: 'launch',
        adapter: 'coreclr',
        args: {
          program: dotnet,
          args: [program, ...(input.args ?? [])],
          cwd,
          env: input.env ?? {},
          stopAtEntry: input.stopAtStart ?? false,
          justMyCode: this.start.skip(path.join(path.dirname(dotnet), 'shared', 'System.dll')),
        },
      });
    });
  }
  protected errorStops(when: StopOnErrors) {
    return { filters: { never: [], uncaught: ['user-unhandled'], all: ['all'] }[when] };
  }
  protected override async errorText(stopped: Stopped): Promise<string | undefined> {
    const [peer] = this.followed;
    const info = await peer?.client
      .request<DebugProtocol.ExceptionInfoResponse['body']>('exceptionInfo', { threadId: peer.thread }, 3000)
      .catch(() => null);
    const told = [info?.exceptionId, info?.description].filter(Boolean).join(': ');
    return told || stopped.text || stopped.description;
  }
  protected showFrame({ name, source }: Frame): Pick<DriverFrame, 'name' | 'file' | 'system'> {
    return { name: name.replace(/\(.*\)$/, ''), file: source?.path ?? null, system: !source?.path };
  }
  protected override showScope({ name }: DebugProtocol.Scope) {
    return { name: name === 'Locals' ? 'Local' : name, open: true };
  }
  protected show({ name, value, type, variablesReference }: Variable, _parent: Held): Shown {
    return { name, value, ...(type && { type }), canSet: !variablesReference };
  }
  protected override async passBy(peer: Peer, stopped: Stopped): Promise<boolean> {
    if (stopped.reason !== 'breakpoint') return this.aroundOthers(peer, stopped);
    if (await this.isMeant(peer)) return false;
    await this.goPast(peer);
    return true;
  }
  protected override said({ category, output }: DebugProtocol.OutputEvent['body']): void {
    if (category !== 'stdout' && category !== 'stderr') return;
    for (const text of output.replace(/\r?\n$/, '').split(/\r?\n/))
      this.events.line({ kind: category === 'stderr' ? 'error' : 'output', text });
  }
  async evaluate(text: string, { frameId, look }: { frameId?: string; look?: boolean }): Promise<DebugValue> {
    const frame = await this.frameFor(frameId);
    // A property in C# is a function that looks like a field, so only plain names are safe to look at.
    if (look && !/^[A-Za-z_]\w*$/.test(text.trim()))
      throw new AppError(
        'may-change',
        'Looking at this could change something in the program, so it was left alone.',
      );
    const body = await this.ask(text.trim(), frame, look ? 'hover' : 'repl').catch((error: Error) => {
      if (error instanceof AppError && error.code !== 'debugger-refused') throw error;
      throw new AppError('threw', error.message.replace(/^error:\s*/i, ''));
    });
    return this.answer(text, frame, body);
  }
  async type(): Promise<void> {
    throw new AppError('cannot-read', "What's typed here can't reach a .NET program while it's debugged.");
  }
  protected override async endPrograms(): Promise<void> {
    await this.builder?.end(0);
    const [root] = this.followed;
    if (root && !root.client.closed)
      await root.client.request('disconnect', { terminateDebuggee: true }, 1500).catch(() => {});
    await this.debuggerItself?.end(0);
  }
}

function toTarget(file: string, home: DotnetHome): DebugTarget {
  return {
    id: idOf(file),
    language: 'csharp',
    title: nameOf(file).replace(/\.\w+$/, ''),
    command: `dotnet run --project ${file}`,
    kind: 'script',
    ...(!home.dotnet
      ? { needs: { what: '.NET (from dot.net)' } }
      : !home.netcoredbg && { needs: { what: 'netcoredbg (from github.com/Samsung/netcoredbg)' } }),
  };
}
/** Tests bring their own way to find it. */
export const csharpDriverWith = (look: () => Promise<DotnetHome>): DebugDriver => ({
  language: 'csharp',
  find: async (project) => {
    const found = await findProjects(project);
    if (!found.length) return [];
    const home = await look();
    return found.map((file) => toTarget(file, home));
  },
  forFile: async (project, file) => {
    if (!/\.(cs|fs)$/i.test(file)) return null;
    const mine = (await findProjects(project))
      .filter((one) => !folderOf(one) || file.startsWith(`${folderOf(one)}/`))
      .sort((a, b) => b.length - a.length)[0];
    return mine ? { ...toTarget(mine, await look()), path: file } : null;
  },
  start: async (start, events) => {
    const file = start.target?.id.slice('csharp:'.length);
    if (!file || !isProject(file) || /^-|(^|[\\/])\.\.([\\/]|$)/.test(file))
      throw new AppError('nothing-to-start', "There's nothing here to start.", 'Choose a project.');
    const home = await look();
    const { dotnet, netcoredbg } = home;
    if (!dotnet || !netcoredbg) throw new AppError('needs', '.NET and netcoredbg are both needed for this.');
    const title = start.target?.title ?? file;
    const session = new DotnetSession(start, events, title, file, { ...home, dotnet, netcoredbg });
    await session.open();
    return session;
  },
});
export const csharpDriver = csharpDriverWith(() => findDotnet());
