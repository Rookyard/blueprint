import { beforeEach, describe, expect, it } from 'vitest';
import { registerView } from './registry';
import {
  activeTab,
  canGoBack,
  canGoForward,
  closeTab,
  closeTabs,
  goTo,
  moveTab,
  noteCursor,
  nudgeTab,
  openView,
  patchTab,
  reopenTab,
  resetWorkspace,
  retrace,
  showTab,
  stepTab,
  toggleFocusMode,
  togglePanel,
  useWorkspace,
  walkTo,
} from './store';

const icon = (() => null) as never;
const component = () => null;
registerView<{ path: string }>({
  type: 'editor',
  icon,
  title: (p) => p.path,
  key: (p) => p.path,
  component,
});
for (const type of ['blueprint', 'timeline', 'notes']) {
  registerView<unknown>({ type, icon, title: () => type, key: () => type, component });
}

const s = () => useWorkspace.getState();
const file = (path: string, options = {}) => openView('editor', { path }, options) ?? '';
/** What each side shows, by path, with the tab in front marked. */
const look = () =>
  s().panes.map((pane) =>
    pane.tabs
      .map((id) => {
        const tab = s().tabs[id];
        const name = (tab?.params as { path?: string } | undefined)?.path ?? tab?.type;
        return pane.active === id ? `[${name}]` : name;
      })
      .join(' '),
  );
/** Everything that must hold after any change at all. */
function check() {
  const { tabs, panes, activePane, recent } = s();
  const placed = panes.flatMap((p) => p.tabs);
  expect(new Set(placed).size).toBe(placed.length);
  expect(new Set(placed)).toEqual(new Set(Object.keys(tabs)));
  expect(panes.some((p) => p.id === activePane)).toBe(true);
  expect(panes.length).toBeGreaterThan(0);
  expect(panes.length).toBeLessThanOrEqual(2);
  for (const pane of panes) {
    if (panes.length > 1) expect(pane.tabs.length).toBeGreaterThan(0);
    if (pane.tabs.length > 0) expect(pane.tabs).toContain(pane.active);
    else expect(pane.active).toBeNull();
    const keys = pane.tabs.map((id) => tabs[id]?.key);
    expect(new Set(keys).size).toBe(keys.length);
  }
  for (const id of recent) expect(tabs[id]).toBeDefined();
}

beforeEach(() => resetWorkspace());

describe('opening', () => {
  it('shares one tab for the same thing', () => {
    const a = file('a');
    file('b');
    expect(file('a')).toBe(a);
    expect(look()).toEqual(['[a] b']);
  });
  it('puts a new tab next to the one in front', () => {
    file('a');
    file('c');
    showTab(file('a'));
    file('b');
    expect(look()).toEqual(['a [b] c']);
  });
  it('says no to a view nobody made', () => {
    expect(openView('nothing', {})).toBeNull();
    check();
  });
  it('replaces the preview tab, but never one with unsaved changes', () => {
    file('a', { preview: true });
    file('b', { preview: true });
    expect(look()).toEqual(['[b]']);
    patchTab(file('b', { preview: true }), { dirty: true });
    file('c', { preview: true });
    expect(look()).toEqual(['b [c]']);
  });
  it('keeps a preview tab once it is opened for real', () => {
    file('a', { preview: true });
    file('a');
    file('b', { preview: true });
    expect(look()).toEqual(['a [b]']);
  });
  it('leaves the keyboard alone when asked to be quiet', () => {
    file('a');
    file('b', { beside: true });
    const right = s().activePane;
    showTab(s().panes[0]?.tabs[0] ?? '');
    file('c', { beside: true, quietly: true });
    expect(s().activePane).not.toBe(right);
    expect(look()).toEqual(['[a]', 'b [c]']);
  });
});

describe('two sides', () => {
  it('opens beside, and uses the side that is already there', () => {
    file('a');
    file('a', { beside: true });
    expect(look()).toEqual(['[a]', '[a]']);
    showTab(s().panes[0]?.tabs[0] ?? '');
    file('b', { beside: true });
    expect(look()).toEqual(['[a]', 'a [b]']);
    showTab(s().panes[0]?.tabs[0] ?? '');
    file('a', { beside: true });
    expect(look()).toEqual(['[a]', '[a] b']);
    check();
  });
  it('goes back to one side when the other is empty', () => {
    file('a');
    const b = file('b', { beside: true });
    closeTab(b);
    expect(look()).toEqual(['[a]']);
    check();
  });
  it('moves a tab across, and keeps one when both sides had it', () => {
    file('a');
    file('b');
    const a = file('a', { beside: true });
    moveTab(a, s().panes[0]?.id ?? '');
    expect(look()).toEqual(['b [a]']);
    check();
  });
  it('makes a second side on the left or right', () => {
    file('a');
    const b = file('b');
    moveTab(b, { beside: 'left' });
    expect(look()).toEqual(['[b]', '[a]']);
    expect(activeTab()?.id).toBe(b);
    check();
  });
  it('does not split off the only tab', () => {
    moveTab(file('a'), { beside: 'right' });
    expect(look()).toEqual(['[a]']);
  });
});

describe('order', () => {
  const order = () => look()[0]?.replaceAll(/[[\]]/g, '');
  it('drops a tab into the gap it was dragged to', () => {
    const [a, , c] = ['a', 'b', 'c', 'd'].map((p) => file(p));
    const pane = s().panes[0]?.id ?? '';
    moveTab(a ?? '', pane, 2);
    expect(order()).toBe('b a c d');
    moveTab(c ?? '', pane, 0);
    expect(order()).toBe('c b a d');
    moveTab(c ?? '', pane, 4);
    expect(order()).toBe('b a d c');
    moveTab(c ?? '', pane, 3);
    expect(order()).toBe('b a d c');
    check();
  });
  it('moves up and down with the keyboard, over to the next side too', () => {
    file('a');
    file('b');
    file('c', { beside: true });
    showTab(s().panes[0]?.tabs[0] ?? '');
    nudgeTab(1);
    expect(look()).toEqual(['b [a]', '[c]']);
    nudgeTab(1);
    expect(look()).toEqual(['[b]', '[a] c']);
    nudgeTab(-1);
    expect(look()).toEqual(['b [a]', '[c]']);
    check();
  });
  it('steps around at the ends', () => {
    file('a');
    file('b');
    stepTab(1);
    expect(look()).toEqual(['[a] b']);
    stepTab(-1);
    expect(look()).toEqual(['a [b]']);
  });
});

describe('closing', () => {
  it('returns to the tab used before', () => {
    const a = file('a');
    file('b');
    file('c');
    showTab(a);
    const d = file('d');
    closeTab(d);
    expect(look()).toEqual(['[a] b c']);
  });
  it('opens closed tabs again in their place, latest first', () => {
    file('a');
    const b = file('b');
    file('c');
    closeTab(b);
    closeTab(file('c'));
    reopenTab();
    expect(look()).toEqual(['a [c]']);
    reopenTab();
    expect(look()).toEqual(['a [b] c']);
    expect(reopenTab()).toBeNull();
    check();
  });
  it('closes many at once and survives closing everything', () => {
    file('a');
    file('b', { beside: true });
    closeTabs(Object.keys(s().tabs));
    expect(look()).toEqual(['']);
    file('c');
    expect(look()).toEqual(['[c]']);
    check();
  });
  it('ignores a tab that is not there', () => {
    file('a');
    closeTab('nope');
    showTab('nope');
    patchTab('nope', { dirty: true });
    moveTab('nope', 'pane_1');
    expect(look()).toEqual(['[a]']);
  });
});

describe('a file that moved', () => {
  it('keeps its tab under the new name', () => {
    const a = file('a');
    patchTab(a, { params: { path: 'lib/a' } });
    expect(file('lib/a')).toBe(a);
  });
});

describe('back and forward', () => {
  const at = (line: number) => ({ start: { line, column: 0 }, end: { line, column: 0 } });
  const revealed = () => s().reveals[activeTab()?.id ?? '']?.range.start.line;
  it('retraces jumps between files', () => {
    file('a');
    goTo({ path: 'b', range: at(10) });
    goTo({ blueprint: null });
    expect(canGoForward()).toBe(false);
    retrace(-1);
    expect(look()).toEqual(['a [b] blueprint']);
    expect(revealed()).toBe(10);
    retrace(-1);
    expect(look()).toEqual(['[a] b blueprint']);
    expect(canGoBack()).toBe(false);
    retrace(1);
    retrace(1);
    expect(activeTab()?.type).toBe('blueprint');
  });
  it('returns to the line you left, inside one file too', () => {
    const a = file('a');
    noteCursor(a, at(7));
    goTo({ path: 'a', range: at(120) });
    retrace(-1);
    expect(revealed()).toBe(7);
    retrace(1);
    expect(revealed()).toBe(120);
  });
  it('counts places inside one tab, such as boxes of the blueprint', () => {
    goTo({ blueprint: null });
    goTo({ blueprint: 'a#one' });
    walkTo(activeTab()?.id ?? '', { focus: 'a#two' });
    walkTo(activeTab()?.id ?? '', { focus: 'a#two' });
    goTo({ path: 'a' });
    const focus = () => (activeTab()?.params as { focus?: string | null } | undefined)?.focus;
    retrace(-1);
    expect(focus()).toBe('a#two');
    retrace(-1);
    expect(focus()).toBe('a#one');
    retrace(-1);
    expect(focus()).toBeNull();
    expect(canGoBack()).toBe(false);
    retrace(1);
    expect(focus()).toBe('a#one');
  });
  it('returns to the tab that was open when the project came back', () => {
    file('a');
    useWorkspace.setState({ trail: { places: [], at: -1 } });
    goTo({ momentId: 'm' });
    expect(canGoBack()).toBe(true);
    retrace(-1);
    expect(activeTab()?.params).toEqual({ path: 'a' });
  });
  it('forgets the way forward after a new jump', () => {
    file('a');
    file('b');
    retrace(-1);
    file('c');
    expect(canGoForward()).toBe(false);
  });
  it('opens a tab again that was closed since', () => {
    const a = file('a');
    file('b');
    closeTab(a);
    retrace(-1);
    expect(activeTab()?.params).toEqual({ path: 'a' });
  });
});

describe('panels', () => {
  it('opens, switches and closes', () => {
    togglePanel('right', 'watch');
    expect(s().right).toMatchObject({ open: true, panel: 'watch' });
    togglePanel('right', 'watch');
    expect(s().right.open).toBe(false);
    togglePanel('right', 'chat', true);
    togglePanel('right', 'chat', true);
    expect(s().right).toMatchObject({ open: true, panel: 'chat' });
  });
  it('comes out of focus mode when someone asks for a panel', () => {
    toggleFocusMode();
    togglePanel('right');
    expect(s().focusMode).toBe(false);
    expect(s().right.open).toBe(true);
  });
});

it('stays in one piece whatever happens', () => {
  let seed = 7;
  const pick = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  const any = () => Object.keys(s().tabs)[pick(Math.max(1, Object.keys(s().tabs).length))] ?? 'none';
  for (let i = 0; i < 4000; i++) {
    const path = `f${pick(12)}`;
    [
      () => file(path, { preview: pick(2) === 0 }),
      () => file(path, { beside: true, quietly: pick(2) === 0 }),
      () => closeTab(any()),
      () => showTab(any()),
      () => moveTab(any(), { beside: pick(2) ? 'left' : 'right' }),
      () => moveTab(any(), s().panes[pick(s().panes.length)]?.id ?? '', pick(8)),
      () => nudgeTab(pick(2) ? 1 : -1),
      () => patchTab(any(), { dirty: pick(2) === 0 }),
      () => void reopenTab(),
      () => retrace(pick(2) ? 1 : -1),
      () => goTo({ path, range: { start: { line: pick(50) + 1, column: 0 }, end: { line: 1, column: 0 } } }),
    ][pick(11)]?.();
    check();
  }
});
