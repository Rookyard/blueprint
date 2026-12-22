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
/**
 * "while Ada was working", for a change from elsewhere in the middle of an agent's work. Nothing showed
 * that the agent did it, so it isn't credited, but it's worth knowing. Empty for every other change.
 */
export function useDuring(actor: Actor): string {
  const connected = useAgents((s) => s.connected);
  const agents = actor.kind === 'outside' ? (actor.while ?? []) : [];
  const names = agents.map(({ agentId, name }) => connected.find((a) => a.id === agentId)?.name ?? name);
  if (names.length === 0) return '';
  if (names.length > 2) return `while ${names.length} agents were working`;
  return `while ${names.join(' and ')} ${names.length === 1 ? 'was' : 'were'} working`;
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
