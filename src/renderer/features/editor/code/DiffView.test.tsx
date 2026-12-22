// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { DiffView } from './DiffView';

afterEach(cleanup);

it('shows one changed line when the old version has Windows line endings and the new one does not', () => {
  const { rerender } = render(<DiffView path="a.txt" before={'a\r\nb\r\nc\r\n'} after={'a\nB\nc\n'} />);
  expect(screen.getByLabelText('Changes in a.txt: 1 added, 1 removed')).toBeTruthy();
  rerender(<DiffView path="a.txt" before={'a\r\nb\r\n'} after={'a\nb\n'} />);
  expect(screen.getByText('Only the line endings changed.')).toBeTruthy();
});
