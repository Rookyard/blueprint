/**
 * What's on the sheet for a place in the blueprint: which boxes, which pins on them and which wires.
 * It decides what to leave out, so a picture never turns into spaghetti, and counts what it left out.
 */
import type {
  Area,
  LanguageId,
  Param,
  ProjectPath,
  SymbolId,
  SymbolKind,
  SymbolNode,
} from '../../../../shared';
import { nameOfSymbol, pathOfSymbol } from '../../../../shared';
import { type Atlas, BESIDE, isSheet, type Link, type LinkKind } from './atlas';
import { type Scope, scopeKey } from './scope';

export const MOST_BOXES = 40;
const MOST_INPUTS = 7;
const MOST_PINS = 12;
const MOST_ROWS = 8;
/** Rules of a stylesheet, which is there to be used and not to be read. */
const MOST_RULES = 5;
const MOST_FILES = 26;
const MOST_ROW_WIRES = 70;

export type BoxKind = SymbolKind | 'area' | 'folder';
/**
 * `full`: every pin. `short`: only its name, for the edges of a picture. `chip`: a loose type or value.
 * `file` and `group` list what's inside them.
 */
export type Look = 'full' | 'short' | 'chip' | 'file' | 'group';

export interface Pin {
  id: string;
  label: string;
  type?: string;
  optional?: boolean;
  /** For pins on the right: the wire that leaves here. */
  link?: Link;
  /** The box at the other end is on the sheet. */
  wired?: boolean;
  /** Stands for this many pins that didn't fit. */
  more?: number;
}
export interface Tile {
  id: SymbolId;
  kind: SymbolKind;
}
export interface Row {
  id: string;
  name: string;
  kind: BoxKind;
  tiles?: Tile[];
  extra?: number;
  wiredIn?: boolean;
  wiredOut?: boolean;
  more?: number;
  /** A method, under the class it belongs to. */
  inner?: boolean;
}
export interface SceneBox {
  id: string;
  look: Look;
  kind: BoxKind;
  /** The kind that gives it its color. For places: what they're mostly made of. */
  tint: BoxKind;
  name: string;
  /** The small line under the name: where it lives. */
  where: string;
  node?: SymbolNode;
  /** Not part of the place itself, only connected to it. */
  outside: boolean;
  inputs: Pin[];
  outputs: Pin[];
  returns?: string;
  rows: Row[];
  /** A file of HTML. */
  isPage?: boolean;
  /** Everything it connects to in the project, shown here or not. */
  usedBy: number;
  uses: number;
  /** Connections that lead to boxes that aren't on this sheet. */
  moreIn: number;
  moreOut: number;
  /** A wire arrives at its name on this sheet. */
  wiredIn?: boolean;
  /** Still being written: an agent is typing it and it isn't saved yet. */
  draft: boolean;
  change?: 'added' | 'changed';
}
export interface SceneWire {
  id: string;
  from: string;
  to: string;
  fromPin: string | null;
  toPin: string | null;
  kind: LinkKind;
  likely: boolean;
  links: Link[];
  /** One of too many. It shows when someone points at a box it belongs to. */
  minor?: boolean;
}
export interface Scene {
  key: string;
  boxes: SceneBox[];
  wires: SceneWire[];
  /** Boxes that belong here but were left out. */
  hidden: number;
  /** The box the picture is about. */
  center?: SymbolId;
}

export interface SceneOptions {
  /** Steps around one box, 1 to 3. */
  reach?: number;
  /** Boxes someone asked to see more of: `id in` or `id out`. */
  opened?: ReadonlySet<string>;
  /** Boxes someone asked for by name, from a pin whose box wasn't on the sheet. */
  extra?: ReadonlySet<SymbolId>;
  changed?: ReadonlyMap<SymbolId, 'added' | 'changed'>;
  /** Boxes in text that an agent is typing right now. */
  drafts?: readonly SymbolNode[];
}

export function buildScene(atlas: Atlas, scope: Scope, options: SceneOptions = {}): Scene {
  const key = scopeKey(scope);
  switch (scope.at) {
    case 'project':
      return { key, ...projectScene(atlas) };
    case 'area': {
      const area = atlas.area(scope.area);
      return { key, ...(area ? filesScene(atlas, area, area.files, area.folder) : nothing) };
    }
    case 'folder': {
      const area = atlas.area(scope.area);
      const files = area?.files.filter((f) => f.startsWith(`${scope.folder}/`)) ?? [];
      return { key, ...(area ? filesScene(atlas, area, files, scope.folder) : nothing) };
    }
    case 'file':
      return { key, ...fileScene(atlas, scope.path, options) };
    case 'box':
      return { key, ...boxScene(atlas, scope.id, options), center: scope.id };
    case 'changed':
      return { key, ...changedScene(atlas, options) };
  }
}
type Sheet = Omit<Scene, 'key'>;
const nothing: Sheet = { boxes: [], wires: [], hidden: 0 };

// The whole project

function projectScene(atlas: Atlas): Sheet {
  const { areas } = atlas.graph;
  const filled = areas.filter((a) => a.files.length > 0);
  // Tests and examples beside one folder of code: that folder is the project, so it shows its files.
  const main = filled.filter((a) => !BESIDE.has(a.id) && a.files.some((f) => atlas.inFile(f).length > 0));
  const small = atlas.small && { id: 'area:', name: '', folder: '', files: atlas.small };
  const only = small ?? (filled.length === 1 ? filled[0] : main.length === 1 ? main[0] : undefined);
  if (only && (filled.length === 1 || (only.files.length > 1 && only.files.length <= MOST_FILES))) {
    const sheet = filesScene(atlas, only, only.files, only.folder);
    const there = new Set(sheet.boxes.map((b) => b.id));
    const missing = filled.filter((a) => !there.has(a.id) && !a.files.every((f) => only.files.includes(f)));
    return { ...sheet, boxes: [...sheet.boxes, ...missing.map((a) => sideArea(atlas, a))] };
  }
  const weight = new Map(filled.map((a) => [a.id, a.files.length] as const));
  const shown = keepBest(filled, MOST_BOXES, (a) => weight.get(a.id) ?? 0);
  const boxes = shown.map((area) =>
    main.length > 0 && BESIDE.has(area.id)
      ? sideArea(atlas, area)
      : groupBox(atlas, area.id, 'area', area.name, area.folder, area.files),
  );
  const known = new Set(shown.map((a) => a.id));
  const wires = new WireSet();
  for (const link of everyLink(atlas, Object.keys(atlas.graph.files))) {
    const from = atlas.areaOf(pathOfSymbol(link.from))?.id;
    const to = atlas.areaOf(pathOfSymbol(link.to))?.id;
    if (from && to && from !== to && known.has(from) && known.has(to)) wires.add(from, null, to, null, link);
  }
  return finish(atlas, boxes, wires, filled.length - shown.length);
}

/** Another area, as one small box beside the files of this one. */
function sideArea(atlas: Atlas, area: Area): SceneBox {
  const inside = area.files.flatMap((f) => atlas.inFile(f));
  return {
    ...blank,
    id: area.id,
    look: 'short',
    kind: 'area',
    tint: mostly(inside, 'area'),
    name: area.name,
    where: count(area.files.length, 'file'),
    outside: true,
  };
}

function groupBox(
  atlas: Atlas,
  id: string,
  kind: 'area' | 'folder',
  name: string,
  folder: string,
  files: ProjectPath[],
): SceneBox {
  const boxCount = files.reduce((sum, f) => sum + atlas.inFile(f).length, 0);
  const best = keepBest(files, MOST_ROWS, (f) =>
    atlas.inFile(f).reduce((sum, s) => sum + (s.kind === 'style' ? 0.01 : 1), 0),
  );
  const rows: Row[] = best.map((path) => {
    const inside = atlas.inFile(path).filter((s) => !s.parentId || s.kind !== 'value');
    const tiles = [...inside].sort((a, b) => quiet(a) - quiet(b)).slice(0, 9);
    return {
      id: path,
      name: tail(path, folder),
      kind: 'file',
      tiles: tiles.map((s) => ({ id: s.id, kind: s.kind })),
      extra: inside.length - tiles.length,
    };
  });
  if (files.length > best.length) {
    rows.push({ id: '…', name: '', kind: 'file', more: files.length - best.length });
  }
  return {
    ...blank,
    id,
    look: 'group',
    kind,
    tint: mostly(
      files.flatMap((f) => atlas.inFile(f)),
      kind,
    ),
    name,
    // "0 boxes" would be wrong about files there was no room to read.
    where:
      boxCount === 0 && files.some((f) => atlas.graph.files[f]?.problem)
        ? `${count(files.length, 'file')}, only listed`
        : `${count(files.length, 'file')}, ${count(boxCount, 'box', 'boxes')}`,
    rows,
  };
}

// The files of an area

function filesScene(atlas: Atlas, area: Area, files: ProjectPath[], folder: string): Sheet {
  const styles = new Map([...stylesBeside(atlas, files), ...headersBeside(atlas, files)]);
  const groups = groupFiles(
    files.filter((f) => !styles.has(f)),
    folder,
  );
  const weigh = (g: FileGroup) =>
    g.files.reduce((sum, f) => sum + 1 + atlas.inFile(f).reduce((n, s) => n + atlas.degree(s.id), 0), 0);
  const shown = keepBest(groups, MOST_FILES, weigh);
  const hidden = groups.length - shown.length;

  const boxOfPath = new Map<ProjectPath, SceneBox>();
  const boxes: SceneBox[] = [];
  for (const group of shown) {
    const only = group.files[0];
    const box =
      group.files.length === 1 && only
        ? fileBox(
            atlas,
            only,
            folder,
            shown.length > 14 ? 5 : MOST_ROWS,
            files.filter((f) => styles.get(f) === only),
          )
        : groupBox(
            atlas,
            `folder:${group.folder}`,
            'folder',
            tail(group.folder, folder),
            group.folder,
            group.files,
          );
    boxes.push(box);
    for (const path of group.files) boxOfPath.set(path, box);
  }
  for (const [path, home] of styles) {
    const box = boxOfPath.get(home);
    if (box) boxOfPath.set(path, box);
  }

  const outside = new Map<string, { area: Area; weight: number }>();
  const inside = new Set(files);
  const links = everyLink(atlas, Object.keys(atlas.graph.files)).filter((l) => {
    const a = pathOfSymbol(l.from);
    const b = pathOfSymbol(l.to);
    if (a === b || (!inside.has(a) && !inside.has(b))) return false;
    for (const path of [a, b]) {
      const other = inside.has(path) ? undefined : atlas.areaOf(path);
      if (!other || other.id === area.id) continue;
      const entry = outside.get(other.id) ?? { area: other, weight: 0 };
      entry.weight++;
      outside.set(other.id, entry);
    }
    return true;
  });
  const near = keepBest([...outside.values()], MOST_BOXES - shown.length, (o) => o.weight);
  const nearIds = new Set(near.map((o) => o.area.id));
  for (const { area: other } of near) boxes.push(sideArea(atlas, other));

  const place = (id: SymbolId): { box: string; pin: string | null } | null => {
    const path = pathOfSymbol(id);
    const box = boxOfPath.get(path);
    if (box) {
      if (box.look !== 'file') return { box: box.id, pin: null };
      const top = topOf(atlas, id);
      const row =
        box.rows.find((r) => r.id === id) ??
        box.rows.find((r) => r.id === top) ??
        (path === box.id ? undefined : box.rows.find((r) => r.id === path)) ??
        box.rows.find((r) => r.more);
      return { box: box.id, pin: id === box.id ? null : (row?.id ?? null) };
    }
    const other = atlas.areaOf(path);
    return other && nearIds.has(other.id) ? { box: other.id, pin: null } : null;
  };
  const wires = new WireSet();
  for (const link of links) {
    const a = place(link.from);
    const b = place(link.to);
    // Every rule with a color from another sheet would send its own wire there.
    const isRule = isSheet(atlas.graph.files[pathOfSymbol(link.from)]?.language);
    if (a && b && a.box !== b.box) wires.add(a.box, isRule ? null : a.pin, b.box, b.pin, link);
  }
  if (wires.size > MOST_ROW_WIRES) wires.collapse();
  const sheet = finish(atlas, boxes, wires, hidden + outside.size - near.length);
  for (const box of sheet.boxes) {
    for (const row of box.look === 'file' ? box.rows : []) {
      row.wiredIn = sheet.wires.some((w) => w.to === box.id && w.toPin === row.id);
      row.wiredOut = sheet.wires.some((w) => w.from === box.id && w.fromPin === row.id);
    }
  }
  return sheet;
}

interface FileGroup {
  folder: ProjectPath;
  files: ProjectPath[];
}
/** A small area shows its files. A big one shows its folders, which open into their files. */
export function groupFiles(files: ProjectPath[], folder: string): FileGroup[] {
  const alone = files.map((f) => ({ folder: f, files: [f] }));
  if (files.length <= MOST_FILES) return alone;
  const start = folder ? folder.length + 1 : 0;
  const groups = new Map<string, ProjectPath[]>();
  for (const path of files) {
    const slash = path.startsWith(folder) ? path.indexOf('/', start) : path.lastIndexOf('/');
    const name = slash === -1 ? path : path.slice(0, slash);
    const list = groups.get(name);
    if (list) list.push(path);
    else groups.set(name, [path]);
  }
  if (groups.size === files.length) return alone;
  return [...groups].map(([name, list]) => ({
    folder: list.length === 1 ? (list[0] ?? name) : name,
    files: list,
  }));
}

/** `Cart.module.css` next to `Cart.tsx` belongs to it, and stands in its box. */
function stylesBeside(atlas: Atlas, files: ProjectPath[]): Map<ProjectPath, ProjectPath> {
  const stem = (path: string) => path.replace(/(\.module)?\.\w+$/, '').toLowerCase();
  const isStyle = (path: string) => isSheet(atlas.graph.files[path]?.language);
  const homes = new Map<string, ProjectPath>();
  for (const path of files)
    if (!isStyle(path) && !/\.(test|spec|stories)\./.test(path)) homes.set(stem(path), path);
  return new Map(
    files.flatMap((path) => {
      const home = isStyle(path) ? homes.get(stem(path)) : undefined;
      const isUsed = home && atlas.usersOf(path).some((link) => pathOfSymbol(link.from) === home);
      return home && isUsed ? [[path, home] as const] : [];
    }),
  );
}

/** `mixer.h` only says what's in `mixer.cpp`, often from another folder. They're one box. */
function headersBeside(atlas: Atlas, files: ProjectPath[]): Map<ProjectPath, ProjectPath> {
  const isHeader = (path: string) => /\.(h|hh|hpp|hxx)$/i.test(path);
  const stem = (path: string) =>
    nameOfSymbol(path)
      .replace(/\.\w+$/, '')
      .toLowerCase();
  const homes = new Map<string, ProjectPath[]>();
  for (const path of files) {
    if (isHeader(path) || !/^(c|cpp|objc)$/.test(atlas.graph.files[path]?.language ?? '')) continue;
    homes.set(stem(path), [...(homes.get(stem(path)) ?? []), path]);
  }
  return new Map(
    files.filter(isHeader).flatMap((path) => {
      const [home, ...others] = homes.get(stem(path)) ?? [];
      return home && others.length === 0 ? [[path, home] as const] : [];
    }),
  );
}

function fileBox(
  atlas: Atlas,
  path: ProjectPath,
  folder: string,
  most: number,
  styles: ProjectPath[],
): SceneBox {
  const tops = atlas.inFile(path).filter((s) => !s.parentId);
  const reach = (s: SymbolNode) => {
    const links = [...atlas.usedIn(s.id).map((l) => l.to), ...atlas.usersOf(s.id).map((l) => l.from)];
    const far = links.filter((id) => pathOfSymbol(id) !== path).length;
    const isPlain = quiet(s) === 1 && atlas.methodsOf(s.id).length === 0;
    return (isPlain ? 0 : 1000) + (s.exported ? 100 : 0) + Math.min(far, 99);
  };
  // One class in a file is all the file is about, so there's room for what it can do.
  const inside = new Map(tops.map((s) => [s.id, atlas.methodsOf(s.id)]));
  const methods = new Set([...inside.values()].flat());
  const usual = isSheet(atlas.graph.files[path]?.language) ? Math.min(most, MOST_RULES) : most;
  // "1 more" would take the very row it's about.
  const room = tops.length + methods.size === usual + 1 ? usual + 1 : usual;
  const best = new Set(
    keepBest([...tops, ...methods], room, (s) => (methods.has(s) ? 500 + atlas.degree(s.id) : reach(s))),
  );
  const rows: Row[] = tops.flatMap((s) => {
    if (!best.has(s)) return [];
    const own = (inside.get(s.id) ?? []).filter((m) => best.has(m));
    return [
      { id: s.id, name: s.name, kind: s.kind },
      ...own.map((m): Row => ({ id: m.id, name: m.name, kind: m.kind, inner: true })),
    ];
  });
  const isDeep = rows.some((row) => row.inner);
  const left = tops.length + (isDeep ? methods.size : 0) - rows.length;
  if (left > 0) rows.push({ id: `${path}…`, name: '', kind: 'file', more: left });
  for (const style of styles) rows.push({ id: style, name: nameOfSymbol(style), kind: 'file' });
  const file = atlas.graph.files[path];
  const at = path.lastIndexOf('/');
  const home = at === -1 ? '' : path.slice(0, at);
  return {
    ...blank,
    id: path,
    look: 'file',
    kind: 'file',
    tint: file?.language === 'html' ? fileTint('html') : mostly(tops, 'file'),
    name: nameOfSymbol(path),
    where: home && home !== folder ? home : count(file?.lines ?? 0, 'line'),
    rows,
    isPage: file?.language === 'html',
  };
}
/** Inner functions and methods count as the thing they're in. */
function topOf(atlas: Atlas, id: SymbolId): SymbolId {
  let at = id;
  for (let i = 0; i < 20; i++) {
    const parent = atlas.box(at)?.parentId;
    if (!parent) return at;
    at = parent;
  }
  return at;
}

// One file

function fileScene(atlas: Atlas, path: ProjectPath, options: SceneOptions): Sheet {
  const all = [...atlas.inFile(path)];
  const self = atlas.box(path);
  const drafts = (options.drafts ?? []).filter((d) => d.path === path && !atlas.graph.symbols[d.id]);
  // A stylesheet is its rules. As a whole it only stands there when it loads others.
  const isRules = isSheet(atlas.graph.files[path]?.language);
  if (self && (isRules ? atlas.usedIn(path).length > 0 : atlas.degree(path) > 0)) all.push(self);
  const isLoose = (s: SymbolNode) => quiet(s) === 1 && atlas.degree(s.id) === 0;
  const main = all.filter((s) => !isLoose(s));
  const loose = all.filter(isLoose);
  const weigh = (s: SymbolNode) =>
    atlas.degree(s.id) + (s.exported ? 6 : 0) + (options.extra?.has(s.id) ? 1000 : 0);
  const own = [...keepBest(main, MOST_FILES - drafts.length, weigh), ...drafts];
  const ownIds = new Set(own.map((s) => s.id));

  const near = new Map<SymbolId, number>();
  const touch = (id: SymbolId) => {
    if (pathOfSymbol(id) !== path && atlas.box(id)) near.set(id, (near.get(id) ?? 0) + 1);
  };
  for (const s of own) {
    for (const l of atlas.usedIn(s.id)) touch(l.to);
    if (s.id !== path || !isRules) for (const l of atlas.usersOf(s.id)) touch(l.from);
  }
  const roomOutside = Math.max(10, MOST_BOXES - own.length - Math.min(loose.length, 8));
  const want = (id: SymbolId) => (near.get(id) ?? 0) + (options.extra?.has(id) ? 1000 : 0);
  const outside = keepBest([...near.keys()], roomOutside, want);
  const room = MOST_BOXES - own.length - outside.length;
  const chips = loose.slice(0, Math.max(0, room));

  const shown = new Set([...ownIds, ...outside, ...chips.map((s) => s.id)]);
  const boxes = [
    ...own.map((s) => symbolBox(atlas, s, 'full', shown, { draft: drafts.includes(s), home: path })),
    ...outside.flatMap((id) => {
      const s = atlas.box(id);
      if (!s) return [];
      const box = symbolBox(atlas, s, 'short', shown, { outside: true });
      return [{ ...box, moreIn: 0, moreOut: 0 }];
    }),
    ...chips.map((s) => symbolBox(atlas, s, 'chip', shown, { home: path })),
  ];
  const wires = new WireSet();
  for (const s of own) {
    for (const l of atlas.usedIn(s.id)) if (shown.has(l.to)) wires.add(l.from, l.to, l.to, null, l);
    for (const l of s.id === path && isRules ? [] : atlas.usersOf(s.id)) {
      if (shown.has(l.from) && !ownIds.has(l.from)) wires.add(l.from, null, l.to, null, l);
    }
  }
  const hidden =
    main.length + drafts.length - own.length + near.size - outside.length + loose.length - chips.length;
  const sheet = finish(atlas, boxes, wires, hidden);
  // Every rule uses the same colors. That's worth knowing about one of them, not about all at once.
  if (isRules) {
    const users = new Map<string, number>();
    for (const wire of sheet.wires)
      if (ownIds.has(wire.from)) users.set(wire.to, (users.get(wire.to) ?? 0) + 1);
    for (const wire of sheet.wires)
      if (ownIds.has(wire.from) && (users.get(wire.to) ?? 0) > 5) {
        wire.minor = true;
        wire.fromPin = null;
        const box = sheet.boxes.find((b) => b.id === wire.from);
        if (box) box.outputs = box.outputs.filter((pin) => pin.id !== wire.to);
      }
  }
  return sheet;
}

// Around one box

function boxScene(atlas: Atlas, center: SymbolId, options: SceneOptions): Sheet {
  const start = atlas.box(center) ?? options.drafts?.find((d) => d.id === center);
  if (!start) return nothing;
  const reach = Math.max(1, Math.min(3, options.reach ?? 1));
  const opened = options.opened ?? new Set<string>();
  /** Which way each box was found, and how far out. Boxes found by opening a pin are never dropped. */
  const found = new Map<SymbolId, { side: 'in' | 'out' | 'both'; depth: number; asked: boolean }>();
  found.set(center, { side: 'both', depth: 0, asked: true });

  const add = (id: SymbolId, side: 'in' | 'out', depth: number, asked: boolean) => {
    const known = found.get(id);
    if (known) {
      known.asked ||= asked;
      return;
    }
    if (found.size >= MOST_BOXES) {
      const last = asked ? [...found].reverse().find(([, f]) => !f.asked) : undefined;
      if (!last) return;
      found.delete(last[0]);
    }
    found.set(id, { side, depth, asked });
  };
  const callers = atlas.usersOf(center);
  const calls = atlas.usedIn(center);
  const openIn = opened.has(`${center} in`);
  const openOut = opened.has(`${center} out`);
  const room = MOST_BOXES - 1;
  const roomIn = openIn ? room : Math.max(12, Math.min(room, 24 - calls.length));
  const roomOut = openOut ? room : Math.max(18, Math.min(room, 30 - callers.length));
  for (const l of calls.slice(0, roomOut)) add(l.to, 'out', 1, openOut || calls.length <= 18);
  for (const l of callers.slice(0, roomIn)) add(l.from, 'in', 1, openIn || callers.length <= 12);

  const expand = (id: SymbolId, side: 'in' | 'out', depth: number, most: number, asked: boolean) => {
    const links = side === 'in' ? atlas.usersOf(id) : atlas.usedIn(id);
    for (const l of links.slice(0, most)) add(side === 'in' ? l.from : l.to, side, depth, asked);
  };
  const openAsked = () => {
    for (const ask of opened) {
      const cut = ask.lastIndexOf(' ');
      const id = ask.slice(0, cut);
      const at = found.get(id);
      if (at && id !== center) expand(id, ask.slice(cut + 1) as 'in' | 'out', at.depth + 1, room, true);
    }
  };
  openAsked();
  for (const id of options.extra ?? []) if (atlas.box(id)) add(id, 'out', reach, true);
  for (let depth = 1; depth < reach; depth++) {
    for (const [id, f] of [...found]) {
      if (f.depth === depth && f.side !== 'both') expand(id, f.side, depth + 1, 6, false);
    }
    openAsked();
  }

  const shown = new Set(found.keys());
  const boxes: SceneBox[] = [];
  let hidden = 0;
  for (const [id, f] of found) {
    const s = id === center ? start : atlas.box(id);
    if (!s) continue;
    const wiredOut = f.side === 'out' && atlas.usedIn(id).some((l) => shown.has(l.to));
    const isOpen = opened.has(`${id} out`) || (wiredOut && f.depth < reach);
    const box = symbolBox(atlas, s, id === center || isOpen ? 'full' : 'short', shown);
    if (id === center) hidden += box.moreIn + box.moreOut;
    // Each side only leads further out: callers to their callers, calls to what they call.
    else if (f.side === 'in') box.moreOut = 0;
    else box.moreIn = 0;
    boxes.push(box);
  }
  const wires = new WireSet();
  // At one step, a wire between two neighbors only adds noise: the picture is about the middle.
  const plain = reach === 1 && opened.size === 0 && !options.extra?.size;
  for (const box of boxes) {
    for (const l of atlas.usedIn(box.id)) {
      if (!found.has(l.to) || (plain && box.id !== center && l.to !== center)) continue;
      wires.add(l.from, box.look === 'full' ? l.to : null, l.to, null, l);
    }
  }
  return finish(atlas, boxes, wires, hidden);
}

// Only what changed

function changedScene(atlas: Atlas, options: SceneOptions): Sheet {
  const changed = options.changed ?? new Map();
  const there = [...changed.keys()].filter((id) => atlas.box(id));
  const wanted = (id: SymbolId) => (options.extra?.has(id) ? 1000 : 0);
  const own = keepBest(there, MOST_FILES, (id) => atlas.degree(id) + wanted(id) + 1);
  const near = new Map<SymbolId, number>();
  for (const id of own) {
    for (const l of atlas.usedIn(id)) if (!changed.has(l.to)) near.set(l.to, (near.get(l.to) ?? 0) + 1);
    for (const l of atlas.usersOf(id))
      if (!changed.has(l.from)) near.set(l.from, (near.get(l.from) ?? 0) + 1);
  }
  const around = keepBest(
    [...near.keys()],
    MOST_BOXES - own.length,
    (id) => (near.get(id) ?? 0) + wanted(id),
  );
  const shown = new Set([...own, ...around]);
  const boxes = [...shown].flatMap((id) => {
    const s = atlas.box(id);
    const change = changed.get(id);
    if (!s) return [];
    const box = symbolBox(atlas, s, change ? 'full' : 'short', shown, { change, outside: !change });
    return [change ? box : { ...box, moreIn: 0, moreOut: 0 }];
  });
  const wires = new WireSet();
  for (const id of shown) {
    for (const l of atlas.usedIn(id)) {
      if (!shown.has(l.to) || (!changed.has(id) && !changed.has(l.to))) continue;
      wires.add(l.from, changed.has(id) ? l.to : null, l.to, null, l);
    }
  }
  return finish(atlas, boxes, wires, there.length - own.length + near.size - around.length);
}

// Boxes with pins

const blank = {
  outside: false,
  inputs: [],
  outputs: [],
  rows: [],
  usedBy: 0,
  uses: 0,
  moreIn: 0,
  moreOut: 0,
  draft: false,
} satisfies Partial<SceneBox>;

function symbolBox(
  atlas: Atlas,
  node: SymbolNode,
  look: Look,
  shown: ReadonlySet<SymbolId>,
  extra: { draft?: boolean; outside?: boolean; home?: ProjectPath; change?: 'added' | 'changed' } = {},
): SceneBox {
  const calls = atlas.usedIn(node.id);
  const callers = atlas.usersOf(node.id);
  const parent = node.parentId ? atlas.box(node.parentId) : undefined;
  const line = node.kind === 'file' ? '' : `:${node.range.start.line}`;
  const file = parent ? nameOfSymbol(node.path) : shortPath(node.path);
  const place = extra.home === node.path ? `line ${node.range.start.line}` : `${file}${line}`;
  const box: SceneBox = {
    ...blank,
    id: node.id,
    look,
    kind: node.kind,
    tint: node.kind === 'file' ? fileTint(atlas.graph.files[node.path]?.language) : node.kind,
    name: node.name,
    where:
      node.kind === 'file'
        ? wholeWords(atlas.graph.files[node.path]?.language)
        : parent
          ? `in ${parent.name}, ${place}`
          : place,
    node,
    outside: extra.outside ?? false,
    returns: node.returns,
    usedBy: callers.length,
    uses: calls.length,
    moreIn: callers.filter((l) => !shown.has(l.from)).length,
    moreOut: calls.filter((l) => !shown.has(l.to)).length,
    draft: extra.draft ?? false,
    change: extra.change,
  };
  if (look !== 'full') return box;

  const inputs = node.params.flatMap(splitParam);
  box.inputs = inputs.slice(0, inputs.length > MOST_INPUTS ? MOST_INPUTS - 1 : MOST_INPUTS);
  if (inputs.length > box.inputs.length) {
    box.inputs.push({ id: 'more', label: '', more: inputs.length - box.inputs.length });
  }
  const pins = calls.map((link): Pin => {
    const to = atlas.box(link.to);
    return { id: link.to, label: to?.name ?? nameOfSymbol(link.to), link, wired: shown.has(link.to) };
  });
  if (pins.length > MOST_PINS) {
    // Pins with a wire on this sheet always stay. The rest go behind one pin.
    const keep = keepBest(pins, MOST_PINS - 1, (p) => (p.wired ? 1000 : 0));
    const all = [...new Set([...keep, ...pins.filter((p) => p.wired)])];
    box.outputs = pins.filter((p) => all.includes(p));
    if (pins.length > all.length) box.outputs.push({ id: 'more', label: '', more: pins.length - all.length });
  } else {
    box.outputs = pins;
  }
  return box;
}

/** What a file is as one box. */
const wholeWords = (language: LanguageId | undefined) => {
  if (language === 'html') return 'page';
  return isSheet(language) ? 'stylesheet' : 'code outside functions';
};

const fileTint = (language: LanguageId | undefined): BoxKind =>
  language === 'html' ? 'component' : isSheet(language) ? 'style' : 'file';

/** `{ teas, chosen }: Props` becomes one pin for each name, like the props of a component read best. */
export function splitParam(param: Param): Pin[] {
  const name = param.name.trim();
  if (!name.startsWith('{')) {
    return [{ id: name, label: name, type: param.type, optional: param.optional }];
  }
  const types = new Map<string, string>();
  if (param.type?.trim().startsWith('{')) {
    for (const member of splitTop(inner(param.type), /[;,\n]/)) {
      const found = /^(?:readonly\s+)?([\w$]+)(\?)?\s*(\(|:)([\s\S]*)$/.exec(member);
      if (found?.[1]) types.set(found[1], found[3] === '(' ? 'function' : (found[4]?.trim() ?? ''));
    }
  }
  const pins = splitTop(inner(name), /,/).map((part): Pin => {
    const rest = part.startsWith('...');
    const label = /^[\w$]+/.exec(part.replace(/^\.\.\./, ''))?.[0] ?? part;
    return {
      id: label,
      label: rest ? `...${label}` : label,
      type: types.get(label),
      optional: part.includes('='),
    };
  });
  return pins.length > 0 ? pins : [{ id: name, label: name, type: param.type }];
}
const inner = (text: string) => text.trim().replace(/^\{/, '').replace(/\}$/, '');
/** Splits on a separator that isn't inside brackets. */
function splitTop(text: string, separator: RegExp): string[] {
  const parts: string[] = [];
  let depth = 0;
  let part = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i] ?? '';
    if ('([{<'.includes(c)) depth++;
    else if (')]}'.includes(c) || (c === '>' && text[i - 1] !== '=')) depth--;
    if (depth === 0 && separator.test(c)) {
      parts.push(part);
      part = '';
    } else part += c;
  }
  return [...parts, part].map((p) => p.trim()).filter(Boolean);
}

// Small helpers

class WireSet {
  private wires = new Map<string, SceneWire>();
  get size() {
    return this.wires.size;
  }
  add(from: string, fromPin: string | null, to: string, toPin: string | null, link: Link) {
    const id = `${from}|${fromPin ?? ''}>${to}|${toPin ?? ''}`;
    const wire = this.wires.get(id);
    if (!wire) {
      const { kind, likely } = link;
      this.wires.set(id, { id, from, to, fromPin, toPin, kind, likely, links: [link] });
      return;
    }
    if (wire.links.includes(link)) return;
    wire.links.push(link);
    wire.likely &&= link.likely;
    if (link.kind !== wire.kind) wire.kind = 'calls';
  }
  /** One wire for each pair of boxes instead of one for each pair of rows. */
  collapse() {
    const all = [...this.wires.values()];
    this.wires.clear();
    for (const w of all) for (const link of w.links) this.add(w.from, null, w.to, null, link);
  }
  list = () => [...this.wires.values()];
}
function finish(atlas: Atlas, boxes: SceneBox[], set: WireSet, hidden: number): Sheet {
  const wires = set.list();
  if (!boxes.some((b) => b.look === 'full')) {
    hideReachingBack(atlas, wires);
    hideMenus(atlas, wires);
    hideSecondHand(atlas, wires);
  }
  setAside(boxes, wires);
  const reached = new Set(wires.filter((w) => w.toPin === null).map((w) => w.to));
  return {
    boxes: boxes.map((b) => ({ ...b, wiredIn: reached.has(b.id) })),
    wires,
    hidden: Math.max(0, hidden),
  };
}

/**
 * A page loads its script, and the script takes hold of the page's elements. That's one thing said twice,
 * and drawn both ways the page would end up behind its own script. The same goes for an app whose parts use
 * a stylesheet that lies beside the app.
 */
function hideReachingBack(atlas: Atlas, wires: SceneWire[]) {
  const languageOf = (id: SymbolId) => atlas.graph.files[pathOfSymbol(id)]?.language;
  const isReaching = ({ links }: SceneWire) =>
    links.every(({ from, to }) => {
      const language = languageOf(to);
      return isSheet(language) || (language === 'html' && /script$/.test(languageOf(from) ?? ''));
    });
  const reaching = wires.filter(isReaching);
  if (reaching.length === 0) return;
  const next = new Map<string, string[]>();
  for (const w of wires) if (!reaching.includes(w)) next.set(w.from, [...(next.get(w.from) ?? []), w.to]);
  for (const wire of reaching) {
    const seen = new Set([wire.to]);
    for (const id of seen) for (const to of next.get(id) ?? []) seen.add(to);
    if (seen.has(wire.from)) wire.minor = true;
  }
}

/** The menu at the top of every page leads to every other page. What each of them loads says more. */
function hideMenus(atlas: Atlas, wires: SceneWire[]) {
  const isPage = (id: SymbolId) => atlas.graph.files[pathOfSymbol(id)]?.language === 'html';
  const isMenu = (w: SceneWire) =>
    w.links.every(({ kind, from, to }) => kind === 'uses' && isPage(from) && isPage(to));
  const tied = new Set(wires.filter((w) => !w.minor && !isMenu(w)).flatMap((w) => [w.from, w.to]));
  for (const w of wires) if (isMenu(w) && tied.has(w.from) && tied.has(w.to)) w.minor = true;
}

/**
 * What a page loads together also uses each other: a script names a class, a stylesheet takes a color from
 * the one before it. The wires from the page to both say enough about that.
 */
function hideSecondHand(atlas: Atlas, wires: SceneWire[]) {
  const languageOf = (id: SymbolId) => atlas.graph.files[pathOfSymbol(id)]?.language;
  const into = new Map<string, Set<string>>();
  for (const w of wires) if (!w.minor) into.set(w.to, (into.get(w.to) ?? new Set()).add(w.from));
  for (const w of wires) {
    // A page that others build on loads its stylesheet itself.
    if (w.minor || languageOf(w.from) === 'html') continue;
    if (!w.links.every(({ to }) => isSheet(languageOf(to)))) continue;
    const isRule = w.links.every(({ from }) => isSheet(languageOf(from)));
    const both = [...(into.get(w.to) ?? [])].filter((id) => into.get(w.from)?.has(id));
    if (both.some((id) => isRule || languageOf(id) === 'html')) w.minor = true;
  }
}

/**
 * Everything connects to everything in a big project. The drawing shows the wires that carry most,
 * and every box keeps its strongest one, so nothing looks alone that isn't.
 */
function setAside(boxes: SceneBox[], wires: SceneWire[]) {
  const places = !boxes.some((b) => b.look === 'full');
  const most = places ? Math.max(20, Math.round(boxes.length * 1.5)) : 64;
  if (wires.filter((w) => !w.minor).length <= most) return;
  // Tests touch everything, so theirs would be the thickest wires. What they test matters more.
  const weight = (w: SceneWire) => (BESIDE.has(w.from) ? w.links.length / 1000 : w.links.length);
  const byWeight = wires.filter((w) => !w.minor).sort((a, b) => weight(b) - weight(a));
  const pairs = new Set<string>();
  const keep = new Set<SceneWire>();
  const seen = new Set<string>();
  for (const w of byWeight) {
    // Two areas that use each other get one wire, the way it's used most.
    if (places && pairs.has(`${w.to}>${w.from}`)) continue;
    if (seen.has(w.from) && seen.has(w.to)) continue;
    keep.add(w);
    pairs.add(`${w.from}>${w.to}`);
    seen.add(w.from);
    seen.add(w.to);
  }
  for (const w of byWeight) {
    if (keep.size >= most) break;
    if (places && pairs.has(`${w.to}>${w.from}`)) continue;
    keep.add(w);
    pairs.add(`${w.from}>${w.to}`);
  }
  for (const w of wires) if (!keep.has(w)) w.minor = true;
}

function everyLink(atlas: Atlas, files: ProjectPath[]): Link[] {
  const links: Link[] = [];
  for (const path of files) {
    links.push(...atlas.usedIn(path));
    for (const s of atlas.inFile(path)) {
      for (const link of atlas.usedIn(s.id)) if (link.kind !== 'has') links.push(link);
    }
  }
  return links;
}
/** The best few by weight, still in their original order. */
export function keepBest<T>(items: readonly T[], most: number, weigh: (item: T) => number): T[] {
  if (items.length <= most) return [...items];
  const best = new Set(
    items
      .map((item, index) => ({ item, index, weight: weigh(item) }))
      .sort((a, b) => b.weight - a.weight || a.index - b.index)
      .slice(0, Math.max(0, most))
      .map((i) => i.item),
  );
  return items.filter((i) => best.has(i));
}
const LEAD: SymbolKind[] = ['component', 'hook', 'class', 'function', 'style', 'value', 'type'];
/** A folder of screens looks like screens, a folder of hooks like hooks. */
function mostly(symbols: SymbolNode[], fallback: BoxKind): BoxKind {
  const counts = new Map<SymbolKind, number>();
  for (const s of symbols) {
    if (!s.parentId) counts.set(s.kind, (counts.get(s.kind) ?? 0) + (quiet(s) ? 0.01 : 1));
  }
  const best = [...counts].sort((a, b) => b[1] - a[1] || LEAD.indexOf(a[0]) - LEAD.indexOf(b[0]))[0];
  return best?.[0] ?? fallback;
}
/** Types, plain values and styles step back behind things that do something. */
const quiet = (s: SymbolNode) => (s.kind === 'type' || s.kind === 'value' || s.kind === 'style' ? 1 : 0);
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const tail = (path: string, folder: string) =>
  folder && path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : path;
/** `src/components/TimerDial.tsx` becomes `components/TimerDial.tsx`. */
export function shortPath(path: ProjectPath): string {
  const parts = path.split('/');
  return parts.length <= 2 ? path.replace(/^src\//, '') : parts.slice(-2).join('/');
}
