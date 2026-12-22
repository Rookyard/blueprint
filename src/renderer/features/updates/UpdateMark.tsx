/**
 * A quiet word at the top of the window when a new version is here, or when this is one. One press does
 * the next step. Most of the time there's nothing to say, and then there's nothing to see.
 */
import { ArrowClockwise, DownloadSimple, type Icon, Newspaper } from '@phosphor-icons/react';
import { useState } from 'react';
import { PRODUCT } from '../../../shared';
import { useUpdates } from '../../state/updates';
import { cx, Tooltip } from '../../ui';
import { openSettings } from '../settings/public';
import { getUpdate, megabytes, percent, restartNow } from './actions';
import { NewsDialog } from './News';
import css from './Updates.module.css';

export function UpdateMark({ className }: { className?: string }) {
  const { update, news, newsRead, wanted } = useUpdates();
  const [reading, setReading] = useState(false);

  const say = (): { icon: Icon; text: string; hint: string; run: () => void } | null => {
    switch (update.kind) {
      case 'ready':
        return {
          icon: ArrowClockwise,
          text: 'Restart to update',
          hint: `Version ${update.version} is here. It also goes in when you close ${PRODUCT.name}.`,
          run: restartNow,
        };
      case 'found':
        return {
          icon: DownloadSimple,
          text: `Get ${update.version}`,
          hint: `There's a new version${update.size ? `, ${megabytes(update.size)}` : ''}. You can go on working.`,
          run: getUpdate,
        };
      case 'by-hand':
        return {
          icon: DownloadSimple,
          text: `Get ${update.version}`,
          hint: "There's a new version. Opens its page in your browser.",
          run: getUpdate,
        };
      case 'getting':
        // By itself it comes in unnoticed.
        if (!wanted) break;
        return {
          icon: DownloadSimple,
          text: `Getting ${update.version}, ${percent(update.part)}`,
          hint: 'You can go on working.',
          run: () => openSettings('about'),
        };
    }
    if (!news || newsRead) return null;
    return {
      icon: Newspaper,
      text: `New in ${news.version}`,
      hint: `${PRODUCT.name} was updated. See what changed.`,
      run: () => setReading(true),
    };
  };
  const words = say();
  return (
    <>
      {words && (
        <Tooltip text={words.hint}>
          <button
            type="button"
            className={cx(css.mark, className)}
            aria-label={words.text}
            onClick={words.run}
          >
            <words.icon size={15} aria-hidden="true" />
            <span>{words.text}</span>
          </button>
        </Tooltip>
      )}
      {news && (
        <NewsDialog
          open={reading}
          version={news.version}
          notes={news.notes}
          onClose={() => {
            setReading(false);
            useUpdates.setState({ newsRead: true });
          }}
        />
      )}
    </>
  );
}
