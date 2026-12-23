/**
 * Follows names across the files of languages that are described in a `Spec`. The order: the function,
 * its file, what the file brings in, the same namespace or folder, and the whole project when there's
 * only one by that name, which is `likely`. Among several there's no guess and no wire.
 */
import type { ProjectPath, SymbolKind } from '../../../shared';
import { folderOf } from '../../../shared';
import type { FileLinks } from '../links';
import { FileFinder } from './files';
import type { CommonModule } from './read';
import { ANYTHING, type Decl, type Ex, type Import, type Scope, type Ty } from './spec';

/** From where a name is looked up. */
export interface Place {
  module: CommonModule;
  scope: Scope;
}
interface Found {
  decl: Decl;
  module: CommonModule;
}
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

export class CommonProject {
  readonly modules = new Map<ProjectPath, CommonModule>();
  readonly configs = new Map<ProjectPath, string>();
  readonly files = new FileFinder(this.modules);
  /** For what a language works out about the whole project, like where its crates are. */
  readonly notes = new Map<string, unknown>();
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
    if (before?.shape !== module.shape) {
      this.made = undefined;
      this.notes.clear();
    }
  }
  remove(path: ProjectPath) {
    if (!this.modules.delete(path)) return;
    this.made = undefined;
    this.notes.clear();
    this.files.forget();
  }
  setConfigs(configs: Map<ProjectPath, string>) {
    this.configs.clear();
    for (const [path, text] of configs) this.configs.set(path, text);
    this.made = undefined;
    this.notes.clear();
    this.files.forget();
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
      push(index.homes, home.join('.'), module);
      space(home);
      for (const decl of module.decls) {
        const found = { decl, module };
        space([...home, ...decl.scope.path]);
        if (decl.on) later.push(found);
        else {
          push(index.full, joined(home, decl.scope.path, [decl.name]), found);
          push(index.name, decl.name, found);
          if (isType(decl)) this.wholeOf(joined(home, decl.scope.path, [decl.name]), found);
        }
      }
      for (const item of module.imports) {
        if (!item.path || item.isQuiet) continue;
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
      whole = { key, members: new Map(), bases: [] };
      wholes.set(key, whole);
    }
    if (main && (!whole.main || (!whole.main.decl.fields && main.decl.fields) || !whole.main.decl.id)) {
      whole.main = main;
    }
    for (const base of main?.decl.bases ?? [])
      whole.bases.push({ type: base, place: { module: main!.module, scope: main!.decl.scope } });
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
  /** What there is with this full name. */
  kindsOf(path: string[]): SymbolKind[] {
    return (this.index.full.get(path.join('.')) ?? []).map(({ decl }) => decl.kind);
  }
  /** Some type here has something with this name. */
  isMember(name: string): boolean {
    return this.index.members.has(name);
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
    return (this.index.homes.get(at.path) ?? []).map((home) => home.path);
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
    const isAt = (found: Found) => found.module.path === module.path;
    const own = all.filter((found) => isAt(found) && isWritten(found.decl));
    if (own.length > 0) return { k: 'found', found: own, sure: true };
    if (!module.spec.isGlobal) {
      const open = all.filter((found) => !found.decl.isHidden || isAt(found));
      // Of several, the ones in files that this one runs or includes.
      const seen = open.length > 1 ? this.seenBy(module) : undefined;
      const brought = open.filter((found) => seen?.has(found.module.path));
      if (brought.length > 0) return { k: 'found', found: brought, sure: true };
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
      // With several of one name it depends on who asks.
      const isOne = path.every(
        (_, at) => (index.full.get(path.slice(0, at + 1).join('.'))?.length ?? 0) < 2,
      );
      if (isShared && isOne) index.said.set(key, value);
      else if (isShared) index.said.delete(key);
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
  private look(path: string[], place: Place, isCalled: boolean): Value | undefined {
    const { module, scope } = place;
    const { spec } = module;
    const full = spec.absolute?.(path, place, this);
    if (full) return this.absolute(full, place) ?? OUTSIDE;
    const [first = '', ...rest] = path;
    const home = this.homeOf(module);
    if (spec.hasBareMembers && scope.on && rest.length === 0) {
      const own = this.memberIn({ type: scope.on, place }, first, true);
      if (own) return own;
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
    const items = module.imports.filter((item) => !item.isQuiet && counts(item));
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
  private typeOf({ type, place }: Typed, depth = 0): Found | undefined {
    const value = depth < DEEPEST ? this.look(type.path, place, false) : undefined;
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
    const value = this.look(is.type.path, is.place, false);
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
      const type = { path: pathTo(first.decl) };
      const own = whole && this.memberOfWhole(whole, name, of.sure, 0);
      // `State::Open` is a `State`.
      return own ?? { k: 'typed', is: { type, place: { module: first.module, scope } }, sure: of.sure };
    }
    if (first.decl.kind !== 'value' || !first.decl.gives) return undefined;
    return this.memberIn({ type: first.decl.gives, place: { module: first.module, scope } }, name, of.sure);
  }
  /** Undefined when nothing is known, so a guess by name may follow. */
  private memberIn(typed: Typed, name: string, sure: boolean): Value | undefined {
    if (typed.type.path[0] === ANYTHING) return undefined;
    const is = this.unwrapped(typed);
    const { spec } = is.place.module;
    const found = this.typeOf(is);
    if (found) {
      const whole = this.index.wholes.get(this.keyOf(found));
      const own = whole && this.memberOfWhole(whole, name, sure, 0);
      if (own) return own;
    } else {
      const added = this.index.wholes.get(`?${is.type.path[is.type.path.length - 1]}`)?.members.get(name);
      if (added) return { k: 'found', found: added, sure: added.length === 1 };
    }
    if (spec.same?.has(name)) return { k: 'typed', is: typed, sure };
    if (spec.one?.has(name)) {
      const one = this.oneOf(is) ?? (this.isModel(is) ? is : undefined);
      return one ? { k: 'typed', is: one, sure } : OUTSIDE;
    }
    if (!found || found.decl.isAlias) return OUTSIDE;
    return spec.makers && !name.startsWith('@') && this.isFromOutside(found) ? OUTSIDE : undefined;
  }
  /** It's made on top of something from a library, which can do more than anyone here can tell. */
  private isFromOutside(found: Found, depth = 0): boolean {
    const whole = this.index.wholes.get(this.keyOf(found));
    return (whole?.bases ?? []).some((base) => {
      const other = this.typeOf(base);
      return !other || (depth < DEEPEST && other !== found && this.isFromOutside(other, depth + 1));
    });
  }
  private memberOfWhole(whole: Whole, name: string, sure: boolean, depth: number): Value | undefined {
    const all = whole.members.get(name) ?? [];
    const made = all.filter((found) => found.decl.id);
    if (made.length > 0) return { k: 'found', found: made, sure };
    const [asked] = all;
    if (asked) {
      const place = { module: asked.module, scope: asked.decl.scope };
      const gives = asked.decl.gives && { type: asked.decl.gives, place };
      return { k: 'promised', member: `${whole.key}.${name}`, gives };
    }
    const fields = whole.main?.decl.fields;
    // `toString` is something every object here has.
    const type = fields && Object.hasOwn(fields, name) ? fields[name] : undefined;
    if (type && whole.main) {
      const place = { module: whole.main.module, scope: whole.main.decl.scope };
      const is = type.calls ? type : this.aliasOf({ type, place }).type;
      const gives = is.args?.[0] && { type: is.args[0], place };
      if (is.calls) return { k: 'promised', member: `${whole.key}.${name}`, gives };
      return { k: 'typed', is: { type, place }, sure };
    }
    if (depth > DEEPEST) return undefined;
    for (const base of whole.bases) {
      const found = this.typeOf(base);
      const other = found && this.index.wholes.get(this.keyOf(found));
      const inherited = other && other !== whole && this.memberOfWhole(other, name, sure, depth + 1);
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
  /** `Cart.where(...)` is still a `Cart` as far as its methods go. */
  private isModel(is: Typed): boolean {
    return is.place.module.spec.makers !== undefined && !is.type.args && this.typeOf(is) !== undefined;
  }
  private oneOf(typed: Typed): Typed | undefined {
    const is = this.unwrapped(this.aliasOf(this.unwrapped(typed)));
    const one = is.type.args?.[is.type.args.length - 1];
    return one && { type: one, place: is.place };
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
      case 'each': {
        const of = this.value(ex.of, place, false, depth + 1);
        const is = of && this.typedOf(of);
        const one = is && (this.oneOf(is) ?? (this.isModel(is) ? is : undefined));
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
        const at = { module: first.module, scope: first.decl.scope };
        if (isType(first.decl))
          return { k: 'typed', is: { type: { path: pathTo(first.decl) }, place: at }, sure: of.sure };
        const { gives } = first.decl;
        return gives && { k: 'typed', is: { type: gives, place: at }, sure: of.sure };
      }
      default:
        return undefined;
    }
  }
  private typedOf(of: Value): Typed | undefined {
    if (of.k === 'typed') return of.is;
    const [first] = of.k === 'found' ? of.found : [];
    if (!first?.decl.gives || first.decl.kind !== 'value') return undefined;
    return { type: first.decl.gives, place: { module: first.module, scope: first.decl.scope } };
  }
  /** Nothing is known about what it's called on, but only one thing in the project has that name. */
  private memberByName(name: string, module: CommonModule): Value | undefined {
    if (name.length < 3 || module.spec.common?.has(name) || module.spec.same?.has(name)) return undefined;
    if (module.spec.one?.has(name)) return undefined;
    const all = (this.index.members.get(name) ?? []).filter((one) => one.module.spec.id === module.spec.id);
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
      if (value?.k === 'typed' && kind === 'calls' && target.k === 'name' && !module.spec.makers) {
        // `Shade::Dark(2)` and `Cart::default()`, which nobody wrote, make one.
        const { id } = this.typeOf(value.is)?.decl ?? {};
        if (id && id !== from) links.wires.push({ from, to: id, kind: 'creates', site, sure: value.sure });
        continue;
      }
      const { makers } = module.spec;
      if (value?.k === 'typed' && kind === 'calls' && makers && target.k === 'member') {
        const of = target.of.k === 'name' ? this.value(target.of, place, false, 0) : undefined;
        const [type, ...more] = of?.k === 'found' ? of.found : [];
        const id = type && isType(type.decl) && more.length === 0 ? type.decl.id : undefined;
        const said = makers.has(target.name) ? 'creates' : 'uses';
        const sure = of?.k === 'found' && of.sure;
        if (id && id !== from) links.wires.push({ from, to: id, kind: said, site, sure });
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
      if (!decl.id || !decl.on || decl.kind !== 'method') continue;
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

/** Where a type is found from the scope it's written in: `Cart.Line` for a type inside of another. */
const pathTo = (decl: Decl) => [...(decl.on?.path ?? []), decl.name];
const nameOf = (item: Import) => item.as ?? item.path?.[item.path.length - 1];
