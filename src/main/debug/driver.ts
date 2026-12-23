/**
 * What a language has to know to be debugged. The service (`service.ts`) keeps sessions, breakpoints and
 * what's shown; a driver starts the program and speaks its debugger's language. Paths here are full paths
 * on this computer: the service turns them into project paths.
 */
import type {
  DebugLanguage,
  DebugSession,
  DebugStart,
  DebugTarget,
  DebugValue,
  ProjectGraph,
  StepKind,
  StopOnErrors,
} from '../../shared';

/** A project to look through. Finding targets only reads files. It never starts anything. */
export interface DebugProject {
  root: string;
  /** Text of a project file. Null when it isn't there or is too big. */
  read(path: string): Promise<string | null>;
  /** Every file, by project path. */
  files(): Promise<string[]>;
  graph(): Promise<ProjectGraph>;
}

export interface DriverBreakpoint {
  id: string;
  /** Counts from 1. */
  line: number;
  when?: string;
  log?: string;
  after?: number;
}
export interface DriverPause {
  threadId: string;
  why: 'breakpoint' | 'step' | 'exception' | 'pause' | 'start' | 'statement';
  breakpointId?: string;
  text?: string;
}
export interface DriverFrame {
  id: string;
  name: string;
  /** Full path, or an address like `node:internal/timers`. */
  file: string | null;
  line: number;
  column: number;
  /** Part of the language or the debugger itself. */
  system?: boolean;
  /** What started the ones above it, before an `await` or a timer. It isn't running anymore. */
  earlier?: boolean;
}
export interface DriverScope extends DebugValue {
  ref: string;
  open: boolean;
}
/** What the driver tells as it happens. Never throws. */
export interface DriverEvents {
  running(threadId?: string): void;
  paused(pause: DriverPause): void;
  threads(list: DebugSession['threads']): void;
  line(line: {
    kind: 'output' | 'error' | 'log' | 'problem' | 'app';
    text: string;
    value?: DebugValue;
    file?: string;
    line?: number;
  }): void;
  /** The program said where a breakpoint really is, or that it can't be reached. */
  breakpoint(
    id: string,
    state: {
      state: 'set' | 'never' | 'waiting';
      why?: string;
      hit?: boolean;
      /** Where it stops, when that's further down than it was asked for. The breakpoint moves there. */
      line?: number;
      /** How often it was reached so far, when it was counted inside the program. */
      hits?: number;
    },
  ): void;
  /** Once, at the very end. Null when it was stopped rather than finished. */
  ended(exitCode: number | null): void;
}
export interface DriverStart {
  input: DebugStart;
  target: DebugTarget | null;
  root: string;
  /** Every breakpoint that's on, by full path, so the first lines aren't missed. */
  breakpoints: Map<string, DriverBreakpoint[]>;
  stopOnErrors: StopOnErrors;
  /** Steps go around files for which this is true. */
  skip(file: string): boolean;
}
export interface DriverSession {
  title: string;
  can: DebugSession['can'];
  /** Replaces the breakpoints of one file. */
  setBreakpoints(file: string, list: DriverBreakpoint[]): Promise<void>;
  /** The person typed above them. What runs now keeps its places; what's loaded from here on has new lines. */
  linesMoved?(file: string, list: DriverBreakpoint[]): Promise<void>;
  setStopOnErrors(when: StopOnErrors): Promise<void>;
  pause(): Promise<void>;
  goOn(threadId?: string): Promise<void>;
  step(kind: StepKind, threadId?: string): Promise<void>;
  runTo(file: string, line: number): Promise<void>;
  stack(threadId?: string): Promise<DriverFrame[]>;
  scopes(frameId: string): Promise<DriverScope[]>;
  inside(ref: string, from: number, count: number): Promise<{ values: DebugValue[]; more: boolean }>;
  setValue(ref: string, name: string, value: string): Promise<DebugValue>;
  evaluate(text: string, options: { frameId?: string; look?: boolean }): Promise<DebugValue>;
  type(text: string): Promise<void>;
  /** Ends the program and everything it started. */
  stop(): Promise<void>;
}
export interface DebugDriver {
  language: DebugLanguage;
  /** What it can start here, best guess first. */
  find(project: DebugProject): Promise<DebugTarget[]>;
  /** How it would run one file, or null when that's not for this driver. */
  forFile(project: DebugProject, path: string): Promise<DebugTarget | null>;
  start(start: DriverStart, events: DriverEvents): Promise<DriverSession>;
}
