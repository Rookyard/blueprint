/** Runs one command for the agent that works with an API key. Pass this to `keyDriver` as `runner`. */
import { launch, programEnv } from './launch';

export const commandRunner = {
  /** What reads the command, so the agent writes the right kind. */
  shell: process.platform === 'win32' ? 'cmd.exe' : 'sh',
  async run(
    command: string,
    options: { cwd: string; signal: AbortSignal; timeoutMs: number; onOutput(text: string): void },
  ): Promise<{ code: number | null; timedOut: boolean }> {
    options.signal.throwIfAborted();
    const program = await launch({
      file: command,
      shell: true,
      cwd: options.cwd,
      env: await programEnv(),
      onText: options.onOutput,
    });
    program.endInput();
    let timedOut = false;
    const stop = () => void program.end(0);
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, options.timeoutMs);
    options.signal.addEventListener('abort', stop, { once: true });
    if (options.signal.aborted) stop();
    try {
      const { code } = await program.ended;
      // Windows gives a program that was ended a code of its own.
      return { code: timedOut || options.signal.aborted ? null : code, timedOut };
    } finally {
      clearTimeout(timer);
      options.signal.removeEventListener('abort', stop);
    }
  },
};
