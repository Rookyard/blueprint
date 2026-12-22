import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { DiskFolder } from '../platform/disk';
import { trustBook } from './trust';

let home = '';
afterEach(() => rm(home, { recursive: true, force: true }));

test('a yes holds for one project, exactly as it was, also after a restart', async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'trust '));
  const book = trustBook(new DiskFolder(home));
  expect(await book.has('/work/shop', 'hooks')).toBe(false);
  await book.add('/work/shop', 'hooks');
  await book.add('/work/shop', 'hooks');
  const later = trustBook(new DiskFolder(home));
  expect(await later.has('/work/shop/', 'hooks')).toBe(true);
  expect(await later.has('/work/shop', 'other hooks')).toBe(false);
  expect(await later.has('/work/shop2', 'hooks')).toBe(false);
});
