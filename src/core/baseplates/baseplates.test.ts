import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readProject } from '../analysis/testing';
import { baseplates, filesOf, ignoreFor, packageName } from '.';

const all = baseplates();

describe('baseplates', () => {
  it('are all on the list', () => {
    const folders = readdirSync(path.resolve(import.meta.dirname, '../../../resources/baseplates'));
    expect(all.map((plate) => plate.id).sort()).toEqual(folders.sort());
  });
  it.each(all.map((plate) => [plate.id, plate] as const))('%s has what every one has', (id, plate) => {
    const files = filesOf(id, 'Bird book') ?? {};
    expect(Object.keys(files).sort()).toEqual([...plate.files].sort());
    expect(plate.files).toContain('.gitignore');
    expect(plate.files.length).toBeLessThanOrEqual(10);
    // Rust and Zig keep a test in the file it's about.
    expect(
      plate.files.some((file) => /test/i.test(file)) ||
        /^\s*#\[test\]|^test "/m.test(Object.values(files).join('\n')),
    ).toBe(true);
    expect(files['README.md']).toMatch(/^# Bird book\n\n[\s\S]{80,1200}$/);
    for (const [file, text] of Object.entries(files)) {
      expect(text, file).not.toMatch(/__(title|text|html|kebab|snake)__/);
      expect(text, file).not.toContain('\r');
      expect(text.endsWith('\n') && !text.endsWith('\n\n'), `${file} ends with one line`).toBe(true);
      // Every file the README names is there.
      if (file !== 'README.md') continue;
      for (const [, named = ''] of text.matchAll(/`([\w./]+\.\w+)`/g))
        expect(
          plate.files.some((one) => one === named || one.endsWith(`/${named}`)),
          named,
        ).toBe(true);
    }
  });
  it.each(all.map((plate) => [plate.id, plate] as const))(
    '%s is a blueprint from the start',
    async (id, plate) => {
      const project = readProject(filesOf(id, 'Bird book') ?? {});
      const graph = await project.service.get();
      const files = Object.values(graph.files);
      expect(files.filter((file) => file.problem).map((file) => `${file.path}: ${file.problem}`)).toEqual([]);
      expect(files.some((file) => file.language === plate.language)).toBe(true);
      expect(Object.values(graph.symbols).filter((box) => box.kind !== 'file').length).toBeGreaterThan(1);
      const wires = Object.values(graph.wires).filter((wire) => wire.kind === 'calls');
      expect(wires.length).toBeGreaterThan(0);
      // The program and what does the work are in two files, and the wire between them is there.
      const fileOf = (box: string) => box.split('#')[0];
      expect(wires.some((wire) => fileOf(wire.from) !== fileOf(wire.to))).toBe(true);
    },
  );
  it('fits any name a folder can have', () => {
    expect(packageName('Bird book')).toBe('bird-book');
    expect(packageName('Müller & Söhne')).toBe('muller-sohne');
    expect(packageName('2048')).toBe('app-2048');
    expect(packageName('鳥の本')).toBe('my-app');
    expect(packageName('test')).toBe('test-app');
    expect(packageName('--')).toBe('my-app');
    const page = filesOf('html', "Tom & Jerry's $& `list`")?.['index.html'];
    expect(page).toContain("<title>Tom &amp; Jerry's $&amp; `list`</title>");
    expect(filesOf('html', 'a_b')?.['README.md']).toMatch(/^# a\\_b\n/);
  });
  it('leaves only what git should skip when nobody wants one', () => {
    expect(Object.keys(ignoreFor('rust', 'x') ?? {})).toEqual(['.gitignore']);
    expect(filesOf('../sample', 'x')).toBeNull();
    expect(ignoreFor('__proto__', 'x')).toBeNull();
  });
});
