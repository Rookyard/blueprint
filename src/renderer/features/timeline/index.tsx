/** v0. Owned by the `timeline` area. */
import { ClockCounterClockwise } from '@phosphor-icons/react';
import { Empty } from '../../ui';
import { registerView } from '../../workspace/registry';

registerView<unknown>({
  type: 'timeline',
  icon: ClockCounterClockwise,
  title: () => 'Timeline',
  key: () => 'timeline',
  component: () => <Empty title="Timeline" text="This is being built." />,
  tile: { order: 2, params: {}, label: 'Timeline' },
});
