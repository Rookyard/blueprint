/** v0. Owned by the `notes` area. */
import { Note } from '@phosphor-icons/react';
import { Empty } from '../../ui';
import { registerView } from '../../workspace/registry';

registerView<unknown>({
  type: 'notes',
  icon: Note,
  title: () => 'Notes',
  key: () => 'notes',
  component: () => <Empty title="Notes" text="This is being built." />,
  tile: { order: 3, params: {}, label: 'Notes' },
});
