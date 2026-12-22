// @vitest-environment happy-dom
import { render } from '@testing-library/react';
import { expect, test } from 'vitest';
import { Plain } from './Plain';

const html = (text: string) => render(<Plain text={text} />).container.innerHTML;
test('words between ticks are code, and everything else stays as it was written', () => {
  expect(html('Calls `done` once, then `reset`.')).toBe(
    'Calls <code>done</code> once, then <code>reset</code>.',
  );
  expect(html('Nothing <b>special</b> here')).toBe('Nothing &lt;b&gt;special&lt;/b&gt; here');
  expect(html("One ` alone isn't a pair")).toBe("One ` alone isn't a pair");
});
