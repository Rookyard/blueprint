/**
 * Presses everything there is to press. From a starting screen it lists what a person could click,
 * presses the first thing it hasn't seen, checks that something visible came of it, and goes on with
 * whatever appeared. When it runs out it starts over and takes the next way in.
 */
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import type { App } from './app';

export interface Scene {
  name: string;
  /** Gets there from anywhere, after the window was loaded again. */
  go(app: App): Promise<unknown>;
  /** A quicker way back to the start, tried first. */
  back?(app: App): Promise<unknown>;
}
export interface Finding {
  /** The presses that led there, from the start of the scene. */
  path: string[];
  what: string;
}
interface Item {
  key: string;
  /** Things that come in long rows, like files. A few of each kind are enough. */
  kind: string;
  /** The one that's chosen already, so pressing it changes nothing. */
  chosen: boolean;
  x: number;
  y: number;
}
export interface Rules {
  /** Not pressed, with the reason. */
  leave: Array<{ item: RegExp; because: string }>;
  /** Really does nothing you can see, with the reason. */
  quiet: Array<{ item: RegExp; because: string }>;
  /** Rows of things that all work the same way. A few are enough. */
  few: Array<{ item: RegExp; most: number }>;
  /** Hears about every press and every finding right away, so a run that's cut short still tells. */
  tell(line: string): void;
  /** A file that grows when the app hands something to the system. */
  opened: string;
  deepest: number;
  /** Stop looking further after this many seconds. */
  seconds: number;
}

/** How many of a row to press: enough to notice a broken kind, few enough to finish today. */
const OF_A_KIND: Record<string, number> = { option: 3, treeitem: 3, box: 2, link: 3 };
const PATIENCE = 2500;

export class Crawler {
  readonly findings: Finding[] = [];
  readonly pressed: string[] = [];
  /** Messages that said something went wrong, to read by eye. */
  readonly messages = new Map<string, string[]>();
  private seen = new Set<string>();
  private kinds = new Map<string, number>();
  private began = Date.now();

  constructor(
    private app: App,
    private rules: Rules,
  ) {}
  private get page(): Page {
    return this.app.page;
  }
  get ranOutOfTime() {
    return Date.now() - this.began > this.rules.seconds * 1000;
  }

  async crawl(scene: Scene): Promise<void> {
    await this.start(scene);
    const room = await this.room();
    const ways: string[][] = [];
    const add = (from: string[], items: Item[]) => {
      const fresh = items.filter((item) => this.isNew(item));
      for (const item of fresh.reverse()) ways.push([...from, item.key]);
    };
    add([], await this.items());
    for (let path = ways.pop(); path && !this.ranOutOfTime; path = ways.pop()) {
      const item = (await this.find(path)) ?? (await this.find(path, scene));
      // Gone since: it was only there because of something pressed earlier.
      if (!item) continue;
      if (!(await this.check(item, path))) {
        // It may have done its thing already, for something pressed before. From a fresh start it can't.
        const again = await this.find(path, { ...scene, back: undefined });
        if (again && !(await this.check(again, path))) {
          this.found(path, 'Nothing happened.');
          await this.page
            .screenshot({ path: `test-results/nothing-${this.findings.length}.png` })
            .catch(() => {});
        }
      }
      // Another part of the app has a scene of its own.
      if (path.length < this.rules.deepest && (await this.room()) === room) add(path, await this.items());
    }
  }
  /** Walks to the last thing in the path, from the nearest step that's on the screen or from the start. */
  private async find(path: string[], from?: Scene): Promise<Item | undefined> {
    let items: Item[] = [];
    const at = (step: string | undefined) => items.find((i) => i.key === step);
    if (from?.back) {
      await from.back(this.app).catch(() => {});
      items = await this.items();
    }
    if (from && !at(path[0])) await this.start(from);
    items = await this.items();
    let step = from ? 0 : path.findLastIndex((key) => at(key));
    if (step === -1) return undefined;
    for (; step < path.length - 1; step++) {
      const item = at(path[step]);
      if (!item) return undefined;
      await this.press(item);
      items = await this.items();
    }
    return at(path.at(-1));
  }
  /** Home, setup, or the workspace with a certain tab in front. */
  private room(): Promise<string> {
    return this.page.evaluate(() => {
      const front = [...document.querySelectorAll('[data-stage] section')].find((e) => e.checkVisibility());
      return front ? `${document.title} ${front.getAttribute('aria-label')}` : document.title;
    });
  }

  private async start(scene: Scene) {
    await this.page.reload();
    await scene.go(this.app);
    await this.page.waitForTimeout(150);
  }
  private isNew(item: Item): boolean {
    if (this.seen.has(item.key)) return false;
    this.seen.add(item.key);
    if (this.rules.leave.some((r) => r.item.test(item.key))) return false;
    const few = this.rules.few.find((r) => r.item.test(item.key));
    const kind = few ? String(few.item) : item.kind;
    const count = this.kinds.get(kind) ?? 0;
    this.kinds.set(kind, count + 1);
    return count < (few?.most ?? OF_A_KIND[item.kind.split('|')[1] ?? ''] ?? 30);
  }

  /** Presses it. False when there was nothing to see. */
  private async check(item: Item, path: string[]): Promise<boolean> {
    this.pressed.push(path.join(' > '));
    this.rules.tell(path.join(' > '));
    const problems = this.app.problems.length;
    const before = await this.look();
    if (!(await this.press(item))) return true;
    const late = Date.now() + PATIENCE;
    let after = before;
    while (after === before && Date.now() < late) {
      await this.page.waitForTimeout(60);
      after = await this.look();
    }
    for (const problem of this.app.problems.slice(problems)) this.found(path, problem);
    for (const message of await this.page.locator('[role=status] [data-tone=problem] p').allInnerTexts()) {
      if (!this.messages.has(message)) this.rules.tell(`  MESSAGE ${message}`);
      this.messages.set(message, path);
    }
    return after !== before || item.chosen || this.rules.quiet.some((r) => r.item.test(item.key));
  }
  private found(path: string[], what: string) {
    this.findings.push({ path, what });
    this.rules.tell(`  PROBLEM ${what}`);
  }
  private async press({ key }: Item) {
    // Looked up again, because listing a long page scrolls through it.
    const [item] = await this.items(key);
    if (!item) return false;
    await this.page.mouse.move(item.x, item.y);
    await this.page.mouse.click(item.x, item.y);
    await this.page.waitForTimeout(90);
    return true;
  }

  /** Everything a person could tell apart, as one text. */
  private async look(): Promise<string> {
    const window = await this.page.evaluate(() => {
      const shown = (e: Element) => e.checkVisibility({ visibilityProperty: true });
      const tips = [...document.querySelectorAll('[role=tooltip]')].map(
        (tip) => tip.closest('[data-radix-popper-content-wrapper]') ?? tip,
      );
      const isTip = (e: Element) => tips.some((tip) => tip.contains(e));
      const states = ['expanded', 'pressed', 'checked', 'selected', 'current', 'disabled', 'valuenow'];
      const parts: string[] = [];
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const element = node instanceof Element ? node : node.parentElement;
        if (!element || isTip(element) || !shown(element)) continue;
        if (node instanceof Text) {
          parts.push(node.data.trim());
          continue;
        }
        for (const state of states) {
          const value = element.getAttribute(`aria-${state}`);
          if (value !== null) parts.push(`${state}=${value}`);
        }
        if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)
          parts.push(element.value, String((element as HTMLInputElement).checked));
        if (element.scrollTop + element.scrollLeft > 0)
          parts.push(`${element.scrollTop},${element.scrollLeft}`);
        if (element.matches('.react-flow__viewport, .react-flow__node'))
          parts.push(element.getAttribute('style') ?? '');
        if (element.matches('[data-box]')) parts.push(JSON.stringify((element as HTMLElement).dataset));
      }
      const focus = document.activeElement;
      const typing = focus?.matches('input, textarea, [contenteditable=true], .xterm-helper-textarea');
      const { theme } = document.documentElement.dataset;
      const size = [
        innerWidth,
        innerHeight,
        devicePixelRatio,
        document.documentElement.getAttribute('style'),
      ];
      return JSON.stringify([parts.filter(Boolean), typing && focus?.outerHTML, theme, size]);
    });
    return window + (await readFile(this.rules.opened, 'utf8').catch(() => ''));
  }

  /** What can be pressed now: visible, and not covered by something else. */
  private items(only: string | null = null): Promise<Item[]> {
    return this.page.evaluate((only) => {
      const roles = ['button', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'option', 'treeitem'];
      const more = ['switch', 'checkbox', 'radio', 'link'].concat(roles).map((role) => `[role=${role}]`);
      const wanted = [
        'button',
        'a[href]',
        'summary',
        '[data-box]',
        'input[type=checkbox]',
        'input[type=radio]',
      ];
      const words = (text: string | null | undefined) =>
        (text ?? '')
          .replace(/\/tmp\/\S+/g, '…')
          .replace(/\s+/g, ' ')
          .replace(/\d+/g, '#')
          .trim()
          .slice(0, 70);
      const nameOf = (e: Element): string => {
        const labels = e.getAttribute('aria-labelledby')?.split(' ') ?? [];
        const by = labels.map((id) => document.getElementById(id)?.textContent).join(' ');
        const own = e instanceof HTMLInputElement ? e.labels?.[0]?.textContent : e.textContent;
        return words(e.getAttribute('aria-label') || by || own || e.getAttribute('title'));
      };
      const placeOf = (e: Element): string => {
        const place = e.parentElement?.closest(
          '[role=dialog], [role=alertdialog], [role=menu], [role=region], section[aria-label], nav, header, aside, [data-part]',
        );
        if (!place) return 'window';
        const role = place.getAttribute('role') ?? place.tagName.toLowerCase();
        return `${role} ${place.getAttribute('aria-label') ?? words(place.querySelector('h1,h2,h3')?.textContent)}`.trim();
      };
      const seen = new Set<string>();
      return [...document.querySelectorAll([...wanted, ...more].join())].flatMap((e) => {
        if (!e.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return [];
        if (e.matches(':disabled, [aria-disabled=true], [data-disabled]')) return [];
        const role = e.matches('[data-box]')
          ? 'box'
          : (e.getAttribute('role') ??
            (e.matches('a') ? 'link' : e.matches('input') ? 'checkbox' : 'button'));
        const kind = `${placeOf(e)}|${role}`;
        const key = `${kind}|${nameOf(e)}`;
        if (only !== null && key !== only) return [];
        const target = e instanceof HTMLInputElement ? (e.closest('label') ?? e) : e;
        // The blueprint moves back by itself when it's scrolled, so there only what's in sight counts.
        if (!target.closest('.react-flow'))
          target.scrollIntoView({ block: only === null ? 'nearest' : 'center', inline: 'nearest' });
        const box = target.getBoundingClientRect();
        if (box.width < 2 || box.height < 2) return [];
        const x = box.left + (e.matches('[data-box]') ? 40 : box.width / 2);
        const y = box.top + Math.min(box.height / 2, 14);
        const top = document.elementFromPoint(x, y);
        // Boxes at the edge of the blueprint can be half out of sight.
        if (!top || !(target.contains(top) || top === target.parentElement)) return [];
        if (seen.has(key)) return [];
        seen.add(key);
        const chosen =
          e.matches(
            ':checked, [aria-checked=true], [aria-selected=true], [aria-current], nav [aria-pressed=true]',
          ) && /radio|option|tab|button/.test(role);
        return [{ key, kind, chosen, x, y }];
      });
    }, only);
  }
}
