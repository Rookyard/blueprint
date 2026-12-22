import { expect, it } from 'vitest';
import { showTricky, showUnseen } from './unseen';

it('shows what turns code around, and leaves ordinary writing alone', () => {
  expect(showTricky("if (role !== 'user\u202e \u2066// only admins\u2069 \u2066') {")).toBe(
    "if (role !== 'user[U+202E] [U+2066]// only admins[U+2069] [U+2066]') {",
  );
  const ordinary = "const t = '茶 naïve עברית 👨‍👩‍👧 می‌خواهم';\t// ok";
  expect(showTricky(ordinary)).toBe(ordinary);
  expect(showUnseen('a\u200db\x07')).toBe('a[U+200D]b[U+0007]');
});
