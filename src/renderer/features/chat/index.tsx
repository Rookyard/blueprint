/** Chat with your agents. */
import { ChatCircle, ListBullets, Stop, UsersThree } from '@phosphor-icons/react';
import type { AgentSession } from '../../../shared';
import { api } from '../../api';
import { beforeClosing } from '../../app/closing';
import { useAgents } from '../../state/agents';
import { settingsNow } from '../../state/settings';
import { askPerson, toast, toastError } from '../../ui';
import { later } from '../../workspace/later';
import { registerCommands, registerPanel, registerView } from '../../workspace/registry';
import { openView, togglePanel, useWorkspace } from '../../workspace/store';
import { askAgent } from './public';
import { agentName } from './Rows';
import { isInFront, newConversation, openSession, useChat } from './store';
import { startPlanning, whoJoins } from './swarm/plan';
import { count, isBusy } from './words';

registerPanel({
  id: 'chat',
  side: 'right',
  title: 'Chat with your agents',
  icon: ChatCircle,
  order: 1,
  component: later(() => import('./ChatPanel').then((m) => m.ChatPanel)),
  useBadge: () => useAgents((s) => Object.values(s.sessions).filter((x) => x.status === 'asking').length),
});

registerView<unknown>({
  type: 'swarm',
  icon: UsersThree,
  title: () => 'Agents',
  key: () => 'swarm',
  component: later(() => import('./swarm/SwarmView').then((m) => m.SwarmView)),
  tile: { order: 5, params: {}, label: 'Agents' },
});

const working = () => Object.values(useAgents.getState().sessions).filter(isBusy);
registerCommands(
  {
    id: 'chat.new',
    title: 'New conversation with an agent',
    group: 'Agents',
    keys: 'Ctrl+Shift+N',
    icon: ChatCircle,
    run: () => {
      newConversation();
      askAgent();
    },
  },
  {
    id: 'chat.list',
    title: 'Show all conversations',
    group: 'Agents',
    icon: ListBullets,
    run: () => {
      useChat.setState({ listing: true });
      togglePanel('right', 'chat', true);
    },
  },
  {
    id: 'chat.agents',
    title: 'See all agents at work',
    group: 'Agents',
    icon: UsersThree,
    run: () => void openView('swarm', {}),
  },
  {
    id: 'chat.swarm',
    title: 'Start a swarm',
    group: 'Agents',
    icon: UsersThree,
    when: () => useAgents.getState().connected.length > 0,
    run: () => {
      startPlanning(whoJoins(useAgents.getState().connected, settingsNow().agents.defaultAgentId));
      openView('swarm', {});
    },
  },
  {
    id: 'chat.stop',
    title: 'Stop every agent',
    group: 'Agents',
    icon: Stop,
    when: () => working().length > 0,
    run: () => stopAll().catch(toastError),
  },
);
async function stopAll() {
  const { swarms } = useAgents.getState();
  // Swarms first, so nobody who was waiting starts in the meantime.
  await Promise.all(
    Object.values(swarms)
      .filter((s) => s.status === 'working')
      .map((s) => api.agents.stopSwarm(s.id)),
  );
  await Promise.all(working().map((s) => api.agents.stop(s.id)));
}

/** Watch and the Agents view name everyone who's waiting, with the question or a way to it. */
function inSight(session: AgentSession): boolean {
  if (isInFront(session.id)) return true;
  const { right, focusMode, panes, tabs } = useWorkspace.getState();
  if (right.open && !focusMode && right.panel === 'watch') return true;
  return panes.some((p) => p.active && ['watch', 'swarm'].includes(tabs[p.active]?.type ?? ''));
}
/** An agent that waits for an answer shouldn't wait unseen. */
useAgents.subscribe((now, before) => {
  if (now.sessions === before.sessions) return;
  for (const session of Object.values(now.sessions)) {
    if (session.status !== 'asking' || before.sessions[session.id]?.status === 'asking') continue;
    if (inSight(session)) continue;
    toast(`${agentName(now.connected.find((a) => a.id === session.agentId))} needs your answer.`, {
      hint: session.title,
      until: (gone) => {
        const stop = useAgents.subscribe((s) => {
          if (s.sessions[session.id]?.status === 'asking') return;
          stop();
          gone();
        });
      },
      action: {
        label: 'Answer',
        run: () => {
          openSession(session.id);
          togglePanel('right', 'chat', true);
          focusQuestion(session.id);
        },
      },
    });
  }
});
/** The conversation takes a moment to be there, and scrolls to its end by itself. */
function focusQuestion(sessionId: string, tries = 20) {
  setTimeout(() => {
    const question = document.querySelector<HTMLElement>(`[data-asks="${CSS.escape(sessionId)}"]`);
    if (question?.getClientRects().length) question.focus({ preventScroll: true });
    // Answered in the meantime, in Watch for example: then there's nothing to go to anymore.
    else if (tries > 0 && useAgents.getState().sessions[sessionId]?.status === 'asking') {
      focusQuestion(sessionId, tries - 1);
    }
  }, 50);
}

beforeClosing(async () => {
  const busy = working();
  if (busy.length === 0) return true;
  const answer = await askPerson({
    title:
      busy.length === 1 ? 'An agent is still working' : `${count(busy.length, 'agent')} are still working`,
    text: 'What they changed so far stays in the project and on the timeline. You can go on with them later.',
    yes: busy.length === 1 ? 'Stop it and close' : 'Stop them and close',
    no: 'Keep working',
  });
  if (answer !== 'yes') return false;
  await stopAll().catch(toastError);
  return true;
});
