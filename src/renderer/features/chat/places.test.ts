import { describe, expect, it } from 'vitest';
import { readPlace, wordsAndPlaces } from './places';

const files = ['src/App.tsx', 'src/lib/steep.ts', 'src/index.ts', 'test/index.ts', 'package.json'];
const read = (text: string, root?: string) => readPlace(text, files, root);

describe('places in a message', () => {
  it('are read the many ways agents write them', () => {
    expect(read('src/App.tsx')).toEqual({ path: 'src/App.tsx' });
    expect(read('./src/App.tsx:20')).toMatchObject({ path: 'src/App.tsx', line: 20 });
    expect(read('src/App.tsx:20:5')).toMatchObject({ path: 'src/App.tsx', line: 20 });
    expect(read('src/App.tsx:20-31')).toMatchObject({ path: 'src/App.tsx', line: 20, end: 31 });
    expect(read('src/App.tsx#L20')).toMatchObject({ path: 'src/App.tsx', line: 20 });
    expect(read('src/App.tsx#L20-L31')).toMatchObject({ path: 'src/App.tsx', line: 20, end: 31 });
    expect(read('src\\lib\\steep.ts:3')).toMatchObject({ path: 'src/lib/steep.ts', line: 3 });
    expect(read('steep.ts')).toMatchObject({ path: 'src/lib/steep.ts' });
    expect(read('C:\\Work\\tea\\src\\App.tsx:7', 'c:\\work\\tea')).toMatchObject({
      path: 'src/App.tsx',
      line: 7,
    });
    expect(read('/home/sam/tea/src/App.tsx:7', '/home/sam/tea')).toMatchObject({
      path: 'src/App.tsx',
      line: 7,
    });
  });
  it("are nothing when the project doesn't have the file, or has several with that name", () => {
    for (const text of ['src/Other.tsx', 'index.ts', 'node.js', '12', '', ':3', 'steep']) {
      expect(read(text)).toBeNull();
    }
  });
  it('are found in a sentence, and the sentence stays the same', () => {
    const text = 'See src/App.tsx:8, (src/lib/steep.ts) and package.json. It takes 2.5 s, e.g. now.';
    const pieces = wordsAndPlaces(text);
    expect(pieces.map((p) => p.text).join('')).toBe(text);
    const places = pieces.filter((p) => p.place && read(p.text)).map((p) => p.text);
    expect(places).toEqual(['src/App.tsx:8', 'src/lib/steep.ts', 'package.json']);
  });
});
