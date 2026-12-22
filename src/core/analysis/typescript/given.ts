/**
 * Names that every file has without importing them. Nuxt, and two well known Vite plugins, hand out
 * what's in `components`, `composables` and `utils` like that. Without this, such an app would look
 * like hundreds of boxes that have nothing to do with each other.
 */
import type { ProjectPath, SymbolNode } from '../../../shared';
import { baseName, folderOf } from '../../../shared';
import type { ScriptFile } from './project';

const CONFIG = /(^|\/)nuxt\.config\.[cm]?[jt]s$/;
const PLUGINS = /["']unplugin-(vue-components|auto-import)["']/;
/** What's right under the app's folder: `app/composables/users.ts`. */
const HANDS_OUT = /^(?:(?:app|src)\/)?(components|composables|utils|stores|server\/utils|shared\/utils)\//;

interface Home {
  folder: ProjectPath;
  names: Map<string, SymbolNode[]>;
  /** Only for code that runs on the server. */
  server: Map<string, SymbolNode[]>;
}

export class GivenNames {
  private homes: Home[] = [];
  private readAt = -1;
  constructor(
    private files: ReadonlyMap<ProjectPath, ScriptFile>,
    private version: () => number,
  ) {}
  /** Folders whose package.json asks for one of the plugins. */
  plugins: ProjectPath[] = [];

  setConfigs(texts: Map<ProjectPath, string>) {
    this.plugins = [...texts]
      .filter(([path, text]) => baseName(path) === 'package.json' && PLUGINS.test(text))
      .map(([path]) => folderOf(path));
    this.readAt = -1;
  }

  find(from: ProjectPath, name: string): SymbolNode[] {
    const home = this.homeOf(from);
    if (!home) return [];
    const isServer = within(from, home.folder)?.startsWith('server/');
    const look = (word: string) => (isServer ? home.server : home.names).get(word);
    return look(name) ?? (name.startsWith('Lazy') ? look(name.slice(4)) : undefined) ?? [];
  }

  /** Files that may use what this one hands out, by the names written in them. */
  usersOf(path: ProjectPath): ProjectPath[] {
    const home = this.homeOf(path);
    const own = home && within(path, home.folder);
    if (!home || !own || !HANDS_OUT.test(own)) return [];
    const names = [...home.names, ...home.server]
      .filter(([, boxes]) => boxes.some((box) => box.path === path))
      .map(([name]) => name);
    // `<account-avatar>` is the same as `<AccountAvatar>`.
    for (const name of [...names]) if (/^[A-Z]/.test(name)) names.push(dashed(name));
    return [...this.files.values()]
      .filter((file) => file.path !== path && within(file.path, home.folder) !== undefined)
      .filter((file) => names.some((name) => file.text.includes(name)))
      .map((file) => file.path);
  }

  private homeOf(path: ProjectPath): Home | undefined {
    if (this.readAt !== this.version()) this.read();
    // The closest one: a project's docs can be an app of their own.
    return this.homes.find((home) => within(path, home.folder) !== undefined);
  }

  private read() {
    this.readAt = this.version();
    const folders = new Set(this.plugins);
    for (const path of this.files.keys()) if (CONFIG.test(path)) folders.add(folderOf(path));
    this.homes = [...folders]
      .sort((a, b) => b.length - a.length)
      .map((folder) => ({ folder, names: new Map(), server: new Map() }));
    if (this.homes.length === 0) return;
    for (const file of this.files.values()) {
      const home = this.homes.find(({ folder }) => within(file.path, folder) !== undefined);
      const own = home && within(file.path, home.folder);
      const kind = own && HANDS_OUT.exec(own);
      if (!home || !own || !kind) continue;
      const places = kind[1] === 'server/utils' ? [home.server] : [home.names];
      if (kind[1] === 'shared/utils') places.push(home.server);
      const put = (name: string, box: SymbolNode) => {
        for (const names of places) {
          const known = names.get(name);
          // The first one counts, the way it does when the app is built.
          if (!known) names.set(name, [box]);
          else if (known[0]?.path === box.path && !known.includes(box)) known.push(box);
        }
      };
      if (kind[1] === 'components') {
        const box = file.outline.symbols.find((s) => s.kind === 'component' && !s.parentId);
        if (box) for (const name of componentNames(own.slice(kind[0].length))) put(name, box);
        continue;
      }
      for (const box of file.outline.symbols) {
        if (!box.exported || box.parentId || box.kind === 'type') continue;
        put(box.id.endsWith('#default') ? camel(stem(file.path)) : box.name, box);
      }
    }
  }
}

/** `account/AccountAvatar.vue` is `<AccountAvatar>`, and `nav/side/Item.vue` is `<NavSideItem>`. */
export function componentNames(path: string): string[] {
  const parts = path.split('/');
  const file = pascal(stem(parts.pop() ?? ''));
  const name = file === 'Index' ? '' : file;
  let before = parts.map(pascal);
  // What the file's name repeats of its folders isn't said twice.
  for (let from = 0; from < before.length; from++) {
    const end = before.slice(from).join('');
    if (name.startsWith(end)) {
      before = before.slice(0, from);
      break;
    }
  }
  const whole = before.join('') + name;
  return [...new Set([whole, name].filter(Boolean))];
}

const within = (path: ProjectPath, folder: ProjectPath): string | undefined =>
  folder === '' ? path : path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : undefined;
const stem = (path: string) => baseName(path).replace(/(\.(client|server|global))?\.[^.]+$/, '');
const pascal = (word: string) =>
  word.replace(/(?:^|[-_.\s]+)([a-zA-Z\d])/g, (_, letter: string) => letter.toUpperCase());
const camel = (word: string) => pascal(word).replace(/^[A-Z]/, (letter) => letter.toLowerCase());
const dashed = (word: string) => word.replace(/(?!^)([A-Z])/g, '-$1').toLowerCase();
