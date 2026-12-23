import { ArrowCounterClockwise, PencilSimple, X } from '@phosphor-icons/react';
import { use, useEffect, useMemo, useRef, useState } from 'react';
import { isMac } from '../../../shared';
import { api } from '../../api';
import { useSettings } from '../../state/settings';
import { Button, Dialog, IconButton, Keys, keysInWords, toast, toastError } from '../../ui';
import { keysAloud } from '../../ui/key-names';
import { heldKeys, keysOf } from '../../workspace/keys';
import { allCommands, type Command } from '../../workspace/registry';
import { findClashes, isChanged, type OwnKeys, whyNot } from './keys';
import { matches, SearchWords, save } from './Row';
import css from './Settings.module.css';

/** Forgets one own shortcut. The rest is written again, because a patch can only add. */
async function backToUsual(id: string, own: OwnKeys) {
  const { [id]: _gone, ...rest } = own;
  await api.settings.reset('keys');
  await api.settings.update({ keys: rest });
}

/** On a Mac people look for "command p", "cmd p" or ⌘P, whatever is easiest to type. */
const findable = (keys: string) =>
  isMac ? `${keysInWords(keys)} ${keysAloud(keys)} ${keys.replace('Ctrl', 'Cmd')}` : keys;
const say = (commands: Command[]) => commands.map((c) => c.title).join(' and ');

/** Every command in the app with its keys. */
export function Keyboard() {
  const own = useSettings((s) => s.keys);
  const words = use(SearchWords);
  const [changing, setChanging] = useState<Command | null>(null);
  // Features can add commands at any time, so this reads them again whenever it's drawn.
  const commands = allCommands();
  const clashes = findClashes(commands, own);
  const groups = new Map<string, Command[]>();
  for (const command of commands) {
    const keys = keysOf(command, own) ?? '';
    if (!matches(`${command.title} ${command.group} ${findable(keys)} keyboard shortcut`, words)) continue;
    groups.set(command.group, [...(groups.get(command.group) ?? []), command]);
  }

  return (
    <>
      {[...groups]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([group, list]) => (
          <section key={group} className={css.keyGroup} aria-label={group}>
            <h3>{group}</h3>
            <ul>
              {list.map((command) => {
                const keys = keysOf(command, own);
                const clash = clashes.get(command.id);
                return (
                  <li key={command.id} className={css.keyRow} data-row="">
                    <span className={css.keyTitle}>
                      {command.title}
                      {clash && (
                        <small className={css.clash} data-meant={clash.meant}>
                          {clash.meant
                            ? `Also ${say(clash.others)}, depending on where you are`
                            : `Same keys as ${say(clash.others)}`}
                        </small>
                      )}
                    </span>
                    <span className={css.keyTools}>
                      {isChanged(command, own) && (
                        <IconButton
                          icon={ArrowCounterClockwise}
                          size="s"
                          label={`Back to the usual keys for ${command.title}`}
                          onClick={() => backToUsual(command.id, own).catch(toastError)}
                        />
                      )}
                      {keys && (
                        <IconButton
                          icon={X}
                          size="s"
                          label={`No keys for ${command.title}`}
                          onClick={() => save({ keys: { [command.id]: null } })}
                        />
                      )}
                      <IconButton
                        icon={PencilSimple}
                        size="s"
                        label={`Change keys for ${command.title}`}
                        onClick={() => setChanging(command)}
                      />
                    </span>
                    <button
                      type="button"
                      className={css.keyValue}
                      tabIndex={-1}
                      aria-hidden="true"
                      data-clash={clash?.meant === false}
                      onClick={() => setChanging(command)}
                    >
                      {keys ? <Keys keys={keys} /> : <span className={css.noKeys}>None</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      <ChangeKeys command={changing} commands={commands} own={own} onClose={() => setChanging(null)} />
    </>
  );
}

function ChangeKeys({
  command,
  commands,
  own,
  onClose,
}: {
  command: Command | null;
  commands: Command[];
  own: OwnKeys;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={command !== null}
      onClose={onClose}
      title={command ? `Keys for ${command.title}` : ''}
      art="keys"
    >
      {command && <Recorder command={command} commands={commands} own={own} onClose={onClose} />}
    </Dialog>
  );
}

function Recorder({
  command,
  commands,
  own,
  onClose,
}: {
  command: Command;
  commands: Command[];
  own: OwnKeys;
  onClose: () => void;
}) {
  const pad = useRef<HTMLButtonElement>(null);
  const [held, setHeld] = useState('');
  const [keys, setKeys] = useState<string | null>(null);
  const [listening, setListening] = useState(true);
  const problem = keys ? whyNot(keys) : null;
  const taken = useMemo(
    () => (keys ? commands.filter((c) => c !== command && keysOf(c, own) === keys) : []),
    [keys, commands, command, own],
  );

  useEffect(() => {
    // Tells the app's own shortcuts to stay out of it while this is open.
    const dialog = pad.current?.closest<HTMLElement>('[role="dialog"]');
    if (dialog) dialog.dataset.modal = 'question';
    pad.current?.focus();
  }, []);

  const take = (freeOthers: boolean) => {
    if (!keys) return;
    const free = freeOthers ? Object.fromEntries(taken.map((c) => [c.id, null])) : {};
    save({ keys: { ...free, [command.id]: keys } });
    if (freeOthers) toast(`${say(taken)} has no keys now.`);
    onClose();
  };
  const shown = held || keys;
  return (
    <>
      <button
        ref={pad}
        type="button"
        className={css.pad}
        data-listening={listening}
        aria-label="Press the new keys"
        onFocus={() => setListening(true)}
        onBlur={() => {
          setListening(false);
          setHeld('');
        }}
        onKeyDown={(e) => {
          // Tab and Escape keep their meaning, so nobody gets stuck in here.
          const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
          if (plain && (e.key === 'Tab' || e.key === 'Escape')) return;
          if (plain && e.key === 'Enter' && keys && !problem) {
            e.preventDefault();
            take(false);
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          const pressed = heldKeys(e.nativeEvent);
          setHeld(pressed.complete ? '' : pressed.keys);
          if (pressed.complete) setKeys(pressed.keys);
          else setKeys(null);
        }}
        onKeyUp={() => setHeld('')}
      >
        {shown ? <Keys keys={shown} /> : <span>{listening ? 'Press the new keys' : 'Click here first'}</span>}
      </button>
      <p className={problem || taken.length > 0 ? css.padProblem : css.help} role="status">
        {problem ??
          (taken.length > 0
            ? `${say(taken)} already ${taken.length === 1 ? 'uses' : 'use'} these.`
            : keys
              ? 'Free to use.'
              : `Hold ${isMac ? 'Command, Control, Option' : 'Ctrl, Alt'} or Shift, then press a key.`)}
      </p>
      <div className={css.padActions}>
        <Button look="quiet" onClick={onClose}>
          Cancel
        </Button>
        {taken.length > 0 && !problem && <Button onClick={() => take(false)}>Use for both</Button>}
        <Button look="primary" disabled={!keys || Boolean(problem)} onClick={() => take(taken.length > 0)}>
          {taken.length > 0 && !problem ? 'Move them here' : 'Use these keys'}
        </Button>
      </div>
    </>
  );
}
