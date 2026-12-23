/** What a file of Lua hands to others, and what a name in it means. */
import type { ProjectPath } from '../../../shared';
import type { CommonProject, Import, Place, Reader } from '../common';
import { type CodeNode, type CodeTree, field } from '../tree';

/** A file is a namespace of its own. Dots would look like more than one. */
export const homeOf = (path: ProjectPath) => [path.replaceAll('.', '/')];
/** Under this name, functions in `return { ... }` are kept. */
export const RETURNED = 'return';
/** Says which tables of a file nobody else sees, unless they're returned. */
export const LOCAL = 'local';
/** In front of what `require` was given, as the name of what comes out of it. */
export const REQUIRED = '@';

export function filesOf({ file = '' }: Pick<Import, 'file'>, from: ProjectPath, project: CommonProject) {
  const parts = file.split('/');
  // Roblox' `ReplicatedStorage.Shared.Cart` starts with things that aren't folders here.
  for (let i = 0; i < Math.max(1, parts.length); i++) {
    const found = project.files.find(parts.slice(i).join('/'), from, [
      '.lua',
      '.luau',
      '/init.lua',
      '/init.luau',
    ]);
    if (found.length > 0 || file.startsWith('.')) return found;
  }
  return [];
}

/** Names that a file makes for everyone, and the only file that does. */
function sharedIn(project: CommonProject): Map<string, string | undefined> {
  const known = project.notes.get('lua') as Map<string, string | undefined> | undefined;
  if (known) return known;
  const shared = new Map<string, string | undefined>();
  for (const module of project.modules.values()) {
    const [home = ''] = homeOf(module.path);
    const own = new Set(
      module.decls
        .filter((decl) => !decl.isHidden)
        .map((decl) => decl.scope.path[0] ?? decl.on?.path[0] ?? decl.name),
    );
    for (const item of module.imports) if (item.as === LOCAL) own.delete(item.path?.[0] ?? '');
    for (const name of own) shared.set(name, shared.has(name) ? undefined : home);
  }
  project.notes.set('lua', shared);
  return shared;
}

export function absolute(
  path: string[],
  { module, scope }: Place,
  project: CommonProject,
): string[] | undefined {
  const [first = '', ...rest] = path;
  const home = homeOf(module.path);
  if (first.startsWith(REQUIRED)) {
    const [file] = filesOf({ file: first.slice(1) }, module.path, project);
    const other = file && project.modules.get(file);
    if (!other) return path;
    const handed = other.imports.find((item) => item.as === RETURNED)?.path ?? [];
    return [...homeOf(file), ...handed, ...rest];
  }
  for (let i = scope.path.length; i >= 0; i--) {
    const at = [...home, ...scope.path.slice(0, i), first];
    if (project.isSpace(at) || project.kindsOf(at).length > 0) return [...at, ...rest];
  }
  const shared = sharedIn(project).get(first);
  return shared ? [shared, ...path] : path;
}

/** What the lines at the top of a file say about its tables. */
export interface Tables {
  /** Ones that things are made from. */
  classes: Set<string>;
  /** `local mt = { __index = Cart }` */
  stand: Map<string, string>;
  bases: Map<string, CodeNode>;
  /** Every table and other value that gets its name at the top. */
  made: Set<string>;
}
const known = new WeakMap<CodeTree, Tables>();
export function tablesIn(read: Reader): Tables {
  const { tree } = read;
  const before = known.get(tree);
  if (before) return before;
  const tables: Tables = { classes: new Set(), stand: new Map(), bases: new Map(), made: new Set() };
  known.set(tree, tables);
  const { classes, stand, bases, made } = tables;
  for (const [, name = ''] of tree.text.matchAll(/(?<![\w.])(\w+)\.__index\s*=/g)) classes.add(name);
  for (const [, name = ''] of tree.text.matchAll(/__index\s*=\s*(\w+)\s*[},;\n]/g))
    if (!/^(function|nil|true|self)$/.test(name)) classes.add(name);
  const lines = tree.root.children;
  for (const line of lines) {
    const isLocal = line.type === 'variable_declaration';
    const set = isLocal ? line.children[0] : line;
    if (set?.type === 'assignment_statement') {
      const [name] = set.children[0]?.children ?? [];
      const [value] = set.children[1]?.children ?? [];
      if (name?.type !== 'identifier') continue;
      const said = read.say(name);
      if (value?.type === 'table_constructor') {
        const index = value.children.find((one) => read.say(field(one, 'name')) === '__index');
        const of = field(index, 'value');
        if (of?.type === 'identifier') stand.set(said, read.say(of));
      }
      const base = value && baseOf(value, read);
      if (value?.type !== 'function_call' || base || read.say(field(value, 'name')) === 'setmetatable')
        made.add(said);
      if (base) {
        classes.add(said);
        if (base !== value) bases.set(said, base);
      }
    } else if (
      line.type === 'function_declaration' &&
      field(line, 'name')?.type === 'method_index_expression'
    ) {
      const table = field(field(line, 'name'), 'table');
      if (table && made.has(read.say(table))) classes.add(read.say(table));
    } else if (line.type === 'function_call' && read.say(field(line, 'name')) === 'setmetatable') {
      const [on, meta] = field(line, 'arguments')?.children ?? [];
      const base = field(
        meta?.children.find((one) => read.say(field(one, 'name')) === '__index'),
        'value',
      );
      if (on && base && /^(identifier|dot_index_expression)$/.test(base.type)) bases.set(read.say(on), base);
    }
  }
  // `Cart.__index = Cart` in a file that never made a `Cart` is about something else.
  for (const name of stand.keys()) classes.delete(name);
  return tables;
}
/** `Object:extend()`, `class('Cart', Base)`, `setmetatable({}, { __index = Base })`. The value itself when it has no base. */
function baseOf(value: CodeNode, read: Reader): CodeNode | undefined {
  if (value.type !== 'function_call') return undefined;
  const fn = field(value, 'name');
  const args = field(value, 'arguments')?.children ?? [];
  const said = read.say(fn);
  if (
    fn?.type === 'method_index_expression' &&
    /^(extend|subclass|derive)$/.test(read.say(field(fn, 'method')))
  ) {
    const table = field(fn, 'table');
    return table?.type === 'identifier' ? table : value;
  }
  if (/^([Cc]lass|[Mm]iddleclass)$/.test(said) || /\.class$/.test(said)) {
    const [first, second] = args;
    if (second?.type === 'identifier') return second;
    const include = field(
      first?.children.find((one) => read.say(field(one, 'name')) === '__includes'),
      'value',
    );
    return include?.type === 'identifier' ? include : first?.type === 'identifier' ? first : value;
  }
  if (said === 'setmetatable') {
    const base = field(
      args[1]?.children.find((one) => read.say(field(one, 'name')) === '__index'),
      'value',
    );
    return base?.type === 'identifier' ? base : undefined;
  }
  return undefined;
}
