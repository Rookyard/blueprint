/** What's found in projects of each language, by reading only. */
import { describe, expect, it } from 'vitest';
import { cppFile, findCppTargets, readCMake, readMake } from '../../../../src/main/debug/dap/cpp-targets';
import { findRubyTargets, isCaughtIn, rubyFile } from '../../../../src/main/debug/dap/ruby-targets';
import { findRustTargets, rustFile } from '../../../../src/main/debug/dap/rust-targets';
import { makeProject } from './world';

const TEST = '#[cfg(test)]\nmod tests {\n    #[test]\n    fn works() {}\n}\n';
const MAIN = 'fn main() {}\n';

describe('Rust', () => {
  it('finds what Cargo would, in every package of a workspace', async () => {
    const project = await makeProject({
      'Cargo.toml': '[workspace]\nmembers = ["shop", "steep"]\n',
      'shop/Cargo.toml':
        '[package]\nname = "tea-shop"\n\n[[bin]]\nname = "till"\npath = "src/till.rs"\n\n[dependencies]\nsteep = { path = "../steep" }\n',
      'shop/src/main.rs': MAIN,
      'shop/src/till.rs': MAIN + TEST,
      'shop/src/bin/restock.rs': MAIN,
      'shop/examples/one.rs': MAIN,
      'steep/Cargo.toml': "[package]\nname = 'steep'\n",
      'steep/src/lib.rs': 'pub mod timer;\n',
      'steep/src/timer/mod.rs': TEST,
      'steep/tests/whole.rs': '#[tokio::test]\nasync fn all() {}\n',
      'steep/tests/common/mod.rs': '',
      'target/debug/build/x/src/main.rs': MAIN,
      'notes.rs': MAIN,
    });
    const found = await findRustTargets(project);
    expect(found.map(({ title, path }) => `${title} | ${path ?? ''}`)).toEqual([
      'till (shop) | shop/src/till.rs',
      'tea-shop | shop/src/main.rs',
      'restock (shop) | shop/src/bin/restock.rs',
      'Tests of till (shop) | ',
      'Tests of steep | steep/src/lib.rs',
      'Tests in whole.rs (steep) | steep/tests/whole.rs',
      'Example one (shop) | shop/examples/one.rs',
    ]);
    expect(await rustFile(project, 'steep/src/timer/mod.rs')).toMatchObject({
      run: { folder: 'steep', kind: 'lib', only: 'timer::' },
    });
    expect(await rustFile(project, 'steep/src/lib.rs')).toBeNull();
    expect(await rustFile(project, 'notes.rs')).toMatchObject({ run: { kind: 'alone', name: 'notes.rs' } });
  });
});

describe('C and C++', () => {
  it('reads CMake and Make', () => {
    expect(
      readCMake(
        // biome-ignore lint/suspicious/noTemplateCurlyInString: that's how CMake writes it
        'project(tea)\n#add_executable(old old.c)\nset(FILES main.cpp steep.cpp)\nadd_executable(${PROJECT_NAME} WIN32 ${FILES})\nadd_executable(alias ALIAS tea)\nadd_library(steep steep.cpp)\nadd_executable(tea_test\n  test.cpp)\n',
        'app',
      ),
    ).toEqual({
      isTop: true,
      programs: [
        { name: 'tea', folder: 'app', sources: ['app/main.cpp', 'app/steep.cpp'] },
        { name: 'tea_test', folder: 'app', sources: ['app/test.cpp'] },
      ],
    });
    expect(
      readMake(
        'CC ?= gcc\nBIN := out/tea\n.PHONY: all clean\nall: $(BIN) tool\n$(BIN): main.o steep.o\n\t$(CC) $^ -o $@\n%.o: %.c\n\t$(CC) -c $< -o $@\nlib.a: x.o\n\tar rcs $@ $^\ntool: tool.o\nclean:\n\trm -rf out\ndocs: all\n\tdoxygen\n',
      ),
    ).toEqual(['out/tea', 'tool']);
  });

  it('offers files with a beginning only where nothing says how they are built', async () => {
    const files = {
      'a.c': '#include <stdio.h>\nint main(int argc, char **argv)\n{\n  return 0;\n}\n',
      'b.cpp': 'auto main() -> int { return 0; }\n',
      'c.c': '// int main() is elsewhere\nint other(void) { return 1; }\n',
    };
    const alone = await findCppTargets(await makeProject(files));
    expect(alone.map(({ title, kind }) => `${title} ${kind}`)).toEqual(['a.c file', 'b.cpp file']);
    const made = await makeProject({ ...files, Makefile: 'a: a.c\n\tcc -g a.c -o a\n' });
    expect((await findCppTargets(made)).map(({ run }) => run)).toEqual([
      { how: 'make', folder: '', what: 'a' },
    ]);
    expect(await cppFile(made, 'c.c')).toBeNull();
    expect((await cppFile(made, 'a.c'))?.run).toEqual({ how: 'make', folder: '', what: 'a' });
  });
});

describe('Ruby', () => {
  it('finds Rails, its tests, RSpec and scripts', async () => {
    const rails = await makeProject({
      Gemfile: '',
      'bin/rails': '#!/usr/bin/env ruby\n',
      'config/application.rb': '',
      'app/models/tea.rb': 'class Tea; end\n',
      'test/models/tea_test.rb': '',
    });
    expect((await findRubyTargets(rails)).map(({ command }) => command)).toEqual([
      'bin/rails server',
      'bin/rails test',
    ]);
    expect(await rubyFile(rails, 'app/models/tea.rb')).toBeNull();
    expect(await rubyFile(rails, 'test/models/tea_test.rb')).toMatchObject({
      command: 'bin/rails test test/models/tea_test.rb',
    });
    const gem = await makeProject({
      Gemfile: '',
      'exe/tea': '#!/usr/bin/env ruby\nputs 1\n',
      'bin/setup': '#!/usr/bin/env bash\n',
      'lib/tea.rb': 'module Tea; end\n',
      'lib/try.rb': 'puts 1 if __FILE__ == $PROGRAM_NAME\n',
      'spec/tea_spec.rb': '',
    });
    expect((await findRubyTargets(gem)).map(({ command }) => command)).toEqual([
      'bundle exec rspec',
      'bundle exec ruby exe/tea',
      'bundle exec ruby lib/try.rb',
    ]);
    expect(await rubyFile(gem, 'spec/tea_spec.rb')).toMatchObject({
      command: 'bundle exec rspec spec/tea_spec.rb',
    });
  });

  it('knows which errors are caught in the same file', () => {
    const text = `def one
  call
rescue Oops
  raise 'again'
ensure
  tidy
end

def two
  list.each do |x|
    begin
      if x
        call
      end
    rescue StandardError => e
      call
    end
    call
  end
end
value = call rescue nil
begin
  call
rescue
end
`;
    const caught = text
      .split('\n')
      .flatMap((line, i) => (isCaughtIn(text, i + 1) && line.trim() ? [i + 1] : []));
    expect(caught.filter((line) => /call|raise/.test(text.split('\n')[line - 1] ?? ''))).toEqual([
      2, 13, 21, 23,
    ]);
  });
});

describe('settings that somebody made to stop the app', () => {
  it('names made of names that never stop growing', () => {
    const doubled = (say: (name: string, of: string) => string) =>
      Array.from({ length: 60 }, (_, i) => say(`a${i + 1}`, `a${i}`)).join('\n');
    const cmake = doubled((name, of) => `set(${name} \${${of}} \${${of}})`);
    expect(readCMake(`set(a0 xx)\n${cmake}\nadd_executable(shop main.c \${a60})`, '').programs).toMatchObject([
      { name: 'shop', sources: ['main.c'] },
    ]);
    const make = doubled((name, of) => `${name} = ${`$(${of}) `.repeat(200)}`);
    expect(readMake(`${make}\nCC = cc\nshop: main.c $(a60)\n\t$(CC) -o shop main.c\n`)).toContain('shop');
  });
  it('blank lines, open brackets and long lines', async () => {
    const room = '\n'.repeat(300_000);
    expect(readCMake(`${room}${'#[['.repeat(100_000)}`, '').programs).toEqual([]);
    expect(readMake(`a = b${' '.repeat(300_000)}c\n${room}${'a '.repeat(100_000)}\n`)).toEqual([]);
    const project = await makeProject({
      'main.c': `${'int\n'.repeat(80_000)}int main(void) {}\n`,
      'main.rs': `${'#[test]\n'.repeat(50_000)}${room}${MAIN}`,
    });
    expect((await findCppTargets(project)).map(({ title }) => title)).toEqual(['main.c']);
    expect(await rustFile(project, 'main.rs')).toBeTruthy();
  });
});
