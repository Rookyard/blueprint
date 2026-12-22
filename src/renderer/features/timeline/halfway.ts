/** The app was stopped in the middle of going back, so the project is half one thing and half another. */
import { useHistory } from '../../state/history';
import { toast } from '../../ui';
import { openView } from '../../workspace/store';
import { undoGoingBack } from './actions';

let told = '';
useHistory.subscribe(({ moments: [newest] }) => {
  if (!newest?.halfway || newest.id === told) return;
  told = newest.id;
  toast('Going back was cut off last time, so only some files went back.', {
    tone: 'problem',
    hint: 'Nothing is lost. You can put them back as they were, or see it on the timeline.',
    action: { label: 'Put them back', run: () => void undoGoingBack(newest) },
  });
  openView('timeline', { momentId: newest.id });
});
