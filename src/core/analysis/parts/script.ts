/** Reads TypeScript and JavaScript into steps that can be talked about. */
import ts from 'typescript-api';
import type { Range } from '../../../shared';
import { firstSentence } from '../text';
import { bare, containsJsx, type Fn, isInlineFunction, staticName } from '../typescript/syntax';
import type { Plain, Say, Step, Tag } from './model';
import { textOf, thing } from './words';

export class ScriptSteps {
  constructor(private source: ts.SourceFile) {}

  range(node: ts.Node): Range {
    return this.between(node.getStart(this.source), node.end);
  }
  between(start: number, end: number): Range {
    const at = (offset: number) => {
      const p = this.source.getLineAndCharacterOfPosition(offset);
      return { line: p.line + 1, column: p.character };
    };
    return { start: at(start), end: at(end) };
  }

  /** What the comment above a field or a member says. */
  docOf(node: ts.Node): string | undefined {
    const { comment } = this.above(node);
    if (comment) return comment;
    // `{ name: string; /** In Celsius. */ heat: number }`
    const range = ts.getTrailingCommentRanges(this.source.text, node.getFullStart())?.at(-1);
    const text = range ? this.source.text.slice(range.pos, range.end) : '';
    return text.startsWith('/**') ? firstSentence(text.slice(3, -2)) : undefined;
  }

  body(fn: Fn): Step[] {
    if (!fn.body) return [];
    if (ts.isBlock(fn.body)) return this.steps(fn.body.statements);
    const base = { range: this.range(fn.body), gap: false };
    const doing = this.doing(fn.body);
    if (doing.s !== 'do') return [{ ...base, ...doing }];
    return [{ ...base, s: 'return', what: doing.what, brief: true }];
  }
  params(fn: Fn): string[] {
    return fn.parameters.flatMap((p) => this.names(p.name)).filter((name) => name !== 'this');
  }
  names(name: ts.BindingName): string[] {
    if (ts.isIdentifier(name)) return [name.text];
    return name.elements.flatMap((e) => (ts.isOmittedExpression(e) ? [] : this.names(e.name)));
  }

  steps(statements: readonly ts.Statement[]): Step[] {
    return statements.flatMap((statement) => this.step(statement));
  }

  /** The comment right above a statement, and whether there's a break before it. */
  private above(node: ts.Node): { comment?: string; gap: boolean } {
    const { text } = this.source;
    const start = node.getStart(this.source);
    const before = text.slice(node.getFullStart(), start);
    const ranges = ts.getLeadingCommentRanges(text, node.getFullStart()) ?? [];
    const own = ranges.filter((r) => /(^|\n)[ \t]*$/.test(text.slice(Math.max(0, r.pos - 200), r.pos)));
    const gap = /\n[ \t]*\r?\n/.test(before) || own.length > 0;
    if (own.length === 0) return { gap };
    const said = own
      .map((r) =>
        text
          .slice(r.pos, r.end)
          .replace(/^\/\*+|\*+\/$/g, '')
          .replace(/^[ \t]*(\/\/+|\*+)[ \t]?/gm, ''),
      )
      .join('\n');
    if (/^\s*(eslint|biome|prettier|ts-|@|todo|fixme|istanbul|c8|v8|[-=*]{3})/i.test(said)) return { gap };
    // Code that was commented out.
    if (/[;{}]\s*$|^\s*(const|let|var|return|if|import)\b.*[(=]/m.test(said) || !/[a-z]{2}/i.test(said))
      return { gap };
    return { gap, comment: firstSentence(said) };
  }

  private step(node: ts.Statement): Step[] {
    const base = { range: this.range(node), ...this.above(node) };
    if (ts.isBlock(node)) return this.steps(node.statements);
    if (ts.isExpressionStatement(node)) return [{ ...base, ...this.doing(node.expression) }];
    if (ts.isVariableStatement(node)) {
      return node.declarationList.declarations.map((d, index) => ({
        ...base,
        range: node.declarationList.declarations.length === 1 ? base.range : this.range(d),
        comment: index === 0 ? base.comment : undefined,
        gap: index === 0 && base.gap,
        s: 'make',
        names: this.names(d.name),
        from: d.initializer && this.say(d.initializer),
        taken: ts.isObjectBindingPattern(d.name),
      }));
    }
    if (ts.isIfStatement(node)) return [{ ...base, ...this.choice(node) }];
    if (ts.isReturnStatement(node))
      return [{ ...base, s: 'return', what: node.expression && this.say(node.expression) }];
    if (ts.isThrowStatement(node)) return [{ ...base, s: 'throw', what: this.say(node.expression) }];
    if (ts.isBreakOrContinueStatement(node))
      return [{ ...base, s: 'stop', next: ts.isContinueStatement(node) }];
    if (ts.isForOfStatement(node) || ts.isForInStatement(node)) {
      const names = ts.isVariableDeclarationList(node.initializer)
        ? node.initializer.declarations.flatMap((d) => this.names(d.name))
        : [];
      return [{ ...base, s: 'each', names, of: this.say(node.expression), body: this.block(node.statement) }];
    }
    if (ts.isForStatement(node)) {
      const first =
        node.initializer && ts.isVariableDeclarationList(node.initializer)
          ? node.initializer.declarations[0]
          : undefined;
      const condition = node.condition && this.say(node.condition);
      const body = this.block(node.statement);
      if (first && ts.isIdentifier(first.name) && condition?.t === 'pair' && first.initializer) {
        return [
          {
            ...base,
            s: 'count',
            name: first.name.text,
            from: this.say(first.initializer),
            to: condition.b,
            body,
          },
        ];
      }
      return [{ ...base, s: 'while', cond: condition ?? { t: 'word', value: 'true' }, body }];
    }
    if (ts.isWhileStatement(node) || ts.isDoStatement(node)) {
      return [{ ...base, s: 'while', cond: this.say(node.expression), body: this.block(node.statement) }];
    }
    if (ts.isTryStatement(node)) {
      return [
        {
          ...base,
          s: 'try',
          body: this.steps(node.tryBlock.statements),
          caught: node.catchClause && {
            range: this.range(node.catchClause),
            body: this.steps(node.catchClause.block.statements),
          },
          last: node.finallyBlock && {
            range: this.range(node.finallyBlock),
            body: this.steps(node.finallyBlock.statements),
          },
        },
      ];
    }
    if (ts.isSwitchStatement(node)) {
      const cases: Extract<Step, { s: 'switch' }>['cases'] = [];
      let waiting: Say[] = [];
      for (const clause of node.caseBlock.clauses) {
        const values = ts.isCaseClause(clause) ? [this.say(clause.expression)] : [];
        waiting.push(...values);
        if (clause.statements.length === 0) continue;
        const isLast = ts.isDefaultClause(clause);
        cases.push({
          range: this.range(clause),
          values: isLast ? [] : waiting,
          body: this.steps(clause.statements).filter((step) => step.s !== 'stop'),
        });
        waiting = [];
      }
      return [{ ...base, s: 'switch', on: this.say(node.expression), cases }];
    }
    if (ts.isFunctionDeclaration(node)) {
      return [
        {
          ...base,
          s: 'function',
          name: node.name?.text ?? 'function',
          params: this.params(node),
          body: this.body(node),
          doc: base.comment,
          comment: undefined,
        },
      ];
    }
    if (ts.isLabeledStatement(node)) return this.step(node.statement);
    return [{ ...base, s: 'skip' }];
  }
  private block(node: ts.Statement): Step[] {
    return ts.isBlock(node) ? this.steps(node.statements) : this.step(node);
  }

  private choice(node: ts.IfStatement): Extract<Step, { s: 'if' }> {
    const other = node.elseStatement;
    return {
      s: 'if',
      range: this.range(node),
      gap: false,
      cond: this.say(node.expression),
      yes: this.block(node.thenStatement),
      no: !other
        ? []
        : ts.isIfStatement(other)
          ? [{ ...this.choice(other), inline: true }]
          : this.block(other),
      yesRange: this.range(node.thenStatement),
      noRange: other && this.range(other),
    };
  }

  private doing(input: ts.Expression): Plain<Step> {
    const node = bare(input);
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.getText(this.source);
      if (/^(=|\+=|-=|\*=|\/=|%=|\|\|=|&&=|\?\?=|\|=|&=)$/.test(op)) {
        return { s: 'set', target: this.say(node.left), op, value: this.say(node.right) };
      }
    }
    if (ts.isPostfixUnaryExpression(node) || ts.isPrefixUnaryExpression(node)) {
      const isUp = node.operator === ts.SyntaxKind.PlusPlusToken;
      if (isUp || node.operator === ts.SyntaxKind.MinusMinusToken) {
        return {
          s: 'set',
          target: this.say(node.operand),
          op: isUp ? '+=' : '-=',
          value: { t: 'number', value: '1' },
        };
      }
    }
    if (ts.isDeleteExpression(node)) return { s: 'delete', what: this.say(node.expression) };
    return { s: 'do', what: this.say(node) };
  }

  say(input: ts.Expression): Say {
    const node = bare(input);
    if (ts.isAwaitExpression(node) || ts.isVoidExpression(node)) return this.say(node.expression);
    if (ts.isSpreadElement(node)) return this.say(node.expression);
    if (ts.isIdentifier(node)) {
      if (node.text === 'undefined') return { t: 'word', value: 'nothing' };
      return { t: 'name', name: node.text };
    }
    if (ts.isPrivateIdentifier(node)) return { t: 'name', name: node.text };
    if (node.kind === ts.SyntaxKind.ThisKeyword) return { t: 'name', name: 'this' };
    if (node.kind === ts.SyntaxKind.SuperKeyword) return { t: 'name', name: 'super' };
    if (node.kind === ts.SyntaxKind.NullKeyword) return { t: 'word', value: 'nothing' };
    if (node.kind === ts.SyntaxKind.TrueKeyword) return { t: 'word', value: 'true' };
    if (node.kind === ts.SyntaxKind.FalseKeyword) return { t: 'word', value: 'false' };
    if (ts.isStringLiteralLike(node)) return { t: 'text', value: node.text };
    if (ts.isNumericLiteral(node) || ts.isBigIntLiteral(node))
      return { t: 'number', value: node.getText(this.source) };
    if (ts.isPropertyAccessExpression(node))
      return { t: 'member', of: this.say(node.expression), name: node.name.text };
    if (ts.isElementAccessExpression(node)) {
      return { t: 'index', of: this.say(node.expression), at: this.say(node.argumentExpression) };
    }
    if (ts.isCallExpression(node)) {
      return { t: 'call', fn: this.say(node.expression), args: node.arguments.map((a) => this.say(a)) };
    }
    if (ts.isNewExpression(node)) {
      return {
        t: 'call',
        fn: this.say(node.expression),
        args: (node.arguments ?? []).map((a) => this.say(a)),
        made: true,
      };
    }
    if (ts.isPrefixUnaryExpression(node)) {
      if (node.operator === ts.SyntaxKind.ExclamationToken) return { t: 'not', of: this.say(node.operand) };
      if (node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)) {
        return { t: 'number', value: `-${node.operand.text}` };
      }
      return this.say(node.operand);
    }
    if (ts.isTypeOfExpression(node)) return { t: 'other', code: this.code(node) };
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.getText(this.source);
      const type = this.typeCheck(node, op);
      if (type) return type;
      return { t: 'pair', op, a: this.say(node.left), b: this.say(node.right) };
    }
    if (ts.isConditionalExpression(node)) {
      if (containsJsx(node)) return { t: 'markup', root: this.fragment([node], node) };
      return {
        t: 'choice',
        when: this.say(node.condition),
        yes: this.say(node.whenTrue),
        no: this.say(node.whenFalse),
      };
    }
    if (ts.isArrayLiteralExpression(node)) return { t: 'list', items: node.elements.map((e) => this.say(e)) };
    if (ts.isObjectLiteralExpression(node)) {
      return {
        t: 'object',
        keys: node.properties.flatMap((p) => {
          if (ts.isSpreadAssignment(p)) return ts.isIdentifier(p.expression) ? [p.expression.text] : [];
          return staticName(p.name) ?? [];
        }),
      };
    }
    if (isInlineFunction(node)) {
      return { t: 'function', params: this.params(node), body: this.body(node), range: this.range(node) };
    }
    if (ts.isTemplateExpression(node)) {
      const pieces: Array<Say | string> = [node.head.text];
      for (const span of node.templateSpans) pieces.push(this.say(span.expression), span.literal.text);
      return { t: 'template', pieces: pieces.filter((piece) => piece !== '') };
    }
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) {
      return { t: 'markup', root: this.tag(node) };
    }
    return { t: 'other', code: this.code(node) };
  }
  private code(node: ts.Node) {
    return node.getText(this.source).replace(/\s+/g, ' ');
  }
  /** `typeof x === 'string'` */
  private typeCheck(node: ts.BinaryExpression, op: string): Say | undefined {
    if (!/^[!=]==?$/.test(op)) return undefined;
    const [type, name] = ts.isTypeOfExpression(bare(node.left))
      ? [bare(node.left) as ts.TypeOfExpression, bare(node.right)]
      : [bare(node.right), bare(node.left)];
    if (!ts.isTypeOfExpression(type) || !ts.isStringLiteralLike(name)) return undefined;
    return { t: 'type', of: this.say(type.expression), name: name.text, not: op.startsWith('!') };
  }

  // Markup

  private tag(node: ts.JsxElement | ts.JsxSelfClosingElement | ts.JsxFragment): Tag {
    if (ts.isJsxFragment(node)) return this.fragment(node.children, node);
    const opening = ts.isJsxElement(node) ? node.openingElement : node;
    const name = opening.tagName.getText(this.source);
    const attribute = (wanted: string) => {
      for (const p of opening.attributes.properties) {
        if (!ts.isJsxAttribute(p) || p.name.getText(this.source) !== wanted) continue;
        if (p.initializer && ts.isStringLiteral(p.initializer)) return p.initializer.text;
        if (p.initializer && ts.isJsxExpression(p.initializer) && p.initializer.expression) {
          return textOf(this.say(p.initializer.expression)) || undefined;
        }
      }
      return undefined;
    };
    const isOwn = /^[A-Z]|\./.test(name);
    const children = ts.isJsxElement(node) ? this.children(node.children) : [];
    // "{tea.name} at {tea.heat}°C" is one text, not two values with words between them.
    const isText =
      children.some((child) => child.name === '"') &&
      children.every((c) => /^("|\{\})$/.test(c.name) && !c.when);
    const text = (isText ? children : children.filter((child) => child.name === '"'))
      .map((child) =>
        child.name === '"'
          ? child.text
          : (/^(name|member)$/.test(child.shows?.t ?? '') && thing(child.shows)) || '…',
      )
      .join(' ')
      .replace(/ ([,.°%!?:;)])/g, '$1');
    return {
      name,
      isOwn,
      range: this.range(node),
      text: text || undefined,
      label: isOwn
        ? undefined
        : (attribute('aria-label') ?? attribute('alt') ?? attribute('placeholder') ?? attribute('title')),
      type: attribute('type'),
      children: isText ? [] : children.filter((child) => child.name !== '"'),
    };
  }
  private fragment(nodes: readonly ts.Node[], whole: ts.Node): Tag {
    return {
      name: '',
      isOwn: false,
      range: this.range(whole),
      children: this.children(nodes).filter((child) => child.name !== '"'),
    };
  }
  private children(nodes: readonly ts.Node[]): Tag[] {
    return nodes.flatMap((node) => this.child(node));
  }
  private child(node: ts.Node): Tag[] {
    if (ts.isJsxText(node)) {
      const text = node.text.replace(/\s+/g, ' ').trim();
      return text ? [{ name: '"', isOwn: false, range: this.range(node), text, children: [] }] : [];
    }
    if (ts.isJsxExpression(node)) return node.expression ? this.child(node.expression) : [];
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node))
      return [this.tag(node)];
    if (!ts.isExpression(node)) return [];
    const value = bare(node);
    if (value !== node) return this.child(value);
    if (ts.isConditionalExpression(value)) {
      const when = this.say(value.condition);
      return [
        ...this.child(value.whenTrue).map((tag) => this.only(tag, when, false)),
        ...this.child(value.whenFalse).map((tag) => this.only(tag, when, true)),
      ];
    }
    if (ts.isBinaryExpression(value)) {
      const op = value.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
        const when = this.say(value.left);
        return this.child(value.right).map((tag) => this.only(tag, when, false));
      }
    }
    if (ts.isCallExpression(value) && ts.isPropertyAccessExpression(value.expression)) {
      const fn = value.arguments.find((a) => isInlineFunction(a));
      if (value.expression.name.text === 'map' && fn && isInlineFunction(fn) && containsJsx(fn)) {
        const each = {
          of: this.say(value.expression.expression),
          names: fn.parameters[0] ? this.names(fn.parameters[0].name) : [],
        };
        return this.given(fn).map((tag) => ({ ...tag, range: this.range(value), each }));
      }
    }
    if (isInlineFunction(value) && containsJsx(value)) return this.given(value);
    if (ts.isStringLiteralLike(value)) {
      const text = value.text.trim();
      return text ? [{ name: '"', isOwn: false, range: this.range(value), text, children: [] }] : [];
    }
    if (value.kind === ts.SyntaxKind.NullKeyword || value.kind === ts.SyntaxKind.FalseKeyword) return [];
    if (ts.isIdentifier(value) && value.text === 'undefined') return [];
    return [{ name: '{}', isOwn: false, range: this.range(value), shows: this.say(value), children: [] }];
  }
  /** The markup a small function gives back. */
  private given(fn: ts.ArrowFunction | ts.FunctionExpression): Tag[] {
    if (!ts.isBlock(fn.body)) return this.child(fn.body);
    const found: Tag[] = [];
    for (const statement of fn.body.statements) {
      if (ts.isReturnStatement(statement) && statement.expression)
        found.push(...this.child(statement.expression));
    }
    return found;
  }
  private only(tag: Tag, cond: Say, no: boolean): Tag {
    if (!tag.when && !tag.each && tag.name !== '"') return { ...tag, when: { cond, no } };
    if (tag.name === '"') return { ...tag, name: '', when: { cond, no } };
    return { name: '', isOwn: false, range: tag.range, when: { cond, no }, children: [tag] };
  }
}
