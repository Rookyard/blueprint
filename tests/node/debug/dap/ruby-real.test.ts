import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { findRuby, rubyDriver } from '../../../../src/main/debug/dap/ruby';
import { lineOf, local, makeProject, watch } from './world';

const { ruby, rdbg } = await findRuby();
const real = describe.skipIf(!ruby || !rdbg);

const MAIN = `require_relative 'steep'

def total(teas)
  sum = 0
  teas.each do |tea|
    sum += tea.grams
  end
  sum
end

def careful
  Integer('no number')
rescue ArgumentError
  0
end

if __FILE__ == $0
  teas = [Tea.new('Assam', 3.5), Tea.new('Sencha', 2)]
  prices = { 'a' => 1, b: [1, nil] }
  many = (0...1000).to_a
  sum = total(teas) + careful
  puts "total #{sum} #{ARGV}"
  $stderr.puts 'oops: é'
  print 'Name? '
  name = $stdin.gets
  puts "hello #{name}"
  raise 'no tea left'
end
`;
const STEEP = `class Tea
  attr_reader :name, :grams

  def initialize(name, grams)
    @name = name
    @grams = grams
  end
end
`;
const at = (part: string) => lineOf(MAIN, part);

real('A Ruby program', { timeout: 90_000 }, () => {
  it('stops, shows its values, changes them, reads what is typed and says what went wrong', async () => {
    const project = await makeProject({ 'shop/main.rb': MAIN, 'shop/steep.rb': STEEP });
    const [target] = await rubyDriver.find(project);
    expect(target).toMatchObject({ title: 'shop/main.rb', command: 'ruby shop/main.rb', kind: 'file' });
    expect(target?.needs).toBeUndefined();
    const seen = await watch(rubyDriver, project, target ?? null, {
      input: { args: ['a b'], stopAtStart: true },
      breakpoints: {
        'shop/main.rb': [
          { id: 'total', line: at('puts "total'), when: 'teas.size == 2' },
          { id: 'never', line: at('many = '), when: 'teas.empty?' },
          { id: 'log', line: at('sum += tea'), log: 'adding {tea.grams} to {sum}, {nope}, 100%' },
        ],
      },
    });
    const { session } = seen;
    expect(await seen.pause()).toMatchObject({ why: 'start' });
    expect((await session.stack())[0]).toMatchObject({ line: 1, name: 'the file itself', system: false });
    await session.goOn();
    expect(await seen.pause()).toMatchObject({ why: 'breakpoint', breakpointId: 'total' });
    expect(seen.text('log')).toBe('adding 3.5 to 0, {nope?}, 100%\nadding 2 to 3.5, {nope?}, 100%');
    const { values, by, frameId } = await local(session);
    expect(values.map(({ name, value, type }) => `${name}: ${type} = ${value.slice(0, 60)}`)).toEqual([
      'self: Object = main',
      'teas: Array = [#<Tea @grams=3.5, @name="Assam">, #<Tea @grams=2, @name="Se',
      expect.stringMatching(/^prices: Hash = \{"a" ?=> ?1, .*b.*\[1, nil\]\}$/),
      expect.stringMatching(/^many: Array = \[0, 1, 2, 3/),
      'sum: Float = 5.5',
      'name: NilClass = nil',
    ]);
    expect(await session.inside(by('many')?.ref ?? '', 950, 100)).toMatchObject({
      more: false,
      values: { length: 50 },
    });
    const inPrices = await session.inside(by('prices')?.ref ?? '', 0, 9);
    expect(inPrices.values.map(({ name, value }) => `${name} ${value}`)).toEqual(['"a" 1', ':b [1, nil]']);
    const teas = (await session.inside(by('teas')?.ref ?? '', 0, 9)).values;
    expect(teas).toHaveLength(2);
    const tea = teas[0]?.ref ?? '';
    expect((await session.inside(tea, 0, 9)).values).toMatchObject([
      { name: '@grams', value: '3.5', type: 'Float' },
      { name: '@name', value: '"Assam"', ref: null },
    ]);
    expect(await session.setValue(tea, '@grams', '4.5')).toMatchObject({ name: '@grams', value: '4.5' });
    expect(await session.setValue(by('prices')?.ref ?? '', '"a"', '5')).toMatchObject({ value: '5' });
    await expect(session.setValue(tea, '@grams', 'nope')).rejects.toMatchObject({ code: 'not-set' });

    const look = (text: string) => session.evaluate(text, { frameId, look: true });
    expect(await look('sum')).toMatchObject({ value: '5.5' });
    await expect(look('teas.clear')).rejects.toMatchObject({ code: 'may-change' });
    await expect(look('nope')).rejects.toMatchObject({ message: "There's no nope here." });
    await session.evaluate('sum = 9.5', { frameId });
    // There's a breakpoint in there. The answer still comes.
    expect(await session.evaluate('total(teas)', { frameId })).toMatchObject({ value: '6.5' });
    await expect(session.evaluate('raise "x"', { frameId })).rejects.toMatchObject({
      code: 'threw',
      message: 'x',
    });
    await session.step('over');
    expect(await seen.pause()).toMatchObject({ why: 'step' });
    expect((await session.stack())[0]).toMatchObject({ line: at('$stderr.puts') });
    await session.goOn();
    await seen.said('Name? ');
    await session.type('Sam é');
    // Not at the error in `careful`, because that one is caught.
    expect(await seen.pause()).toMatchObject({ why: 'exception', text: 'RuntimeError: no tea left' });
    await session.goOn();
    expect(await seen.end()).toBe(1);
    expect(seen.lines).toContainEqual({ kind: 'output', text: 'total 9.5 ["a b"]' });
    expect(seen.lines).toContainEqual({ kind: 'error', text: 'oops: é' });
    expect(seen.text('output')).toContain('hello Sam é');
    expect(seen.text()).not.toContain('DEBUGGER');
  });

  it('stops at every error when asked, steps into its own code only, and is stopped with all it started', async () => {
    const text = `require 'json'
def weigh(tea) = tea[:grams]
begin
  JSON.parse('{')
rescue JSON::ParserError
end
weigh(JSON.parse('{"grams": 1}', symbolize_names: true))
child = spawn('sleep', '60')
puts "child #{child}"
loop { sleep 0.01 }
`;
    const project = await makeProject({ 'main.rb': text });
    const target = await rubyDriver.forFile(project, 'main.rb');
    const seen = await watch(rubyDriver, project, target, {
      stopOnErrors: 'all',
      breakpoints: { 'main.rb': [{ id: 'weigh', line: 7 }] },
    });
    const { session } = seen;
    expect(await seen.pause()).toMatchObject({
      why: 'exception',
      text: expect.stringContaining('JSON::ParserError'),
    });
    await session.setStopOnErrors('never');
    await session.goOn();
    expect(await seen.pause()).toMatchObject({ why: 'breakpoint' });
    await session.step('into');
    await seen.pause();
    expect((await session.stack())[0]).toMatchObject({ line: 2 });
    await session.goOn();
    const pid = Number(/child (\d+)/.exec((await seen.said('child ')).text)?.[1]);
    await session.pause();
    expect(await seen.pause()).toMatchObject({ why: 'pause' });
    await session.goOn();
    await session.stop();
    expect(await seen.end()).toBeNull();
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), 3000);
  });

  // On Windows itself nothing gets through to a thread that sleeps. The person is told, and it pauses at its next line.
  it.skipIf(process.platform === 'win32')(
    'is paused without its own Ctrl+C, also where the usual signal is missing',
    async () => {
      const project = await makeProject({
        // What Windows says about it. There it's true without this.
        'no_urg.rb': `module NoUrg
  def trap(signal, ...) = signal.to_s.include?('URG') ? raise(ArgumentError, 'unsupported signal') : super
end
Object.prepend(NoUrg)
`,
        'server.rb': `require 'socket'
trap('INT') { puts 'closing'; exit 3 }
puts 'open'
loop do
  sleep 0.02
end
`,
        'waits.rb': `puts 'open'
name = $stdin.gets
puts "hello #{name}"
`,
      });
      const pretend = { RUBYLIB: project.root, RUBYOPT: '-rno_urg' };
      for (const file of ['server.rb', 'waits.rb']) {
        const target = await rubyDriver.forFile(project, file);
        const seen = await watch(rubyDriver, project, target, { input: { env: pretend } });
        await seen.said('open');
        await seen.session.pause();
        expect(await seen.pause()).toMatchObject({ why: 'pause' });
        const stack = await seen.session.stack();
        expect(stack.find(({ system }) => !system)).toMatchObject({ file: path.join(project.root, file) });
        expect(await seen.session.evaluate('1 + 1', {})).toMatchObject({ value: '2' });
        await seen.session.goOn();
        if (file === 'waits.rb') {
          await seen.session.type('Sam é');
          await seen.said('hello Sam é');
          expect(await seen.end()).toBe(0);
        } else await seen.session.stop();
        expect(seen.text()).not.toContain('closing');
      }
    },
  );
});
