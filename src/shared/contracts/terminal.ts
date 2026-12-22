export interface TerminalInfo {
  id: string;
  title: string;
  shell: string;
  cwd: string;
  running: boolean;
  exitCode?: number;
  /** The person, or the area that opened it, chose the title. Otherwise the running program may. */
  named?: boolean;
  /** It was closed and is off the list. */
  closed?: true;
}
export interface TerminalApi {
  shells(): Promise<Array<{ id: string; name: string; path: string }>>;
  list(): Promise<TerminalInfo[]>;
  create(input?: {
    shell?: string;
    command?: string;
    title?: string;
    columns?: number;
    rows?: number;
  }): Promise<TerminalInfo>;
  /** Text shown so far, for a terminal that is opened again. */
  history(id: string): Promise<string>;
  /** The same text, and how far it reaches, so nothing is shown twice or lost in between. */
  replay?(id: string): Promise<{ text: string; end: number }>;
  write(id: string, data: string): Promise<void>;
  /** "I drew this many characters." The program waits when the window falls far behind. */
  received?(id: string, characters: number): Promise<void>;
  resize(id: string, columns: number, rows: number): Promise<void>;
  /** An empty title goes back to the automatic one. */
  rename?(id: string, title: string): Promise<TerminalInfo>;
  /** Starts the same shell again in the same place, after it ended. */
  restart?(id: string): Promise<TerminalInfo>;
  close(id: string): Promise<void>;
}
export interface TerminalEvents {
  /** `end` counts every character this terminal has sent, this piece included. */
  'terminal:data': { id: string; data: string; end?: number };
  'terminal:changed': TerminalInfo;
}
