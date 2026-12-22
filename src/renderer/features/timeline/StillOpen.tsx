import type { Moment } from '../../../shared';
import { useAgents } from '../../state/agents';
import { Working } from '../../ui';

/** Whoever makes this change isn't done: still at it, or waiting for a yes. */
export function StillOpen({ moment, label, color }: { moment: Moment; label: string; color: string }) {
  const sessionId = moment.actor.kind === 'agent' ? moment.actor.sessionId : '';
  const asking = useAgents((s) => s.sessions[sessionId]?.status === 'asking');
  if (asking) return <span>Waiting for your answer</span>;
  return <Working kind="write" label={label} color={color} quiet />;
}
