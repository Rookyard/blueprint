/** When the disk is full, the timeline waits in memory. The person should know, above all before closing. */
import { PRODUCT } from '../../../shared';
import { api } from '../../api';
import { beforeClosing } from '../../app/closing';
import { useHistory } from '../../state/history';
import { useProject } from '../../state/project';
import { askPerson, takeToastAway, toast } from '../../ui';

const WORDS = "The timeline can't be written down right now.";
useHistory.subscribe(({ held }, before) => {
  if (held === before.held) return;
  takeToastAway(WORDS);
  if (!useProject.getState().current) return;
  if (held) {
    toast(WORDS, {
      tone: 'problem',
      stays: true,
      hint: `The disk may be full. Make some room before you close ${PRODUCT.name}: until then the newest points are only in memory.`,
    });
  } else toast('The timeline is written down again.');
});

/** False to stay open. */
export async function settleHeld(): Promise<boolean> {
  while (useHistory.getState().held && !(await api.history.writeHeld?.())) {
    const answer = await askPerson({
      title: "The newest points on the timeline aren't on the disk yet",
      text: "The disk may be full. Your files are saved. But if you leave now, there's no way back to their latest earlier versions.",
      yes: 'Try again',
      other: 'Leave anyway',
      no: 'Stay',
    });
    if (answer !== 'yes') return answer === 'other';
  }
  return true;
}
beforeClosing(settleHeld);
