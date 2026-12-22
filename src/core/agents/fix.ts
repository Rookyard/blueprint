/** What went wrong with an agent, and what would put it right. */
import { type AgentFix, AppError } from '../../shared';

const FIXES: Record<string, AgentFix> = {
  'sign-in': 'sign-in',
  'not-installed': 'install',
  'too-old': 'install',
  key: 'key',
  'no-key': 'key',
  'locked-key': 'key',
};

export function troubleOf(error: unknown): { message: string; hint?: string; fix?: AgentFix } {
  if (!(error instanceof AppError)) {
    return { message: error instanceof Error ? error.message : String(error) };
  }
  const fix = FIXES[error.code];
  return {
    message: error.message,
    ...(error.hint ? { hint: error.hint } : {}),
    ...(fix ? { fix } : {}),
  };
}
