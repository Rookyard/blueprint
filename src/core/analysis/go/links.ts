/** Follows Go names across files and packages, by the types that Go code writes down anyway. */
import type { ProjectPath, SymbolId } from '../../../shared';
import { baseName, folderOf } from '../../../shared';
import type { FileLinks } from '../links';
import type { Ex, GoFunc, GoModule, GoType, GoValue, Ty } from './read';
import { EVERYWHERE } from './systems';

/** A type together with the file it was written in, where its names mean something. */
interface Typed {
  type: Ty;
  file: ProjectPath;
}
type Value =
  /** Any of these: `open` for Windows and `open` for Linux are both right. */
  | { k: 'function'; found: Array<{ fn: GoFunc; file: ProjectPath }>; args?: Typed[] }
  | { k: 'type'; type: GoType; file: ProjectPath; args?: Ty[] }
  | { k: 'box'; id: SymbolId; of?: Typed }
  | { k: 'package'; key: string }
  /** A method that only an interface describes. */
  | { k: 'described'; member: string; gives: Typed[] }
  | { k: 'value'; of: Typed }
  | { k: 'several'; of: Typed[] }
  /** From another package or from Go itself, so certainly not a box. */
  | { k: 'elsewhere' };

interface Package {
  key: string;
  folder: string;
  name: string;
  files: GoModule[];
  index?: {
    types: Map<string, Array<{ type: GoType; file: ProjectPath }>>;
    funcs: Map<string, Array<{ fn: GoFunc; file: ProjectPath }>>;
    values: Map<string, Array<{ value: GoValue; file: ProjectPath }>>;
    /** By type, then by name. */
    methods: Map<string, Map<string, Array<{ fn: GoFunc; file: ProjectPath }>>>;
  };
}
interface Described {
  id: SymbolId;
  /** Names, with how many things go in and come out. */
  methods: Map<string, string>;
}

const DEEPEST = 14;
/** Calls behind each other: `builder.A().B().C()` can go on for long. */
const LONGEST_CHAIN = 400;
const isTest = (path: ProjectPath) => path.endsWith('_test.go');
const shapeOf = (fn: { takes: Ty[]; gives: Ty[] }) => `${fn.takes.length}:${fn.gives.length}`;

export class GoProject {
  readonly modules = new Map<ProjectPath, GoModule>();
  private packages = new Map<string, Package>();
  /** `example.com/shop` and the folder its go.mod is in, the longest name first. */
  private roots: Array<{ name: string; folder: string }> = [];
  private folders = new Map<string, Package | undefined>();
  private described: Map<string, Described[]> | undefined;
  /** What was worked out already, for the file being looked at. */
  private said = new Map<Ex, Value | undefined>();

  set(module: GoModule) {
    this.remove(module.path);
    this.modules.set(module.path, module);
    const key = `${folderOf(module.path)}\u0000${module.package}`;
    let home = this.packages.get(key);
    if (!home) {
      home = { key, folder: folderOf(module.path), name: module.package, files: [] };
      this.packages.set(key, home);
    }
    home.files.push(module);
    home.files.sort((a, b) => (a.path < b.path ? -1 : 1));
    home.index = undefined;
  }
  remove(path: ProjectPath) {
    const module = this.modules.get(path);
    this.described = undefined;
    this.folders.clear();
    if (!module) return;
    this.modules.delete(path);
    const key = `${folderOf(path)}\u0000${module.package}`;
    const home = this.packages.get(key);
    if (!home) return;
    home.files = home.files.filter((file) => file.path !== path);
    home.index = undefined;
    if (home.files.length === 0) this.packages.delete(key);
  }
  /** Takes the text of every go.mod. */
  setRoots(configs: Map<ProjectPath, string>) {
    this.roots = [];
    this.folders.clear();
    for (const [path, text] of configs) {
      const name = /^\s*module\s+"?([^\s"]+)/m.exec(text)?.[1];
      if (name && baseName(path) === 'go.mod') this.roots.push({ name, folder: folderOf(path) });
    }
    this.roots.sort((a, b) => b.name.length - a.name.length);
  }

  // Packages

  private homeOf(file: ProjectPath): Package | undefined {
    const module = this.modules.get(file);
    return module && this.packages.get(`${folderOf(file)}\u0000${module.package}`);
  }
  /** `example.com/shop/tea` to the folder with that code. */
  private packageAt(path: string): Package | undefined {
    if (this.folders.has(path)) return this.folders.get(path);
    const found = this.lookPackage(path);
    this.folders.set(path, found);
    return found;
  }
  private lookPackage(path: string): Package | undefined {
    const inFolder = (folder: string) => {
      const all = [...this.packages.values()].filter(
        (p) => p.folder === folder && p.files.some((f) => !isTest(f.path)),
      );
      // `package main` for a tool next to the real one is common.
      return all.length > 1
        ? (all.find((p) => p.name !== 'main' && !p.name.endsWith('_test')) ?? all[0])
        : all[0];
    };
    for (const { name, folder } of this.roots) {
      if (path !== name && !path.startsWith(`${name}/`)) continue;
      const found = inFolder([folder, path.slice(name.length + 1)].filter(Boolean).join('/'));
      if (found) return found;
    }
    // Without a go.mod, the folders are the names.
    return this.roots.length === 0 ? (inFolder(path) ?? inFolder(`src/${path}`)) : undefined;
  }
  private imported(file: ProjectPath, name: string): Value | undefined {
    const module = this.modules.get(file);
    for (const item of module?.imports ?? []) {
      if (item.name === '_' || item.name === '.') continue;
      const home = item.name === undefined || item.name === name ? this.packageAt(item.path) : undefined;
      if (item.name !== undefined) {
        if (item.name !== name) continue;
      } else if (home ? home.name !== name : !namesFor(item.path).includes(name)) continue;
      return home ? { k: 'package', key: home.key } : { k: 'elsewhere' };
    }
    return undefined;
  }

  importsOf(module: GoModule): { imports: ProjectPath[]; packages: string[] } {
    const imports = new Set<ProjectPath>();
    const packages = new Set<string>();
    for (const item of module.imports) {
      const home = this.packageAt(item.path);
      if (!home) {
        packages.add(item.path);
        continue;
      }
      // Only the files with something in them that is really used.
      const name = item.name ?? home.name;
      const index = this.indexOf(home);
      let any = false;
      for (const { ex } of module.uses) {
        if (ex.k !== 'select' || ex.of.k !== 'name' || ex.of.name !== name) continue;
        const makers = [
          ...(index.types.get(ex.name) ?? []),
          ...(index.funcs.get(ex.name) ?? []),
          ...(index.values.get(ex.name) ?? []),
        ];
        for (const maker of makers) {
          imports.add(maker.file);
          any = true;
        }
      }
      if (any) continue;
      const files = home.files.filter((file) => !isTest(file.path));
      const main = files.find((file) => baseName(file.path) === `${home.name}.go`) ?? files[0];
      if (main) imports.add(main.path);
    }
    imports.delete(module.path);
    return { imports: [...imports], packages: [...packages] };
  }

  private indexOf(home: Package): NonNullable<Package['index']> {
    if (home.index) return home.index;
    const index: NonNullable<Package['index']> = {
      types: new Map(),
      funcs: new Map(),
      values: new Map(),
      methods: new Map(),
    };
    const add = <T>(map: Map<string, T[]>, name: string, item: T) => {
      const list = map.get(name);
      if (list) list.push(item);
      else map.set(name, [item]);
    };
    for (const { path: file, types, funcs, values } of home.files) {
      for (const type of types) add(index.types, type.name, { type, file });
      for (const value of values) add(index.values, value.name, { value, file });
      for (const fn of funcs) {
        if (fn.on === undefined) {
          add(index.funcs, fn.name, { fn, file });
          continue;
        }
        let own = index.methods.get(fn.on);
        if (!own) {
          own = new Map();
          index.methods.set(fn.on, own);
        }
        add(own, fn.name, { fn, file });
      }
    }
    home.index = index;
    return index;
  }

  /** In the same file, else those for the same computers and outside of tests, else all. */
  private closest<T extends { file: ProjectPath }>(found: T[], from: ProjectPath): T[] {
    if (found.length < 2) return found;
    const own = found.filter((one) => one.file === from);
    if (own.length > 0) return own.slice(0, 1);
    const systems = this.modules.get(from)?.systems || EVERYWHERE;
    let left = found;
    for (const isRight of [
      (one: T) => !isTest(one.file),
      (one: T) => ((this.modules.get(one.file)?.systems ?? 0) & systems) !== 0,
    ]) {
      const some = left.filter(isRight);
      if (some.length > 0) left = some;
    }
    return left;
  }

  /** Can these two files be part of the same program? */
  private meet(one: ProjectPath, other: ProjectPath): boolean {
    const a = this.modules.get(one)?.systems ?? 0;
    const b = this.modules.get(other)?.systems ?? 0;
    return a === b || (a & b) !== 0;
  }

  // Values

  /** Something at the top of a package. */
  private declared(home: Package, name: string, from: ProjectPath, chain: number): Value | undefined {
    const index = this.indexOf(home);
    const funcs = index.funcs.get(name);
    if (funcs) return { k: 'function', found: this.closest(funcs, from) };
    const type = this.closest(index.types.get(name) ?? [], from)[0];
    if (type) return { k: 'type', type: type.type, file: type.file };
    const [known] = this.closest(index.values.get(name) ?? [], from);
    if (!known) return undefined;
    const { value, file } = known;
    const of = value.type
      ? { type: value.type, file }
      : value.value
        ? this.typeOf(this.evaluate(value.value, file, chain + 1))
        : undefined;
    if (value.id) return { k: 'box', id: value.id, of };
    return of ? { k: 'value', of } : { k: 'elsewhere' };
  }
  private name(name: string, file: ProjectPath, chain: number): Value | undefined {
    const home = this.homeOf(file);
    const own = home && this.declared(home, name, file, chain);
    if (own) return own;
    const taken = this.imported(file, name);
    if (taken) return taken;
    for (const item of this.modules.get(file)?.imports ?? []) {
      if (item.name !== '.') continue;
      const open = this.packageAt(item.path);
      const found = open && this.declared(open, name, file, chain);
      if (found) return found;
    }
    return { k: 'elsewhere' };
  }

  private evaluate(ex: Ex, file: ProjectPath, chain = 0): Value | undefined {
    if (this.said.has(ex)) return this.said.get(ex);
    if (chain > LONGEST_CHAIN) return undefined;
    // Until it's known, nothing: a value can't be explained by itself.
    this.said.set(ex, undefined);
    const value = this.work(ex, file, chain);
    this.said.set(ex, value);
    return value;
  }
  private work(ex: Ex, file: ProjectPath, chain: number): Value | undefined {
    switch (ex.k) {
      case 'name':
        return this.name(ex.name, file, chain);
      case 'typed':
        return { k: 'value', of: { type: ex.type, file } };
      case 'select':
        return this.member(this.evaluate(ex.of, file, chain + 1), ex.name, file, chain + 1);
      case 'call': {
        if (ex.of.k === 'name' && ex.of.name === 'append' && ex.args[0]) {
          const own = this.evaluate(ex.of, file, chain + 1);
          if (own?.k === 'elsewhere') return this.evaluate(ex.args[0], file, chain + 1);
        }
        const called = this.evaluate(ex.of, file, chain + 1);
        if (called?.k === 'type') return { k: 'value', of: { type: asNamed(called), file: called.file } };
        if (called?.k === 'elsewhere') return called;
        const results = this.results(called, ex.args, file, chain + 1);
        if (!results) return undefined;
        const [only] = results;
        return results.length === 1 && only ? { k: 'value', of: only } : { k: 'several', of: results };
      }
      case 'part': {
        const of = this.evaluate(ex.of, file, chain + 1);
        if (of?.k === 'several') {
          const one = of.of[ex.at];
          return one && { k: 'value', of: one };
        }
        // `tea, ok := teas[id]`
        return ex.at === 0 ? of : undefined;
      }
      case 'index': {
        const of = this.evaluate(ex.of, file, chain + 1);
        if (of?.k === 'function' || of?.k === 'type' || of?.k === 'elsewhere') return of;
        const inside = this.under(this.typeOf(of), 0);
        if (inside?.type.k !== 'list' && inside?.type.k !== 'map') return undefined;
        return { k: 'value', of: { type: inside.type.of, file: inside.file } };
      }
      case 'each': {
        const inside = this.under(this.typeOf(this.evaluate(ex.of, file, chain + 1)), 0);
        if (!inside) return undefined;
        const { type } = inside;
        if (type.k === 'map') {
          return { k: 'value', of: { type: ex.at === 0 ? type.key : type.of, file: inside.file } };
        }
        // A channel hands out its values first, a slice its places.
        if (type.k === 'list' && ex.at === 1) return { k: 'value', of: { type: type.of, file: inside.file } };
        // `for tea := range shelf.All()`: what a function hands to `yield`.
        const yields =
          type.k === 'func' && type.takes[0]?.k === 'func' ? type.takes[0].takes[ex.at] : undefined;
        return yields && { k: 'value', of: { type: yields, file: inside.file } };
      }
      default:
        return undefined;
    }
  }
  private typeOf(value: Value | undefined): Typed | undefined {
    if (value?.k === 'value' || value?.k === 'box') return value.of;
    if (value?.k === 'function') {
      const [one] = value.found;
      return one && { type: { k: 'func', takes: one.fn.takes, gives: one.fn.gives }, file: one.file };
    }
    return undefined;
  }
  private results(
    called: Value | undefined,
    args: Ex[],
    file: ProjectPath,
    chain: number,
  ): Typed[] | undefined {
    if (called?.k === 'function') {
      const [one] = called.found;
      if (!one) return undefined;
      const { fn } = one;
      if (fn.params.length === 0) return fn.gives.map((type) => ({ type, file: one.file }));
      // `First(teas)` gives a Tea, because the list says so.
      const known = new Map<string, Typed>();
      for (const [index, takes] of fn.takes.entries()) {
        const arg = args[index];
        const given = arg && this.typeOf(this.evaluate(arg, file, chain + 1));
        if (given) this.match(takes, given, known, 0);
      }
      return fn.gives.map((type) => {
        if (type.k === 'param') return known.get(type.name) ?? { type, file: one.file };
        if (type.k === 'list' && type.of.k === 'param') {
          const of = known.get(type.of.name);
          if (of) return { type: { k: 'list', of: of.type }, file: of.file };
        }
        return { type, file: one.file };
      });
    }
    if (called?.k === 'described') return called.gives;
    const type = this.under(this.typeOf(called), 0);
    return type?.type.k === 'func'
      ? type.type.gives.map((give) => ({ type: give, file: type.file }))
      : undefined;
  }
  private match(takes: Ty, given: Typed, known: Map<string, Typed>, depth: number) {
    if (takes.k === 'param') {
      if (!known.has(takes.name)) known.set(takes.name, given);
    } else if (takes.k === 'list' || takes.k === 'map') {
      const inside = this.under(given, depth);
      if (inside?.type.k !== takes.k) return;
      this.match(takes.of, { type: inside.type.of, file: inside.file }, known, depth + 1);
    } else if (takes.k === 'named' && given.type.k === 'named' && takes.args && given.type.args) {
      for (const [index, arg] of takes.args.entries()) {
        const other = given.type.args[index];
        if (other) this.match(arg, { type: other, file: given.file }, known, depth + 1);
      }
    }
  }

  // Types

  /** The declaration behind a type's name. */
  private declarationOf(input: Typed, depth: number): Extract<Value, { k: 'type' }> | undefined {
    let { type, file } = input;
    for (let i = depth; i <= DEEPEST; i++) {
      if (type.k === 'param') {
        if (!type.limit) return undefined;
        type = type.limit;
        continue;
      }
      if (type.k !== 'named') return undefined;
      file = type.file ?? file;
      const args = type.args?.map((arg) => pinned(arg, file));
      const home = type.pkg === undefined ? undefined : this.imported(file, type.pkg);
      const at =
        type.pkg === undefined
          ? this.homeOf(file)
          : home?.k === 'package'
            ? this.packages.get(home.key)
            : undefined;
      const found = at && this.indexOf(at).types.get(type.name);
      const one = found && this.closest(found, file)[0];
      if (!one) {
        const open = type.pkg === undefined ? this.name(type.name, file, i + 1) : undefined;
        return open?.k === 'type' ? { ...open, args } : undefined;
      }
      if (!one.type.isAlias) return { k: 'type', type: one.type, file: one.file, args };
      ({ type } = one.type);
      ({ file } = one);
    }
    return undefined;
  }
  /** What a named type is made of. */
  private under(input: Typed | undefined, depth: number): Typed | undefined {
    if (!input || depth > DEEPEST) return undefined;
    if (input.type.k === 'param') {
      return input.type.limit && this.under({ type: input.type.limit, file: input.file }, depth + 1);
    }
    if (input.type.k !== 'named') return input;
    const made = this.declarationOf(input, depth);
    if (!made) return undefined;
    return this.under(
      { type: this.filled(made.type.type, made.type.params, made.args), file: made.file },
      depth + 1,
    );
  }
  /** Puts what was given in place of `T`. */
  private filled(type: Ty, params: string[], args: Ty[] | undefined): Ty {
    if (!args || args.length === 0 || params.length === 0) return type;
    const fill = (at: Ty): Ty => {
      switch (at.k) {
        case 'param': {
          const given = args[params.indexOf(at.name)];
          return given && (given.k !== 'param' || !at.limit) ? given : at;
        }
        case 'named':
          return at.args ? { ...at, args: at.args.map(fill) } : at;
        case 'list':
          return { k: 'list', of: fill(at.of) };
        case 'map':
          return { k: 'map', key: fill(at.key), of: fill(at.of) };
        case 'func':
          return { k: 'func', takes: at.takes.map(fill), gives: at.gives.map(fill) };
        case 'struct':
          return { k: 'struct', fields: at.fields.map((f) => ({ ...f, type: fill(f.type) })) };
        default:
          return at;
      }
    };
    return fill(type);
  }

  private member(of: Value | undefined, name: string, from: ProjectPath, chain: number): Value | undefined {
    if (!of) return undefined;
    if (of.k === 'elsewhere') return of;
    if (of.k === 'package') {
      const home = this.packages.get(of.key);
      return home && this.declared(home, name, from, chain);
    }
    const type = of.k === 'type' ? { type: asNamed(of), file: of.file } : this.typeOf(of);
    return type && this.inType(type, name, 0);
  }
  /** A field or a method, the closest one first, as Go does it. */
  private inType(type: Typed, name: string, depth: number): Value | undefined {
    let level = [type];
    const seen = new Set<GoType>();
    let isOpen = false;
    for (let i = depth; i <= DEEPEST && level.length > 0; i++) {
      const next: Typed[] = [];
      for (const at of level) {
        const made = this.declarationOf(at, i);
        if (!made && (at.type.k === 'named' || at.type.k === 'param')) isOpen = true;
        if (made) {
          if (seen.has(made.type)) continue;
          seen.add(made.type);
          const home = this.homeOf(made.file);
          const methods = home && this.indexOf(home).methods.get(made.type.name)?.get(name);
          // A field on Linux can be a method on Windows.
          const right =
            methods && this.closest(methods, made.file).filter((m) => this.meet(m.file, made.file));
          if (right && right.length > 0) {
            const found = right.map(({ fn, file }) => ({
              file,
              fn: made.args
                ? { ...fn, gives: fn.gives.map((give) => this.filled(give, fn.onParams, made.args)) }
                : fn,
            }));
            // What stands in for `T` was written where the value is, not where the method is.
            return { k: 'function', found };
          }
        }
        const inside = this.under(at, i + 1);
        if (inside?.type.k === 'struct') {
          for (const field of inside.type.fields) {
            if (field.name === name) return { k: 'value', of: { type: field.type, file: inside.file } };
            if (field.embedded) next.push({ type: field.type, file: inside.file });
          }
        } else if (inside?.type.k === 'interface') {
          const { methods, embeds } = inside.type;
          const own = Object.hasOwn(methods, name) ? methods[name] : undefined;
          if (own && made) {
            const gives = own.gives.map((give) => ({ type: give, file: inside.file }));
            return { k: 'described', member: `${made.type.id}.${name}`, gives };
          }
          for (const embed of embeds) next.push({ type: embed, file: inside.file });
        }
      }
      level = next;
    }
    return isOpen ? { k: 'elsewhere' } : undefined;
  }

  // Interfaces, which Go types satisfy without saying so

  private allMethods(type: Typed, depth = 0): Map<string, string> | undefined {
    const inside = this.under(type, depth);
    if (inside?.type.k !== 'interface' || depth > DEEPEST) return undefined;
    const found = new Map(Object.entries(inside.type.methods).map(([name, fn]) => [name, shapeOf(fn)]));
    for (const embed of inside.type.embeds) {
      const more = this.allMethods({ type: embed, file: inside.file }, depth + 1);
      if (!more) return undefined;
      for (const [name, shape] of more) found.set(name, shape);
    }
    return found;
  }
  /** Every interface of the project, by one of its methods. */
  private interfaces(): Map<string, Described[]> {
    if (this.described) return this.described;
    this.described = new Map();
    for (const { path: file, types } of this.modules.values()) {
      if (isTest(file)) continue;
      for (const type of types) {
        if (type.type.k !== 'interface') continue;
        const methods = this.allMethods({ type: type.type, file });
        const [first] = methods?.keys() ?? [];
        if (!methods || first === undefined) continue;
        this.described.set(first, [...(this.described.get(first) ?? []), { id: type.id, methods }]);
      }
    }
    return this.described;
  }
  /** Own methods, and those of what the type is made on top of. */
  private methodsOf(type: Typed): Map<string, { id: SymbolId; shape: string }> {
    const found = new Map<string, { id: SymbolId; shape: string }>();
    let level = [type];
    const seen = new Set<GoType>();
    for (let i = 0; i < 6 && level.length > 0; i++) {
      const next: Typed[] = [];
      for (const at of level) {
        const made = this.declarationOf(at, 0);
        if (!made || seen.has(made.type)) continue;
        seen.add(made.type);
        const home = this.homeOf(made.file);
        for (const [name, list] of (home && this.indexOf(home).methods.get(made.type.name)) ?? []) {
          const [one] = this.closest(list, made.file);
          if (one && !found.has(name)) found.set(name, { id: one.fn.id, shape: shapeOf(one.fn) });
        }
        const inside = this.under(at, 0);
        if (inside?.type.k !== 'struct') continue;
        for (const field of inside.type.fields) {
          if (field.embedded) next.push({ type: field.type, file: inside.file });
        }
      }
      level = next;
    }
    return found;
  }

  links(path: ProjectPath): FileLinks {
    this.said.clear();
    const module = this.modules.get(path);
    const links: FileLinks = { wires: [], through: [], gives: [] };
    let linked = false;
    for (const use of module?.uses ?? []) {
      if (use.head && linked) {
        linked = false;
        continue;
      }
      linked = false;
      const value = this.evaluate(use.ex, path);
      const wire = (to: SymbolId, kind: FileLinks['wires'][number]['kind'], sure = true) => {
        linked = true;
        if (to !== use.from) links.wires.push({ from: use.from, to, kind, site: use.site, sure });
      };
      if (value?.k === 'function') {
        const kind = use.kind === 'calls' ? 'calls' : 'uses';
        for (const { fn } of value.found.slice(0, 3)) wire(fn.id, kind, value.found.length === 1);
      } else if (value?.k === 'type') {
        if (use.kind !== 'uses') wire(value.type.id, use.kind === 'calls' ? 'creates' : use.kind);
      } else if (value?.k === 'box') wire(value.id, 'uses');
      else if (value?.k === 'described') {
        linked = true;
        links.through.push({ from: use.from, member: value.member, kind: use.kind, site: use.site });
      }
    }
    const interfaces = this.interfaces();
    if (interfaces.size === 0) return links;
    for (const type of module?.types ?? []) {
      if (type.type.k === 'interface' || type.isAlias) continue;
      const methods = this.methodsOf({ type: { k: 'named', name: type.name }, file: path });
      for (const name of methods.keys()) {
        for (const { id, methods: wanted } of interfaces.get(name) ?? []) {
          if (![...wanted].every(([key, shape]) => methods.get(key)?.shape === shape)) continue;
          for (const key of wanted.keys()) {
            const box = methods.get(key)?.id;
            if (box) links.gives.push({ member: `${id}.${key}`, box });
          }
        }
      }
    }
    return links;
  }
}

const asNamed = (made: Extract<Value, { k: 'type' }>): Ty => ({
  k: 'named',
  name: made.type.name,
  args: made.args,
});

/** Remembers which file a type was written in, before it's put into code of another one. */
function pinned(type: Ty, file: ProjectPath): Ty {
  const pin = (at: Ty) => pinned(at, file);
  switch (type.k) {
    case 'named':
      return { ...type, file: type.file ?? file, args: type.args?.map(pin) };
    case 'list':
      return { k: 'list', of: pin(type.of) };
    case 'map':
      return { k: 'map', key: pin(type.key), of: pin(type.of) };
    case 'func':
      return { k: 'func', takes: type.takes.map(pin), gives: type.gives.map(pin) };
    case 'struct':
      return { k: 'struct', fields: type.fields.map((field) => ({ ...field, type: pin(field.type) })) };
    default:
      return type;
  }
}

/** `gopkg.in/yaml.v3` is called yaml, `github.com/x/go-chi/v5` is called chi. */
function namesFor(path: string): string[] {
  const parts = path.split('/');
  const last = parts.pop() ?? path;
  const word = /^v\d+$/.test(last) ? (parts.pop() ?? last) : last;
  const plain = word.replace(/\.v\d+$/, '');
  return [
    last,
    word,
    plain,
    plain.replace(/^go-|[-.]go$/g, ''),
    plain.replace(/[-.]/g, '_'),
    plain.split('-').pop() ?? plain,
  ];
}
