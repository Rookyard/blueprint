import { expect, it } from 'vitest';
import { readHours24 } from './date-habits';

const answer = (format: string) =>
  `\r\nHKEY_CURRENT_USER\\Control Panel\\International\r\n    sShortTime    REG_SZ    ${format}\r\n\r\n`;

it('reads whether Windows shows 12 or 24 hours', () => {
  expect(readHours24(answer('h:mm tt'))).toBe(false);
  expect(readHours24(answer('HH:mm'))).toBe(true);
  expect(readHours24(answer("H' h 'mm"))).toBe(true);
  expect(readHours24('ERROR: The system was unable to find the specified registry key or value.')).toBe(
    undefined,
  );
});
