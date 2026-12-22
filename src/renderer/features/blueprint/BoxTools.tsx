/** Small buttons under the box that's picked. They keep their size at any zoom. */
import {
  ArrowsOutLineVertical,
  ChatCircleDots,
  Code,
  CrosshairSimple,
  NotePencil,
  SidebarSimple,
} from '@phosphor-icons/react';
import { useSymbol } from '../../state/graph';
import { cx, IconButton } from '../../ui';
import { goTo } from '../../workspace/store';
import { draftMessage } from '../chat/public';
import { writeNote } from '../notes/public';
import { takeApart, worthTakingApart } from '../parts/public';
import css from './BoxTools.module.css';

interface Props {
  id: string;
  /** It's already the middle of the picture. */
  focused: boolean;
  onFocusOn: (id: string) => void;
  onPeek: (id: string) => void;
}
export function BoxTools({ id, focused, onFocusOn, onPeek }: Props) {
  const symbol = id.includes('#');
  const box = useSymbol(id);
  return (
    <div className={cx(css.tools, 'nopan')} role="toolbar" aria-label="Do something with this box">
      <IconButton
        icon={Code}
        label="Go to the code"
        keys="Enter"
        onClick={() => goTo(symbol ? { symbolId: id } : { path: id })}
      />
      <IconButton
        icon={SidebarSimple}
        label="Show the code beside this"
        keys="Space"
        onClick={() => onPeek(id)}
      />
      {!focused && (
        <IconButton icon={CrosshairSimple} label="Focus on this" keys="F" onClick={() => onFocusOn(id)} />
      )}
      {box && worthTakingApart(box) && (
        <IconButton icon={ArrowsOutLineVertical} label="Take it apart" onClick={() => takeApart(id)} />
      )}
      <IconButton
        icon={NotePencil}
        label="Write a note"
        onClick={() => writeNote(symbol ? { symbolId: id } : { path: id })}
      />
      <IconButton
        icon={ChatCircleDots}
        label="Ask an agent about this"
        onClick={() =>
          draftMessage({ attach: [symbol ? { kind: 'symbol', symbolId: id } : { kind: 'file', path: id }] })
        }
      />
    </div>
  );
}
