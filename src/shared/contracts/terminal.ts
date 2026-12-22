export interface TerminalInfo {
  id: string;
  title: string;
  shell: string;
  cwd: string;
  running: boolean;
  exitCode?: number;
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
  write(id: string, data: string): Promise<void>;
  resize(id: string, columns: number, rows: number): Promise<void>;
  close(id: string): Promise<void>;
}
export interface TerminalEvents {
  'terminal:data': { id: string; data: string };
  'terminal:changed': TerminalInfo;
}
