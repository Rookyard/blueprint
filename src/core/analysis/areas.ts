/** Groups a project's files the way a person would explain it: "Screens", "Hooks", "Data". */
import type { Area, ProjectPath } from '../../shared';
import { baseName, folderOf } from '../../shared';
import { languageFor } from './languages';

const MOST = 12;
/** So many files fit in one picture. More need groups. */
const MOST_FILES = 26;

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
  js: 'Scripts',
  layouts: 'Layouts',
  less: 'Styles',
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
  sass: 'Styles',
  schemas: 'Data shapes',
  screens: 'Screens',
  scripts: 'Scripts',
  scss: 'Styles',
  src: 'App',
  static: 'Public files',
  stores: 'State',
  store: 'State',
  styles: 'Styles',
  stylesheets: 'Styles',
  types: 'Types',
  typings: 'Types',
  ui: 'Interface',
  util: 'Utilities',
  utils: 'Utilities',
  views: 'Screens',
  workers: 'Background work',
};
const CAPITALS = new Set(
  'ai api aws cdn cli cms cpu crm css csv db dom faq gpu gui html http https id ide io ios ip json jwt mcp orm os pdf pwa rpc rss sdk seo smtp sql sso svg tls tui ui url ux vm xml'.split(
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
  '__fixtures__',
  'fixtures',
  'testing',
]);
/** Shown as one box beside the real thing, however many small programs are in there. */
const BESIDE = [
  { name: 'Examples', folders: ['example', 'examples', 'sample', 'samples', 'demo', 'demos', 'playground'] },
  { name: 'Benchmarks', folders: ['bench', 'benches', 'benchmark', 'benchmarks', 'perf'] },
];
/** Worth less room than the code people came for. */
const QUIET = new Set(['docs', 'doc', 'scripts', 'tools', 'mocks', 'config', 'types', 'website']);

export function isTestFile(path: ProjectPath): boolean {
  if (
    path
      .split('/')
      .slice(0, -1)
      .some((folder) => TEST_FOLDERS.has(folder.toLowerCase()))
  )
    return true;
  const name = baseName(path);
  return /\.(test|spec|e2e|cy|stories)\.[a-z]+$/i.test(name) || languageFor(path)?.tests?.test(path) === true;
}
const isSetupFile = (path: ProjectPath) =>
  languageFor(path)?.setup?.test(path) === true ||
  /^\.[^/]+\/|(^|\/)([^/]*\.config|\.[^/]*rc|jest\.preset)\.[a-z.]+$|(^|\/)(setup|noxfile|gulpfile|gruntfile|jest\.setup|vitest\.setup|vite-env\.d|next-env\.d|env\.d)\.[a-z]+$/i.test(
    path,
  );

/** `examples/shop/cart.js` and `packages/bench/run.ts`, but not `src/demo/page.tsx`. */
function besideOf(path: ProjectPath): string | undefined {
  const [first = '', second = ''] = path.toLowerCase().split('/').slice(0, -1);
  return BESIDE.find(({ folders }) => folders.includes(HOLDERS.has(first) ? second : first))?.name;
}

/**
 * What to read first, from 0. It matters in a project with more code than there's room for: what's
 * left out should be the tests and the tools, not the thing itself.
 */
export function readingOrder(path: ProjectPath): number {
  if (isTestFile(path)) return 3;
  const first = path.slice(0, Math.max(0, path.indexOf('/'))).toLowerCase();
  if (first.startsWith('.') || QUIET.has(first) || besideOf(path)) return 2;
  return WRAPPERS.has(first) || first === '' ? 0 : 1;
}

/** `user-profile` and `userProfile` become `User profile`. */
export function friendlyName(written: string): string {
  // `[handle]` and `(shop)` are how some frameworks write folders of pages.
  const folder = written.replace(/^[[(]+(\.\.\.)?(.+?)[\])]+$/, '$2');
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
  // A library with sixty examples is still about the library.
  const real = code.filter((path) => besideOf(path) === undefined);
  const beside = BESIDE.map(({ name }) => ({
    name,
    files: real.length < 3 ? [] : code.filter((path) => besideOf(path) === name),
  })).filter(({ files }) => files.length > 0);
  if (beside.length > 0) code = real;
  if (code.length === 0) {
    code = tests.length > 0 ? tests.splice(0) : setup.splice(0);
  }
  const room = MOST - beside.length - Number(tests.length > 0) - Number(setup.length > 0);

  let groups = splitUp(code, room);
  if (groups.length === 1 && groups[0]) groups = splitByName(groups[0], room);
  groups = withoutEmpty(groups);

  const areas: Area[] = groups.map((group) => ({
    id: group.id ?? `area:${group.folder}`,
    name: group.name ?? nameFor(group),
    folder: group.folder,
    files: group.files,
  }));
  tellApart(areas);
  for (const { name, files } of beside) {
    const taken = areas.some((area) => area.name === name);
    areas.push({
      id: `area:${name.toLowerCase()}`,
      name: taken ? `Other ${name.toLowerCase()}` : name,
      folder: sharedFolder(files),
      files,
    });
  }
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
        if (isHolder(group)) return total < 100 || group.files.length > total * 0.04;
        if (group.files.length <= Math.max(12, total * 0.3)) return false;
        // One area with nearly everything in it says nothing, however many folders it has.
        return parts <= 8 || (group.files.length > total * 0.5 && room - groups.length >= 3);
      })
      .sort((a, b) => Number(isHolder(b)) - Number(isHolder(a)) || b.files.length - a.files.length)[0];
    if (!next) break;
    let parts = withoutCrumbs(childrenOf(next).map(settle), next, total);
    // When most of the project is in one of them, that one gets the room to show what's inside.
    // "Components" says enough by itself, a folder called `acme` doesn't.
    const isHeavy = parts.some(
      (part) =>
        part.files.length > total * 0.5 &&
        childrenOf(part).length > 2 &&
        (isHolder(part) || !saysEnough(part.folder)),
    );
    const free = room - (groups.length - 1);
    const space = isHeavy ? Math.max(free - 5, Math.min(free, 3)) : free;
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

/** In a big project, a folder with one or two files in it isn't worth an area of its own. */
function withoutCrumbs(parts: Group[], parent: Group, total: number): Group[] {
  const crumbs = parts.filter((part) => part.files.length <= Math.min(5, total / 100));
  if (crumbs.length < 2 || crumbs.length === parts.length) return parts;
  const own = parts.find((part) => part.rest && !crumbs.includes(part));
  const loose = [...crumbs, ...(own ? [own] : [])];
  const files = loose.flatMap((part) => part.files).sort();
  return [{ folder: parent.folder, files, rest: true }, ...parts.filter((part) => !loose.includes(part))];
}

/** The `__init__.py` that only marks a folder of apps goes with the code around that folder. */
function withoutEmpty(groups: Group[]): Group[] {
  const isEmpty = (group: Group) => group.files.every((path) => baseName(path) === '__init__.py');
  const real = groups.filter((group) => !isEmpty(group)).map((group) => ({ ...group }));
  for (const empty of groups.filter(isEmpty)) {
    const around = real
      .filter(({ folder }) => folder === '' || empty.folder.startsWith(`${folder}/`))
      .sort((a, b) => b.folder.length - a.folder.length)[0];
    if (!around) return groups;
    around.files = [...around.files, ...empty.files].sort();
  }
  return real;
}

const saysEnough = (folder: string) => {
  const name = baseName(folder).toLowerCase();
  return name in FRIENDLY || /^(components|composables|elements|hooks|services|modules|features)$/.test(name);
};

const lowerName = (folder: string) => {
  const name = friendlyName(baseName(folder));
  return /^[A-Z][a-z]/.test(name) ? name.toLowerCase() : name;
};

/** Keeps the biggest parts and puts the small ones together. */
function gather(parts: Group[], parent: Group, space: number, name = 'Everything else'): Group[] {
  const size = (part: Group) =>
    part.files.length * (QUIET.has(baseName(part.folder).toLowerCase()) ? 0.3 : 1);
  const bySize = [...parts].sort((a, b) => size(b) - size(a));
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
    else if (/\.(css|scss|less)$/.test(path)) put('Styles', path);
    else if ((heads.get(headOf(path)) ?? 0) >= 2 && headOf(path).length > 2)
      put(friendlyName(headOf(path)), path);
    else if (/^(types?|interfaces?|constants?)$|\.d$/.test(name)) put('Types', path);
    else if (/^(utils?|helpers?|common|shared|tools?)$/.test(name)) put('Utilities', path);
    else put('', path);
  }
  let named = [...roles].filter(([role]) => role !== '').sort((a, b) => b[1].length - a[1].length);
  const rest = roles.get('') ?? [];
  // Names that say nothing about each other: the files themselves are the best picture.
  if (files.length <= MOST_FILES && rest.length > files.length / 2) return [group];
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
const stem = (path: ProjectPath) => baseName(path).replace(/(\.module)?\.[^.]+$/, '');

function nameFor(group: Group): string {
  if (group.files.length > 1 && group.files.every((path) => /\.(h|hh|hpp|hxx)$/i.test(path)))
    return 'Headers';
  if (group.files.length > 0 && group.files.every((path) => /\.html?$/.test(path)) && group.folder === '')
    return 'Pages';
  if (group.folder === '') return group.rest || group.files.length > 0 ? 'Main files' : 'Project';
  const parts = group.folder.split('/');
  // `packages/cart/src` is about the cart.
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i] ?? '';
    const above = parts[i - 1]?.toLowerCase();
    // `product/[handle]` is about products.
    if (part.startsWith('[') && above && !WRAPPERS.has(above)) continue;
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
