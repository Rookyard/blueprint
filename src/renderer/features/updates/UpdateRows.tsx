/** New versions in Settings, About: how it stands, the next step, and how much of it goes by itself. */
import { PRODUCT, type Settings } from '../../../shared';
import { useSettings } from '../../state/settings';
import { useUpdates } from '../../state/updates';
import { Button, When } from '../../ui';
import { ChoiceRow, Row, save } from '../settings/public';
import { getUpdate, lookNow, megabytes, percent, restartNow } from './actions';
import { ReadNews } from './News';
import css from './Updates.module.css';

const KEYWORDS = 'update updates upgrade new version download newest';

export function UpdateRows() {
  const mode = useSettings((s) => s.updates.mode);
  const { update, news } = useUpdates();
  return (
    <>
      <Row label={title()} help={<Standing />} keywords={KEYWORDS}>
        <Step />
      </Row>
      {news && (
        <Row
          label={`Updated from ${news.from}`}
          help={`This is version ${news.version}.`}
          keywords={KEYWORDS}
        >
          <ReadNews
            version={news.version}
            notes={news.notes}
            onRead={() => useUpdates.setState({ newsRead: true })}
          />
        </Row>
      )}
      {update.kind !== 'not-here' && (
        <ChoiceRow<Settings['updates']['mode']>
          label="When there's a new version"
          help={`Every few hours, ${PRODUCT.name} asks GitHub which version is the newest. Nothing about you or your work goes along.`}
          keywords={KEYWORDS}
          value={update.byHand && mode === 'auto' ? 'tell' : mode}
          options={[
            // One that can't replace itself doesn't promise to.
            ...(update.byHand ? [] : [{ value: 'auto' as const, label: 'Install it' }]),
            { value: 'tell', label: 'Tell me' },
            { value: 'off', label: "Don't look" },
          ]}
          onChange={(next) => save({ updates: { mode: next } })}
        />
      )}
    </>
  );

  function title() {
    switch (update.kind) {
      case 'found':
      case 'by-hand':
        return `Version ${update.version} is out`;
      case 'getting':
        return `Getting version ${update.version}`;
      case 'ready':
        return `Version ${update.version} is here`;
      default:
        return 'New versions';
    }
  }
}

function Standing() {
  const update = useUpdates((s) => s.update);
  switch (update.kind) {
    case 'not-here':
      return "This copy didn't come from an installer, so it doesn't look for new versions.";
    case 'off':
      return 'It only looks when you ask.';
    case 'looking':
      return 'Looking for a new version.';
    case 'newest':
      return (
        <>
          This is the newest version. Last looked: <When at={update.at} />.
        </>
      );
    case 'found':
      return update.size
        ? `${megabytes(update.size)} to download. You can go on working.`
        : 'You can go on working.';
    case 'by-hand':
      return "This copy can't replace itself. Download the new one from GitHub and open it.";
    case 'getting':
      return (
        <progress className={css.progress} value={update.part} max={1} aria-label="Downloaded">
          {percent(update.part)}
        </progress>
      );
    case 'ready':
      return `It goes in when you close ${PRODUCT.name}, or right now. You come back to the same project.`;
    case 'failed':
      return (
        <>
          {update.why} Last tried: <When at={update.at} />.
        </>
      );
  }
}

function Step() {
  const update = useUpdates((s) => s.update);
  switch (update.kind) {
    case 'not-here':
      return null;
    case 'found':
    case 'by-hand':
    case 'ready':
      return (
        <div className={css.steps}>
          {update.notes && <ReadNews version={update.version} notes={update.notes} />}
          {update.kind === 'ready' ? (
            <Button look="primary" onClick={restartNow}>
              Restart now
            </Button>
          ) : (
            <Button look="primary" onClick={getUpdate}>
              {update.kind === 'found' ? 'Download it' : 'Open its page'}
            </Button>
          )}
        </div>
      );
    case 'getting':
      return <span className={css.part}>{percent(update.part)}</span>;
    default:
      return (
        <Button onClick={lookNow} disabled={update.kind === 'looking'}>
          Look now
        </Button>
      );
  }
}
