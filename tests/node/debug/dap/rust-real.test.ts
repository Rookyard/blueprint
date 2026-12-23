/** With a real Rust and a real LLDB or GDB. Skipped on computers that have none. */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { rustDriver } from '../../../../src/main/debug/dap';
import { findNative, findTool } from '../../../../src/main/debug/dap/native-home';
import { lineOf, local, makeProject, watch } from './world';

const home = await findNative();
const cargo = await findTool(['cargo'], home);
const real = describe.skipIf(home.debugger?.kind !== 'lldb' || !cargo || process.platform === 'win32');
/** The first build of a day compiles everything. */
const PATIENCE = 120_000;

const MAIN = `use std::collections::HashMap;

#[derive(Debug, Clone)]
enum Kind {
    Green,
    Black { minutes: u32 },
    Mix(String, u8),
}
#[derive(Debug, Clone)]
struct Tea {
    name: String,
    grams: f64,
    kind: Kind,
}

fn total(teas: &[Tea]) -> f64 {
    let mut sum = 0.0;
    for tea in teas {
        sum += tea.grams;
    }
    sum
}

fn main() {
    let teas = vec![
        Tea { name: "Assam".to_string(), grams: 3.5, kind: Kind::Black { minutes: 4 } },
        Tea { name: "Sencha".to_string(), grams: 2.0, kind: Kind::Green },
    ];
    let kinds = [Kind::Mix("mint".into(), 3), Kind::Mix(String::new(), 1), Kind::Green];
    let prices = HashMap::from([("a", 1)]);
    let (some, none): (Option<i32>, Option<String>) = (Some(4), None);
    let text = Some(String::from("tea"));
    let small = (Some(true), Some(7u8), None::<Box<i32>>);
    let boxed = Box::new(7);
    let letter = 'é';
    let many: Vec<u32> = (0..1000).collect();
    let sum = total(&teas);
    println!("total {sum} {}", many.len());
    let mut line = String::new();
    std::io::stdin().read_line(&mut line).unwrap();
    println!("hello {} {:?}", line.trim(), std::env::args().skip(1).collect::<Vec<_>>());
    eprintln!("{:?} {:?} {some:?} {none:?} {text:?} {small:?} {boxed} {letter}", kinds, prices);
    panic!("no tea left");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adds_up() {
        let sum = total(&[]);
        assert_eq!(sum, 0.0);
    }

    #[test]
    fn names() {
        assert_eq!("Oolong".len(), 7);
    }
}
`;
const files = {
  'Cargo.toml': '[package]\nname = "tea-shop"\nversion = "0.1.0"\nedition = "2021"\n',
  'Cargo.lock': 'version = 3\n\n[[package]]\nname = "tea-shop"\nversion = "0.1.0"\n',
  'src/main.rs': MAIN,
};
const at = (part: string) => lineOf(MAIN, part);

real('A Rust program', { timeout: PATIENCE }, () => {
  it('stops, shows its values the way Rust writes them, and says what it panicked about', async () => {
    const project = await makeProject(files);
    const [target, tests] = await rustDriver.find(project);
    expect(target).toMatchObject({
      title: 'tea-shop',
      command: 'cargo run --bin tea-shop',
      path: 'src/main.rs',
    });
    expect(target?.needs).toBeUndefined();
    expect(tests).toMatchObject({ title: 'Tests of tea-shop', kind: 'test' });
    const seen = await watch(rustDriver, project, target ?? null, {
      input: { args: ['--strong', 'a b'], stopAtStart: true },
      breakpoints: {
        'src/main.rs': [
          { id: 'total', line: at('println!("total') },
          { id: 'log', line: at('sum += tea.grams'), log: 'adding {tea->grams} to {sum}, 100%' },
        ],
      },
    });
    const { session } = seen;
    expect(await seen.pause()).toMatchObject({ why: 'start' });
    expect((await session.stack()).find(({ system }) => !system)).toMatchObject({
      name: 'tea_shop::main',
      file: path.join(project.root, 'src/main.rs'),
    });
    await session.goOn();
    expect(await seen.pause()).toMatchObject({ why: 'breakpoint', breakpointId: 'total' });
    expect(seen.lines.filter(({ kind }) => kind === 'log').map(({ text }) => text)).toEqual([
      'adding 3.5 to 0, 100%',
      'adding 2 to 3.5, 100%',
    ]);
    const { values, by, frameId } = await local(session);
    expect(Object.fromEntries(values.map(({ name, type, value }) => [name, `${type} = ${value}`]))).toEqual({
      // Apple's LLDB writes what's inside of an enum closer together.
      teas: expect.stringMatching(
        /^Vec<Tea> = \[Tea \{ name: "Assam", grams: 3\.5, kind: Black ?\{ ?minutes: ?4 ?\} \}, /,
      ),
      kinds: 'Kind[3] = [Mix("mint", 3), Mix("", 1), Green]',
      prices: 'HashMap<&str, i32> = {"a": 1}',
      some: 'Option<i32> = Some(4)',
      none: 'Option<String> = None',
      text: 'Option<String> = Some("tea")',
      small: '(Option<bool>, Option<u8>, Option<Box<i32>>) = (Some(true), Some(7), None)',
      boxed: '*i32 = 7',
      letter: "char = 'é'",
      many: 'Vec<u32> = [0, 1, 2, 3, 4, 5, 6, 7, …]',
      sum: 'f64 = 5.5',
    });
    expect(by('many')).toMatchObject({ size: 1000 });
    expect(await session.inside(by('many')?.ref ?? '', 250, 3)).toMatchObject({
      values: [{ name: '250', value: '250' }, { name: '251' }, { name: '252' }],
      more: true,
    });
    const teas = (await session.inside(by('teas')?.ref ?? '', 0, 10)).values;
    expect(teas).toMatchObject([{ name: '0' }, { value: 'Tea { name: "Sencha", grams: 2.0, kind: Green }' }]);
    expect((await session.inside(teas[0]?.ref ?? '', 0, 10)).values).toMatchObject([
      { name: 'name', value: '"Assam"', ref: null },
      { name: 'grams', canSet: true },
      { name: 'kind', value: expect.stringMatching(/^Black ?\{ ?minutes: ?4 ?\}$/) },
    ]);
    expect(await session.setValue(teas[0]?.ref ?? '', 'grams', '4.5')).toMatchObject({ value: '4.5' });

    const look = (text: string) => session.evaluate(text, { frameId, look: true });
    expect(await look('teas[0].grams')).toMatchObject({ value: '4.5', type: 'f64' });
    expect(await look('kinds[0]')).toMatchObject({ value: 'Mix("mint", 3)' });
    await expect(look('teas.len()')).rejects.toMatchObject({ code: 'may-change' });
    await expect(look('nope')).rejects.toMatchObject({ code: 'threw', message: "There's no nope here." });
    expect(await session.evaluate('sum + 1.0', { frameId })).toMatchObject({ value: '6.5' });
    await expect(session.evaluate('teas.len()', { frameId })).rejects.toMatchObject({
      code: 'threw',
      hint: expect.stringContaining('functions'),
    });
    await session.evaluate('sum = 9.5', { frameId });
    // Into the library and out again, all in one step.
    await session.step('over');
    expect(await seen.pause()).toMatchObject({ why: 'step' });
    expect((await session.stack())[0]).toMatchObject({ line: at('let mut line') });
    await session.step('into');
    await seen.pause();
    expect((await session.stack())[0]).toMatchObject({ line: at('read_line') });
    await session.goOn();
    await session.type('Sam é');
    expect(await seen.pause()).toMatchObject({ why: 'exception', text: 'panic: no tea left' });
    expect((await session.stack()).find(({ system }) => !system)).toMatchObject({ line: at('panic!(') });
    await session.goOn();
    expect(await seen.end()).toBe(101);
    expect(seen.lines).toContainEqual({ kind: 'output', text: 'total 9.5 1000' });
    expect(seen.lines).toContainEqual({ kind: 'output', text: 'hello Sam é ["--strong", "a b"]' });
    expect(seen.text()).not.toMatch(/lldb/i);
  });

  it('runs the tests of one file, and says where something does not build', async () => {
    const steep = `pub fn minutes(green: bool) -> u32 {
    if green { 2 } else { 4 }
}
#[cfg(test)]
mod tests {
    #[test]
    fn green_is_short() {
        let got = super::minutes(true);
        assert_eq!(got, 3, "not long enough");
    }
}
`;
    const project = await makeProject({ ...files, 'src/lib.rs': 'pub mod steep;\n', 'src/steep.rs': steep });
    const target = await rustDriver.forFile(project, 'src/steep.rs');
    expect(target).toMatchObject({ title: 'Tests of steep.rs', command: 'cargo test --lib steep::' });
    const seen = await watch(rustDriver, project, target, { input: { stopAtStart: true } });
    expect(await seen.pause()).toMatchObject({ why: 'start' });
    expect((await seen.session.stack())[0]).toMatchObject({ line: lineOf(steep, 'let got') });
    await seen.session.step('into');
    await seen.pause();
    expect((await seen.session.stack())[0]).toMatchObject({ name: 'tea_shop::steep::minutes' });
    await seen.session.goOn();
    expect(await seen.pause()).toMatchObject({
      why: 'exception',
      text: expect.stringContaining('not long enough'),
    });
    await seen.session.goOn();
    expect(await seen.end()).toBe(101);
    // Nobody wants to stop there.
    const never = await watch(rustDriver, project, target, { stopOnErrors: 'never' });
    expect(await never.end()).toBe(101);

    await fs.writeFile(path.join(project.root, 'src/steep.rs'), steep.replace('{ 2 }', '{ "2" }'));
    const broken = await watch(rustDriver, project, target);
    expect(await broken.end()).toBe(1);
    expect(broken.lines).toContainEqual(
      expect.objectContaining({
        kind: 'error',
        text: 'error[E0308]: mismatched types',
        file: path.join(project.root, 'src', 'steep.rs'),
        line: 2,
      }),
    );
    expect(broken.text('problem')).toContain("doesn't build");
  });

  it('runs one file by itself, and is stopped with all it started', async () => {
    const text = `use std::{process::Command, thread::sleep, time::Duration};
fn main() {
    let child = Command::new("sleep").arg("60").spawn().unwrap();
    println!("child {}", child.id());
    let mut turn = 0;
    loop {
        sleep(Duration::from_millis(5));
        turn += 1;
    }
}
`;
    const project = await makeProject({ 'loop.rs': text });
    const seen = await watch(rustDriver, project, await rustDriver.forFile(project, 'loop.rs'), {
      breakpoints: { 'loop.rs': [{ id: 'fifth', line: lineOf(text, 'turn += 1'), after: 5 }] },
    });
    const { session } = seen;
    expect(await seen.pause()).toMatchObject({ why: 'breakpoint', breakpointId: 'fifth' });
    expect(await session.evaluate('turn', { look: true })).toMatchObject({ value: '4' });
    await session.setBreakpoints(path.join(project.root, 'loop.rs'), []);
    await session.goOn();
    await session.pause();
    expect(await seen.pause()).toMatchObject({ why: 'pause' });
    await session.goOn();
    const pid = Number(/child (\d+)/.exec((await seen.said('child ')).text)?.[1]);
    await session.stop();
    expect(await seen.end()).toBeNull();
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), 3000);
    expect(await project.files()).toEqual(['loop.rs']);
  });
});
