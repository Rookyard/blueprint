import { expect, it } from 'vitest';
import { pictureOf } from './picture';

it('turns a picture into an address, byte for byte', () => {
  const bytes = Uint8Array.from({ length: 100_000 }, (_, i) => (i * 7) % 256);
  const address = pictureOf('art/tea.PNG', bytes) ?? '';
  expect(address.startsWith('data:image/png;base64,')).toBe(true);
  expect([...Buffer.from(address.split(',')[1] ?? '', 'base64')]).toEqual([...bytes]);
});
it('leaves other files alone', () => {
  expect(pictureOf('src/tea.wasm', new Uint8Array(4))).toBeUndefined();
});
