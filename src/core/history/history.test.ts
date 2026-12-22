import { expect, test } from 'vitest';
import { openMemoryProject } from '../testing/project';

test('going back restores the file and keeps what was there in the timeline', async () => {
  const { project } = await openMemoryProject({ 'a.txt': 'one\n' });
  const save = async (text: string) => {
    const { hash } = await project.files.read('a.txt');
    expect((await project.files.save({ path: 'a.txt', text, baseHash: hash })).ok).toBe(true);
  };
  await save('two\n');
  await save('three\n');
  const { moments } = await project.history.list({});
  const first = moments.at(-1);
  if (!first) throw new Error('no first moment');
  const plan = await project.history.planGoBack({
    momentId: first.id,
    side: 'after',
    scope: { kind: 'project' },
  });
  expect(plan.yourLaterEdits.length).toBe(2);
  await project.history.goBack(plan.id);
  expect((await project.files.read('a.txt')).text).toBe('one\n');
  const safety = (await project.history.list({})).moments.find((m) => m.kind === 'safety');
  expect((await project.history.fileAt(safety?.id ?? '', 'a.txt', 'after')).text).toBe('three\n');
});
