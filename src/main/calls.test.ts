import { describe, expect, it } from 'vitest';
import { checkCall } from './calls';

describe('what the window may call', () => {
  it('lets ordinary calls through as they are', () => {
    const args = [{ name: 'Sam', nested: [1, null, true, undefined] }];
    expect(checkCall('settings', 'update', args)).toEqual({ domain: 'settings', method: 'update', args });
  });
  it.each([
    // These exist on the services, for the main process only.
    ['terminal', 'start'],
    ['terminal', 'closeAll'],
    ['projects', 'need'],
    ['projects', 'start'],
    ['settings', 'put'],
    ['agents', 'setAgents'],
    // And these are what an attacker would try.
    ['files', 'constructor'],
    ['files', '__proto__'],
    ['files', 'toString'],
    ['__proto__', 'toString'],
    ['constructor', 'name'],
    ['nothing', 'get'],
  ])('refuses %s.%s', (domain, method) => {
    expect(() => checkCall(domain, method, [])).toThrow(/There's no/);
  });
  it('refuses anything but plain values', () => {
    const bad = [
      [new Date()],
      [new Map()],
      [new Uint8Array(4)],
      [() => {}],
      [JSON.parse('{"__proto__":{"admin":true}}')],
      [{ a: { constructor: 1 } }],
      Array.from({ length: 9 }),
      [Array.from({ length: 30 }).reduce((inner) => [inner], [])],
    ];
    for (const args of bad) expect(() => checkCall('files', 'read', args)).toThrow();
    expect(() => checkCall('files', 'read', 'a.ts')).toThrow('malformed');
    expect(() => checkCall(['files'], 'read', [])).toThrow('malformed');
  });
});
