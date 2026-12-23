/** What Objective-C looks like to the common reader. It's C with classes, and C is in `c/spec.ts`. */
import { cSpec, declared, list, real, typeOf } from '../c/spec';
import { type BoxRule, type Ex, type OwnRule, type Reader, type Spec, type Ty, UNKNOWN } from '../common';
import { type CodeNode, field } from '../tree';
import { eachIn, objcSteps } from './steps';

const child = (node: CodeNode | undefined, type: string) => node?.children.find((one) => one.type === type);
const all = (node: CodeNode | undefined, type: string) =>
  (node?.children ?? []).filter((one) => one.type === type);

// Types

const TYPES =
  /^(type_identifier|typedefed_specifier|generic_specifier|primitive_type|sized_type_specifier|struct_specifier|enum_specifier|union_specifier|typeof_specifier)$/;
/** `IBOutlet UILabel *label` has two that look like one, and the last is meant. */
const typeIn = (node: CodeNode | undefined) =>
  real(node)
    .filter((one) => TYPES.test(one.type))
    .pop();

function type(node: CodeNode, read: Reader): Ty | undefined {
  switch (node.type) {
    case 'typedefed_specifier': {
      // `id<Payer>` can do what a `Payer` can. A plain `id` could be anything.
      const asked = child(child(node, 'protocol_reference_list'), 'identifier');
      return asked
        ? read.known([read.say(asked)])
        : /^(id|Class)\b/.test(read.say(node))
          ? undefined
          : { path: [read.say(node)] };
    }
    case 'generic_specifier': {
      const [base, ...rest] = real(node);
      const args = rest.flatMap((one) => read.type(one) ?? []);
      const is = base && read.type(base);
      return is && args.length > 0 ? { ...is, args } : is;
    }
    case 'type_name':
    case 'type_descriptor':
    case 'method_type': {
      if (node.type === 'method_type') return read.type(child(node, 'type_name'));
      const base = read.type(typeIn(node));
      return node.children.some((one) => /function_declarator$/.test(one.type))
        ? { path: ['fn'], calls: true, args: base ? [base] : [] }
        : base;
    }
    case 'typeof_specifier':
      return undefined;
    default:
      return cSpec.type?.(node, read);
  }
}

// Classes

/** `[cart addItem:tea count:2]` and `- (void)addItem:(Item *)item count:(int)count` are both `addItem:count:`. */
function selectorOf(node: CodeNode, read: Reader): string {
  if (node.type !== 'message_expression')
    return node.children
      .flatMap((one) =>
        one.type === 'identifier' ? [read.say(one)] : one.type === 'method_parameter' ? [':'] : [],
      )
      .join('');
  const labels = node.children.filter((one) => one.field === 'method');
  const isPlain = argsOf(node).length === 0;
  return labels.map((one) => (isPlain ? read.say(one) : `${read.say(one)}:`)).join('');
}
const argsOf = (node: CodeNode) =>
  real(node).filter((one) => one.field !== 'method' && one.field !== 'receiver');

/** What a class keeps, as `self.items` and as `_items`. */
const kept = (node: CodeNode, read: Reader): Array<{ name: CodeNode; ty: Ty; as?: string }> => {
  const inside = [
    ...all(node, 'property_declaration').map((one) => ({ one, isProperty: true })),
    ...all(child(node, 'instance_variables'), 'instance_variable').map((one) => ({ one, isProperty: false })),
  ];
  return inside.flatMap(({ one, isProperty }) => {
    const line = child(one, 'struct_declaration');
    const base = read.type(typeIn(line)) ?? { path: ['?'] };
    return all(line, 'struct_declarator').flatMap((at) => {
      const is = declared(at);
      if (!is.name) return [];
      const ty = typeOf(base, { ...is, calls: is.calls || /\^/.test(read.say(at)) }) ?? base;
      const own = { name: is.name, ty };
      return isProperty ? [own, { ...own, as: `_${read.say(is.name)}` }] : [own];
    });
  });
};
const bases = (node: CodeNode): CodeNode[] => {
  const asked = [child(node, 'protocol_reference_list'), child(node, 'parameterized_arguments')];
  const parent = field(node, 'superclass');
  const names = asked
    .flatMap((one) => real(one))
    .map((one) => (one.type === 'type_name' ? typeIn(one) : one));
  // The `T` in `Box<__covariant T>` stands in front of what it's made on top of.
  return [
    ...(parent ? [parent] : []),
    ...names.flatMap((one) => (one && (!parent || one.start > parent.start) ? [one] : [])),
  ];
};
const nameIn = (node: CodeNode) => child(node, 'identifier');
const headOf = (word: string) => (node: CodeNode, read: Reader) => {
  const [first = ''] = read.tree.text.slice(node.start, node.end).split('\n', 1);
  return (first.startsWith(word) ? first : read.flat(node).slice(0, 200)).replace(/\s*\{.*$/, '').trim();
};

const methodRule: BoxRule = {
  kind: 'function',
  name: nameIn,
  called: selectorOf,
  params: (node) => node,
  returns: (node) => child(child(node, 'method_type'), 'type_name'),
  ty: (node, read) => givesOf(node, read),
  body: (node) => child(node, 'compound_statement'),
};
/** What makes a new one gives one back, also where it only says `id`. */
function givesOf(node: CodeNode, read: Reader): Ty | undefined {
  const said = read.type(child(node, 'method_type'));
  return said ?? (/^(init|new)([A-Z:]|$)/.test(selectorOf(node, read)) ? read.scope.on : undefined);
}
const announced: OwnRule = Object.assign(
  (node: CodeNode, read: Reader) => {
    const name = nameIn(node);
    const count = all(node, 'method_parameter').length;
    if (name)
      read.announce(name, 'function', {
        name: selectorOf(node, read),
        gives: givesOf(node, read),
        takes: [count, 99],
      });
  },
  { rule: { ...methodRule, body: () => undefined } },
);

/** The body is everything in it, because it has no brackets. */
const inside =
  (kinds: RegExp) =>
  (node: CodeNode): CodeNode => ({
    ...node,
    children: node.children.filter((one) => kinds.test(one.type)),
  });
const ANNOUNCED = /^(method_declaration|qualified_protocol_interface_declaration)$/;
const isMore = (node: CodeNode, read: Reader) =>
  field(node, 'category') !== undefined || /^@interface\s+\w+\s*\(/.test(read.say(node).slice(0, 200));
const interfaceRule: BoxRule = {
  kind: (node, read) => (isMore(node, read) ? 'more' : 'class'),
  name: nameIn,
  on: (node, read) => {
    const name = nameIn(node);
    return name && isMore(node, read) ? { path: [read.say(name)] } : undefined;
  },
  bases,
  fields: kept,
  body: inside(ANNOUNCED),
  signature: headOf('@interface'),
};

const METHOD = /^(method_definition|implementation_definition)$/;
const isMethod = (node: CodeNode) =>
  node.type === 'implementation_definition' && child(node, 'method_definition') !== undefined;
/** Functions of C between the methods belong to nobody. */
function implementation(node: CodeNode, read: Reader) {
  const parts = node.children.filter((one) => METHOD.test(one.type));
  read.walkAll(parts.filter((one) => !isMethod(one)));
  read.walk({
    ...node,
    type: 'implementation_methods',
    children: node.children.filter((one) => !parts.includes(one) || isMethod(one)),
  });
}

// Expressions

/** `[Cart new]` and `[[Cart alloc] init]` make one. */
const isMaker = (selector: string) => /^(alloc|new|allocWithZone:)$/.test(selector);
function message(node: CodeNode, read: Reader): Ex {
  const receiver = field(node, 'receiver');
  const site = node.children.find((one) => one.field === 'method') ?? node;
  const selector = selectorOf(node, read);
  const args = argsOf(node);
  const { on } = read.scope;
  const said = read.say(receiver);
  if (receiver && isMaker(selector) && (/^[A-Z]\w*$/.test(said) || /^(self|\[self class\])$/.test(said))) {
    const made = /^[A-Z]/.test(said) ? read.known([said]) : on;
    read.walkAll(args);
    return /^[A-Z]/.test(said) ? read.made(made, [], receiver) : made ? { k: 'typed', type: made } : UNKNOWN;
  }
  if (selector === 'class' && said === 'self' && on) return { k: 'typed', type: on };
  // What it means is up to what the class is made on top of, which is mostly Apple's.
  if (said === 'super') {
    read.called(UNKNOWN, { ...node, children: args }, site);
    return on && /^init/.test(selector) ? { k: 'typed', type: on } : UNKNOWN;
  }
  const of = read.ex(receiver);
  return read.called({ k: 'member', of, name: selector }, { ...node, children: args }, site);
}

/** `@selector(tap:)` next to `self` is one of its own methods, or nothing anyone can tell. */
function selector(node: CodeNode, read: Reader): Ex {
  const { on } = read.scope;
  const name = read.say(node).replace(/^@selector\s*\(\s*|\s*\)$/g, '');
  const before = argsOf(node.parent ?? node).find((one) => read.say(one) === 'self');
  if (on && before && /^[\w:]+$/.test(name))
    read.use({ k: 'member', of: { k: 'typed', type: on }, name }, 'uses', node);
  return UNKNOWN;
}

export const objcSpec: Spec = {
  ...cSpec,
  id: 'objc',
  self: ['self'],
  selfType: 'instancetype',
  scopes: [...cSpec.scopes, 'block_literal', 'catch_clause'],
  skip: [
    ...(cSpec.skip ?? []),
    'typedefed_specifier',
    'property_implementation',
    'class_declaration',
    'protocol_forward_declaration',
    'property_declaration',
    'instance_variables',
    'protocol_reference_list',
    'parameterized_arguments',
    'available_expression',
    'version',
    'type_name',
    'method_type',
  ],
  type,
  outer: (node) => (node.parent?.type === 'implementation_definition' ? node.parent : node),
  boxes: {
    ...cSpec.boxes,
    class_interface: interfaceRule,
    protocol_declaration: {
      kind: 'type',
      name: nameIn,
      bases,
      fields: kept,
      body: inside(ANNOUNCED),
      signature: headOf('@protocol'),
    },
    qualified_protocol_interface_declaration: { kind: 'inside' },
    class_implementation: implementation,
    implementation_methods: {
      kind: 'more',
      on: (node, read) => {
        const name = nameIn(node);
        return name && { path: [read.say(name)] };
      },
      fields: kept,
      body: inside(METHOD),
    },
    method_declaration: announced,
    method_definition: methodRule,
  },
  imports: {
    ...cSpec.imports,
    module_import: (node, read) => [{ file: `${read.say(field(node, 'path'))}/`, isQuiet: false }],
  },
  params: (at, read) => {
    if (at.type !== 'method_definition') return cSpec.params(at, read);
    return all(at, 'method_parameter').flatMap((one) => {
      const name = all(one, 'identifier').pop();
      const typed = child(one, 'method_type');
      const said = read.flat(typed).replace(/^\(\s*|\s*\)$/g, '');
      return name ? [{ name: read.say(name), type: said || undefined, ty: typed && read.type(typed) }] : [];
    });
  },
  ex: {
    ...cSpec.ex,
    identifier: (node, read) => {
      const name = read.say(node);
      const { on } = read.scope;
      return /^_[a-z]/.test(name) && on
        ? { k: 'member', of: { k: 'typed', type: on }, name }
        : read.named([name], node);
    },
    message_expression: message,
    selector_expression: selector,
    field_expression: (node, read) => {
      const of = field(node, 'argument');
      const name = read.say(field(node, 'field'));
      if (of?.type === 'identifier' && name === 'new' && /^[A-Z]/.test(read.say(of)))
        return read.made(read.known([read.say(of)]), [], of);
      return read.member(of, field(node, 'field'));
    },
    subscript_expression: (node, read) => {
      const [first, ...rest] = real(node);
      const of = read.ex(first);
      read.walkAll(rest);
      return of.k === 'unknown' ? UNKNOWN : { k: 'member', of, name: '[]' };
    },
    assignment_expression: (node, read) => {
      const left = field(node, 'left');
      const to = read.ex(left);
      const by = read.ex(field(node, 'right'));
      const at = field(left, 'field');
      if (to.k === 'member') {
        read.fill(to.of, to.name, by);
        // `cart.items = all` runs `setItems:` where somebody wrote one.
        const name = `set${to.name.charAt(0).toUpperCase()}${to.name.slice(1)}:`;
        if (at) read.use({ k: 'member', of: to.of, name }, 'uses', at);
      }
      return UNKNOWN;
    },
    block_literal: (node, read) => {
      const names = real(child(node, 'parameter_list')).flatMap((one) => {
        const is = declared(field(one, 'declarator'));
        return is.name ? [{ name: read.say(is.name), ty: typeOf(read.type(typeIn(one) ?? one), is) }] : [];
      });
      return read.closure(names, child(node, 'compound_statement'));
    },
    for_statement: (node, read) => {
      const each = eachIn(node);
      read.within(() => {
        if (!each) return read.walkAll(node.children);
        const of = read.ex(each.of);
        const ty = each.type && read.type(each.type);
        read.name(read.say(each.name), ty ? { k: 'typed', type: ty } : { k: 'each', of });
        read.walk(each.body);
      });
      return UNKNOWN;
    },
    catch_clause: (node, read) => {
      const [name] = [
        declared(child(node, 'type_name')?.children.find((one) => /declarator$/.test(one.type))).name,
      ];
      read.within(() => {
        if (name) read.name(read.say(name), UNKNOWN);
        read.walk(child(node, 'compound_statement'));
      });
      return UNKNOWN;
    },
  },
  same: list(
    'copy mutableCopy retain autorelease self allObjects allValues keyEnumerator objectEnumerator reverseObjectEnumerator',
  ),
  one: list(
    '[] firstObject lastObject anyObject objectAtIndex: objectForKey: objectAtIndexedSubscript: nextObject valueForKey:',
  ),
  common: new Set([
    ...(cSpec.common ?? []),
    ...list(`init dealloc description count length copy load initialize class name title text value state data view window
      viewDidLoad viewWillAppear: viewDidAppear: viewWillDisappear: viewDidDisappear: layoutSubviews awakeFromNib drawRect:
      prepareForReuse setUp tearDown show hide update refresh start stop cancel reload reloadData setNeedsDisplay
      addObject: removeObject: objectForKey: setObject:forKey: valueForKey: setValue:forKey: isEqual: compare: encodeWithCoder:
      initWithCoder: initWithFrame: copyWithZone: addSubview: isEmpty shared sharedInstance defaultManager`),
  ]),
  steps: objcSteps,
};
