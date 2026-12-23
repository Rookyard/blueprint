/** What the card says about a function or file, worked out from the blueprint. No React in here. */
import {
  baseName,
  nameOfSymbol,
  ownWord,
  type ProjectGraph,
  type ProjectPath,
  pathOfSymbol,
  type SymbolId,
  type SymbolKind,
  type SymbolNode,
  type Wire,
} from '../../../../shared';

/** One end of a wire, ready to show and click. */
export interface End {
  /** A function's id, or a path when it's a whole file. */
  id: string;
  name: string;
  kind: SymbolKind;
  /** Only when it's in another file. */
  file?: string;
  path: ProjectPath;
  /** How many places it happens in. */
  times: number;
  how: Wire['kind'];
  likely: boolean;
}

export const kindWord: Record<SymbolKind, string> = {
  function: 'Function',
  component: 'Component',
  hook: 'Hook',
  method: 'Method',
  class: 'Class',
  type: 'Type',
  value: 'Value',
  style: 'Style',
  file: 'File',
};
/** "Function", and "Struct" or "Trait" where the language has a word of its own. */
export const wordFor = (symbol: SymbolNode): string => {
  const own = ownWord(symbol);
  return own ? own.charAt(0).toUpperCase() + own.slice(1) : kindWord[symbol.kind];
};
/** `Cart.add` for what's in a class. A namespace around it has no box, and says nothing here. */
export function fullName(graph: ProjectGraph, symbol: SymbolNode): string {
  const parent = symbol.parentId ? graph.symbols[symbol.parentId] : undefined;
  if (!parent) return symbol.name;
  const isJoined = /^(rust|cpp)$/.test(graph.files[symbol.path]?.language ?? '');
  return `${fullName(graph, parent)}${isJoined ? '::' : '.'}${symbol.name}`;
}
export const kindColor: Record<SymbolKind, string> = {
  function: 'var(--box-function)',
  component: 'var(--box-component)',
  hook: 'var(--box-hook)',
  method: 'var(--box-class)',
  class: 'var(--box-class)',
  type: 'var(--box-value)',
  value: 'var(--box-value)',
  style: 'var(--box-value)',
  file: 'var(--box-file)',
};

function endOf(graph: ProjectGraph, id: SymbolId, home: ProjectPath): Omit<End, 'times' | 'how' | 'likely'> {
  const symbol = graph.symbols[id];
  const path = symbol?.path ?? pathOfSymbol(id);
  const isFile = !id.includes('#');
  const name = isFile ? baseName(path) : (symbol?.name ?? nameOfSymbol(id));
  // `TimerDial` in `TimerDial.tsx`: the file adds nothing.
  const obvious = baseName(path).replace(/\.\w+$/, '') === name;
  return {
    id,
    path,
    name,
    kind: symbol?.kind ?? (isFile ? 'file' : 'function'),
    file: isFile || obvious || path === home ? undefined : baseName(path),
  };
}

/** Several wires to the same thing become one line. Order: where it first happens in the code. */
export function endsOf(
  graph: ProjectGraph,
  wires: Wire[] | undefined,
  end: 'from' | 'to',
  home: ProjectPath,
): End[] {
  const found = new Map<SymbolId, End & { at: number }>();
  for (const wire of wires ?? []) {
    const id = wire[end];
    const at = wire.sites[0]?.start.line ?? 0;
    const old = found.get(id);
    if (old) {
      old.times += wire.sites.length;
      old.likely &&= wire.certainty === 'likely';
      if (at < old.at) old.at = at;
      if (old.how === 'uses') old.how = wire.kind;
    } else {
      found.set(id, {
        ...endOf(graph, id, home),
        times: wire.sites.length,
        how: wire.kind,
        likely: wire.certainty === 'likely',
        at,
      });
    }
  }
  const list = [...found.values()];
  // What a function uses reads in the order it uses it. Who uses it: neighbours first, then by file.
  if (end === 'to') list.sort((a, b) => a.at - b.at);
  else {
    list.sort(
      (a, b) =>
        Number(b.path === home) - Number(a.path === home) || a.path.localeCompare(b.path) || a.at - b.at,
    );
  }
  return list.map(({ at: _at, ...rest }) => rest);
}

const fileEnd = (path: ProjectPath): End => ({
  id: path,
  path,
  name: baseName(path),
  kind: 'file',
  times: 1,
  how: 'uses',
  likely: false,
});
export function fileEnds(graph: ProjectGraph, path: ProjectPath): { usedBy: End[]; uses: End[] } {
  const usedBy = Object.values(graph.files)
    .filter((f) => f.path !== path && f.imports.includes(path))
    .map((f) => fileEnd(f.path));
  const uses = (graph.files[path]?.imports ?? []).filter((p) => p !== path).map(fileEnd);
  return { usedBy: usedBy.sort((a, b) => a.name.localeCompare(b.name)), uses };
}
/** The functions, components and so on written at the top of a file, in order. */
export function insideOf(graph: ProjectGraph, path: ProjectPath): SymbolNode[] {
  return (graph.files[path]?.symbols ?? [])
    .map((id) => graph.symbols[id])
    .filter((s): s is SymbolNode => s !== undefined && !s.parentId)
    .sort((a, b) => a.range.start.line - b.range.start.line);
}

/** What's declared inside a class or function. */
export const membersOf = (graph: ProjectGraph, symbol: SymbolNode): SymbolNode[] =>
  (graph.files[symbol.path]?.symbols ?? [])
    .map((id) => graph.symbols[id])
    .filter((s): s is SymbolNode => s?.parentId === symbol.id)
    .sort((a, b) => a.range.start.line - b.range.start.line);

const howWord: Record<Wire['kind'], string> = {
  calls: 'Calls',
  renders: 'Shows',
  creates: 'Makes a',
  uses: 'Uses',
  extends: 'Extends',
};
/** One end in words, for the tooltip and for people who listen instead of look. */
export function sayEnd(end: End, direction: 'in' | 'out', about: string): string {
  const verb = howWord[end.how].toLowerCase();
  const sentence = direction === 'in' ? `${end.name} ${verb} ${about}` : `${about} ${verb} ${end.name}`;
  const places = end.times > 1 ? ` in ${end.times} places` : '';
  return `${sentence}${places}${end.likely ? ', probably' : ''}. ${end.path}`;
}
