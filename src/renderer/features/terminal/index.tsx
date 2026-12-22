/** v0. Owned by the `terminal` area. */
import { TerminalWindow } from '@phosphor-icons/react';
import { Empty } from '../../ui';
import { registerPanel } from '../../workspace/registry';

registerPanel({
  id: 'terminal',
  side: 'bottom',
  title: 'Terminal',
  icon: TerminalWindow,
  order: 1,
  component: () => <Empty title="Terminal" text="This is being built." />,
});
