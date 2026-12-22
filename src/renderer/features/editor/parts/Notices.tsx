import { baseName, system } from '../../../../shared';
import { api } from '../../../api';
import { Button, sayWhen, toastError, useActor } from '../../../ui';
import { closeTab, goTo } from '../../../workspace/store';
import { type BufferInfo, saveFile } from '../buffers';
import type { Session } from '../view/session';
import css from './Editor.module.css';

/** One line about this file, only when there's something to decide. */
export function Notices({ session, info }: { session: Session; info: BufferInfo }) {
  const { path, buffer, tabId } = session;
  const clashing = useActor(info.clash?.actor ?? { kind: 'outside' });
  const removing = useActor(info.gone ?? { kind: 'outside' });
  const name = baseName(path);

  if (info.movedTo) {
    const { movedTo } = info;
    return (
      <Notice text={`${name} has another name now.`} more={movedTo}>
        <Button
          onClick={() => {
            if (tabId) closeTab(tabId);
            goTo({ path: movedTo });
          }}
        >
          Open it there
        </Button>
      </Notice>
    );
  }
  if (info.clash) {
    return (
      <Notice
        tone="clash"
        text={`${clashing.name} changed the same lines as you.`}
        more="Nothing is lost. Saving waits until you choose."
      >
        <Button look="primary" onClick={() => session.set({ comparing: true })}>
          Compare and choose
        </Button>
      </Notice>
    );
  }
  if (info.gone) {
    const by = info.gone.kind === 'you' ? 'You' : removing.name;
    return (
      <Notice
        text={`${by} removed ${name} from the project.`}
        more={info.dirty ? 'Your text is still here.' : 'This is how it was.'}
      >
        <Button onClick={() => void saveFile(path)}>Put it back</Button>
        {tabId && (
          <Button
            look="quiet"
            onClick={() => {
              buffer.discard();
              closeTab(tabId);
            }}
          >
            Close it
          </Button>
        )}
      </Notice>
    );
  }
  if (info.restored) {
    return (
      <Notice
        text="Your text from last time is back."
        more={`You last typed in it ${said(info.restored.at)}, and it wasn't saved.`}
      >
        <Button onClick={() => void saveFile(path)}>Save it</Button>
        <Button look="quiet" onClick={() => buffer.discard()}>
          Use the file as it is
        </Button>
      </Notice>
    );
  }
  if (info.readonly) {
    return (
      <Notice text={`${name} can only be read.`} more={`${system.name} says it's write-protected.`}>
        <Button look="quiet" onClick={() => void api.app.revealInFolder(path).catch(toastError)}>
          {system.showInFolders}
        </Button>
      </Notice>
    );
  }
  return null;
}
/** "just now", "12 min ago", "at 2:14 PM", "yesterday, 2:14 PM", "on Dec 3, 2:14 PM". */
function said(at: string): string {
  const when = sayWhen(at);
  if (/ago$|^just/.test(when)) return when;
  if (/^\d/.test(when)) return `at ${when}`;
  return when.startsWith('Yesterday')
    ? when.toLowerCase().replace(/ (am|pm)$/, (m) => m.toUpperCase())
    : `on ${when}`;
}

function Notice({
  text,
  more,
  tone,
  children,
}: {
  text: string;
  more?: string;
  tone?: 'clash';
  children?: React.ReactNode;
}) {
  return (
    <div className={css.notice} role="status" data-tone={tone}>
      <p>
        {text} <span>{more}</span>
      </p>
      <div className={css.noticeActions}>{children}</div>
    </div>
  );
}
