/** Finding a function or file by typing a bit of its name. */
import fuzzysort from 'fuzzysort';
import type { ProjectGraph, ProjectPath, SymbolId, SymbolKind } from '../../../../shared';
import { baseName, folderOf } from '../../../../shared';

export interface Place {
  /** A function's id, or a path. */
  id: string;
  name: string;
  kind: SymbolKind;
  path: ProjectPath;
  detail: string;
}

export function placeFor(graph: ProjectGraph, id: SymbolId | ProjectPath): Place {
  const symbol = graph.symbols[id];
  if (symbol) {
    return {
      id,
      name: id.slice(id.indexOf('#') + 1).replace(/~\d+$/, ''),
      kind: symbol.kind,
      path: symbol.path,
      detail: symbol.path,
    };
  }
  return { id, name: baseName(id), kind: 'file', path: id, detail: folderOf(id) || 'Top of the project' };
}
const all = (graph: ProjectGraph): Place[] => [
  ...Object.keys(graph.symbols).map((id) => placeFor(graph, id)),
  ...Object.keys(graph.files).map((path) => placeFor(graph, path)),
];

/** `near`: something that used to be there. With nothing typed, the likeliest places come first. */
export function findPlaces(
  graph: ProjectGraph,
  text: string,
  near?: { path: ProjectPath; name?: string },
  limit = 40,
): Place[] {
  const places = all(graph);
  const query = text.trim();
  if (query) {
    return fuzzysort.go(query, places, { keys: ['name', 'path'], limit }).map((r) => r.obj);
  }
  const name = near?.name?.split('.').at(-1)?.toLowerCase() ?? '';
  const alike = (place: Place) => {
    const other = place.name.split('.').at(-1)?.toLowerCase() ?? '';
    if (!name || place.kind === 'file') return 0;
    if (other === name) return 3;
    const words = (t: string) => new Set(t.split(/(?=[A-Z])|_/).map((w) => w.toLowerCase()));
    const mine = words(near?.name?.split('.').at(-1) ?? '');
    const theirs = words(place.name.split('.').at(-1) ?? '');
    const shared = [...mine].filter((w) => w.length > 2 && theirs.has(w)).length;
    return shared / Math.max(mine.size, theirs.size);
  };
  // People write about what code does more often than about its types and constants.
  const does = (kind: SymbolKind) => (kind === 'file' ? 0.2 : kind === 'type' || kind === 'value' ? 0 : 0.4);
  const points = (place: Place) =>
    alike(place) * 2 + (near && place.path === near.path ? 1 : 0) + does(place.kind);
  return places
    .map((place) => ({ place, points: points(place) }))
    .sort((a, b) => b.points - a.points)
    .slice(0, near ? 12 : limit)
    .map((p) => p.place);
}
