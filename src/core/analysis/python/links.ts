/** Follows Python names across files: imports, classes, `self`, and what variables hold. */
import type { ProjectPath, SymbolId } from '../../../shared';
import { folderOf, nameOfSymbol, pathOfSymbol } from '../../../shared';
import type { FileLinks } from '../links';
import type { Bind, PyClass, PyModule, Ref, Scope } from './read';

/** What an expression turned out to be. */
type Value =
  | { k: 'function'; id: SymbolId }
  | { k: 'class'; id: SymbolId }
  /** One made from a class. */
  | { k: 'instance'; id: SymbolId }
  | { k: 'value'; id: SymbolId; holds?: Value }
  | { k: 'module'; file?: ProjectPath; folder?: ProjectPath }
  /** From a package or the language itself, so certainly not a box. */
  | { k: 'elsewhere' };

/** Methods every list, text, file or dictionary has. A name alone says nothing about these. */
const COMMON = new Set(
  `add append clear close commit copy count create decode delete dict discard encode endswith execute exists
  extend fetch filter find first flush format get group groups index info insert is_dir is_file items join json
  keys last log lower lstrip map match mkdir next open parse pop popitem post put read readline readlines
  remove render replace reset reverse rstrip run save search seek send set setdefault sort split splitlines
  start startswith stop strip sub submit title touch union unlink update upper values wait write writelines`.split(
    /\s+/,
  ),
);

export class PythonProject {
  readonly modules = new Map<ProjectPath, PyModule>();
  private methods: Map<string, SymbolId[]> | undefined;
  private roots: string[] | undefined;
  /** Every folder with Python somewhere in it. */
  private folders: Set<string> | undefined;
  private cache = new Map<string, Value | undefined>();

  set(module: PyModule) {
    this.modules.set(module.path, module);
    this.forget();
  }
  remove(path: ProjectPath) {
    this.modules.delete(path);
    this.forget();
  }
  private forget() {
    this.methods = undefined;
    this.roots = undefined;
    this.folders = undefined;
    this.cache.clear();
  }

  // Imports

  /** Folders Python would start looking in, best guess first. */
  private startsFor(from: ProjectPath): string[] {
    if (!this.roots) {
      const roots = new Set<string>(['', 'src', 'lib', 'python', 'backend', 'server', 'api', 'app']);
      for (const path of this.modules.keys()) {
        // The folder above the outermost package.
        let at = folderOf(path);
        if (!this.modules.has(at === '' ? '__init__.py' : `${at}/__init__.py`)) continue;
        while (at !== '' && this.modules.has(`${folderOf(at) ? `${folderOf(at)}/` : ''}__init__.py`))
          at = folderOf(at);
        roots.add(folderOf(at));
      }
      this.roots = [...roots];
    }
    const above: string[] = [];
    for (let at = folderOf(from); ; at = folderOf(at)) {
      above.push(at);
      if (at === '') break;
    }
    let home = folderOf(from);
    while (home !== '' && this.modules.has(`${home}/__init__.py`)) home = folderOf(home);
    return [...new Set([home, '', ...above, ...this.roots])];
  }
  private at(folder: string): Value | undefined {
    for (const ending of ['.py', '.pyi', '.pyw']) {
      const file = `${folder}${ending}`;
      if (folder !== '' && this.modules.has(file)) return { k: 'module', file, folder };
    }
    const prefix = folder === '' ? '' : `${folder}/`;
    if (this.modules.has(`${prefix}__init__.py`))
      return { k: 'module', file: `${prefix}__init__.py`, folder };
    if (!this.folders) {
      this.folders = new Set(this.modules.size > 0 ? [''] : []);
      for (const path of this.modules.keys())
        for (let at = folderOf(path); at !== '' && !this.folders.has(at); at = folderOf(at))
          this.folders.add(at);
    }
    return this.folders.has(folder) ? { k: 'module', folder } : undefined;
  }
  /** `shop.cart`, `.cart`, `..shop` */
  private findModule(from: ProjectPath, name: string): Value | undefined {
    const key = `${folderOf(from)}\u0000${name}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const found = this.lookModule(from, name);
    this.cache.set(key, found);
    return found;
  }
  private lookModule(from: ProjectPath, name: string): Value | undefined {
    const dots = /^\.*/.exec(name)?.[0].length ?? 0;
    const rest = name.slice(dots).split('.').filter(Boolean).join('/');
    if (dots > 0) {
      let folder = folderOf(from);
      for (let i = 1; i < dots; i++) folder = folderOf(folder);
      return this.at([folder, rest].filter(Boolean).join('/'));
    }
    let partly: Value | undefined;
    for (const start of this.startsFor(from)) {
      const found = this.at([start, rest].filter(Boolean).join('/'));
      if (found?.k !== 'module') continue;
      if (found.file && found.file !== from) return found;
      partly ??= found;
    }
    return partly;
  }

  importsOf(module: PyModule): { imports: ProjectPath[]; packages: string[] } {
    const imports = new Set<ProjectPath>();
    const packages = new Set<string>();
    for (const { module: name, names } of module.imports) {
      const found = this.findModule(module.path, name);
      if (found?.k !== 'module') {
        if (!name.startsWith('.')) packages.add(name.split('.')[0] ?? name);
        continue;
      }
      let any = false;
      for (const taken of names) {
        const sub =
          found.folder !== undefined && !this.binds(found.file, taken) ? this.under(found, taken) : undefined;
        if (sub?.k === 'module' && sub.file) {
          imports.add(sub.file);
          any = true;
        }
      }
      if (found.file && (!any || names.length === 0)) imports.add(found.file);
    }
    imports.delete(module.path);
    return { imports: [...imports], packages: [...packages] };
  }
  private binds(file: ProjectPath | undefined, name: string) {
    return Boolean(file && this.modules.get(file)?.scope.names.has(name));
  }
  private under(module: Extract<Value, { k: 'module' }>, name: string): Value | undefined {
    if (module.folder === undefined) return undefined;
    return this.at(module.folder === '' ? name : `${module.folder}/${name}`);
  }

  // Values

  private classOf(id: SymbolId): PyClass | undefined {
    return this.modules.get(pathOfSymbol(id))?.classes.get(id);
  }
  private boxValue(id: SymbolId, path: ProjectPath, value: Ref | undefined, depth: number): Value {
    const module = this.modules.get(pathOfSymbol(id));
    if (module?.classes.has(id)) return { k: 'class', id };
    if (module?.functions.has(id)) return { k: 'function', id };
    const holds = value && module ? this.evaluate(value, module.scope, path, depth + 1) : undefined;
    return { k: 'value', id, holds };
  }

  private bound(bind: Bind, scope: Scope, path: ProjectPath, depth: number): Value | undefined {
    if (depth > 12) return undefined;
    switch (bind.k) {
      case 'box':
        return this.boxValue(bind.id, path, bind.value, depth);
      case 'import': {
        const module = this.findModule(path, bind.module);
        if (module?.k !== 'module') return bind.module.startsWith('.') ? undefined : { k: 'elsewhere' };
        if (bind.name === undefined) return module;
        // `from . import money` in the package's own __init__.py means the file next to it.
        if (module.file === path) return this.under(module, bind.name);
        return this.member(module, bind.name, depth + 1);
      }
      case 'value':
        return this.evaluate(bind.ref, scope, path, depth + 1);
      case 'typed': {
        const type = this.evaluate(bind.ref, scope, path, depth + 1);
        if (type?.k === 'class') return { k: 'instance', id: type.id };
        return type?.k === 'elsewhere' ? type : undefined;
      }
      default:
        return undefined;
    }
  }

  private name(name: string, scope: Scope, path: ProjectPath, depth: number): Value | undefined {
    for (let at: Scope | undefined = scope; at; at = at.parent) {
      // Names in a class body can't be seen from inside its methods.
      if (at.kind === 'class' && at !== scope) continue;
      if (at.self?.name === name) return { k: at.self.isClass ? 'class' : 'instance', id: at.self.classId };
      const bind = at.names.get(name);
      if (bind) return this.bound(bind, at, path, depth);
    }
    const module = this.modules.get(path);
    for (const star of module?.stars ?? []) {
      const from = this.findModule(path, star);
      const found = from?.k === 'module' && from.file ? this.member(from, name, depth + 1) : undefined;
      if (found) return found;
    }
    return module?.stars.length ? undefined : { k: 'elsewhere' };
  }

  private member(of: Value | undefined, name: string, depth: number): Value | undefined {
    if (!of || depth > 12) return undefined;
    switch (of.k) {
      case 'elsewhere':
        return of;
      case 'module': {
        const module = of.file ? this.modules.get(of.file) : undefined;
        if (module) {
          const bind = module.scope.names.get(name);
          if (bind) return this.bound(bind, module.scope, module.path, depth + 1);
          for (const star of module.stars) {
            const from = this.findModule(module.path, star);
            const found =
              from?.k === 'module' && from.file !== of.file ? this.member(from, name, depth + 1) : undefined;
            if (found) return found;
          }
        }
        return this.under(of, name);
      }
      case 'value':
        return this.member(of.holds, name, depth + 1);
      case 'class':
      case 'instance':
        return this.inClass(of.id, name, depth + 1, new Set());
      default:
        return undefined;
    }
  }
  private inClass(id: SymbolId, name: string, depth: number, seen: Set<SymbolId>): Value | undefined {
    if (seen.has(id) || depth > 12) return undefined;
    seen.add(id);
    const info = this.classOf(id);
    const module = this.modules.get(pathOfSymbol(id));
    if (!info || !module) return undefined;
    const own = info.members.get(name);
    if (own) return this.boxValue(own, module.path, undefined, depth);
    const attribute = info.attributes.get(name);
    if (attribute) return this.bound(attribute.bind, attribute.scope, module.path, depth + 1);
    let outside = false;
    for (const base of info.bases) {
      const value = this.evaluate(base, info.scope.parent ?? module.scope, module.path, depth + 1);
      if (value?.k === 'elsewhere') outside = true;
      const found = value?.k === 'class' ? this.inClass(value.id, name, depth + 1, seen) : undefined;
      if (found) return found;
    }
    return outside ? { k: 'elsewhere' } : undefined;
  }

  private evaluate(ref: Ref, scope: Scope, path: ProjectPath, depth = 0): Value | undefined {
    if (depth > 12) return undefined;
    switch (ref.k) {
      case 'name':
        return this.name(ref.name, scope, path, depth);
      case 'attr': {
        const of = this.evaluate(ref.of, scope, path, depth + 1);
        const found = this.member(of, ref.name, depth + 1);
        // A property gives what its function gives back.
        if (found?.k === 'function' && this.functionOf(found.id)?.isProperty)
          return this.result(found, depth + 1);
        return found;
      }
      case 'call': {
        if (ref.of.k === 'name' && ref.of.name === 'super') {
          for (let at: Scope | undefined = scope; at; at = at.parent) {
            if (!at.self) continue;
            const info = this.classOf(at.self.classId);
            const [base] = info?.bases ?? [];
            const value =
              base && info?.scope.parent
                ? this.evaluate(base, info.scope.parent, path, depth + 1)
                : undefined;
            return value?.k === 'class' ? { k: 'instance', id: value.id } : value;
          }
          return undefined;
        }
        return this.result(this.evaluate(ref.of, scope, path, depth + 1), depth + 1);
      }
      default:
        return undefined;
    }
  }
  private functionOf(id: SymbolId) {
    return this.modules.get(pathOfSymbol(id))?.functions.get(id);
  }
  private result(called: Value | undefined, depth: number): Value | undefined {
    if (!called || depth > 12) return undefined;
    if (called.k === 'class') return { k: 'instance', id: called.id };
    if (called.k === 'elsewhere') return called;
    if (called.k !== 'function') return undefined;
    const info = this.functionOf(called.id);
    if (!info?.returns) return undefined;
    const value = this.evaluate(info.returns.ref, info.scope, pathOfSymbol(called.id), depth + 1);
    if (!info.returns.typed) return value;
    if (value?.k === 'class') return { k: 'instance', id: value.id };
    return value?.k === 'elsewhere' ? value : undefined;
  }

  /** The box behind an expression, without going through what a property gives back. */
  private target(ref: Ref, scope: Scope, path: ProjectPath): Value | undefined {
    if (ref.k === 'attr') return this.member(this.evaluate(ref.of, scope, path, 1), ref.name, 1);
    return this.evaluate(ref, scope, path);
  }

  links(path: ProjectPath): FileLinks {
    const module = this.modules.get(path);
    const links: FileLinks = { wires: [], through: [], gives: [] };
    let linked = false;
    for (const use of module?.uses ?? []) {
      if (use.head && linked) {
        linked = false;
        continue;
      }
      linked = false;
      const value = this.target(use.ref, use.scope, path);
      const wire = (to: SymbolId, kind: FileLinks['wires'][number]['kind'], sure = true) => {
        linked = true;
        if (to !== use.from) links.wires.push({ from: use.from, to, kind, site: use.site, sure });
      };
      if (value?.k === 'function') {
        const isMember = use.ref.k === 'attr' && this.functionOf(value.id)?.isProperty;
        wire(value.id, isMember ? 'uses' : use.kind);
      } else if (value?.k === 'class') {
        wire(value.id, use.kind === 'calls' ? 'creates' : use.kind);
      } else if (value?.k === 'value') {
        wire(value.id, use.kind === 'extends' ? 'uses' : use.kind);
      } else if (value?.k === 'instance' && use.kind === 'calls') {
        const call = this.inClass(value.id, '__call__', 0, new Set());
        if (call?.k === 'function') wire(call.id, 'calls');
      } else if (!value && use.ref.k === 'attr' && use.kind === 'calls') {
        const guess = this.byName(use.ref);
        if (guess) wire(guess, 'calls', false);
      }
    }
    return links;
  }

  /** `cart.add()` when nothing says what `cart` is: a method that only one class has. */
  private byName(ref: Extract<Ref, { k: 'attr' }>): SymbolId | undefined {
    if (!this.methods) {
      this.methods = new Map();
      for (const module of this.modules.values()) {
        for (const { id, members } of module.classes.values()) {
          void id;
          for (const [name, member] of members) {
            if (!module.functions.has(member)) continue;
            this.methods.set(name, [...(this.methods.get(name) ?? []), member]);
          }
        }
      }
    }
    if (/^__\w+__$/.test(ref.name)) return undefined;
    const found = this.methods.get(ref.name) ?? [];
    const holder = ref.of.k === 'name' || ref.of.k === 'attr' ? ref.of.name : '';
    const plain = (text: string) => text.replace(/_/g, '').toLowerCase();
    const alike = found.filter((id) => {
      const owner = nameOfSymbol(id).split('.').slice(-2)[0] ?? '';
      const a = plain(holder);
      const b = plain(owner);
      return a.length > 2 && (b === a || b.endsWith(a));
    });
    if (alike.length === 1) return alike[0];
    return found.length === 1 && !COMMON.has(ref.name) ? found[0] : undefined;
  }
}
