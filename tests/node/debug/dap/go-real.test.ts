/** With a real Go and a real Delve. Skipped on computers that have none. */
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { goDriver } from '../../../../src/main/debug/dap';
import { findGo } from '../../../../src/main/debug/dap/go-home';
import { lineOf, local, makeProject, watch } from './world';

const { go, dlv } = await findGo();
const real = describe.skipIf(!go || !dlv);
/** The first build of a day compiles Go's own packages too. */
const PATIENCE = 120_000;

const MAIN = `package main

import (
	"bufio"
	"errors"
	"fmt"
	"os"
	"time"

	"example.com/teas/steep"
)

var limit = 7

func worker(id int, jobs <-chan int, done chan<- bool) {
	for job := range jobs {
		fmt.Println("job", id, job)
	}
	done <- true
}

func main() {
	teas := []steep.Tea{{Name: "Assam", Grams: 3.5}, {Name: "Sencha", Grams: 2}}
	prices := map[string]int{"a": 1, "b": 2}
	numbers := make([]int, 1000)
	jobs := make(chan int, 3)
	done := make(chan bool)
	go worker(1, jobs, done)
	jobs <- 1
	total := steep.Total(teas)
	fmt.Println("total", total, len(numbers), prices, teas[0].Label())
	fmt.Fprintln(os.Stderr, "oops: é", limit)
	close(jobs)
	<-done
	fmt.Print("Name? ")
	name, _ := bufio.NewReader(os.Stdin).ReadString('\\n')
	fmt.Println("hello", name, os.Args[1:])
	time.Sleep(time.Millisecond)
	panic(errors.New("no tea left"))
}
`;
const STEEP = `package steep

import "fmt"

type Tea struct {
	Name  string
	Grams float64
}

func (t Tea) Label() string { return fmt.Sprintf("%s (%.1f)", t.Name, t.Grams) }

func Total(teas []Tea) float64 {
	result := 0.0
	for _, tea := range teas {
		result += tea.Grams
	}
	return result
}
`;
const STEEP_TEST = `package steep

import "testing"

func TestTotal(t *testing.T) {
	if got := Total([]Tea{{Grams: 2}}); got != 2 {
		t.Fatal(got)
	}
}

func TestLabel(t *testing.T) {
	t.Log(Tea{Name: "Oolong"}.Label())
}
`;
const files = {
  'go.mod': 'module example.com/teas\n\ngo 1.21\n',
  'cmd/teas/main.go': MAIN,
  'steep/steep.go': STEEP,
  'steep/steep_test.go': STEEP_TEST,
};
const main = (part: string) => lineOf(MAIN, part);

real('A Go program', { timeout: PATIENCE }, () => {
  it('stops, shows its values, changes them, reads what is typed and says what went wrong', async () => {
    const project = await makeProject(files);
    const [target, tests] = await goDriver.find(project);
    expect(target).toMatchObject({ title: 'go run ./cmd/teas', language: 'go', path: 'cmd/teas/main.go' });
    expect(target?.needs).toBeUndefined();
    expect(tests).toMatchObject({ title: 'Tests of steep', kind: 'test', command: 'go test -v ./steep' });
    const file = path.join(project.root, 'cmd', 'teas', 'main.go');
    const seen = await watch(goDriver, project, target ?? null, {
      input: { args: ['--strong', 'a b'], stopAtStart: true },
      breakpoints: {
        'cmd/teas/main.go': [
          { id: 'total', line: main('total := '), when: 'len(teas) == 2' },
          { id: 'comment', line: 2 },
          { id: 'typo', line: main('close(jobs)'), when: 'nope(' },
        ],
        'steep/steep.go': [
          { id: 'log', line: lineOf(STEEP, 'result += '), log: 'adding {tea.Grams} to {result}, 100%' },
        ],
      },
    });
    const { session } = seen;
    expect(await seen.pause()).toMatchObject({ why: 'start' });
    expect((await session.stack())[0]).toMatchObject({ name: 'main.main', file, line: main('func main') });
    expect(seen.breakpoints.get('comment')).toMatchObject({
      state: 'never',
      why: expect.stringContaining('no code'),
    });
    expect(seen.breakpoints.get('typo')).toMatchObject({
      state: 'never',
      why: expect.stringContaining('condition'),
    });
    await session.goOn();
    expect(await seen.pause()).toMatchObject({ why: 'breakpoint', breakpointId: 'total' });
    expect(seen.threads.map(({ name }) => name)).toEqual(expect.arrayContaining(['Goroutine 1, main.main']));
    const stack = await session.stack();
    expect(stack.map(({ name, system }) => `${name} ${system}`)).toEqual([
      'main.main false',
      'runtime.main true',
      'runtime.goexit true',
    ]);

    const { by, frameId } = await local(session);
    expect(by('prices')).toMatchObject({ value: '["a": 1, "b": 2]', type: 'map[string]int', size: 2 });
    expect(by('numbers')).toMatchObject({ size: 1000, value: expect.stringMatching(/^\[0,0/) });
    const numbers = by('numbers')?.ref ?? '';
    const middle = await session.inside(numbers, 250, 100);
    expect(middle.values.map((v) => v.name).slice(0, 2)).toEqual(['250', '251']);
    expect(middle).toMatchObject({ more: true, values: { length: 100 } });
    expect(await session.inside(numbers, 950, 100)).toMatchObject({ more: false, values: { length: 50 } });
    expect((await session.inside(by('prices')?.ref ?? '', 0, 9)).values).toMatchObject([
      { name: '"a"', value: '1', canSet: false },
      { name: '"b"', value: '2' },
    ]);
    const everywhere = await local(session, 0, 1);
    expect(everywhere.by('main.limit') ?? everywhere.by('limit')).toMatchObject({ value: '7' });

    expect(await session.evaluate('teas[0].Name', { frameId, look: true })).toMatchObject({
      name: 'teas[0].Name',
      value: '"Assam"',
    });
    await expect(session.evaluate('call teas[0].Label()', { frameId, look: true })).rejects.toMatchObject({
      code: 'may-change',
    });
    await expect(session.evaluate('nope', { frameId, look: true })).rejects.toMatchObject({
      code: 'threw',
      message: expect.stringContaining('nope'),
    });
    const teas = (await session.inside(by('teas')?.ref ?? '', 0, 9)).values;
    const assam = teas[0]?.ref ?? '';
    expect(await session.setValue(assam, 'Grams', '5.5')).toMatchObject({
      name: 'Grams',
      value: '5.5',
      canSet: true,
    });
    expect(await session.setValue(assam, 'Name', '"Earl"')).toMatchObject({ value: '"Earl"' });
    await expect(session.setValue(assam, 'Name', 'Earl')).rejects.toMatchObject({
      code: 'not-set',
      hint: expect.stringContaining('quotes'),
    });
    expect(await session.evaluate('teas[0].Label()', { frameId })).toMatchObject({
      value: expect.stringContaining('"Earl (5.5)"'),
    });
    // Calling something gives everything new numbers inside Delve. What's on the screen still opens.
    expect((await session.inside(assam, 0, 9)).values).toMatchObject([
      { name: 'Name', value: '"Earl"' },
      { name: 'Grams' },
    ]);
    await session.evaluate('limit = 9', { frameId });

    await session.step('into');
    expect(await seen.pause()).toMatchObject({ why: 'step' });
    expect((await session.stack())[0]).toMatchObject({ name: 'steep.Total' });
    await session.step('out');
    await seen.pause();
    await session.step('over');
    await seen.pause();
    expect((await session.stack())[0]).toMatchObject({ line: main('fmt.Println("total"') });
    expect(seen.lines.filter((line) => line.kind === 'log')).toMatchObject([
      {
        text: 'adding 5.5 to 0, 100%',
        line: lineOf(STEEP, 'result += '),
        file: path.join(project.root, 'steep', 'steep.go'),
      },
      { text: 'adding 2 to 5.5, 100%' },
    ]);
    // Into the project's own function on this line, and never into the package that prints.
    await session.step('into');
    await seen.pause();
    expect((await session.stack())[0]).toMatchObject({ name: 'steep.Tea.Label' });
    await session.runTo(file, main('fmt.Print("Name? ")'));
    expect(await seen.pause()).toMatchObject({ why: 'step' });
    await session.goOn();
    await seen.said('Name? ');
    await session.type('Sam é');
    expect(await seen.pause()).toMatchObject({
      why: 'exception',
      text: expect.stringContaining('no tea left'),
    });
    expect((await session.stack()).find((frame) => !frame.system)).toMatchObject({ line: main('panic(') });
    await session.goOn();
    expect(await seen.end()).toBe(2);
    expect(seen.lines).toContainEqual({ kind: 'output', text: 'total 7.5 1000 map[a:1 b:2] Earl (5.5)' });
    expect(seen.lines).toContainEqual({ kind: 'error', text: 'oops: é 9' });
    expect(seen.text('output')).toContain('hello Sam é');
    expect(seen.text('output')).toContain('[--strong a b]');
    expect(seen.text('error')).toContain('panic: ');
    expect(seen.text()).not.toMatch(/dlv help|Building/);
    // Nothing it built stays behind.
    expect((await project.files()).sort()).toEqual(Object.keys(files).sort());
  });

  it('runs the tests of one file, and stops at every error or at none', async () => {
    const broken = STEEP_TEST.replace(
      't.Log(',
      'defer func() { t.Log(recover()) }()\n\tvar none *Tea\n\tt.Log(none.Name, ',
    );
    const project = await makeProject({ ...files, 'steep/steep_test.go': broken });
    const target = await goDriver.forFile(project, 'steep/steep_test.go');
    expect(target).toMatchObject({
      title: 'Tests of steep.go',
      command: 'go test -v ./steep -run "^(TestTotal|TestLabel)$"',
    });
    const all = await watch(goDriver, project, target, { stopOnErrors: 'all' });
    expect(await all.pause()).toMatchObject({
      why: 'exception',
      text: expect.stringContaining('nil pointer'),
    });
    await all.session.setStopOnErrors('never');
    await all.session.goOn();
    expect(await all.end()).toBe(0);
    expect(all.text('output')).toMatch(/--- PASS: TestTotal[\s\S]*PASS/);
  });

  it('goes past an error when nobody wants to stop, and is stopped with all it started', async () => {
    const text = `package main

import (
	"fmt"
	"os/exec"
	"time"
)

func main() {
	child := exec.Command("sleep", "60")
	child.Start()
	fmt.Println("child", child.Process.Pid)
	for turn := 0; ; turn++ {
		time.Sleep(10 * time.Millisecond)
		_ = turn
	}
}
`;
    const project = await makeProject({
      'go.mod': files['go.mod'],
      'main.go': text.replace(
        '"sleep", "60"',
        process.platform === 'win32' ? '"ping", "-n", "60", "127.0.0.1"' : '"sleep", "60"',
      ),
      'fall/main.go': 'package main\n\nfunc main() {\n\tpanic("no tea")\n}\n',
    });
    const falling = await watch(goDriver, project, await goDriver.forFile(project, 'fall/main.go'), {
      stopOnErrors: 'never',
    });
    expect(await falling.end()).toBe(2);

    const seen = await watch(goDriver, project, await goDriver.forFile(project, 'main.go'), {
      breakpoints: { 'main.go': [{ id: 'fifth', line: lineOf(text, '_ = turn'), after: 5 }] },
    });
    const { session } = seen;
    expect(await seen.pause()).toMatchObject({ why: 'breakpoint', breakpointId: 'fifth' });
    expect(await session.evaluate('turn', { look: true })).toMatchObject({ value: '4' });
    await session.setBreakpoints(path.join(project.root, 'main.go'), []);
    const pid = Number(/child (\d+)/.exec((await seen.said('child ')).text)?.[1]);
    await session.goOn();
    await session.pause();
    expect(await seen.pause()).toMatchObject({ why: 'pause' });
    await session.goOn();
    await session.stop();
    expect(await seen.end()).toBeNull();
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), 3000);
  });

  it('says where it does not build', async () => {
    const project = await makeProject({
      'go.mod': files['go.mod'],
      'main.go': 'package main\n\nfunc main() {\n\tnope()\n}\n',
    });
    const seen = await watch(goDriver, project, await goDriver.forFile(project, 'main.go'));
    expect(await seen.end()).toBe(1);
    expect(seen.lines).toContainEqual(
      expect.objectContaining({
        kind: 'error',
        file: path.join(project.root, 'main.go'),
        line: 4,
        text: expect.stringContaining('undefined: nope'),
      }),
    );
    expect(seen.text('problem')).toContain("doesn't build");
  });
});
