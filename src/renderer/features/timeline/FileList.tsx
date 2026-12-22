/** The files of a change, and the functions touched in the one being looked at. */
import { useState } from 'react';
import type { FileEdit, TouchedSymbol } from '../../../shared';
import { baseName, folderOf } from '../../../shared';
import { Button } from '../../ui';
import { fileIcon } from '../files/public';
import { About } from '../notes/public';
import css from './Detail.module.css';
import { lookAt } from './store';

const CHANGE_WORDS = { added: 'new', changed: '', removed: 'gone', moved: 'moved' } as const;
export function FileList({
  files: changed,
  picked,
  symbolId,
}: {
  files: FileEdit[];
  picked: string;
  symbolId: string | null;
}) {
  // Hundreds of files can change at once. The first ones are enough until someone wants the rest.
  const [all, setAll] = useState(false);
  const files = all ? changed : changed.slice(0, 200);
  return (
    <nav className={css.files} aria-label="Files that changed">
      <ul>
        {files.map((file) => {
          const Glyph = fileIcon(file.path);
          const isPicked = file.path === picked;
          return (
            <li key={file.path}>
              <About target={{ path: file.path }} side="right">
                <button
                  type="button"
                  className={css.file}
                  aria-current={isPicked}
                  title={file.from ? `${file.from} moved to ${file.path}` : file.path}
                  onClick={() => lookAt(file.path)}
                >
                  <Glyph size={15} aria-hidden="true" />
                  <span className={css.name} data-change={file.change}>
                    {baseName(file.path)}
                    <small>{folderOf(file.path)}</small>
                  </span>
                  {CHANGE_WORDS[file.change] && (
                    <span className={css.word} data-change={file.change}>
                      {CHANGE_WORDS[file.change]}
                    </span>
                  )}
                  <Counts file={file} />
                </button>
              </About>
              {isPicked && file.symbols.length > 0 && (
                <ul className={css.symbols}>
                  {file.symbols.map((symbol) => (
                    <SymbolRow
                      key={symbol.id}
                      symbol={symbol}
                      path={file.path}
                      picked={symbol.id === symbolId}
                    />
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      {files.length < changed.length && (
        <Button look="quiet" onClick={() => setAll(true)}>
          {`Show ${changed.length - files.length} more files`}
        </Button>
      )}
    </nav>
  );
}
function Counts({ file }: { file: FileEdit }) {
  if (file.notKept) return <span className={css.counts}>big</span>;
  if (file.plus === 0 && file.minus === 0) return null;
  return (
    <span className={css.counts}>
      {file.plus > 0 && <ins>+{file.plus}</ins>}
      {file.minus > 0 && <del>−{file.minus}</del>}
    </span>
  );
}
function SymbolRow({ symbol, path, picked }: { symbol: TouchedSymbol; path: string; picked: boolean }) {
  return (
    <li>
      <About target={{ symbolId: symbol.id }}>
        <button
          type="button"
          className={css.symbol}
          aria-pressed={picked}
          onClick={() => lookAt(path, picked ? null : symbol.id)}
        >
          <span className={css.symbolMark} data-change={symbol.change} aria-hidden="true" />
          <span className="code">{symbol.name}</span>
          {symbol.change !== 'changed' && <small>{symbol.change === 'added' ? 'new' : 'gone'}</small>}
        </button>
      </About>
    </li>
  );
}
