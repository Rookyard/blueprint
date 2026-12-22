/** Follows Java names across files and packages, by the types that Java code writes down anyway. */
import type { ProjectPath, SymbolId } from '../../../shared';
import { pathOfSymbol } from '../../../shared';
import type { FileLinks } from '../links';
import type { Ex, JavaMethod, JavaModule, JavaType, Place, Ty } from './read';

type Value =
  /** One of a type. */
  | { k: 'value'; type: Ty; place: Place }
  /** The class itself: `Tea` in `Tea.of()`. */
  | { k: 'class'; type: JavaType }
  | { k: 'package'; name: string }
  | { k: 'lambda'; count: number; gives?: Value }
  /** From another library or from Java itself, so certainly not a box. */
  | { k: 'elsewhere' };
interface Found {
  method: JavaMethod;
  type: JavaType;
  /** What stands for the type's own `T`. */
  given: Map<string, Ty>;
}

const DEEPEST = 12;
/** Calls behind each other: `builder.a().b().c()` can go on for long. */
const LONGEST_CHAIN = 400;
/** Java's own classes that hold one kind of thing, and which of their methods hand it out. */
const HOLDS_ONE =
  /^(java\.util\.(stream\.|function\.|concurrent\.)?)?(\w*(List|Set|Queue|Deque|Collection|Vector|Stack|Stream|Optional|Iterator|Iterable|Future|Supplier|Reference|ThreadLocal|Consumer|Predicate))$/;
const HOLDS_TWO = /^(java\.util\.(concurrent\.)?)?(\w*Map|(Map\.)?Entry|Hashtable)$/;
const HANDS_OUT =
  /^(get|getFirst|getLast|remove|removeFirst|removeLast|poll|pollFirst|pollLast|peek|peekFirst|peekLast|pop|element|elementAt|firstElement|lastElement|first|last|next|previous|orElse|orElseGet|orElseThrow|join|take|takeFirst|takeLast|set|getAndSet|getNow|floor|ceiling|higher|lower|resultNow|getPlain|getAcquire)$/;
const STAYS =
  /^(stream|parallelStream|sequential|parallel|filter|sorted|limit|skip|distinct|findFirst|findAny|iterator|listIterator|subList|reversed|toList|min|max|or|takeWhile|dropWhile|onClose|unordered|descendingIterator|headSet|tailSet|clone|whenComplete|exceptionally)$/;
/** Methods too common to say anything by their name alone. */
const COMMON = new Set(
  `accept add addAll append apply build call clear clone close compareTo contains copy count create delete equals
  execute exists filter find findAll findById flush forEach format get getId getKey getMessage getName getType
  getValue handle hasNext hashCode init insert isEmpty iterator join keySet length list load map match next of
  open parse poll process put query read remove replace reset resolve run save send set setId setName setValue
  size sort split start stop stream submit test toList toString trim update validate value valueOf values visit
  wait write`.split(/\s+/),
);

export class JavaProject {
  readonly modules = new Map<ProjectPath, JavaModule>();
  /** By full name: `shop.tea.Shelf.Size`. */
  private types: Map<string, JavaType[]> | undefined;
  private byId = new Map<SymbolId, JavaType>();
  private byMethod: Map<string, SymbolId[]> | undefined;
  private packages = new Set<string>();
  /** What was worked out already, for the file being looked at. */
  private said = new Map<Ex, Value | undefined>();

  set(module: JavaModule) {
    this.modules.set(module.path, module);
    this.types = undefined;
  }
  remove(path: ProjectPath) {
    if (this.modules.delete(path)) this.types = undefined;
  }
  private index(): Map<string, JavaType[]> {
    if (this.types) return this.types;
    const types = new Map<string, JavaType[]>();
    this.byId.clear();
    this.packages.clear();
    this.byMethod = undefined;
    for (const module of this.modules.values()) {
      const parts = module.package.split('.');
      for (let i = 1; i <= parts.length; i++) this.packages.add(parts.slice(0, i).join('.'));
      for (const type of module.types) {
        this.byId.set(type.id, type);
        const full = module.package ? `${module.package}.${type.name}` : type.name;
        const list = types.get(full);
        if (list) list.push(type);
        else types.set(full, [type]);
      }
    }
    this.types = types;
    return types;
  }
  /** The same class can be there twice, in two modules. The one with the longest shared path is meant. */
  private full(name: string, from: ProjectPath): JavaType | undefined {
    const found = this.index().get(name);
    if (!found || found.length < 2) return found?.[0];
    const shared = (type: JavaType) => {
      const other = pathOfSymbol(type.id);
      let i = 0;
      while (i < other.length && other[i] === from[i]) i++;
      return i;
    };
    return [...found].sort((a, b) => shared(b) - shared(a))[0];
  }

  importsOf(module: JavaModule): { imports: ProjectPath[]; packages: string[] } {
    const imports = new Set<ProjectPath>();
    const packages = new Set<string>();
    for (const { name, isStatic, isAll } of module.imports) {
      const parts = name.split('.');
      let found = this.full(name, module.path);
      if (!found && isStatic) found = this.full(parts.slice(0, -1).join('.'), module.path);
      if (found) imports.add(pathOfSymbol(found.id));
      else if (!this.packages.has(name)) {
        const upper = parts.findIndex((part) => /^[A-Z]/.test(part));
        packages.add(isAll || upper === -1 ? name : parts.slice(0, upper).join('.'));
      }
    }
    // Classes next to this one, and those behind a `*`, are used without a line that says so.
    for (const type of module.types) {
      for (const at of type.supers) {
        const made = this.typeOf(at, { file: module.path, type: type.outer });
        if (made) imports.add(pathOfSymbol(made.type.id));
      }
    }
    imports.delete(module.path);
    return { imports: [...imports], packages: [...packages] };
  }

  // Types

  /** What a name means at a place: a class around it, next to it, imported, or in the same package. */
  private look(name: string, place: Place, depth = 0): JavaType | undefined {
    this.index();
    if (depth > DEEPEST) return undefined;
    const [head = '', ...rest] = name.split('.');
    const found = this.lookOne(head, place, depth);
    if (found) return rest.length === 0 ? found : this.inside(found, rest, depth);
    return rest.length > 0 ? this.full(name, place.file) : undefined;
  }
  private inside(type: JavaType, names: string[], depth: number): JavaType | undefined {
    let at: JavaType | undefined = type;
    for (const name of names) at = at && this.nested(at, name, depth + 1);
    return at;
  }
  private nested(
    type: JavaType,
    name: string,
    depth: number,
    seen = new Set<JavaType>(),
  ): JavaType | undefined {
    if (seen.has(type) || depth > DEEPEST) return undefined;
    seen.add(type);
    const module = this.modules.get(pathOfSymbol(type.id));
    const own = module?.types.find(
      (other) => other.outer === type.id && other.name === `${type.name}.${name}`,
    );
    if (own) return own;
    for (const at of type.supers) {
      if (at.k !== 'named') continue;
      const above = this.look(at.name, { file: pathOfSymbol(type.id), type: type.outer }, depth + 1);
      const found = above && this.nested(above, name, depth + 1, seen);
      if (found) return found;
    }
    return undefined;
  }
  private lookOne(name: string, place: Place, depth: number): JavaType | undefined {
    const module = this.modules.get(place.file);
    if (!module) return undefined;
    for (let at = place.type && this.byId.get(place.type); at; at = at.outer && this.byId.get(at.outer)) {
      if (at.name === name || at.name.endsWith(`.${name}`)) return at;
      const found = this.nested(at, name, depth + 1);
      if (found) return found;
    }
    const own = module.types.find((type) => type.name === name);
    if (own) return own;
    for (const item of module.imports) {
      if (item.isAll || !item.name.endsWith(`.${name}`)) continue;
      const found = this.named(item.name, place.file, depth);
      if (found) return found;
      if (!item.isStatic) return undefined;
    }
    const near = this.full(module.package ? `${module.package}.${name}` : name, place.file);
    if (near) return near;
    for (const item of module.imports) {
      const found = item.isAll ? this.named(`${item.name}.${name}`, place.file, depth) : undefined;
      if (found) return found;
    }
    return undefined;
  }
  /** `shop.tea.Shelf.Size`, also when Size comes from what Shelf extends. */
  private named(name: string, from: ProjectPath, depth: number): JavaType | undefined {
    const direct = this.full(name, from);
    if (direct) return direct;
    const cut = name.lastIndexOf('.');
    const outer = cut === -1 ? undefined : this.full(name.slice(0, cut), from);
    return outer && this.nested(outer, name.slice(cut + 1), depth + 1);
  }

  private typeOf(input: Ty, place: Place, depth = 0): { type: JavaType; given: Map<string, Ty> } | undefined {
    let at = input;
    if (at.k === 'param' && at.limit) at = at.limit;
    if (at.k !== 'named' || depth > DEEPEST) return undefined;
    const home = at.at ?? place;
    const type = this.look(at.name, home, depth + 1);
    if (!type) return undefined;
    const given = new Map<string, Ty>();
    for (const [index, param] of type.params.entries()) {
      const arg = at.args?.[index];
      if (param.k === 'param' && arg && arg.k !== 'unknown') given.set(param.name, pinned(arg, home));
    }
    return { type, given };
  }
  private placeOf(type: JavaType): Place {
    return { file: pathOfSymbol(type.id), type: type.id };
  }
  /** What it extends and implements, with what was given for `T`. */
  private *above(type: JavaType, given: Map<string, Ty>, depth: number) {
    for (const at of type.supers) {
      const outer = { file: pathOfSymbol(type.id), type: type.outer };
      const made = this.typeOf(filled(at, given), outer, depth + 1);
      yield made ?? at;
    }
  }

  // Methods and fields

  /** Every method with this name, the closest first. The second is true when some of it can't be seen. */
  private methods(
    type: JavaType,
    given: Map<string, Ty>,
    name: string,
    depth: number,
    found: Found[] = [],
    seen = new Set<JavaType>(),
  ): boolean {
    if (seen.has(type) || depth > DEEPEST) return false;
    seen.add(type);
    for (const method of type.methods) if (method.name === name) found.push({ method, type, given });
    if (name === 'constructor') return false;
    let isOpen = false;
    for (const above of this.above(type, given, depth)) {
      if ('k' in above) isOpen = true;
      else if (this.methods(above.type, above.given, name, depth + 1, found, seen)) isOpen = true;
    }
    return isOpen;
  }
  private field(
    type: JavaType,
    given: Map<string, Ty>,
    name: string,
    depth: number,
    seen = new Set<JavaType>(),
  ): Value | undefined {
    if (seen.has(type) || depth > DEEPEST) return undefined;
    seen.add(type);
    const own = Object.hasOwn(type.fields, name) ? type.fields[name] : undefined;
    if (own) return { k: 'value', type: filled(own, given), place: this.placeOf(type) };
    for (const above of this.above(type, given, depth)) {
      const found = 'k' in above ? undefined : this.field(above.type, above.given, name, depth + 1, seen);
      if (found) return found;
    }
    return undefined;
  }

  /** The one that takes these things. More than one when that can't be told. */
  private pick(found: Found[], args: Ex[], place: Place, chain: number): Found[] {
    const fits = found.filter(({ method }) =>
      method.hasRest ? args.length >= method.takes.length - 1 : method.takes.length === args.length,
    );
    if (fits.length < 2) return fits;
    const values = args.map((arg) => this.evaluate(arg, place, chain + 1));
    const scored = fits.map((one) => {
      let score = one.method.hasRest ? -0.5 : 0;
      for (const [index, value] of values.entries()) {
        const last = one.method.takes.length - 1;
        const rest = one.method.hasRest && index >= last ? one.method.takes[last] : undefined;
        let takes = one.method.takes[index] ?? NO_TYPE;
        if (rest?.k === 'list' && !(value?.k === 'value' && value.type.k === 'list')) takes = rest.of;
        score += this.fit(value, filled(takes, one.given), this.placeOf(one.type), 1);
      }
      return { one, score };
    });
    const best = Math.max(...scored.map(({ score }) => score));
    const right = scored.filter(({ score }) => score === best && score > -50).map(({ one }) => one);
    // The same method again further up is the one that was replaced.
    const seen = new Set<string>();
    return right.filter(({ method }) => {
      const key = method.takes.map(nameOf).join();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  /** How well a value goes into a parameter. -100 when it can't. */
  private fit(value: Value | undefined, takes: Ty, place: Place, depth: number): number {
    if (!value) return 0;
    const wanted = nameOf(takes);
    if (value.k === 'lambda') {
      if (takes.k === 'list' || takes.k === 'plain') return -100;
      return this.takesLambda(takes, value.count, place, depth);
    }
    if (value.k !== 'value') return 0;
    const is = nameOf(value.type);
    if (!is || !wanted) return takes.k === 'param' ? 0.5 : 0;
    if (takes.k === 'param') return value.type.k === 'plain' ? 0.2 : 0.5;
    if (value.type.k === 'list' || takes.k === 'list') {
      if (value.type.k === takes.k)
        return is === wanted ? 4 : value.type.k === 'list' && isPlain(is) ? -100 : 1;
      return wanted === 'Object' ? 0.1 : -100;
    }
    if (value.type.k === 'plain' && takes.k === 'plain') {
      if (is === wanted) return 4;
      if ((is === 'boolean') !== (wanted === 'boolean')) return -100;
      const step = SIZES.indexOf(wanted) - SIZES.indexOf(is);
      return step > 0 ? 3 - step * 0.1 : -100;
    }
    if (value.type.k === 'plain')
      return BOXED[is] === wanted ? 1.5 : /^(Object|Number|Comparable)$/.test(wanted) ? 0.1 : -100;
    if (takes.k === 'plain') return BOXED[wanted] === is ? 1.5 : /^[A-Z]\w*$/.test(is) ? -100 : 0;
    if (is === wanted) return 4;
    if (wanted === 'Object') return 0.1;
    const made = this.typeOf(value.type, value.place, depth + 1);
    const to = this.typeOf(takes, place, depth + 1);
    if (made && to) {
      const steps = this.steps(made.type, to.type, depth + 1);
      return steps === undefined
        ? to.type.kind === 'interface' || made.type.kind === 'interface'
          ? -1
          : -100
        : 3 - steps * 0.1;
    }
    if (FINAL.has(is)) return SUPERS[is]?.includes(wanted) ? 2 : to || FINAL.has(wanted) ? -100 : -2;
    return FINAL.has(wanted) ? -3 : 0;
  }
  private takesLambda(takes: Ty, count: number, place: Place, depth: number): number {
    const made = this.typeOf(takes, place, depth + 1);
    if (made) {
      const described = made.type.methods.filter((method) => !method.id);
      return described.length === 0 ? 0 : described.some((m) => m.takes.length === count) ? 2 : -100;
    }
    const name = nameOf(takes);
    if (/^(String|Class|List|Map|Set|Object|Collection|Integer|Long|File|Path|Duration|Optional)$/.test(name))
      return -100;
    if (/^(Supplier|Runnable|Callable|\w+Supplier)$/.test(name)) return count === 0 ? 2 : -100;
    if (/^Bi|^Comparator$|BinaryOperator$/.test(name)) return count === 2 ? 2 : -100;
    return /(Function|Consumer|Predicate|UnaryOperator)$/.test(name) ? (count === 1 ? 2 : -100) : 0;
  }
  private steps(type: JavaType, to: JavaType, depth: number, seen = new Set<JavaType>()): number | undefined {
    if (type === to) return 0;
    if (seen.has(type) || depth > DEEPEST) return undefined;
    seen.add(type);
    let best: number | undefined;
    for (const above of this.above(type, new Map(), depth)) {
      const more = 'k' in above ? undefined : this.steps(above.type, to, depth + 1, seen);
      if (more !== undefined && (best === undefined || more + 1 < best)) best = more + 1;
    }
    return best;
  }

  // Values

  private evaluate(ex: Ex, place: Place, chain = 0): Value | undefined {
    if (this.said.has(ex)) return this.said.get(ex);
    if (chain > LONGEST_CHAIN) return undefined;
    // Until it's known, nothing: a value can't be explained by itself.
    this.said.set(ex, undefined);
    const value = this.work(ex, place, chain);
    this.said.set(ex, value);
    return value;
  }
  private work(ex: Ex, place: Place, chain: number): Value | undefined {
    const depth = 0;
    switch (ex.k) {
      case 'typed':
        return ex.type.k === 'unknown' ? undefined : { k: 'value', type: ex.type, place };
      case 'new':
        return ex.type.k === 'unknown' ? undefined : { k: 'value', type: ex.type, place };
      case 'this':
        return this.self(place);
      case 'super': {
        const own = this.byId.get(place.type ?? '');
        const [above] = own?.supers ?? [];
        return above && own && own.kind === 'class'
          ? { k: 'value', type: above, place: { file: place.file, type: own.outer } }
          : { k: 'elsewhere' };
      }
      case 'name':
        return this.name(ex.name, place, depth);
      case 'select': {
        const of = this.evaluate(ex.of, place, chain + 1);
        if (!of || of.k === 'elsewhere' || of.k === 'lambda') return of?.k === 'elsewhere' ? of : undefined;
        if (of.k === 'package') return this.inPackage(`${of.name}.${ex.name}`, place.file);
        if (of.k === 'value' && of.type.k === 'list') {
          return ex.name === 'length' ? { k: 'value', type: { k: 'plain', name: 'int' }, place } : undefined;
        }
        const made =
          of.k === 'class' ? { type: of.type, given: new Map() } : this.typeOf(of.type, of.place, depth);
        if (!made) return { k: 'elsewhere' };
        const found = this.field(made.type, made.given, ex.name, depth + 1);
        if (found) return found;
        const nested = of.k === 'class' ? this.nested(of.type, ex.name, depth + 1) : undefined;
        return nested && { k: 'class', type: nested };
      }
      case 'index':
      case 'each': {
        const of = this.evaluate(ex.of, place, chain + 1);
        if (of?.k !== 'value') return undefined;
        if (of.type.k === 'list') return { k: 'value', type: of.type.of, place: of.place };
        return ex.k === 'each' ? this.oneOf(of, depth + 1) : undefined;
      }
      case 'either': {
        const a = this.evaluate(ex.a, place, chain + 1);
        return a?.k === 'value' ? a : (this.evaluate(ex.b, place, chain + 1) ?? a);
      }
      case 'lambda': {
        const gives = ex.gives && this.evaluate(ex.gives, place, chain + 1);
        return { k: 'lambda', count: ex.count, gives };
      }
      case 'method': {
        const { found } = this.reference(ex, place, chain + 1);
        const [only] = found;
        const gives = only && found.length === 1 ? this.given(only, [], place, chain + 1) : undefined;
        // How many things it takes can be read in two ways, so nothing is said about that.
        return gives && { k: 'lambda', count: only ? only.method.takes.length : 0, gives };
      }
      case 'given':
        return this.handed(ex, place, chain + 1);
      case 'call': {
        const { found, of } = this.called(ex, place, chain + 1);
        const [only] = found;
        if (only) return this.given(only, ex.args, place, chain + 1);
        return of ? this.known(of, ex, place, chain + 1) : undefined;
      }
      default:
        return undefined;
    }
  }
  private self(place: Place): Value | undefined {
    const own = this.byId.get(place.type ?? '');
    if (!own) return undefined;
    const last = own.name.split('.').pop() ?? own.name;
    return { k: 'value', type: { k: 'named', name: last, args: own.params }, place };
  }
  private inPackage(name: string, file: ProjectPath): Value | undefined {
    const type = this.full(name, file);
    if (type) return { k: 'class', type };
    return this.packages.has(name) ? { k: 'package', name } : { k: 'elsewhere' };
  }
  private name(name: string, place: Place, depth: number): Value | undefined {
    this.index();
    for (let at = place.type && this.byId.get(place.type); at; at = at.outer && this.byId.get(at.outer)) {
      const found = this.field(at, new Map(), name, depth + 1);
      if (found) return found;
    }
    const module = this.modules.get(place.file);
    for (const item of module?.imports ?? []) {
      if (!item.isStatic || (!item.isAll && !item.name.endsWith(`.${name}`))) continue;
      const owner = this.full(
        item.isAll ? item.name : item.name.slice(0, item.name.lastIndexOf('.')),
        place.file,
      );
      const found = owner && this.field(owner, new Map(), name, depth + 1);
      if (found) return found;
    }
    const type = this.look(name, place, depth + 1);
    if (type) return { k: 'class', type };
    if (this.packages.has(name)) return { k: 'package', name };
    return { k: 'elsewhere' };
  }

  /** Which methods a call can mean. `of` is what it was called on, when that is known. */
  private called(
    ex: Extract<Ex, { k: 'call' }>,
    place: Place,
    chain: number,
  ): { found: Found[]; of?: Value } {
    this.index();
    if (!ex.of) {
      for (let at = place.type && this.byId.get(place.type); at; at = at.outer && this.byId.get(at.outer)) {
        const found: Found[] = [];
        const isOpen = this.methods(at, new Map(), ex.name, 0, found);
        const right = this.pick(found, ex.args, place, chain);
        if (right.length > 0) return { found: right };
        if (found.length > 0 && !isOpen) return { found: [] };
      }
      for (const item of this.modules.get(place.file)?.imports ?? []) {
        if (!item.isStatic || (!item.isAll && !item.name.endsWith(`.${ex.name}`))) continue;
        const name = item.isAll ? item.name : item.name.slice(0, item.name.lastIndexOf('.'));
        const owner = this.full(name, place.file);
        const found: Found[] = [];
        if (owner) this.methods(owner, new Map(), ex.name, 0, found);
        const right = this.pick(found, ex.args, place, chain);
        if (right.length > 0) return { found: right };
      }
      return { found: [], of: { k: 'elsewhere' } };
    }
    const of = this.evaluate(ex.of, place, chain + 1);
    if (!of) return { found: [] };
    const made =
      of.k === 'class'
        ? { type: of.type, given: new Map<string, Ty>() }
        : of.k === 'value'
          ? this.typeOf(of.type, of.place, 0)
          : undefined;
    if (!made) return { found: [], of };
    const found: Found[] = [];
    const isOpen = this.methods(made.type, made.given, ex.name, 0, found);
    const right = this.pick(found, ex.args, place, chain);
    if (right.length > 0) return { found: right };
    // The parts of a record have methods nobody wrote.
    if (made.type.kind === 'record' && ex.args.length === 0) {
      const part = this.field(made.type, made.given, ex.name, 0);
      if (part)
        return { found: [], of: part.k === 'value' ? { ...part, type: { k: 'list', of: part.type } } : part };
    }
    return { found: [], of: isOpen ? of : { k: 'elsewhere' } };
  }
  private reference(ex: Extract<Ex, { k: 'method' }>, place: Place, chain: number): { found: Found[] } {
    const of = this.evaluate(ex.of, place, chain + 1);
    const made =
      of?.k === 'class'
        ? { type: of.type, given: new Map<string, Ty>() }
        : of?.k === 'value'
          ? this.typeOf(of.type, of.place, 0)
          : undefined;
    const found: Found[] = [];
    if (made) this.methods(made.type, made.given, ex.name, 0, found);
    // Replaced ones further up don't count.
    const seen = new Set<string>();
    const right = found.filter(({ method }) => {
      const key = method.takes.map(nameOf).join();
      return !seen.has(key) && seen.add(key);
    });
    return { found: right };
  }

  /** What a method gives back, with `T` filled in from the class and from what it was given. */
  private given(found: Found, args: Ex[], place: Place, chain: number): Value | undefined {
    const { method, type, given } = found;
    const all = new Map(given);
    if (method.params.length > 0) {
      for (const [index, takes] of method.takes.entries()) {
        const arg = args[index];
        const value =
          arg && usesParam(takes, method.params) ? this.evaluate(arg, place, chain + 1) : undefined;
        if (value) this.match(takes, value, method.params, all, 1);
      }
    }
    const gives = filled(method.gives, all);
    return gives.k === 'unknown' ? undefined : { k: 'value', type: gives, place: this.placeOf(type) };
  }
  private match(takes: Ty, value: Value, params: string[], all: Map<string, Ty>, depth: number) {
    if (value.k === 'lambda') {
      // `Function<T, R>` gets its R from what the lambda gives back.
      const last = takes.k === 'named' ? takes.args?.[takes.args.length - 1] : undefined;
      if (last && value.gives && /(Function|Supplier|Callable)$/.test(nameOf(takes))) {
        this.match(last, value.gives, params, all, depth + 1);
      }
      return;
    }
    if (value.k === 'class' || value.k !== 'value') return;
    if (takes.k === 'param') {
      if (params.includes(takes.name) && !all.has(takes.name) && value.type.k !== 'plain') {
        all.set(takes.name, pinned(value.type, value.place));
      }
    } else if (takes.k === 'list' && value.type.k === 'list') {
      this.match(takes.of, { ...value, type: value.type.of }, params, all, depth + 1);
    } else if (takes.k === 'named' && value.type.k === 'named' && takes.args && value.type.args) {
      if (nameOf(takes) !== nameOf(value.type) && takes.args.length !== value.type.args.length) return;
      for (const [index, arg] of takes.args.entries()) {
        const other = value.type.args[index];
        if (other) this.match(arg, { ...value, type: other }, params, all, depth + 1);
      }
    }
  }

  // What is known about Java's own lists and maps

  private oneOf(of: Extract<Value, { k: 'value' }>, depth: number): Value | undefined {
    if (of.type.k !== 'named') return undefined;
    const { args } = of.type;
    if (HOLDS_ONE.test(of.type.name) && args?.length === 1 && args[0]) {
      return { k: 'value', type: args[0], place: of.type.at ?? of.place };
    }
    // A class of the project that says it is one: `implements Iterable<Tea>`.
    const made = this.typeOf(of.type, of.place, depth);
    if (!made || depth > DEEPEST) return undefined;
    for (const above of this.above(made.type, made.given, depth)) {
      const type: Ty = 'k' in above ? above : { k: 'named', name: above.type.id, args: [] };
      const next: Extract<Value, { k: 'value' }> = { k: 'value', type, place: this.placeOf(made.type) };
      const found = 'k' in above ? this.oneOf(next, depth + 1) : undefined;
      if (found) return found;
    }
    return undefined;
  }
  /** A call on something from Java itself. */
  private known(of: Value, ex: Extract<Ex, { k: 'call' }>, place: Place, chain: number): Value | undefined {
    if (of.k !== 'value') return of.k === 'elsewhere' ? of : undefined;
    if (of.type.k === 'list')
      return ex.name === 'clone' || ex.of
        ? { ...of, type: ex.name === 'clone' ? of.type : of.type.of }
        : undefined;
    if (of.type.k !== 'named') return { k: 'elsewhere' };
    const { name, args = [] } = of.type;
    const home = of.type.at ?? of.place;
    const as = (type: Ty): Value => ({ k: 'value', type, place: home });
    if (HOLDS_TWO.test(name) && args.length === 2 && args[0] && args[1]) {
      const [key, value] = args;
      if (
        /^(get|getOrDefault|put|remove|replace|putIfAbsent|computeIfAbsent|computeIfPresent|compute|merge|getValue|setValue)$/.test(
          ex.name,
        )
      )
        return as(value);
      if (/^(getKey|firstKey|lastKey|floorKey|ceilingKey|higherKey|lowerKey)$/.test(ex.name)) return as(key);
      if (/^(keySet|navigableKeySet)$/.test(ex.name)) return as({ k: 'named', name: 'Set', args: [key] });
      if (ex.name === 'values') return as({ k: 'named', name: 'Collection', args: [value] });
      if (ex.name === 'entrySet') {
        return as({ k: 'named', name: 'Set', args: [{ k: 'named', name: 'Map.Entry', args }] });
      }
      if (/Entry$/.test(ex.name)) return as({ k: 'named', name: 'Map.Entry', args });
      return { k: 'elsewhere' };
    }
    if (HOLDS_ONE.test(name) && args.length === 1 && args[0]) {
      if (HANDS_OUT.test(ex.name)) return as(args[0]);
      if (STAYS.test(ex.name)) {
        const isOptional = /^(findFirst|findAny|min|max)$/.test(ex.name);
        const next = isOptional
          ? 'Optional'
          : /tream$/.test(ex.name)
            ? 'Stream'
            : /terator$/.test(ex.name)
              ? 'Iterator'
              : ex.name === 'toList'
                ? 'List'
                : name;
        return as({ k: 'named', name: next, args });
      }
      if (/^(map|flatMap|mapToObj|thenApply|thenCompose)$/.test(ex.name) && ex.args[0]) {
        const lambda = this.evaluate(ex.args[0], place, chain + 1);
        const gives = lambda?.k === 'lambda' && lambda.gives?.k === 'value' ? lambda.gives : undefined;
        if (!gives) return undefined;
        const isFlat = ex.name === 'flatMap' || ex.name === 'thenCompose';
        const type = isFlat && gives.type.k === 'named' ? gives.type.args?.[0] : gives.type;
        return type && as({ k: 'named', name, args: [pinned(type, gives.place)] });
      }
      return ex.name === 'collect' || ex.name === 'reduce' ? undefined : { k: 'elsewhere' };
    }
    // Without a word about what's in it, nothing more can be said.
    return HOLDS_ONE.test(name) || HOLDS_TWO.test(name) ? undefined : { k: 'elsewhere' };
  }
  /** What a lambda is given: the teas, in `teas.forEach(tea -> ...)`. */
  private handed(ex: Extract<Ex, { k: 'given' }>, place: Place, chain: number): Value | undefined {
    const { call, arg, at } = ex;
    const of = call.of && this.evaluate(call.of, place, chain + 1);
    const made =
      of?.k === 'value'
        ? this.typeOf(of.type, of.place, 0)
        : of?.k === 'class'
          ? { type: of.type, given: new Map<string, Ty>() }
          : undefined;
    if (made || !call.of) {
      const found: Found[] = [];
      if (made) this.methods(made.type, made.given, call.name, 0, found);
      else {
        for (
          let own = place.type && this.byId.get(place.type);
          own && found.length === 0;
          own = own.outer && this.byId.get(own.outer)
        )
          this.methods(own, new Map(), call.name, 0, found);
      }
      const count = Math.max(call.args.length, arg + 1);
      const fits = found.filter(({ method }) => method.takes.length === count || call.args.length === 0);
      const [only] = fits;
      const takes =
        only && (fits.length === 1 || call.args.length === 0) ? only.method.takes[arg] : undefined;
      if (!only || !takes) return undefined;
      const type = filled(takes, only.given);
      const home = this.placeOf(only.type);
      const wanted = this.typeOf(type, home, 1);
      const described = wanted?.type.methods.filter((method) => !method.id) ?? [];
      if (wanted && described.length === 1 && described[0]) {
        const given = described[0].takes[at];
        return given && { k: 'value', type: filled(given, wanted.given), place: this.placeOf(wanted.type) };
      }
      const given =
        type.k === 'named' && /(Function|Consumer|Predicate|Operator)$/.test(type.name)
          ? type.args
          : undefined;
      const one = given?.[Math.min(at, given.length - 1)];
      return one && one.k !== 'param' ? { k: 'value', type: one, place: home } : undefined;
    }
    if (of?.k !== 'value' || of.type.k !== 'named') return undefined;
    const { name, args = [] } = of.type;
    const home = of.type.at ?? of.place;
    if (HOLDS_TWO.test(name) && args.length === 2) {
      const isValueFirst = call.name === 'merge';
      const type = args[isValueFirst ? 1 : at];
      return type && at < 2 ? { k: 'value', type, place: home } : undefined;
    }
    if (!HOLDS_ONE.test(name) || args.length !== 1 || !args[0]) return undefined;
    const isOwn =
      /^(forEach|forEachOrdered|filter|map|flatMap|mapToInt|mapToLong|mapToDouble|anyMatch|allMatch|noneMatch|removeIf|ifPresent|ifPresentOrElse|peek|sort|sorted|min|max|takeWhile|dropWhile|replaceAll|thenApply|thenAccept|thenCompose|whenComplete|forEachRemaining|updateAndGet|getAndUpdate|toMap)$/;
    if (!isOwn.test(call.name) || (call.name === 'whenComplete' && at > 0)) return undefined;
    return { k: 'value', type: args[0], place: home };
  }

  // Wires

  links(path: ProjectPath): FileLinks {
    this.index();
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
      const place: Place = { file: path, type: use.type };
      const wire = (to: SymbolId, kind: FileLinks['wires'][number]['kind'], sure = true) => {
        linked = true;
        if (to !== use.from) links.wires.push({ from: use.from, to, kind, site: use.site, sure });
      };
      const { ex } = use;
      if (ex.k === 'call' || ex.k === 'method') {
        const { found, of } =
          ex.k === 'call'
            ? { of: undefined, ...this.called(ex, place, 0) }
            : { of: undefined, ...this.reference(ex, place, 0) };
        for (const { method, type } of found.slice(0, 3)) {
          if (method.id) wire(method.id, ex.k === 'call' ? 'calls' : 'uses', found.length === 1);
          else {
            linked = true;
            links.through.push({
              from: use.from,
              member: memberOf(type, method),
              kind: use.kind,
              site: use.site,
            });
          }
        }
        if (found.length === 0 && !of && ex.k === 'call' && ex.of) {
          const guess = this.byName(ex);
          if (guess) wire(guess, 'calls', false);
        }
        continue;
      }
      if (ex.k === 'typed' || ex.k === 'new') {
        const made = this.typeOf(ex.type, place);
        if (made) wire(made.type.id, use.kind);
        continue;
      }
      const value = this.evaluate(ex, place);
      if (value?.k === 'class') wire(value.type.id, 'uses');
    }
    for (const type of module?.types ?? []) this.describe(type, links);
    return links;
  }
  /** Which of its methods make real what an interface describes. */
  private describe(type: JavaType, links: FileLinks) {
    if (type.kind === 'interface') return;
    const seen = new Set<JavaType>();
    const visit = (at: JavaType, depth: number) => {
      if (seen.has(at) || depth > DEEPEST) return;
      seen.add(at);
      for (const method of at.kind === 'interface' ? at.methods : []) {
        if (method.id) continue;
        const own = type.methods.find(
          (m) => m.id && m.name === method.name && m.takes.length === method.takes.length,
        );
        if (own?.id) links.gives.push({ member: memberOf(at, method), box: own.id });
      }
      for (const above of this.above(at, new Map(), 0)) if (!('k' in above)) visit(above.type, depth + 1);
    };
    visit(type, 0);
  }
  /** `shelf.restock()` when nothing says what `shelf` is: a method that only one class has. */
  private byName(ex: Extract<Ex, { k: 'call' }>): SymbolId | undefined {
    if (!this.byMethod) {
      this.byMethod = new Map();
      for (const type of this.byId.values()) {
        for (const { id, name, takes } of type.methods) {
          if (!id || name === 'constructor') continue;
          const key = `${name}/${takes.length}`;
          this.byMethod.set(key, [...(this.byMethod.get(key) ?? []), id]);
        }
      }
    }
    if (COMMON.has(ex.name)) return undefined;
    const found = this.byMethod.get(`${ex.name}/${ex.args.length}`) ?? [];
    return found.length === 1 ? found[0] : undefined;
  }
}

const NO_TYPE: Ty = { k: 'unknown' };
const SIZES = ['byte', 'short', 'char', 'int', 'long', 'float', 'double'];
const BOXED: Record<string, string> = {
  int: 'Integer',
  long: 'Long',
  char: 'Character',
  boolean: 'Boolean',
  double: 'Double',
  float: 'Float',
  byte: 'Byte',
  short: 'Short',
};
/** Classes nothing extends, so another name can't be meant. */
const FINAL = new Set(['String', 'Class', ...Object.values(BOXED)]);
const SUPERS: Record<string, string[]> = {
  String: ['CharSequence', 'Comparable'],
  Integer: ['Number', 'Comparable'],
  Long: ['Number', 'Comparable'],
  Double: ['Number', 'Comparable'],
  Float: ['Number', 'Comparable'],
};
const isPlain = (name: string) => SIZES.includes(name) || name === 'boolean';
const memberOf = (type: JavaType, method: JavaMethod) => `${type.id}.${method.name}/${method.takes.length}`;

/** The last word of a type's name. */
function nameOf(type: Ty): string {
  if (type.k === 'list') return nameOf(type.of);
  if (type.k === 'param') return type.limit ? nameOf(type.limit) : 'Object';
  return type.k === 'unknown' ? '' : (type.name.split('.').pop() ?? type.name);
}
function usesParam(type: Ty, params: string[]): boolean {
  if (type.k === 'param') return params.includes(type.name);
  if (type.k === 'list') return usesParam(type.of, params);
  return type.k === 'named' && Boolean(type.args?.some((arg) => usesParam(arg, params)));
}
/** Puts what was given in place of `T`. */
function filled(type: Ty, given: Map<string, Ty>): Ty {
  if (given.size === 0) return type;
  switch (type.k) {
    case 'param':
      return given.get(type.name) ?? type;
    case 'list':
      return { k: 'list', of: filled(type.of, given) };
    case 'named':
      return type.args ? { ...type, args: type.args.map((arg) => filled(arg, given)) } : type;
    default:
      return type;
  }
}
/** Remembers where a type was written, before it's put into code of another place. */
function pinned(type: Ty, place: Place): Ty {
  if (type.k === 'list') return { k: 'list', of: pinned(type.of, place) };
  if (type.k !== 'named') return type;
  return { ...type, at: type.at ?? place, args: type.args?.map((arg) => pinned(arg, place)) };
}
