/** Project-relative path with forward slashes, never starting with "/" or "./". */
export type ProjectPath = string;
/** ISO 8601 in UTC, for example 2026-12-22T06:31:11.000Z. */
export type IsoTime = string;
/** `src/cart.ts#Cart.add`. A file's own id is just its path. See shared/ids.ts. */
export type SymbolId = string;

/** Lines count from 1 and columns from 0. The end is exclusive. */
export interface Position {
  line: number;
  column: number;
}
export interface Range {
  start: Position;
  end: Position;
}

/** Who did something. Every change, note and moment carries one. */
export type Actor =
  | { kind: 'you' }
  | { kind: 'agent'; agentId: string; sessionId: string; name: string }
  /** Something other than Blueprint touched the file: another editor, a script, git. */
  | {
      kind: 'outside';
      /** Agents that were working then, when nothing shows that it was one of them. */
      while?: Array<{ agentId: string; name: string }>;
    }
  /** Blueprint itself, for example the safety copy made before going back. */
  | { kind: 'app' };

export type Unsubscribe = () => void;

/** Errors that cross from the main process keep a code, so the UI can say something useful. */
export interface AppErrorShape {
  code: string;
  message: string;
  /** One sentence telling the person what to do next, when there is something. */
  hint?: string;
}
export class AppError extends Error implements AppErrorShape {
  code: string;
  hint?: string;
  constructor(code: string, message: string, hint?: string) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.hint = hint;
  }
}
