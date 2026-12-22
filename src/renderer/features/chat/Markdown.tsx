import { ArrowSquareOut, Check, Copy } from '@phosphor-icons/react';
import {
  type ComponentPropsWithoutRef,
  memo,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import Markdown, { type Components, defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { ProjectGraph, SymbolId } from '../../../shared';
import { baseName } from '../../../shared';
import { api } from '../../api';
import { realPlace, wordsOf } from '../../app/links';
import { useGraph } from '../../state/graph';
import { useProject } from '../../state/project';
import { IconButton, toastError } from '../../ui';
import { useFileList } from '../../workspace/file-list';
import { goTo } from '../../workspace/store';
import { About } from '../notes/public';
import { finishBlock, readFence, splitBlocks } from './blocks';
import { colorCode } from './highlight';
import css from './Markdown.module.css';
import { markPlaces, type Place, readPlace } from './places';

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
    <Markdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[markPlaces]}
      components={components}
      urlTransform={address}
    >
      {text}
    </Markdown>
  );
});
/** "C:/Work/tea/src/App.tsx" is a file, not a kind of web address. */
const address = (url: string) => (/^(?:[a-z]:[\\/]|file:)/i.test(url) ? url : defaultUrlTransform(url));

const components: Components = {
  a: ({ href, children }) => <Link href={href}>{children}</Link>,
  pre: ({ children }) => <>{children}</>,
  code: Code,
  // Only `markPlaces` makes these.
  span: ({ children }) => <Mentioned text={wordsOf(children)} />,
  h1: ({ children }) => <h3>{children}</h3>,
  h2: ({ children }) => <h3>{children}</h3>,
  h3: ({ children }) => <h4>{children}</h4>,
  // Pictures would be fetched from wherever the message says. Show where they are instead.
  img: ({ src, alt }) => <Link href={typeof src === 'string' ? src : undefined}>{alt || 'Picture'}</Link>,
  table: ({ children }) => (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for forms
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a wide one scrolls, so the keyboard needs a way in
    <div className={css.table} role="group" aria-label="Table" tabIndex={0}>
      <table>{children}</table>
    </div>
  ),
  td: ({ children, style }) => (
    <td style={style} data-long={wordsOf(children).length > 24 || undefined}>
      {children}
    </td>
  ),
};

/** The place some words mean, once it's in the project. */
function usePlace(text: string | undefined): Place | null {
  const files = useFileList((s) => s.paths);
  const root = useProject((s) => s.current?.root);
  return useMemo(() => (text ? readPlace(text, files, root) : null), [text, files, root]);
}
const targetOf = ({ path, line, end }: Place) => {
  const range = line && { start: { line, column: 0 }, end: { line: end ?? line, column: 0 } };
  return range ? { path, range, saved: true } : { path };
};
/** Leads to code. It's a link and not a button, so that long ones break across lines like words do. */
function To({
  target,
  className,
  children,
}: {
  target: Extract<Parameters<typeof goTo>[0], { path: string } | { symbolId: string }>;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <About target={target}>
      <a
        href={`#${'path' in target ? target.path : target.symbolId}`}
        className={className}
        draggable={false}
        onClick={(e) => {
          e.preventDefault();
          goTo(target, { preview: true });
        }}
      >
        {children}
      </a>
    </About>
  );
}
function Mentioned({ text }: { text: string }) {
  const place = usePlace(text);
  return place ? <To target={targetOf(place)}>{text}</To> : text;
}

function Link({ href, children }: { href?: string; children?: ReactNode }) {
  const place = usePlace(useMemo(() => plainAddress(href), [href]));
  if (place) return <To target={targetOf(place)}>{children}</To>;
  if (!href || !/^https?:\/\//.test(href)) return <span>{children}</span>;
  const elsewhere = realPlace(href, wordsOf(children));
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
      {elsewhere && ` (${elsewhere})`}
    </a>
  );
}
/** "my%20file.ts" as the file is called. */
function plainAddress(href: string | undefined): string | undefined {
  try {
    return href && decodeURIComponent(href);
  } catch {
    return href;
  }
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
  const symbols = useGraph((s) => s.graph.symbols);
  const place = usePlace(/[./]/.test(text) ? text : undefined);
  // `start`, `start()`, `start(seconds)` and `<Start size="s" />` are all the same function.
  const name = /^<([\w.]+)[^<>]*>$/.exec(text)?.[1] ?? text.replace(/\([^()]*\)$/, '');
  const symbolId = place ? null : symbolNamed(symbols, name);
  if (!symbolId && !place) return <code>{text}</code>;
  return (
    <To target={place ? targetOf(place) : { symbolId: symbolId ?? '' }} className={css.name}>
      <code>{text}</code>
    </To>
  );
}

export function CodeBlock({
  code,
  info = '',
  label,
  fromEnd,
}: {
  code: string;
  info?: string;
  label?: string;
  /** Starts at the last line when it's too long to show whole. */
  fromEnd?: boolean;
}) {
  const { language, path, line } = readFence(info);
  const place = usePlace(path);
  const pieces = useMemo(() => colorCode(code, language), [code, language]);
  const box = useRef<HTMLPreElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: more of it has a new end
  useLayoutEffect(() => {
    if (fromEnd && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [fromEnd, code]);
  return (
    <figure className={css.block}>
      <figcaption>
        <span>{label ?? (path ? baseName(path) : language || 'text')}</span>
        {place && (
          <IconButton
            icon={ArrowSquareOut}
            size="s"
            label="Open the file"
            onClick={() => goTo(targetOf({ ...place, line: line ?? place.line }), { preview: true })}
          />
        )}
        <CopyButton text={code} />
      </figcaption>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: long lines scroll, so the keyboard needs a way in */}
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset is for forms */}
      <pre ref={box} className="selectable" tabIndex={0} role="group" aria-label="Code">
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
