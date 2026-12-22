import { useEffect, useState } from 'react';
import type { AgentSession } from '../../../shared';
import { useAgents } from '../../state/agents';
import { isInSight } from './store';
import { agentName } from './words';

/** The few things worth hearing. Not every step, and never the words as they stream. */
function news(now: AgentSession, was: AgentSession | undefined, name: string): string | null {
  if (!was || now.status === was.status) return null;
  // Out of sight, a question gets a message with a button of its own, and that's read out too.
  if (now.status === 'asking') return isInSight(now.id) ? `${name} has a question.` : null;
  if (now.status === 'failed') return `${name} ran into a problem. ${now.problem?.message ?? ''}`.trim();
  if (now.status === 'ready' && was.status === 'working') return `${name} is done: ${now.title}`;
  return null;
}

/** Tells people who listen instead of look how their agents are doing, whatever is on screen. */
export function AgentsAloud() {
  const [said, setSaid] = useState<Array<{ id: number; text: string }>>([]);
  useEffect(
    () =>
      useAgents.subscribe((now, before) => {
        if (now.sessions === before.sessions) return;
        for (const session of Object.values(now.sessions)) {
          const agent = now.connected.find((a) => a.id === session.agentId);
          const text = news(session, before.sessions[session.id], agentName(agent));
          // A new line each time, or the same words twice in a row would only be read once.
          if (text) setSaid((all) => [...all.slice(-4), { id: (all.at(-1)?.id ?? 0) + 1, text }]);
        }
      }),
    [],
  );
  return (
    <div className="visually-hidden" aria-live="polite" aria-relevant="additions">
      {said.map(({ id, text }) => (
        <p key={id}>{text}</p>
      ))}
    </div>
  );
}
