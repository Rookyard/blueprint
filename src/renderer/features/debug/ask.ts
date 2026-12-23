/** Hands the person's agent what the debugger knows. It only fills in the message. Sending is up to the person. */
import type { DebugFrame, DebugSession, DebugValue } from '../../../shared';
import { useProject } from '../../state/project';
import { askAgent } from '../chat/public';
import { currentSession } from './actions';
import { frameNow, useLook } from './look';
import { cut, sayWhy, whereOf } from './words';

/** Values with names like these stay out of the message. An agent doesn't need them to find a mistake. */
const PRIVATE = /pass(word|wd|phrase)?$|secret|token|api_?key|private_?key|credential|authorization|cookie/i;
const PRIVATE_INSIDE =
  /(["']?[\w$]*(?:password|passwd|secret|token|api_?key|private_?key|credential|authorization|cookie)[\w$]*["']?\s*[:=]\s*)("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|[^\s,}\])]+)/gi;
export const withoutSecrets = (text: string): string => text.replace(PRIVATE_INSIDE, '$1(left out)');
const MOST_FRAMES = 12;
const MOST_VALUES = 24;

export function describeStop(
  session: DebugSession,
  frames: DebugFrame[],
  values: DebugValue[],
  frame?: DebugFrame,
): string {
  const { paused } = session;
  if (!paused) return '';
  const place = paused.at ? `${paused.at.path}:${paused.at.line}` : whereOf(paused);
  const error = paused.why === 'exception' && paused.text;
  const lines = [
    error
      ? `\`${session.title}\` stopped at an error in \`${whereOf(paused, frame)}\` (${place}):`
      : `\`${session.title}\` is paused in \`${whereOf(paused, frame)}\` (${place}, ${sayWhy(paused)}).`,
  ];
  if (error) lines.push('', '```', withoutSecrets(paused.text?.trim() ?? ''), '```');
  const way = frames.filter((f) => f.from === 'project').slice(0, MOST_FRAMES);
  if (way.length > 0) {
    lines.push('', 'How it got there:', ...way.map((f) => `- \`${f.name}\` ${f.path}:${f.line}`));
  }
  const shown = values.filter((v) => !v.lazy).slice(0, MOST_VALUES);
  if (shown.length > 0) {
    lines.push('', `Values in \`${frame?.name ?? whereOf(paused)}\`:`);
    for (const { name, value } of shown) {
      lines.push(
        PRIVATE.test(name)
          ? `- \`${name}\` (left out)`
          : `- \`${name}\` = \`${withoutSecrets(cut(value, 160)).replaceAll('`', "'")}\``,
      );
    }
  }
  lines.push('', error ? 'Why does this happen, and how do we fix it?' : 'What is going on here?');
  return lines.join('\n');
}

export function askAboutStop(): void {
  const session = currentSession();
  const look = useLook.getState();
  const at = session?.paused?.at;
  if (!session?.paused || !useProject.getState().current) return;
  const frame = frameNow(look);
  const values = look.scopes.filter((s) => s.open).flatMap((s) => look.inside[s.ref]?.values ?? []);
  askAgent({
    text: describeStop(session, look.frames, values, frame),
    ...(at
      ? {
          attach: [at.symbolId ? { kind: 'symbol', symbolId: at.symbolId } : { kind: 'file', path: at.path }],
        }
      : {}),
  });
}
