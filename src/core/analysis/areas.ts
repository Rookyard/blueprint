/** Groups a project's files the way a person would explain it: "Screens", "Hooks", "Data". */
import type { Area, ProjectPath } from '../../shared';
import { baseName, folderOf } from '../../shared';

const MOST = 12;

/** Folder names that have a better name in plain words. */
const FRIENDLY: Record<string, string> = {
  api: 'API',
  apis: 'APIs',
  app: 'App',
  assets: 'Assets',
  auth: 'Sign-in',
  bin: 'Commands',
  cli: 'Command line',
  cmd: 'Commands',
  common: 'Shared',
  comp: 'Components',
  config: 'Settings',
  configs: 'Settings',
  controllers: 'Controllers',
  core: 'Core',
  css: 'Styles',
  ctx: 'Context',
  db: 'Database',
  docs: 'Docs',
  dto: 'Data shapes',
  e2e: 'Tests',
  examples: 'Examples',
  handlers: 'Handlers',
  helpers: 'Helpers',
  hoc: 'Wrappers',
  i18n: 'Translations',
  img: 'Images',
  infra: 'Infrastructure',
  interfaces: 'Types',
  lib: 'Library',
  libs: 'Libraries',
  locales: 'Translations',
  middleware: 'Middleware',
  middlewares: 'Middleware',
  migrations: 'Database changes',
  models: 'Models',
  pages: 'Pages',
  pkg: 'Packages',
  prisma: 'Database',
  public: 'Public files',
  routes: 'Routes',
  schemas: 'Data shapes',
  screens: 'Screens',
  scripts: 'Scripts',
  src: 'App',
  stores: 'State',
  store: 'State',
  types: 'Types',
  typings: 'Types',
  ui: 'Interface',
  util: 'Utilities',
  utils: 'Utilities',
  views: 'Screens',
  workers: 'Background work',
};
const CAPITALS = new Set(
  'ai api aws cdn cli cms cpu crm css csv db dom faq gpu html http https id ide io ios ip json jwt mcp orm os pdf rpc rss sdk seo smtp sql sso svg tls ui url ux vm xml'.split(
    ' ',
  ),
);
/** Folders that only hold other folders worth naming. */
const HOLDERS = new Set([
  'packages',
  'apps',
  'libs',
  'modules',
  'features',
  'services',
  'plugins',
  'domains',
  'crates',
  'internal',
  'pkg',
]);
const WRAPPERS = new Set(['src', 'source', 'sources', 'app', 'lib', 'main', 'java', 'python']);
const TEST_FOLDERS = new Set([
  'test',
  'tests',
  '__tests__',
  'spec',
  'specs',
  'e2e',
  'cypress',
  '__mocks__',
  'testing',
]);

export function isTestFile(path: ProjectPath): boolean {
  if (
    path
      .split('/')
      .slice(0, -1)
      .some((folder) => TEST_FOLDERS.has(folder.toLowerCase()))
  )
    return true;
  const name = baseName(path);
  return (
    /\.(test|spec|e2e|cy|stories)\.[a-z]+$/i.test(name) ||
    /^test_.+\.py$|_test\.(py|go)$|^conftest\.py$|[a-z]Tests?\.swift$/.test(name)
  );
}
const isSetupFile = (path: ProjectPath) =>
  /(^|\/)Package(@swift-[\d.]+)?\.swift$/.test(path) ||
  /(^|\/)([^/]*\.config|\.[^/]*rc)\.[a-z.]+$|(^|\/)(setup|noxfile|gulpfile|gruntfile|jest\.setup|vitest\.setup|vite-env\.d|next-env\.d|env\.d)\.[a-z]+$/i.test(
    path,
  );

/** `user-profile` and `userProfile` become `User profile`. */
export function friendlyName(folder: string): string {
  const known = FRIENDLY[folder.toLowerCase()];
  if (known) return known;
  const words = folder
    .replace(/^[@._]+/, '')
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[\s._-]+/)
    .filter(Boolean);
  if (words.length === 0) return folder;
  const text = words
    .map((word) => (CAPITALS.has(word.toLowerCase()) ? word.toUpperCase() : word.toLowerCase()))
    .join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

interface Group {
  folder: ProjectPath;
  files: ProjectPath[];
  /** Only the files right in the folder, after its subfolders got groups of their own. */
  rest?: boolean;
  name?: string;
  id?: string;
}

export function makeAreas(paths: ProjectPath[]): Area[] {
  const all = [...new Set(paths)].sort();
  if (all.length === 0) return [];
  const tests = all.filter(isTestFile);
  const setup = all.filter((path) => !isTestFile(path) && isSetupFile(path));
  const aside = new Set([...tests, ...setup]);
  let code = all.filter((path) => !aside.has(path));
  if (code.length === 0) {
    code = tests.length > 0 ? tests.splice(0) : setup.splice(0);
  }
  const room = MOST - Number(tests.length > 0) - Number(setup.length > 0);

  let groups = splitUp(code, room);
  if (groups.length === 1 && groups[0]) groups = splitByName(groups[0], room);

  const areas: Area[] = groups.map((group) => ({
    id: group.id ?? `area:${group.folder}`,
    name: group.name ?? nameFor(group),
    folder: group.folder,
    files: group.files,
  }));
  tellApart(areas);
  if (tests.length > 0) {
    areas.push({ id: 'area:tests', name: 'Tests', folder: sharedFolder(tests), files: tests });
  }
  if (setup.length > 0) {
    areas.push({ id: 'area:setup', name: 'Project setup', folder: sharedFolder(setup), files: setup });
  }
  return areas;
}

function sharedFolder(paths: ProjectPath[]): ProjectPath {
  let folder = folderOf(paths[0] ?? '');
  while (folder !== '' && !paths.every((path) => path.startsWith(`${folder}/`))) folder = folderOf(folder);
  return folder;
}

/** One step down: a group for each subfolder, and one for the files right here. */
function childrenOf(group: Group): Group[] {
  const prefix = group.folder === '' ? 0 : group.folder.length + 1;
  const folders = new Map<string, ProjectPath[]>();
  const own: ProjectPath[] = [];
  for (const path of group.files) {
    const slash = path.indexOf('/', prefix);
    if (slash === -1) own.push(path);
    else {
      const folder = path.slice(0, slash);
      const list = folders.get(folder);
      if (list) list.push(path);
      else folders.set(folder, [path]);
    }
  }
  const result: Group[] = [...folders].map(([folder, files]) => ({ folder, files }));
  if (own.length > 0) result.unshift({ folder: group.folder, files: own, rest: true });
  return result;
}

/** Goes through folders that hold nothing but one other folder. */
function settle(group: Group): Group {
  let at = group;
  while (!at.rest) {
    const [only, ...others] = childrenOf(at);
    if (!only || others.length > 0 || only.rest) return at;
    at = only;
  }
  return at;
}

function splitUp(files: ProjectPath[], room: number): Group[] {
  let groups: Group[] = [settle({ folder: '', files })];
  const closed = new Set<Group>();
  for (;;) {
    // Folders that only hold others come first, then whatever is biggest.
    const isHolder = (group: Group) => {
      const name = baseName(group.folder).toLowerCase();
      if (group.folder === '' || HOLDERS.has(name)) return true;
      // The `src` of one package among others is that package, and stays whole while it's small.
      return WRAPPERS.has(name) && !group.folder.split('/').some((part) => HOLDERS.has(part));
    };
    const total = files.length;
    const next = groups
      .filter((group) => !group.rest && !closed.has(group))
      .filter((group) => {
        const parts = childrenOf(group).length;
        if (parts < 2) return false;
        if (groups.length === 1) return true;
        if (isHolder(group)) return true;
        if (group.files.length <= Math.max(12, total * 0.3)) return false;
        // One area with nearly everything in it says nothing, however many folders it has.
        return parts <= 8 || (group.files.length > total * 0.5 && room - groups.length >= 3);
      })
      .sort((a, b) => Number(isHolder(b)) - Number(isHolder(a)) || b.files.length - a.files.length)[0];
    if (!next) break;
    let parts = childrenOf(next).map(settle);
    const space = room - (groups.length - 1);
    if (parts.length > space) {
      if (groups.length > 2 && space < 3) {
        closed.add(next);
        continue;
      }
      const name = groups.length > 1 && next.folder !== '' ? `Other ${lowerName(next.folder)}` : undefined;
      parts = gather(parts, next, Math.max(2, space), name);
    }
    groups = groups.flatMap((group) => (group === next ? parts : [group]));
  }
  return groups;
}

const lowerName = (folder: string) => {
  const name = friendlyName(baseName(folder));
  return /^[A-Z][a-z]/.test(name) ? name.toLowerCase() : name;
};

/** Keeps the biggest parts and puts the small ones together. */
function gather(parts: Group[], parent: Group, space: number, name = 'Everything else'): Group[] {
  const bySize = [...parts].sort((a, b) => b.files.length - a.files.length);
  const keep = new Set(bySize.filter((part) => !part.rest).slice(0, space - 1));
  const others = parts.filter((part) => !keep.has(part));
  return [
    ...parts.filter((part) => keep.has(part)),
    {
      folder: parent.folder,
      files: others.flatMap((part) => part.files).sort(),
      rest: true,
      name,
    },
  ];
}

/** All files in one folder: names are the only thing left to go by. */
function splitByName(group: Group, room: number): Group[] {
  const { files, folder } = group;
  if (files.length < 2) return [group];
  if (files.length <= Math.min(6, room)) {
    return files.map((path) => ({
      folder,
      files: [path],
      id: `area:${path}`,
      name: friendlyName(stem(path)),
    }));
  }
  const roles = new Map<string, ProjectPath[]>();
  const put = (role: string, path: ProjectPath) => roles.set(role, [...(roles.get(role) ?? []), path]);
  const heads = new Map<string, number>();
  const headOf = (path: ProjectPath) => /^[a-z\d]+|^[A-Z][a-z\d]*/.exec(stem(path))?.[0]?.toLowerCase() ?? '';
  for (const path of files) heads.set(headOf(path), (heads.get(headOf(path)) ?? 0) + 1);
  for (const path of files) {
    const name = stem(path);
    if (/^use[A-Z-]/.test(name)) put('Hooks', path);
    else if (/\.(tsx|jsx|vue|svelte)$/.test(path) && /^[A-Z]/.test(name)) put('Components', path);
    else if ((heads.get(headOf(path)) ?? 0) >= 2 && headOf(path).length > 2)
      put(friendlyName(headOf(path)), path);
    else if (/^(types?|interfaces?|constants?)$|\.d$/.test(name)) put('Types', path);
    else if (/^(utils?|helpers?|common|shared|tools?)$/.test(name)) put('Utilities', path);
    else put('', path);
  }
  let named = [...roles].filter(([role]) => role !== '').sort((a, b) => b[1].length - a[1].length);
  const rest = roles.get('') ?? [];
  const extra = named.splice(Math.max(1, room - 1));
  rest.push(...extra.flatMap(([, paths]) => paths));
  if (named.length === 0) {
    // Nothing in the names either: the alphabet still beats one pile.
    const size = Math.ceil(files.length / Math.min(room, Math.max(2, Math.ceil(files.length / 12))));
    named = [];
    for (let i = 0; i < files.length; i += size) {
      const some = files.slice(i, i + size);
      const [first, last] = [stem(some[0] ?? ''), stem(some[some.length - 1] ?? '')];
      named.push([
        first === last ? friendlyName(first) : `${friendlyName(first)} to ${friendlyName(last)}`,
        some,
      ]);
    }
    rest.length = 0;
  }
  const result: Group[] = named.map(([name, paths]) => ({
    folder,
    files: paths,
    id: `area:${folder}:${name}`,
    name,
  }));
  if (rest.length > 0)
    result.push({ folder, files: rest.sort(), id: `area:${folder}`, name: 'Everything else' });
  return result;
}
const stem = (path: ProjectPath) => baseName(path).replace(/\.[^.]+$/, '');

function nameFor(group: Group): string {
  if (group.folder === '') return group.rest || group.files.length > 0 ? 'Main files' : 'Project';
  const parts = group.folder.split('/');
  // `packages/cart/src` is about the cart.
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i] ?? '';
    const above = parts[i - 1]?.toLowerCase();
    const isPackage = HOLDERS.has(parts[i - 2] ?? '');
    const isWrapper = WRAPPERS.has(part.toLowerCase()) && (part !== 'lib' || isPackage);
    if (isWrapper && above && !WRAPPERS.has(above) && !HOLDERS.has(above)) continue;
    // The `src` of a library has no app in it.
    const isApp = group.files.some((path) => /^(app|main)\.\w+$/i.test(baseName(path)));
    if (part === 'src' && !isApp) return 'Main code';
    if (group.rest && HOLDERS.has(part.toLowerCase())) return `Other ${friendlyName(part).toLowerCase()}`;
    return friendlyName(part);
  }
  return friendlyName(parts[parts.length - 1] ?? '');
}

/** Two areas called "Components" say which is which. */
function tellApart(areas: Area[]) {
  const byName = new Map<string, Area[]>();
  for (const area of areas) byName.set(area.name, [...(byName.get(area.name) ?? []), area]);
  const used = new Set(areas.map((area) => area.name));
  for (const [name, same] of byName) {
    if (same.length < 2) continue;
    for (const area of same) {
      const parts = area.folder
        .split('/')
        .filter((part) => !WRAPPERS.has(part.toLowerCase()) || part === 'app');
      const above = [...parts].reverse().find((part) => friendlyName(part) !== name && !HOLDERS.has(part));
      const next = above ? `${friendlyName(above)}, ${name.toLowerCase()}` : name;
      if (next === name) continue;
      area.name = used.has(next) ? `${name} (${area.folder})` : next;
      used.add(area.name);
    }
  }
}
