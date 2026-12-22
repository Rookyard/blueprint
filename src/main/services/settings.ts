/** Owned by the `settings` area. */
import type { Emitter } from '../../core/emitter';
import type { Folder } from '../../core/platform';
import {
  AppError,
  defaultSettings,
  type Settings,
  type SettingsApi,
  type SettingsPatch,
  settingsSchema,
} from '../../shared';
import { JsonFile } from '../json-file';

function merge(base: unknown, patch: unknown): unknown {
  if (typeof base !== 'object' || base === null || Array.isArray(base)) return patch;
  if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) return patch;
  const next: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined && key !== '__proto__') next[key] = merge(next[key], value);
  }
  return next;
}

export class SettingsService implements SettingsApi {
  private value: Settings = defaultSettings();
  private file: JsonFile<Settings>;
  constructor(
    data: Folder,
    private emitter: Emitter,
  ) {
    this.file = new JsonFile(data, 'settings.json', (raw) => settingsSchema.parse(raw ?? {}));
  }
  async load() {
    this.value = await this.file.read();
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
      throw new AppError('bad-setting', parsed.error.issues[0]?.message ?? "That setting doesn't fit.");
    }
    return this.put(parsed.data);
  }
  async reset(section?: keyof Settings) {
    const fresh = defaultSettings();
    return this.put(
      section
        ? { ...this.value, [section]: fresh[section] }
        : { ...fresh, name: this.value.name, setupDone: this.value.setupDone },
    );
  }
  private async put(next: Settings) {
    this.value = next;
    await this.file.write(next);
    this.emitter.emit('settings:changed', next);
    return next;
  }
}
