import { z } from 'zod';

export const THEME_IDS = [
  'sunrise',
  'day',
  'sunset',
  'night',
  'cyanotype',
  'vellum',
  'carbon',
  'contrast',
] as const;
export type ThemeId = (typeof THEME_IDS)[number];
/** The four that follow the clock when the theme is set to "auto". */
export const SKY_THEME_IDS = ['sunrise', 'day', 'sunset', 'night'] as const;
export type SkyThemeId = (typeof SKY_THEME_IDS)[number];

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const settingsSchema = z.object({
  /** What greetings call the person. */
  name: z.string().trim().max(40).default(''),
  setupDone: z.boolean().default(false),
  /** Where the first run was when the window closed, so it goes on from there. */
  setupStep: z.enum(['name', 'look', 'agent']).default('name'),

  appearance: z
    .object({
      theme: z.enum(['auto', ...THEME_IDS]).default('auto'),
      /** When each part of the day starts, in local time, for the "auto" theme. */
      hours: z
        .object({
          sunrise: clock.default('05:30'),
          day: clock.default('09:00'),
          sunset: clock.default('17:00'),
          night: clock.default('20:30'),
        })
        .prefault({}),
      /** `system` follows the reduced motion setting in Windows. */
      motion: z.enum(['system', 'full', 'calm']).default('system'),
      /** The moving character art on the opening, setup and home screens. */
      liveArt: z.boolean().default(true),
      opening: z.enum(['always', 'once-a-day', 'never']).default('always'),
      /** 0.85 to 1.4 */
      uiScale: z.number().min(0.85).max(1.4).default(1),
    })
    .prefault({}),

  home: z
    .object({
      greetings: z.boolean().default(true),
      /** Seconds before the greeting changes. 0 keeps one greeting per visit. */
      shuffleSeconds: z.number().int().min(0).max(600).default(18),
      reopenLastProject: z.boolean().default(false),
    })
    .prefault({}),

  editor: z
    .object({
      fontSize: z.number().min(10).max(28).default(13),
      lineHeight: z.number().min(1.2).max(2.2).default(1.6),
      tabSize: z.number().int().min(1).max(8).default(2),
      wrap: z.boolean().default(false),
      ligatures: z.boolean().default(false),
      lineNumbers: z.boolean().default(true),
      autosave: z.boolean().default(false),
      /** Small marks beside functions that have notes or recent agent changes. */
      margins: z.boolean().default(true),
    })
    .prefault({}),

  watch: z
    .object({
      /** "Watch your agent build": the view follows the exact thing an agent is working on. */
      follow: z.boolean().default(true),
      /** Hand back control as soon as the person clicks or types elsewhere. */
      pauseWhenIAct: z.boolean().default(true),
      /** How many steps of connected functions to show around the one being built. */
      reach: z.number().int().min(0).max(3).default(1),
      liveTyping: z.boolean().default(true),
    })
    .prefault({}),

  agents: z
    .object({
      defaultAgentId: z.string().nullable().default(null),
      /** When an agent wants to do something: ask about all of it, only risky steps, or nothing. */
      ask: z.enum(['everything', 'risky', 'nothing']).default('risky'),
      notes: z.enum(['always', 'when-asked', 'off']).default('always'),
      maxAtOnce: z.number().int().min(1).max(16).default(4),
      /** Swarms share the project folder, or each agent gets its own copy to be merged. */
      workspace: z.enum(['shared', 'own-copy']).default('shared'),
    })
    .prefault({}),

  history: z
    .object({
      keepDays: z.number().int().min(1).max(3650).default(90),
      maxSizeMb: z.number().int().min(50).max(20000).default(1000),
      /** Files bigger than this are listed in the timeline but not copied. */
      maxFileMb: z.number().min(0.1).max(100).default(5),
    })
    .prefault({}),

  notes: z
    .object({
      /** `app` keeps notes on this computer. `project` saves them in the project for the team. */
      keepIn: z.enum(['app', 'project']).default('app'),
    })
    .prefault({}),

  files: z
    .object({
      showIgnored: z.boolean().default(false),
      hide: z.array(z.string()).default(['.git', 'node_modules', '.DS_Store', 'Thumbs.db']),
      confirmTrash: z.boolean().default(true),
    })
    .prefault({}),

  terminal: z
    .object({
      shell: z.string().nullable().default(null),
      fontSize: z.number().min(9).max(28).default(12.5),
    })
    .prefault({}),

  git: z
    .object({
      /** Looks on the server for new commits now and then, while a project is open. */
      fetch: z.boolean().default(false),
      /** Shows who wrote the line the cursor is on. */
      blame: z.boolean().default(false),
    })
    .prefault({}),

  debug: z
    .object({
      /** Shows values beside the code while it's paused. */
      values: z.boolean().default(true),
      /** Lights up the way the program went, in the blueprint. */
      path: z.boolean().default(true),
      /** Steps go around code that isn't in the project. */
      skipPackages: z.boolean().default(true),
    })
    .prefault({}),

  updates: z
    .object({
      /** Get new versions by itself, only say that there is one, or never ask. */
      mode: z.enum(['auto', 'tell', 'off']).default('auto'),
    })
    .prefault({}),

  walkthrough: z
    .object({
      /** `waiting` shows it when the first project opens. */
      state: z.enum(['waiting', 'going', 'done']).default('waiting'),
      step: z.string().default(''),
    })
    .prefault({}),

  /** Keyboard shortcuts the person changed: command id to key, or null to turn one off. */
  keys: z.record(z.string(), z.string().nullable()).default({}),
});

export type Settings = z.infer<typeof settingsSchema>;
export const defaultSettings = (): Settings => settingsSchema.parse({});

type DeepPartial<T> = T extends (infer U)[]
  ? U[]
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T;
export type SettingsPatch = DeepPartial<Settings>;

export interface SettingsApi {
  get(): Promise<Settings>;
  /** Deep-merges, validates and saves. Rejects a patch that doesn't fit the schema. */
  update(patch: SettingsPatch): Promise<Settings>;
  reset(section?: keyof Settings): Promise<Settings>;
}
export interface SettingsEvents {
  'settings:changed': Settings;
}
