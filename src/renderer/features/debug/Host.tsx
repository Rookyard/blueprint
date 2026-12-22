/** The debugger's place in the workspace: its strip over the work, its dialogs, and what's read aloud. */
import { Details } from './Details';
import { Start } from './Start';
import { DebugAloud, Strip } from './Strip';
import { sayAloud } from './words';

export function DebugStrip() {
  return (
    <>
      <Strip />
      <DebugAloud say={sayAloud} />
      <Start />
      <Details />
    </>
  );
}
