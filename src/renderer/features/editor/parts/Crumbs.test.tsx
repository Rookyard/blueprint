// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { Session } from '../view/session';
import { Crumbs } from './Crumbs';

afterEach(cleanup);
const steps = (path: string) => {
  render(<Crumbs session={{ path } as Session} inside={[]} />);
  return within(screen.getByRole('navigation')).getAllByRole('button');
};

it('shows every folder of an ordinary path', () => {
  expect(steps('src/lib/tea/steep.ts').map((b) => b.textContent)).toEqual(['src', 'lib', 'tea', 'steep.ts']);
});
it('folds the middle of a long one, and says what is in there', () => {
  const all = steps('src/main/java/com/acme/billing/Invoice.java');
  expect(all.map((b) => b.textContent)).toEqual(['src', '…', 'billing', 'Invoice.java']);
  expect(all[1]?.getAttribute('aria-label')).toBe('main, java, com, acme');
});
