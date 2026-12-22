/** Taking a box or a file apart into named parts. */
import ts from 'typescript-api';
import type { Part, PartKind, Range, SymbolId, SymbolNode, Wire } from '../../../shared';
import { bodyOf } from '../swift/read';
import { contains, isBefore, shorten } from '../text';
import { type CodeNode, type CodeTree, field } from '../tree';
import { type BoxSyntax, type Outline, vueOptions } from '../typescript/outline';
import { type SingleFile, singleOf } from '../typescript/single';
import { bare, functionIn, isInlineFunction, staticName } from '../typescript/syntax';
import { buildParts } from './build';
import { GoSteps } from './go';
import { JavaSteps } from './java';
import type { Step, Tag } from './model';
import { PythonSteps } from './python';
import { ScriptSteps } from './script';
import { SwiftSteps } from './swift';
import { capital, listed, question, verbPhrase, words } from './words';

export interface Around {
  /** Boxes in this file, in reading order. */
  symbols: SymbolNode[];
  /** Wires that start in this file. */
  wires: Wire[];
}

/** Which boxes a stretch of code is, holds or leads to. The ones it holds come first. */
function connections(around: Around, id: SymbolId) {
  const isWithin = (inner: string | undefined): boolean => {
    for (let at = inner; at; at = around.symbols.find((s) => s.id === at)?.parentId)
      if (at === id) return true;
    return false;
  };
  const isFile = !id.includes('#');
  const wires = around.wires.filter((wire) => isFile || isWithin(wire.from));
  const holds = around.symbols.filter((s) => s.id !== id && (isFile ? !s.parentId : s.parentId === id));
  return (range: Range): SymbolId[] => {
    const found = new Set<SymbolId>();
    for (const box of holds) {
      if (!isBefore(box.range.start, range.start) && !isBefore(range.end, box.range.end)) found.add(box.id);
    }
    const sites = wires.flatMap((wire) =>
      wire.sites
        .filter((site) => contains(range, site.start) && isBefore(site.start, range.end))
        .map((site) => ({ site, to: wire.to })),
    );
    sites.sort((a, b) => (isBefore(a.site.start, b.site.start) ? -1 : 1));
    for (const { to } of sites) if (to !== id) found.add(to);
    return [...found];
  };
}

/** What React calls by itself on a component written as a class. */
const REACT_MOMENTS: Record<string, string | undefined> = {
  componentWillMount: 'Before it appears',
  componentDidMount: 'When it appears',
  componentWillReceiveProps: 'When it gets new props',
  componentDidUpdate: 'When it has changed',
  componentWillUnmount: 'Before it goes away',
  componentDidCatch: 'When something inside it fails',
};
const labelFor = (box: SymbolNode): string => {
  const said = box.doc && box.doc.length <= 80 ? box.doc.replace(/\.$/, '') : undefined;
  if (said) return capital(said);
  if (box.name === 'constructor' || box.name === '__init__') return 'Set it up';
  const moment = box.kind === 'method' ? REACT_MOMENTS[box.name] : undefined;
  if (moment) return moment;
  if (box.kind === 'component') return `Show the ${words(box.name)}`;
  if (box.kind === 'hook') return `Use ${words(box.name.replace(/^use/, ''))}`;
  if (box.kind === 'class' || box.kind === 'type' || box.kind === 'value') return capital(words(box.name));
  return question(box.name) || verbPhrase(box.name) || capital(words(box.name));
};
const kindFor = (box: SymbolNode): PartKind =>
  box.kind === 'component' ? 'markup' : box.kind === 'value' ? 'state' : 'member';

/** Everything in a file or a class that is a box, and what stands between them. */
function members(
  id: SymbolId,
  boxes: SymbolNode[],
  others: Array<{ kind: PartKind; label: string; range: Range }>,
  usesIn: (range: Range) => SymbolId[],
): Part[] {
  const all = [
    ...boxes.map((box) => ({ box, kind: kindFor(box), label: labelFor(box), range: box.range })),
    ...others.map((other) => ({ box: undefined, ...other })),
  ];
  all.sort((a, b) => (isBefore(a.range.start, b.range.start) ? -1 : 1));
  return all.map(({ box, kind, label, range }, index) => {
    const uses = usesIn(range).filter((use) => use !== box?.id && use !== id);
    return {
      id: `${id}/part${index + 1}`,
      kind: box?.kind === 'value' && id.includes('#') ? 'state' : kind,
      label: shorten(label, 90),
      range,
      children: [],
      uses: box ? [box.id, ...uses.filter((use) => !use.startsWith(`${box.id}.`))] : uses,
    };
  });
}

export function scriptParts(id: SymbolId, source: ts.SourceFile, outline: Outline, around: Around): Part[] {
  const steps = new ScriptSteps(source);
  const usesIn = connections(around, id);
  const own = around.symbols.filter((s) => (id.includes('#') ? s.parentId === id : !s.parentId));
  if (!id.includes('#')) return members(id, own, looseCode(steps, source, outline), usesIn);

  const box = around.symbols.find((s) => s.id === id);
  const syntax = outline.syntax.get(id);
  if (!box || !syntax) return [];
  const single = singleOf(source);
  if (single && ts.isSourceFile(syntax.whole))
    return singleParts(id, box, steps, source, single, own, usesIn);
  if (syntax.fn) {
    const first = syntax.fn.parameters[0];
    const last = syntax.fn.parameters[syntax.fn.parameters.length - 1];
    return buildParts(
      id,
      {
        kind: box.kind === 'component' ? 'component' : box.kind === 'hook' ? 'hook' : 'function',
        name: box.name,
        setters: settersAround(syntax.fn),
        params:
          first && last
            ? { names: steps.params(syntax.fn), range: steps.between(first.getStart(source), last.end) }
            : null,
        body: steps.body(syntax.fn),
      },
      usesIn,
    );
  }
  return members(id, own, insides(steps, syntax, own), usesIn);
}

/** A Vue or Svelte component: what its script does, then what its markup shows. */
function singleParts(
  id: SymbolId,
  box: SymbolNode,
  steps: ScriptSteps,
  source: ts.SourceFile,
  single: SingleFile,
  own: SymbolNode[],
  usesIn: (range: Range) => SymbolId[],
): Part[] {
  const isTaken = (node: ts.Node) =>
    /^(const \w+ = )?(defineProps|withDefaults|defineEmits|defineExpose|defineOptions)\b|^export let\b|\$props\(\)/.test(
      node.getText(source),
    );
  const statements = source.statements.filter(
    (node) =>
      node.getStart(source) < single.length && !ts.isImportDeclaration(node) && !ts.isExportAssignment(node),
  );
  const options = vueOptions(source);
  const spot =
    statements.find(isTaken) ?? options?.properties.find((p) => p.name && staticName(p.name) === 'props');
  const names = box.params.map((p) => p.name);
  const params =
    spot && names.length > 0 ? { names, range: steps.between(spot.getStart(source), spot.end) } : null;

  const shown: Step[] = [];
  const [open, close] = single.markup ?? [0, 0];
  if (close > open) {
    const root: Tag = { name: '', isOwn: false, range: steps.between(open, close), children: [] };
    for (const { tag, at } of single.tags) {
      const written = /^[\w.-]+/.exec(single.text.slice(at))?.[0].length ?? tag.length;
      root.children.push({ name: tag, isOwn: true, range: steps.between(at, at + written), children: [] });
    }
    shown.push({ s: 'return', what: { t: 'markup', root }, range: root.range, gap: true });
  }
  const does = steps.steps(statements.filter((node) => !isTaken(node)));
  const build = (body: Step[], taken: typeof params) =>
    buildParts(id, { kind: 'component', name: box.name, params: taken, body }, usesIn);
  if (!options) return build([...does, ...shown], params);

  // Without `setup`, its data and its methods are the parts.
  const data = options.properties.find((p) => p.name && staticName(p.name) === 'data');
  const kept = data && fieldsMadeBy(data);
  const held = kept?.length
    ? [
        {
          kind: 'state' as const,
          label: `Remember ${listed(kept.map(words))}`,
          range: steps.between(data?.getStart(source) ?? 0, data?.end ?? 0),
        },
      ]
    : [];
  const others = [...drafted(does), ...held];
  const methods = members(
    id,
    own.filter((s) => s.name !== 'data'),
    others,
    usesIn,
  ).map((part) => {
    const when = momentOf(own.find((s) => s.id === part.uses[0]));
    return when ? { ...part, kind: 'effect' as const, label: when } : part;
  });
  const all = [...build([], params), ...methods, ...build(shown, null)];
  return all.map((part, index) => ({ ...part, id: `${id}/part${index + 1}` }));
}

const MOMENTS: Record<string, string> = {
  created: 'When it is made',
  mounted: 'When it appears',
  updated: 'When it has changed',
  unmounted: 'When it goes away',
  destroyed: 'When it goes away',
};
/** When Vue runs this by itself: `mounted()`, or something under `watch`. */
function momentOf(box: SymbolNode | undefined): string | undefined {
  if (!box) return undefined;
  if (box.id === `${box.parentId}.watch.${box.name}`) return `When ${words(box.name)} changes`;
  const hook = box.name.replace(/^before([A-Z])/, (_, letter: string) => letter.toLowerCase());
  return box.id === `${box.parentId}.${box.name}` && Object.hasOwn(MOMENTS, hook) ? MOMENTS[hook] : undefined;
}

/** The names `data() { return { a, b } }` starts with. */
function fieldsMadeBy(data: ts.ObjectLiteralElementLike): string[] {
  const fn = ts.isMethodDeclaration(data)
    ? data
    : ts.isPropertyAssignment(data)
      ? functionIn(data.initializer)
      : undefined;
  let made: ts.Expression | undefined;
  if (fn?.body && ts.isBlock(fn.body)) made = fn.body.statements.find(ts.isReturnStatement)?.expression;
  else if (fn?.body && ts.isExpression(fn.body)) made = fn.body;
  made = made && bare(made);
  if (!made || !ts.isObjectLiteralExpression(made)) return [];
  return made.properties.map((p) => staticName(p.name)).filter((name) => name !== undefined);
}

/** What `const [left, setLeft] = useState()` in the functions around this one says. */
function settersAround(fn: ts.Node): Map<string, string> {
  const setters = new Map<string, string>();
  for (let at = fn.parent; at; at = at.parent) {
    if (!ts.isBlock(at)) continue;
    for (const statement of at.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const { name, initializer } of statement.declarationList.declarations) {
        if (
          !ts.isArrayBindingPattern(name) ||
          !initializer ||
          !/^(React\.)?use(State|Reducer)\b/.test(initializer.getText())
        )
          continue;
        const [state, setter] = name.elements;
        if (!state || !setter || !ts.isBindingElement(state) || !ts.isBindingElement(setter)) continue;
        if (ts.isIdentifier(state.name) && ts.isIdentifier(setter.name))
          setters.set(setter.name.text, state.name.text);
      }
    }
  }
  return setters;
}

/** Statements at the top of a file that make no box: `createRoot(...).render(...)`. */
function looseCode(steps: ScriptSteps, source: ts.SourceFile, outline: Outline) {
  const loose = source.statements.filter((statement) => {
    if (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) return false;
    if (ts.isExportAssignment(statement) || ts.isEmptyStatement(statement)) return false;
    if (ts.isVariableStatement(statement))
      return !statement.declarationList.declarations.some((d) => outline.boxes.has(d));
    if (ts.isExpressionStatement(statement)) {
      if (ts.isStringLiteral(statement.expression)) return false;
      return !outline.boxes.has(statement) && !outline.boxes.has(statement.expression);
    }
    return !outline.boxes.has(statement);
  });
  return drafted(steps.steps(loose));
}
function drafted(steps: Step[]): Array<{ kind: PartKind; label: string; range: Range }> {
  return buildParts('loose', { kind: 'function', name: '', params: null, body: steps }, () => []).map(
    ({ kind, label, range }) => ({
      kind,
      label,
      range,
    }),
  );
}

/** Fields of a class or a type, entries of an object. */
function insides(steps: ScriptSteps, syntax: BoxSyntax, own: SymbolNode[]) {
  const found: Array<{ kind: PartKind; label: string; range: Range }> = [];
  const taken = new Set(own.map((s) => `${s.range.start.line}:${s.range.start.column}`));
  const add = (node: ts.Node, kind: PartKind, name: string | undefined) => {
    const range = steps.range(node);
    if (!name || taken.has(`${range.start.line}:${range.start.column}`)) return;
    const doc = steps.docOf(node);
    const said = doc && doc.length <= 80 ? capital(doc.replace(/\.$/, '')) : '';
    found.push({
      kind,
      // A key like `'\n'` has no words in it.
      label: said || capital(words(name)) || JSON.stringify(name),
      range,
    });
  };
  const { whole, body } = syntax;
  if (body && ts.isClassLike(body)) {
    for (const member of body.members) {
      if (!ts.isPropertyDeclaration(member) || functionIn(member.initializer)) continue;
      const name = staticName(member.name);
      add(member, 'state', name && `remember ${words(name)}`);
    }
  } else if (ts.isInterfaceDeclaration(whole)) {
    for (const member of whole.members) add(member, 'member', staticName(member.name));
  } else if (ts.isEnumDeclaration(whole)) {
    for (const member of whole.members) add(member, 'member', staticName(member.name));
  } else if (ts.isTypeAliasDeclaration(whole)) {
    const at = whole.type;
    if (ts.isTypeLiteralNode(at))
      for (const member of at.members) add(member, 'member', staticName(member.name));
    else if (ts.isUnionTypeNode(at)) {
      for (const one of at.types) {
        const text = one.getText().replace(/\s+/g, ' ');
        found.push({ kind: 'choice', label: shorten(text, 60), range: steps.range(one) });
      }
    }
  } else if (body && ts.isExpression(body)) {
    const at = objectIn(body);
    for (const property of at?.properties ?? []) {
      if (ts.isSpreadAssignment(property)) continue;
      add(property, 'member', staticName(property.name));
    }
  }
  return found;
}
/** The object a value is, or is made from: `create((set) => ({ ... }))`. */
function objectIn(input: ts.Expression): ts.ObjectLiteralExpression | undefined {
  const node = bare(input);
  if (ts.isObjectLiteralExpression(node)) return node;
  if (ts.isCallExpression(node)) {
    for (const argument of node.arguments) {
      const found = objectIn(argument);
      if (found) return found;
    }
  }
  if (isInlineFunction(node) && !ts.isBlock(node.body)) return objectIn(node.body);
  return undefined;
}

export function pythonParts(id: SymbolId, tree: CodeTree, around: Around): Part[] {
  const steps = new PythonSteps(tree);
  const usesIn = connections(around, id);
  const own = around.symbols.filter((s) => (id.includes('#') ? s.parentId === id : !s.parentId));
  const starts = new Set(own.map((s) => `${s.range.start.line}:${s.range.start.column}`));
  const isBox = (node: CodeNode) => {
    const { start } = steps.range(node);
    return starts.has(`${start.line}:${start.column}`);
  };
  if (!id.includes('#')) {
    const loose = tree.root.children.filter(
      (node) => !isBox(node) && !/^(import|future_import|comment)/.test(node.type),
    );
    return members(id, own, drafted(steps.steps({ ...tree.root, children: loose })), usesIn);
  }
  const box = around.symbols.find((s) => s.id === id);
  const node = box && definitionAt(tree.root, tree.lines.offset(box.nameRange.start));
  if (!box || !node) return [];
  const body = field(node, 'body');
  if (node.type === 'class_definition') {
    const fields = (body?.children ?? []).flatMap((child) => {
      const assign = child.type === 'expression_statement' ? child.children[0] : undefined;
      if (assign?.type !== 'assignment') return [];
      const left = field(assign, 'left');
      const names = left ? steps.names(left) : [];
      return names.length > 0
        ? [
            {
              kind: 'state' as const,
              label: `Remember ${listed(names.map(words))}`,
              range: steps.range(child),
            },
          ]
        : [];
    });
    return members(id, own, fields, usesIn);
  }
  const names = steps.params(node, box.kind === 'method');
  const list = field(node, 'parameters');
  return buildParts(
    id,
    {
      kind: 'function',
      name: box.name,
      params: names.length > 0 && list ? { names, range: steps.range(list) } : null,
      body:
        node.type === 'lambda' && body
          ? [{ s: 'return', what: steps.say(body), range: steps.range(body), gap: false }]
          : steps.steps(body),
    },
    usesIn,
  );
}
function definitionAt(node: CodeNode, nameStart: number): CodeNode | undefined {
  for (const child of node.children) {
    if (nameStart < child.start || nameStart >= child.end) continue;
    if (/^(function|class)_definition$/.test(child.type) && field(child, 'name')?.start === nameStart)
      return child;
    if (child.type === 'assignment' && field(child, 'left')?.start === nameStart) {
      const right = field(child, 'right');
      return right?.type === 'lambda' ? right : undefined;
    }
    return definitionAt(child, nameStart);
  }
  return undefined;
}

export function goParts(id: SymbolId, tree: CodeTree, around: Around): Part[] {
  const steps = new GoSteps(tree);
  const usesIn = connections(around, id);
  const own = around.symbols.filter((s) => (id.includes('#') ? s.parentId === id : !s.parentId));
  const box = around.symbols.find((s) => s.id === id);
  if (!id.includes('#')) return members(id, own, [], usesIn);
  const node = box && nodeNamedAt(tree, tree.lines.offset(box.nameRange.start));
  if (!box || !node) return [];
  const list = field(node, 'parameters');
  if (list) {
    const receiver = field(node, 'receiver')?.children.find((child) => field(child, 'name'));
    const self = field(receiver, 'name');
    if (self) steps.self = tree.text.slice(self.start, self.end);
    const names = steps.params(node);
    const params = names.length > 0 ? { names, range: steps.range(list) } : null;
    const body = steps.body(field(node, 'body'));
    return buildParts(id, { kind: 'function', name: box.name, params, body }, usesIn);
  }
  // A type: what it holds, then what it can do.
  const type = field(node, 'type');
  const inside = type?.type === 'struct_type' ? (type.children[0]?.children ?? []) : (type?.children ?? []);
  const held = inside.flatMap((child) => {
    const names = child.children
      .filter((c) => c.field === 'name')
      .map((c) => words(tree.text.slice(c.start, c.end)));
    if (names.length === 0) return [];
    const isMethod = child.type === 'method_elem';
    return [
      {
        kind: isMethod ? ('member' as const) : ('state' as const),
        label: isMethod ? capital(names[0] ?? '') : `Remember ${listed(names)}`,
        range: steps.range(child),
      },
    ];
  });
  return members(id, own, held, usesIn);
}

export function javaParts(id: SymbolId, tree: CodeTree, around: Around): Part[] {
  const steps = new JavaSteps(tree);
  const usesIn = connections(around, id);
  const own = around.symbols.filter((s) => (id.includes('#') ? s.parentId === id : !s.parentId));
  if (!id.includes('#')) return members(id, own, [], usesIn);
  const box = around.symbols.find((s) => s.id === id);
  const node = box && nodeNamedAt(tree, tree.lines.offset(box.nameRange.start));
  if (!box || !node) return [];
  const body = field(node, 'body');
  if (box.kind === 'method') {
    const list = field(node, 'parameters');
    const names = list ? steps.params(node) : [];
    const params = names.length > 0 && list ? { names, range: steps.range(list) } : null;
    return buildParts(id, { kind: 'function', name: box.name, params, body: steps.body(body) }, usesIn);
  }
  const inside = (body?.children ?? []).flatMap((child) =>
    child.type === 'enum_body_declarations' ? child.children : [child],
  );
  const said = (at: CodeNode | undefined) => (at ? tree.text.slice(at.start, at.end) : '');
  const constants = inside.filter((child) => child.type === 'enum_constant');
  const [first, last] = [constants[0], constants[constants.length - 1]];
  const others = inside.flatMap((child): Array<{ kind: PartKind; label: string; range: Range }> => {
    const range = steps.range(child);
    if (child.type === 'field_declaration' || child.type === 'constant_declaration') {
      const names = child.children.filter((c) => c.field === 'declarator').map((c) => said(field(c, 'name')));
      return [{ kind: 'state', label: `Remember ${listed(names.map(words))}`, range }];
    }
    // What an interface describes has no box of its own.
    const isDescribed = child.type === 'method_declaration' && !field(child, 'body') && box.kind === 'type';
    const name = said(field(child, 'name'));
    if (isDescribed) {
      const label = question(name) || verbPhrase(name) || capital(words(name));
      return [{ kind: 'member', label, range }];
    }
    return child.type === 'static_initializer' || child.type === 'block'
      ? [{ kind: 'step', label: 'Set it up', range }]
      : [];
  });
  if (first && last) {
    const label = `Choose from ${listed(constants.map((one) => words(said(field(one, 'name')).toLowerCase())))}`;
    const range = { start: steps.range(first).start, end: steps.range(last).end };
    others.push({ kind: 'state', label, range });
  }
  return members(id, own, others, usesIn);
}

export function swiftParts(id: SymbolId, tree: CodeTree, around: Around): Part[] {
  const steps = new SwiftSteps(tree);
  const usesIn = connections(around, id);
  const own = around.symbols.filter((s) => (id.includes('#') ? s.parentId === id : !s.parentId));
  const say = (at: CodeNode | undefined) => (at ? tree.text.slice(at.start, at.end) : '');
  const box = around.symbols.find((s) => s.id === id);
  const makers = new Set(around.symbols.filter((s) => s.name === 'init').map((s) => s.id));
  const all = (others: Parameters<typeof members>[2]) =>
    members(id, own, others, usesIn).map((part) =>
      makers.has(part.uses[0] ?? '') && part.label === 'Init' ? { ...part, label: 'Set it up' } : part,
    );
  if (!id.includes('#')) {
    const loose = tree.root.children.filter(
      (node) =>
        !/^(import|class|protocol|function|property|typealias|operator|precedence_group)_declaration$|^(comment|directive)$/.test(
          node.type,
        ),
    );
    return all(drafted(steps.steps({ ...tree.root, children: loose })));
  }
  if (!box) return [];
  const nameAt = tree.lines.offset(box.nameRange.start);
  const node = swiftNodeAt(tree.root, nameAt, tree.lines.offset(box.range.start));
  if (!node) return [];
  // What this file's wires lead to and can be seen.
  for (const wire of around.wires) if (wire.kind === 'renders') steps.screens.add(nameOfBox(wire.to));

  if (/^(class|protocol)_declaration$/.test(node.type)) {
    const main = bodyOf(node, say);
    const held = [field(node, 'body')].flatMap((body) =>
      (body?.children ?? []).flatMap((c) => swiftHeld(c, steps, say, c === main)),
    );
    if (!main) return all(held);
    const list = codeOf(main);
    const root = steps.shown(list);
    const shown = buildParts(
      id,
      {
        kind: 'component',
        name: box.name,
        params: null,
        body: root
          ? [{ s: 'return', what: { t: 'markup', root }, range: root.range, gap: true }]
          : steps.steps(list),
      },
      usesIn,
    );
    const parts = [...all(held), ...shown];
    parts.sort((a, b) => (isBefore(a.range.start, b.range.start) ? -1 : 1));
    return parts.map((part, index) => ({ ...part, id: `${id}/part${index + 1}` }));
  }
  const names = steps.params(node);
  const taken = node.children.filter((child) => child.type === 'parameter');
  const [from, to] = [taken[0], taken[taken.length - 1]];
  const range = from && to && tree.lines.range(from.start, to.end);
  const code = node.type === 'property_declaration' ? field(node, 'computed_value') : field(node, 'body');
  const isShown = /\bsome\s+(View|Scene|ToolbarContent|Commands)\b/.test(box.returns ?? '');
  const list = codeOf(code ?? node);
  const root = isShown ? steps.shown(list) : undefined;
  const body: Step[] = root
    ? [{ s: 'return', what: { t: 'markup', root }, range: root.range, gap: true }]
    : swiftGiven(steps.steps(list));
  return buildParts(
    id,
    { kind: 'function', name: box.name, params: names.length > 0 && range ? { names, range } : null, body },
    usesIn,
  );
}
/** The statements of a function, or of a value that's worked out each time. */
function codeOf(node: CodeNode): CodeNode | undefined {
  const at = field(node, 'computed_value') ?? field(node, 'body') ?? node;
  const inner = at.children.find((child) => /^(computed_getter|computed_property)$/.test(child.type));
  return at.children.find((child) => child.type === 'statements') ?? (inner && codeOf(inner));
}
/** One line gives back what it comes to, without saying `return`. */
function swiftGiven(steps: Step[]): Step[] {
  const [only] = steps;
  if (steps.length !== 1 || only?.s !== 'do') return steps;
  return [
    { s: 'return', what: only.what, range: only.range, gap: only.gap, comment: only.comment, brief: true },
  ];
}
/** What a type keeps, and what a protocol asks for. Everything else has a box. */
function swiftHeld(
  node: CodeNode,
  steps: SwiftSteps,
  say: (at: CodeNode | undefined) => string,
  isMain: boolean,
): Array<{ kind: PartKind; label: string; range: Range }> {
  const range = steps.range(node);
  if (node.type === 'enum_entry') {
    const names = node.children.filter((child) => child.field === 'name').map((child) => words(say(child)));
    return [{ kind: 'choice', label: capital(listed(names)), range }];
  }
  if (node.type === 'protocol_function_declaration' && !field(node, 'body')) {
    const name = say(field(node, 'name'));
    return [{ kind: 'member', label: question(name) || verbPhrase(name) || capital(words(name)), range }];
  }
  if (!/^(protocol_)?property_declaration$/.test(node.type) || isMain || field(node, 'computed_value'))
    return [];
  const names = node.children
    .filter((child) => child.field === 'name' && child.type === 'pattern')
    .map((child) => words(say(child.children.find((c) => c.field === 'bound_identifier'))))
    .filter(Boolean);
  if (names.length === 0) return [];
  if (node.type === 'protocol_property_declaration')
    return [{ kind: 'member', label: capital(names[0] ?? ''), range }];
  const note = say(
    node.children.find((child) => child.type === 'modifiers')?.children.find((c) => c.type === 'attribute'),
  );
  const verb = /^@(Environment|EnvironmentObject)\b/.test(note)
    ? 'Use'
    : /^@Binding\b/.test(note)
      ? 'Take'
      : 'Remember';
  return [{ kind: verb === 'Take' ? 'input' : 'state', label: `${verb} ${listed(names)}`, range }];
}
const nameOfBox = (id: SymbolId) =>
  id
    .slice(id.indexOf('#') + 1)
    .replace(/~\d+$/, '')
    .split('.')
    .pop() ?? '';
/** `init` has no name of its own in the tree, so the start of the box counts as well. */
function swiftNodeAt(root: CodeNode, nameAt: number, start: number): CodeNode | undefined {
  let node: CodeNode | undefined = root;
  while (node) {
    if (node.start === start && /_declaration$/.test(node.type) && node.start <= nameAt) return node;
    node = node.children.find((child) => child.start <= start && nameAt < child.end && start < child.end);
  }
  return undefined;
}
function nodeNamedAt(tree: CodeTree, at: number): CodeNode | undefined {
  let node: CodeNode | undefined = tree.root;
  while (node && field(node, 'name')?.start !== at) {
    node = node.children.find((child) => child.start <= at && at < child.end);
  }
  return node;
}
