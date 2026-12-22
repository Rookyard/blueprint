import { expect, test } from 'vitest';
import { readPartialTexts } from './partial-json';

const value = {
  file_path: 'C:\\work\\cart.ts',
  replace_all: false,
  edits: [{ a: '}"', b: [1, 2] }],
  content: 'const a = "x";\n\tif (a) {}\u00e9 \ud83c\udf75 \\n done',
};

test('every beginning of a message reads without a mistake, and only ever grows', () => {
  const json = JSON.stringify(value).replace('\u00e9', '\\u00e9').replace('\ud83c\udf75', '\\ud83c\\udf75');
  let before = '';
  for (let end = 0; end <= json.length; end++) {
    const { content, file_path } = readPartialTexts(json.slice(0, end));
    if (file_path?.whole) expect(file_path.text).toBe(value.file_path);
    const text = content?.text ?? '';
    expect(value.content.startsWith(text)).toBe(true);
    expect(text.length).toBeGreaterThanOrEqual(before.length);
    before = text;
  }
  expect(readPartialTexts(json)).toEqual({
    file_path: { text: value.file_path, whole: true },
    content: { text: value.content, whole: true },
  });
});
test('nonsense gives nothing', () => {
  for (const text of ['', '[]', '{', '{"', '{"a', '{"a":', '{]]', '"x"', '{"a":}']) {
    expect(() => readPartialTexts(text)).not.toThrow();
  }
});
