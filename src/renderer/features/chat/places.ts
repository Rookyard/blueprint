/** Finds the files that words in a message mean: "src/cart.ts:12", "src\\cart.ts#L12", or just "cart.ts". */
import type { ProjectPath } from '../../../shared';
import { baseName } from '../../../shared';

export interface Place {
  path: ProjectPath;
  line?: number;
  /** The last line, when it's more than one. */
  end?: number;
}

const whole = /^(.*?)(?::(\d+)(?:-(\d+)|(?::\d+)+)?|#L(\d+)(?:C\d+)?(?:-L?(\d+)(?:C\d+)?)?)?$/;

/** The place that all of `text` is, or null when the project has no such file. */
export function readPlace(text: string, files: ProjectPath[], root?: string | null): Place | null {
  const parts = whole.exec(text.trim());
  if (!parts?.[1]) return null;
  const path = fileCalled(parts[1], files, root);
  if (!path) return null;
  const line = Number(parts[2] ?? parts[4]) || undefined;
  const end = Number(parts[3] ?? parts[5]) || undefined;
  return { path, line, end: line && end && end > line ? end : undefined };
}

const known = new WeakMap<ProjectPath[], Map<string, ProjectPath | null>>();
function fileCalled(written: string, files: ProjectPath[], root?: string | null): ProjectPath | null {
  let names = known.get(files);
  if (!names) {
    names = new Map();
    // A name alone is enough when only one file has it. Whole paths come after, so they win.
    for (const path of files) names.set(baseName(path), names.has(baseName(path)) ? null : path);
    for (const path of files) names.set(path, path);
    known.set(files, names);
  }
  let path = written.replace(/^file:\/{2,3}(?=[a-z]:)|^file:\/\//i, '').replace(/\\/g, '/');
  const base = root ? `${root.replace(/\\/g, '/').replace(/\/+$/, '')}/` : null;
  if (base && path.toLowerCase().startsWith(base.toLowerCase())) path = path.slice(base.length);
  path = path.replace(/^(\.\/)+/, '');
  return names.get(path) ?? null;
}

// Something with a file ending, then maybe `:12`, `:12:5`, `:12-20` or `#L12`.
const shape =
  /(?<![\w@/\\.:-])(?:[a-z]:)?[\w.@~+\-\\/[\]]*[\w\]]\.[a-z]\w{0,9}(?::\d+(?:-\d+|:\d+)?|#L\d+(?:-L?\d+)?)?(?![\w/\\])/gi;

/** Cuts a sentence into plain words and what looks like a file. Whether it is one, `readPlace` knows. */
export function wordsAndPlaces(text: string): Array<{ text: string; place: boolean }> {
  // Longer than any sentence: something that was pasted.
  if (text.length > 4000 || !text.includes('.')) return [{ text, place: false }];
  const pieces: Array<{ text: string; place: boolean }> = [];
  let from = 0;
  for (const match of text.matchAll(shape)) {
    if (match.index > from) pieces.push({ text: text.slice(from, match.index), place: false });
    pieces.push({ text: match[0], place: true });
    from = match.index + match[0].length;
  }
  if (from < text.length) pieces.push({ text: text.slice(from), place: false });
  return pieces;
}

interface HtmlNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HtmlNode[];
}
/** For the Markdown reader: puts what looks like a file in the text into a `span` of its own. */
export function markPlaces() {
  const visit = (node: HtmlNode) => {
    if (!node.children || ['a', 'code', 'pre'].includes(node.tagName ?? '')) return;
    node.children = node.children.flatMap((child) => {
      if (child.type !== 'text' || !child.value) {
        visit(child);
        return [child];
      }
      const pieces = wordsAndPlaces(child.value);
      if (!pieces.some((p) => p.place)) return [child];
      return pieces.map(({ text, place }): HtmlNode => {
        const words = { type: 'text', value: text };
        return place ? { type: 'element', tagName: 'span', properties: {}, children: [words] } : words;
      });
    });
  };
  return visit;
}
