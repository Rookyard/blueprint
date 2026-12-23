/** What taking a box apart has in common for every language: which boxes a part is, holds or leads to. */
import type { Part, PartKind, Range, SymbolId, SymbolNode, Wire } from '../../../shared';
import { contains, isBefore, shorten } from '../text';
import { buildParts } from './build';
import type { Step } from './model';
import { capital, question, verbPhrase, words } from './words';

export interface Around {
  /** Boxes in this file, in reading order. */
  symbols: SymbolNode[];
  /** Wires that start in this file. */
  wires: Wire[];
}

/** Which boxes a stretch of code is, holds or leads to. The ones it holds come first. */
export function connections(around: Around, id: SymbolId) {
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
/** The same for Flutter's widgets. */
const FLUTTER_MOMENTS: Record<string, string | undefined> = {
  initState: 'When it appears',
  didChangeDependencies: 'When what it stands on has changed',
  didUpdateWidget: 'When it has changed',
  dispose: 'Before it goes away',
};
/** And for scripts in Godot. */
const GODOT_MOMENTS: Record<string, string | undefined> = {
  _init: 'Set it up',
  _enter_tree: 'When it comes into the scene',
  _ready: 'When it and everything in it is there',
  _process: 'With every picture',
  _physics_process: 'With every step of the physics',
  _input: 'When a key, a button or the screen is touched',
  _unhandled_input: 'When nothing else took a key or a click',
  _draw: 'Draw it',
  _exit_tree: 'Before it leaves the scene',
};
const momentsOf = (path: string) =>
  path.endsWith('.dart') ? FLUTTER_MOMENTS : path.endsWith('.gd') ? GODOT_MOMENTS : REACT_MOMENTS;
const labelFor = (box: SymbolNode): string => {
  const said = box.doc && box.doc.length <= 80 ? box.doc.replace(/\.$/, '') : undefined;
  if (said) return capital(said);
  if (box.name === 'constructor' || box.name === '__init__') return 'Set it up';
  const moment = box.kind === 'method' ? momentsOf(box.path)[box.name] : undefined;
  if (moment) return moment;
  if (box.kind === 'component') return `Show the ${words(box.name)}`;
  if (box.kind === 'hook') return `Use ${words(box.name.replace(/^use/, ''))}`;
  if (box.kind === 'class' || box.kind === 'type' || box.kind === 'value') return capital(words(box.name));
  return question(box.name) || verbPhrase(box.name) || capital(words(box.name));
};
const kindFor = (box: SymbolNode): PartKind =>
  box.kind === 'component' ? 'markup' : box.kind === 'value' ? 'state' : 'member';

/** Everything in a file or a class that is a box, and what stands between them. */
export function members(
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

/** Loose code between the boxes of a file. */
export function drafted(steps: Step[]): Array<{ kind: PartKind; label: string; range: Range }> {
  return buildParts('loose', { kind: 'function', name: '', params: null, body: steps }, () => []).map(
    ({ kind, label, range }) => ({
      kind,
      label,
      range,
    }),
  );
}
