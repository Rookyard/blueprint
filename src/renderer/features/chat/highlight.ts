/** Colors for short pieces of code in a message, without a whole editor around them. */
import { cssLanguage } from '@codemirror/lang-css';
import { htmlLanguage } from '@codemirror/lang-html';
import {
  javascriptLanguage,
  jsxLanguage,
  tsxLanguage,
  typescriptLanguage,
} from '@codemirror/lang-javascript';
import { jsonLanguage } from '@codemirror/lang-json';
import { pythonLanguage } from '@codemirror/lang-python';
import type { Language } from '@codemirror/language';
import { highlightCode, tags as t, tagHighlighter } from '@lezer/highlight';

const languages: Record<string, Language> = {
  js: javascriptLanguage,
  mjs: javascriptLanguage,
  javascript: javascriptLanguage,
  jsx: jsxLanguage,
  ts: typescriptLanguage,
  typescript: typescriptLanguage,
  tsx: tsxLanguage,
  css: cssLanguage,
  html: htmlLanguage,
  json: jsonLanguage,
  py: pythonLanguage,
  python: pythonLanguage,
};
const colors = tagHighlighter([
  { tag: [t.keyword, t.modifier, t.controlKeyword, t.moduleKeyword, t.operatorKeyword], class: 'keyword' },
  { tag: [t.string, t.special(t.string), t.regexp], class: 'string' },
  { tag: [t.number, t.bool, t.null, t.atom], class: 'number' },
  { tag: t.comment, class: 'comment' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], class: 'function' },
  { tag: [t.typeName, t.className], class: 'type' },
  { tag: [t.propertyName, t.attributeName], class: 'property' },
  { tag: [t.operator, t.punctuation, t.bracket], class: 'operator' },
  { tag: t.tagName, class: 'tag' },
]);
const LIMIT = 20_000;

export interface Piece {
  text: string;
  kind: string;
}
export function colorCode(code: string, language: string): Piece[] {
  if (language === 'diff' || language === 'patch') {
    return code.split(/(?<=\n)/).map((text) => ({
      text,
      kind: /^\+(?!\+\+ )/.test(text) ? 'added' : /^-(?!-- )/.test(text) ? 'removed' : '',
    }));
  }
  const known = languages[language];
  if (!known || code.length > LIMIT) return [{ text: code, kind: '' }];
  const pieces: Piece[] = [];
  highlightCode(
    code,
    known.parser.parse(code),
    colors,
    (text, classes) => pieces.push({ text, kind: classes.split(' ')[0] ?? '' }),
    () => pieces.push({ text: '\n', kind: '' }),
  );
  return pieces;
}
