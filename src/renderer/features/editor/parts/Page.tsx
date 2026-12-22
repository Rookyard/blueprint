/** Markdown the way it's meant to be read. */
import { type ReactNode, useEffect, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { folderOf, joinPath, type ProjectPath } from '../../../../shared';
import { api } from '../../../api';
import { toastError } from '../../../ui';
import { goTo } from '../../../workspace/store';
import type { Buffer } from '../buffers';
import { Pieces } from '../code/Row';
import { useTokens } from '../code/tokens';
import css from './Editor.module.css';

function useLiveText(buffer: Buffer): string {
  const [text, setText] = useState(buffer.text);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = buffer.onChange(() => {
      clearTimeout(timer);
      timer = setTimeout(() => setText(buffer.text), 120);
    });
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [buffer]);
  return text;
}
/** Links to other files open here. Web addresses open in the person's own browser. */
function follow(from: ProjectPath, address: string) {
  if (/^https:\/\//i.test(address)) void api.app.openExternal(address).catch(toastError);
  else if (!/^[a-z]+:/i.test(address) && !address.startsWith('#')) {
    try {
      goTo({ path: joinPath(folderOf(from), decodeURI(address.split('#')[0] ?? '')) });
    } catch (error) {
      toastError(error);
    }
  }
}
export default function Page({ path, buffer }: { path: ProjectPath; buffer: Buffer }) {
  const text = useLiveText(buffer);
  return (
    <div className={`${css.page} selectable`}>
      <div>
        <Markdown
          remarkPlugins={[remarkGfm]}
          components={{
            a: ({ href = '', children }) => (
              <a
                href={href}
                onClick={(e) => {
                  e.preventDefault();
                  follow(path, href);
                }}
              >
                {children}
              </a>
            ),
            // Pictures from the web would tell someone else that the file was opened.
            img: ({ alt }) => <em>{alt ? `Picture: ${alt}` : 'Picture'}</em>,
            pre: ({ children }) => <>{children}</>,
            code: ({ className, children }) => {
              const language = /language-(\w+)/.exec(className ?? '')?.[1];
              const inside = String(children ?? '');
              if (!language && !inside.includes('\n')) return <code>{children}</code>;
              return <Block language={language ?? ''} text={inside.replace(/\n$/, '')} />;
            },
          }}
        >
          {text}
        </Markdown>
      </div>
    </div>
  );
}
const EXTENSION: Record<string, string> = {
  typescript: 'ts',
  javascript: 'js',
  python: 'py',
  bash: 'sh',
  shell: 'sh',
  powershell: 'ps1',
  markdown: 'md',
  yaml: 'yml',
};
function Block({ language, text }: { language: string; text: string }): ReactNode {
  const path = `block.${EXTENSION[language] ?? language}`;
  const lines = useTokens(path, text);
  return (
    <pre>
      <code>
        {lines.map((line, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: lines of one block never move
          <span key={index}>
            {index > 0 && '\n'}
            <Pieces line={line} />
          </span>
        ))}
      </code>
    </pre>
  );
}
