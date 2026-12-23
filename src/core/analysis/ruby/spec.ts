/** What Ruby looks like to the common reader. */
import {
  ANYTHING,
  type BoxRule,
  type Ex,
  type OwnRule,
  type Reader,
  type Spec,
  type Ty,
  UNKNOWN,
} from '../common';
import { type CodeNode, field, fields } from '../tree';
import { absolute, single, TOP, typeName } from './names';
import { steps } from './steps';

const list = (text: string) => new Set(text.split(/\s+/));
const real = (node: CodeNode | undefined) =>
  (node?.children ?? []).filter((child) => child.type !== 'comment');
const typed = (type: Ty | undefined): Ex => (type ? { k: 'typed', type } : UNKNOWN);
const many = (type: Ty): Ty => ({ path: ['[]'], args: [type] });

/** `Shop::Cart` as `Shop`, `Cart`. Undefined when there's more than names in it. */
function pathOf(node: CodeNode | undefined, read: Reader): string[] | undefined {
  if (node?.type === 'constant') return [read.say(node)];
  if (node?.type !== 'scope_resolution') return undefined;
  const scope = field(node, 'scope');
  const before = scope ? pathOf(scope, read) : [TOP];
  return before && [...before, read.say(field(node, 'name'))];
}
const lastOf = (node: CodeNode): CodeNode => field(node, 'name') ?? node;
function type(node: CodeNode, read: Reader): Ty | undefined {
  if (node.type === 'element_reference') return read.type(field(node, 'object'));
  const path = pathOf(node, read);
  return path && { path };
}
/** The name in `:cart` or `'cart'`, as if it stood there alone. */
function nameIn(node: CodeNode | undefined): CodeNode | undefined {
  if (node?.type === 'simple_symbol') return { ...node, start: node.start + 1, children: [] };
  return node?.type === 'string' && node.children.length === 1 ? node.children[0] : undefined;
}
const methodOf = (node: CodeNode | undefined, read: Reader) =>
  node?.type === 'call' ? read.say(field(node, 'method')) : '';
const argumentsOf = (node: CodeNode | undefined) => real(field(node as CodeNode, 'arguments'));
/** `class_name: 'Person'` */
const option = (args: CodeNode[], name: string, read: Reader) =>
  field(
    args.find((arg) => arg.type === 'pair' && read.say(field(arg, 'key')).replace(/^:/, '') === name),
    'value',
  );

// Types from comments, as YARD writes them

function docOf(node: CodeNode | undefined, read: Reader): string {
  if (node?.parent?.start === node?.start && node?.parent?.parent) return docOf(node.parent, read);
  const around = node?.parent?.children ?? [];
  const lines: string[] = [];
  for (let i = node ? around.indexOf(node) - 1 : -1; i >= 0 && around[i]?.type === 'comment'; i--)
    lines.unshift(read.say(around[i]));
  const text = lines.join('\n');
  return text.includes('@') ? text : '';
}
function told(text: string | undefined): Ty | undefined {
  const one = (text ?? '').split(',').find((part) => !/^\s*(nil|void|Boolean|Object|Hash)\s*$/.test(part));
  const [, base = '', inner] = /^\s*((?:::)?\p{Lu}[\w:]*)(?:<(.*?)>)?\s*$/u.exec(one ?? '') ?? [];
  if (!base) return undefined;
  const held = inner ? told(inner) : undefined;
  return { path: base.split('::').map((part) => part || TOP), ...(held ? { args: [held] } : {}) };
}
const paramTold = (doc: string, name: string) =>
  told(
    new RegExp(`@param\\s+(?:${name}\\s+\\[([^\\]]+)\\]|\\[([^\\]]+)\\]\\s+${name}\\b)`)
      .exec(doc)
      ?.slice(1)
      .find(Boolean),
  );

// What a value is, without following it: enough for `@cart = Cart.new`

const GIVES_ONE =
  /^(new|find|find_by|find_by!|find_or_create_by!?|find_or_initialize_by|create!?|build|first!?|last!?|instance|current|take!?|sole)$/;
const GIVES_MANY = /^(where|all|order|includes|limit|joins|not|preload)$/;
function plainly(node: CodeNode | undefined, read: Reader): Ty | undefined {
  if (!node) return undefined;
  if (node.type === 'binary')
    return plainly(field(node, 'left'), read) ?? plainly(field(node, 'right'), read);
  if (node.type === 'parenthesized_statements' && node.children.length === 1)
    return plainly(node.children[0], read);
  if (node.type !== 'call') return undefined;
  const receiver = field(node, 'receiver');
  const name = methodOf(node, read);
  const path = pathOf(receiver, read);
  if (path && GIVES_ONE.test(name)) return { path };
  if (path && GIVES_MANY.test(name)) return many({ path });
  if (!path && receiver?.type === 'call') {
    const from = plainly(receiver, read);
    if (from?.args && GIVES_ONE.test(name)) return from.args[0];
    return GIVES_MANY.test(name) || /^(tap|freeze|dup)$/.test(name) ? from : undefined;
  }
  return undefined;
}

// Classes

const EMPTY_BODY = (node: CodeNode, after: CodeNode | undefined): CodeNode => ({
  type: 'body_statement',
  start: after?.end ?? node.end,
  end: node.end,
  children: [],
  parent: node,
});
const bodyOf = (node: CodeNode) =>
  field(node, 'body') ??
  EMPTY_BODY(node, field(node, 'parameters') ?? field(node, 'superclass') ?? field(node, 'name'));
/** Everything that's called right in a class: `has_many :items`. */
const linesOf = (node: CodeNode) => {
  const body = field(node, 'body');
  return body?.type === 'body_statement' || body?.type === 'block_body' ? real(body) : body ? [body] : [];
};
const RELATED =
  /^(has_many|has_one|belongs_to|has_and_belongs_to_many|embeds_many|embeds_one|has_one_attached)$/;
function relatedTo(line: CodeNode, read: Reader): { name: CodeNode; one: Ty; ty: Ty } | undefined {
  const how = methodOf(line, read);
  if (!RELATED.test(how) || field(line, 'receiver')) return undefined;
  const args = argumentsOf(line);
  const name = nameIn(args[0]);
  if (!name) return undefined;
  const said = read.say(name);
  const written = option(args, 'class_name', read);
  const isMany = /many$/.test(how);
  const path = written
    ? read.say(written).replace(/['"]/g, '').split('::').filter(Boolean)
    : typeName(isMany ? single(said) : said);
  return { name, one: { path }, ty: isMany ? many({ path }) : { path } };
}

function classFields(node: CodeNode, read: Reader) {
  const found = new Map<string, { name: CodeNode; ty: Ty }>();
  const add = (name: CodeNode, ty: Ty, key = read.say(name)) => {
    const before = found.get(key);
    if (!before || before.ty.path[0] === ANYTHING) found.set(key, { name: before?.name ?? name, ty });
  };
  // `@cart = Cart.new`, in whatever method it is.
  const look = (at: CodeNode, doc: string) => {
    for (const child of at.children) {
      if (/^(class|module|comment|string)$/.test(child.type)) continue;
      const left = /^(operator_)?assignment$/.test(child.type) ? field(child, 'left') : undefined;
      if (left?.type === 'instance_variable') {
        const right = field(child, 'right');
        const ty =
          plainly(right, read) ??
          told(/@type\s+\[([^\]]+)\]/.exec(docOf(child, read))?.[1]) ??
          (right?.type === 'identifier' && doc ? paramTold(doc, read.say(right)) : undefined);
        add(left, ty ?? { path: [ANYTHING] });
      }
      look(child, /^(singleton_)?method$/.test(child.type) ? docOf(child, read) : doc);
    }
  };
  const lines = linesOf(node);
  for (const line of lines) {
    const related = relatedTo(line, read);
    if (related) add(related.name, related.ty);
  }
  const body = field(node, 'body');
  if (body) look(body, '');
  for (const line of lines.flatMap((one) => [one, ...argumentsOf(one)])) {
    if (
      !/^(attr_(accessor|reader|writer)|attribute|delegate|mattr_accessor|cattr_accessor)$/.test(
        methodOf(line, read),
      )
    )
      continue;
    const ty = told(/@return\s+\[([^\]]+)\]/.exec(docOf(line, read))?.[1]);
    for (const arg of argumentsOf(line)) {
      const name = nameIn(arg);
      if (name) add(name, ty ?? found.get(`@${read.say(name)}`)?.ty ?? { path: [ANYTHING] });
    }
  }
  return [...found.values()];
}
const included = (node: CodeNode, read: Reader) =>
  linesOf(node)
    .filter((line) => /^(include|extend|prepend)$/.test(methodOf(line, read)) && !field(line, 'receiver'))
    .flatMap((line) => argumentsOf(line).filter((arg) => pathOf(arg, read)));

const classRule: BoxRule = {
  kind: 'class',
  name: (node) => {
    const name = field(node, 'name');
    return name && lastOf(name);
  },
  body: bodyOf,
  fields: classFields,
  bases: (node, read) => [
    ...real(field(node, 'superclass')).filter((at) => at.type !== 'call'),
    ...included(node, read),
  ],
};
/** Only a name around other things, as opposed to one that can do something itself. */
const isOnlySpace = (node: CodeNode, read: Reader): boolean => {
  for (let at = node.parent; at; at = at.parent) {
    if (at.type === 'class' || (at.type === 'module' && !isOnlySpace(at, read))) return false;
  }
  return linesOf(node).every(
    (line) =>
      /^(module|class|assignment|comment|string)$/.test(line.type) ||
      /^(require|require_relative|autoload|private_constant|eager_autoload)$/.test(methodOf(line, read)),
  );
};
const inPath = (node: CodeNode, read: Reader, work: () => void) => {
  const scope = field(field(node, 'name'), 'scope');
  const path = pathOf(scope, read);
  if (!path) return work();
  const was = read.scope;
  read.scope = { path: path[0] === TOP ? path.slice(1) : [...was.path, ...path], wall: 0 };
  work();
  read.scope = was;
};
const classBox: OwnRule = Object.assign(
  (node: CodeNode, read: Reader) => {
    const name = classRule.name?.(node, read);
    if (name) inPath(node, read, () => read.box(node, name, 'class', classRule, bodyOf(node)));
  },
  { rule: classRule },
);
const moduleBox: OwnRule = Object.assign(
  (node: CodeNode, read: Reader) => {
    const name = classRule.name?.(node, read);
    if (!name) return;
    inPath(node, read, () => {
      if (isOnlySpace(node, read)) read.space([read.say(name)], real(field(node, 'body')));
      else read.box(node, name, 'type', { ...classRule, kind: 'type' }, bodyOf(node));
    });
  },
  { rule: classRule },
);
/** `Point = Struct.new(:x, :y) do ... end` */
const madeRule: BoxRule = {
  kind: 'class',
  name: (node) => field(node, 'left'),
  body: (node) => field(field(field(node, 'right'), 'block'), 'body'),
  signature: (node, read) => read.flat(node).replace(/\s*(do\b.*|\{.*)$/, ''),
  fields: (node) =>
    argumentsOf(field(node, 'right')).flatMap((arg) => {
      const name = nameIn(arg);
      return name ? [{ name, ty: { path: [ANYTHING] } }] : [];
    }),
  bases: (node, read) =>
    methodOf(field(node, 'right'), read) === 'new' &&
    read.say(field(field(node, 'right'), 'receiver')) === 'Class'
      ? argumentsOf(field(node, 'right')).filter((arg) => pathOf(arg, read))
      : [],
};
const constantRule: BoxRule = {
  kind: 'value',
  name: (node) => field(node, 'left'),
  ty: (node, read) => plainly(field(node, 'right'), read),
  signature: (node, read) => read.flat(node),
};
const isMadeType = (node: CodeNode | undefined, read: Reader) =>
  node?.type === 'call' && /^(Struct|Class|Module|Data)\.(new|define)\b/.test(read.say(node));

// Methods

const isOpen = (node: CodeNode, read: Reader): boolean => {
  if (/^(private|protected)$/.test(methodOf(node.parent?.parent, read))) return false;
  const around = node.parent?.children ?? [];
  for (let i = around.indexOf(node) - 1; i >= 0; i--) {
    const before = around[i];
    if (before?.type !== 'identifier') continue;
    const word = read.say(before);
    if (/^(private|protected)$/.test(word)) return node.type === 'singleton_method';
    if (word === 'public') return true;
  }
  return true;
};
/** What the last line comes to, when that's plain to see. */
function givenBack(node: CodeNode, read: Reader): Ty | undefined {
  const doc = told(/@return\s+\[([^\]]+)\]/.exec(docOf(node, read))?.[1]);
  if (doc) return doc;
  const body = field(node, 'body');
  const lines = body?.type === 'body_statement' ? real(body) : body ? [body] : [];
  const last = lines[lines.length - 1];
  if (last?.type === 'self') return read.scope.on;
  if (last && /^(operator_)?assignment$/.test(last.type)) return plainly(field(last, 'right'), read);
  if (last?.type !== 'identifier') return plainly(last, read);
  const set = lines.findLast(
    (line) => line.type === 'assignment' && read.say(field(line, 'left')) === read.say(last),
  );
  const value = field(set, 'right');
  const isOwn = methodOf(value, read) === 'new' && !field(value, 'receiver');
  return isOwn ? read.scope.on : plainly(value, read);
}
const methodRule: BoxRule = {
  kind: 'function',
  body: bodyOf,
  isExported: isOpen,
  // One inside of a block, as tests have them, is only known around there.
  isHidden: (node) => {
    let at = node.parent;
    while (at && !/^(class|module|do_block|block)$/.test(at.type)) at = at.parent;
    return at?.type === 'do_block' || at?.type === 'block';
  },
  ty: givenBack,
};
/** `scope :open, -> { where(open: true) }` and `define_method(:open) { ... }` */
const namedCall: BoxRule = {
  kind: (node, read) => {
    const how = methodOf(node, read);
    if (field(node, 'receiver') || !/^(scope|define_method|task)$/.test(how)) return undefined;
    return nameIn(argumentsOf(node)[0]) && codeIn(node) ? 'function' : undefined;
  },
  name: (node) => nameIn(argumentsOf(node)[0]),
  body: (node) => codeIn(node),
  params: (node) => field(blockIn(node), 'parameters'),
  signature: (node, read) => `${methodOf(node, read)} ${read.flat(argumentsOf(node)[0])}`,
  ty: (node, read) => (methodOf(node, read) === 'scope' ? read.scope.on : undefined),
};
const blockIn = (node: CodeNode) =>
  field(node, 'block') ??
  argumentsOf(node).find((arg) => arg.type === 'lambda' || /^(do_)?block$/.test(arg.type));
function codeIn(node: CodeNode): CodeNode | undefined {
  const block = blockIn(node);
  const body = field(block, 'body');
  return block?.type === 'lambda' ? (field(body, 'body') ?? body) : (body ?? block);
}

/** Gives a method that's there another name. */
function alias(from: CodeNode | undefined, to: CodeNode | undefined, read: Reader) {
  const { decls } = read.module;
  const old = read.say(nameIn(from) ?? from);
  const own = decls.findLast((one) => one.id && one.name === old);
  const name = read.say(nameIn(to) ?? to);
  if (own && name) decls.push({ ...own, name });
}

function paramsIn(at: CodeNode | undefined, read: Reader) {
  const doc = docOf(at?.parent, read);
  return real(at).flatMap((child) => {
    const name = child.type === 'identifier' ? child : field(child, 'name');
    if (!name) return [];
    const isMany = /splat_parameter$/.test(child.type);
    return [
      {
        name: read.say(name),
        ty: doc ? paramTold(doc, read.say(name)) : undefined,
        // `limit:` has to be given, `limit: 5` doesn't.
        optional: child.type === 'block_parameter' || isMany || field(child, 'value') !== undefined,
        many: isMany,
      },
    ];
  });
}

// Expressions

const ownType = (read: Reader): Ex => typed(read.scope.on);
const TAKES_METHODS =
  /^(((before|after|around|prepend_before|append_before|skip_before|skip_after)_\w+)|validate|helper_method|hide_action|module_function|public_send|send|__send__|method|instance_method|try|rescue_from|set_callback)$/;

function call(node: CodeNode, read: Reader): Ex {
  const receiver = field(node, 'receiver');
  const method = field(node, 'method');
  const args = field(node, 'arguments');
  const block = field(node, 'block');
  if (!method) {
    read.walkAll(real(node));
    return UNKNOWN;
  }
  const name = read.say(method);
  const inside = [...real(args), ...(block ? [block] : [])];
  const all: CodeNode = args
    ? { ...args, children: inside }
    : { ...node, type: 'argument_list', children: inside };
  if (method.type === 'super') return above(node, all, read);
  const [first] = real(args);
  if (!receiver) {
    if (name === 'new' && read.scope.on) return read.made(read.scope.on, inside, method);
    if (/^(raise|fail)$/.test(name) && first && pathOf(first, read))
      return read.made(read.type(first), inside.slice(1), lastOf(first));
    if (/^(require|require_relative|load)$/.test(name) && first?.type === 'string') {
      const file = read.say(first).slice(1, -1);
      if (/^[\w./-]+$/.test(file))
        read.module.imports.push({
          file: name === 'require_relative' ? `./${file}` : file,
          all: true,
          isPublic: true,
          scope: read.scope,
        });
      return UNKNOWN;
    }
    if (/^(let!?|subject!?|let_it_be)$/.test(name)) {
      const value = read.ex(field(block, 'body'));
      read.name(read.say(nameIn(first)) || 'subject', value);
      return UNKNOWN;
    }
    if (/^(it|specify|test|example|describe|context|feature|scenario|before|after|namespace)$/.test(name)) {
      described(first, block, read);
      return UNKNOWN;
    }
    if (name === 'alias_method') alias(real(args)[1], first, read);
    const related = relatedTo(node, read);
    if (related)
      read.use(
        { k: 'member', of: { k: 'name', path: related.one.path }, name: ':class' },
        'calls',
        related.name,
      );
    if (/(^|\/)config\/routes(\/[^/]+)?\.rb$|(^|\/)routes\.rb$/.test(read.path)) routed(node, name, read);
  }
  if (
    receiver &&
    read.say(receiver) === 'RSpec' &&
    /^(shared_\w+|\w*describe|\w*context|feature)$/.test(name)
  ) {
    described(first, block, read);
    return UNKNOWN;
  }
  const of = receiver && read.ex(receiver);
  if (TAKES_METHODS.test(name)) given(name, of ?? ownType(read), real(args), read);
  if (!of) return read.called({ k: 'name', path: [name] }, all, method);
  if (name === 'new') {
    const type = of.k === 'name' ? { path: of.path } : of.k === 'typed' ? of.type : undefined;
    if (type) return read.made(type, inside, receiver && pathOf(receiver, read) ? lastOf(receiver) : method);
  }
  // `items.sum(&:price)` calls `price` on each of them.
  const by = real(args).find((arg) => arg.type === 'block_argument')?.children[0];
  if (by?.type === 'simple_symbol')
    read.use({ k: 'member', of: { k: 'each', of }, name: read.say(by).slice(1) }, 'calls', by);
  // Jobs run later, in a method with another name.
  if (/^perform_(later|now|async|in|at|bulk)$/.test(name) && of.k === 'name')
    read.use({ k: 'member', of, name: 'perform' }, 'calls', method);
  return read.called({ k: 'member', of, name }, all, method);
}
/** The names of methods in `before_action :sign_in, if: :open?` and `send(:add)`. */
function given(how: string, of: Ex, args: CodeNode[], read: Reader) {
  const names = /^(\w*send|method|instance_method|try)$/.test(how) ? args.slice(0, 1) : args;
  for (const arg of names) {
    const value = arg.type === 'pair' ? field(arg, 'value') : arg;
    if (arg.type === 'pair' && !/^:?(if|unless|with)\b/.test(read.say(field(arg, 'key')))) continue;
    if (value?.type !== 'simple_symbol') continue;
    const kind = /send|^try$/.test(how) ? 'calls' : 'uses';
    read.use({ k: 'member', of, name: read.say(value).slice(1) }, kind, value);
  }
}
/** `describe Cart do`: what's in there talks about a cart. */
function described(first: CodeNode | undefined, block: CodeNode | undefined, read: Reader) {
  const path = pathOf(first, read);
  if (!path) read.walk(first);
  read.within(() => {
    if (path) {
      read.name('described_class', { k: 'name', path });
      read.name('subject', typed({ path }));
    }
    read.walk(field(block, 'body'));
  });
}
/** Rails' `resources :carts` and `get '/cart', to: 'carts#show'` lead to a controller. */
function routed(node: CodeNode, how: string, read: Reader) {
  const args = argumentsOf(node);
  const before: string[] = [];
  for (let at = node.parent; at; at = at.parent) {
    const around = methodOf(at, read);
    const name = nameIn(argumentsOf(at)[0]);
    if (around === 'namespace' && name) before.unshift(...typeName(read.say(name)));
  }
  const lead = (controller: string, action: string, at: CodeNode) => {
    const parts = typeName(controller);
    const path = [TOP, ...before, ...parts.slice(0, -1), `${parts[parts.length - 1]}Controller`];
    read.use({ k: 'member', of: { k: 'name', path }, name: action }, 'uses', at);
  };
  if (/^resources?$/.test(how)) {
    const named = option(args, 'controller', read);
    const only = option(args, 'only', read);
    const except = option(args, 'except', read);
    const said = (at: CodeNode | undefined) => new Set((at ? read.say(at) : '').match(/\w+/g) ?? []);
    const [some, none] = [said(only), said(except)];
    for (const arg of args) {
      const name = nameIn(arg);
      if (!name) continue;
      const of = named ? read.say(named).replace(/['":]/g, '') : read.say(name);
      for (const action of ['index', 'show', 'new', 'create', 'edit', 'update', 'destroy'])
        if ((!only || some.has(action)) && !none.has(action)) lead(of, action, name);
    }
    return;
  }
  if (!/^(get|post|put|patch|delete|match|root)$/.test(how)) return;
  const [first] = args;
  const to =
    option(args, 'to', read) ??
    (first?.type === 'pair' ? field(first, 'value') : how === 'root' ? first : undefined);
  const [, controller, action] = /^['"]([\w/]+)#(\w+)['"]$/.exec(to ? read.say(to) : '') ?? [];
  if (to && controller && action) lead(controller, action, to);
}
/** `super` is the method of the same name in what the class is made on top of. */
function above(node: CodeNode, args: CodeNode | undefined, read: Reader): Ex {
  let at: CodeNode | undefined = node;
  while (at && at.type !== 'class') at = at.parent;
  const [base] = real(field(at as CodeNode, 'superclass'));
  const type = base && read.type(base);
  const name = read.scope.path[read.scope.path.length - 1];
  if (!type || !name) {
    read.walk(args);
    return UNKNOWN;
  }
  return read.called(
    { k: 'member', of: typed(type), name },
    args,
    node.type === 'call' ? lastSuper(node) : node,
  );
}
const lastSuper = (node: CodeNode) => field(node, 'method') ?? node;

function assign(node: CodeNode, read: Reader): Ex {
  const left = field(node, 'left');
  const right = field(node, 'right');
  if (left?.type === 'constant' && !read.isInFunction) {
    if (isMadeType(right, read)) read.box(node, left, 'class', madeRule, madeRule.body?.(node, read));
    else read.box(node, left, 'value', constantRule);
    return UNKNOWN;
  }
  const value = read.ex(right);
  if (left?.type === 'identifier') {
    const name = read.say(left);
    const before = read.localNamed(name);
    const isKept = node.type === 'operator_assignment' && before && before.k !== 'unknown';
    if (!isKept) read.name(name, value);
  } else if (left?.type === 'left_assignment_list') {
    for (const one of real(left)) if (one.type === 'identifier') read.name(read.say(one), UNKNOWN);
  } else if (left?.type === 'call') {
    const [of, name] = [field(left, 'receiver'), field(left, 'method')];
    if (of && name) read.use({ k: 'member', of: read.ex(of), name: `${read.say(name)}=` }, 'calls', name);
  } else if (left?.type !== 'instance_variable') read.walk(left);
  return value;
}
const block = (node: CodeNode, read: Reader): Ex => {
  const names = real(field(node, 'parameters')).map((one) => ({
    name: read.say(one.type === 'identifier' ? one : field(one, 'name')),
  }));
  // Without names, it's `it` or `_1`. The thing itself comes first, and its place in the list after it.
  if (names.length === 0) names.push({ name: /\b_1\b/.test(read.say(node)) ? '_1' : 'it' });
  const [first, ...rest] = names;
  const isLast = /^(inject|reduce)$/.test(methodOf(node.parent, read));
  return read.closure(isLast || !first ? names : [...rest, first], field(node, 'body'));
};
const inner = (node: CodeNode, read: Reader): Ex => {
  const all = real(node);
  read.walkAll(all.slice(0, -1));
  return read.ex(all[all.length - 1]);
};
const either = (a: CodeNode | undefined, b: CodeNode | undefined, read: Reader): Ex => {
  const [first, second] = [read.ex(a), read.ex(b)];
  return first.k === 'unknown' ? second : first;
};

export const STANDARD =
  /^(json|set|time|date|fileutils|optparse|ostruct|yaml|psych|erb|logger|net\/\w+|uri|open3|tempfile|securerandom|digest(\/\w+)?|benchmark|pp|csv|socket|forwardable|singleton|observer|delegate|timeout|stringio|tmpdir|pathname|english|rbconfig|open-uri|openssl|zlib|shellwords|io\/\w+|etc|bigdecimal(\/\w+)?|matrix|prime|strscan|cgi|find|abbrev|base64|monitor|weakref|ripper|coverage|objspace|racc|rubygems(\/\w+)?|fiddle|readline|reline|tsort|un|win32ole|resolv|ipaddr|pstore|random\/\w+)$/i;

export const spec: Spec = {
  id: 'ruby',
  joiner: '#',
  selfType: 'Self',
  hasBareMembers: true,
  isScript: true,
  scopes: [],
  skip: ['hash_key_symbol', 'exceptions', 'superclass', 'undef'],
  type,
  absolute,
  locate: ({ file = '' }, from, project) => project.files.find(file, from, ['.rb']),
  packageOf: ({ file = '' }) =>
    file.startsWith('.') || file.startsWith('/') || STANDARD.test(file) ? undefined : file.split('/')[0],
  boxes: {
    class: classBox,
    module: moduleBox,
    // `class << self`
    singleton_class: (node, read) => read.walkAll(real(field(node, 'body'))),
    method: methodRule,
    singleton_method: methodRule,
    call: namedCall,
  },
  params: paramsIn,
  ex: {
    identifier: (node, read) => {
      const name = read.say(node);
      return read.localNamed(name) ?? read.called({ k: 'name', path: [name] }, undefined, node);
    },
    constant: (node, read) => read.named([read.say(node)], node),
    scope_resolution: (node, read) => {
      const path = pathOf(node, read);
      if (path) return read.named(path, lastOf(node));
      read.walk(field(node, 'scope'));
      return UNKNOWN;
    },
    self: (_, read) => ownType(read),
    super: (node, read) => above(node, undefined, read),
    instance_variable: (node, read) =>
      read.localNamed(read.say(node)) ??
      (read.scope.on ? { k: 'member', of: ownType(read), name: read.say(node) } : UNKNOWN),
    call,
    assignment: assign,
    operator_assignment: assign,
    alias: (node, read) => {
      alias(field(node, 'alias'), field(node, 'name'), read);
      return UNKNOWN;
    },
    pair: (node, read) => read.ex(field(node, 'value')),
    block,
    do_block: block,
    lambda: (node, read) => {
      const names = paramsIn(field(node, 'parameters'), read).map(({ name }) => ({ name }));
      const body = field(node, 'body');
      return read.closure(names, field(body, 'body') ?? body);
    },
    element_reference: (node, read) => {
      const [of, ...rest] = real(node);
      const value = read.ex(of);
      read.walkAll(rest);
      return rest[0]?.type === 'range' ? value : { k: 'each', of: value };
    },
    for: (node, read) => {
      const value = read.ex(field(node, 'value')?.children[0]);
      read.bind(fields(node, 'pattern'), { k: 'each', of: value }, true);
      read.walk(field(node, 'body'));
      return UNKNOWN;
    },
    rescue: (node, read) => {
      const name = field(node, 'variable')?.children[0];
      if (name) read.name(read.say(name), UNKNOWN);
      read.walk(field(node, 'body'));
      return UNKNOWN;
    },
    in_clause: (node, read) => {
      const names = (at: CodeNode | undefined): CodeNode[] =>
        at?.type === 'identifier' ? [at] : (at?.children ?? []).flatMap(names);
      for (const name of names(field(node, 'pattern'))) read.name(read.say(name), UNKNOWN);
      read.walk(field(node, 'guard'));
      read.walk(field(node, 'body'));
      return UNKNOWN;
    },
    binary: (node, read) => {
      const [left, right] = [field(node, 'left'), field(node, 'right')];
      const isEither = left && right && /\|\||\bor\b/.test(read.tree.text.slice(left.end, right.start));
      const ex = either(left, right, read);
      return isEither ? ex : UNKNOWN;
    },
    conditional: (node, read) => {
      read.walk(field(node, 'condition'));
      return either(field(node, 'consequence'), field(node, 'alternative'), read);
    },
    parenthesized_statements: inner,
    // biome-ignore lint/suspicious/noThenProperty: a kind of node is called this.
    then: inner,
    begin: inner,
    block_body: inner,
  },
  makers: list(`new create create! build insert find_or_create_by find_or_create_by! find_or_initialize_by`),
  same: list(`where order limit offset includes joins left_joins all select reject filter sort_by sort each find_each
    each_with_index each_with_object each_slice tap then dup clone freeze to_a presence itself class compact uniq
    reverse reload lock not or and merge preload eager_load references distinct group having unscoped unscope lazy
    rewhere with_index shuffle in_batches active_record values to_ary find_all take_while drop_while drop rotate
    readonly extending from with sorted order_by`),
  one: list(`first last find find_by find_by! first! last! detect min_by max_by min max sample pop shift take take!
    sole fetch create create! build find_or_create_by find_or_create_by! find_or_initialize_by delete_at at next`),
  common:
    list(`new call run get set add put name id key value data type size length count first last each map find
    where all to_s to_i to_h to_a to_sym to_json inspect hash eql? == save save! update update! destroy destroy!
    delete create build initialize perform execute process start stop open close read write render redirect_to
    params request response session flash head format url path title text body message messages error errors log
    logger info warn debug puts print p pp raise loop lambda proc sleep rand exit abort require load gets system
    include extend attr_reader attr_accessor private public protected valid? invalid? empty? nil? any? none? include?
    present? blank? key? has_key? respond_to? is_a? parse dump join split strip gsub sub match replace merge push
    pop insert index select reject sort reverse sum min max reset clear send method freeze dup clone status code
    options config env cache notifications settings user current_user content children parent label description tag link_to version source host
    port query result output input success? failure? expect eq be it let describe context before after subject
    allow receive and_return with not_to to have_http_status assert assert_equal get post patch root resources
    default filter validate register setup teardown attributes class instance link image to_param as_json permit`),
  steps,
};
