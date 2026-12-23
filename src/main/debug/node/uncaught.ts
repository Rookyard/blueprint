/**
 * V8 knows whether anybody catches an error, except in ES modules: there it always says yes, because
 * Node itself catches whatever comes out of a file, prints it and ends the program. So for those the
 * code is read. When no `try` stands between the throw and the end of the file, nobody catches it.
 */
/** One place on the way out, nearest to the throw first. */
export interface Step {
  /** The running code, or null for Node's own. */
  source: string | null;
  /** Counts from 0, as V8 does. */
  line: number;
  column: number;
}

/** Whether an error thrown at the first place leaves the file it came from. */
export async function leavesFile(steps: Step[]): Promise<boolean> {
  const { default: ts } = await import('typescript-api');
  type Node = import('typescript-api').Node;
  const files = new Map<string, import('typescript-api').SourceFile>();
  const nodeAt = (source: string, line: number, column: number): Node => {
    const file = files.get(source) ?? ts.createSourceFile('x.js', source, ts.ScriptTarget.Latest, true);
    files.set(source, file);
    const at = file.getPositionOfLineAndCharacter(line, column);
    let node: Node = file;
    for (;;) {
      const inner: Node | undefined = ts.forEachChild(node, (child) =>
        child.getStart(file) <= at && at < child.end ? child : undefined,
      );
      if (!inner) return node;
      node = inner;
    }
  };
  /** What an async function throws goes to who awaits it, and to nobody else. */
  let toAwaiter = false;
  for (const { source, line, column } of steps) {
    if (source === null) continue;
    let node: Node;
    try {
      node = nodeAt(source, line, column);
    } catch {
      return false;
    }
    let awaited = false;
    for (; ; node = node.parent) {
      if (ts.isAwaitExpression(node)) awaited = true;
      if (ts.isSourceFile(node)) return !toAwaiter || awaited;
      const { parent } = node;
      if (ts.isTryStatement(parent) && parent.tryBlock === node && parent.catchClause) return false;
      if (ts.isFunctionLike(node)) break;
    }
    if (toAwaiter && !awaited) return false;
    toAwaiter = Boolean(
      ts.canHaveModifiers(node) &&
        ts.getModifiers(node)?.some(({ kind }) => kind === ts.SyntaxKind.AsyncKeyword),
    );
  }
  return false;
}

/** Runs in the program. Its name is how a stop in there is known. */
export const LAST_WORDS = 'debug-last-words';
/**
 * For errors that nothing could stop at, such as those from Node's own functions in an ES module: a last
 * stop, when the way back is gone and only the error can tell where it was.
 */
export const LISTEN = `(function () {
  if (typeof process !== 'object' || !process.on) return;
  process.on('uncaughtExceptionMonitor', function (thrown) { debugger; });
})()
//# sourceURL=${LAST_WORDS}`;

/** The places an error names, as V8 writes them. */
export function placesOf(stack: string): Array<{ name: string; url: string; line: number; column: number }> {
  return [
    ...stack.matchAll(/^\s+at (?:(.*?) \()?((?:file:\/\/|node:|[a-z]:[\\/]|\/).*?):(\d+):(\d+)\)?$/gim),
  ].map(([, name, url = '', line, column]) => ({
    name: name?.replace(/^(async|new) /, '') ?? '',
    url,
    line: Number(line),
    column: Number(column) - 1,
  }));
}
export const isNodeLoader = (url: string | undefined): boolean =>
  url !== undefined && /^node:internal\/(modules|process\/(esm_loader|execution))/.test(url);
