import { ArrowSquareOut, Check, Copy } from '@phosphor-icons/react';
import { type ComponentPropsWithoutRef, memo, type ReactNode, useEffect, useMemo, useState } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { ProjectGraph, SymbolId } from '../../../shared';
import { baseName } from '../../../shared';
import { api } from '../../api';
import { realPlace, wordsOf } from '../../app/links';
import { useGraph } from '../../state/graph';
import { IconButton, toastError } from '../../ui';
import { goTo } from '../../workspace/store';
import { About } from '../notes/public';
import { finishBlock, readFence, splitBlocks } from './blocks';
import { colorCode } from './highlight';
import css from './Markdown.module.css';

/** Words from an agent. `live` while it's still writing. */
export const AgentText = memo(function AgentText({ text, live }: { text: string; live?: boolean }) {
  const blocks = useMemo(() => {
    const all = splitBlocks(text);
    const last = all.at(-1);
    return live && last !== undefined ? [...all.slice(0, -1), finishBlock(last)] : all;
  }, [text, live]);
  return (
    <div className={`${css.text} voice selectable`}>
      {blocks.map((block, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: pieces are only ever added at the end
        <Block key={index} text={block} />
      ))}
    </div>
  );
});

const Block = memo(function Block({ text }: { text: string }) {
  return (
    <Markdown remarkPlugins={[remarkGfm]} components={components}>
      {text}
    </Markdown>
  );
});

const components: Components = {
  a: ({ href, children }) => <Link href={href}>{children}</Link>,
  pre: ({ children }) => <>{children}</>,
  code: Code,
  h1: ({ children }) => <h3>{children}</h3>,
  h2: ({ children }) => <h3>{children}</h3>,
  h3: ({ children }) => <h4>{children}</h4>,
  // Pictures would be fetched from wherever the message says. Show where they are instead.
  img: ({ src, alt }) => <Link href={typeof src === 'string' ? src : undefined}>{alt || 'Picture'}</Link>,
  table: ({ children }) => (
    <div className={css.table}>
      <table>{children}</table>
    </div>
  ),
};

function Link({ href, children }: { href?: string; children?: ReactNode }) {
  const files = useGraph((s) => s.graph.files);
  const path = href?.replace(/^\.\//, '').replace(/#.*$/, '');
  if (path && files[path]) {
    return (
      <button type="button" className={css.link} onClick={() => goTo({ path }, { preview: true })}>
        {children}
      </button>
    );
  }
  if (!href || !/^https?:\/\//.test(href)) return <span>{children}</span>;
  const place = realPlace(href, wordsOf(children));
  return (
    <a
      href={href}
      title={href}
      onClick={(e) => {
        e.preventDefault();
        void api.app.openExternal(href).catch(toastError);
      }}
    >
      {children}
      {place && ` (${place})`}
    </a>
  );
}

const names = new WeakMap<ProjectGraph['symbols'], Map<string, SymbolId | null>>();
/** The one function with this name, or nothing when there are several. */
function symbolNamed(symbols: ProjectGraph['symbols'], name: string): SymbolId | null {
  let known = names.get(symbols);
  if (!known) {
    known = new Map();
    for (const s of Object.values(symbols)) {
      if (s.kind !== 'file') known.set(s.name, known.has(s.name) ? null : s.id);
    }
    names.set(symbols, known);
  }
  return known.get(name) ?? null;
}

function Code({ className, children, node }: ComponentPropsWithoutRef<'code'> & { node?: unknown }) {
  const text = String(children ?? '');
  const info = /language-(\S+)/.exec(className ?? '')?.[1];
  const meta = (node as { data?: { meta?: string } } | undefined)?.data?.meta ?? '';
  if (info || text.includes('\n')) {
    return <CodeBlock code={text.replace(/\n$/, '')} info={`${info ?? ''} ${meta}`} />;
  }
  return <InlineCode text={text} />;
}

/** A name in the text that is something in the project leads there. */
function InlineCode({ text }: { text: string }) {
  const graph = useGraph((s) => s.graph);
  const name = text.replace(/\(\)$/, '');
  const symbolId = symbolNamed(graph.symbols, name);
  const file = graph.files[text] ? text : null;
  if (!symbolId && !file) return <code>{text}</code>;
  const target = symbolId ? { symbolId } : { path: text };
  return (
    <About target={target}>
      <button type="button" className={css.name} onClick={() => goTo(target, { preview: true })}>
        <code>{text}</code>
      </button>
    </About>
  );
}

export function CodeBlock({ code, info = '', label }: { code: string; info?: string; label?: string }) {
  const { language, path, line } = readFence(info);
  const exists = useGraph((s) => Boolean(path && s.graph.files[path]));
  const pieces = useMemo(() => colorCode(code, language), [code, language]);
  const open = () => {
    if (!path) return;
    const start = { line: line ?? 1, column: 0 };
    goTo({ path, range: line ? { start, end: start } : undefined }, { preview: true });
  };
  return (
    <figure className={css.block}>
      <figcaption>
        <span>{label ?? (path ? baseName(path) : language || 'text')}</span>
        {exists && <IconButton icon={ArrowSquareOut} size="s" label="Open the file" onClick={open} />}
        <CopyButton text={code} />
      </figcaption>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: long lines scroll, so the keyboard needs a way in */}
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset is for forms */}
      <pre className="selectable" tabIndex={0} role="group" aria-label="Code">
        <code>
          {pieces.map((piece, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one text, in order
            <span key={index} data-kind={piece.kind || undefined}>
              {piece.text}
            </span>
          ))}
        </code>
      </pre>
    </figure>
  );
}
export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1400);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <IconButton
      icon={copied ? Check : Copy}
      size="s"
      label={copied ? 'Copied' : label}
      onClick={() => {
        navigator.clipboard
          .writeText(text)
          .then(() => setCopied(true))
          .catch(toastError);
      }}
    />
  );
}
