import type { ProjectPath, SymbolId } from './common';

export type DebugLanguage =
  | 'javascript'
  | 'python'
  | 'go'
  | 'rust'
  /** C too: they're built and debugged the same way, and most projects have both. */
  | 'cpp'
  | 'zig'
  | 'swift'
  | 'csharp'
  | 'ruby';

/** Something that can be started and followed step by step. Found by looking at the project. */
export interface DebugTarget {
  id: string;
  language: DebugLanguage;
  /** What a person would call it: "npm run dev", "tools/import_teas.py", "Tests of steep.ts". */
  title: string;
  /** The exact command, for people who want to know. */
  command: string;
  kind: 'script' | 'file' | 'test' | 'attach';
  path?: ProjectPath;
  /** Something has to be installed first. `fix` is a command they can run in the terminal. */
  needs?: { what: string; fix?: string };
}
/** What the person typed or changed themselves. */
export interface DebugStart {
  targetId?: string;
  /** A file to run, when it isn't a known target. */
  path?: ProjectPath;
  args?: string[];
  env?: Record<string, string>;
  /** Join a program that's already running and waits for a debugger, on this computer. */
  port?: number;
  language?: DebugLanguage;
  /** Stop at the first line. */
  stopAtStart?: boolean;
}

export type StepKind = 'over' | 'into' | 'out';
export interface DebugSession {
  id: string;
  /** What it was started with, so "again" does the same. */
  start: DebugStart;
  title: string;
  language: DebugLanguage;
  state: 'starting' | 'running' | 'paused' | 'ended';
  paused?: DebugPause;
  /** How it ended. Null when it was stopped by the person. */
  exitCode?: number | null;
  /** Programs it started itself, each paused or running on its own. */
  threads: Array<{ id: string; name: string; paused: boolean }>;
  can: { setValue: boolean; conditions: boolean; logs: boolean };
}
export interface DebugPause {
  threadId: string;
  /** Goes up with every stop. In a loop everything else about the next one can be the same. */
  n?: number;
  why: 'breakpoint' | 'step' | 'exception' | 'pause' | 'start' | 'statement';
  /** The breakpoint it stopped at. */
  breakpointId?: string;
  /** For an exception: what it says. */
  text?: string;
  /** Where it is. The top frame inside the project, so there's something to show. */
  at?: { path: ProjectPath; line: number; column: number; symbolId?: SymbolId };
}
export interface DebugFrame {
  id: string;
  name: string;
  /** `project` code can be opened. `package` is node_modules and the like. `system` is the language itself. */
  from: 'project' | 'package' | 'system';
  path?: ProjectPath;
  /** Where it is when that's not in the project. Shown, never opened as an editable file. */
  source?: string;
  line: number;
  column: number;
  symbolId?: SymbolId;
  /** What started the ones above it, before an `await` or a timer. It has no values to look at. */
  earlier?: boolean;
}
export interface DebugValue {
  /** Null for things with a value that can't be looked into. */
  ref: string | null;
  name: string;
  /** Short text of the value, as a person would write it. */
  value: string;
  type?: string;
  /** How many things are inside, when known. */
  size?: number;
  /** A value the program computes when asked, such as a getter. `inside(ref)` asks, and gives just that one. */
  lazy?: boolean;
  /** `setValue` works on it. */
  canSet?: boolean;
}
export interface DebugScope extends DebugValue {
  ref: string;
  /** Open from the start. Big ones like "Global" stay closed. */
  open: boolean;
}

export interface Breakpoint {
  id: string;
  path: ProjectPath;
  line: number;
  on: boolean;
  /** Only stop when this is true. */
  when?: string;
  /** Don't stop, but write this down. `{total}` is replaced by the value. */
  log?: string;
  /** Only stop from this time on. */
  after?: number;
  /** While something runs: `set`, or `never` with why it can't be reached. */
  state?: 'set' | 'never' | 'waiting';
  why?: string;
  /** Times it was reached in this run. */
  hits?: number;
}
export type StopOnErrors = 'uncaught' | 'all' | 'never';

export interface DebugLine {
  sessionId: string;
  /** Counts up in a session, so nothing shows twice. */
  n: number;
  kind: 'output' | 'error' | 'log' | 'asked' | 'answer' | 'problem' | 'app';
  text: string;
  /** For values that can be looked into. */
  value?: DebugValue;
  at?: { path: ProjectPath; line: number };
}

export interface DebugApi {
  /** What this project can start, best guess first. */
  targets(): Promise<DebugTarget[]>;
  /** The best way to run or test one file. Null when there's none. */
  targetFor(path: ProjectPath): Promise<DebugTarget | null>;
  sessions(): Promise<DebugSession[]>;
  start(input: DebugStart): Promise<DebugSession>;
  again(sessionId: string): Promise<DebugSession>;
  stop(sessionId: string): Promise<void>;
  /** Takes an ended one off the list. */
  clear(sessionId: string): Promise<void>;
  pause(sessionId: string): Promise<void>;
  goOn(sessionId: string): Promise<void>;
  step(sessionId: string, kind: StepKind, threadId?: string): Promise<void>;
  /** Runs until this line, without leaving a breakpoint behind. */
  runTo(sessionId: string, path: ProjectPath, line: number): Promise<void>;

  stack(sessionId: string, threadId?: string): Promise<DebugFrame[]>;
  scopes(sessionId: string, frameId: string): Promise<DebugScope[]>;
  /** What's inside a value. Long lists come in parts. */
  inside(
    sessionId: string,
    ref: string,
    from?: number,
    count?: number,
  ): Promise<{ values: DebugValue[]; more: boolean }>;
  setValue(sessionId: string, ref: string, name: string, value: string): Promise<DebugValue>;
  /** `look` never changes anything when the language can promise that: used for hovering and watching. */
  evaluate(
    sessionId: string,
    text: string,
    options?: { frameId?: string; look?: boolean },
  ): Promise<DebugValue>;
  /** Lines written so far, after line `n`. */
  lines(sessionId: string, after?: number): Promise<DebugLine[]>;
  /** What the person types for a program that reads from the keyboard. */
  type(sessionId: string, text: string): Promise<void>;

  /** Breakpoints belong to the project and come back with it. */
  breakpoints(): Promise<Breakpoint[]>;
  setBreakpoint(
    input: Omit<Breakpoint, 'id' | 'state' | 'why' | 'hits' | 'on'> & { id?: string; on?: boolean },
  ): Promise<Breakpoint>;
  removeBreakpoint(id: string): Promise<void>;
  removeAllBreakpoints(): Promise<void>;
  /** The person typed above it, so it moved along. */
  moveBreakpoints(path: ProjectPath, moves: Array<{ id: string; line: number }>): Promise<void>;
  stopOnErrors(when?: StopOnErrors): Promise<StopOnErrors>;
}
export interface DebugEvents {
  'debug:changed': DebugSession;
  'debug:cleared': { sessionId: string };
  'debug:lines': DebugLine[];
  'debug:breakpoints': Breakpoint[];
  /** The program went from one function to another, for lighting up the wires of the blueprint. */
  'debug:path': { sessionId: string; symbols: SymbolId[] };
}
