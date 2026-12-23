/** Builds what's about to be debugged, and says what the compiler says, with the places it means. */
import path from 'node:path';
import { AppError } from '../../../shared';
import { launch, type Running } from '../../agents/launch';
import type { DriverEvents } from '../driver';
import { cutLines } from './lines';

export interface BuildStep {
  file: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  /** For machines: every line of its ordinary output. Not shown then. */
  read?: (line: string) => void;
}
export interface BuildKit {
  events: DriverEvents;
  env: Record<string, string>;
  /** Who's building now, so it can be stopped. False when somebody pressed stop already. */
  hold(running: Running): boolean;
}

/** `src/tea.c:4:7: error: …`, `tea.cpp(4,7): error C2065: …`, and Cargo's `--> src/main.rs:4:7`. */
const GNU =
  /^\s*(?:In file included from |from |--> )?((?:[A-Za-z]:)?[^:()<>]+?\.\w+):(\d+)(?::(\d+))?(?::\s*(.*))?$/;
const MICROSOFT = /^\s*((?:[A-Za-z]:)?[^:()<>]+?\.\w+)\((\d+)(?:,(\d+))?(?:,\d+,\d+)?\)\s*:\s*(.*)$/;
export function placeIn(
  line: string,
  folder: string,
): { file: string; line: number; isError: boolean } | null {
  const found = GNU.exec(line) ?? MICROSOFT.exec(line);
  if (!found) return null;
  const isError = /^(fatal )?error\b/i.test(found[4] ?? '');
  return { file: path.resolve(folder, found[1] as string), line: Number(found[2]), isError };
}

/** Runs one step to its end. False when it didn't work. */
export async function runStep(step: BuildStep, kit: BuildKit): Promise<boolean> {
  const show = (text: string) => {
    if (!text.trim()) return;
    const at = placeIn(text, step.cwd);
    const kind =
      at?.isError || /^(.*\b(ld|clang|gcc|LINK)\b.*: )?(fatal )?error\b/i.test(text) ? 'error' : 'app';
    kit.events.line({ kind, text, ...(at && { file: at.file, line: at.line }) });
  };
  const [output, error] = [cutLines(step.read ?? show), cutLines(show)];
  // Whole lines only for machines: a long one comes in pieces.
  const running = await launch({
    file: step.file,
    args: step.args,
    cwd: step.cwd,
    env: step.env,
    ...(step.read && { onLine: step.read }),
    onText: (text, from) => {
      if (from === 'error') error.add(text);
      else if (!step.read) output.add(text);
    },
  });
  if (!kit.hold(running)) await running.end(0);
  running.endInput();
  const { code } = await running.ended;
  output.flush();
  error.flush();
  return code === 0;
}
export const DOES_NOT_BUILD = () =>
  new AppError('does-not-build', "It doesn't build yet. The lines above say why.");
