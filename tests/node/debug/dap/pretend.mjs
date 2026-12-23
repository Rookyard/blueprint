/**
 * Pretends to be every tool a debugger needs: compilers that write a file, and debuggers that speak the
 * protocol about a program that isn't there. Its first word says who it is.
 */
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const [who, ...args] = process.argv.slice(2);
const after = (name) => args[args.indexOf(name) + 1];
const make = (file) => fs.writeFileSync(file, 'a program');
const SAYS = 'hello from the program\n';

if (who === 'cargo') {
  if (args[0] === 'locate-project') console.log(path.resolve('Cargo.toml'));
  else {
    const program = path.resolve('tea-shop');
    make(program);
    console.log(JSON.stringify({ reason: 'compiler-artifact', executable: null }));
    console.log(JSON.stringify({ reason: 'compiler-artifact', executable: program }));
  }
} else if (who === 'compiler') {
  const file = args.find((arg) => arg.startsWith('-femit-bin='))?.slice('-femit-bin='.length) ?? after('-o');
  if (process.env.SDKROOT) console.error(`headers from ${process.env.SDKROOT}`);
  if (file) make(file);
} else if (who === 'dotnet') {
  if (args[0] === 'msbuild') console.log(path.resolve('bin/Debug/tea.dll'));
} else if (args.includes('--launch-target')) {
  // What LLDB puts in front of the program, for it to be started by somebody else.
  process.stdout.write(SAYS);
  const over = after('--comm-file');
  setInterval(() => {
    if (!fs.existsSync(over)) return;
    fs.rmSync(over, { force: true });
    process.exit(0);
  }, 20);
} else if (who === 'lldb') speak(process.stdin, process.stdout, 'terminal');
else if (who === 'netcoredbg') speak(process.stdin, process.stdout, 'events');
else if (who === 'dlv') {
  const socket = net.connect(Number(after('dap').split(':').pop()), '127.0.0.1');
  speak(socket, socket, 'own');
} else if (who === 'rdbg') {
  const door = args.find((arg) => arg.startsWith('--sock-path='))?.slice('--sock-path='.length);
  const server = net.createServer((socket) => speak(socket, socket, 'own'));
  server.listen(door ?? { port: 0, host: '127.0.0.1' }, () => {
    const place = door ?? `127.0.0.1:${server.address().port}`;
    process.stderr.write(`DEBUGGER: Debugger can attach via something (${place})\n`);
  });
}

function speak(input, output, prints) {
  let seq = 0;
  let rest = Buffer.alloc(0);
  let points = [];
  let functions = [];
  let program = '';
  let inTerminal = false;
  /** The file and line it stands at. */
  let at = null;
  const waiting = new Map();
  const over = path.join(os.tmpdir(), `blueprint-pretend-${process.pid}`);
  const send = (message) => {
    const text = JSON.stringify({ seq: ++seq, ...message });
    output.write(`Content-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`);
  };
  const event = (name, body) => send({ type: 'event', event: name, body });
  const stop = (reason, more) => event('stopped', { reason, threadId: 1, allThreadsStopped: true, ...more });
  const end = () => {
    if (inTerminal) fs.writeFileSync(over, '');
    event('exited', { exitCode: 0 });
    event('terminated');
    if (prints === 'own') setTimeout(() => process.exit(0), 50);
  };
  const run = () => {
    if (prints === 'own') process.stdout.write(SAYS);
    if (prints === 'events' || (prints === 'terminal' && !inTerminal))
      event('output', { category: 'stdout', output: SAYS });
    // Asked to stop in a function of this name, LLDB finds the one that starts the program first.
    if (functions.some((name) => /main/.test(name)) && prints === 'terminal') {
      const name = `${path.basename(program)}\`main`;
      const source = { name, path: path.join(path.dirname(program), name), sourceReference: 7 };
      at = { file: source.path, source, line: 1 };
      return stop('function breakpoint', { hitBreakpointIds: [1] });
    }
    const [first] = points;
    if (args.includes('waits')) at = { file: 'main.x', line: 1 };
    else if (!first) return end();
    if (!first) return;
    at = { file: first.file, line: first.line };
    stop('breakpoint', { hitBreakpointIds: [first.id] });
  };
  const answers = {
    initialize: () => ({ supportsConfigurationDoneRequest: true }),
    launch: (given) => {
      program = given.program ?? '';
    },
    attach: () => undefined,
    setBreakpoints: ({ source, breakpoints }) => {
      points = points.filter(({ file }) => file !== source.path);
      const mine = breakpoints.map(({ line }) => ({ id: line + 100, line, file: source.path }));
      points.push(...mine);
      return { breakpoints: mine.map(({ id, line }) => ({ id, line, verified: true })) };
    },
    setFunctionBreakpoints: ({ breakpoints }) => {
      functions = breakpoints.map(({ name }) => name);
      return { breakpoints: breakpoints.map(() => ({ verified: true })) };
    },
    setExceptionBreakpoints: () => ({}),
    configurationDone: () => void setTimeout(run, 10),
    threads: () => ({ threads: [{ id: 1, name: 'main' }] }),
    stackTrace: () => {
      const own = { id: 2, name: 'main', line: at.line, column: 1, source: at.source ?? { path: at.file } };
      const library = {
        id: 1,
        name: 'print',
        line: 1,
        column: 1,
        source: { path: path.resolve('/library/print.x') },
      };
      return { stackFrames: at.inside ? [library, own] : [own] };
    },
    scopes: () => ({ scopes: [{ name: 'Locals', variablesReference: 1, expensive: false }] }),
    variables: () => ({ variables: [{ name: 'count', value: '3', type: 'int', variablesReference: 0 }] }),
    evaluate: ({ expression }) => {
      if (expression !== 'count') throw new Error(`error: use of undeclared identifier '${expression}'`);
      return { result: '3', type: 'int', variablesReference: 0 };
    },
    // Into a library first, like every real one does.
    stepIn: () => {
      if (at.out) at = { file: at.file, line: at.line + 1 };
      else at.inside = true;
      setTimeout(() => stop('step'), 5);
    },
    stepOut: () => {
      at.inside = false;
      at.out = true;
      setTimeout(() => stop('step'), 5);
    },
    next: () => {
      at.line++;
      setTimeout(() => stop('step'), 5);
    },
    continue: () => {
      const [first] = points;
      if (!at.source || !first) return void setTimeout(end, 5);
      at = { file: first.file, line: 2 };
      setTimeout(() => stop('function breakpoint', { hitBreakpointIds: [1] }), 5);
    },
    // Its next line comes late.
    pause: () => void setTimeout(() => stop('pause'), 3500),
    disconnect: () => void setTimeout(() => process.exit(0), 20),
  };
  const take = (message) => {
    if (message.type === 'response') return waiting.get(message.request_seq)?.();
    const { command, arguments: given = {}, seq: request_seq } = message;
    let reply;
    try {
      reply = { success: true, body: answers[command](given) };
    } catch (error) {
      reply = { success: false, message: error.message };
    }
    const answer = () => send({ type: 'response', command, request_seq, ...reply });
    if (command === 'launch' && given.runInTerminal) {
      inTerminal = true;
      waiting.set(seq + 1, () => {
        answer();
        event('initialized');
      });
      const start = ['lldb', '--comm-file', over, '--launch-target', given.program, ...given.args];
      return send({ type: 'request', command: 'runInTerminal', arguments: { args: start, cwd: given.cwd } });
    }
    answer();
    if (command === (prints === 'terminal' ? 'launch' : 'initialize')) event('initialized');
  };
  input.on('data', (chunk) => {
    rest = Buffer.concat([rest, chunk]);
    while (true) {
      const head = rest.indexOf('\r\n\r\n');
      if (head < 0) return;
      const length = Number(/Content-Length: (\d+)/.exec(rest.subarray(0, head).toString())[1]);
      if (rest.length < head + 4 + length) return;
      const text = rest.subarray(head + 4, head + 4 + length).toString();
      rest = rest.subarray(head + 4 + length);
      take(JSON.parse(text));
    }
  });
  input.on('error', () => {});
}
