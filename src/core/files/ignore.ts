/** What to leave out: the hide list from the settings, and `.gitignore` files the way git reads them. */
import ignore, { type Ignore } from 'ignore';
import { folderOf, joinPath, type ProjectPath } from '../../shared';
import { isTemporaryName } from './names';

interface Layer {
  /** Where the rules are written. They count from there down. */
  folder: ProjectPath;
  text: string;
  rules: Ignore;
}
/** The rules that count inside one folder. */
export interface Scope {
  readonly folder: ProjectPath;
  /** The folder itself is ignored, so everything in it is. Nothing inside can change that. */
  readonly ignored: boolean;
  /** Nearest rules first. */
  readonly layers: readonly Layer[];
}

export const RULES_FILE = '.gitignore';
const RULES_IN_GIT = '.git/info/exclude';

export class IgnoreRules {
  private compiled = new Map<string, Layer>();
  private hiding: { key: string; names: Set<string>; rules: Ignore | null } | null = null;

  constructor(
    private readText: (path: ProjectPath) => Promise<string | null>,
    private hide: () => string[],
  ) {}

  /** The rules at the top of the project. */
  async top(): Promise<Scope> {
    const [own, inGit] = await Promise.all([this.layer('', RULES_FILE), this.layer('', RULES_IN_GIT)]);
    return { folder: '', ignored: false, layers: [own, inGit].filter((layer) => layer !== null) };
  }
  /** Goes one folder down. Say when it's known that there's no rules file there, to save a look. */
  async enter(from: Scope, name: string, hasRules = true): Promise<Scope> {
    const folder = joinPath(from.folder, name);
    if (from.ignored || this.ignores(from, name, true)) return { folder, ignored: true, layers: [] };
    const own = hasRules ? await this.layer(folder, joinPath(folder, RULES_FILE)) : null;
    // A nearer file can bring back a folder that a farther one leaves out (`!build/`). From there on
    // the farther rules must not leave out everything in it because of its parent.
    const layers = from.layers.map((layer) =>
      layer.rules.test(`${inside(layer.folder, folder)}/`).ignored ? this.bringBack(layer, folder) : layer,
    );
    return { folder, ignored: false, layers: own ? [own, ...layers] : layers };
  }
  /** The rules inside any folder, read from the top down. */
  async inside(folder: ProjectPath): Promise<Scope> {
    let scope = await this.top();
    for (const name of folder === '' ? [] : folder.split('/')) scope = await this.enter(scope, name);
    return scope;
  }
  async ignoresPath(path: ProjectPath, isFolder = false): Promise<boolean> {
    if (path === '') return false;
    const scope = await this.inside(folderOf(path));
    return this.ignores(scope, path.slice(path.lastIndexOf('/') + 1), isFolder);
  }

  ignores(scope: Scope, name: string, isFolder: boolean): boolean {
    if (scope.ignored || isTemporaryName(name)) return true;
    const path = scope.folder === '' ? name : `${scope.folder}/${name}`;
    if (this.hides(path, name, isFolder)) return true;
    for (const layer of scope.layers) {
      const { ignored, unignored } = layer.rules.test(inside(layer.folder, path) + (isFolder ? '/' : ''));
      if (ignored) return true;
      if (unignored) return false;
    }
    return false;
  }
  /** On the hide list. Cheap enough to ask about every single event. */
  hides(path: ProjectPath, name: string, isFolder: boolean): boolean {
    const list = this.hide();
    const key = list.join('\n');
    if (this.hiding?.key !== key) {
      const patterns = list.filter((entry) => /[*?[\]/!]/.test(entry));
      this.hiding = {
        key,
        names: new Set(list.map((entry) => entry.toLowerCase())),
        rules: patterns.length > 0 ? ignore().add(patterns) : null,
      };
    }
    const { names, rules } = this.hiding;
    return names.has(name.toLowerCase()) || Boolean(rules?.ignores(path + (isFolder ? '/' : '')));
  }

  private async layer(folder: ProjectPath, file: ProjectPath): Promise<Layer | null> {
    const text = await this.readText(file);
    if (!text) {
      this.compiled.delete(file);
      return null;
    }
    const known = this.compiled.get(file);
    if (known?.text === text) return known;
    const layer = { folder, text, rules: ignore().add(text) };
    this.compiled.set(file, layer);
    return layer;
  }
  private bringBack(layer: Layer, folder: ProjectPath): Layer {
    const name = inside(layer.folder, folder).replace(/[\\*?[\]!# ]/g, '\\$&');
    const key = `${layer.folder}\n${name}`;
    const text = `${layer.text}\n!/${name}/`;
    const known = this.compiled.get(key);
    if (known?.text === text) return known;
    const made = { folder: layer.folder, text, rules: ignore().add(text) };
    this.compiled.set(key, made);
    return made;
  }
}

const inside = (folder: ProjectPath, path: ProjectPath) =>
  folder === '' ? path : path.slice(folder.length + 1);
