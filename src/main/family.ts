/**
 * Everything a program started, and what those started in turn. Outside Windows, ending a group of
 * programs misses the ones that made a group of their own, which is what coding agents and shells do
 * with every command they run. Windows has `taskkill /T` for this.
 */
import { execFile, spawnSync } from 'node:child_process';

const PS = '/bin/ps';
const ASK = ['-A', '-o', 'pid=,ppid='];

/** Below `root`, itself not included, nearest first. */
export function descendantsIn(table: string, root: number): number[] {
  const children = new Map<number, number[]>();
  for (const line of table.split('\n')) {
    const [pid, parent] = line.trim().split(/\s+/).map(Number);
    if (!pid || !parent) continue;
    children.set(parent, [...(children.get(parent) ?? []), pid]);
  }
  const found: number[] = [];
  const seen = new Set([root]);
  for (const queue = [root]; queue.length > 0; ) {
    for (const pid of children.get(queue.shift() as number) ?? []) {
      if (seen.has(pid)) continue;
      seen.add(pid);
      found.push(pid);
      queue.push(pid);
    }
  }
  return found;
}

/** Ask before ending the program: afterwards nothing says whose they were. */
export function familyOf(pid: number): Promise<number[]> {
  return new Promise((resolve) => {
    execFile(PS, ASK, { timeout: 2000, maxBuffer: 16 * 1024 * 1024 }, (error, text) =>
      resolve(error ? [] : descendantsIn(text, pid)),
    );
  });
}
/** The same without waiting, for when the app itself is on its way out. */
export function familiesNow(pids: number[]): number[] {
  if (pids.length === 0) return [];
  const { stdout, status } = spawnSync(PS, ASK, { timeout: 2000, encoding: 'utf8' });
  return status === 0 ? pids.flatMap((pid) => descendantsIn(stdout, pid)) : [];
}

export function endAll(pids: number[], signal: NodeJS.Signals = 'SIGKILL') {
  for (const pid of pids) {
    try {
      process.kill(pid, signal);
    } catch {
      // Gone already.
    }
  }
}
