/** v0. Owned by the `settings` area. */
import { GearSix } from '@phosphor-icons/react';
import { Empty } from '../../ui';
import { registerView } from '../../workspace/registry';

registerView<{ section?: string }>({
  type: 'settings',
  icon: GearSix,
  title: () => 'Settings',
  key: () => 'settings',
  component: () => <Empty title="Settings" text="This is being built." />,
});
