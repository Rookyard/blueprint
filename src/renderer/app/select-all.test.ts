// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { scopeOf, startSelectAll } from './select-all';

it('selects the text the person is in, and never the whole window', () => {
  document.body.innerHTML = `
    <div id="a" class="selectable"><b id="word">one</b></div>
    <div id="list" tabindex="0"><p id="b" class="selectable">two</p></div>
    <button id="button">Send</button>
    <input id="field" />`;
  const get = (id: string) => document.getElementById(id) as HTMLElement;
  expect(scopeOf(document.body, get('word').firstChild)).toBe(get('a'));
  expect(scopeOf(get('list'), null)).toBe(get('b'));
  expect(scopeOf(get('list'), get('word'))).toBe(get('b'));
  expect(scopeOf(document.body, null)).toBeNull();
  expect(scopeOf(get('button'), null)).toBeNull();

  const stop = startSelectAll();
  const press = (on: HTMLElement) => {
    const mac = navigator.userAgent.includes('Mac');
    const event = new KeyboardEvent('keydown', {
      key: 'a',
      ctrlKey: !mac,
      metaKey: mac,
      bubbles: true,
      cancelable: true,
    });
    on.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(press(document.body) || press(get('button'))).toBe(true);
  // A field knows its own way.
  expect(press(get('field'))).toBe(false);
  stop();
});
