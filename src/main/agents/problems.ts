/** Turns what goes wrong with a program into something a person can act on. */
import { AppError } from '../../shared';
import { hideSecrets, type Running } from './launch';

export const notSignedIn = (name: string) =>
  new AppError(
    'sign-in',
    `${name} is installed but not signed in.`,
    'Press "Sign in" beside it in Settings, under Agents, then try again.',
  );

export const refusedKey = (name: string) =>
  new AppError('key', `${name} didn't accept the API key.`, 'Check the key, or add a new one in Settings.');

const looksLikeSignIn =
  /auth(entication)? (is )?required|not (logged|signed) in|please (log|sign) ?in|unauthori[sz]ed|\b401\b|invalid.{0,20}(api key|credentials|token)|(login|sign-in|session|token).{0,20}expired/i;
const looksLikeLimit =
  /(usage|rate|spend|session|weekly|quota).{0,12}limit|limit (reached|exceeded)|quota.{0,20}(exceeded|exhausted)|too many requests|\b429\b|out of credits|insufficient (credits|balance|quota)/i;
/** It doesn't know a way of starting that its maker documents today. */
const looksTooOld =
  /(unknown|unrecogni[sz]ed|unexpected|invalid) (option|argument|command|subcommand|flag)|unknown arguments?:/i;
export const isSignIn = (text: string) => looksLikeSignIn.test(text);
export const isLimit = (text: string) => looksLikeLimit.test(text);

/** The one line of a crash worth showing: the last one that isn't part of a stack trace. */
function lastWords(program: Running | null): string | undefined {
  const lines = (program?.complaints() ?? '')
    // biome-ignore lint/suspicious/noControlCharactersInRegex: terminal colors start with one
    .replace(/\u001b\[[0-9;]*m/g, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /[a-z]{3}/i.test(line) && !/^(at |node:|\^|Node\.js v|\{|\}|file:\/\/)/.test(line));
  const line = lines.findLast((l) => /error|fail|cannot|can't|unable|not found/i.test(l)) ?? lines.at(-1);
  return line && line.length > 200 ? `${line.slice(0, 200)}...` : line;
}

export function stoppedByItself(name: string, program: Running | null, withKey: boolean): AppError {
  const words = lastWords(program);
  if (words && isSignIn(words)) return withKey ? refusedKey(name) : notSignedIn(name);
  if (words && looksTooOld.test(words)) {
    return new AppError(
      'too-old',
      `This version of ${name} is too old to work here.`,
      `Install the newest one over it, the same way you got it, then try again. Its last words: ${words}`,
    );
  }
  return new AppError(
    'agent-ended',
    `${name} stopped unexpectedly.`,
    words ? `Its last words: ${words}` : 'Send your message again to start it fresh.',
  );
}

export const tooSlow = (name: string, seconds: number, program: Running | null) => {
  const words = lastWords(program);
  return new AppError(
    'too-slow',
    `${name} started, but didn't answer within ${seconds} seconds.`,
    words ? `Its last words: ${words}` : 'Try again. If it keeps happening, run it once in the terminal.',
  );
};

/** An error answer from the program, in its own words, without anything secret. */
export function fromProgram(name: string, error: unknown, withKey: boolean, secrets: string[]): AppError {
  if (error instanceof AppError) return error;
  const { code, data } = (error ?? {}) as { code?: unknown; data?: unknown };
  const message = error instanceof Error ? error.message : String(error);
  const inner = data as { details?: unknown; message?: unknown } | string | undefined;
  const more = typeof inner === 'string' ? inner : (inner?.details ?? inner?.message);
  const words = hideSecrets(typeof more === 'string' && more ? more : message, secrets);
  if (code === -32000 || isSignIn(words)) return withKey ? refusedKey(name) : notSignedIn(name);
  return new AppError(
    isLimit(words) ? 'limit' : 'agent-error',
    `${name} reported a problem: ${words.length > 300 ? `${words.slice(0, 300)}...` : words}`,
  );
}
