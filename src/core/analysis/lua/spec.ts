/** What Lua looks like to the common reader. */
import { type BoxRule, type Ex, type OwnRule, type Reader, type Spec, type Ty, UNKNOWN } from '../common';
import { type CodeNode, field, fields } from '../tree';
import { absolute, filesOf, homeOf, LOCAL, REQUIRED, RETURNED, tablesIn } from './files';
import { steps } from './steps';

const list = (text: string) => new Set(text.split(/\s+/));
const real = (node: CodeNode | undefined) =>
  (node?.children ?? []).filter((child) => child.type !== 'comment');
const typed = (type: Ty | undefined): Ex => (type ? { k: 'typed', type } : UNKNOWN);
const partOf = (node: CodeNode) => field(node, 'field') ?? field(node, 'method');

/** `shop.cart.add` as three names, as long as it's only names. */
function pathOf(node: CodeNode | undefined, read: Reader): string[] | undefined {
  if (node?.type === 'identifier') return [read.say(node)];
  if (node?.type !== 'dot_index_expression' && node?.type !== 'method_index_expression') return undefined;
  const before = pathOf(field(node, 'table'), read);
  return before && [...before, read.say(partOf(node))];
}
/** What a path of names stands for, when the first one came from another file. */
function through(path: string[] | undefined, read: Reader): string[] | undefined {
  const [first = '', ...rest] = path ?? [];
  if (!first) return undefined;
  let ex = read.localNamed(first);
  const between: string[] = [];
  while (ex?.k === 'member') {
    between.unshift(ex.name);
    ex = ex.of;
  }
  if (!ex) return path;
  if (ex.k === 'name') return [...ex.path, ...between, ...rest];
  return ex.k === 'typed' && between.length + rest.length === 0 ? ex.type.path : undefined;
}
function type(node: CodeNode, read: Reader): Ty | undefined {
  const path = through(pathOf(node, read), read);
  return path && { path };
}

// What `require` is given

/** `ReplicatedStorage:WaitForChild('Shared').Cart` is `Shared/Cart`. */
function childPath(node: CodeNode | undefined, read: Reader): string[] {
  if (!node) return [];
  if (node.type === 'identifier') return [read.say(node)];
  if (node.type === 'function_call') {
    const fn = field(node, 'name');
    const [name] = real(field(node, 'arguments'));
    const how = read.say(fn && partOf(fn));
    if (!/^(WaitForChild|FindFirstChild|GetService)$/.test(how) || name?.type !== 'string') return [];
    return [...childPath(field(fn, 'table'), read), read.say(name).slice(1, -1)];
  }
  if (node.type !== 'dot_index_expression') return [];
  return [...childPath(field(node, 'table'), read), read.say(field(node, 'field'))];
}
const PLACES =
  /^(game|workspace|ReplicatedStorage|ServerStorage|ServerScriptService|StarterPlayer|StarterPlayerScripts|StarterGui|Players|ReplicatedFirst)$/;
function required(node: CodeNode | undefined, read: Reader): string | undefined {
  if (node?.type === 'string') {
    const said = read.say(node).replace(/^(\[=*\[|["'])|(\]=*\]|["'])$/g, '');
    if (/^[.@/]/.test(said)) return said.replace(/^@\w*\//, '');
    return /^[\w.\-/]+$/.test(said) ? said.replaceAll('.', '/') : undefined;
  }
  const path = childPath(node, read);
  const [first, ...rest] = path;
  if (first === undefined || path.length < 2) return undefined;
  if (first !== 'script') return path.filter((part) => !PLACES.test(part)).join('/') || undefined;
  // `script` is the file, and `script.Parent` the folder it's in.
  const isInit = /(^|\/)init(\.\w+)?\.luau?$/.test(read.path);
  const up = rest.filter((part) => part === 'Parent').length;
  const down = rest.filter((part) => part !== 'Parent');
  const back = isInit ? up : up - 1;
  return down.length === 0
    ? undefined
    : back < 0
      ? down.join('/')
      : `./${'../'.repeat(back)}${down.join('/')}`;
}
const isPackage = (file: string) => !/^[./]/.test(file) && file !== '';

// Boxes

const bodyOf = (fn: CodeNode | undefined): CodeNode | undefined =>
  fn &&
  (field(fn, 'body') ?? {
    type: 'block',
    start: field(fn, 'parameters')?.end ?? fn.end,
    end: fn.end,
    children: [],
    parent: fn,
  });
/** The function that's in there, whichever way it's written. */
const codeOf = (node: CodeNode): CodeNode | undefined => {
  if (/^function_(declaration|definition)$/.test(node.type)) return node;
  const value = node.type === 'field' ? field(node, 'value') : node.children[1]?.children[0];
  return value?.type === 'function_definition' ? value : undefined;
};
const nameOf = (node: CodeNode): CodeNode | undefined => {
  const name = node.type === 'assignment_statement' ? node.children[0]?.children[0] : field(node, 'name');
  return name && (partOf(name) ?? name);
};
/** What a constructor gives back: `return setmetatable({}, Cart)`, or `self` that was made that way. */
function givenBack(node: CodeNode, read: Reader): Ty | undefined {
  const lines = real(bodyOf(codeOf(node)));
  const last = lines[lines.length - 1];
  const value = last?.type === 'return_statement' ? last.children[0]?.children[0] : undefined;
  const made = (at: CodeNode | undefined): Ty | undefined => {
    if (at?.type !== 'function_call') return undefined;
    if (read.say(field(at, 'name')) === 'setmetatable') return metaIn(at, read);
    const path = pathOf(field(at, 'name'), read);
    return path && path.length > 1 && /^(new|create)$/.test(path[path.length - 1] ?? '')
      ? typeAt(path.slice(0, -1), read)
      : undefined;
  };
  if (value?.type !== 'identifier') return made(value);
  const name = read.say(value);
  if (name === 'self' && read.scope.on && field(field(node, 'name') ?? node, 'method')) return read.scope.on;
  for (const line of lines) {
    const set = line.type === 'variable_declaration' ? line.children[0] : line;
    if (set?.type === 'assignment_statement' && read.say(set.children[0]) === name) {
      const ty = made(set.children[1]?.children[0]);
      if (ty) return ty;
    }
  }
  return undefined;
}
const typeAt = (path: string[], read: Reader): Ty | undefined => {
  const real = through(path, read);
  return real && { path: real };
};
/** What `setmetatable({}, Cart)` makes. */
function metaIn(call: CodeNode, read: Reader): Ty | undefined {
  const meta = real(field(call, 'arguments'))[1];
  if (meta?.type === 'table_constructor') {
    const index = meta.children.find((one) => read.say(field(one, 'name')) === '__index');
    return index && read.type(field(index, 'value'));
  }
  const path = pathOf(meta, read);
  if (path?.length === 1 && path[0] === 'self') return read.scope.on;
  const other = path?.length === 1 ? tablesIn(read).stand.get(path[0] ?? '') : undefined;
  return other ? typeAt([other], read) : path && typeAt(path, read);
}

const functionRule: BoxRule = {
  kind: 'function',
  name: nameOf,
  body: (node) => bodyOf(codeOf(node)),
  params: (node) => field(codeOf(node), 'parameters'),
  isHidden: (node) => node.field === 'local_declaration' || node.parent?.type === 'variable_declaration',
  signature: (node, read) => {
    const [name, params] = [functionRule.name?.(node, read), read.flat(field(codeOf(node), 'parameters'))];
    const before = node.type === 'function_declaration' ? field(node, 'name') : undefined;
    const isLocal = functionRule.isHidden?.(node, read);
    return `${isLocal ? 'local ' : ''}function ${read.say(before ?? name)}${params}`;
  },
  // `(self)` and `on` are only there for the box itself.
  ty: givenBack,
};
/** Boxes a function in the table it belongs to. */
function boxFunction(node: CodeNode, whole: CodeNode, table: string[] | undefined, read: Reader) {
  const name = nameOf(node);
  if (!name) return;
  const { scope } = read;
  const { classes, bases } = tablesIn(read);
  const [first = ''] = table ?? [];
  const isMethod = field(field(node, 'name') ?? node, 'method') !== undefined;
  const isOf = table && (classes.has(first) || bases.has(first) || isMethod);
  if (table && !isOf) read.scope = { path: table, wall: 0 };
  const rule: BoxRule = isOf ? { ...functionRule, on: () => ({ path: table }) } : functionRule;
  read.box(
    whole,
    name,
    'function',
    { ...rule, isHidden: () => !table && functionRule.isHidden?.(node, read) === true },
    bodyOf(codeOf(node)),
  );
  read.scope = scope;
}
const closure = (node: CodeNode, read: Reader): Ex => {
  const [first, ...rest] = paramsIn(field(node, 'parameters'), read).map(({ name }) => ({ name }));
  return read.closure(first ? [...rest, first] : [], field(node, 'body'));
};
const declared: OwnRule = Object.assign(
  (node: CodeNode, read: Reader) => {
    const name = field(node, 'name');
    if (read.isInFunction || !name) {
      if (name?.type === 'identifier') read.name(read.say(name), UNKNOWN);
      closure(node, read);
      return;
    }
    const table = name.type === 'identifier' ? undefined : pathOf(field(name, 'table'), read);
    boxFunction(node, node, table, read);
  },
  { rule: functionRule },
);
/** Another name for a function that's there: `Cart.plus = add`, `return { add = add }`. */
function alias(value: CodeNode | undefined, name: string, path: string[], read: Reader): boolean {
  if (value?.type !== 'identifier') return false;
  const { decls } = read.module;
  const said = read.say(value);
  const own = decls.find((one) => one.id && !one.on && one.name === said && one.scope.path.length === 0);
  if (own) decls.push({ ...own, name, scope: { path, wall: 0 }, isHidden: false });
  return own !== undefined;
}

/** `self.items = Items.new()`, in whatever function it is. */
function classFields(name: string, read: Reader) {
  const found = new Map<string, { name: CodeNode; ty?: Ty }>();
  const look = (at: CodeNode) => {
    for (const child of at.children) {
      if (child.type === 'assignment_statement') {
        const [to] = real(child.children[0]);
        const [value] = real(child.children[1]);
        if (to?.type === 'dot_index_expression' && read.say(field(to, 'table')) === 'self') {
          const key = read.say(field(to, 'field'));
          const path = value?.type === 'function_call' ? pathOf(field(value, 'name'), read) : undefined;
          const last = path?.[path.length - 1] ?? '';
          const isMade =
            path && (/^(new|create)$/.test(last) || (path.length === 1 && /^\p{Lu}/u.test(last)));
          const ty = isMade ? typeAt(path.length > 1 ? path.slice(0, -1) : path, read) : undefined;
          const before = found.get(key);
          const at = field(to, 'field');
          if (at && !before?.ty) found.set(key, { name: before?.name ?? at, ty });
        }
      }
      look(child);
    }
  };
  for (const line of read.tree.root.children) {
    if (line.type !== 'function_declaration') continue;
    const at = field(line, 'name');
    if (at && read.say(field(at, 'table')) === name) look(line);
  }
  return [...found.values()];
}
const classRule = (name: string): BoxRule => ({
  kind: 'class',
  name: nameOf,
  signature: (node, read) => read.flat(node).replace(/\s*=.*$/, ''),
  isExported: () => true,
  fields: (_, read) => classFields(name, read),
  bases: (_, read) => [tablesIn(read).bases.get(name)].flatMap((at) => at ?? []),
});

const setBox: OwnRule = Object.assign(
  (node: CodeNode, read: Reader) => {
    const names = real(node.children[0]);
    const values = real(node.children[1]);
    const whole = node.parent?.type === 'variable_declaration' ? node.parent : node;
    const { classes } = tablesIn(read);
    for (const [index, name] of names.entries()) {
      const value = values[index];
      const isLast = value === undefined && index > 0;
      if (read.isInFunction) {
        const is = value ? read.ex(value, isOtherName(whole !== node, value)) : UNKNOWN;
        if (name.type === 'identifier') read.name(read.say(name), isLast ? UNKNOWN : is);
        else read.walk(field(name, 'table'));
        continue;
      }
      const said = read.say(name);
      if (value?.type === 'function_definition' && name.type !== 'bracket_index_expression') {
        boxFunction(
          node,
          whole,
          name.type === 'identifier' ? undefined : pathOf(field(name, 'table'), read),
          read,
        );
        continue;
      }
      if (name.type === 'identifier') {
        const isLocal = whole !== node;
        if (classes.has(said) || tablesIn(read).bases.has(said)) {
          read.box(whole, name, 'class', classRule(said));
          // `Entity:extend()` is said by what the class is made on top of.
          const inside = value?.type === 'function_call' ? field(value, 'arguments') : value;
          if (inside) within(inside, { path: [], wall: 0 }, read, { path: [said] });
          if (isLocal)
            read.module.imports.push({ path: [said], as: LOCAL, isQuiet: true, scope: read.scope });
          continue;
        }
        const isConstant = /^\p{Lu}[\p{Lu}\p{N}_]+$/u.test(said) && value && value.type !== 'function_call';
        if (isConstant) {
          read.box(whole, name, 'value', {
            ...constantRule,
            isHidden: () => isLocal,
            inside: () => read.walk(value),
          });
          continue;
        }
        if (value?.type === 'table_constructor') {
          if (isLocal)
            read.module.imports.push({ path: [said], as: LOCAL, isQuiet: true, scope: read.scope });
          within(value, { path: [said], wall: 0 }, read);
          continue;
        }
        const is = value ? read.ex(value, isOtherName(isLocal, value)) : UNKNOWN;
        if (isLocal || is.k !== 'unknown') read.name(said, is);
        continue;
      }
      const table = pathOf(field(name, 'table'), read);
      const part = read.say(partOf(name));
      const isOwn = table && tablesIn(read).made.has(table[0] ?? '');
      if (isOwn && part !== '__index' && alias(value, part, table, read)) continue;
      if (table && /^\p{Lu}[\p{Lu}\p{N}_]+$/u.test(part) && value && value.type !== 'function_call') {
        const { scope } = read;
        read.scope = { path: table, wall: 0 };
        read.box(whole, partOf(name) ?? name, 'value', { ...constantRule, inside: () => read.walk(value) });
        read.scope = scope;
      } else if (table && value?.type === 'table_constructor' && !classes.has(table[0] ?? ''))
        within(value, { path: [...table, part], wall: 0 }, read);
      else if (part !== '__index') read.walk(value);
    }
  },
  { rule: functionRule },
);
/** `local insert = table.insert` only gets a wire where `insert` is used. */
const isOtherName = (isLocal: boolean, value: CodeNode) =>
  isLocal && /^(identifier|dot_index_expression)$/.test(value.type);
/** Goes through a table whose functions belong to `scope`, or are methods of `on`. */
function within(value: CodeNode, scope: Reader['scope'], read: Reader, on?: Ty) {
  const was = read.scope;
  read.scope = on ? { ...scope, on } : scope;
  read.walk(value);
  read.scope = was;
}
const constantRule: BoxRule = {
  kind: 'value',
  name: nameOf,
  signature: (node, read) => read.flat(node),
};
const fieldBox: OwnRule = Object.assign(
  (node: CodeNode, read: Reader) => {
    const [name, value] = [field(node, 'name'), field(node, 'value')];
    if (name && name.type !== 'identifier') read.walk(name);
    if (!read.isInFunction && name?.type === 'identifier' && (read.scope.path.length > 0 || read.scope.on)) {
      const { scope } = read;
      if (value?.type === 'function_definition') {
        const { on } = scope;
        const rule = on ? { ...functionRule, on: () => on } : functionRule;
        if (on) read.scope = { path: scope.path, wall: 0 };
        read.box(node, name, 'function', rule, bodyOf(value));
        read.scope = scope;
        return;
      }
      if (value?.type === 'table_constructor') {
        within(value, { path: [...scope.path, read.say(name)], wall: 0 }, read);
        return;
      }
      if (!scope.on && alias(value, read.say(name), scope.path, read)) return;
    }
    read.walk(value);
  },
  { rule: functionRule },
);

function paramsIn(at: CodeNode | undefined, read: Reader) {
  return real(at).map((child) => ({
    name: read.say(child),
    ty: undefined as Ty | undefined,
    // Everything can be left out.
    optional: true,
    many: child.type === 'vararg_expression',
  }));
}

// Expressions

function call(node: CodeNode, read: Reader): Ex {
  const fn = field(node, 'name');
  const args = field(node, 'arguments');
  if (!fn) return UNKNOWN;
  const said = read.say(fn);
  const [first, second] = real(args);
  if (/^(require|import|include|dofile|loadfile)$/.test(said) && first) {
    const file = required(first, read);
    if (!file) {
      read.walk(args);
      return UNKNOWN;
    }
    const clean = file.replace(/\.luau?$/, '');
    read.module.imports.push({ file: clean, as: REQUIRED + clean, scope: read.scope });
    return { k: 'name', path: [REQUIRED + clean] };
  }
  if (said === 'setmetatable') {
    read.walkAll(real(args).filter((arg) => arg !== second || arg.type !== 'identifier'));
    const made = metaIn(node, read);
    if (made && second?.type === 'identifier' && read.isInFunction)
      read.use({ k: 'name', path: made.path }, 'creates', second);
    return typed(made);
  }
  if (fn.type === 'identifier') {
    const local = read.localNamed(said);
    return read.called(local ?? { k: 'name', path: [said] }, args, fn);
  }
  const name = partOf(fn);
  if (!name || fn.type === 'bracket_index_expression') {
    read.walk(fn);
    read.walk(args);
    return UNKNOWN;
  }
  return read.called(
    { k: 'member', of: read.ex(field(fn, 'table'), true), name: read.say(name) },
    args,
    name,
  );
}

export const spec: Spec = {
  id: 'lua',
  joiner: '.',
  self: ['self'],
  isScript: true,
  scopes: [],
  skip: ['goto_statement', 'label_statement', 'attribute'],
  type,
  spaceOf: homeOf,
  absolute,
  locate: filesOf,
  packageOf: ({ file = '' }) => (isPackage(file) ? file.split('/')[0] : undefined),
  boxes: {
    function_declaration: declared,
    assignment_statement: setBox,
    field: fieldBox,
  },
  params: paramsIn,
  ex: {
    identifier: (node, read) => read.named([read.say(node)], node),
    dot_index_expression: (node, read) => read.member(field(node, 'table'), field(node, 'field')),
    bracket_index_expression: (node, read) => {
      const of = read.ex(field(node, 'table'));
      read.walk(field(node, 'field'));
      return { k: 'each', of };
    },
    function_call: call,
    function_definition: closure,
    parenthesized_expression: (node, read) => read.ex(real(node)[0]),
    binary_expression: (node, read) => {
      const [left, right] = [read.ex(field(node, 'left')), read.ex(field(node, 'right'))];
      const sign = read.tree.text.slice(node.start, node.end);
      return /\bor\b/.test(sign)
        ? left.k === 'unknown'
          ? right
          : left
        : /\band\b/.test(sign)
          ? right
          : UNKNOWN;
    },
    for_statement: (node, read) => {
      const clause = field(node, 'clause');
      const [names, values] = real(clause);
      if (clause?.type === 'for_generic_clause') {
        const [value] = real(values);
        const isPairs = value?.type === 'function_call' && /^i?pairs$/.test(read.say(field(value, 'name')));
        const of = isPairs ? read.ex(real(field(value, 'arguments'))[0]) : read.ex(value);
        read.bind(fields(names ?? node, 'name'), { k: 'each', of }, true);
      } else {
        read.name(read.say(field(clause, 'name')), UNKNOWN);
        read.walkAll(real(clause).slice(1));
      }
      read.walk(field(node, 'body'));
      return UNKNOWN;
    },
    // What a file gives to whoever asks for it.
    return_statement: (node, read) => {
      const [value] = real(node.children[0]);
      const isEnd = node.parent?.type === 'chunk';
      const hand = (path: string[]) =>
        read.module.imports.push({ path, as: RETURNED, isQuiet: true, scope: read.scope });
      if (isEnd && value?.type === 'table_constructor') {
        hand([RETURNED]);
        within(value, { path: [RETURNED], wall: 0 }, read);
        return UNKNOWN;
      }
      const made = isEnd && value?.type === 'function_call' ? real(field(value, 'arguments'))[0] : undefined;
      const isMeta = made && read.say(field(value as CodeNode, 'name')) === 'setmetatable';
      const path = isEnd ? pathOf(isMeta ? made : value, read) : undefined;
      if (path) hand(path);
      read.walkAll(real(node.children[0]));
      return UNKNOWN;
    },
  },
  makers: list('new create New'),
  common:
    list(`new init update draw load get set add remove insert create destroy start stop run open close read
    write print error assert pairs ipairs next type tostring tonumber select unpack pcall xpcall require find match
    gsub sub format rep len lower upper byte char concat sort push pop clear reset name id key value count size
    Connect Disconnect Wait Fire Destroy Clone IsA GetService WaitForChild FindFirstChild GetChildren Play Stop
    Init Start Update Get Set Add Remove extend implement is keypressed keyreleased mousepressed resize quit setup
    config opts describe it before_each after_each equals same truthy call apply handle process render`),
  steps,
};
