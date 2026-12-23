/** With real compilers and a real LLDB and GDB. Skipped on computers that have none. */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { findProgram } from '../../../../src/main/agents/find';
import { cppDriver, cppDriverWith } from '../../../../src/main/debug/dap/cpp';
import { findNative, findTool } from '../../../../src/main/debug/dap/native-home';
import { closeWorlds, debugWorld } from '../world';
import { lineOf, local, makeProject, watch } from './world';

const home = await findNative();
const [compiler, cmake, make, gdb] = await Promise.all([
  findTool(['c++'], home),
  findTool(['cmake'], home),
  findTool(['make'], home),
  findProgram(['gdb']),
]);
const unix = process.platform !== 'win32';
const lldb = home.debugger?.kind === 'lldb' && unix;
const real = describe.skipIf(!lldb || !compiler);
const PATIENCE = 120_000;

const MAIN = `#include <cstdio>
#include <iostream>
#include <map>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

struct Tea {
  std::string name;
  double grams;
};

double total(const std::vector<Tea> &teas) {
  double sum = 0;
  for (const auto &tea : teas) {
    sum += tea.grams;
  }
  return sum;
}

int main(int argc, char **argv) {
  std::vector<Tea> teas = {{"Assam", 3.5}, {"Sencha", 2}};
  std::map<std::string, int> prices = {{"a", 1}, {"b", 2}};
  auto one = std::make_unique<Tea>(Tea{"Oolong", 5});
  Tea *none = nullptr;
  Tea *first = &teas[0];
  const char *word = "h\\u00e9";
  unsigned char small = 7;
  int many[1000] = {1, 2, 3};
  double sum = total(teas);
  std::cout << "total " << sum << " " << argv[argc - 1] << std::endl;
  std::string line;
  std::getline(std::cin, line);
  std::cout << "hello " << line << std::endl;
  std::cerr << word << small << many[0] << prices.size() << one->name << none << first << std::endl;
  throw std::runtime_error("no tea left");
}
`;
const at = (part: string) => lineOf(MAIN, part);

real('A C++ program', { timeout: PATIENCE }, () => {
  it('stops, shows its values, reads what is typed and says what was thrown', async () => {
    const project = await makeProject({ 'src/main.cpp': MAIN });
    const [target] = await cppDriver.find(project);
    expect(target).toMatchObject({ title: 'src/main.cpp', kind: 'file', command: 'c++ -g src/main.cpp' });
    const seen = await watch(cppDriver, project, target ?? null, {
      input: { args: ['--strong', 'a b'], stopAtStart: true },
      breakpoints: {
        'src/main.cpp': [
          { id: 'total', line: at('std::cout << "total') },
          { id: 'log', line: at('sum += tea.grams'), log: 'adding {tea.grams} to {sum}, 100%' },
          { id: 'typo', line: at('return sum'), when: 'nope(' },
        ],
      },
    });
    const { session } = seen;
    expect(await seen.pause()).toMatchObject({ why: 'start' });
    expect((await session.stack())[0]).toMatchObject({ name: 'main', line: at('std::vector<Tea> teas') });
    await session.goOn();
    expect(await seen.pause()).toMatchObject({ why: 'breakpoint', breakpointId: 'typo' });
    expect(seen.text('problem')).toContain("condition `nope(` can't be worked out");
    expect(seen.breakpoints.get('typo')).toMatchObject({ why: expect.stringContaining("can't") });
    await session.goOn();
    expect(await seen.pause()).toMatchObject({ why: 'breakpoint', breakpointId: 'total' });
    const { values, by, frameId } = await local(session);
    const address = (text = '') => text.replace(/0x[0-9a-f]{4,}/, '0x…');
    expect(
      Object.fromEntries(values.map(({ name, type, value }) => [name, `${type} = ${address(value)}`])),
    ).toEqual({
      argc: 'int = 3',
      argv: 'char ** = 0x…',
      teas: 'std::vector<Tea> = [{ name: "Assam", grams: 3.5 }, { name: "Sencha", grams: 2 }]',
      prices: 'std::map<std::string, int> = {"a": 1, "b": 2}',
      one: 'std::unique_ptr<Tea> = 0x… { name: "Oolong", grams: 5 }',
      none: 'Tea * = nullptr',
      first: 'Tea * = 0x… { name: "Assam", grams: 3.5 }',
      word: 'const char * = "hé"',
      small: 'unsigned char = 7',
      many: 'int[1000] = [1, 2, 3, 0, 0, 0, 0, 0, …]',
      sum: 'double = 5.5',
      line: 'std::string = ""',
    });
    expect(await session.inside(by('prices')?.ref ?? '', 0, 9)).toMatchObject({
      values: [
        { name: '"a"', value: '1', canSet: false },
        { name: '"b"', value: '2' },
      ],
    });
    expect(await session.inside(by('many')?.ref ?? '', 950, 100)).toMatchObject({
      more: false,
      values: { length: 50 },
    });
    expect(await session.setValue(by('first')?.ref ?? '', 'grams', '4.5')).toMatchObject({ value: '4.5' });
    const look = (text: string) => session.evaluate(text, { frameId, look: true });
    expect(await look('teas[0].grams')).toMatchObject({ value: '4.5' });
    expect(await look('first->name')).toMatchObject({ value: '"Assam"', type: 'std::string' });
    await expect(look('total(teas)')).rejects.toMatchObject({ code: 'may-change' });
    expect(await session.evaluate('total(teas)', { frameId })).toMatchObject({ value: '6.5' });
    await expect(session.evaluate('nope', { frameId })).rejects.toMatchObject({
      message: "There's no nope here.",
    });
    await session.evaluate('sum = 9.5', { frameId });
    expect((await session.stack()).map(({ name, system }) => `${name} ${system}`)[0]).toBe('main false');
    await session.goOn();
    await seen.said('total 9.5 a b');
    await session.type('Sam é');
    expect(await seen.pause()).toMatchObject({ why: 'exception', text: 'std::runtime_error: no tea left' });
    expect((await session.stack()).find(({ system }) => !system)).toMatchObject({ line: at('throw') });
    await session.goOn();
    expect(await seen.end()).toBe(134);
    expect(seen.lines.filter(({ kind }) => kind === 'log').map(({ text }) => text)).toEqual([
      'adding 3.5 to 0, 100%',
      'adding 2 to 3.5, 100%',
    ]);
    expect(seen.text('output')).toContain('hello Sam é');
    expect(await project.files()).toEqual(['src/main.cpp']);
  });

  it('steps around the library, stops where memory is misused, and goes past it when nobody wants to stop', async () => {
    const text = `#include <vector>
struct Tea { int grams; };
static int weigh(const Tea *tea) {
  return tea->grams;
}
int main() {
  std::vector<int> all;
  all.push_back(weigh(new Tea{3}));
  return weigh(nullptr);
}
`;
    const project = await makeProject({ 'fall.cpp': text });
    const target = await cppDriver.forFile(project, 'fall.cpp');
    const seen = await watch(cppDriver, project, target, {
      breakpoints: { 'fall.cpp': [{ id: 'push', line: lineOf(text, 'push_back') }] },
    });
    const { session } = seen;
    await seen.pause();
    const places: string[] = [];
    for (const kind of ['into', 'out', 'over', 'into'] as const) {
      await session.step(kind);
      await seen.pause();
      const [top] = await session.stack();
      places.push(`${top?.name} ${top?.line}`);
    }
    expect(places[0]).toBe('weigh 4');
    expect(places.at(-1)).toBe('weigh 4');
    await session.goOn();
    expect(await seen.pause()).toMatchObject({
      why: 'exception',
      // A Mac doesn't say where.
      text: expect.stringMatching(/^It used memory that isn't its own(, at a null pointer)? \(SIGSEGV\)\.$/),
    });
    await session.stop();
    expect(await seen.end()).toBeNull();
    const never = await watch(cppDriver, project, target, { stopOnErrors: 'never' });
    expect(await never.end()).toBe(139);
  });

  it.skipIf(process.platform !== 'darwin')('builds Objective-C with the parts of macOS it uses', async () => {
    const text = `#import <Foundation/Foundation.h>
int main(void) {
  NSString *name = [@"tea" uppercaseString];
  NSLog(@"%@", name);
  return (int)name.length;
}
`;
    const project = await makeProject({ 'tea.m': text });
    const target = await cppDriver.forFile(project, 'tea.m');
    expect(target).toMatchObject({ command: 'cc -g tea.m' });
    const seen = await watch(cppDriver, project, target, {
      breakpoints: { 'tea.m': [{ id: 'log', line: 4 }] },
    });
    expect(await seen.pause()).toMatchObject({ why: 'breakpoint' });
    expect((await local(seen.session)).by('name')).toMatchObject({ value: expect.stringContaining('TEA') });
    await seen.session.goOn();
    expect(await seen.end()).toBe(3);
  });

  it('says where it does not build', async () => {
    const project = await makeProject({ 'a.c': 'int main(void) {\n  return nope;\n}\n' });
    const seen = await watch(cppDriver, project, await cppDriver.forFile(project, 'a.c'));
    expect(await seen.end()).toBe(1);
    expect(seen.lines).toContainEqual(
      expect.objectContaining({ kind: 'error', file: path.join(project.root, 'a.c'), line: 2 }),
    );
    expect(seen.text('problem')).toContain("doesn't build");
  });

  it('is the same to the screen as any other language', async () => {
    const text =
      '#include <vector>\n#include <algorithm>\nint main() {\n  std::vector<int> all{3, 1, 2};\n  std::sort(all.begin(), all.end(), [](int a, int b) {\n    return a < b;\n  });\n  return all[0];\n}\n';
    const w = await debugWorld({ 'sort.cpp': text });
    const [target] = await w.debug.targets();
    expect(target).toMatchObject({ language: 'cpp', path: 'sort.cpp' });
    await w.debug.setBreakpoint({ path: 'sort.cpp', line: 6 });
    const { id } = await w.start({ targetId: target?.id });
    expect(await w.paused(id)).toMatchObject({ why: 'breakpoint', at: { path: 'sort.cpp', line: 6 } });
    const frames = await w.debug.stack(id);
    expect(frames[0]).toMatchObject({ from: 'project', path: 'sort.cpp' });
    expect(frames.find(({ name }) => name === 'main')).toMatchObject({ from: 'project', line: 5 });
    const between = frames.slice(
      1,
      frames.findIndex(({ name }) => name === 'main'),
    );
    expect(new Set(between.map(({ from }) => from))).toEqual(new Set(['system']));
    const again = await w.debug.again(id);
    expect(await w.paused(again.id)).toMatchObject({ at: { line: 6 } });
    await w.debug.stop(again.id);
    await closeWorlds();
  });

  it.skipIf(!cmake)('builds with CMake where somebody set it up, and finds the program', async () => {
    const project = await makeProject({
      'CMakeLists.txt':
        // biome-ignore lint/suspicious/noTemplateCurlyInString: that's how CMake writes it
        'cmake_minimum_required(VERSION 3.16)\nproject(tea C)\nset(CMAKE_RUNTIME_OUTPUT_DIRECTORY ${CMAKE_BINARY_DIR}/bin)\nadd_executable(${PROJECT_NAME}-shop\n  src/main.c) # the shop\n',
      'src/main.c':
        '#include <stdio.h>\nint main(void) {\n  int cups = 3;\n  printf("%d cups\\n", cups);\n  return cups;\n}\n',
    });
    const [none] = await cppDriver.find(project);
    expect(none).toMatchObject({
      title: 'tea-shop',
      path: 'src/main.c',
      needs: { what: 'a build folder', fix: 'cmake -S . -B build -DCMAKE_BUILD_TYPE=Debug' },
    });
    execFileSync(cmake as string, ['-S', '.', '-B', 'build', '-DCMAKE_BUILD_TYPE=Debug'], {
      cwd: project.root,
      stdio: 'ignore',
    });
    const target = await cppDriver.forFile(project, 'src/main.c');
    expect(target?.needs).toBeUndefined();
    expect(target).toMatchObject({ command: 'cmake --build build --target tea-shop' });
    const seen = await watch(cppDriver, project, target, {
      breakpoints: {
        'src/main.c': [
          { id: 'cups', line: 4 },
          { id: 'back', line: 5 },
        ],
      },
    });
    await seen.pause();
    expect((await local(seen.session)).by('cups')).toMatchObject({ value: '3', type: 'int' });
    await seen.session.goOn();
    await seen.pause();
    // C keeps what it prints to itself until there's a lot of it. Not while somebody watches.
    await seen.said('3 cups');
    await seen.session.goOn();
    expect(await seen.end()).toBe(3);
    expect(seen.lines).toContainEqual({ kind: 'output', text: '3 cups' });
    expect(seen.text('problem')).toBe('');
  });

  it.skipIf(!make)('builds with Make', async () => {
    const project = await makeProject({
      Makefile:
        'TARGET = tea\nCFLAGS += -g\nOBJS = main.o\n\n.PHONY: all clean\nall: $(TARGET)\n$(TARGET): $(OBJS)\n\t$(CC) -o $@ $^\nclean:\n\trm -f $(TARGET) $(OBJS)\n',
      'main.c': 'int main(void) {\n  int cups = 3;\n  return cups;\n}\n',
    });
    const [target, ...others] = await cppDriver.find(project);
    expect(target).toMatchObject({ title: 'tea', command: 'make tea' });
    expect(others).toEqual([]);
    const seen = await watch(cppDriver, project, target ?? null, { input: { stopAtStart: true } });
    expect(await seen.pause()).toMatchObject({ why: 'start' });
    await seen.session.goOn();
    expect(await seen.end()).toBe(3);
  });
});

describe.skipIf(!gdb || !unix || !compiler)('With GDB', { timeout: PATIENCE }, () => {
  it('stops, shows values and says what went wrong', async () => {
    const driver = cppDriverWith(async () => ({ ...home, debugger: { kind: 'gdb', file: gdb as string } }));
    const project = await makeProject({
      'main.cpp': MAIN.replace('std::getline(std::cin, line);', 'line = "you";'),
    });
    const seen = await watch(driver, project, await driver.forFile(project, 'main.cpp'), {
      input: { args: ['a b'], stopAtStart: true },
      breakpoints: {
        'main.cpp': [
          { id: 'total', line: at('std::cout << "total') },
          { id: 'log', line: at('sum += tea.grams'), log: 'adding {tea.grams} to {sum}, 100%' },
          { id: 'second', line: at('return sum'), when: 'sum > 5' },
        ],
      },
    });
    const { session } = seen;
    expect(await seen.pause()).toMatchObject({ why: 'start' });
    await session.goOn();
    expect(await seen.pause()).toMatchObject({ why: 'breakpoint', breakpointId: 'second' });
    await session.goOn();
    expect(await seen.pause()).toMatchObject({ why: 'breakpoint', breakpointId: 'total' });
    const { values, by, frameId } = await local(session, 0, 1);
    const address = (text = '') => text.replace(/0x[0-9a-f]{4,}/, '0x…');
    expect(
      Object.fromEntries(values.map(({ name, type, value }) => [name, `${type} = ${address(value)}`])),
    ).toMatchObject({
      teas: 'std::vector<Tea> = [{ name: "Assam", grams: 3.5 }, { name: "Sencha", grams: 2 }]',
      prices: 'std::map<std::string, int> = {"a": 1, "b": 2}',
      one: 'std::unique_ptr<Tea> = 0x… { name: "Oolong", grams: 5 }',
      none: 'Tea * = nullptr',
      first: 'Tea * = 0x… { name: "Assam", grams: 3.5 }',
      word: 'const char * = "hé"',
      many: 'int[1000] = [1, 2, 3, 0, 0, 0, 0, 0, …]',
      sum: 'double = 5.5',
    });
    expect((await session.inside(by('many')?.ref ?? '', 950, 100)).values).toHaveLength(50);
    expect((await session.inside(by('first')?.ref ?? '', 0, 9)).values[1]).toMatchObject({
      name: 'grams',
      value: '3.5',
    });
    await session.evaluate('sum = 9.5', { frameId });
    expect(await session.evaluate('sum + 1', { frameId })).toMatchObject({ value: '10.5' });
    await session.goOn();
    expect(await seen.pause()).toMatchObject({ why: 'exception', text: 'std::runtime_error: no tea left' });
    await session.goOn();
    expect(await seen.end()).toBe(134);
    expect(seen.text('log')).toBe('adding 3.5 to 0, 100%\nadding 2 to 3.5, 100%');
    expect(seen.text('output')).toContain('total 9.5 a b');
  });

  it('takes new breakpoints while the program runs', async () => {
    const text =
      '#include <unistd.h>\nint main(void) {\n  int turn = 0;\n  while (1) {\n    usleep(2000);\n    turn++;\n  }\n}\n';
    const driver = cppDriverWith(async () => ({ ...home, debugger: { kind: 'gdb', file: gdb as string } }));
    const project = await makeProject({ 'loop.c': text });
    const seen = await watch(driver, project, await driver.forFile(project, 'loop.c'));
    await vi.waitFor(() => expect(seen.runs).toBeGreaterThan(0), 10_000);
    await new Promise((resolve) => setTimeout(resolve, 700));
    await seen.session.setBreakpoints(path.join(project.root, 'loop.c'), [{ id: 'turn', line: 6, after: 3 }]);
    expect(await seen.pause()).toMatchObject({ why: 'breakpoint', breakpointId: 'turn' });
    await seen.session.setBreakpoints(path.join(project.root, 'loop.c'), []);
    await seen.session.goOn();
    await seen.session.pause();
    expect(await seen.pause()).toMatchObject({ why: 'pause' });
    await seen.session.stop();
    expect(await seen.end()).toBeNull();
  });
});
