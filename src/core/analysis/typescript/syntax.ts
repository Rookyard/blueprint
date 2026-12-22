/** Questions about TypeScript syntax that several readers here ask. */
import ts from 'typescript-api';

export type Fn =
  | ts.FunctionDeclaration
  | ts.FunctionExpression
  | ts.ArrowFunction
  | ts.MethodDeclaration
  | ts.ConstructorDeclaration
  | ts.AccessorDeclaration;

/** An expression without the wrapping that doesn't change its value. */
export function bare(node: ts.Expression): ts.Expression {
  let at = node;
  while (
    ts.isParenthesizedExpression(at) ||
    ts.isAsExpression(at) ||
    ts.isSatisfiesExpression(at) ||
    ts.isNonNullExpression(at) ||
    ts.isTypeAssertionExpression(at)
  ) {
    at = at.expression;
  }
  return at;
}

export const isInlineFunction = (node: ts.Node): node is ts.ArrowFunction | ts.FunctionExpression =>
  ts.isArrowFunction(node) || ts.isFunctionExpression(node);

/** The last name in `React.memo` or `memo`. */
export function calleeName(node: ts.Expression): string {
  const at = bare(node);
  if (ts.isIdentifier(at)) return at.text;
  if (ts.isPropertyAccessExpression(at)) return at.name.text;
  if (ts.isCallExpression(at)) return calleeName(at.expression);
  return '';
}

/** Calls that take a function and give back the same function with something added. */
const WRAPPERS = new Set([
  'memo',
  'forwardRef',
  'observer',
  'useCallback',
  'useEvent',
  'useEffectEvent',
  'useMemoizedFn',
  'debounce',
  'throttle',
  'once',
  'memoize',
  'memoizeOne',
  'cache',
  'action',
  'asyncHandler',
  'catchAsync',
  'expressAsyncHandler',
  'wrapAsync',
  'defineComponent',
]);
export const isWrapper = (name: string) => WRAPPERS.has(name) || /^with[A-Z]/.test(name);
const COMPONENT_WRAPPERS = new Set(['memo', 'forwardRef', 'observer', 'lazy', 'defineComponent', 'connect']);
export const wrapsComponent = (name: string) => COMPONENT_WRAPPERS.has(name) || /^with[A-Z]/.test(name);

/** The function a variable holds, also when it's wrapped: `memo(forwardRef((props, ref) => ...))`. */
export function functionIn(
  input: ts.Expression | undefined,
): ts.ArrowFunction | ts.FunctionExpression | undefined {
  if (!input) return undefined;
  const node = bare(input);
  if (isInlineFunction(node)) return node;
  if (ts.isCallExpression(node) && isWrapper(calleeName(node.expression))) {
    for (const argument of node.arguments) {
      const inner = functionIn(argument);
      if (inner) return inner;
    }
  }
  return undefined;
}

export function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return ts.canHaveModifiers(node) && Boolean(ts.getModifiers(node)?.some((m) => m.kind === kind));
}
export const isExported = (node: ts.Node) => hasModifier(node, ts.SyntaxKind.ExportKeyword);
export const isDefault = (node: ts.Node) => hasModifier(node, ts.SyntaxKind.DefaultKeyword);

/** A property's name when it can be known by reading: `a`, `'a'`, `1`, `#a`, `['a']`. */
export function staticName(name: ts.PropertyName | ts.Node | undefined): string | undefined {
  if (!name) return undefined;
  if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name)) return name.text;
  if (ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) return name.text;
  if (ts.isComputedPropertyName(name)) {
    const inner = bare(name.expression);
    if (ts.isStringLiteralLike(inner) || ts.isNumericLiteral(inner)) return inner.text;
    if (ts.isPropertyAccessExpression(inner) && inner.getText().startsWith('Symbol.')) return inner.getText();
  }
  return undefined;
}

export function containsJsx(node: ts.Node): boolean {
  return (
    ts.isJsxElement(node) ||
    ts.isJsxSelfClosingElement(node) ||
    ts.isJsxFragment(node) ||
    Boolean(ts.forEachChild(node, containsJsx))
  );
}

/** `module.exports`, and `exports` itself. */
export function isModuleExports(node: ts.Expression): boolean {
  if (ts.isIdentifier(node)) return node.text === 'exports';
  return (
    ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'module' &&
    node.name.text === 'exports'
  );
}

/** `require('fs')` and `require('path').join`: an import, written the old way. */
export function isRequire(input: ts.Expression | undefined): boolean {
  if (!input) return false;
  let node = bare(input);
  while (ts.isPropertyAccessExpression(node)) node = bare(node.expression);
  const [first, ...more] = ts.isCallExpression(node) ? node.arguments : [];
  return (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'require' &&
    first !== undefined &&
    ts.isStringLiteralLike(first) &&
    more.length === 0
  );
}

/** The `./cart` in `require('./cart')` and in `require('./cart').total`: a file of this project, passed on. */
export function requiredFile(input: ts.Expression): ts.StringLiteralLike | undefined {
  let node = bare(input);
  if (ts.isPropertyAccessExpression(node)) node = bare(node.expression);
  if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) return undefined;
  const [first] = node.arguments;
  if (node.expression.text !== 'require' || !first || !ts.isStringLiteralLike(first)) return undefined;
  return first.text.startsWith('.') ? first : undefined;
}

/** Problems the parser itself found. Not public in the compiler's types, but always there. */
export function syntaxProblems(source: ts.SourceFile): readonly ts.DiagnosticWithLocation[] {
  return (source as unknown as { parseDiagnostics?: ts.DiagnosticWithLocation[] }).parseDiagnostics ?? [];
}

/** Every name a pattern like `{ a, b: [c] }` makes. */
export function namesIn(pattern: ts.BindingName): ts.BindingElement[] {
  if (ts.isIdentifier(pattern)) return [];
  const found: ts.BindingElement[] = [];
  for (const element of pattern.elements) {
    if (ts.isOmittedExpression(element)) continue;
    if (ts.isIdentifier(element.name)) found.push(element);
    else found.push(...namesIn(element.name));
  }
  return found;
}
