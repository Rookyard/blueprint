/**
 * How a language is described. The reader (`read.ts`), the wires (`links.ts`) and the steps (`steps.ts`)
 * in this folder do the rest. The README one folder up says how to go about it.
 */
import type { LanguageId, Param, ProjectPath, SymbolId, SymbolKind } from '../../../shared';
import type { Say, Step } from '../parts/model';
import type { CodeNode } from '../tree';
import type { CommonProject, Place } from './links';
import type { Reader } from './read';
import type { CommonSteps } from './steps';

/** A type as it's written, without what's around it: `&mut Vec<Cart>` is `Vec` of `Cart`. */
export interface Ty {
  path: string[];
  args?: Ty[];
  /** Something to call: a function pointer, a closure. It gives the first of `args`. */
  calls?: boolean;
  /** It stands for whatever is given in place of this name: `T`. The path is what's known of it anyway. */
  own?: string;
  /** Where it was written, when that's somewhere else than the type around it. */
  at?: Place;
}

/** As the path of a type: something is there, and nobody says what it is. */
export const ANYTHING = '?';

/** An expression, reduced to what can be followed. */
export type Ex =
  /** Something that wasn't made in this function: a function, a type, a constant. */
  | { k: 'name'; path: string[] }
  | { k: 'member'; of: Ex; name: string }
  | { k: 'call'; of: Ex; count?: number }
  | { k: 'typed'; type: Ty }
  /** One of the things in it. */
  | { k: 'each'; of: Ex }
  /** The first of these that's known to lead somewhere: `load()` in `with(store) { load() }`. */
  | { k: 'either'; a: Ex; b: Ex }
  | { k: 'unknown' };
export const UNKNOWN: Ex = { k: 'unknown' };

/** Where names are looked up from. Shared by everything in one function. */
export interface Scope {
  /** Namespaces, types and functions around it, from the outside in. */
  path: string[];
  /** Names before this place in `path` can't be seen without saying where they are, as in Rust. */
  wall: number;
  /** The type whose method this is. */
  on?: Ty;
}

/** What others can know about a function, a type or a constant. Not everything here has a box. */
export interface Decl {
  /** Missing when it's only announced: a prototype in a header, what an interface asks for. */
  id?: SymbolId;
  name: string;
  kind: SymbolKind;
  scope: Scope;
  /** The type it's a member of, as written. */
  on?: Ty;
  /** The fewest and the most things it takes. */
  takes?: [number, number];
  /** What a function gives back, what type a constant has, what another name for a type stands for. */
  gives?: Ty;
  bases?: Ty[];
  fields?: Record<string, Ty>;
  /** Only its own file sees it. */
  isHidden?: boolean;
  /** Says more about a type that's written somewhere else: `impl`, `extension`, `partial class`. */
  isMore?: boolean;
  /** What stands between its brackets: `T` in `class Shelf<T>`. */
  open?: string[];
  isAlias?: boolean;
  /** One of several pieces that are one type together: `partial class`. */
  isPart?: boolean;
  /** Written somewhere else for a type that isn't its own: `static decimal Sum(this Cart cart)`. */
  isAdded?: boolean;
  /** A type that's a component: making one shows it. */
  isShown?: boolean;
  /** Used like a value, although there's code behind it: a getter. */
  isRead?: boolean;
}

export interface Import {
  scope: Scope;
  /** A name somewhere else: `use crate::cart::Cart`. */
  path?: string[];
  /** Or a file, as it's written: `#include "cart.h"`. */
  file?: string;
  /** Written in a way that only the system's own files are: `<stdio.h>`. */
  isSystem?: boolean;
  /** What it's called here. Without it, the last part of the path. */
  as?: string;
  /** Everything in there can be used by its name. */
  all?: boolean;
  /** Others who import this file get it too. */
  isPublic?: boolean;
  /** Only says that the files belong together. */
  isQuiet?: boolean;
}

/** `space` only holds other things, `more` adds to a type, `inside` is looked through, `rest` names everything after it. */
export type BoxKind = SymbolKind | 'space' | 'more' | 'inside' | 'rest';
type From<T> = (node: CodeNode, read: Reader) => T;

export interface BoxRule {
  kind: BoxKind | From<BoxKind | undefined>;
  /** Without these, the parts of the node called `name`, `body`, `parameters` and `return_type`. */
  name?: From<CodeNode | undefined>;
  /** When that isn't what is written: `constructor`, or `addItem:count:` in several pieces. `name` is where it is. */
  called?: string | From<string | undefined>;
  body?: From<CodeNode | undefined>;
  params?: From<CodeNode | undefined>;
  returns?: From<CodeNode | undefined>;
  /** The type it's a method of, when that isn't the one around it: `void Cart::add()`, `impl Cart`. */
  on?: From<Ty | undefined>;
  /** What a type is made on top of. */
  bases?: From<CodeNode[]>;
  /** What a type keeps, by name. `as`: what else it's called, as `_items` for `items`. */
  fields?: From<Array<{ name: CodeNode; type?: CodeNode; ty?: Ty; as?: string }>>;
  /** What another name for a type stands for, or what type a constant has. */
  type?: From<CodeNode | undefined>;
  /** The same, already read. */
  ty?: From<Ty | undefined>;
  /** Goes through what's in it, in place of the usual way. */
  inside?: () => void;
  /** A type that people see on the screen. Its box is a component, and `shows` is the code that says what it shows. */
  isShown?: From<boolean>;
  shows?: From<CodeNode | undefined>;
  /** Used like a value: a getter. */
  isRead?: boolean | From<boolean>;
  isHidden?: From<boolean>;
  isExported?: From<boolean>;
  isAsync?: From<boolean>;
  /** What it says about itself, when that isn't a comment above it: `@doc "Adds one."` */
  doc?: From<string | undefined>;
  /** Written in place of `add(item: Item): Cart`. */
  signature?: From<string>;
  isPart?: From<boolean>;
}

/** Does everything itself. With `rule`, the steps know where the parts of such a box are. */
export type OwnRule = ((node: CodeNode, read: Reader) => void) & { rule?: BoxRule };

/** Names made inside a function. */
export interface LocalRule {
  name: From<CodeNode[]>;
  type?: string;
  value?: string;
  /** The names stand for what's in the value, one after the other. */
  each?: boolean;
}

export interface Spec {
  id: LanguageId;
  /** Between a type and its method when someone says it: `Cart::add`. */
  joiner: string;
  /** By kind of node. A function does everything itself, see `Reader.box`. */
  boxes: Record<string, BoxRule | OwnRule>;
  imports?: Record<string, From<Array<Omit<Import, 'scope'>>>>;
  /** What an expression comes to, by kind of node. Has to go through everything in the node. */
  ex: Record<string, From<Ex>>;
  locals?: Record<string, LocalRule>;
  /** Kinds of nodes whose names end with them: blocks, loops. */
  scopes: string[];
  /** Kinds of nodes that say something about the box after them: `#[test]`. */
  before?: string[];
  /** What stands around a box and belongs to it: `template <class T>`. */
  outer?: (node: CodeNode) => CodeNode;
  /** Kinds of nodes with nothing to follow in them. */
  skip?: string[];

  params: (list: CodeNode, read: Reader) => Array<Param & { ty?: Ty; at?: CodeNode; many?: boolean }>;
  /** Names for types that only count here, and what's known of them: `T: Payer`. */
  generics?: From<Record<string, Ty | undefined>>;
  type?: From<Ty | undefined>;

  /** The namespace of a whole file, when its place in the project says it. */
  spaceOf?: (path: ProjectPath, project: CommonProject) => string[] | undefined;
  /** Turns what's written into a name from the top of the project: `super::Cart`. */
  absolute?: (path: string[], place: Place, project: CommonProject) => string[] | undefined;
  /** Files that an import means, the likeliest first. Without it, `files.ts` looks. */
  locate?: (item: Import, from: ProjectPath, project: CommonProject) => ProjectPath[];
  /** Another file whose imports count here as well: the one that this is a `part of`. */
  borrows?: (path: ProjectPath, project: CommonProject) => ProjectPath | undefined;
  /** What a package from outside is called. Undefined for what comes with the language. */
  packageOf?: (item: Import) => string | undefined;
  /** A name from another file is always brought in, so one that nobody brought isn't looked for by name alone. */
  isExact?: boolean;
  /** What a type doesn't have isn't there. Otherwise `State::Open` is taken for a `State`. */
  hasOnlyMembers?: boolean;
  /** Functions are shared by the whole program and only visible where they're announced, as in C. */
  isGlobal?: boolean;
  /** Both files are in one program, as far as the settings say. */
  isTogether?: (a: ProjectPath, b: ProjectPath, project: CommonProject) => boolean;
  /** What a file brings in counts only there, also when other files share its namespace. */
  keepsImports?: boolean;
  /** Namespaces are left out of what boxes are called, because every file only repeats where it is. */
  hidesSpaces?: boolean;
  /** What every file here gets without asking: `global using`, or what the settings say. */
  implied?: (from: ProjectPath, project: CommonProject) => Import[];
  /** What a method calls the thing it belongs to: `self`, `this`. */
  self?: string[];
  /** What it calls the type: `Self`. */
  selfType?: string;
  /** Members can be called without saying whose they are. */
  hasBareMembers?: boolean;
  /** Functions can be added to any type, so a type from outside may have one from this project. */
  hasAdded?: boolean;
  /** Code at the top of a file runs, and names it makes there are known in what follows. */
  isScript?: boolean;
  /**
   * A type also stands for all there are of it, like the models of Rails and Laravel: `Cart.find(1)`, which
   * nobody here wrote, uses `Cart` and gives one. The names in here make a new one: `create`.
   */
  makers?: Set<string>;

  /** Types that only hold another one: `Box<Cart>` can do what a `Cart` can. */
  wrappers?: Set<string>;
  /** Members that give the same thing back: `clone()`, `iter()`. */
  same?: Set<string>;
  /** Members that give one of the things in a list: `first()`, `[0]`. */
  one?: Set<string>;
  /** Names so common that one function called this proves nothing. */
  common?: Set<string>;

  steps?: StepSpec;
}

/** What's different about the statements of this language. The usual kinds of nodes are known already. */
export interface StepSpec {
  step?: (node: CodeNode, steps: CommonSteps) => Step[] | undefined;
  say?: (node: CodeNode, steps: CommonSteps) => Say | undefined;
  /** Calls whose name says little, or something else than what they do. */
  known?: (name: string, args: CodeNode[], steps: CommonSteps) => Say | undefined;
  /** The last line of a function is what it gives back. */
  givesLast?: boolean;
  /** Unless this says that nobody gets it: `def add(tin: Tin): Unit`. */
  givesNothing?: (last: CodeNode, steps: CommonSteps) => boolean;
  /** Steps on the way out that say nothing: `Ok(())`. */
  isQuiet?: (node: CodeNode, steps: CommonSteps) => boolean;
}
