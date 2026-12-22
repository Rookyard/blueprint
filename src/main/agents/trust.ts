/**
 * Projects someone said yes to, so they aren't asked again. The answer is for what the project held at
 * that moment: when that changes, the question comes back.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import type { Folder } from '../../core/platform';
import { JsonFile } from '../json-file';

export interface Trust {
  has(root: string, contents: string): Promise<boolean>;
  add(root: string, contents: string): Promise<void>;
}

const MOST = 500;
const mark = (root: string, contents: string) =>
  createHash('sha256')
    .update(JSON.stringify([path.resolve(root), contents]))
    .digest('hex');

export function trustBook(data: Folder, name = 'trusted-projects.json'): Trust {
  const file = new JsonFile<string[]>(data, name, (raw) =>
    z.array(z.string()).parse(raw ?? []),
  );
  return {
    has: async (root, contents) => (await file.read()).includes(mark(root, contents)),
    add: async (root, contents) => {
      const one = mark(root, contents);
      const all = await file.read();
      if (!all.includes(one)) await file.write([...all, one].slice(-MOST));
    },
  };
}
