/** What boxes and wires are called, for the hover line over a wire and for screen readers. */
import { ownWord, type SymbolId, type SymbolNode } from '../../../../shared';
import type { Atlas, Link, LinkKind } from './atlas';
import { type BoxKind, count, type SceneBox, type SceneWire } from './scene';

const KINDS: Record<BoxKind, string> = {
  function: 'function',
  component: 'component',
  hook: 'hook',
  method: 'method',
  class: 'class',
  type: 'type',
  value: 'value',
  style: 'style',
  file: 'file',
  area: 'area',
  folder: 'folder',
};
/** An element of a page looks like a component and is called what it is. So is a struct or a trait. */
export const kindWord = (kind: BoxKind, name = '', symbol?: SymbolNode) =>
  kind === 'component' && /^[#.]/.test(name) ? 'element' : ((symbol && ownWord(symbol)) ?? KINDS[kind]);
const VERBS: Record<LinkKind, string> = {
  calls: 'calls',
  renders: 'renders',
  creates: 'creates',
  uses: 'uses',
  extends: 'extends',
  has: 'has',
};
export const verb = (kind: LinkKind) => VERBS[kind];

/** "App calls addBrew in finish, line 21" */
export function sayLink(link: Link, atlas: Atlas): string {
  const from = atlas.box(link.from);
  const to = atlas.box(link.to);
  if (!from || !to) return '';
  const parent = from.parentId && from.parentId !== link.to ? atlas.box(from.parentId) : undefined;
  const who = parent && link.kind !== 'has' ? parent.name : from.name;
  const inside = parent && link.kind !== 'has' ? ` in ${from.name}` : '';
  const line = link.sites[0]?.range.start.line;
  const self = link.from === link.to;
  const what = self ? 'itself' : to.name;
  const says = `${self ? from.name : who}${link.likely ? ' probably' : ''} ${VERBS[link.kind]} ${what}${self ? '' : inside}`;
  if (!line) return says;
  return link.sites.length > 1
    ? `${says}, ${link.sites.length} times, first on line ${line}`
    : `${says}, line ${line}`;
}
export function sayWire(wire: SceneWire, names: ReadonlyMap<string, string>, atlas: Atlas): string {
  const only = wire.links[0];
  if (wire.links.length === 1 && only) return sayLink(only, atlas);
  const from = names.get(wire.from) ?? '';
  const to = names.get(wire.to) ?? '';
  return `${from} uses ${to} in ${count(wire.links.length, 'place')}`;
}

const list = (names: string[], total: number): string => {
  if (total === 0) return 'nothing';
  const shown = names.slice(0, 3);
  const rest = total - shown.length;
  return rest > 0 ? `${shown.join(', ')} and ${rest} more` : shown.join(', ');
};
/** "useCountdown, hook, used by App, uses 0" */
export function sayBox(box: SceneBox, atlas: Atlas): string {
  if (box.look === 'group') return `${box.name}, ${KINDS[box.kind]}, ${box.where}`;
  if (box.look === 'file') {
    const inside = box.rows.filter((row) => !row.more).map((row) => row.name);
    const more = box.rows.find((row) => row.more)?.more ?? 0;
    return `${box.name}, file, ${inside.length ? `has ${list(inside, inside.length + more)}` : 'has no boxes'}`;
  }
  if (box.kind === 'area') return `${box.name}, area, ${box.where}`;
  return `${box.name}, ${kindWord(box.kind, box.name, box.node)}, ${sayConnections(box.id, atlas)}`;
}
export function sayConnections(id: SymbolId, atlas: Atlas): string {
  const users = atlas.usersOf(id);
  const names = users.map((l) => atlas.box(l.from)?.name ?? '');
  return `used by ${list(names, users.length)}, uses ${atlas.usedIn(id).length}`;
}
