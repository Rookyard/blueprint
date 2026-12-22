/** Follows Swift names across files, by the types that Swift code writes down or makes. */
import type { ProjectPath, SymbolId } from '../../../shared';
import type { FileLinks } from '../links';
import type {
  Arg,
  Ex,
  SwiftFunction,
  SwiftModule,
  SwiftTaken,
  SwiftType,
  SwiftUse,
  SwiftValue,
  Ty,
} from './read';

/** Where something was written, because that decides what its names mean. */
interface Place {
  file: ProjectPath;
  /** Place in `types` of the type around it. */
  type?: number;
}
/** A type with everything its extensions add. */
interface Whole {
  name: string;
  /** Missing for a type from outside, like `String`, that the project only adds something to. */
  main?: { type: SwiftType; place: Place };
  pieces: Array<{ type: SwiftType; place: Place }>;
}
type Given = Record<string, Value | undefined>;
type Value =
  /** One of a type. */
  | { k: 'is'; whole: Whole; given?: Given }
  /** The type itself: `Tea` in `Tea.make()`. */
  | { k: 'type'; whole: Whole }
  | { k: 'list'; of?: Value }
  | { k: 'map'; key?: Value; value?: Value }
  | { k: 'fn'; gives?: Value; takes?: Array<Value | undefined> }
  /** From Swift itself or a package, so certainly not one of the project's types. */
  | { k: 'elsewhere'; name?: string };
interface Found {
  fn: SwiftFunction;
  place: Place;
  given?: Given;
  whole?: Whole;
}

const DEEPEST = 12;
const LONGEST_CHAIN = 300;
const LISTS =
  /^(Array|Set|ArraySlice|ContiguousArray|AnyCollection|AnySequence|IdentifiedArrayOf|FetchedResults|AsyncStream|AsyncThrowingStream)$/;
/** Wrappers that are as good as what's in them. */
const COATS =
  /^(Optional|Binding|State|Published|ObservedObject|StateObject|Bindable|Result|Task|Query|Observable)$/;
const HANDS_OUT =
  /^(first|last|randomElement|min|max|popLast|popFirst|removeFirst|removeLast|remove|next|element)$/;
const STAYS =
  /^(filter|sorted|reversed|prefix|suffix|dropFirst|dropLast|shuffled|lazy|union|intersection|subtracting|drop|removingDuplicates)$/;
const GOES_THROUGH =
  /^(forEach|map|flatMap|compactMap|filter|first|last|contains|allSatisfy|sorted|sort|min|max|removeAll|firstIndex|lastIndex|partition|prefix|drop|count|sink|onReceive)$/;
/** Methods too common to say anything by their name alone. */
const COMMON = new Set(
  `add append apply body build cancel clear close configure contains copy count create decode delete dismiss
  encode end execute fetch filter find first forEach get handle hash hide index init insert load make map next
  open parse perform process read refresh reload remove removeAll replace request reset resolve resume run save
  send set setup show sort start stop store submit toggle update validate value wait write`.split(/\s+/),
);
const NOTHING: Value = { k: 'elsewhere' };

/** `Models` for `Packages/Models/Sources/Models/Tea.swift`. Files without one belong to the app itself. */
export const moduleOf = (path: ProjectPath): string =>
  /(?:^|\/)(?:Sources|Tests)\/([^/]+)\//.exec(path)?.[1] ?? '';

export class SwiftProject {
  readonly modules = new Map<ProjectPath, SwiftModule>();
  private types: Map<string, Whole[]> | undefined;
  /** `String`, with what the project adds to it. */
  private outside = new Map<string, Whole>();
  private byPiece = new Map<SwiftType, Whole>();
  private functions = new Map<string, Found[]>();
  private values = new Map<string, Array<{ value: SwiftValue; place: Place }>>();
  private aliases = new Map<string, Array<{ type: Ty; place: Place }>>();
  private byName = new Map<string, Found[]>();
  private names = new Set<string>();
  /** What was worked out already, for the file being looked at. */
  private said = new Map<Ex, Value | undefined>();

  set(module: SwiftModule) {
    this.modules.set(module.path, module);
    this.types = undefined;
  }
  remove(path: ProjectPath) {
    if (this.modules.delete(path)) this.types = undefined;
  }
  private index(): Map<string, Whole[]> {
    if (this.types) return this.types;
    const types = new Map<string, Whole[]>();
    this.types = types;
    for (const map of [this.outside, this.byPiece, this.functions, this.values, this.aliases, this.byName])
      map.clear();
    this.names.clear();
    this.said.clear();
    const more: Array<{ type: SwiftType; place: Place }> = [];
    const push = <T>(map: Map<string, T[]>, name: string, one: T) => {
      const list = map.get(name);
      if (list) list.push(one);
      else map.set(name, [one]);
    };
    for (const module of this.modules.values()) {
      const place: Place = { file: module.path };
      this.names.add(moduleOf(module.path));
      for (const [index, type] of module.types.entries()) {
        const piece = { type, place: { file: module.path, type: index } };
        if (type.kind === 'extension') more.push(piece);
        else {
          const whole: Whole = { name: type.name, main: piece, pieces: [piece] };
          push(types, type.name, whole);
          this.byPiece.set(type, whole);
        }
        for (const [name, to] of Object.entries(type.aliases))
          push(this.aliases, `${type.name}.${name}`, { type: to, place: piece.place });
      }
      for (const fn of module.functions) push(this.functions, fn.name, { fn, place });
      for (const [name, value] of Object.entries(module.values)) push(this.values, name, { value, place });
      for (const [name, type] of Object.entries(module.aliases)) push(this.aliases, name, { type, place });
    }
    for (const piece of more) {
      let whole = this.look(piece.type.name, { file: piece.place.file });
      if (!whole) {
        whole = this.outside.get(piece.type.name) ?? { name: piece.type.name, pieces: [] };
        this.outside.set(whole.name, whole);
      }
      whole.pieces.push(piece);
      this.byPiece.set(piece.type, whole);
    }
    for (const [type, whole] of this.byPiece) {
      const piece = whole.pieces.find((one) => one.type === type);
      for (const fn of piece ? type.functions : [])
        if (fn.id && fn.name !== 'init') push(this.byName, fn.name, { fn, place: piece!.place, whole });
    }
    return types;
  }
  /** Of things with the same name: the one in this module, then one it imports, then the closest. */
  private closest<T>(
    all: T[] | undefined,
    from: ProjectPath,
    placeOf: (one: T) => ProjectPath,
  ): T | undefined {
    if (!all || all.length < 2) return all?.[0];
    const imports = this.modules.get(from)?.imports ?? [];
    const own = moduleOf(from);
    const score = (one: T) => {
      const path = placeOf(one);
      const name = moduleOf(path);
      let shared = 0;
      while (shared < path.length && path[shared] === from[shared]) shared++;
      return (path === from ? 4000 : 0) + (name === own ? 2000 : imports.includes(name) ? 1000 : 0) + shared;
    };
    return all.reduce((best, one) => (score(one) > score(best) ? one : best));
  }

  importsOf(module: SwiftModule): { imports: ProjectPath[]; packages: string[] } {
    this.index();
    const imports = new Set<ProjectPath>();
    // Files of one module see each other without a word about it.
    for (const [index, type] of module.types.entries()) {
      const whole = this.byPiece.get(type);
      if (type.kind === 'extension' && whole?.main) imports.add(whole.main.place.file);
      for (const at of type.supers) {
        const above = this.valueOf(at, { file: module.path, type: type.outer ?? index });
        if (above?.k === 'is' && above.whole.main) imports.add(above.whole.main.place.file);
      }
    }
    imports.delete(module.path);
    return { imports: [...imports], packages: module.imports.filter((name) => !this.names.has(name)) };
  }

  // Types

  private typeAt(place: Place): SwiftType | undefined {
    return place.type === undefined ? undefined : this.modules.get(place.file)?.types[place.type];
  }
  private exact(name: string, from: ProjectPath): Whole | undefined {
    return this.closest(this.index().get(name), from, (whole) => whole.main?.place.file ?? '');
  }
  /** What a name means at a place: a type inside of one around it, or one of its own. */
  private look(name: string, place: Place): Whole | undefined {
    const parts = name.split('.');
    // `Models.Tea` says which module it's from.
    if (parts.length > 1 && this.names.has(parts[0] ?? '') && !this.exact(parts[0] ?? '', place.file))
      parts.shift();
    const full = parts.join('.');
    for (
      let at = this.typeAt(place);
      at;
      at = at.outer === undefined ? undefined : this.typeAt({ ...place, type: at.outer })
    ) {
      const around = at.name.split('.');
      for (let i = around.length; i > 0; i--) {
        const found = this.exact([...around.slice(0, i), full].join('.'), place.file);
        if (found) return found;
      }
    }
    return this.exact(full, place.file);
  }
  private aliasOf(name: string, place: Place) {
    for (
      let at = this.typeAt(place);
      at;
      at = at.outer === undefined ? undefined : this.typeAt({ ...place, type: at.outer })
    ) {
      const found = this.closest(this.aliases.get(`${at.name}.${name}`), place.file, (one) => one.place.file);
      if (found) return found;
    }
    return this.closest(this.aliases.get(name), place.file, (one) => one.place.file);
  }

  /** What something of a written type is. */
  private valueOf(type: Ty | undefined, place: Place, given?: Given, depth = 0): Value | undefined {
    if (!type || depth > DEEPEST) return undefined;
    const next = (one: Ty | undefined) => this.valueOf(one, place, given, depth + 1);
    switch (type.k) {
      case 'list':
        return { k: 'list', of: next(type.of) };
      case 'map':
        return { k: 'map', key: next(type.key), value: next(type.value) };
      case 'fn':
        return { k: 'fn', gives: next(type.gives), takes: type.takes.map(next) };
      case 'named':
        return this.named(type, place, given, depth);
      default:
        return undefined;
    }
  }
  private named(
    { name, args }: Extract<Ty, { k: 'named' }>,
    place: Place,
    given: Given | undefined,
    depth: number,
  ): Value | undefined {
    const filled = given && Object.hasOwn(given, name) ? given[name] : undefined;
    if (filled) return filled;
    const around = this.typeAt(place);
    if (name === 'Self' && around) return this.self(place);
    if (around && Object.hasOwn(around.params, name)) {
      const limit = around.params[name];
      return limit?.k === 'named' && limit.name === name
        ? undefined
        : this.valueOf(limit, place, given, depth + 1);
    }
    const next = (one: Ty | undefined) => this.valueOf(one, place, given, depth + 1);
    const whole = this.look(name, place);
    if (whole) {
      const params = Object.keys(whole.main?.type.params ?? {});
      if (params.length === 0 || !args) return { k: 'is', whole };
      return { k: 'is', whole, given: Object.fromEntries(params.map((param, i) => [param, next(args[i])])) };
    }
    const alias = this.aliasOf(name, place);
    if (alias) return this.valueOf(alias.type, alias.place, undefined, depth + 1);
    if (LISTS.test(name)) return { k: 'list', of: next(args?.[0]) };
    if (name === 'Dictionary') return { k: 'map', key: next(args?.[0]), value: next(args?.[1]) };
    if (COATS.test(name) && args?.[0]) return next(args[0]);
    return { k: 'elsewhere', name };
  }
  private self(place: Place): Value | undefined {
    const type = this.typeAt(place);
    const whole = type && this.byPiece.get(type);
    if (!whole) return undefined;
    return whole.main ? { k: 'is', whole } : { k: 'elsewhere', name: whole.name };
  }
  /** What it extends and follows, closest first. */
  private *above(whole: Whole, given: Given | undefined, depth: number) {
    for (const { type, place } of whole.pieces) {
      for (const at of type.supers) {
        const above = this.valueOf(at, { file: place.file, type: type.outer }, given, depth + 1);
        if (above?.k === 'is') yield { whole: above.whole, given: above.given };
        else {
          const added = at.k === 'named' ? this.outside.get(at.name) : undefined;
          if (added) yield { whole: added, given: undefined };
        }
      }
    }
  }

  // Members

  private functionsOf(
    whole: Whole,
    name: string,
    given: Given | undefined,
    found: Found[] = [],
    seen = new Set<Whole>(),
    depth = 0,
  ): Found[] {
    if (seen.has(whole) || depth > DEEPEST) return found;
    seen.add(whole);
    for (const { type, place } of whole.pieces) {
      for (const fn of type.functions) if (fn.name === name) found.push({ fn, place, given, whole });
    }
    if (name !== 'init' || found.length === 0) {
      for (const above of this.above(whole, given, depth))
        this.functionsOf(above.whole, name, above.given, found, seen, depth + 1);
    }
    return found;
  }
  private valueIn(
    whole: Whole,
    name: string,
    given: Given | undefined,
    seen = new Set<Whole>(),
    depth = 0,
  ): { value: SwiftValue; place: Place; given?: Given } | undefined {
    if (seen.has(whole) || depth > DEEPEST) return undefined;
    seen.add(whole);
    for (const { type, place } of whole.pieces) {
      if (Object.hasOwn(type.values, name) && type.values[name])
        return { value: type.values[name], place, given };
    }
    for (const above of this.above(whole, given, depth)) {
      const found = this.valueIn(above.whole, name, above.given, seen, depth + 1);
      if (found) return found;
    }
    return undefined;
  }

  /** Which of what it takes each given thing is for. Nothing when they don't go together. */
  private match(takes: SwiftTaken[], args: Arg[]): number[] | undefined {
    const spots: number[] = [];
    let at = 0;
    for (const [index, taken] of takes.entries()) {
      const arg = args[at];
      if (arg && !arg.isTrailing && arg.label === taken.label) {
        spots.push(index);
        at++;
        while (taken.isRest && args[at] && !args[at]!.isTrailing && args[at]!.label === undefined) {
          spots.push(index);
          at++;
        }
        continue;
      }
      if (
        arg?.isTrailing &&
        (arg.label ? arg.label === taken.label : !taken.isOptional || taken.type.k === 'fn')
      ) {
        spots.push(index);
        at++;
        continue;
      }
      if (!taken.isOptional && !taken.isRest) return undefined;
    }
    return at === args.length ? spots : undefined;
  }
  private pick(found: Found[], args: Arg[], place: Place, chain: number): Found[] {
    let fits = found.filter(({ fn }) => this.match(fn.takes, args));
    if (fits.length > 1) {
      const scored = fits.map((one) => ({ one, score: this.fit(one, args, place, chain) }));
      const best = Math.max(...scored.map(({ score }) => score));
      fits = scored.filter(({ score }) => score === best).map(({ one }) => one);
    }
    // The one that's only described says nothing new next to a real one of the same type.
    const real = fits.filter(({ fn }) => fn.id);
    const [first] = fits;
    // The same function again further up is the one that was replaced.
    const own = fits.filter(({ whole }) => whole === first?.whole);
    if (first?.fn.id && own.length < fits.length) return own;
    return real.length === fits.length ? fits : first?.fn.id ? real : fits.slice(0, 1);
  }
  /** Swift lets functions differ only in what they take. */
  private fit(one: Found, args: Arg[], place: Place, chain: number): number {
    const spots = this.match(one.fn.takes, args) ?? [];
    let score = 0;
    for (const [i, spot] of spots.entries()) {
      const takes = one.fn.takes[spot]?.type;
      const arg = args[i];
      if (!takes || !arg || arg.ex.k === 'lambda') continue;
      const wanted = this.valueOf(takes, one.place, one.given);
      const is = this.evaluate(arg.ex, place, chain + 1);
      if (!wanted || !is) continue;
      if (wanted.k !== is.k) score -= wanted.k === 'elsewhere' && !wanted.name ? 0 : 1;
      else if (wanted.k === 'is' && is.k === 'is') score += wanted.whole === is.whole ? 2 : -0.5;
      else if (wanted.k === 'elsewhere' && is.k === 'elsewhere' && wanted.name && is.name)
        score += wanted.name === is.name ? 2 : -0.5;
    }
    return score;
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
  private kept(found: { value: SwiftValue; place: Place; given?: Given } | undefined, chain: number) {
    if (!found) return undefined;
    const { value, place, given } = found;
    if (value.type) return this.valueOf(value.type, place, given);
    return value.from && this.evaluate(value.from, place, chain + 1);
  }
  private work(ex: Ex, place: Place, chain: number): Value | undefined {
    const next = (one: Ex) => this.evaluate(one, place, chain + 1);
    switch (ex.k) {
      case 'typed':
        return this.valueOf(ex.type, place);
      case 'self':
        return this.self(place);
      case 'super': {
        const type = this.typeAt(place);
        const whole = type && this.byPiece.get(type);
        const [first] = whole ? [...this.above(whole, undefined, 0)] : [];
        return first ? { k: 'is', ...first } : NOTHING;
      }
      case 'list':
        return { k: 'list', of: next(ex.of) };
      case 'name':
        return this.nameAt(ex.name, place, chain);
      case 'select': {
        const of = next(ex.of);
        if (!of) return undefined;
        if (of.k === 'type' || of.k === 'is') {
          const kept = this.valueIn(of.whole, ex.name, of.k === 'is' ? of.given : undefined);
          if (kept) return this.kept(kept, chain);
          if (of.k === 'type') {
            const inner = this.look(`${of.whole.name}.${ex.name}`, place);
            if (inner) return { k: 'type', whole: inner };
            const isCase = of.whole.main?.type.cases[ex.name] || /^(shared|default|init)$/.test(ex.name);
            return isCase ? { k: 'is', whole: of.whole } : undefined;
          }
          // Swift hands these out for everything that can be watched.
          return ex.name === 'wrappedValue' ? of : undefined;
        }
        if (of.k === 'list') return HANDS_OUT.test(ex.name) ? of.of : STAYS.test(ex.name) ? of : NOTHING;
        if (of.k === 'map') {
          if (ex.name === 'values') return { k: 'list', of: of.value };
          return ex.name === 'keys' ? { k: 'list', of: of.key } : NOTHING;
        }
        if (of.k === 'elsewhere' && this.names.has(of.name ?? '')) {
          const whole = this.look(ex.name, place);
          if (whole) return { k: 'type', whole };
        }
        const added = of.k === 'elsewhere' && of.name ? this.outside.get(of.name) : undefined;
        const kept = added && this.valueIn(added, ex.name, undefined);
        return kept ? this.kept(kept, chain) : NOTHING;
      }
      case 'index': {
        const of = next(ex.of);
        if (of?.k === 'list') return of.of;
        if (of?.k === 'map') return of.value;
        if (of?.k !== 'is') return undefined;
        const [only] = this.functionsOf(of.whole, 'subscript', of.given);
        return only && this.valueOf(only.fn.gives, only.place, only.given);
      }
      case 'each': {
        const of = next(ex.of);
        return of?.k === 'list' ? of.of : undefined;
      }
      case 'either':
        return next(ex.a) ?? next(ex.b);
      case 'lambda':
        return { k: 'fn', gives: ex.gives && next(ex.gives) };
      case 'held': {
        const of = next(ex.of);
        if (of?.k !== 'is' || !of.whole.main) return undefined;
        const { type, place: home } = of.whole.main;
        return this.valueOf(type.cases[ex.name]?.[ex.at], home, of.given);
      }
      case 'given':
        return this.handed(ex, place, chain + 1);
      case 'call':
        return this.result(ex, place, chain + 1);
      default:
        return undefined;
    }
  }
  private nameAt(name: string, place: Place, chain: number): Value | undefined {
    const kept = this.around(place, (whole) => this.valueIn(whole, name, undefined));
    if (kept) return this.kept(kept, chain);
    const top = this.closest(this.values.get(name), place.file, (one) => one.place.file);
    if (top) return this.kept(top, chain);
    if (name === 'Self') {
      const type = this.typeAt(place);
      const whole = type && this.byPiece.get(type);
      return whole && { k: 'type', whole };
    }
    const whole = this.look(name, place);
    if (whole) return { k: 'type', whole };
    const alias = this.aliasOf(name, place);
    const meant = alias && this.valueOf(alias.type, alias.place);
    if (meant?.k === 'is') return { k: 'type', whole: meant.whole };
    return { k: 'elsewhere', name };
  }
  /** Asks the type around a place, then the one around that. */
  private around<T>(place: Place, ask: (whole: Whole) => T | undefined): T | undefined {
    for (
      let type = this.typeAt(place);
      type;
      type = type.outer === undefined ? undefined : this.typeAt({ ...place, type: type.outer })
    ) {
      const whole = this.byPiece.get(type);
      const found = whole && ask(whole);
      if (found) return found;
    }
    return undefined;
  }

  /** Which functions a call can mean, or which type it makes. `of` is what it was called on. */
  private called(
    ex: Extract<Ex, { k: 'call' }>,
    place: Place,
    chain: number,
  ): { found: Found[]; makes?: Value; of?: Value; isGuess?: boolean } {
    this.index();
    const { fn, args } = ex;
    if (fn.k === 'name') {
      const own = this.around(place, (whole) => {
        const right = this.pick(this.functionsOf(whole, fn.name, undefined), args, place, chain);
        return right.length > 0 ? right : undefined;
      });
      if (own) return { found: own };
      const tops = this.functions.get(fn.name);
      if (tops) {
        const right = this.pick(tops, args, place, chain);
        const near = this.closest(right, place.file, (one) => one.place.file);
        const all = right.filter((one) => one.place.file === near?.place.file);
        if (all.length > 0) return { found: all };
      }
      const value = this.nameAt(fn.name, place, chain);
      return value?.k === 'type' ? { found: [], makes: value } : { found: [], of: value };
    }
    if (fn.k !== 'select') return { found: [], of: this.evaluate(fn, place, chain + 1) };
    const of = this.evaluate(fn.of, place, chain + 1);
    if (of?.k === 'type') {
      if (fn.name === 'init') return { found: [], makes: of };
      const inner = this.look(`${of.whole.name}.${fn.name}`, place);
      if (inner?.name === `${of.whole.name}.${fn.name}`)
        return { found: [], makes: { k: 'type', whole: inner } };
    }
    if (of?.k === 'type' || of?.k === 'is') {
      const all = this.functionsOf(of.whole, fn.name, of.k === 'is' ? of.given : undefined);
      const right = this.pick(all, args, place, chain);
      if (right.length > 0) return { found: right };
      const isCase = of.k === 'type' && of.whole.main && Object.hasOwn(of.whole.main.type.cases, fn.name);
      if (isCase) return { found: [], of: { k: 'is', whole: of.whole } };
      const kept = this.valueIn(of.whole, fn.name, undefined);
      if (kept) return { found: [], of: this.kept(kept, chain) };
    }
    if (of?.k === 'elsewhere' && of.name && this.names.has(of.name)) {
      const whole = this.look(fn.name, place);
      if (whole) return { found: [], makes: { k: 'type', whole } };
    }
    // What the project adds to a type from outside: `"tea".shouted()`, `Text("Tea").card()`.
    const name =
      of?.k === 'elsewhere'
        ? of.name
        : of?.k === 'list'
          ? 'Array'
          : of?.k === 'map'
            ? 'Dictionary'
            : undefined;
    const added = name ? this.outside.get(name) : undefined;
    const right = added ? this.pick(this.functionsOf(added, fn.name, undefined), args, place, chain) : [];
    if (right.length > 0) return { found: right };
    const isKnown =
      of?.k === 'is' && of.whole.main?.type.isScreen === false && of.whole.main.type.kind !== 'protocol';
    const likely = isKnown ? undefined : this.guess(fn.name, args, of);
    return likely ? { found: [likely], of, isGuess: true } : { found: [], of };
  }
  /** `shelf.restock()` when nothing says what `shelf` is: a function that only one type has. */
  private guess(name: string, args: Arg[], of: Value | undefined): Found | undefined {
    const all = (this.byName.get(name) ?? []).filter(({ fn }) => this.match(fn.takes, args));
    const [only] = all;
    if (!only || all.length > 1) return undefined;
    const isAdded = !only.whole?.main;
    // On something from outside only what was added to things from outside can be meant.
    if (of && !isAdded) return undefined;
    return COMMON.has(name) ? undefined : only;
  }

  private result(ex: Extract<Ex, { k: 'call' }>, place: Place, chain: number): Value | undefined {
    const { found, makes, of } = this.called(ex, place, chain);
    const [only] = found;
    if (only) {
      const gives = this.valueOf(only.fn.gives, only.place, this.givenBy(only, ex.args, place, chain));
      // `func card() -> some View` is still a view after it.
      return gives ?? (only.fn.gives.k === 'unknown' ? NOTHING : undefined);
    }
    if (makes?.k === 'type') return { k: 'is', whole: makes.whole };
    if (of?.k === 'fn') return of.gives;
    if (ex.fn.k === 'name') return of?.k === 'elsewhere' ? of : undefined;
    if (ex.fn.k !== 'select') return undefined;
    const on = this.evaluate(ex.fn.of, place, chain + 1);
    const { name } = ex.fn;
    if (on?.k === 'list') {
      if (HANDS_OUT.test(name)) return on.of;
      if (STAYS.test(name)) return on;
      const lambda = ex.args[0] && this.evaluate(ex.args[0].ex, place, chain + 1);
      const gives = lambda?.k === 'fn' ? lambda.gives : undefined;
      if (name === 'map') return { k: 'list', of: gives };
      if (/^(flatMap|compactMap)$/.test(name)) return gives?.k === 'list' ? gives : { k: 'list', of: gives };
      return NOTHING;
    }
    if (on?.k === 'map') return NOTHING;
    if (on?.k === 'type' && of?.k === 'is') return of;
    if (on?.k === 'elsewhere') {
      // `Text("Tea").padding().bold()` stays what it was.
      return on.name && /^[A-Z]/.test(on.name) ? { k: 'elsewhere' } : NOTHING;
    }
    return undefined;
  }
  /** `T`, as what was given for it says. */
  private givenBy(one: Found, args: Arg[], place: Place, chain: number): Given | undefined {
    const names = Object.keys(one.fn.params);
    if (names.length === 0) return one.given;
    const given: Given = { ...one.given };
    const spots = this.match(one.fn.takes, args) ?? [];
    for (const name of names) {
      const limit = one.fn.params[name];
      given[name] = limit && limit.k !== 'unknown' ? this.valueOf(limit, one.place, one.given) : NOTHING;
      for (const [i, spot] of spots.entries()) {
        const type = one.fn.takes[spot]?.type;
        const arg = args[i];
        if (!arg || !type) continue;
        const value = this.evaluate(arg.ex, place, chain + 1);
        if (type.k === 'named' && type.name === name && value) given[name] = value;
        // `load(Tea.self)`, `[T]`, `() -> T`
        const inner =
          type.k === 'named' && type.args?.some((a) => a.k === 'named' && a.name === name)
            ? value
            : type.k === 'list' && type.of.k === 'named' && type.of.name === name && value?.k === 'list'
              ? value.of
              : type.k === 'fn' && type.gives.k === 'named' && type.gives.name === name && value?.k === 'fn'
                ? value.gives
                : undefined;
        if (inner) given[name] = inner;
      }
      const found = given[name];
      if (found?.k === 'type') given[name] = { k: 'is', whole: found.whole };
    }
    return given;
  }
  /** What a function between braces is given: the teas, in `teas.forEach { tea in }`. */
  private handed(ex: Extract<Ex, { k: 'given' }>, place: Place, chain: number): Value | undefined {
    const { call, arg, at } = ex;
    const { found, of, makes } = this.called(call, place, chain);
    const maker =
      makes?.k === 'type'
        ? this.pick(this.functionsOf(makes.whole, 'init', undefined), call.args, place, chain)
        : [];
    const [only] = found.length > 0 ? found : maker;
    if (only) {
      const spots = this.match(only.fn.takes, call.args) ?? [];
      const type = only.fn.takes[spots[arg] ?? arg]?.type;
      const wanted = this.valueOf(
        type,
        only.place,
        this.givenBy(only, call.args.slice(0, arg), place, chain),
      );
      return wanted?.k === 'fn' ? wanted.takes?.[at] : undefined;
    }
    if (call.fn.k === 'select') {
      const on = this.evaluate(call.fn.of, place, chain + 1);
      if (on?.k === 'list' && GOES_THROUGH.test(call.fn.name)) return on.of;
      return undefined;
    }
    // `ForEach(teas) { tea in }`, `List(teas) { tea in }`
    if (
      of?.k === 'elsewhere' &&
      /^(ForEach|List|Table|Picker|Chart|OutlineGroup|sheet)$/.test(of.name ?? '') &&
      at === 0
    ) {
      const first =
        call.args[0] && !call.args[0].isTrailing && this.evaluate(call.args[0].ex, place, chain + 1);
      return first && first.k === 'list' ? first.of : undefined;
    }
    return undefined;
  }

  // Wires

  links(path: ProjectPath): FileLinks {
    this.index();
    this.said.clear();
    const module = this.modules.get(path);
    const links: FileLinks = { wires: [], through: [], gives: [] };
    let linked = false;
    for (const use of module?.uses ?? []) {
      const place: Place = { file: path, type: use.type };
      // `Tea.make()` leads to `make`. That it goes through `Tea` says nothing new.
      if (use.isHead && linked && this.evaluate(use.ex, place)?.k === 'type') {
        linked = false;
        continue;
      }
      linked = this.link(use, place, links);
    }
    for (const type of module?.types ?? []) this.describe(type, links);
    return links;
  }
  private link(use: SwiftUse, place: Place, links: FileLinks): boolean {
    const wire = (to: SymbolId | undefined, kind: FileLinks['wires'][number]['kind'], sure = true) => {
      if (to && to !== use.from) links.wires.push({ from: use.from, to, kind, site: use.site, sure });
      return Boolean(to);
    };
    const to = ({ fn, whole }: Found, kind: 'calls' | 'uses', sure: boolean) => {
      if (fn.id) return wire(fn.id, kind, sure);
      if (!whole) return false;
      links.through.push({ from: use.from, member: memberOf(whole, fn), kind, site: use.site });
      return true;
    };
    const made = (whole: Whole) =>
      wire(whole.main?.type.id, whole.main?.type.isScreen ? 'renders' : 'creates');
    const { ex } = use;
    if (use.kind === 'extends') {
      const value = ex.k === 'typed' ? this.valueOf(ex.type, place) : undefined;
      return value?.k === 'is' && wire(value.whole.main?.type.id, 'extends');
    }
    if (ex.k === 'call') {
      const { found, makes, isGuess } = this.called(ex, place, 0);
      if (makes?.k === 'type') return made(makes.whole);
      for (const one of found.slice(0, 3)) to(one, 'calls', found.length === 1 && !isGuess);
      if (found.length > 0) return true;
      // Something kept that is called like a function has a box when it's worked out each time.
      return ex.fn.k === 'name' || ex.fn.k === 'select' ? this.keep(ex.fn, place, wire) : false;
    }
    if (ex.k !== 'name' && ex.k !== 'select') return false;
    if (this.keep(ex, place, wire)) return true;
    const value = this.evaluate(ex, place);
    if (value?.k === 'type') {
      // `Tea` in `teas.map(Tea.init)`
      return wire(value.whole.main?.type.id, 'uses');
    }
    if (value && value.k !== 'elsewhere') return false;
    // A function handed on without calling it: `Button("Add", action: add)`.
    const found =
      ex.k === 'name'
        ? (this.around(place, (whole) => {
            const all = this.functionsOf(whole, ex.name, undefined);
            return all.length > 0 ? all : undefined;
          }) ?? this.functions.get(ex.name))
        : this.membersOf(ex, place);
    const [only, ...others] = found ?? [];
    return only && others.length === 0 ? to(only, 'uses', true) : false;
  }
  private membersOf(ex: Extract<Ex, { k: 'select' }>, place: Place): Found[] {
    const of = this.evaluate(ex.of, place);
    return of?.k === 'is' || of?.k === 'type' ? this.functionsOf(of.whole, ex.name, undefined) : [];
  }
  /** A value with a box: one at the top of a file, or one that is worked out each time. */
  private keep(ex: Ex, place: Place, wire: (to: SymbolId | undefined, kind: 'uses') => boolean): boolean {
    if (ex.k === 'name') {
      const kept = this.around(place, (whole) => this.valueIn(whole, ex.name, undefined));
      if (kept) return wire(kept.value.id, 'uses');
      const top = this.closest(this.values.get(ex.name), place.file, (one) => one.place.file);
      return wire(top?.value.id, 'uses');
    }
    if (ex.k !== 'select') return false;
    const of = this.evaluate(ex.of, place);
    const whole =
      of?.k === 'is' || of?.k === 'type'
        ? of.whole
        : of?.k === 'elsewhere'
          ? this.outside.get(of.name ?? '')
          : undefined;
    return wire(whole && this.valueIn(whole, ex.name, undefined)?.value.id, 'uses');
  }
  /** Which of its functions make real what a protocol describes. */
  private describe(type: SwiftType, links: FileLinks) {
    const whole = this.byPiece.get(type);
    if (!whole) return;
    const seen = new Set<Whole>();
    const visit = (at: Whole, depth: number) => {
      if (seen.has(at) || depth > DEEPEST) return;
      seen.add(at);
      if (at.main?.type.kind === 'protocol') {
        for (const fn of at.main.type.functions) {
          const own = fn.id ? undefined : type.functions.find((one) => one.id && isSame(one, fn));
          if (own?.id) links.gives.push({ member: memberOf(at, fn), box: own.id });
        }
      }
      for (const above of this.above(at, undefined, 0)) visit(above.whole, depth + 1);
    };
    visit(whole, 0);
  }
}

const labelsOf = (fn: SwiftFunction) => fn.takes.map((taken) => `${taken.label ?? '_'}:`).join('');
const isSame = (a: SwiftFunction, b: SwiftFunction) => a.name === b.name && labelsOf(a) === labelsOf(b);
const memberOf = (whole: Whole, fn: SwiftFunction) =>
  `${whole.main?.type.id ?? whole.name}.${fn.name}(${labelsOf(fn)})`;
