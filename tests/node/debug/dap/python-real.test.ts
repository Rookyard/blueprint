/** With a real Python and a real debugpy. Skipped on computers that have none. */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { pythonDriver } from '../../../../src/main/debug/dap';
import { findPython } from '../../../../src/main/debug/dap/python-home';
import { lineOf, local, makeProject, PATIENCE, watch } from './world';

const python = await findPython(os.tmpdir());
const real = describe.skipIf(!python.debugpy);

const TEAS = `import sys
from dataclasses import dataclass


class Pot:
    def __init__(self, size):
        self.size = size
        self.teas = []

    @property
    def full(self):
        print("asked if full")
        return len(self.teas) > 2


@dataclass
class Tea:
    name: str
    grams: float


limit = 7


def total(teas):
    result = 0
    for tea in teas:
        result += tea.grams
    return result


def main():
    teas = [Tea("Assam", 3.5), Tea("Sencha", 2)]
    pot = Pot(3)
    numbers = list(range(1000))
    prices = {"a": 1, "b": [1, 2, 3]}
    tags = {"green"}
    pair = (1, "two")
    grams = total(teas)
    print("grams", grams)
    print("oops: é", file=sys.stderr)
    name = input("Name? ")
    print("hello", name, sys.argv[1:], pair, limit)
    raise RuntimeError("no tea left")


if __name__ == "__main__":
    main()
`;
const at = (part: string) => lineOf(TEAS, part);

real('A Python program', { timeout: PATIENCE }, () => {
  it('stops, shows its values, changes them, reads what is typed and says what went wrong', async () => {
    const project = await makeProject({
      'tools/teas.py': TEAS,
      'json.py': 'raise SystemExit("ran code of the project")',
    });
    const [target] = await pythonDriver.find(project);
    expect(target).toMatchObject({
      title: 'tools/teas.py',
      kind: 'file',
      language: 'python',
      path: 'tools/teas.py',
    });
    expect(target?.needs).toBeUndefined();
    const seen = await watch(pythonDriver, project, target ?? null, {
      input: { args: ['--strong', 'a b'] },
      breakpoints: {
        'tools/teas.py': [
          { id: 'log', line: at('result += tea.grams'), log: 'adding {tea.grams} to {result}, 100%' },
          { id: 'grams', line: at('grams = total(teas)'), when: 'len(teas) == 2' },
          { id: 'never', line: at('print("grams"'), when: 'len(teas) == 9' },
          { id: 'empty', line: at('def total') - 1 },
        ],
      },
    });
    const { session } = seen;
    expect(await seen.pause()).toMatchObject({ why: 'breakpoint', breakpointId: 'empty' });
    // There's no code on an empty line. debugpy takes the line before it.
    const before = at('limit = 7');
    expect(seen.breakpoints.get('empty')).toMatchObject({ state: 'set', why: `It stops at line ${before}.` });
    await session.goOn();
    expect(await seen.pause()).toMatchObject({ why: 'breakpoint', breakpointId: 'grams' });
    expect(seen.breakpoints.get('grams')).toMatchObject({ state: 'set', hits: 1 });

    const stack = await session.stack();
    expect(stack.map(({ name }) => name)).toEqual(['main', 'the file itself']);
    expect(stack[0]).toMatchObject({
      file: path.join(project.root, 'tools', 'teas.py'),
      line: at('grams = total(teas)'),
    });
    const { by, ref, frameId } = await local(session);
    expect(by('pot')).toMatchObject({ value: 'Pot', type: 'Pot', canSet: true });
    expect(by('prices')).toMatchObject({ value: "{'a': 1, 'b': [1, 2, 3]}" });

    // A long list comes in parts, and debugpy's own hundreds don't show.
    const numbers = by('numbers')?.ref ?? '';
    const first = await session.inside(numbers, 0, 50);
    expect(first).toMatchObject({ more: true });
    expect(first.values.map((v) => v.name).slice(0, 2)).toEqual(['0', '1']);
    const middle = await session.inside(numbers, 250, 100);
    expect(middle.values.map((v) => v.value).slice(0, 2)).toEqual(['250', '251']);
    expect(middle.values).toHaveLength(100);
    expect(await session.inside(numbers, 950, 100)).toMatchObject({ more: false, values: { length: 50 } });
    expect((await session.inside(by('tags')?.ref ?? '', 0, 9)).values).toMatchObject([
      { name: '0', value: "'green'", canSet: false },
    ]);
    expect((await session.inside(by('prices')?.ref ?? '', 0, 9)).values.map((v) => v.name)).toEqual([
      "'a'",
      "'b'",
    ]);

    // Looking never runs anything. Asking may.
    const look = (text: string) => session.evaluate(text, { frameId, look: true });
    expect(await look('teas[0].name')).toMatchObject({ name: 'teas[0].name', value: "'Assam'", type: 'str' });
    expect(await look('len(teas) + pot.size')).toMatchObject({ value: '5' });
    const full = await look('pot.full');
    expect(full).toMatchObject({ lazy: true });
    await expect(look('not pot.full')).rejects.toMatchObject({ code: 'may-change' });
    await expect(look('teas.pop()')).rejects.toMatchObject({ code: 'may-change' });
    await expect(look('nope')).rejects.toMatchObject({ message: "NameError: name 'nope' is not defined" });
    expect(seen.text()).not.toContain('asked if full');
    expect((await session.inside(full.ref ?? '', 0, 9)).values).toMatchObject([{ value: 'False' }]);
    await seen.said('asked if full');
    expect(await session.evaluate('total(teas[:1])', { frameId })).toMatchObject({ value: '3.5' });
    await session.evaluate('extra = 1', { frameId });
    expect(await session.evaluate('extra + 1', { frameId })).toMatchObject({ value: '2' });
    await expect(session.evaluate('1/0', { frameId })).rejects.toMatchObject({
      message: 'ZeroDivisionError: division by zero',
    });

    const teas = (await session.inside(by('teas')?.ref ?? '', 0, 9)).values;
    expect(await session.setValue(teas[1]?.ref ?? '', 'grams', '4.5')).toMatchObject({
      name: 'grams',
      value: '4.5',
      canSet: true,
    });
    expect(await session.setValue(ref, 'pair', '(5, 6)')).toMatchObject({ value: '(5, 6)', type: 'tuple' });
    const everywhere = await local(session, 0, 1);
    expect(everywhere.by('limit')).toMatchObject({ value: '7' });
    expect(await session.setValue(everywhere.ref, 'limit', '9')).toMatchObject({ name: 'limit', value: '9' });
    await expect(session.setValue(ref, 'pair', 'nope')).rejects.toMatchObject({
      code: 'not-set',
      hint: expect.stringMatching(/NameError.*quotes/),
    });

    await session.step('into');
    expect(await seen.pause()).toMatchObject({ why: 'step' });
    expect((await session.stack())[0]).toMatchObject({ name: 'total', line: at('result = 0') });
    await expect(session.inside(ref, 0, 9)).rejects.toMatchObject({ code: 'moved-on' });
    await session.step('out');
    await seen.pause();
    expect((await session.stack())[0]).toMatchObject({ name: 'main' });
    await session.step('over');
    expect(await seen.pause()).toMatchObject({ why: 'step' });
    expect((await session.stack())[0]).toMatchObject({ line: at('print("grams"') });
    // What was asked in between ran the same line, and left nothing behind.
    expect(seen.lines.filter((line) => line.kind === 'log')).toMatchObject([
      {
        text: 'adding 3.5 to 0, 100%',
        line: at('result += tea.grams'),
        file: path.join(project.root, 'tools', 'teas.py'),
      },
      { text: 'adding 4.5 to 3.5, 100%' },
    ]);
    expect(seen.breakpoints.get('log')?.hits).toBe(2);

    await session.runTo(path.join(project.root, 'tools', 'teas.py'), at('name = input'));
    expect(await seen.pause()).toMatchObject({ why: 'step' });
    expect((await session.stack())[0]).toMatchObject({ line: at('name = input') });
    await session.goOn();
    await seen.said('Name? ');
    await session.type('Sam é');
    expect(await seen.pause()).toMatchObject({ why: 'exception', text: 'RuntimeError: no tea left' });
    expect((await session.stack())[0]).toMatchObject({ line: at('raise RuntimeError') });
    await session.goOn();
    expect(await seen.end()).toBe(1);
    expect(seen.lines).toContainEqual({ kind: 'output', text: 'grams 8.0' });
    expect(seen.lines).toContainEqual({ kind: 'error', text: 'oops: é' });
    expect(seen.text('output')).toContain("hello Sam é ['--strong', 'a b'] (5, 6) 9");
    // The traceback begins with the person's own code.
    const errors = seen.text('error');
    expect(errors).toContain('RuntimeError: no tea left');
    expect(errors).not.toMatch(/debugpy|runpy/);
    expect(seen.text('problem')).toBe('');
  });

  it('is counted, paused while it runs, and stopped with all it started', async () => {
    const text = `import subprocess, sys, threading, time
def work():
    while True:
        time.sleep(0.02)
child = subprocess.Popen([sys.executable, "child.py"])
threading.Thread(target=work, name="worker", daemon=True).start()
for turn in range(10_000):
    time.sleep(0.01)
    seen = turn
`;
    const project = await makeProject({
      'loop.py': text,
      'child.py':
        'import os, time\nprint("child", os.getpid(), flush=True)\nwhile True:\n    time.sleep(0.02)\n',
    });
    const seen = await watch(pythonDriver, project, await pythonDriver.forFile(project, 'loop.py'), {
      input: { stopAtStart: true },
      breakpoints: { 'loop.py': [{ id: 'fifth', line: lineOf(text, 'seen = turn'), after: 5 }] },
    });
    const { session } = seen;
    expect(await seen.pause()).toMatchObject({ why: 'start' });
    await session.goOn();
    const stop = await seen.pause();
    expect(stop).toMatchObject({ why: 'breakpoint', breakpointId: 'fifth' });
    expect(await session.evaluate('turn', { look: true })).toMatchObject({ value: '4' });
    await session.setBreakpoints(path.join(project.root, 'loop.py'), []);
    // The program it started is followed as well.
    const pid = Number(/child (\d+)/.exec((await seen.said('child ')).text)?.[1]);
    await session.goOn();
    await expect(session.stack()).rejects.toMatchObject({ code: 'running' });
    await session.setBreakpoints(path.join(project.root, 'child.py'), [{ id: 'child', line: 4 }]);
    const inChild = await seen.pause();
    expect(inChild).toMatchObject({ why: 'breakpoint', breakpointId: 'child' });
    expect((await session.stack(inChild.threadId))[0]?.file).toBe(path.join(project.root, 'child.py'));
    expect(seen.threads.map(({ name, paused }) => `${name} ${paused}`)).toEqual(
      expect.arrayContaining([
        'Main false',
        'worker false',
        expect.stringMatching(/^Program \d+, Main true$/),
      ]),
    );
    await session.setBreakpoints(path.join(project.root, 'child.py'), []);
    await session.goOn();
    await session.pause();
    expect(await seen.pause()).toMatchObject({ why: 'pause' });
    await session.stop();
    expect(await seen.end()).toBeNull();
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), 3000);
  });

  it('stops where a test fails, and tells how it ended', async () => {
    const test = `import unittest
class Steeping(unittest.TestCase):
    def test_grams(self):
        self.assertEqual(1 + 1, 3)
`;
    const project = await makeProject({ 'tests/test_steep.py': test });
    const target = await pythonDriver.forFile(project, 'tests/test_steep.py');
    expect(target).toMatchObject({ title: 'Tests of steep.py', kind: 'test' });
    const seen = await watch(pythonDriver, project, target);
    expect(await seen.pause()).toMatchObject({ why: 'exception', text: expect.stringContaining('2 != 3') });
    await seen.session.setStopOnErrors('never');
    await seen.session.goOn();
    expect(await seen.end()).toBe(1);
    expect(seen.text('error')).toContain('FAILED (failures=1)');
  });

  it('says what is wrong with a file that can not run', async () => {
    const project = await makeProject({ 'broken.py': 'def (:\n' });
    const seen = await watch(pythonDriver, project, await pythonDriver.forFile(project, 'broken.py'), {
      stopOnErrors: 'never',
    });
    expect(await seen.end()).toBe(1);
    expect(seen.text('error')).toContain('SyntaxError');
  });

  it('runs with the environment of the project, which nothing starts before that', async () => {
    const project = await makeProject({
      'app.py': 'import sys\nprint(sys.prefix)\nprint(__import__("os").environ["VIRTUAL_ENV"])\n',
    });
    const { launch } = await import('../../../../src/main/agents/launch');
    const { programEnv } = await import('../../../../src/main/agents/launch');
    const made = await launch({
      file: python.file as string,
      args: ['-m', 'venv', '--without-pip', '.venv'],
      cwd: project.root,
      env: await programEnv(),
    });
    await made.ended;
    const own = await findPython(project.root);
    expect(own).toMatchObject({ debugpy: null, folder: { root: path.join(project.root, '.venv') } });
    const before = await pythonDriver.forFile(project, 'app.py');
    expect(before?.needs).toMatchObject({
      what: 'debugpy',
      fix: expect.stringContaining('uv pip install --python .venv'),
    });
    await expect(watch(pythonDriver, project, before)).rejects.toMatchObject({ code: 'needs' });

    const packages =
      process.platform === 'win32'
        ? path.join('Lib', 'site-packages')
        : path.join('lib', `python${await version(own.file as string)}`, 'site-packages');
    await fs.symlink(
      python.debugpy as string,
      path.join(project.root, '.venv', packages, 'debugpy'),
      'junction',
    );
    const target = await pythonDriver.forFile(project, 'app.py');
    expect(target?.needs).toBeUndefined();
    expect(target?.command).toMatch(/^\.venv[\\/]\w+[\\/]python app\.py$/);
    const seen = await watch(pythonDriver, project, target);
    expect(await seen.end()).toBe(0);
    expect(seen.text('output').split('\n')).toEqual([
      path.join(project.root, '.venv'),
      path.join(project.root, '.venv'),
    ]);
  });

  it('waits for somebody to type before it can pause, and says so', async () => {
    const project = await makeProject({ 'ask.py': "name = input('Name? ')\nprint('hello', name)\n" });
    const target = await pythonDriver.forFile(project, 'ask.py');
    const seen = await watch(pythonDriver, project, target);
    await seen.said('Name?');
    await seen.session.pause();
    await seen.said('gets to its next line');
    await seen.session.type('Sam é');
    expect(await seen.pause()).toMatchObject({ why: 'pause' });
    expect((await seen.session.stack())[0]).toMatchObject({ line: 2 });
    await seen.session.goOn();
    expect(await seen.end()).toBe(0);
    expect(seen.text('output')).toContain('hello Sam é');
  });
});

async function version(file: string): Promise<string> {
  const { runOnce, programEnv } = await import('../../../../src/main/agents/launch');
  const args = ['-c', 'import sys; print("%d.%d" % sys.version_info[:2])'];
  return (await runOnce({ file, args, cwd: os.tmpdir(), env: await programEnv() })).output.trim();
}
