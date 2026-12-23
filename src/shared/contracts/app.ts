export interface AppInfo {
  version: string;
  platform: 'win32' | 'darwin' | 'linux' | 'web';
  /** True in the browser preview, where files live in memory only. */
  isPreview: boolean;
  /** Local account name, offered as a starting point when setup asks for a name. */
  suggestedName: string | null;
  /** The region this computer uses for dates and times, like `nl-NL`. */
  region?: string;
  /** What the person picked themselves in Windows: 14:05 or 2:05 PM. Missing when it isn't known. */
  hours24?: boolean;
  /** The person's own folder, like `/Users/sam`. A Mac writes addresses in it as `~/Projects/kettle`. */
  home?: string;
  /** The film of the very first start plays over the window right now. */
  firstOpening?: boolean;
}

export interface WindowState {
  maximized: boolean;
  fullscreen: boolean;
  focused: boolean;
}

export interface TitleBarColors {
  background: string;
  symbols: string;
  /** In CSS pixels before zoom. Stays as it was when left out. */
  height?: number;
  /** Let the picture behind show through, as on the home screen. Stays as it was when left out. */
  seeThrough?: boolean;
}

/** What the menu at the top of a Mac's screen has to know about the window. */
export interface MenuBarInput {
  /** Every command there is, with its keys. Null when it has none. */
  keys: Record<string, string | null>;
  /** The views and panels, by the command that opens each one. */
  views: Array<{ command: string; label: string }>;
}

export interface AppApi {
  info(): Promise<AppInfo>;
  windowState(): Promise<WindowState>;
  /** Recolors the native Windows buttons to match the theme. */
  setTitleBar(colors: TitleBarColors): Promise<void>;
  toggleFullscreen(): Promise<void>;
  zoom(direction: 'in' | 'out' | 'reset'): Promise<number>;
  /** Opens an https address in the person's own browser. Anything else is refused. */
  openExternal(url: string): Promise<void>;
  /** Shows a project file in Windows Explorer. */
  revealInFolder(path: string): Promise<void>;
  /** Asks the app to close. Unsaved work is handled by the renderer before this is called. */
  quit(): Promise<void>;
  /** The renderer answers `app:before-close` with this once it's safe to close. */
  confirmClose(): Promise<void>;
  /**
   * Only on a Mac: fills the menu at the top of the screen, and says that the window listens to
   * `app:command` and `app:open-folder` from now on. Call it again when commands or keys change.
   */
  menuBar(input: MenuBarInput): Promise<void>;
  /** Plays the film of the very first start over the whole screen. It ends in this window. */
  playFirstOpening(): Promise<void>;
  /** The room behind that film is ready. Answers when the film hands over to it, or at once if none plays. */
  behindFirstOpening(): Promise<void>;
}

export interface AppEvents {
  'app:window-state': WindowState;
  /** The person pressed the close button. Save or ask, then call `app.confirmClose()`. */
  'app:before-close': { reason: 'window' | 'quit' | 'update' };
  /** Someone picked this command in the menu at the top of a Mac's screen. */
  'app:command': { id: string };
  /** A folder was dropped on the app's icon, or picked from its recent ones. */
  'app:open-folder': { root: string };
}
