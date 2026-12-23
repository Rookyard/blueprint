/** Debug for the browser preview, which has no programs to run: a small made-up story that answers like the real one. */
import type { Emitter } from '../core/emitter';
import type { OpenProject } from '../core/project';
import {
  AppError,
  type Breakpoint,
  type DebugApi,
  type DebugFrame,
  type DebugLine,
  type DebugPause,
  type DebugSession,
  type DebugStart,
  type DebugTarget,
  type DebugValue,
  newId,
  type StepKind,
  type StopOnErrors,
  symbolId,
} from '../shared';

/** One function on the way, with what it knows at that moment. */
interface Place {
  name: string;
  path: string;
  line: number;
  symbol?: string;
  vars: Record<string, unknown>;
}
/** Where the made-up program is after each line. The place it's in comes last. */
interface Beat {
  stack: Place[];
  /** What it breaks on. */
  error?: string;
  prints?: string;
}

const teas = [
  { id: 'sencha', name: 'Sencha', heat: 75, steep: 75, strength: 'light' },
  { id: 'assam', name: 'Assam', heat: 98, steep: 240, strength: 'strong' },
  { id: 'oolong', name: 'Oolong', heat: 90, steep: 180, strength: 'medium' },
  { id: 'rooibos', name: 'Rooibos', heat: 100, steep: 300, strength: 'medium' },
  { id: 'mint', name: 'Mint', heat: 95, steep: 270, strength: 'light' },
];
const factor: Record<string, number> = { light: 0.85, medium: 1, strong: 1.2 };
/** Stands for a function of the program. */
class Fn {
  constructor(readonly name: string) {}
}

/** The app draws itself once, with another tea each time. */
function kettleRound(round: number): Beat[] {
  const tea = teas[round % teas.length] ?? teas[0];
  const brews = teas
    .slice(0, round % 3)
    .map((t, i) => ({ teaId: t.id, name: t.name, at: 1766400000000 + i }));
  const base = (tea?.steep ?? 0) * (factor[tea?.strength ?? 'medium'] ?? 1);
  const seconds = Math.round(base / 5) * 5;
  const app = (line: number, more: object = {}): Place => ({
    name: 'App',
    path: 'src/App.tsx',
    line,
    symbol: 'App',
    vars: { tea, brews, setTea: new Fn('setTea'), finish: new Fn('finish'), ...more },
  });
  const steep = (name: string, line: number, vars: object): Place => ({
    name,
    path: 'src/lib/steep.ts',
    line,
    symbol: name,
    vars: { ...vars },
  });
  const hook = (line: number, more: object = {}): Place => ({
    name: 'useCountdown',
    path: 'src/hooks/useCountdown.ts',
    line,
    symbol: 'useCountdown',
    vars: { seconds, onDone: new Fn('finish'), ...more },
  });
  const left = Math.max(0, seconds - round * 0.2);
  const tick = (line: number, more: object = {}): Place => ({
    ...hook(line, { total: seconds, left, running: true }),
    name: 'tick',
    vars: { left, running: true, endsAt: 1766400000000 + seconds * 1000, ...more },
  });
  return [
    { stack: [app(14)] },
    { stack: [app(14), steep('steepSeconds', 11, { tea, cup: 1 })] },
    { stack: [app(14), steep('steepSeconds', 12, { tea, cup: 1, base })] },
    {
      stack: [
        app(14),
        steep('steepSeconds', 12, { tea, cup: 1, base }),
        steep('extraForCup', 17, { cup: 1 }),
      ],
    },
    {
      stack: [
        app(14),
        steep('steepSeconds', 12, { tea, cup: 1, base }),
        steep('roundToFive', 22, { seconds: base }),
      ],
    },
    { stack: [app(14), hook(14)] },
    { stack: [app(14), hook(15, { total: seconds })] },
    { stack: [app(14), hook(16, { total: seconds, left: seconds })] },
    { stack: [app(14), hook(17, { total: seconds, left: seconds, running: false })] },
    {
      stack: [
        app(14),
        hook(20, { total: seconds, left: seconds, running: false, done: { current: new Fn('finish') } }),
      ],
    },
    {
      stack: [app(26, { timer: { left: seconds, total: seconds, running: false, start: new Fn('start') } })],
    },
    { stack: [tick(24)] },
    { stack: [tick(25, { next: left - 0.2 })] },
    { stack: [tick(30, { next: left - 0.2 })] },
  ];
}

/** The importer meets a cell somebody typed with the letter O. */
function importRound(): Beat[] {
  const path = 'tools/import_teas.py';
  const rows = [
    { name: 'Sencha', heat: '75', steep: '1:15', strength: 'light' },
    { name: 'Earl Grey', heat: '96', steep: '3:3O', strength: 'medium' },
  ];
  const at = (name: string, line: number, vars: object, symbol = name): Place => ({
    name,
    path,
    line,
    symbol,
    vars: { ...vars },
  });
  const file = at('<module>', 56, { HEADER: "import type { Tea } from './types';\n\n" }, '');
  const main = (line: number, more: object = {}) =>
    at('main', line, { source: 'teas.csv', target: 'src/data/teas.ts', ...more });
  const writer = { target: 'src/data/teas.ts' };
  const write = at('write', 44, { self: writer, rows }, 'TeaWriter.write');
  const line = (row: object) => at('line', 38, { self: writer, row }, 'TeaWriter.line');
  const [first, second] = rows as [(typeof rows)[0], (typeof rows)[1]];
  return [
    { stack: [file, main(50)] },
    { stack: [file, main(50), at('read_rows', 14, { path: 'teas.csv' })] },
    { stack: [file, main(51, { rows })], prints: 'Read 2 rows from teas.csv' },
    { stack: [file, main(51, { rows }), write, line(first)] },
    { stack: [file, main(51, { rows }), write, line(first), at('to_seconds', 23, { text: first.steep })] },
    {
      stack: [
        file,
        main(51, { rows }),
        write,
        line(first),
        at('to_seconds', 26, { text: first.steep, minutes: '1', seconds: '15' }),
      ],
    },
    { stack: [file, main(51, { rows }), write, line(second)] },
    { stack: [file, main(51, { rows }), write, line(second), at('to_seconds', 23, { text: second.steep })] },
    {
      stack: [
        file,
        main(51, { rows }),
        write,
        line(second),
        at('to_seconds', 26, { text: second.steep, minutes: '3', seconds: '3O' }),
      ],
      error: "ValueError: invalid literal for int() with base 10: '3O'",
    },
  ];
}

const DEV: DebugTarget = {
  id: 'npm:dev',
  language: 'javascript',
  title: 'npm run dev',
  command: 'npm run dev',
  kind: 'script',
};
const IMPORT: DebugTarget = {
  id: 'py:tools/import_teas.py',
  language: 'python',
  title: 'tools/import_teas.py',
  command: 'python tools/import_teas.py',
  kind: 'file',
  path: 'tools/import_teas.py',
};
const TESTS: DebugTarget = {
  id: 'py:pytest',
  language: 'python',
  title: 'Tests in tools',
  command: 'python -m pytest tools',
  kind: 'test',
  needs: { what: 'pytest', fix: 'python -m pip install pytest' },
};
const targets = [DEV, IMPORT, TESTS];

interface Running {
  session: DebugSession;
  beats: Beat[];
  round: number;
  /** The beat it's at. */
  at: number;
  lines: DebugLine[];
  refs: Map<string, unknown>;
  timer?: ReturnType<typeof setTimeout>;
  trail: string[];
  runTo?: { path: string; line: number };
}
const SHORT = 64;

export function pretendDebug(emitter: Emitter, project: () => OpenProject | null): DebugApi {
  const all = new Map<string, Running>();
  let points: Breakpoint[] = [];
  let onErrors: StopOnErrors = 'uncaught';
  let counter = 0;
  emitter.on('projects:closed', () => {
    for (const run of all.values()) clearTimeout(run.timer);
    all.clear();
    points = [];
  });

  const find = (id: string): Running => {
    const run = all.get(id);
    if (!run) throw new AppError('no-session', "That program isn't here anymore.");
    return run;
  };
  const change = (run: Running, patch: Partial<DebugSession>) => {
    run.session = { ...run.session, ...patch };
    emitter.emit('debug:changed', run.session);
  };
  const say = (run: Running, kind: DebugLine['kind'], text: string, more: Partial<DebugLine> = {}) => {
    const line: DebugLine = { sessionId: run.session.id, n: run.lines.length + 1, kind, text, ...more };
    run.lines.push(line);
    emitter.emit('debug:lines', [line]);
  };
  const tellPoints = () => emitter.emit('debug:breakpoints', points);
  const beatOf = (run: Running) => run.beats[run.at];
  const topOf = (beat: Beat | undefined) => beat?.stack.at(-1);

  const value = (run: Running, name: string, raw: unknown): DebugValue => {
    const inside = raw !== null && typeof raw === 'object' && !(raw instanceof Fn);
    let ref: string | null = null;
    if (inside) {
      ref = `v${++counter}`;
      run.refs.set(ref, raw);
    }
    const python = run.session.language === 'python';
    return {
      ref,
      name,
      value: write(raw, python),
      type: typeOf(raw, python),
      canSet: true,
      ...(Array.isArray(raw) ? { size: raw.length } : {}),
    };
  };
  const look = (run: Running, text: string, place = topOf(beatOf(run))): unknown => {
    const found = calculate(text, place?.vars ?? {});
    if (found === undefined && !/^[\w$.[\]]+$/.test(text.trim())) {
      throw new AppError('preview', 'This preview only knows names, like tea.name.');
    }
    if (found === undefined) {
      const python = run.session.language === 'python';
      const name = text.trim().split(/[.[]/)[0] ?? text;
      throw new AppError(
        'evaluate',
        python ? `NameError: name '${name}' is not defined` : `ReferenceError: ${name} is not defined`,
      );
    }
    return found;
  };

  /** Whether it stops here, and what it writes down on the way. */
  function stopsAt(run: Running, beat: Beat): DebugPause | null {
    const top = topOf(beat);
    if (!top) return null;
    const here = points.filter((p) => p.on && p.path === top.path && p.line === top.line);
    for (const point of here) {
      if (point.when && !calculate(point.when, top.vars)) continue;
      const hits = (point.hits ?? 0) + 1;
      points = points.map((p) => (p.id === point.id ? { ...p, hits } : p));
      tellPoints();
      if (point.after && hits < point.after) continue;
      if (point.log) {
        const text = point.log.replace(/\{([^}]+)\}/g, (_all, name: string) =>
          write(calculate(name, top.vars), run.session.language === 'python'),
        );
        say(run, 'log', text, { at: { path: top.path, line: top.line } });
        continue;
      }
      return pauseAt(top, 'breakpoint', { breakpointId: point.id });
    }
    if (run.runTo?.path === top.path && run.runTo.line === top.line) return pauseAt(top, 'step');
    if (beat.error && onErrors !== 'never') return pauseAt(top, 'exception', { text: beat.error });
    return null;
  }
  const pauseAt = (top: Place, why: DebugPause['why'], more: Partial<DebugPause> = {}): DebugPause => ({
    threadId: 'main',
    why,
    at: {
      path: top.path,
      line: top.line,
      column: 2,
      ...(top.symbol ? { symbolId: symbolId(top.path, top.symbol) } : {}),
    },
    ...more,
  });
  function stop(run: Running, pause: DebugPause) {
    run.refs.clear();
    delete run.runTo;
    emitter.emit('debug:path', { sessionId: run.session.id, symbols: run.trail.slice(-6) });
    change(run, { state: 'paused', paused: pause });
  }
  /** One line further. False at the end of the story. */
  function forward(run: Running): boolean {
    if (run.at >= run.beats.length - 1) return false;
    run.at++;
    const beat = beatOf(run);
    const top = topOf(beat);
    if (beat?.prints) say(run, 'output', beat.prints);
    if (top?.symbol) {
      const id = symbolId(top.path, top.symbol);
      if (run.trail.at(-1) !== id) run.trail.push(id);
    }
    return true;
  }
  const later = (run: Running, work: () => void, ms: number) => {
    clearTimeout(run.timer);
    run.timer = setTimeout(work, ms);
  };
  function end(run: Running, exitCode: number | null) {
    clearTimeout(run.timer);
    change(run, { state: 'ended', paused: undefined, exitCode, threads: [] });
  }
  function goOn(run: Running) {
    if (run.session.state !== 'running') change(run, { state: 'running', paused: undefined });
    const wasAt = beatOf(run);
    // Python stops at the error once. After that, it's over.
    if (wasAt?.error) {
      for (const text of [
        'Traceback (most recent call last):',
        `  File "tools/import_teas.py", line 26, in to_seconds`,
      ]) {
        say(run, 'error', text);
      }
      say(run, 'error', wasAt.error);
      later(run, () => end(run, 1), 120);
      return;
    }
    const from = topOf(wasAt);
    while (forward(run)) {
      const beat = beatOf(run);
      const top = topOf(beat);
      // Still on the line it was stopped at.
      if (!beat || (top?.path === from?.path && top?.line === from?.line)) continue;
      const pause = stopsAt(run, beat);
      if (pause) return later(run, () => stop(run, pause), 60);
    }
    if (run.session.language === 'python') return later(run, () => end(run, 0), 200);
    later(
      run,
      () => {
        run.round++;
        run.beats = kettleRound(run.round);
        run.at = -1;
        run.trail = [];
        goOn(run);
      },
      2400,
    );
  }
  function step(run: Running, kind: StepKind) {
    const depth = beatOf(run)?.stack.length ?? 0;
    if (beatOf(run)?.error) return goOn(run);
    change(run, { state: 'running', paused: undefined });
    later(
      run,
      () => {
        while (forward(run)) {
          const beat = beatOf(run);
          const top = topOf(beat);
          const now = beat?.stack.length ?? 0;
          const wanted = kind === 'into' || (kind === 'over' ? now <= depth : now < depth);
          const pause = beat && stopsAt(run, beat);
          if (pause && !wanted) return stop(run, pause);
          if (wanted && top) return stop(run, pause ?? pauseAt(top, 'step'));
        }
        goOn(run);
      },
      40,
    );
  }

  async function start(input: DebugStart): Promise<DebugSession> {
    const target =
      targets.find((t) => t.id === input.targetId || (input.path && t.path === input.path)) ?? DEV;
    if (target.needs) throw new AppError('needs', `${target.needs.what} isn't installed.`, target.needs.fix);
    const python = target.language === 'python';
    const run: Running = {
      session: {
        id: newId('debug'),
        start: input,
        title: input.port ? `Port ${input.port}` : input.path && !target.path ? input.path : target.title,
        language: target.language,
        state: 'starting',
        threads: [{ id: 'main', name: python ? 'MainThread' : 'Main', paused: false }],
        can: { setValue: true, conditions: true, logs: true },
      },
      beats: python ? importRound() : kettleRound(0),
      round: 0,
      at: -1,
      lines: [],
      refs: new Map(),
      trail: [],
    };
    all.set(run.session.id, run);
    points = points.map((p) => ({ ...p, state: 'set', hits: 0 }));
    tellPoints();
    change(run, {});
    later(
      run,
      () => {
        change(run, { state: 'running' });
        if (!python) {
          say(run, 'output', '> kettle@1.0.0 dev');
          say(run, 'output', '> vite');
          say(run, 'output', '  VITE ready in 214 ms');
          say(run, 'output', '  Local: http://localhost:5173/');
        }
        const first = run.beats[0]?.stack.at(-1);
        if (input.stopAtStart && first) {
          forward(run);
          stop(run, pauseAt(first, 'start'));
        } else goOn(run);
      },
      240,
    );
    return run.session;
  }

  return {
    targets: async () => (project() ? targets : []),
    targetFor: async (path) =>
      targets.find((t) => t.path === path) ??
      (/\.[cm]?[jt]s$/.test(path)
        ? {
            id: `node:${path}`,
            language: 'javascript',
            title: path,
            command: `node ${path}`,
            kind: 'file',
            path,
          }
        : null),
    sessions: async () => [...all.values()].map((run) => run.session),
    start,
    again: async (id) => {
      const run = find(id);
      if (run.session.state !== 'ended') end(run, null);
      all.delete(id);
      emitter.emit('debug:cleared', { sessionId: id });
      return start(run.session.start);
    },
    stop: async (id) => {
      const run = find(id);
      if (run.session.state !== 'ended') end(run, null);
    },
    clear: async (id) => {
      const run = all.get(id);
      if (!run) return;
      clearTimeout(run.timer);
      all.delete(id);
      emitter.emit('debug:cleared', { sessionId: id });
    },
    pause: async (id) => {
      const run = find(id);
      if (run.session.state !== 'running') return;
      clearTimeout(run.timer);
      const tick = run.beats.findIndex((b) => topOf(b)?.name === 'tick');
      run.at = Math.max(tick, 0) - 1;
      forward(run);
      const top = topOf(beatOf(run));
      if (top) stop(run, pauseAt(top, 'pause'));
    },
    goOn: async (id) => goOn(find(id)),
    step: async (id, kind) => step(find(id), kind),
    runTo: async (id, path, line) => {
      const run = find(id);
      run.runTo = { path, line };
      goOn(run);
    },

    stack: async (id) => {
      const run = find(id);
      const beat = beatOf(run);
      if (run.session.state !== 'paused' || !beat) return [];
      const own = beat.stack.map(
        (place, index): DebugFrame => ({
          id: String(index),
          name: place.name,
          from: 'project',
          path: place.path,
          line: place.line,
          column: 2,
          ...(place.symbol ? { symbolId: symbolId(place.path, place.symbol) } : {}),
        }),
      );
      const strange = (name: string, source: string, line: number, from: DebugFrame['from']): DebugFrame => ({
        id: name,
        name,
        from,
        source,
        line,
        column: 0,
      });
      const below =
        run.session.language === 'python'
          ? []
          : topOf(beat)?.name === 'tick'
            ? [strange('listOnTimeout', 'node:internal/timers', 605, 'system')]
            : [
                strange('renderWithHooks', 'node_modules/react-dom/client.js', 5529, 'package'),
                strange('updateFunctionComponent', 'node_modules/react-dom/client.js', 8897, 'package'),
                strange('performUnitOfWork', 'node_modules/react-dom/client.js', 15640, 'package'),
                strange('processTicksAndRejections', 'node:internal/process/task_queues', 103, 'system'),
              ];
      return [...own.reverse(), ...below];
    },
    scopes: async (id, frameId) => {
      const run = find(id);
      const place = beatOf(run)?.stack[Number(frameId)];
      const python = run.session.language === 'python';
      const scope = (name: string, raw: unknown, open: boolean) => {
        const ref = `v${++counter}`;
        run.refs.set(ref, raw);
        return { ref, name, value: '', open };
      };
      if (!place) return [scope('Local', {}, true)];
      return python
        ? [
            scope('Local', place.vars, true),
            scope('Global', { HEADER: 'import type { Tea }…', json: {} }, false),
          ]
        : [
            scope('Local', place.vars, true),
            scope('Module', { strengthFactor: factor, teas }, false),
            scope('Global', { document: {}, location: { href: 'http://localhost:5173/' } }, false),
          ];
    },
    inside: async (id, ref, from = 0, count = 100) => {
      const run = find(id);
      const raw = run.refs.get(ref);
      if (raw === undefined) throw new AppError('gone', "That value isn't there anymore.");
      const list = Object.entries(raw as object);
      return {
        values: list.slice(from, from + count).map(([name, one]) => value(run, name, one)),
        more: list.length > from + count,
      };
    },
    setValue: async (id, ref, name, text) => {
      const run = find(id);
      const into = run.refs.get(ref) as Record<string, unknown> | undefined;
      if (!into) throw new AppError('gone', "That value isn't there anymore.");
      into[name] = calculate(text, topOf(beatOf(run))?.vars ?? {}) ?? text;
      return value(run, name, into[name]);
    },
    evaluate: async (id, text, options) => {
      const run = find(id);
      const place = options?.frameId ? beatOf(run)?.stack[Number(options.frameId)] : undefined;
      if (options?.look) return value(run, text, look(run, text, place));
      say(run, 'asked', text);
      try {
        const answer = value(run, text, look(run, text, place));
        say(run, 'answer', answer.value, { value: answer });
        return answer;
      } catch (error) {
        say(run, 'problem', error instanceof Error ? error.message : String(error));
        throw error;
      }
    },
    lines: async (id, after = 0) => find(id).lines.filter((l) => l.n > after),
    type: async (id, text) => say(find(id), 'asked', text),

    breakpoints: async () => points,
    setBreakpoint: async ({ id, on = true, ...input }) => {
      const old = points.find((p) => p.id === id || (p.path === input.path && p.line === input.line));
      const running = [...all.values()].some((run) => run.session.state !== 'ended');
      const next: Breakpoint = {
        ...input,
        id: old?.id ?? newId('stop'),
        on,
        ...(running ? { state: 'set', hits: old?.hits ?? 0 } : {}),
      };
      points = old ? points.map((p) => (p.id === old.id ? next : p)) : [...points, next];
      tellPoints();
      return next;
    },
    removeBreakpoint: async (id) => {
      points = points.filter((p) => p.id !== id);
      tellPoints();
    },
    removeAllBreakpoints: async () => {
      points = [];
      tellPoints();
    },
    moveBreakpoints: async (_path, moves) => {
      points = points.map((p) => ({ ...p, line: moves.find((m) => m.id === p.id)?.line ?? p.line }));
      tellPoints();
    },
    stopOnErrors: async (when) => {
      onErrors = when ?? onErrors;
      return onErrors;
    },
  };
}

/** The way a person would write it, cut short. */
function write(raw: unknown, python: boolean, deep = 0): string {
  if (raw === undefined) return python ? 'None' : 'undefined';
  if (raw === null) return python ? 'None' : 'null';
  if (typeof raw === 'boolean') return python ? (raw ? 'True' : 'False') : String(raw);
  if (typeof raw === 'string') return python ? `'${raw.replace(/\n/g, '\\n')}'` : JSON.stringify(raw);
  if (typeof raw !== 'object') return String(raw);
  if (raw instanceof Fn) return python ? `<function ${raw.name}>` : `ƒ ${raw.name}()`;
  const list = Array.isArray(raw);
  if (deep > 1) return list ? '[…]' : '{…}';
  const parts = Object.entries(raw).map(([name, one]) => {
    const text = write(one, python, deep + 1);
    return list ? text : python ? `'${name}': ${text}` : `${name}: ${text}`;
  });
  let text = '';
  for (const part of parts) {
    if (text.length + part.length > SHORT) {
      text += text ? ', …' : '…';
      break;
    }
    text += text ? `, ${part}` : part;
  }
  if (list) return `[${text}]`;
  return text ? (python ? `{${text}}` : `{ ${text} }`) : '{}';
}
function typeOf(raw: unknown, python: boolean): string {
  if (raw instanceof Fn) return 'function';
  if (Array.isArray(raw)) return python ? 'list' : 'Array';
  if (raw === null || raw === undefined) return python ? 'NoneType' : String(raw);
  if (!python) return typeof raw === 'object' ? 'Object' : typeof raw;
  if (typeof raw === 'object') return 'dict';
  if (typeof raw === 'string') return 'str';
  return typeof raw === 'boolean' ? 'bool' : Number.isInteger(raw) ? 'int' : 'float';
}
const SIGNS: Record<string, (a: unknown, b: unknown) => boolean> = {
  '===': (a, b) => a === b,
  '==': (a, b) => a === b,
  '!==': (a, b) => a !== b,
  '!=': (a, b) => a !== b,
  '>=': (a, b) => Number(a) >= Number(b),
  '<=': (a, b) => Number(a) <= Number(b),
  '>': (a, b) => Number(a) > Number(b),
  '<': (a, b) => Number(a) < Number(b),
};
/** Names with dots, plain values and one comparison. The preview runs nobody's code. */
function calculate(text: string, vars: Record<string, unknown>): unknown {
  const both = /^(.+?)\s*(===|!==|==|!=|>=|<=|>|<)\s*(.+)$/.exec(text.trim());
  if (both) {
    const [, a = '', sign = '', b = ''] = both;
    return SIGNS[sign]?.(calculate(a, vars), calculate(b, vars));
  }
  const word = text.trim();
  if (/^(["']).*\1$/.test(word)) return word.slice(1, -1);
  if (/^-?\d+(\.\d+)?$/.test(word)) return Number(word);
  if (word === 'true' || word === 'false') return word === 'true';
  let at: unknown = vars;
  for (const part of word.replace(/\[(\w+)\]/g, '.$1').split('.')) {
    if (at === null || typeof at !== 'object' || !Object.hasOwn(at, part)) return undefined;
    at = (at as Record<string, unknown>)[part];
  }
  return at;
}
