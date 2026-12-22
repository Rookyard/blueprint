/**
 * Markdown from a person or an agent. Raw HTML is never run, pictures are never fetched, and links
 * open in the person's own browser after one more check in the desktop part.
 */
import { memo } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { ProjectGraph, ProjectPath, SymbolId, SymbolNode } from '../../../../shared';
import { api } from '../../../api';
import { realPlace, wordsOf } from '../../../app/links';
import { useGraph } from '../../../state/graph';
import { toastError } from '../../../ui';
import { goTo } from '../../../workspace/store';
import { About } from '../hover/About';
import css from './Markdown.module.css';

const plugins = [remarkGfm];

/** Every name in the blueprint, sorted out once for each version of it. */
const byName = new WeakMap<ProjectGraph['symbols'], Map<string, SymbolNode[]>>();
function named(graph: ProjectGraph, name: string): SymbolNode[] {
  let index = byName.get(graph.symbols);
  if (!index) {
    index = new Map();
    for (const symbol of Object.values(graph.symbols)) {
      const there = index.get(symbol.name);
      if (there) there.push(symbol);
      else index.set(symbol.name, [symbol]);
    }
    byName.set(graph.symbols, index);
  }
  return index.get(name) ?? [];
}

/** `steepSeconds` written in a note leads to that function, when there's no doubt which one. */
export function findByName(graph: ProjectGraph, text: string, near?: ProjectPath): SymbolId | null {
  const name = text.replace(/\(.*\)$/s, '').trim();
  if (!/^[\w$.]{2,80}$/.test(name)) return null;
  if (near && graph.symbols[`${near}#${name}`]) return `${near}#${name}`;
  const last = name.split('.').at(-1) ?? name;
  const found = named(graph, last).filter((s) => name === last || s.id.endsWith(`#${name}`));
  const here = found.filter((s) => s.path === near);
  if (here.length === 1) return here[0]?.id ?? null;
  return found.length === 1 ? (found[0]?.id ?? null) : null;
}

function CodeWord({ text, near }: { text: string; near?: ProjectPath }) {
  const id = useGraph((s) => findByName(s.graph, text, near));
  if (!id) return <code className={css.code}>{text}</code>;
  return (
    <About target={{ symbolId: id }} side="bottom">
      <button type="button" className={css.codeLink} onClick={() => goTo({ symbolId: id })}>
        <code>{text}</code>
      </button>
    </About>
  );
}

const beside = (href: string, children: unknown) => {
  const place = realPlace(href, wordsOf(children));
  return place && ` (${place})`;
};

export const Markdown = memo(function Markdown({ text, near }: { text: string; near?: ProjectPath }) {
  const components: Components = {
    a: ({ href, children }) =>
      href && /^https?:\/\//i.test(href) ? (
        <a
          href={href}
          title={href}
          onClick={(e) => {
            e.preventDefault();
            api.app.openExternal(href.replace(/^http:/i, 'https:')).catch(toastError);
          }}
          onAuxClick={(e) => e.preventDefault()}
        >
          {children}
          {beside(href, children)}
        </a>
      ) : (
        <span>{children}</span>
      ),
    img: ({ alt }) => (alt ? <em>{alt}</em> : null),
    h1: 'h4',
    h2: 'h4',
    h3: 'h4',
    h4: 'h4',
    h5: 'h4',
    h6: 'h4',
    pre: ({ children }) => <pre className={css.block}>{children}</pre>,
    code: ({ className, children }) =>
      className || String(children).includes('\n') ? (
        <code>{children}</code>
      ) : (
        <CodeWord text={String(children)} near={near} />
      ),
  };
  return (
    <div className={css.markdown}>
      <ReactMarkdown remarkPlugins={plugins} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
