/** The next thing that opens should look like the others. This finds the ones that were made another way. */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { picture, pictureNames } from './pictures';

const renderer = path.resolve(import.meta.dirname, '..');
const files = readdirSync(renderer, { recursive: true, encoding: 'utf8' })
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => /\.(tsx?|css)$/.test(file) && !/\.test\.tsx?$/.test(file));
const read = (file: string) => readFileSync(path.join(renderer, file), 'utf8');
const having = (what: RegExp) => files.filter((file) => what.test(read(file)));
const list = readFileSync(path.resolve(renderer, '../../scripts/popups.mjs'), 'utf8');

/** Dialogs that take a longer story to get to than a script can tell. They're ordinary ones otherwise. */
const NOT_IN_THE_LIST = [
  'features/agents/SignIn.tsx',
  'features/chat/swarm/Conflict.tsx',
  'features/settings/About.tsx',
];

describe('what opens over the work', () => {
  it('has a line in scripts/popups.mjs, so somebody looks at it', () => {
    const missing = having(/<(Base|Dialog)\.Content|<Dialog\b/).filter(
      (file) => !NOT_IN_THE_LIST.includes(file) && !list.includes(`'${file}'`),
    );
    expect(missing).toEqual([]);
  });
  it('has a picture on its head', () => {
    const plain = having(/<Dialog\b/).flatMap((file) =>
      read(file)
        .split(/<Dialog\b(?!\.)/)
        .slice(1)
        .filter((rest) => !/\bart=/.test(rest.slice(0, 700)))
        .map(() => file),
    );
    expect(plain).toEqual([]);
  });
  it('has the edge that goes with it, and no round corners', () => {
    const round = having(/var\(--lift\)/).flatMap((file) =>
      read(file)
        .split('}')
        .filter(
          (rule) =>
            /box-shadow: var\(--lift\)/.test(rule) && /border-radius: (?!var\(--radius-float\))/.test(rule),
        )
        .map((rule) => `${file}${rule.split('{')[0]}`),
    );
    expect(round).toEqual([]);
  });
  it('is never the browser’s own', () => {
    expect(having(/<select\b|<datalist\b|\bwindow\.(alert|confirm|prompt)\(/)).toEqual([]);
  });
});

describe('the pictures', () => {
  it.each(pictureNames)('%s fits on a head and stands on its line', (name) => {
    const { height, width, ink, middle } = picture(name);
    expect(height).toBeLessThanOrEqual(13);
    expect(width).toBeLessThanOrEqual(24);
    expect(ink).not.toBe('');
    expect(ink + middle).not.toMatch(/[^Mhvz0-9 -]/);
  });
});
