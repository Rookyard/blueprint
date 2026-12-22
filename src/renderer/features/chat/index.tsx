/** v0. Owned by the `chat` area. */
import { ChatCircle } from '@phosphor-icons/react';
import { Empty } from '../../ui';
import { registerPanel } from '../../workspace/registry';

registerPanel({
  id: 'chat',
  side: 'right',
  title: 'Chat with your agents',
  icon: ChatCircle,
  order: 1,
  component: () => <Empty title="Chat with your agents" text="This is being built." />,
});
