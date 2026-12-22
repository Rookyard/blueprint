/**
 * One set of class names for code, used by the editor and by every small piece of code in the app.
 * The colors are CSS variables in code.css, so changing the theme never rebuilds anything.
 */
import { tags as t, tagHighlighter } from '@lezer/highlight';
import './code.css';

export const codeHighlighter = tagHighlighter([
  { tag: [t.keyword, t.self, t.null, t.bool, t.modifier], class: 'c-keyword' },
  { tag: [t.string, t.special(t.string), t.regexp, t.character, t.attributeValue], class: 'c-string' },
  { tag: [t.number, t.unit, t.color, t.atom, t.escape], class: 'c-number' },
  { tag: [t.comment, t.docComment, t.meta], class: 'c-comment' },
  {
    tag: [
      t.function(t.variableName),
      t.function(t.propertyName),
      t.function(t.definition(t.variableName)),
      t.function(t.definition(t.propertyName)),
      t.macroName,
      t.labelName,
    ],
    class: 'c-function',
  },
  { tag: [t.typeName, t.className, t.namespace], class: 'c-type' },
  { tag: [t.propertyName, t.attributeName], class: 'c-property' },
  { tag: [t.operator, t.punctuation, t.separator, t.bracket, t.derefOperator], class: 'c-operator' },
  { tag: [t.tagName, t.angleBracket], class: 'c-tag' },
  { tag: t.heading, class: 'c-heading' },
  { tag: t.strong, class: 'c-strong' },
  { tag: t.emphasis, class: 'c-emphasis' },
  { tag: t.strikethrough, class: 'c-strike' },
  { tag: [t.link, t.url], class: 'c-link' },
  { tag: t.monospace, class: 'c-string' },
  { tag: t.processingInstruction, class: 'c-operator' },
  { tag: t.inserted, class: 'c-inserted' },
  { tag: t.deleted, class: 'c-deleted' },
  { tag: t.invalid, class: 'c-invalid' },
]);
