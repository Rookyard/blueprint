import { nameOfSymbol } from '../../../../shared';
import { api } from '../../../api';
import { Dialog, toast, toastError } from '../../../ui';
import { useAttaching } from './open';
import { PlacePicker } from './PlacePicker';

const close = () => useAttaching.setState({ note: null });

/** A lost note finds a new home. */
export function AttachDialog() {
  const note = useAttaching((s) => s.note);
  const name = note?.symbolId ? nameOfSymbol(note.symbolId) : undefined;
  return (
    <Dialog
      open={note !== null}
      onClose={close}
      title="Where does this note belong now?"
      art="note"
      text={
        note && (
          <>
            “{note.title}” was about <span className="code">{name ?? note.path}</span>
            {name && ` in ${note.path}`}, which isn't in the code anymore.
          </>
        )
      }
    >
      {note && (
        <PlacePicker
          label="Function or file"
          near={{ path: note.path, name }}
          onPick={(place) => {
            close();
            api.notes
              .edit(note.id, { path: place.path, symbolId: place.kind === 'file' ? null : place.id })
              .then(() => toast(`The note is on ${place.name} now.`), toastError);
          }}
        />
      )}
    </Dialog>
  );
}
