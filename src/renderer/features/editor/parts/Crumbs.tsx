import { ArrowLeft, Folder } from '@phosphor-icons/react';
import { DropdownMenu } from 'radix-ui';
import { Fragment, memo, type ReactNode, useEffect, useState } from 'react';
import {
  baseName,
  type FileEntry,
  folderOf,
  nameOfSymbol,
  type ProjectPath,
  type SymbolId,
} from '../../../../shared';
import { api } from '../../../api';
import { goTo } from '../../../workspace/store';
import { fileIcon } from '../../files/public';
import { reveal } from '../view/jump';
import { positionOf } from '../view/position';
import type { Session } from '../view/session';
import { type Placed, symbolsIn } from '../view/symbols';
import css from './Editor.module.css';
import { kindColor, kindName } from './kinds';

/** Folder, file and function: where the person is, and a way to everything beside it. */
export const Crumbs = memo(function Crumbs({ session, inside }: { session: Session; inside: SymbolId[] }) {
  const { path } = session;
  const folders = folderOf(path).split('/').filter(Boolean);
  const Icon = fileIcon(path);
  // A long way down, the middle folds into one: it leads to all of them.
  const deep = folders.length > 4;
  return (
    <nav className={css.crumbs} aria-label="Where this file is">
      {folders.map((name, index) => {
        const folder = folders.slice(0, index + 1).join('/');
        const folded = deep && index === 1;
        if (deep && index > 1 && index < folders.length - 1) return null;
        return (
          <Fragment key={folder}>
            <Crumb
              part="folder"
              label={folded ? '…' : name}
              about={folded ? `${folders.slice(1, -1).join(', ')}` : undefined}
            >
              <FolderList start={folder} here={path} />
            </Crumb>
            <Slash part="folder" />
          </Fragment>
        );
      })}
      <Crumb part="file" label={baseName(path)} icon={<Icon size={15} aria-hidden="true" />}>
        <Outline session={session} within={null} />
      </Crumb>
      {inside.map((id, index) => (
        <Fragment key={id}>
          <Slash part="function" />
          <Crumb part="function" label={nameOfSymbol(id).split('.').pop() ?? id}>
            <Outline session={session} within={inside[index - 1] ?? null} here={id} />
          </Crumb>
        </Fragment>
      ))}
    </nav>
  );
});
const Slash = ({ part }: { part: string }) => (
  <span className={css.slash} data-crumb={part} aria-hidden="true">
    /
  </span>
);
function Crumb({
  part,
  label,
  about,
  icon,
  children,
}: {
  part: 'folder' | 'file' | 'function';
  label: string;
  /** Said instead of a label that's no word. */
  about?: string;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className={css.crumb} data-crumb={part} aria-label={about} title={about}>
        {icon}
        <span>{label}</span>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className={css.list} align="start" sideOffset={5} collisionPadding={8}>
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function FolderList({ start, here }: { start: ProjectPath; here: ProjectPath }) {
  const [folder, setFolder] = useState(start);
  const [entries, setEntries] = useState<FileEntry[] | null>(null);
  useEffect(() => {
    let current = true;
    api.files.list(folder).then(
      (list) => current && setEntries(list),
      () => current && setEntries([]),
    );
    return () => {
      current = false;
    };
  }, [folder]);
  return (
    <>
      {folder !== start && (
        <DropdownMenu.Item
          className={css.listItem}
          onSelect={(e) => {
            e.preventDefault();
            setFolder(folderOf(folder));
          }}
        >
          <ArrowLeft size={15} aria-hidden="true" />
          <span>{baseName(folder)}</span>
        </DropdownMenu.Item>
      )}
      {entries?.length === 0 && <p className={css.listNote}>This folder is empty.</p>}
      {entries?.map((entry) => {
        const Icon = entry.kind === 'folder' ? Folder : fileIcon(entry.path);
        return (
          <DropdownMenu.Item
            key={entry.path}
            className={css.listItem}
            data-current={entry.path === here || here.startsWith(`${entry.path}/`)}
            onSelect={(e) => {
              if (entry.kind === 'folder') {
                e.preventDefault();
                setFolder(entry.path);
              } else goTo({ path: entry.path });
            }}
          >
            <Icon size={15} aria-hidden="true" />
            <span>{entry.name}</span>
          </DropdownMenu.Item>
        );
      })}
    </>
  );
}

function Outline({ session, within, here }: { session: Session; within: SymbolId | null; here?: SymbolId }) {
  const { view } = session;
  const all = view ? symbolsIn(view.state) : [];
  const list = all.filter((p) => (p.node.parentId ?? null) === within || (!within && isTop(p, all)));
  if (list.length === 0) return <p className={css.listNote}>There are no functions in this file.</p>;
  return list.map((p) => (
    <DropdownMenu.Item
      key={p.node.id}
      className={css.listItem}
      data-current={p.node.id === here}
      onSelect={() => {
        if (!view) return;
        const { doc } = view.state;
        // After the menu has given the keyboard back.
        setTimeout(() =>
          reveal(view, { start: positionOf(doc, p.nameFrom), end: positionOf(doc, p.nameTo) }, true),
        );
      }}
    >
      <i
        className={css.kind}
        style={{ '--kind': kindColor[p.node.kind] } as React.CSSProperties}
        aria-hidden="true"
      />
      <span>{p.node.name}</span>
      <small>{kindName[p.node.kind]}</small>
    </DropdownMenu.Item>
  ));
}
const isTop = (p: Placed, all: Placed[]) => !all.some((o) => o.node.id === p.node.parentId);
