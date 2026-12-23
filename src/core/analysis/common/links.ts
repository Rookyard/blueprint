/**
 * Follows names across the files of languages that are described in a `Spec`. The order: the function,
 * its file, what the file brings in, the same namespace or folder, and the whole project when there's
 * only one by that name, which is `likely`. Among several there's no guess and no wire.
 */
import type { ProjectPath } from '../../../shared';
import { folderOf } from '../../../shared';
import type { FileLinks } from '../links';
import { FileFinder } from './files';
import type { CommonModule } from './read';
import type { Decl, Ex, Import, Scope, Ty } from './spec';

/** From where a name is looked up. */
export interface Place {
  module: CommonModule;
  scope: Scope;
}
interface Found {
  decl: Decl;
  module: CommonModule;
  /** What stands for the open names of the type it was found in: `T` is `Cart`. */
  given?: Given;
}
type Given = Map<string, Ty>;
interface Typed {
  type: Ty;
  place: Place;
}
type Value =
  /** Any of these: `open` for Windows and `open` for Linux are both right. */
  | { k: 'found'; found: Found[]; sure: boolean }
  | { k: 'typed'; is: Typed; sure: boolean }
  | { k: 'space'; path: string }
  /** What an interface or a struct with functions in it promises. */
  | { k: 'promised'; member: string; gives?: Typed }
  /** From outside the project, so certainly not a box. */
  | { k: 'outside' };
const OUTSIDE: Value = { k: 'outside' };

/** Everything known about a type, from all the places that say something about it. */
interface Whole {
  key: string;
  main?: Found;
  /** All pieces of a `partial class`. */
  pieces: Found[];
  members: Map<string, Found[]>;
  bases: Typed[];
}
interface Index {
  /** By full name, `shop.cart.Cart`, without members. */
  full: Map<string, Found[]>;
  name: Map<string, Found[]>;
  wholes: Map<string, Whole>;
  /** Members by their name alone. */
  members: Map<string, Found[]>;
  /** Functions that were added to a type from outside, by name. */
  added: Map<string, Found[]>;
  spaces: Set<string>;
  /** Files whose own namespace this is. */
  homes: Map<string, CommonModule[]>;
  /** What a namespace hands on: `pub use`. */
  handed: Map<string, Array<{ item: Import; place: Place }>>;
  said: Map<string, Value | undefined>;
  seen: Map<ProjectPath, Set<ProjectPath>>;
}

const DEEPEST = 12;
const MOST_ALIKE = 3;
const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};
const isType = (decl: Decl) => decl.kind === 'class' || decl.kind === 'type';
/** Not only announced. Another name for a type has no box, and there's nothing more to it. */
const isWritten = (decl: Decl) => decl.id !== undefined || decl.isAlias === true;
const joined = (...parts: string[][]) => parts.flat().join('.');
/** Where the names in a member or in a type are looked up from: the types around it count too. */
const within = ({ scope, on, name }: Decl, isInside = false): Scope =>
  on || isInside
    ? { ...scope, path: [...scope.path, ...(on?.path ?? []), ...(isInside ? [name] : [])] }
    : scope;
/** `Task<T>` with what's known of `T` filled in. */
const filled = (type: Ty, given: Given | undefined): Ty => {
  if (!given) return type;
  const own = type.own === undefined ? undefined : given.get(type.own);
  if (own) return own;
  return type.args ? { ...type, args: type.args.map((arg) => filled(arg, given)) } : type;
};
const givenBy = (type: Ty, place: Place, { decl }: Found, around?: Given): Given | undefined =>
  decl.open && type.args?.length
    ? new Map(
        decl.open.flatMap((name, i) => {
          const arg = type.args?.[i];
          const is = arg && filled(arg, around);
          return is ? [[name, { ...is, at: is.at ?? place }] as const] : [];
        }),
      )
    : undefined;
/** Of the pieces of one type the one that's named like its file, then the one that says what it's made on. */
const mainPiece = (all: Found[]): Found | undefined => {
  const score = ({ decl, module }: Found) =>
    Number(module.path.replace(/^.*\//, '').replace(/\.\w+$/, '') === decl.name) * 1000 +
    Number((decl.bases ?? []).length > 1) * 500 -
    module.path.length;
  return [...all].sort((a, b) => score(b) - score(a) || (a.module.path < b.module.path ? -1 : 1))[0];
};
/** So many files in one namespace say nothing about which of them a file needs. */
const MOST_IN_SPACE = 40;

export class CommonProject {
  readonly modules = new Map<ProjectPath, CommonModule>();
  readonly configs = new Map<ProjectPath, string>();
  readonly files = new FileFinder(this.modules);
  /** For what a language works out about the whole project, like where its crates are. */
  readonly notes = new Map<string, unknown>();
  /** The same for what changes with the code in the files. */
  readonly news = new Map<string, unknown>();
  private made: Index | undefined;
  private depth = 0;

  set(module: CommonModule) {
    const before = this.modules.get(module.path);
    this.modules.set(module.path, module);
    if (!before) {
      this.files.forget();
      this.notes.clear();
    }
    // What nobody else can notice leaves everything that was worked out as it was.
    if (before?.shape !== module.shape) this.forget();
  }
  remove(path: ProjectPath) {
    if (!this.modules.delete(path)) return;
    this.forget();
    this.notes.clear();
    this.files.forget();
  }
  setConfigs(configs: Map<ProjectPath, string>) {
    this.configs.clear();
    for (const [path, text] of configs) this.configs.set(path, text);
    this.forget();
    this.notes.clear();
    this.files.forget();
  }
  private forget() {
    this.made = undefined;
    this.news.clear();
  }

  // What there is

  private homeOf(module: CommonModule): string[] {
    return module.spec.spaceOf?.(module.path, this) ?? [];
  }
  private get index(): Index {
    if (this.made) return this.made;
    const index: Index = {
      full: new Map(),
      name: new Map(),
      wholes: new Map(),
      members: new Map(),
      added: new Map(),
      spaces: new Set(),
      homes: new Map(),
      handed: new Map(),
      said: new Map(),
      seen: new Map(),
    };
    this.made = index;
    const space = (path: string[]) => {
      for (let i = path.length; i > 0; i--) {
        const name = path.slice(0, i).join('.');
        if (index.spaces.has(name)) break;
        index.spaces.add(name);
      }
    };
    const later: Found[] = [];
    for (const module of this.modules.values()) {
      const home = this.homeOf(module);
      const homes = new Set([home.join('.')]);
      space(home);
      for (const decl of module.decls) {
        const found = { decl, module };
        space([...home, ...decl.scope.path]);
        if (!decl.on) homes.add(joined(home, decl.scope.path));
        if (decl.on) later.push(found);
        else {
          push(index.full, joined(home, decl.scope.path, [decl.name]), found);
          push(index.name, decl.name, found);
          if (isType(decl)) this.wholeOf(joined(home, decl.scope.path, [decl.name]), found);
        }
      }
      for (const path of homes) push(index.homes, path, module);
      for (const item of module.imports) {
        if (!item.path || item.isQuiet || module.spec.keepsImports) continue;
        push(index.handed, joined(home, item.scope.path), { item, place: { module, scope: item.scope } });
      }
    }
    // Code that runs only uses what it may. What's open to everyone still counts first.
    for (const handed of index.handed.values())
      handed.sort((a, b) => Number(b.item.isPublic ?? false) - Number(a.item.isPublic ?? false));
    // Types inside of types first, because their members look for them.
    later.sort((a, b) => Number(isType(b.decl)) - Number(isType(a.decl)));
    for (const found of later) {
      const { decl, module } = found;
      const place = { module, scope: decl.scope };
      const on = decl.on && this.typeKey({ type: decl.on, place });
      const whole = this.wholeOf(on ?? `?${decl.on?.path[decl.on.path.length - 1]}`);
      if (decl.isMore) {
        for (const base of decl.bases ?? []) whole.bases.push({ type: base, place });
        continue;
      }
      push(whole.members, decl.name, found);
      if (decl.isAdded || (!on && module.spec.hasAdded)) push(index.added, decl.name, found);
      if (decl.isAdded) continue;
      if (isType(decl) && on) {
        push(index.full, `${on}.${decl.name}`, found);
        this.wholeOf(`${on}.${decl.name}`, found);
      } else push(index.members, decl.name, found);
    }
    index.said.clear();
    return index;
  }
  private wholeOf(key: string, main?: Found): Whole {
    const wholes = this.made?.wholes ?? new Map<string, Whole>();
    let whole = wholes.get(key);
    if (!whole) {
      whole = { key, pieces: [], members: new Map(), bases: [] };
      wholes.set(key, whole);
    }
    if (main && (!whole.main || (!whole.main.decl.fields && main.decl.fields) || !whole.main.decl.id)) {
      whole.main = main;
    }
    if (main?.decl.isPart) whole.pieces.push(main);
    for (const base of main?.decl.bases ?? [])
      whole.bases.push({ type: base, place: { module: main!.module, scope: within(main!.decl) } });
    return whole;
  }
  private keyOf({ decl, module }: Found): string {
    const home = this.homeOf(module);
    if (!decl.on) return joined(home, decl.scope.path, [decl.name]);
    const on = this.typeKey({ type: decl.on, place: { module, scope: decl.scope } });
    return `${on ?? joined(home, decl.scope.path, decl.on.path)}.${decl.name}`;
  }
  isSpace(path: string[]): boolean {
    return this.index.spaces.has(path.join('.'));
  }

  // Files

  /** Files an import leads to. */
  private filesOf(item: Import, module: CommonModule): ProjectPath[] {
    if (item.file !== undefined) {
      const { locate } = module.spec;
      return locate ? locate(item, module.path, this) : this.files.find(item.file, module.path);
    }
    if (!item.path) return [];
    const at = this.lookPath(item.path, { module, scope: item.scope });
    if (at?.k === 'found') return at.found.map((found) => found.module.path);
    if (at?.k !== 'space') return [];
    const homes = this.index.homes.get(at.path) ?? [];
    return homes.length > MOST_IN_SPACE ? [] : homes.map((home) => home.path);
  }
  importsOf(module: CommonModule): { imports: ProjectPath[]; packages: string[] } {
    const imports = new Set<ProjectPath>();
    const packages = new Set<string>();
    for (const item of module.imports) {
      const files = this.filesOf(item, module);
      for (const file of files) if (file !== module.path) imports.add(file);
      const name = files.length === 0 && !item.isQuiet ? module.spec.packageOf?.(item) : undefined;
      if (name && !this.index.spaces.has(name)) packages.add(name);
    }
    return { imports: [...imports], packages: [...packages].sort() };
  }
  /** This file, the ones it brings in, and what those bring in where that counts. */
  private seenBy(module: CommonModule): Set<ProjectPath> {
    const known = this.index.seen.get(module.path);
    if (known) return known;
    const seen = new Set<ProjectPath>([module.path]);
    this.index.seen.set(module.path, seen);
    let next: CommonModule[] = [module];
    while (next.length > 0 && seen.size < 3000) {
      const after: CommonModule[] = [];
      for (const one of next) {
        for (const item of one.imports) {
          if (item.file === undefined || (one !== module && !item.isPublic)) continue;
          for (const path of this.filesOf(item, one)) {
            const other = this.modules.get(path);
            if (!other || seen.has(path)) continue;
            seen.add(path);
            after.push(other);
          }
        }
      }
      next = after;
    }
    return seen;
  }

  // Names

  /** Of all things with one full name, the ones that count from here. */
  private pick(all: Found[] | undefined, place: Place): Value | undefined {
    if (!all) return undefined;
    const { module } = place;
    if (all.length > 1 && all.every((found) => found.decl.isPart)) {
      const main = mainPiece(all);
      return main && { k: 'found', found: [main], sure: true };
    }
    const isAt = (found: Found) => found.module.path === module.path;
    const own = all.filter((found) => isAt(found) && isWritten(found.decl));
    if (own.length > 0) return { k: 'found', found: own, sure: true };
    if (!module.spec.isGlobal) {
      const open = all.filter((found) => !found.decl.isHidden || isAt(found));
      return open.length > 0 ? { k: 'found', found: open, sure: true } : undefined;
    }
    const seen = this.seenBy(module);
    const near = all.filter((found) => seen.has(found.module.path));
    const made = near.filter((found) => isWritten(found.decl));
    if (made.length > 0) return { k: 'found', found: made, sure: true };
    const others = all.filter((found) => isWritten(found.decl) && !found.decl.isHidden);
    if (near.length > 0) {
      // Announced in a header. Where it's written is somewhere in the same program.
      const [only] = others;
      if (others.length === 1 && only) return { k: 'found', found: [only], sure: true };
      const folders = new Set(near.map((found) => folderOf(found.module.path)));
      const beside = others.filter((found) => folders.has(folderOf(found.module.path)));
      const { isTogether } = module.spec;
      const inside = others.filter((found) => isTogether?.(module.path, found.module.path, this));
      if (inside.length === 1) return { k: 'found', found: inside, sure: true };
      if (beside.length === 1) return { k: 'found', found: beside, sure: true };
      if (others.length > 0 && others.length <= MOST_ALIKE) return { k: 'found', found: others, sure: false };
      // Written nowhere in this project, or in too many places. Types that are only named say nothing.
      return OUTSIDE;
    }
    const beside = others.filter((found) => folderOf(found.module.path) === folderOf(module.path));
    if (beside.length === 1) return { k: 'found', found: beside, sure: false };
    return undefined;
  }

  /** From the top of the project: `shop.cart.Cart`. */
  private absolute(path: string[], place: Place): Value | undefined {
    const { index } = this;
    const key = path.join('.');
    const isShared = !place.module.spec.isGlobal;
    if (isShared && index.said.has(key)) return index.said.get(key);
    if (isShared) index.said.set(key, undefined);
    if (++this.depth > 40) {
      this.depth--;
      return undefined;
    }
    try {
      const value = this.lookAbsolute(path, place);
      if (isShared) index.said.set(key, value);
      return value;
    } finally {
      this.depth--;
    }
  }
  private lookAbsolute(path: string[], place: Place): Value | undefined {
    const direct = this.exactly(path.slice(0, -1), path[path.length - 1] ?? '', place);
    if (direct || path.length < 2) return direct;
    const around = this.absolute(path.slice(0, -1), place);
    const name = path[path.length - 1] ?? '';
    // A namespace can be handed on under another name as well.
    if (around?.k === 'space' && around.path !== path.slice(0, -1).join('.'))
      return this.absolute([...around.path.split('.'), name], place);
    return around?.k === 'found' ? this.memberOf(around, name, place) : undefined;
  }
  /** What's called that right in this namespace, type or function, and not in what's around it. */
  private exactly(at: string[], name: string, place: Place): Value | undefined {
    const { index } = this;
    const from = at.join('.');
    const key = from ? `${from}.${name}` : name;
    const found = this.pick(index.full.get(key), place);
    if (found || !name) return found;
    if (index.spaces.has(key)) return { k: 'space', path: key };
    if (from === '' || index.spaces.has(from)) {
      const handed = index.handed.get(from) ?? [];
      const named = handed.find(({ item }) => !item.all && nameOf(item) === name);
      if (named?.item.path) return this.lookPath(named.item.path, named.place);
      for (const { item, place: at } of handed) {
        const inside = item.all && item.path ? this.lookPath([...item.path, name], at) : undefined;
        if (inside && inside.k !== 'outside') return inside;
      }
    }
    return undefined;
  }

  /** What a path written in an import means. */
  private lookPath(path: string[], place: Place): Value | undefined {
    const { spec } = place.module;
    const full = spec.absolute?.(path, place, this);
    if (full) return this.absolute(full, place);
    const near = this.absolute([...this.homeOf(place.module), ...place.scope.path, ...path], place);
    return near ?? this.absolute(path, place);
  }

  /** What a name means in the middle of some code. */
  private look(path: string[], place: Place, isCalled: boolean, isForType = false): Value | undefined {
    const { module, scope } = place;
    const { spec } = module;
    const full = spec.absolute?.(path, place, this);
    if (full) return this.absolute(full, place) ?? OUTSIDE;
    const [first = '', ...rest] = path;
    const home = this.homeOf(module);
    if (spec.hasBareMembers && scope.on && rest.length === 0 && !isForType) {
      // The types around a type share what they have with it.
      for (let i = scope.on.path.length; i > 0; i--) {
        const type = this.typeOf({ type: { path: scope.on.path.slice(0, i) }, place });
        const whole = type && this.index.wholes.get(this.keyOf(type));
        const own = whole && this.memberOfWhole(whole, first, true, 0);
        if (own) return own;
      }
    }
    const go = (from: Value | undefined) =>
      rest.reduce<Value | undefined>((of, name) => of && this.memberOf(of, name, place), from);
    for (let i = scope.path.length; i >= scope.wall; i--) {
      const found = this.exactly([...home, ...scope.path.slice(0, i)], first, place);
      if (found && !(found.k === 'space' && rest.length === 0 && isCalled)) return go(found);
    }
    // Without a wall, names of the namespaces around the file count as well.
    for (let i = scope.wall > 0 || spec.absolute ? 0 : home.length - 1; i > 0; i--) {
      const found = this.exactly(home.slice(0, i), first, place);
      if (found) return go(found);
    }
    const brought = this.brought(path, place);
    if (brought) return brought;
    // A name with something in front of it came from somewhere, only not from this project.
    if (rest.length > 0) {
      const owner = this.brought([first], place) ?? this.uniqueNamed(first, module);
      return owner?.k === 'found'
        ? rest.reduce<Value | undefined>((of, name) => of && this.memberOf(of, name, place), owner)
        : OUTSIDE;
    }
    if (!isCalled || spec.common?.has(first)) return undefined;
    return this.uniqueNamed(first, module);
  }
  /** Through the imports of this file. */
  private brought(path: string[], place: Place): Value | undefined {
    const { module, scope } = place;
    const [first = '', ...rest] = path;
    const counts = (item: Import) =>
      item.scope.path.length >= scope.wall && item.scope.path.every((part, i) => scope.path[i] === part);
    const { implied } = module.spec;
    const items = module.imports.filter((item) => !item.isQuiet && counts(item));
    if (implied) items.push(...implied(module.path, this));
    for (const item of items) {
      if (item.all || nameOf(item) !== first) continue;
      const from = { module, scope: item.scope };
      if (item.path) return this.lookPath([...item.path, ...rest], from) ?? OUTSIDE;
      const found = rest.length > 0 ? this.inFiles(this.filesOf(item, module), rest) : undefined;
      if (found) return found;
      if (rest.length > 0) return OUTSIDE;
    }
    for (const item of items) {
      if (!item.all) continue;
      const found = item.path
        ? this.lookPath([...item.path, ...path], { module, scope: item.scope })
        : module.spec.isGlobal
          ? undefined
          : this.inFiles(this.filesOf(item, module), path);
      if (found && found.k !== 'outside') return found;
    }
    return undefined;
  }
  private inFiles(files: ProjectPath[], path: string[]): Value | undefined {
    for (const file of files) {
      const module = this.modules.get(file);
      if (!module) continue;
      const place = { module, scope: { path: [], wall: 0 } };
      const all = this.index.full.get([...this.homeOf(module), ...path].join('.'));
      const own = all?.filter((found) => found.module.path === module.path && !found.decl.isHidden);
      if (own && own.length > 0) return { k: 'found', found: own, sure: true };
      const [name = '', ...rest] = path;
      const first = rest.length > 0 ? this.inFiles([file], [name]) : undefined;
      if (first)
        return rest.reduce<Value | undefined>((of, part) => of && this.memberOf(of, part, place), first);
      // What it hands on from other files.
      const handed = module.imports.filter((item) => item.isPublic && (item.all || nameOf(item) === name));
      for (const item of handed) {
        const found = this.inFiles(
          this.filesOf(item, module).filter((other) => other !== file),
          path,
        );
        if (found) return found;
      }
    }
    return undefined;
  }
  /** The only one in the whole project. */
  private uniqueNamed(name: string, module: CommonModule): Value | undefined {
    if (name.length < 3) return undefined;
    const all = (this.index.name.get(name) ?? []).filter(
      (found) => found.decl.id && !found.decl.isHidden && found.module.spec.id === module.spec.id,
    );
    return all.length === 1 ? { k: 'found', found: all, sure: false } : undefined;
  }

  // Types

  private typeKey(is: Typed): string | undefined {
    const found = this.typeOf(is);
    return found && this.keyOf(found);
  }
  /** Follows other names for a type to the type itself. */
  private typeOf({ type, place: around }: Typed, depth = 0): Found | undefined {
    const place = type.at ?? around;
    const value = depth < DEEPEST ? this.look(type.path, place, false, true) : undefined;
    if (value?.k !== 'found') return undefined;
    const types = value.found.filter((one) => isType(one.decl));
    const found = types.find((one) => !one.decl.isAlias) ?? types[0];
    // One name for something else on each system says nothing about this one.
    if (!found || (found.decl.isAlias && types.length > 1)) return undefined;
    const { decl, module } = found;
    if (decl.isAlias && decl.gives && !decl.fields) {
      return this.typeOf({ type: decl.gives, place: { module, scope: decl.scope } }, depth + 1) ?? found;
    }
    return found;
  }
  /** `Box<Cart>` is `Cart` as far as anyone can tell. */
  private unwrapped(is: Typed): Typed {
    const { wrappers } = is.place.module.spec;
    let { type } = is;
    while (wrappers?.has(type.path[type.path.length - 1] ?? '') && type.args?.[0]) {
      // Someone's own `Ref` is not the one from the library.
      if (this.typeOf({ type, place: is.place })) break;
      type = type.args[0];
    }
    return type === is.type ? is : { type, place: is.place };
  }
  private aliasOf(is: Typed): Typed {
    const value = this.look(is.type.path, is.type.at ?? is.place, false, true);
    const found = value?.k === 'found' ? value.found[0] : undefined;
    return found?.decl.isAlias && found.decl.gives && !found.decl.fields
      ? { type: found.decl.gives, place: { module: found.module, scope: found.decl.scope } }
      : is;
  }

  private memberOf(of: Value, name: string, place: Place): Value | undefined {
    if (of.k === 'space') return this.absolute([...of.path.split('.'), name], place);
    if (of.k === 'typed') return this.memberIn(of.is, name, of.sure);
    if (of.k !== 'found') return of.k === 'outside' ? OUTSIDE : undefined;
    const [first] = of.found;
    if (!first) return undefined;
    const scope = first.decl.scope;
    if (isType(first.decl)) {
      const key = this.keyOf(first);
      const whole = this.index.wholes.get(key);
      const type = { path: [first.decl.name] };
      const own = whole && this.memberOfWhole(whole, name, of.sure, 0);
      // `State::Open` is a `State`.
      return own ?? { k: 'typed', is: { type, place: { module: first.module, scope } }, sure: of.sure };
    }
    if (!first.decl.gives || (first.decl.kind !== 'value' && !first.decl.isRead)) return undefined;
    const at = { module: first.module, scope: within(first.decl) };
    return this.memberIn({ type: filled(first.decl.gives, first.given), place: at }, name, of.sure);
  }
  /** Undefined when nothing is known, so a guess by name may follow. */
  private memberIn(typed: Typed, name: string, sure: boolean): Value | undefined {
    const is = this.unwrapped(typed);
    const { spec } = is.place.module;
    const found = this.typeOf(is);
    if (found) {
      const whole = this.index.wholes.get(this.keyOf(found));
      const given = givenBy(is.type, is.type.at ?? is.place, found);
      const own = whole && this.memberOfWhole(whole, name, sure, 0, given);
      if (own) return own;
    } else {
      const added = this.index.wholes.get(`?${is.type.path[is.type.path.length - 1]}`)?.members.get(name);
      if (added) return { k: 'found', found: added, sure: added.length === 1 };
    }
    if (spec.same?.has(name)) return { k: 'typed', is: typed, sure };
    if (spec.one?.has(name)) {
      const one = this.oneOf(is);
      return one ? { k: 'typed', is: one, sure } : OUTSIDE;
    }
    // Written for `IEnumerable<Item>`, used on a `List<Item>`.
    const added = spec.hasAdded && !spec.common?.has(name) ? this.index.added.get(name) : undefined;
    if (added?.length === 1) return { k: 'found', found: added, sure: false };
    if (is.type.own !== undefined) return undefined;
    return found && !found.decl.isAlias ? undefined : OUTSIDE;
  }
  private memberOfWhole(
    whole: Whole,
    name: string,
    sure: boolean,
    depth: number,
    given?: Given,
  ): Value | undefined {
    const all = whole.members.get(name) ?? [];
    const made = all.filter((found) => found.decl.id);
    if (made.length > 0)
      return { k: 'found', found: given ? made.map((one) => ({ ...one, given })) : made, sure };
    const [asked] = all;
    if (asked) {
      const place = { module: asked.module, scope: within(asked.decl) };
      const gives = asked.decl.gives && { type: filled(asked.decl.gives, given), place };
      return { k: 'promised', member: `${whole.key}.${name}`, gives };
    }
    const has = (one: Found | undefined) =>
      one?.decl.fields !== undefined && Object.hasOwn(one.decl.fields, name);
    const keeper = has(whole.main) ? whole.main : whole.pieces.find(has);
    const kept = keeper?.decl.fields?.[name];
    const type = kept && filled(kept, given);
    if (type && keeper) {
      const place = { module: keeper.module, scope: within(keeper.decl, true) };
      const is = type.calls ? type : this.aliasOf({ type, place }).type;
      const gives = is.args?.[0] && { type: is.args[0], place };
      if (is.calls) return { k: 'promised', member: `${whole.key}.${name}`, gives };
      return { k: 'typed', is: { type, place }, sure };
    }
    if (depth > DEEPEST) return undefined;
    for (const base of whole.bases) {
      const found = this.typeOf(base);
      const other = found && this.index.wholes.get(this.keyOf(found));
      if (!found || !other || other === whole) continue;
      const passed = givenBy(base.type, base.type.at ?? base.place, found, given);
      const inherited = this.memberOfWhole(other, name, sure, depth + 1, passed);
      if (inherited) return inherited;
    }
    return undefined;
  }
  /** `#1` is the second thing a struct keeps. */
  private nthOf(of: Value, member: string): string {
    if (!member.startsWith('#') || of.k !== 'typed') return member;
    const found = this.typeOf(of.is);
    return Object.keys(found?.decl.fields ?? {})[Number(member.slice(1))] ?? member;
  }
  private oneOf(typed: Typed): Typed | undefined {
    const is = this.unwrapped(this.aliasOf(this.unwrapped(typed)));
    const one = is.type.args?.[is.type.args.length - 1];
    if (one) return { type: one, place: is.place };
    // What `Option<Cart>` hands out is the cart.
    return is.type === typed.type || is.type.path[0] === '[]' ? undefined : is;
  }

  // Expressions

  private value(ex: Ex, place: Place, isCalled: boolean, depth: number): Value | undefined {
    if (depth > 60) return undefined;
    switch (ex.k) {
      case 'name':
        return this.look(ex.path, place, isCalled);
      case 'typed':
        return { k: 'typed', is: { type: ex.type, place }, sure: true };
      case 'member': {
        const of = this.value(ex.of, place, false, depth + 1);
        const found = of && this.memberOf(of, ex.name, place);
        if (found || of?.k === 'outside') return found;
        return isCalled ? this.memberByName(ex.name, place.module) : undefined;
      }
      case 'either':
        return this.known(ex.a, place, depth) ?? this.value(ex.b, place, isCalled, depth + 1);
      case 'each': {
        const of = this.value(ex.of, place, false, depth + 1);
        const is = of && this.typedOf(of);
        const one = is && this.oneOf(is);
        return one ? { k: 'typed', is: one, sure: true } : undefined;
      }
      case 'call': {
        const of = this.value(ex.of, place, true, depth + 1);
        if (!of) return undefined;
        if (of.k === 'promised') return of.gives && { k: 'typed', is: of.gives, sure: true };
        if (of.k !== 'found') return of;
        const fit = this.fitting(of.found, ex.count);
        const [first] = fit;
        if (!first) return undefined;
        const at = { module: first.module, scope: within(first.decl) };
        if (isType(first.decl))
          return { k: 'typed', is: { type: { path: [first.decl.name] }, place: at }, sure: of.sure };
        const { gives } = first.decl;
        return gives && { k: 'typed', is: { type: filled(gives, first.given), place: at }, sure: of.sure };
      }
      default:
        return undefined;
    }
  }
  /** Only when it's certain, and from this project. */
  private known(ex: Ex, place: Place, depth: number): Value | undefined {
    const value = this.value(ex, place, false, depth + 1);
    return value?.k === 'outside' || (value?.k === 'found' && !value.sure) ? undefined : value;
  }
  private typedOf(of: Value): Typed | undefined {
    if (of.k === 'typed') return of.is;
    const [first] = of.k === 'found' ? of.found : [];
    if (!first?.decl.gives || (first.decl.kind !== 'value' && !first.decl.isRead)) return undefined;
    const place = { module: first.module, scope: within(first.decl) };
    return { type: filled(first.decl.gives, first.given), place };
  }
  /** Nothing is known about what it's called on, but only one thing in the project has that name. */
  private memberByName(name: string, module: CommonModule): Value | undefined {
    if (name.length < 3 || module.spec.common?.has(name) || module.spec.same?.has(name)) return undefined;
    if (module.spec.one?.has(name)) return undefined;
    const all = (this.index.members.get(name) ?? []).filter(
      ({ decl, module: other }) =>
        other.spec.id === module.spec.id && (!decl.isHidden || other.path === module.path),
    );
    const made = all.filter((found) => found.decl.id && found.decl.kind === 'method');
    return all.length === 1 && made.length === 1 ? { k: 'found', found: made, sure: false } : undefined;
  }
  /** With several of one name, the ones that take as many things. */
  private fitting(all: Found[], count: number | undefined): Found[] {
    if (all.length < 2 || count === undefined) return all;
    const fit = all.filter(({ decl }) => !decl.takes || (decl.takes[0] <= count && count <= decl.takes[1]));
    return fit.length > 0 ? fit : all;
  }

  // Wires

  links(path: ProjectPath): FileLinks {
    const links: FileLinks = { wires: [], through: [], gives: [] };
    const module = this.modules.get(path);
    if (!module) return links;
    for (const { from, ex, kind, scope, site } of module.uses) {
      const place = { module, scope };
      const [target, count] = ex.k === 'call' ? [ex.of, ex.count] : [ex, undefined];
      const value = this.value(target, place, kind === 'calls', 0);
      if (value?.k === 'promised') {
        if (kind === 'calls') links.through.push({ from, member: value.member, kind, site });
        continue;
      }
      if (value?.k === 'typed' && kind === 'calls' && target.k === 'name') {
        // `Shade::Dark(2)` and `Cart::default()`, which nobody wrote, make one.
        const { id } = this.typeOf(value.is)?.decl ?? {};
        if (id && id !== from) links.wires.push({ from, to: id, kind: 'creates', site, sure: value.sure });
        continue;
      }
      if (value?.k !== 'found') continue;
      if (kind === 'uses' && !value.sure) continue;
      let { found: all } = value;
      // In C, a struct and a function can have the same name.
      if (kind === 'calls' && all.some((one) => !isType(one.decl)))
        all = all.filter((one) => !isType(one.decl));
      const fit = this.fitting(all, count).filter((found) => found.decl.id);
      if (fit.length === 0 || fit.length > MOST_ALIKE) continue;
      for (const { decl } of fit) {
        const type = isType(decl);
        if (!decl.id || (kind === 'extends' && !type) || (kind === 'uses' && type)) continue;
        if (type && decl.id === from) continue;
        const isShown = decl.kind === 'component' && kind !== 'extends';
        const isHeld = kind === 'calls' && decl.kind === 'value';
        const said = isShown ? 'renders' : type && kind === 'calls' ? 'creates' : isHeld ? 'uses' : kind;
        links.wires.push({ from, to: decl.id, kind: said, site, sure: value.sure && fit.length === 1 });
      }
    }
    this.keeps(module, links);
    for (const { of, member, by, scope } of module.fills) {
      const place = { module, scope };
      const to = this.value(by, place, true, 0);
      const on = to && this.value(of, place, false, 0);
      const filled = on && this.memberOf(on, this.nthOf(on, member), place);
      if (to?.k !== 'found' || filled?.k !== 'promised') continue;
      for (const { decl } of to.found) if (decl.id) links.gives.push({ member: filled.member, box: decl.id });
    }
    return links;
  }
  /** Which methods in this file make real what an interface asks for. */
  private keeps(module: CommonModule, links: FileLinks) {
    const promises = new Map<string, Map<string, string>>();
    for (const decl of module.decls) {
      if (!decl.id || !decl.on || decl.isAdded || decl.kind !== 'method') continue;
      const key = this.typeKey({ type: decl.on, place: { module, scope: decl.scope } });
      const whole = this.index.wholes.get(key ?? `?${decl.on.path[decl.on.path.length - 1]}`);
      if (!whole) continue;
      let asked = promises.get(whole.key);
      if (!asked) {
        asked = new Map();
        this.askedOf(whole, asked, new Set([whole]));
        promises.set(whole.key, asked);
      }
      const member = asked.get(decl.name);
      if (member) links.gives.push({ member, box: decl.id });
    }
  }
  private askedOf(whole: Whole, asked: Map<string, string>, seen: Set<Whole>) {
    for (const base of whole.bases) {
      const found = this.typeOf(base);
      const other = found && this.index.wholes.get(this.keyOf(found));
      if (!other || seen.has(other)) continue;
      seen.add(other);
      for (const [name, all] of other.members) {
        if (all.every((one) => !one.decl.id && !isType(one.decl))) asked.set(name, `${other.key}.${name}`);
      }
      this.askedOf(other, asked, seen);
    }
  }
}

const nameOf = (item: Import) => item.as ?? item.path?.[item.path.length - 1];
