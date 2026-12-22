/** The app was stopped in the middle of going back, so the project is half one thing and half another. */
import { useHistory } from '../../state/history';
import { useProject } from '../../state/project';
import { takeToastAway, toast } from '../../ui';
import { openView } from '../../workspace/store';
import { undoGoingBack } from './actions';

let told = '';
const WORDS = 'Going back was cut off last time, so only some files went back.';
useProject.subscribe((now, before) => {
  if (now.current?.id !== before.current?.id) takeToastAway(WORDS);
});
useHistory.subscribe(({ moments: [newest] }) => {
  // It's on the timeline a moment before the project is on screen.
  if (!newest?.halfway || newest.id === told || !useProject.getState().current) return;
  told = newest.id;
  openView('timeline', { momentId: newest.id });
  toast(WORDS, {
    tone: 'problem',
    hint: 'Nothing is lost. You can put them back as they were, or go back once more.',
    stays: true,
    action: { label: 'Put them back', run: () => void undoGoingBack(newest) },
  });
});
