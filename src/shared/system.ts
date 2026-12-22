/** Things that have another name on another system. Copy never says "Recycle Bin" or "Ctrl" itself. */
export type SystemName = 'windows' | 'mac' | 'linux';

export interface SystemWords {
  system: SystemName;
  /** "Windows", "macOS", "Linux" */
  name: string;
  /** Where removed files go: "Recycle Bin", "Trash". */
  trash: string;
  /** The program that shows folders: "File Explorer", "Finder". */
  folders: string;
  /** "Show in Explorer", "Show in Finder" */
  showInFolders: string;
  /** Who keeps API keys locked: "Windows", "your Mac's keychain". */
  keeper: string;
  /** What closes the app: "Exit" or "Quit". */
  quit: string;
  /** The program to type commands in: "PowerShell", "Terminal". */
  terminal: string;
}

const WORDS: Record<SystemName, SystemWords> = {
  windows: {
    system: 'windows',
    name: 'Windows',
    trash: 'Recycle Bin',
    folders: 'File Explorer',
    showInFolders: 'Show in Explorer',
    keeper: 'Windows',
    quit: 'Exit',
    terminal: 'PowerShell',
  },
  mac: {
    system: 'mac',
    name: 'macOS',
    trash: 'Trash',
    folders: 'Finder',
    showInFolders: 'Show in Finder',
    keeper: "your Mac's keychain",
    quit: 'Quit',
    terminal: 'Terminal',
  },
  linux: {
    system: 'linux',
    name: 'Linux',
    trash: 'Trash',
    folders: 'your file manager',
    showInFolders: 'Show in its folder',
    keeper: "your computer's keyring",
    quit: 'Quit',
    terminal: 'a terminal',
  },
};

/**
 * In the window that's the browser's own word for it, everywhere else Node's. `BLUEPRINT_SYSTEM` goes
 * first, so tests and pictures can be of another system than the one they're made on.
 */
function here(): SystemName {
  const node = (globalThis as { process?: { platform?: string; env?: Record<string, string | undefined> } })
    .process;
  const asked = node?.env?.BLUEPRINT_SYSTEM;
  if (asked === 'windows' || asked === 'mac' || asked === 'linux') return asked;
  const agent = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  if (/Mac OS/.test(agent)) return 'mac';
  if (/Windows/.test(agent)) return 'windows';
  const platform = node?.platform;
  if (platform === 'darwin') return 'mac';
  // The browser preview shows what most people get.
  return platform === 'linux' && !agent ? 'linux' : 'windows';
}
export const wordsFor = (system: SystemName): SystemWords => WORDS[system];
export const system: SystemWords = WORDS[here()];
/** For keys and layout. Words come from `system`. */
export const isMac = system.system === 'mac';
