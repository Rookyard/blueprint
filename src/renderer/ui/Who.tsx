import { type Actor, PRODUCT } from '../../shared';
import { useAgents } from '../state/agents';
import { useSettings } from '../state/settings';
import css from './Who.module.css';

/** "Sam", "Claude Code", "Another program". Always the same name and color for the same agent. */
export function useActor(actor: Actor): { name: string; color: string } {
  const me = useSettings((s) => s.name);
  const agent = useAgents((s) =>
    actor.kind === 'agent' ? s.connected.find((a) => a.id === actor.agentId) : undefined,
  );
  if (actor.kind === 'agent') {
    return { name: agent?.name ?? actor.name, color: agent ? `var(--agent-${agent.color})` : 'var(--ink-3)' };
  }
  if (actor.kind === 'you') return { name: me || 'You', color: 'var(--ink)' };
  if (actor.kind === 'app') return { name: PRODUCT.name, color: 'var(--ink-3)' };
  return { name: 'Another program', color: 'var(--ink-3)' };
}
export function Who({ actor }: { actor: Actor }) {
  const { name, color } = useActor(actor);
  return (
    <span className={css.who}>
      <span className={css.mark} style={{ background: color }} data-kind={actor.kind} aria-hidden="true" />
      {name}
    </span>
  );
}
