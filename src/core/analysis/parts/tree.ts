/** What reading statements has in common for every language with a tree from `../tree.ts`. */
import type { Range } from '../../../shared';
import { firstSentence } from '../text';
import type { CodeNode, CodeTree } from '../tree';
import type { Say, Step } from './model';

export abstract class TreeSteps {
  constructor(protected tree: CodeTree) {}

  protected abstract step(node: CodeNode): Step[];
  abstract say(node: CodeNode): Say;

  range(node: CodeNode): Range {
    return this.tree.lines.range(node.start, node.end);
  }
  protected text(node: CodeNode | undefined) {
    return node ? this.tree.text.slice(node.start, node.end) : '';
  }
  protected other(node: CodeNode): Say {
    return { t: 'other', code: this.text(node).replace(/\s+/g, ' ') };
  }

  steps(block: CodeNode | undefined): Step[] {
    if (!block) return [];
    const found: Step[] = [];
    let comments: CodeNode[] = [];
    let end = block.start;
    for (const node of block.children) {
      if (node.type === 'comment') {
        // One at the end of a line belongs to that line.
        const isOwn =
          this.tree.text.slice(this.tree.text.lastIndexOf('\n', node.start) + 1, node.start).trim() === '';
        if (isOwn) comments.push(node);
        continue;
      }
      const from = comments[0]?.start ?? node.start;
      const gap = /\n[ \t]*\r?\n/.test(this.tree.text.slice(end, from)) || comments.length > 0;
      const said = comments
        .map((c) => this.text(c).replace(/^(#+:?|\/\/|\/\*+)\s?|\s*\*\/$/g, ''))
        .join('\n');
      const isProse =
        /[a-z]{2}/i.test(said) &&
        !/^(type:|noqa|pylint|nolint|go:|todo|fixme|[-=#*]{3})/i.test(said) &&
        !/[=(:]\s*$/.test(said);
      const steps = this.step(node);
      const [first] = steps;
      if (first) {
        first.gap = gap;
        if (isProse) first.comment = firstSentence(said);
      }
      found.push(...steps);
      comments = [];
      end = node.end;
    }
    return found;
  }
}
