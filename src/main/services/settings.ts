/**
 * The person's settings, in one small file.
 *
 * The file may come from a newer Blueprint, be edited by hand or be damaged. So the document as it
 * was read is kept whole, changes are made to that, and only a checked copy of it is ever used.
 * A setting this version doesn't understand is ignored, but stays in the file.
 */
import type { WebContents } from 'electron';
import type { Emitter } from '../../core/emitter';
import type { Folder } from '../../core/platform';
import { toBytes, toText } from '../../core/platform';
import {
  AppError,
  defaultSettings,
  type Settings,
  type SettingsApi,
  type SettingsPatch,
  settingsSchema,
} from '../../shared';

const FILE = 'settings.json';
type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function merge(base: unknown, patch: unknown): unknown {
  if (!isObject(patch)) return patch;
  const next: Json = isObject(base) ? { ...base } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined && key !== '__proto__') next[key] = merge(next[key], value);
  }
  return next;
}

/** A copy without the value at `path`. */
function without(value: unknown, path: readonly PropertyKey[]): unknown {
  const [first, ...rest] = path;
  if (!isObject(value) || typeof first !== 'string') return undefined;
  const { [first]: found, ...others } = value;
  if (rest.length === 0) return others;
  const smaller = without(found, rest);
  return smaller === undefined ? others : { ...others, [first]: smaller };
}

/** Every setting that makes sense. The ones that don't get their usual value. */
export function readSettings(document: unknown): Settings {
  let candidate: unknown = isObject(document) ? document : {};
  for (let i = 0; i < 200; i++) {
    const parsed = settingsSchema.safeParse(candidate);
    if (parsed.success) return parsed.data;
    for (const issue of parsed.error.issues) candidate = without(candidate, issue.path) ?? {};
  }
  return defaultSettings();
}

export class SettingsService implements SettingsApi {
  /** There was no settings file, so nobody has ever used this here. */
  firstStart = false;
  private value: Settings = defaultSettings();
  /** What's in the file, with anything this version doesn't know. */
  private document: Json = {};
  /** The file was there but couldn't be used, so it's moved aside before the first save. */
  private keepOld = false;
  private saving: Promise<void> | null = null;
  private next: Promise<void> | null = null;

  constructor(
    private data: Folder,
    private emitter: Emitter,
  ) {}

  async load() {
    try {
      const bytes = await this.data.read(FILE);
      this.firstStart = !bytes;
      if (!bytes) return;
      const document: unknown = JSON.parse(toText(bytes));
      if (!isObject(document)) throw new Error('The settings file holds something else.');
      this.document = document;
      this.value = readSettings(document);
    } catch (error) {
      console.error("[settings] the file couldn't be used, starting with the usual settings", error);
      this.keepOld = true;
    }
  }

  now(): Settings {
    return this.value;
  }
  async get() {
    return this.value;
  }
  async update(patch: SettingsPatch) {
    const parsed = settingsSchema.safeParse(merge(this.value, patch));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const name = issue?.path.join('.') ?? 'setting';
      throw new AppError('bad-setting', `That value doesn't fit ${name}.`, issue?.message);
    }
    return this.put(parsed.data, merge(this.document, pick(parsed.data, patch)) as Json);
  }
  async reset(section?: keyof Settings) {
    const fresh = defaultSettings();
    if (section && !Object.hasOwn(fresh, section)) {
      throw new AppError('bad-setting', `There are no settings called ${section}.`);
    }
    const next: Settings = section
      ? { ...this.value, [section]: fresh[section] }
      : {
          ...fresh,
          name: this.value.name,
          setupDone: this.value.setupDone,
          // Seen is seen: usual settings don't start it again.
          walkthrough: this.value.walkthrough,
        };
    const document = { ...this.document, ...next };
    for (const key of Object.keys(next) as Array<keyof Settings>) {
      // Shortcuts are a plain list: what isn't in the new one is gone.
      if (key !== 'keys') document[key] = merge(this.document[key], next[key]) as never;
    }
    return this.put(next, section ? { ...this.document, [section]: document[section] } : document);
  }

  private async put(value: Settings, document: Json) {
    this.value = value;
    this.document = document;
    this.emitter.emit('settings:changed', value);
    try {
      await this.save();
    } catch (error) {
      console.error("[settings] couldn't save", error);
      throw new AppError(
        'not-saved',
        "Your settings changed, but they couldn't be saved.",
        'They last until you close the app. Check that the disk has room.',
      );
    }
    // The latest, so a slow answer never brings back an older value.
    return this.value;
  }
  /** Many quick changes become one write at a time, and the last one always wins. */
  private save(): Promise<void> {
    if (!this.saving) {
      this.saving = this.write().finally(() => {
        this.saving = null;
      });
      return this.saving;
    }
    this.next ??= this.saving
      .catch(() => {})
      .then(() => {
        this.next = null;
        return this.save();
      });
    return this.next;
  }
  private async write() {
    if (this.keepOld) {
      if (await this.data.stat(FILE)) await this.data.move(FILE, `${FILE}.damaged-${Date.now()}`);
      this.keepOld = false;
    }
    await this.data.write(FILE, toBytes(`${JSON.stringify(this.document, null, 2)}\n`));
  }
}

/** The checked values for just the keys in `patch`, for example a name without its extra spaces. */
function pick(value: unknown, patch: unknown): unknown {
  if (!isObject(patch) || !isObject(value)) return value;
  const next: Json = {};
  for (const key of Object.keys(patch)) {
    if (Object.hasOwn(value, key)) next[key] = pick(value[key], patch[key]);
  }
  return next;
}

/**
 * The interface scale is a real zoom of the window. Scaling the page with CSS would put menus,
 * canvases and the code editor's cursor in the wrong place.
 */
export function followScale(contents: WebContents, emitter: Emitter, settings: () => Settings): void {
  let applied = 0;
  const apply = () => {
    const { uiScale } = settings().appearance;
    if (uiScale === applied || contents.isDestroyed()) return;
    applied = uiScale;
    contents.setZoomFactor(uiScale);
  };
  // A new page starts at 100% again. The first of these keeps the window from jumping in size.
  const again = () => {
    applied = 0;
    apply();
  };
  contents.on('dom-ready', again);
  contents.on('did-finish-load', again);
  // On a Mac another window can follow this one.
  contents.once('destroyed', emitter.on('settings:changed', apply));
}
