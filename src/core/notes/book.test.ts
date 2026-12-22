import { expect, test } from 'vitest';
import { type Book, emptyBook, mergeInto, readBook, type StoredNote, writeBook } from './book';

const note = (id: string, title = id, stamp = 1): StoredNote => ({
  id,
  path: 'a.ts',
  symbolId: null,
  symbolName: null,
  kind: 'why',
  title,
  body: 'A "quoted" } word {',
  author: { kind: 'you' },
  createdAt: `2026-01-0${stamp}T00:00:00.000Z`,
  updatedAt: `2026-01-0${stamp}T00:00:00.000Z`,
  done: false,
  stamp,
});
const book = (...notes: StoredNote[]): Book => {
  const made = emptyBook();
  for (const n of notes) made.notes.set(n.id, n);
  return made;
};
const titles = (b: Book) => [...b.notes.values()].map((n) => n.title).sort();

test('what is written can be read again', () => {
  const made = book(note('n1'), note('n2'));
  made.gone.set('n0', Date.now());
  const { book: back, health } = readBook(writeBook(made));
  expect(health).toBe('good');
  expect(back.notes).toEqual(made.notes);
  expect([...back.gone.keys()]).toEqual(['n0']);
});
test('a file cut off in the middle gives back every note that is whole', () => {
  const text = writeBook(book(note('n1'), note('n2'), note('n3')));
  const cut = text.slice(0, text.indexOf('"n3"') + 40);
  const { book: saved, health } = readBook(cut);
  expect(health).toBe('repaired');
  expect(titles(saved)).toEqual(['n1', 'n2']);
});
test('both sides of a git conflict are kept', () => {
  const ours = writeBook(book(note('n1'), note('n2', 'ours'))).split('\n');
  const theirs = writeBook(book(note('n1'), note('n3', 'theirs'))).split('\n');
  let start = 0;
  while (ours[start] === theirs[start]) start += 1;
  let end = 0;
  while (ours[ours.length - 1 - end] === theirs[theirs.length - 1 - end]) end += 1;
  const text = [
    ...ours.slice(0, start),
    '<<<<<<< HEAD',
    ...ours.slice(start, ours.length - end),
    '=======',
    ...theirs.slice(start, theirs.length - end),
    '>>>>>>> teammate',
    ...ours.slice(ours.length - end),
  ].join('\n');
  const { book: both, health } = readBook(text);
  expect(health).toBe('repaired');
  expect(titles(both)).toEqual(['n1', 'ours', 'theirs']);
});
test('rubbish is damaged, not a crash', () => {
  for (const text of ['\0\0\0\0', '[]', 'null', '{"notes": 4}', '{{{{', '"']) {
    expect(readBook(text).health).toBe('damaged');
  }
});
test('entries and fields from a newer version survive being saved again', () => {
  const text = JSON.stringify({
    version: 2,
    notes: [
      { ...note('n1'), mood: 'happy' },
      { id: 'n2', shape: 'something new' },
    ],
  });
  const again = writeBook(readBook(text).book);
  expect(again).toContain('"mood": "happy"');
  expect(again).toContain('something new');
});
test('merging gives the same result in any order, and removed notes stay removed', () => {
  const a = () => book(note('n1', 'old', 1), note('n2'));
  const b = () => {
    const made = book(note('n1', 'new', 2), note('n3'));
    made.gone.set('n2', 5);
    return made;
  };
  const one = a();
  mergeInto(one, b());
  const two = b();
  mergeInto(two, a());
  expect(titles(one)).toEqual(['n3', 'new']);
  expect(titles(two)).toEqual(titles(one));
  mergeInto(one, a());
  expect(titles(one)).toEqual(['n3', 'new']);
});
test('a note brought back after it was removed wins', () => {
  const removed = book();
  removed.gone.set('n1', 5);
  mergeInto(removed, book(note('n1', 'back', 6)));
  expect(titles(removed)).toEqual(['back']);
});
