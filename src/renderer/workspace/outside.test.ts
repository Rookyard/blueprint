import { expect, it } from 'vitest';
import { sortOutside } from './outside';

it('finds files of the project among those dropped from another program', () => {
  const known = ['src/App.tsx', 'README.md'];
  expect(
    sortOutside(
      ['c:\\Work\\Kettle\\SRC\\App.tsx', 'C:\\work\\kettle-2\\README.md', 'D:\\cat.png'],
      'C:\\work\\kettle',
      known,
    ),
  ).toEqual({ inside: ['src/App.tsx'], outside: ['README.md', 'cat.png'] });
  expect(sortOutside(['/home/sam/kettle/README.md'], '/home/sam/kettle/', known).inside).toEqual([
    'README.md',
  ]);
  // Not on the list, such as a folder or an ignored file.
  expect(sortOutside(['/home/sam/kettle/src'], '/home/sam/kettle', known).outside).toEqual(['src']);
});
