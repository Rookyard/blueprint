/** The code of a box, beside the picture and ready to edit, with everything it connects to. */
import { CrosshairSimple, X } from '@phosphor-icons/react';
import type { CSSProperties } from 'react';
import { Button, cx, IconButton, Plain, Splitter, useKeptSize } from '../../ui';
import { goTo } from '../../workspace/store';
import { CodeBox } from '../editor/public';
import { About } from '../notes/public';
import { takeApart, worthTakingApart } from '../parts/public';
import css from './Drawer.module.css';
import { kindIcon } from './kindIcon';
import type { Atlas, Link } from './model/atlas';
import { count, type SceneWire, shortPath } from './model/scene';
import { kindWord, sayLink } from './model/words';
import { kindColor } from './sheet';

const CODE_WIDTH = 400;

export type DrawerContent = { kind: 'box'; id: string } | { kind: 'wire'; wire: SceneWire };
interface Props {
  content: DrawerContent;
  atlas: Atlas;
  onClose: () => void;
  onPick: (id: string) => void;
  onFocusOn: (id: string) => void;
}
export function Drawer({ content, atlas, onClose, onPick, onFocusOn }: Props) {
  const [width, setWidth] = useKeptSize('blueprint.code', CODE_WIDTH);
  return (
    <>
      <div className={css.edge}>
        <Splitter
          axis="x"
          label="Width of the code beside the picture"
          size={width}
          min={260}
          max={760}
          grows="backward"
          usual={CODE_WIDTH}
          onResize={setWidth}
        />
      </div>
      <aside
        className={css.drawer}
        style={{ '--width': `${width}px` } as CSSProperties}
        aria-label={content.kind === 'box' ? 'Code of this box' : 'Connections in this wire'}
        onKeyDown={(e) => {
          // Escape inside the code belongs to the editor first.
          if (e.key !== 'Escape' || e.defaultPrevented) return;
          e.stopPropagation();
          onClose();
        }}
      >
        {content.kind === 'box' ? (
          <BoxDetails id={content.id} atlas={atlas} onClose={onClose} onPick={onPick} onFocusOn={onFocusOn} />
        ) : (
          <WireDetails wire={content.wire} atlas={atlas} onClose={onClose} />
        )}
      </aside>
    </>
  );
}

function BoxDetails({ id, atlas, onClose, onPick, onFocusOn }: Omit<Props, 'content'> & { id: string }) {
  const box = atlas.box(id);
  if (!box) {
    return (
      <header className={css.head}>
        <strong>This box is gone</strong>
        <IconButton icon={X} size="s" label="Close" onClick={onClose} />
      </header>
    );
  }
  const Glyph = kindIcon(box.kind);
  const users = atlas.usersOf(id);
  const uses = atlas.usedIn(id);
  const symbol = id.includes('#');
  const known = atlas.graph.symbols[id];
  return (
    <>
      <header className={css.head} style={{ '--kind': kindColor(box.kind) } as CSSProperties}>
        <Glyph size={16} aria-hidden="true" />
        <strong className="code">{box.name}</strong>
        <span>{kindWord(box.kind, box.name)}</span>
        <IconButton icon={CrosshairSimple} size="s" label="Focus on this" onClick={() => onFocusOn(id)} />
        <IconButton icon={X} size="s" label="Close" onClick={onClose} />
      </header>
      {box.doc && (
        <p className={css.doc}>
          <Plain text={box.doc} />
        </p>
      )}
      <div className={css.code}>
        <CodeBox key={id} path={box.path} range={symbol ? box.range : undefined} editable />
      </div>
      <div className={css.actions}>
        <Button onClick={() => goTo(symbol ? { symbolId: id } : { path: id })}>Go to the code</Button>
        {known && worthTakingApart(known) && (
          <Button look="quiet" onClick={() => takeApart(id)}>
            Take it apart
          </Button>
        )}
        <span>
          {shortPath(box.path)}
          {symbol && `, line ${box.range.start.line}`}
        </span>
      </div>
      <div className={css.lists}>
        <Connections
          title={`Used by ${users.length}`}
          links={users}
          side="from"
          atlas={atlas}
          onPick={onPick}
        />
        <Connections title={`Uses ${uses.length}`} links={uses} side="to" atlas={atlas} onPick={onPick} />
      </div>
    </>
  );
}
function Connections({
  title,
  links,
  side,
  atlas,
  onPick,
}: {
  title: string;
  links: Link[];
  side: 'from' | 'to';
  atlas: Atlas;
  onPick: (id: string) => void;
}) {
  return (
    <section>
      <h3>{title}</h3>
      <ul>
        {links.map((link) => {
          const other = atlas.box(link[side]);
          if (!other) return null;
          const Glyph = kindIcon(other.kind);
          return (
            <li key={link.id}>
              <About target={{ symbolId: other.id }} side="left">
                <button
                  type="button"
                  aria-label={sayLink(link, atlas)}
                  style={{ '--kind': kindColor(other.kind) } as CSSProperties}
                  onClick={() => onPick(other.id)}
                >
                  <Glyph size={13} aria-hidden="true" />
                  <span className={cx('code', css.name)}>{other.name}</span>
                  <small>{shortPath(other.path)}</small>
                </button>
              </About>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function WireDetails({ wire, atlas, onClose }: { wire: SceneWire; atlas: Atlas; onClose: () => void }) {
  return (
    <>
      <header className={css.head}>
        <strong>{count(wire.links.length, 'connection')}</strong>
        <IconButton icon={X} size="s" label="Close" onClick={onClose} />
      </header>
      <ul className={css.places}>
        {wire.links.map((link) => {
          const from = atlas.box(link.from);
          const range = link.sites[0]?.range;
          if (!from || !range) return null;
          return (
            <li key={link.id}>
              <About target={{ symbolId: from.id }} side="left">
                <button type="button" onClick={() => goTo({ path: from.path, range, saved: true })}>
                  {sayLink(link, atlas)}
                  <small>{shortPath(from.path)}</small>
                </button>
              </About>
            </li>
          );
        })}
      </ul>
    </>
  );
}
