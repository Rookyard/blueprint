/**
 * Pages, stylesheets and the scripts that use both, tied together: which rule styles this class, which
 * element this script takes hold of, what a page loads. A wire is only sure when the page or the
 * component says which stylesheet it means. By name alone, it's likely.
 */
import type { Location, Position, ProjectPath, SymbolId, WireKind } from '../../../shared';
import { baseName, folderOf } from '../../../shared';
import { isTestFile } from '../areas';
import type { FileLinks } from '../links';
import { Lines, shorten } from '../text';
import type { Page } from './page';
import type { Defined, Sheet, Span } from './sheet';
import type { ScriptUses } from './uses';

type Wires = FileLinks['wires'];
interface Known {
  text: string;
  lines: Lines;
  sheet?: Sheet;
  page?: Page;
  script?: ScriptUses;
  /** Names it gives and names it asks for, for finding who has to look again. */
  gives: Set<string>;
  asks: Set<string>;
}
/** One mention, and what it means. */
interface Mention extends Span {
  from: SymbolId;
  to: SymbolId;
  kind: WireKind;
  sure: boolean;
  /** There's a place to go to, and too little to go on for a wire. */
  isVague?: boolean;
  /** The very place, which can be deep inside of the box. */
  place?: { path: ProjectPath } & Span;
}
/** A file that another one brings along. */
type Loaded = Span & { to: ProjectPath; from: SymbolId; kind: WireKind; isStyle: boolean };
interface Target {
  path: ProjectPath;
  one: Defined;
  sure: boolean;
}

const MOST_LOADED = 300;
const isModule = (path: string) => /\.module\.\w+$/i.test(path);
const OUTSIDE = /^([a-z][a-z\d+.-]*:|\/\/|#|\?|javascript:|mailto:|tel:|data:)/i;

export class WebProject {
  private files = new Map<ProjectPath, Known>();
  private givers = new Map<string, Set<ProjectPath>>();
  private askers = new Map<string, Set<ProjectPath>>();
  /** Names that a change gave or took away, until someone asks who is affected. */
  private moved = new Map<ProjectPath, Set<string>>();
  private byName = new Map<string, Set<ProjectPath>>();
  private reached = new Map<ProjectPath, ProjectPath[]>();
  private loaded = new Map<ProjectPath, Loaded[]>();
  private common: ProjectPath[] | undefined;
  private loaders: Map<ProjectPath, ProjectPath[]> | undefined;

  setSheet(path: ProjectPath, text: string, sheet: Sheet) {
    const gives = new Set<string>();
    if (!isModule(path)) for (const [name, { box }] of sheet.classes) gives.add(`.${name}\n${box}`);
    for (const [name, { box }] of sheet.variables) gives.add(`${name}\n${box}`);
    for (const [name, { box }] of sheet.mixins) gives.add(`${name}()\n${box}`);
    for (const [name, { box }] of sheet.animations) gives.add(`@${name}\n${box}`);
    this.put(path, { text, lines: new Lines(text), sheet, gives, asks: new Set() });
  }
  setPage(path: ProjectPath, text: string, page: Page, script?: ScriptUses) {
    const gives = new Set([...page.byName.keys()].map((name) => `<${name}\n${path}`));
    const asks = new Set([...page.classes.map(({ name }) => `.${name}`), ...asked(script)]);
    this.put(path, { text, lines: new Lines(text), page, script, gives, asks });
  }
  setScript(path: ProjectPath, text: string, script: ScriptUses) {
    const known = this.files.get(path);
    if (known?.script && known.text === text) return;
    this.put(path, { text, lines: new Lines(text), script, gives: new Set(), asks: new Set(asked(script)) });
  }
  private put(path: ProjectPath, next: Known) {
    this.index(path, next);
    if (!this.files.has(path)) add(this.byName, baseName(path), path);
    this.files.set(path, next);
    this.forget();
  }
  remove(path: ProjectPath) {
    if (!this.files.has(path)) return;
    this.index(path, undefined);
    this.byName.get(baseName(path))?.delete(path);
    this.files.delete(path);
    this.forget();
  }
  private forget() {
    this.reached.clear();
    this.loaded.clear();
    this.loaders = undefined;
    this.common = undefined;
  }
  /** `gives` holds a name and the box behind it, so a rule that moved into another box counts too. */
  private index(path: ProjectPath, next: Known | undefined) {
    const before = this.files.get(path);
    const plain = (all: Set<string> | undefined) => new Set([...(all ?? [])].map(nameOnly));
    const was = plain(before?.gives);
    const is = plain(next?.gives);
    for (const name of was) if (!is.has(name)) this.givers.get(name)?.delete(path);
    for (const name of is) add(this.givers, name, path);
    for (const name of before?.asks ?? []) if (!next?.asks.has(name)) this.askers.get(name)?.delete(path);
    for (const name of next?.asks ?? []) add(this.askers, name, path);
    const moved = this.moved.get(path) ?? new Set<string>();
    for (const name of before?.gives ?? []) if (!next?.gives.has(name)) moved.add(nameOnly(name));
    for (const name of next?.gives ?? []) if (!before?.gives.has(name)) moved.add(nameOnly(name));
    if (moved.size > 0) this.moved.set(path, moved);
  }
  /** Scripts whose wires may be different now that these files changed. */
  usersOf(paths: ProjectPath[]): ProjectPath[] {
    const found = new Set<ProjectPath>();
    for (const path of paths) {
      for (const name of this.moved.get(path) ?? [])
        for (const user of this.askers.get(name) ?? []) found.add(user);
      this.moved.delete(path);
      const file = this.files.get(path);
      // What a page loads decides which rules its scripts mean.
      if (file?.page) for (const script of this.scriptsOf(path)) found.add(script);
    }
    return [...found];
  }

  // Paths

  private has(path: string | undefined): path is ProjectPath {
    return path !== undefined && this.files.has(path);
  }
  /** Where `/css/a.css`, `../a.css` and `{{ url_for('static', filename='a.css') }}` are. */
  private locate(from: ProjectPath, written: string, endings: string[] = ['']): ProjectPath | undefined {
    const template = /["']([^"'{}]+\.\w+)["']/.exec(/\{[{%]|<%|<\?/.test(written) ? written : '')?.[1];
    if (!template && /[{<$]/.test(written)) return undefined;
    const value = (template ?? written).replace(/[?#].*$/, '');
    if (!value || (!template && OUTSIDE.test(written.trim()))) return undefined;
    const folder = folderOf(from);
    const tries = (base: string) => {
      for (const ending of endings) {
        const path = joined(base, value, ending);
        if (this.has(path)) return path;
      }
      return undefined;
    };
    if (!template) {
      const near = value.startsWith('/') ? undefined : tries(folder);
      if (near) return near;
      if (value.startsWith('/') || !/^\.\.?\//.test(value)) {
        // From the top of the site, which can be any folder above the page.
        for (let at: string = folder; ; at = folderOf(at)) {
          for (const inside of ['', 'public', 'static', 'src', 'src/styles', 'styles'])
            for (const found of [tries(inside ? (at ? `${at}/${inside}` : inside) : at)])
              if (found) return found;
          if (at === '') break;
        }
      }
      if (!/^[@~/]|^\w/.test(value) || !value.includes('.')) return undefined;
    }
    const tail = value.replace(/^([@~]|\.\.?)?\/+/, '');
    const all = [...(this.byName.get(baseName(tail)) ?? [])].filter(
      (path) => path === tail || path.endsWith(`/${tail}`),
    );
    return all.length === 1 ? all[0] : undefined;
  }
  private sheetAt(from: ProjectPath, written: string): ProjectPath | undefined {
    if (/^(sass:|https?:|\/\/)/.test(written)) return undefined;
    const slash = written.lastIndexOf('/') + 1;
    const hidden = `${written.slice(0, slash)}_${written.slice(slash)}`;
    const endings = ['', '.scss', '.css', '.less', '/_index.scss', '/index.scss', '/index.css'];
    const plain = written.replace(/^~?@\//, '/src/').replace(/^~/, '');
    return this.locate(from, plain, endings) ?? this.locate(from, hidden, ['', '.scss', '.less']);
  }

  /** What a file loads, with where it's written. */
  private loadsOf(path: ProjectPath): Loaded[] {
    const known = this.loaded.get(path);
    if (known) return known;
    const found = this.readLoads(path);
    this.loaded.set(path, found);
    return found;
  }
  private readLoads(path: ProjectPath): Loaded[] {
    const file = this.files.get(path);
    const found: Loaded[] = [];
    const put = (
      to: ProjectPath | undefined,
      { start, end }: Span,
      from: SymbolId = path,
      kind: WireKind = 'uses',
    ) => {
      if (to && to !== path)
        found.push({ to, start, end, from, kind, isStyle: this.files.get(to)?.sheet !== undefined });
    };
    for (const one of file?.sheet?.imports ?? []) put(this.sheetAt(path, one.path), one);
    for (const one of file?.script?.sheets ?? []) put(this.sheetAt(path, one.path), one, one.from);
    for (const sheet of [...(file?.page?.styles ?? []), ...(file?.script?.styles ?? [])])
      for (const one of sheet.imports) put(this.sheetAt(path, one.path), one);
    for (const one of file?.page?.loads ?? []) {
      if (one.what === 'picture') continue;
      if (one.what === 'style') put(this.sheetAt(path, one.value), one);
      else if (one.what === 'layout')
        put(this.locate(path, one.value) ?? this.template(one.value), one, path, 'extends');
      else if (one.what === 'template')
        put(this.locate(path, one.value) ?? this.template(one.value), one, path, 'renders');
      else
        put(
          this.locate(
            path,
            one.value,
            one.what === 'script' ? [''] : ['', '.html', '/index.html', 'index.html'],
          ),
          one,
        );
    }
    return found;
  }
  private template(written: string): ProjectPath | undefined {
    const all = [...(this.byName.get(baseName(written)) ?? [])].filter((path) =>
      path.endsWith(`/${written}`),
    );
    return all.length === 1 ? all[0] : undefined;
  }
  importsOf(path: ProjectPath): ProjectPath[] {
    return [...new Set(this.loadsOf(path).map(({ to }) => to))];
  }
  /** Every stylesheet that a file brings along, also through other stylesheets and layouts. */
  private sheetsOf(path: ProjectPath): ProjectPath[] {
    const known = this.reached.get(path);
    if (known) return known;
    const found = new Set<ProjectPath>();
    const seen = new Set([path]);
    // The closest first. In a tangle of a thousand that all load each other, the far ones don't matter.
    for (const at of seen) {
      if (found.size > MOST_LOADED) break;
      for (const { to, isStyle, kind } of this.loadsOf(at)) {
        if (!isStyle && kind !== 'extends') continue;
        if (isStyle) found.add(to);
        seen.add(to);
      }
    }
    const all = [...found];
    this.reached.set(path, all);
    return all;
  }
  /** Pages that load a script themselves. */
  private pagesOf(path: ProjectPath): ProjectPath[] {
    if (!this.loaders) {
      this.loaders = new Map();
      for (const [page, { page: read }] of this.files) {
        if (!read) continue;
        for (const { to, isStyle } of this.loadsOf(page)) {
          if (!isStyle) this.loaders.set(to, [...(this.loaders.get(to) ?? []), page]);
        }
      }
    }
    return this.loaders.get(path) ?? [];
  }
  private scriptsOf(page: ProjectPath): ProjectPath[] {
    return this.loadsOf(page).flatMap(({ to }) => (this.files.get(to)?.script ? [to] : []));
  }

  // What a name means

  private inSheets(paths: ProjectPath[], find: (sheet: Sheet) => Defined | undefined): Target | undefined {
    for (const path of paths) {
      const sheet = this.files.get(path)?.sheet;
      const one = sheet && find(sheet);
      if (one) return { path, one, sure: true };
    }
    return undefined;
  }
  /** Anywhere in the project. One place that fits is likely what's meant, several are no answer. */
  private anywhere(
    key: string,
    from: ProjectPath,
    find: (sheet: Sheet) => Defined | undefined,
  ): Target | undefined {
    const all = [...(this.givers.get(key) ?? [])];
    const real = isTestFile(from) ? all : all.filter((path) => !isTestFile(path));
    const best = real.length === 1 ? real[0] : closest(real, folderOf(from));
    const found = best ? this.inSheets([best], find) : undefined;
    // `--ink` that's set once, for the whole page, holds everywhere.
    const isWide = key.startsWith('--') && real.length === 1 && isForAll(found?.one);
    const isOnly = key.startsWith('.') && real.length === 1 && this.commonSheets().length === 1;
    return found ? { ...found, sure: isWide || isOnly } : undefined;
  }
  /** Stylesheets whose classes hold for every file. */
  private commonSheets(): ProjectPath[] {
    this.common ??= [...this.files].flatMap(([path, { sheet }]) =>
      sheet && sheet.classes.size > 0 && !isModule(path) && !isTestFile(path) ? [path] : [],
    );
    return this.common;
  }
  private classFor(path: ProjectPath, name: string): Target | undefined {
    const find = (sheet: Sheet) => sheet.classes.get(name);
    const file = this.files.get(path);
    const own = this.sheetsOf(path).filter((sheet) => !isModule(sheet));
    const linked = this.inSheets(own, find);
    if (linked) return linked;
    if (file?.page) {
      // A page that says what it loads means that and nothing else. A piece of one says nothing.
      return own.length > 0 || /<html[\s>]/i.test(file.text)
        ? undefined
        : this.anywhere(`.${name}`, path, find);
    }
    for (const page of this.pagesOf(path)) {
      const found = this.inSheets(this.sheetsOf(page), find);
      if (found) return found;
    }
    return this.anywhere(`.${name}`, path, find);
  }
  private forSheet(path: ProjectPath, own: Sheet, key: string, find: (sheet: Sheet) => Defined | undefined) {
    const here = find(own);
    if (here) return { path, one: here, sure: true };
    return this.inSheets(this.sheetsOf(path), find) ?? this.anywhere(key, path, find);
  }
  /** Which page has the element that a script asks for. */
  private elementFor(path: ProjectPath, name: string): { page: ProjectPath; sure: boolean } | undefined {
    const has = (page: ProjectPath) => this.files.get(page)?.page?.byName.has(name) === true;
    if (this.files.get(path)?.page) return has(path) ? { page: path, sure: true } : undefined;
    const loading = this.pagesOf(path).filter(has);
    if (loading[0]) return { page: loading[0], sure: true };
    const all = [...(this.givers.get(`<${name}`) ?? [])].filter((page) => !isTestFile(page));
    return all.length === 1 && all[0] ? { page: all[0], sure: false } : undefined;
  }

  // Everything a file says

  mentionsIn(path: ProjectPath, instead?: { sheet?: Sheet; page?: Page; script?: ScriptUses }): Mention[] {
    const file = instead ?? this.files.get(path);
    if (!file || isTestFile(path)) return [];
    const found: Mention[] = [];
    const put = (from: SymbolId, { start, end }: Span, kind: WireKind, target: Target | undefined) => {
      if (!target) return;
      // What a page or a component styles itself is a part of it: a place to go to, and no wire.
      const to =
        target.path === path && !file.sheet ? { ...target, one: { ...target.one, box: from } } : target;
      const place = { path: to.path, start: to.one.start, end: to.one.end };
      const { box, isShared } = to.one;
      found.push({ from, to: box, kind, sure: to.sure, isVague: isShared, start, end, place });
    };
    const sheet = (own: Sheet, from?: SymbolId) => {
      for (const use of own.uses) {
        const { t, name } = use;
        const by = from ?? use.box;
        if (t === 'variable')
          put(
            by,
            use,
            'uses',
            this.forSheet(path, own, name, (s) => s.variables.get(name)),
          );
        else if (t === 'animation')
          put(
            by,
            use,
            'uses',
            this.forSheet(path, own, `@${name}`, (s) => s.animations.get(name)),
          );
        else if (t === 'class')
          put(
            by,
            use,
            'extends',
            this.forSheet(path, own, `.${name}`, (s) => s.classes.get(name)),
          );
        else if (t === 'mixin') {
          const mixin = this.forSheet(path, own, `${name}()`, (s) => s.mixins.get(name));
          const asClass = /^[.#]/.test(name) ? name.slice(1) : undefined;
          put(
            by,
            use,
            'calls',
            mixin ?? (asClass ? this.forSheet(path, own, name, (s) => s.classes.get(asClass)) : undefined),
          );
        } else if (t === 'function') {
          // Most of what looks like a call is part of CSS, so only what the project makes counts.
          if (own.mixins.has(name) || this.givers.get(`${name}()`)?.size)
            put(
              by,
              use,
              'calls',
              this.forSheet(path, own, `${name}()`, (s) => s.mixins.get(name)),
            );
        } else if (t === 'composes') {
          const target = use.from ? this.sheetAt(path, use.from) : path;
          const known = target === path ? own : this.files.get(target ?? '')?.sheet;
          const one = known?.classes.get(name);
          if (one && target) put(by, use, 'extends', { path: target, one, sure: true });
        }
      }
    };
    if (file.sheet) sheet(file.sheet);
    for (const own of file.page?.styles ?? []) sheet(own, path);
    const top = file.script?.uses[0]?.from ?? file.script?.sheets[0]?.from ?? path;
    for (const own of file.script?.styles ?? [])
      sheet(own, file.script?.uses.find((u) => u.t === 'class')?.from ?? top);

    const styles = [...(file.page?.styles ?? []), ...(file.script?.styles ?? [])];
    const styled = (from: SymbolId, use: Span & { name: string }) => {
      for (const own of styles) {
        const one = own.classes.get(use.name);
        if (one) return put(from, use, 'uses', { path, one, sure: true });
      }
      put(from, use, 'uses', this.classFor(path, use.name));
    };
    for (const use of file.page?.classes ?? []) styled(path, use);
    for (const use of file.script?.uses ?? []) {
      if (use.t === 'class') styled(use.from, use);
      else if (use.t === 'own') {
        const target = this.sheetAt(path, use.sheet);
        const known = target && this.files.get(target)?.sheet;
        // `css.cardTitle` can mean `.card-title`, as many tools allow.
        const one = known && (known.classes.get(use.name) ?? known.classes.get(dashed(use.name)));
        if (one && target) put(use.from, use, 'uses', { path: target, one, sure: true });
      } else {
        const target = this.elementFor(path, use.name);
        const element = target && this.files.get(target.page)?.page?.byName.get(use.name);
        if (!target || !element) continue;
        const { start, end } = use;
        const place = { path: target.page, ...nameOf(element, use.name) };
        found.push({
          from: use.from,
          to: elementId(target.page, use.name),
          kind: 'uses',
          sure: target.sure,
          start,
          end,
          place,
        });
      }
    }
    return found;
  }

  links(path: ProjectPath): Wires {
    const file = this.files.get(path);
    if (!file) return [];
    const wires: Wires = [];
    const reached = new Set<ProjectPath>();
    for (const { from, to, kind, sure, start, end, isVague } of this.mentionsIn(path)) {
      if (from === to || isVague) continue;
      reached.add(to.split('#')[0] ?? to);
      wires.push({ from, to, kind, sure, site: file.lines.range(start, end) });
    }
    for (const { to, from, kind, start, end, isStyle } of isTestFile(path) ? [] : this.loadsOf(path)) {
      // `import css from './cart.css'` says nothing new next to all the classes it's for.
      if (isStyle && !file.page && file.script && reached.has(to)) continue;
      wires.push({ from, to, kind, sure: true, site: file.lines.range(start, end) });
    }
    return wires;
  }

  // Answers for the editor

  private read(path: ProjectPath, instead?: Known) {
    const file = instead ?? this.files.get(path);
    return file && { file, mentions: this.mentionsIn(path, file) };
  }
  private toLocation({ path, start, end }: { path: ProjectPath } & Span): Location | undefined {
    const file = this.files.get(path);
    return file && { path, range: file.lines.range(start, end) };
  }
  /** The exact rule or element that a name leads to, and on a rule itself its own place. */
  definition(path: ProjectPath, offset: number, instead?: Known): Location[] {
    const read = this.read(path, instead);
    if (!read) return [];
    const at = read.mentions.filter((m) => m.start <= offset && offset <= m.end && m.place);
    const places = at.flatMap((m) => (m.place && this.toLocation(m.place)) ?? []);
    if (places.length > 0) return places;
    const load = this.loadsOf(path).find((l) => l.start <= offset && offset <= l.end);
    if (load)
      return [{ path: load.to, range: { start: { line: 1, column: 0 }, end: { line: 1, column: 0 } } }];
    const own = this.definedAt(path, offset, read.file);
    return own ? [{ path, range: read.file.lines.range(own.start, own.end) }] : [];
  }
  private definedAt(_path: ProjectPath, offset: number, file: Known): (Span & { key: string }) | undefined {
    const isAt = ({ start, end }: Span) => start <= offset && offset <= end;
    for (const sheet of file.sheet
      ? [file.sheet]
      : [...(file.page?.styles ?? []), ...(file.script?.styles ?? [])]) {
      for (const [sign, all] of [
        ['.', sheet.classes],
        ['', sheet.variables],
        ['@', sheet.animations],
      ] as const) {
        for (const one of all.values()) if (isAt(one)) return { ...one, key: `${sign}${one.name}` };
      }
      for (const one of sheet.mixins.values()) if (isAt(one)) return { ...one, key: `${one.name}()` };
    }
    for (const [name, element] of file.page?.byName ?? []) {
      const place = nameOf(element, name);
      if (name.startsWith('#') && isAt(place)) return { ...place, key: `<${name}` };
    }
    return undefined;
  }
  /** Every place that means the rule or element at a place. Undefined when there's none here. */
  references(path: ProjectPath, offset: number): Location[] | undefined {
    const [target] = this.definition(path, offset);
    const file = target && this.files.get(target.path);
    if (!target || !file || (!file.sheet && !file.page && !file.script?.styles.length)) return undefined;
    const start = file.lines.offset(target.range.start);
    const own = this.definedAt(target.path, start, file);
    if (!own || own.start !== start) return undefined;
    const users = new Set<ProjectPath>([target.path]);
    for (const user of this.askers.get(own.key) ?? []) users.add(user);
    // Stylesheets and imports by name aren't in the list of who asks for what.
    for (const [other, { sheet, script }] of this.files) {
      if (sheet && own.key[0] !== '<') users.add(other);
      if (script?.uses.some((use) => use.t === 'own')) users.add(other);
    }
    const found: Location[] = [target];
    for (const user of users) {
      for (const { place, start: from, end } of this.mentionsIn(user)) {
        if (place?.path !== target.path || place.start !== start) continue;
        const one = this.toLocation({ path: user, start: from, end });
        if (one) found.push(one);
      }
    }
    return found;
  }
  /** What a name at a place means, with the text of its rule. */
  hover(path: ProjectPath, offset: number, instead?: Known) {
    const read = this.read(path, instead);
    const mention = read?.mentions.find((m) => m.start <= offset && offset <= m.end && m.place);
    if (!read || !mention?.place) return undefined;
    const file = this.files.get(mention.place.path);
    if (!file) return undefined;
    const range = read.file.lines.range(mention.start, mention.end);
    const { start } = mention.place;
    const sheets = file.sheet ? [file.sheet] : [...(file.page?.styles ?? []), ...(file.script?.styles ?? [])];
    for (const sheet of sheets) {
      for (const all of [sheet.classes, sheet.variables, sheet.mixins, sheet.animations]) {
        for (const one of all.values()) {
          if (one.start !== start) continue;
          const isLine = all === sheet.variables;
          const line = one.rule.declarations.find((d) => d.start === one.start);
          const code = isLine && line ? `${line.name}: ${line.value};` : textOf(sheet, one);
          return { range, code, codePath: mention.place.path, symbolId: mention.to };
        }
      }
    }
    const { text } = file;
    const end = text.indexOf('>', start);
    const from = text.lastIndexOf('<', start);
    if (!file.page || end === -1 || from === -1) return undefined;
    const code = shorten(text.slice(from, end + 1).replace(/\s+/g, ' '), 300);
    return { range, code, codePath: mention.place.path, symbolId: mention.to };
  }
  /** A place as a number, and what's in the text of someone who hasn't saved it yet. */
  place(path: ProjectPath, at: Position, draft: string | undefined, read: (text: string) => object) {
    const known = this.files.get(path);
    if (!known) return undefined;
    if (draft === undefined || draft === known.text)
      return { offset: known.lines.offset(at), draft: undefined };
    const { sheet, page, script } = read(draft) as Partial<Known>;
    const lines = new Lines(draft);
    return {
      offset: lines.offset(at),
      draft: { text: draft, lines, sheet, page, script, gives: new Set<string>(), asks: new Set<string>() },
    };
  }
  pageAt = (path: ProjectPath): Page | undefined => this.files.get(path)?.page;
  /** Another page's own functions can't be called from here, even when they have the same name. */
  refine(path: ProjectPath, links: FileLinks): FileLinks {
    if (!this.files.get(path)?.page) {
      const isPage = (id: SymbolId) => this.files.get(id.split('#')[0] ?? '')?.page !== undefined;
      const pages = new Set(this.pagesOf(path));
      const wires = links.wires.filter(({ to }) => !isPage(to) || pages.has(to.split('#')[0] ?? ''));
      return wires.length === links.wires.length ? links : { ...links, wires };
    }
    const loaded = new Set([path, ...this.importsOf(path)]);
    const isNear = ({ to }: Wires[number]) => loaded.has(to.split('#')[0] ?? '');
    const near = new Set(links.wires.filter(isNear).map(({ site }) => JSON.stringify(site)));
    const wires = links.wires.filter((wire) => {
      if (isNear(wire)) return true;
      const target = this.files.get(wire.to.split('#')[0] ?? '');
      return !target?.page && !near.has(JSON.stringify(wire.site));
    });
    return { ...links, wires };
  }
}

/** A rule as it's written, with the first few of its lines. */
function textOf(sheet: Sheet, { rule }: Defined): string {
  const lines = sheet.text
    .slice(rule.start, rule.end)
    .split('\n')
    .filter((line) => line.trim());
  const indent = Math.min(...lines.slice(1).map((line) => line.length - line.trimStart().length), 40);
  const flat = [lines[0] ?? '', ...lines.slice(1).map((line) => line.slice(lines.length > 1 ? indent : 0))];
  return flat.length > 16 ? [...flat.slice(0, 14), '  ...', '}'].join('\n') : flat.join('\n');
}
export const elementId = (path: ProjectPath, name: string): SymbolId =>
  `${path}#${name.startsWith('#') ? name.slice(1) : name}`;
/** Where an element says its own name. */
export function nameOf(
  element: { attributes: Array<{ name: string; value: string; at: number }> } & Span,
  name: string,
): Span {
  const attribute = element.attributes.find(
    (a) => a.name.toLowerCase() === (name[0] === '#' ? 'id' : 'class'),
  );
  if (!attribute) return { start: element.start, end: element.start };
  const inside = new RegExp(`(?<![^\\s])${name.slice(1).replace(/[^\w]/g, '\\$&')}(?![^\\s])`).exec(
    attribute.value,
  );
  const start = attribute.at + (inside?.index ?? 0);
  return { start, end: start + name.length - 1 };
}

const asked = (script: ScriptUses | undefined): string[] =>
  (script?.uses ?? []).flatMap(({ t, name }) =>
    t === 'class' ? [`.${name}`] : t === 'element' ? [`<${name}`] : [],
  );
const isForAll = (one: Defined | undefined) => /:root|^html\b|^@theme/.test(one?.rule.head ?? '');
const nameOnly = (given: string) => given.slice(0, given.indexOf('\n'));
const dashed = (name: string) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
function add(map: Map<string, Set<ProjectPath>>, key: string, path: ProjectPath) {
  const set = map.get(key);
  if (set) set.add(path);
  else map.set(key, new Set([path]));
}
function joined(folder: string, value: string, ending: string): string | undefined {
  const parts = folder ? folder.split('/') : [];
  for (const part of (value + ending).split('/')) {
    if (part === '..') {
      if (parts.length === 0) return undefined;
      parts.pop();
    } else if (part !== '.' && part !== '') parts.push(part);
  }
  return parts.join('/');
}
/** The one that shares the most folders, when there is only one like that. */
function closest(paths: ProjectPath[], folder: string): ProjectPath | undefined {
  const own = folder.split('/');
  const shared = (path: string) => {
    const parts = path.split('/').slice(0, -1);
    let count = 0;
    while (count < own.length && own[count] === parts[count]) count++;
    return count;
  };
  const order = paths.map((path) => ({ path, score: shared(path) })).sort((a, b) => b.score - a.score);
  const [first, second] = order;
  return first && first.score > 0 && first.score > (second?.score ?? 0) ? first.path : undefined;
}
