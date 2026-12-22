/**
 * The code of a file with everything a formatter may change taken out: spaces, comments,
 * trailing commas and the kind of quotes. Two functions with the same compact text are the same code.
 */
import ts from 'typescript-api';
import { hashText } from '../text';

interface Kept {
  start: number;
  end: number;
  text: string;
}
interface Word {
  start: number;
  end: number;
  text: string;
  /** The `x` in `other.x`: a name that belongs to something else. */
  foreign: boolean;
}

const SPACE = /\s/;
const SLASH = 47;
const STAR = 42;
const SEMICOLON = 59;
const COMMA = 44;

export class Compact {
  private out = '';
  /** For every place in the source, the matching place in `out`. */
  private map: Uint32Array;
  private words: Word[] = [];

  constructor(source: ts.SourceFile) {
    const text = source.text;
    const kept: Kept[] = [];
    const look = (node: ts.Node) => {
      switch (node.kind) {
        case ts.SyntaxKind.StringLiteral:
        case ts.SyntaxKind.NoSubstitutionTemplateLiteral: {
          const value = (node as ts.StringLiteralLike).text;
          kept.push({ start: node.getStart(source, false), end: node.end, text: JSON.stringify(value) });
          return;
        }
        case ts.SyntaxKind.TemplateHead:
        case ts.SyntaxKind.TemplateMiddle:
        case ts.SyntaxKind.TemplateTail:
        case ts.SyntaxKind.RegularExpressionLiteral: {
          const start = node.getStart(source, false);
          kept.push({ start, end: node.end, text: text.slice(start, node.end) });
          return;
        }
        case ts.SyntaxKind.JsxText:
          kept.push({
            start: node.pos,
            end: node.end,
            text: text.slice(node.pos, node.end).replace(/\s+/g, ' ').trim(),
          });
          return;
        case ts.SyntaxKind.Identifier: {
          const start = node.getStart(source, false);
          const parent = node.parent;
          const foreign =
            parent &&
            ((ts.isPropertyAccessExpression(parent) &&
              parent.name === node &&
              parent.expression.kind !== ts.SyntaxKind.ThisKeyword) ||
              (ts.isPropertyAssignment(parent) && parent.name === node));
          if (node.end > start) {
            this.words.push({ start, end: node.end, text: (node as ts.Identifier).text, foreign });
          }
          return;
        }
        default:
          ts.forEachChild(node, look);
      }
    };
    look(source);
    // Decorators and modifiers are visited in order, but be safe: the loop below needs sorted places.
    kept.sort((a, b) => a.start - b.start);
    this.words.sort((a, b) => a.start - b.start);

    this.map = new Uint32Array(text.length + 1);
    const pieces: string[] = [];
    let length = 0;
    let next = 0;
    let at = 0;
    // Letters are copied a run at a time, not one by one.
    let run = -1;
    const endRun = () => {
      if (run !== -1) pieces.push(text.slice(run, at));
      run = -1;
    };
    while (at < text.length) {
      const hold = kept[next];
      if (hold && at >= hold.start) {
        endRun();
        next++;
        if (hold.end <= at) continue;
        this.map.fill(length, at, hold.end);
        pieces.push(hold.text);
        length += hold.text.length;
        at = hold.end;
        continue;
      }
      this.map[at] = length;
      const char = text.charCodeAt(at);
      const isWordy =
        (char >= 97 && char <= 122) || (char >= 65 && char <= 90) || (char >= 48 && char <= 57) || char > 127;
      if (isWordy && !(char > 127 && SPACE.test(text[at]!))) {
        if (run === -1) run = at;
        length++;
        at++;
        continue;
      }
      if (char === SLASH && text.charCodeAt(at + 1) === SLASH) {
        endRun();
        const line = text.indexOf('\n', at);
        const end = line === -1 ? text.length : line;
        this.map.fill(length, at, end);
        at = end;
        continue;
      }
      if (char === SLASH && text.charCodeAt(at + 1) === STAR) {
        endRun();
        const close = text.indexOf('*/', at + 2);
        const end = close === -1 ? text.length : close + 2;
        this.map.fill(length, at, end);
        at = end;
        continue;
      }
      if (char <= 32 || char > 127 || char === SEMICOLON || (char === COMMA && closes(text, at + 1))) {
        endRun();
        at++;
        continue;
      }
      if (run === -1) run = at;
      length++;
      at++;
    }
    endRun();
    this.map[text.length] = length;
    this.out = pieces.join('');
  }

  slice(start: number, end: number): string {
    return this.out.slice(this.map[start], this.map[end]);
  }

  /** Hash of a piece of code that doesn't care what the code itself is called. */
  hash(start: number, end: number, ownName?: string): string {
    if (!ownName) return hashText(this.slice(start, end));
    const parts: string[] = [];
    let from = start;
    for (let i = this.firstWord(start); i < this.words.length; i++) {
      const word = this.words[i]!;
      if (word.start >= end) break;
      if (word.foreign || word.text !== ownName) continue;
      parts.push(this.slice(from, word.start), '\u0000');
      from = word.end;
    }
    parts.push(this.slice(from, end));
    return hashText(parts.join(''));
  }

  private firstWord(start: number): number {
    let low = 0;
    let high = this.words.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.words[middle]!.start < start) low = middle + 1;
      else high = middle;
    }
    return low;
  }
}

/** Is a comma followed only by space and comments before a closing bracket? */
function closes(text: string, from: number): boolean {
  let at = from;
  for (;;) {
    while (at < text.length && SPACE.test(text[at]!)) at++;
    if (text[at] === '/' && text[at + 1] === '/') {
      const line = text.indexOf('\n', at);
      if (line === -1) return false;
      at = line;
    } else if (text[at] === '/' && text[at + 1] === '*') {
      const close = text.indexOf('*/', at + 2);
      if (close === -1) return false;
      at = close + 2;
    } else {
      return text[at] === ')' || text[at] === ']' || text[at] === '}';
    }
  }
}
