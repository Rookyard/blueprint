/** The markup of Vue and Svelte files, told the way the markup of a React component is. */
import ts from 'typescript-api';
import type { Range } from '../../../shared';
import { type Element, readElements, tagOf } from '../web/page';
import type { Say, Tag } from './model';
import { ScriptSteps } from './script';

type Between = (from: number, to: number) => Range;

function said(code: string): Say | undefined {
  if (!code.trim()) return undefined;
  const source = ts.createSourceFile('piece.ts', `(${code}\n)`, ts.ScriptTarget.ESNext, true);
  const [statement] = source.statements;
  return statement && ts.isExpressionStatement(statement)
    ? new ScriptSteps(source).say(statement.expression)
    : undefined;
}
const attribute = (element: Element, name: string) =>
  element.attributes.find((a) => a.name === name)?.value ?? undefined;
/** `(tea, index)`, `tea` and `{ id, name }` are names for one of them. */
const namesIn = (written: string): string[] => written.match(/[a-zA-Z_$][\w$]*/g)?.slice(0, 1) ?? [];

export function templateTags(text: string, name: string, between: Between): Tag[] {
  const isVue = /\.vue(\.ts)?$/i.test(name);
  const { root } = readElements(text, !isVue);
  const top = root.children.filter(({ tag }) => !/^(script|style)$/i.test(tag));
  // In Vue, everything stands in one `<template>`.
  const shown = isVue ? top.flatMap((element) => (element.tag === 'template' ? element.children : [])) : top;
  return new Template(isVue, between).all(shown);
}

class Template {
  private left = 400;
  constructor(
    private isVue: boolean,
    private between: Between,
  ) {}

  all(elements: Element[]): Tag[] {
    let before: Say | undefined;
    return elements.flatMap((element): Tag[] => {
      if (this.left-- <= 0) return [];
      if (element.tag.startsWith('#')) {
        const code = attribute(element, 'code') ?? '';
        const cond = /^#(if|else if)$/.test(element.tag) ? said(code) : undefined;
        const tag = this.block(element, code, cond ?? before, cond === undefined);
        if (cond) before = cond;
        return tag;
      }
      const written =
        attribute(element, 'v-if') ?? attribute(element, 'v-else-if') ?? attribute(element, 'v-show');
      const isElse = element.attributes.some((a) => a.name === 'v-else');
      const cond = written === undefined ? undefined : said(written);
      const when = cond ?? (isElse ? before : undefined);
      if (cond) before = cond;
      const tag = this.element(element);
      const loop = /^([\s\S]*?)\s(?:in|of)\s([\s\S]+)$/.exec(attribute(element, 'v-for') ?? '');
      const of = loop?.[2] && said(loop[2]);
      const each = of ? { of, names: namesIn(loop[1] ?? '') } : undefined;
      if (each && when)
        return [
          {
            name: '',
            isOwn: false,
            range: tag.range,
            when: { cond: when, no: isElse },
            children: [{ ...tag, each }],
          },
        ];
      return [{ ...tag, ...(each && { each }), ...(when && { when: { cond: when, no: isElse } }) }];
    });
  }
  /** `{#if open}` and `{#each teas as tea}` */
  private block(element: Element, code: string, cond: Say | undefined, isElse: boolean): Tag[] {
    const range = this.between(element.start, element.end);
    const children = this.inside(element);
    const holder: Tag = { name: '', isOwn: false, range, children };
    if (element.tag === '#each') {
      const [, list = '', one = ''] = /^([\s\S]+?)\sas\s([\s\S]+)$/.exec(code) ?? [];
      const of = said(list);
      return of ? [{ ...holder, each: { of, names: namesIn(one) } }] : children;
    }
    return cond && /^#(if|else|else if)$/.test(element.tag)
      ? [{ ...holder, when: { cond, no: isElse } }]
      : children;
  }
  private element(element: Element): Tag {
    const { tag } = element;
    const isOwn = /^[A-Z]|-/.test(tag) && tag !== 'svelte-head';
    const plain = tagOf({ ...element, children: [] }, this.between);
    // A template tag of Vue only holds what's in it.
    if (tag === 'template')
      return { ...plain, name: '', text: undefined, label: undefined, children: this.inside(element) };
    return { ...plain, name: isOwn ? tag : plain.name, isOwn, children: this.inside(element) };
  }
  private inside(element: Element): Tag[] {
    const shows = this.isVue ? /^\s*\{\{([\s\S]+?)\}\}\s*$/ : /^\s*\{([^#:/@][\s\S]*?)\}\s*$/;
    const value = element.children.length === 0 ? shows.exec(element.words)?.[1] : undefined;
    const say = value === undefined ? undefined : said(value);
    if (say)
      return [
        {
          name: '{}',
          isOwn: false,
          range: this.between(element.opened, element.end),
          shows: say,
          children: [],
        },
      ];
    return this.all(element.children.filter(({ tag }) => !/^(script|style|br|slot)$/i.test(tag)));
  }
}
