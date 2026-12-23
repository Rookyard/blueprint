/** Programs a debugger needs: the debugger itself, spoken to over its pipes, and the person's own program. */
import { type LaunchInput, launch, type Running } from '../../agents/launch';
import type { DriverEvents } from '../driver';
import type { Wire } from './client';
import { cutLines } from './lines';

/** A debugger that's spoken to through its input and output. */
export async function launchDebugger(input: LaunchInput): Promise<{ running: Running; wire: Wire }> {
  const early: Buffer[] = [];
  let take: ((chunk: Buffer) => void) | null = null;
  const running = await launch({
    ...input,
    onBytes: (bytes) => {
      if (take) take(bytes);
      else early.push(bytes);
    },
  });
  const wire: Wire = {
    write: (text) => void running.write(text),
    onData: (next) => {
      take = next;
      for (const chunk of early.splice(0)) next(chunk);
    },
    onClose: (over) => void running.ended.then(over),
    // Others may still be followed through it. Whoever started it ends it.
    close: () => {},
  };
  return { running, wire };
}

export interface Program extends Running {
  /** Resolves when it's gone and its last words are told. */
  silent: Promise<{ code: number | null }>;
}
/** Tells what it prints, line by line. `clean` can take out lines that are only about the debugger. */
export async function launchProgram(
  input: LaunchInput,
  events: DriverEvents,
  clean: (line: string) => string | null = (line) => line,
): Promise<Program> {
  const output = cutLines((text) => events.line({ kind: 'output', text }));
  const error = cutLines((line) => {
    const text = clean(line);
    if (text !== null) events.line({ kind: 'error', text });
  });
  const running = await launch({
    ...input,
    onText: (text, from) => (from === 'error' ? error : output).add(text),
  });
  const silent = running.ended.then(({ code }) => {
    output.flush();
    error.flush();
    return { code };
  });
  // `running` is read through a getter, which a copy would freeze.
  return Object.assign(Object.create(running) as Running, { silent });
}

/** What it says, or nothing when that takes too long. */
export function within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}
