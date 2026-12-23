import type { ProjectPath, Range, SymbolId } from './common';

/** `style` is a rule in a stylesheet, or a few that are about the same thing. */
export type SymbolKind =
  'function' | 'component' | 'hook' | 'method' | 'class' | 'type' | 'value' | 'style' | 'file';

export interface Param {
  name: string;
  type?: string;
  optional?: boolean;
}

/** One box in the blueprint. */
export interface SymbolNode {
  id: SymbolId;
  name: string;
  kind: SymbolKind;
  path: ProjectPath;
  /** The whole declaration, with its comment left out. */
  range: Range;
  nameRange: Range;
  params: Param[];
  returns?: string;
  /** One line a person can read: `add(item: Item, count = 1): Cart`. */
  signature: string;
  /** First sentence of the doc comment. */
  doc?: string;
  exported: boolean;
  async: boolean;
  lines: number;
  /** The class or function this one is declared in. */
  parentId?: SymbolId;
  /** Changes when the code of the symbol changes, not when it only moves. */
  bodyHash: string;
}

export type WireKind = 'calls' | 'renders' | 'creates' | 'uses' | 'extends';

/** One connection. The box on the left uses the box on the right. */
export interface Wire {
  id: string;
  from: SymbolId;
  to: SymbolId;
  kind: WireKind;
  /** Where in the `from` box it happens. */
  sites: Range[];
  /** `likely` when the parser matched by name only, as in dynamic Python. */
  certainty: 'sure' | 'likely';
}

export interface GraphFile {
  path: ProjectPath;
  language: LanguageId;
  lines: number;
  symbols: SymbolId[];
  /** Project files this one imports. */
  imports: ProjectPath[];
  /** Packages from outside the project. */
  packages: string[];
  problem?: string;
}
/** What each one is, and which files are in it, is in `core/analysis/table.ts`. */
export type LanguageId =
  | 'typescript'
  | 'javascript'
  | 'python'
  | 'go'
  | 'java'
  | 'swift'
  | 'rust'
  | 'c'
  | 'cpp'
  | 'objc'
  | 'csharp'
  | 'kotlin'
  | 'scala'
  | 'dart'
  | 'php'
  | 'ruby'
  | 'lua'
  | 'elixir'
  | 'gdscript'
  | 'shell'
  | 'powershell'
  | 'zig'
  | 'html'
  | 'css'
  | 'scss'
  | 'less'
  | 'other';

/** A group of folders that belong together, for the top level of the blueprint. */
export interface Area {
  id: string;
  name: string;
  folder: ProjectPath;
  files: ProjectPath[];
}

export interface ProjectGraph {
  /** Goes up by one with every update. */
  version: number;
  status: 'empty' | 'reading' | 'ready';
  progress?: { done: number; total: number };
  files: Record<ProjectPath, GraphFile>;
  symbols: Record<SymbolId, SymbolNode>;
  wires: Record<string, Wire>;
  areas: Area[];
}

export interface GraphDelta {
  version: number;
  status: ProjectGraph['status'];
  progress?: ProjectGraph['progress'];
  files: Record<ProjectPath, GraphFile | null>;
  symbols: Record<SymbolId, SymbolNode | null>;
  wires: Record<string, Wire | null>;
  areas?: Area[];
}

/**
 * Taking a thing apart: a long function, component, class or file as a short
 * list of named parts, in reading order.
 */
export type PartKind =
  | 'input'
  | 'state'
  | 'check'
  | 'step'
  | 'choice'
  | 'loop'
  | 'effect'
  | 'handler'
  | 'markup'
  | 'output'
  | 'error'
  | 'member';
export interface Part {
  id: string;
  kind: PartKind;
  /** Made from the code itself: "Stop if the cart is empty". */
  label: string;
  range: Range;
  children: Part[];
  /** Boxes this part connects to. */
  uses: SymbolId[];
}

export interface HoverInfo {
  range: Range;
  /** Type line, as code. */
  code?: string;
  /** The file it's from, when that's in another language: the rule behind a class. */
  codePath?: ProjectPath;
  doc?: string;
  /** Set when the thing under the pointer is a box in the blueprint. */
  symbolId?: SymbolId;
}
export interface Location {
  path: ProjectPath;
  range: Range;
}
export interface Completion {
  label: string;
  kind: string;
  detail?: string;
  insert?: string;
  sort?: string;
}
export interface Diagnostic {
  path: ProjectPath;
  range: Range;
  severity: 'error' | 'warning' | 'hint';
  message: string;
  source: string;
  code?: string;
}

export interface GraphApi {
  get(): Promise<ProjectGraph>;
  /** Waits like `get`, but only says which version it is. Whoever followed every update has it already. */
  version(): Promise<number>;
  rebuild(): Promise<void>;
  parts(id: SymbolId): Promise<Part[]>;
  /** The innermost box around a position. */
  symbolAt(path: ProjectPath, line: number, column: number): Promise<SymbolId | null>;
  /** Boxes in text that isn't saved yet, so the graph can follow live typing. */
  parseText(path: ProjectPath, text: string): Promise<SymbolNode[]>;
  /** Tells the language helpers about unsaved text. Null goes back to the saved file. */
  setDraft(path: ProjectPath, text: string | null): Promise<void>;
  hover(path: ProjectPath, line: number, column: number): Promise<HoverInfo | null>;
  definition(path: ProjectPath, line: number, column: number): Promise<Location[]>;
  references(path: ProjectPath, line: number, column: number): Promise<Location[]>;
  complete(path: ProjectPath, line: number, column: number): Promise<Completion[]>;
  diagnostics(path: ProjectPath): Promise<Diagnostic[]>;
}
export interface GraphEvents {
  'graph:changed': GraphDelta;
}
