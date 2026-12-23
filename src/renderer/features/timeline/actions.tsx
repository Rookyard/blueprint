/** Going back, taking one change out, saving and naming points. Usable from anywhere in the app. */
import type { GoBackPlan, GoBackScope, Moment, ProjectPath } from '../../../shared';
import { AppError, baseName, nameOfSymbol, PRODUCT } from '../../../shared';
import { api } from '../../api';
import { askPerson, takeToastAway, toast, toastError } from '../../ui';
import { goTo, openView } from '../../workspace/store';
import css from './Plan.module.css';
import { sayClock, sayDay } from './rows';
import { pick } from './store';
import { saveFirst, unsavedIn } from './unsaved';

export type Side = 'before' | 'after';
export interface GoBackInput {
  momentId: string;
  side: Side;
  scope: GoBackScope;
}
const isCode = (error: unknown, code: string): error is AppError =>
  error instanceof AppError && error.code === code;

/**
 * Says exactly what will happen, does it when the person agrees, and offers the way back.
 * Resolves with the new moment, or null when nothing was changed.
 */
export async function goBackTo(input: GoBackInput): Promise<Moment | null> {
  try {
    let changedMeanwhile = false;
    for (;;) {
      const [moment, plan] = await Promise.all([
        api.history.get(input.momentId),
        api.history.planGoBack(input),
      ]);
      if (!moment) return null;
      const unsaved = unsavedIn(input.scope);
      if (plan.files.length === 0 && unsaved.length === 0) {
        if (plan.skipped.length > 0) explainSkipped(plan);
        else toast(nothingToDo(input.scope));
        return null;
      }
      const answer = await askPerson({
        art: 'point',
        title: question(moment, input),
        text: <PlanText {...{ plan, moment, unsaved, changedMeanwhile }} />,
        yes: input.scope.kind === 'project' ? 'Go back to here' : 'Bring it back',
        no: 'Stay here',
      });
      if (answer !== 'yes') return null;
      const agreed = unsaved.length > 0 ? await withUnsaved(input, plan, unsaved) : plan;
      if (!agreed) return null;
      const went =
        agreed === 'outdated'
          ? agreed
          : await busy(() => carryOut((options) => api.history.goBack(agreed.id, options)));
      if (went === 'outdated') {
        changedMeanwhile = true;
        continue;
      }
      if (went) offerUndo(went);
      return went;
    }
  } catch (error) {
    toastError(error);
    return null;
  }
}

/**
 * Saves what was only typed, so it's on the timeline too, and plans again with it. The person has
 * read that this happens. If anything else is different by then, they're asked again.
 */
async function withUnsaved(
  input: GoBackInput,
  plan: GoBackPlan,
  unsaved: ProjectPath[],
): Promise<GoBackPlan | 'outdated' | null> {
  if (!(await saveFirst(unsaved))) return null;
  const next = await api.history.planGoBack(input);
  const say = ({ files }: GoBackPlan) => JSON.stringify(files.filter((f) => !unsaved.includes(f.path)));
  return next.files.length > 0 && say(next) === say(plan) ? next : 'outdated';
}

/** Runs it, and asks once more when an agent is in the middle of something. */
async function carryOut<T>(
  run: (options?: { evenIfAgentsWork: boolean }) => Promise<T>,
): Promise<T | 'outdated' | null> {
  try {
    return await run();
  } catch (error) {
    if (isCode(error, 'plan-outdated')) return 'outdated';
    if (!isCode(error, 'agent-working')) throw error;
    const answer = await askPerson({
      title: error.message,
      text: 'It may write to the same files again right after, and then its work and the old version get mixed. Stopping it first is safer.',
      yes: 'Do it anyway',
      no: 'Wait',
      danger: true,
    });
    if (answer !== 'yes') return null;
    try {
      return await run({ evenIfAgentsWork: true });
    } catch (again) {
      if (isCode(again, 'plan-outdated')) return 'outdated';
      throw again;
    }
  }
}

const GOING = 'putting files back';
/** Hundreds of files take a few seconds. Shows how far it is when it isn't done right away. */
async function busy<T>(work: () => Promise<T>): Promise<T> {
  const stop = api.on('history:going', (now) => {
    if (!now) return takeToastAway(GOING);
    const progress = now.done / now.total;
    toast(`Putting ${now.total} files back`, { key: GOING, stays: true, progress });
  });
  try {
    return await work();
  } finally {
    stop();
    takeToastAway(GOING);
  }
}
function offerUndo(went: Moment) {
  // The newest stop is where the project stands now.
  pick(null);
  toast(went.undid ? 'Taken out. Everything after it is still there.' : 'Done. What you had is saved.', {
    action: { label: 'Undo', run: () => void undoGoingBack(went) },
  });
}
/** Puts the project back the way it was right before going back. */
export async function undoGoingBack(went: Moment): Promise<void> {
  const input: GoBackInput = { momentId: went.id, side: 'before', scope: { kind: 'project' } };
  try {
    const plan = await api.history.planGoBack(input);
    const isUnsaved = unsavedIn(input.scope).length > 0;
    if (plan.files.length === 0 && !isUnsaved)
      return toast('Nothing to undo. The project is already as it was.');
    // Somebody kept working since, so this isn't a plain undo anymore.
    if (isUnsaved || plan.yourLaterEdits.length > 0 || plan.skipped.length > 0)
      return void (await goBackTo(input));
    const undone = await busy(() => carryOut((options) => api.history.goBack(plan.id, options)));
    if (undone === 'outdated') return void (await goBackTo(input));
    if (undone) {
      pick(null);
      toast('Undone. The project is as it was before.');
    }
  } catch (error) {
    toastError(error);
  }
}

/** Takes out one moment's change and keeps everything that came after it. */
export async function takeOut(moment: Moment, paths?: ProjectPath[]): Promise<Moment | null> {
  try {
    const count = paths?.length ?? moment.files.length;
    const answer = await askPerson({
      art: 'point',
      title: 'Take out just this change?',
      text: (
        <span className={css.plan}>
          <span className={css.voice}>{moment.label ?? moment.title}</span>
          <span>
            {`This removes only what was changed here${count === 1 ? ' in 1 file' : ` in ${count} files`}. Everything that came after stays. The project is saved first, so you can undo it.`}
          </span>
        </span>
      ),
      yes: 'Take it out',
    });
    if (answer !== 'yes') return null;
    const result = await busy(() => carryOut((options) => api.history.undoOnly(moment.id, paths, options)));
    if (result === null) return null;
    if (result === 'outdated') {
      toast('The files changed just now. Try again.', { tone: 'problem' });
      return null;
    }
    if (result.ok) {
      offerUndo(result.moment);
      return result.moment;
    }
    const { conflicts } = result;
    const next = await askPerson({
      title: "This change can't be taken out on its own",
      text: (
        <span className={css.plan}>
          <span>Later work builds on it, so nothing was changed.</span>
          <span className={css.list}>
            {conflicts.slice(0, 6).map((c) => (
              <span key={c.path} className={css.reason}>
                <b title={c.path}>{baseName(c.path)}</b> {c.reason}
              </span>
            ))}
            {conflicts.length > 6 && <span>{conflicts.length - 6} more files</span>}
          </span>
        </span>
      ),
      yes: 'Go back to before it',
      no: 'Leave it',
    });
    if (next === 'yes') {
      return goBackTo({
        momentId: moment.id,
        side: 'before',
        scope: paths ? { kind: 'files', paths } : { kind: 'project' },
      });
    }
  } catch (error) {
    toastError(error);
  }
  return null;
}

/** Saves the project as it is now, without asking anything. The name can come later. */
export async function savePoint(ask: (moment: Moment) => void): Promise<void> {
  try {
    const moment = await api.history.checkpoint('');
    toast('Saved this point on the timeline.', { action: { label: 'Name it', run: () => ask(moment) } });
  } catch (error) {
    toastError(error);
  }
}
export async function setPinned(moment: Moment, pinned: boolean, label?: string): Promise<void> {
  try {
    await api.history.pin(moment.id, pinned, label);
  } catch (error) {
    toastError(error);
  }
}

/** The file as it was, next to the one in the project now. */
export function openBeside(momentId: string, path: ProjectPath, side: Side, exists: boolean): void {
  if (exists) goTo({ path });
  openView('old-version', { momentId, path, side }, { beside: true });
}

const nothingToDo = (scope: GoBackScope) =>
  scope.kind === 'project'
    ? 'The project is already as it was then.'
    : scope.kind === 'symbol'
      ? `${nameOfSymbol(scope.symbolId)} hasn't changed since.`
      : `${scope.paths.length === 1 ? baseName(scope.paths[0] ?? '') : 'These files'} already ${scope.paths.length === 1 ? 'looks' : 'look'} like that.`;

function question(moment: Moment, { side, scope }: GoBackInput): string {
  const when = `${sayDay(moment.at) === 'Today' ? '' : `${sayDay(moment.at)}, `}${sayClock(moment.at)}`;
  const point = side === 'before' ? `before ${when}` : when;
  if (scope.kind === 'project') return `Go back to ${point}?`;
  if (scope.kind === 'symbol') return `Bring back ${nameOfSymbol(scope.symbolId)} from ${point}?`;
  const [one] = scope.paths;
  return `Bring back ${scope.paths.length === 1 && one ? baseName(one) : `${scope.paths.length} files`} from ${point}?`;
}

const SHOWN = 7;
export function PlanText({
  plan,
  moment,
  unsaved = [],
  changedMeanwhile = false,
}: {
  plan: GoBackPlan;
  moment: Moment;
  unsaved?: ProjectPath[];
  changedMeanwhile?: boolean;
}) {
  const { files, yourLaterEdits, skipped, scope } = plan;
  const words = { write: 'changes back', remove: 'goes away', create: 'comes back' } as const;
  const edits = new Set(yourLaterEdits.map((e) => e.momentId)).size;
  return (
    <span className={css.plan}>
      <span className={css.voice}>{moment.label ?? moment.title}</span>
      {changedMeanwhile && (
        <b className={css.careful}>The project changed while you were looking. This is what happens now:</b>
      )}
      <span className={css.list}>
        {files.slice(0, SHOWN).map((file) => (
          <span key={file.path} className={css.file} data-action={file.action}>
            <span className={css.name} title={file.path}>
              {baseName(file.path)}
            </span>
            <span className={css.words}>
              {scope.kind === 'symbol' ? 'only this function' : words[file.action]}
            </span>
            <span className={css.counts}>
              {file.plus > 0 && <ins>+{file.plus}</ins>}
              {file.minus > 0 && <del>−{file.minus}</del>}
            </span>
          </span>
        ))}
        {files.length > SHOWN && <span>and {files.length - SHOWN} more files</span>}
      </span>
      {edits > 0 && (
        <span className={css.careful}>
          {edits === 1 ? '1 edit you made by hand' : `${edits} edits you made by hand`} after that{' '}
          {edits === 1 ? 'is' : 'are'} put aside too.
        </span>
      )}
      {unsaved.length > 0 && (
        <span className={css.careful}>
          What you haven't saved in{' '}
          {unsaved.length === 1 ? baseName(unsaved[0] ?? '') : `${unsaved.length} files`} is saved on the
          timeline first, then put aside.
        </span>
      )}
      {skipped.length > 0 && (
        <span>
          {skipped.length === 1
            ? `${baseName(skipped[0]?.path ?? '')} stays as it is`
            : `${skipped.length} files stay as they are`}
          : {lowerFirst(skipped[0]?.reason ?? '')}
        </span>
      )}
      <span>
        {PRODUCT.name} saves everything as it is now first, so nothing is lost and you can undo this.
      </span>
    </span>
  );
}
const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

function explainSkipped({ skipped }: GoBackPlan) {
  const [first] = skipped;
  if (!first) return;
  toast(
    skipped.length === 1
      ? `${baseName(first.path)} can't be brought back.`
      : `${skipped.length} files can't be brought back.`,
    { tone: 'problem', hint: first.reason },
  );
}
