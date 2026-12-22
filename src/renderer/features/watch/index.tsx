/** v0. Owned by the `watch` area. */
import { Binoculars } from '@phosphor-icons/react';
import { Empty } from '../../ui';
import { registerPanel } from '../../workspace/registry';

registerPanel({
  id: 'watch',
  side: 'right',
  title: 'Watch your agent build',
  icon: Binoculars,
  order: 2,
  component: () => <Empty title="Watch your agent build" text="This is being built." />,
});
