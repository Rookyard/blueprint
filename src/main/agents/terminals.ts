/** Commands an ACP agent asks us to run for it, so their output shows here and they can be stopped. */
import path from 'node:path';
import { AppError } from '../../shared';
import { findProgram, thisComputer } from './find';
import { type Ended, launch, programEnv, type Running } from './launch';

export interface CommandInput {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  limit?: number;
}
interface Entry {
  running: Running;
  output: string;
  truncated: boolean;
  ended: Ended | null;
  listeners: Set<() => void>;
}
const USUAL_LIMIT = 1_000_000;

export class Commands {
  private entries = new Map<string, Entry>();
  private count = 0;

  async start(input: CommandInput): Promise<string> {
    const limit = Math.min(Math.max(input.limit ?? USUAL_LIMIT, 0), 10_000_000);
    const entry: Partial<Entry> & Pick<Entry, 'output' | 'truncated' | 'listeners'> = {
      output: '',
      truncated: false,
      listeners: new Set(),
    };
    // Some agents send the whole line as the command. That one is for the shell.
    const file = input.args.length > 0 || !/\s/.test(input.command) ? await programOf(input) : null;
    if (!file && input.args.length > 0) {
      throw new AppError('no-program', `"${input.command}" wasn't found on this computer.`);
    }
    entry.running = await launch({
      file: file ?? input.command,
      args: input.args,
      shell: !file,
      cwd: input.cwd,
      env: await programEnv({ set: input.env }),
      onText: (text) => {
        entry.output += text;
        if (Buffer.byteLength(entry.output) > limit) {
          entry.truncated = true;
          entry.output = tail(entry.output, limit);
        }
        for (const listener of entry.listeners) listener();
      },
    });
    entry.ended = null;
    const whole = entry as Entry;
    void whole.running.ended.then((ended) => {
      whole.ended = ended;
    });
    // It only waits on what it's given, and nothing is.
    whole.running.endInput();
    const id = `command_${++this.count}`;
    this.entries.set(id, whole);
    return id;
  }
  private need(id: string): Entry {
    const entry = this.entries.get(id);
    if (!entry) throw new AppError('no-command', "That command isn't there anymore.");
    return entry;
  }
  look(id: string): { output: string; truncated: boolean; ended: Ended | null } {
    const { output, truncated, ended } = this.need(id);
    return { output, truncated, ended };
  }
  output(id: string): string | undefined {
    return this.entries.get(id)?.output;
  }
  /** Calls back when there's more output. Returns how to stop that. */
  watch(id: string, listener: () => void): () => void {
    const entry = this.entries.get(id);
    entry?.listeners.add(listener);
    return () => entry?.listeners.delete(listener);
  }
  wait(id: string): Promise<Ended> {
    return this.need(id).running.ended;
  }
  kill(id: string): Promise<void> {
    return this.need(id).running.end(0);
  }
  async release(id: string): Promise<void> {
    const entry = this.entries.get(id);
    this.entries.delete(id);
    await entry?.running.end(0);
  }
  async killAll(): Promise<void> {
    await Promise.all([...this.entries.values()].map((e) => e.running.end(0)));
  }
}

/** By name it's looked up like in a terminal. With a folder in front it's that one file. */
async function programOf({ command, cwd }: CommandInput): Promise<string | null> {
  if (!/[\\/]/.test(command)) return findProgram([command]);
  const file = path.resolve(cwd, command);
  return (await thisComputer.exists(file)) ? file : null;
}

/** The last `limit` bytes, never cutting a character in half. */
function tail(text: string, limit: number): string {
  const bytes = Buffer.from(text);
  let start = bytes.length - limit;
  while (start < bytes.length && ((bytes[start] as number) & 0xc0) === 0x80) start++;
  return bytes.subarray(start).toString('utf8');
}
