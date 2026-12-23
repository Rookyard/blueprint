/**
 * What every language has to get right, whatever else it can do. A language in `table.ts` without a
 * `sample.ts` in its folder fails here.
 *   BENCH=1 npx vitest run src/core/analysis/checklist.test.ts -t speed --silent=false
 *   BENCH=rust ...   only one of them
 */
import { describe, expect, it } from 'vitest';
import type { LanguageId } from '../../shared';
import { languageCalled, languageOf } from './languages';
import type { Sample } from './sample';
import { LANGUAGES } from './table';
import { readProject } from './testing';
import { touchedIn } from './touched';

const written = import.meta.glob<{ sample?: Sample; samples?: Partial<Record<LanguageId, Sample>> }>(
  './*/sample.ts',
  {
    eager: true,
  },
);
function sampleOf(id: LanguageId): Sample | undefined {
  for (const [path, { sample, samples }] of Object.entries(written)) {
    if (samples?.[id]) return samples[id];
    if (sample && path === `./${id}/sample.ts`) return sample;
  }
  return undefined;
}
const change = (
  files: Record<string, string>,
  { path, from, to }: { path: string; from: string; to: string },
) => {
  const text = files[path] ?? '';
  expect(text, `${path} holds what is changed`).toContain(from);
  return text.replace(from, () => to);
};

describe.each(LANGUAGES.map(({ id, title }) => ({ id, title, sample: sampleOf(id) })))(
  '$title',
  ({ id, title, sample }) => {
    it('has a sample', () => {
      expect(sample, `src/core/analysis/${id}/sample.ts`).toBeDefined();
      expect(title).not.toBe(id);
    });
    if (!sample) return;

    it('finds boxes, and says what they are', async () => {
      const graph = await readProject(sample.files).service.get();
      const boxes = Object.values(graph.symbols).filter((box) => box.kind !== 'file');
      expect(boxes.map((box) => box.id).sort()).toEqual(Object.keys(sample.boxes).sort());
      for (const [box, is] of Object.entries(sample.boxes)) expect(graph.symbols[box], box).toMatchObject(is);
      for (const file of Object.values(graph.files)) {
        expect(file.problem, file.path).toBeUndefined();
        expect(file.language).toBe(languageOf(file.path, sample.files[file.path]));
      }
      // A name is where it says it is, or jumping there would miss.
      for (const { path, name, nameRange } of boxes) {
        const line = sample.files[path]?.split('\n')[nameRange.start.line - 1] ?? '';
        const said = line.slice(nameRange.start.column, nameRange.end.column);
        // `addItem:count:` is found by its first word.
        expect(name.endsWith(said) || name.includes(`${said}:`), `${path} ${name}`).toBe(true);
      }
    });

    it('follows calls into other files, and lets go of them when the file goes', async () => {
      const project = readProject(sample.files);
      expect(await project.wires()).toEqual([...sample.wires].sort());
      const across = sample.wires
        .map((wire) => wire.split(' '))
        .find(([from, , to]) => from?.split('#')[0] !== to?.split('#')[0]);
      const [gone = ''] = across?.[2]?.split('#') ?? [];
      expect(gone, 'one wire leads into another file').not.toBe('');
      await project.write({ [gone]: null });
      expect((await project.wires()).filter((wire) => wire.includes(gone))).toEqual([]);
      await project.write({ [gone]: sample.files[gone] ?? '' });
      expect(await project.wires()).toEqual([...sample.wires].sort());
      // A change inside of a function leaves the wires of everything around it alone.
      await project.write({ [sample.edit.path]: change(sample.files, sample.edit) });
      expect(await project.wires()).toEqual([...sample.wires].sort());
    });

    it('keeps what it had while someone is in the middle of a line', async () => {
      const project = readProject(sample.files);
      const before = await project.boxes();
      await project.write({ [sample.half.path]: change(sample.files, sample.half) });
      const graph = await project.service.get();
      expect(graph.files[sample.half.path]?.problem).toMatch(/^Line \d+: /);
      expect(await project.boxes()).toEqual(before);
      expect(await project.wires()).toEqual([...sample.wires].sort());
      await project.write({ [sample.half.path]: sample.files[sample.half.path] ?? '' });
      expect((await project.service.get()).files[sample.half.path]?.problem).toBeUndefined();
    });

    it('knows which functions a change touched', async () => {
      const { path, touched } = sample.edit;
      const text = sample.files[path] ?? '';
      const names = async (before: string | null, after: string | null) =>
        (await touchedIn(path, before, after)).map((one) => `${one.change} ${one.name}`).sort();
      expect(await names(text, change(sample.files, sample.edit))).toEqual(
        touched.map((name) => `changed ${name}`),
      );
      // Other line ends and more room between things are no change.
      expect(await names(text, text.replaceAll('\n', '\r\n'))).toEqual([]);
      const own = Object.keys(sample.boxes).filter((box) => box.startsWith(`${path}#`));
      expect(await names(null, text)).toHaveLength(own.length);
      expect((await names(text, null)).every((name) => name.startsWith('removed '))).toBe(true);
    });

    it('takes a function apart', async () => {
      const parts = await readProject(sample.files).service.parts(sample.parts.id);
      expect(parts.map((part) => `${part.kind}: ${part.label}`)).toEqual(sample.parts.are);
    });

    it('gets through anything', async () => {
      const [path = '', text = ''] =
        Object.entries(sample.files).find(([name]) => languageOf(name) === id) ?? [];
      const { service } = readProject({ [path]: '' });
      for (let at = 0; at < text.length; at += 17) {
        await service.parseText(path, text.slice(0, at));
        await touchedIn(path, text, text.slice(at));
      }
      await service.parseText(path, '\u0000\uFFFD{{{((('.repeat(50));
      await service.parseText(path, `${'('.repeat(3000)}${')'.repeat(3000)}`);
    });
  },
);

const bench = process.env.BENCH ?? '';
describe.skipIf(!bench)('speed', () => {
  const some = LANGUAGES.filter(({ id }) => bench === '1' || bench === id);
  it.each(some.map(({ id }) => id))(
    'reads 5,000 files of %s',
    async (id) => {
      const sample = sampleOf(id);
      if (!sample) return;
      const settings = Object.entries(sample.files).filter(([path]) => languageOf(path) === 'other');
      const files: Record<string, string> = Object.fromEntries(settings);
      const paths: string[] = [];
      for (let i = 0; i < 5000; i++) {
        const others = [i + 1, i + 7, (i * 13) % 5000].filter((n) => n < 5000 && n !== i);
        const { path, text } = sample.many(i, others);
        files[path] = text;
        paths.push(path);
      }
      const project = readProject(files);
      // The longest time nothing else in the same process could run.
      let last = performance.now();
      let longest = 0;
      const beat = setInterval(() => {
        longest = Math.max(longest, performance.now() - last);
        last = performance.now();
      }, 1);
      const start = performance.now();
      const graph = await project.service.get();
      const ready = performance.now() - start;
      clearInterval(beat);
      const leaf = paths[4001] ?? '';
      const again = async (text: string) => {
        const at = performance.now();
        await project.write({ [leaf]: text });
        return `${Math.round(performance.now() - at)} ms`;
      };
      console.log(languageCalled(id)?.title, {
        boxes: Object.keys(graph.symbols).length,
        wires: Object.keys(graph.wires).length,
        ready: `${Math.round(ready)} ms`,
        'longest pause': `${Math.round(longest)} ms`,
        'edit in a function': await again(files[leaf]?.replace('count + 1', 'count + 2') ?? ''),
        'new function': await again(`${files[leaf]}\n${sample.many(6001, []).text}`),
      });
      expect(ready).toBeLessThan(120_000);
    },
    180_000,
  );
});
