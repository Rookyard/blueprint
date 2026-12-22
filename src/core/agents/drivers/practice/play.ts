/** Plays a script: reads, asks, types, leaves notes, and really changes the files. */
import {
  AppError,
  baseName,
  type ChatItem,
  nameOfSymbol,
  newId,
  type ProjectPath,
  type Range,
  symbolId,
  type ToolKind,
} from '../../../../shared';
import type { DriverContext, TurnResult } from '../../../ports';
import { describeConnections, findSymbolSoon } from '../blueprint-tools';
import { Desk, type TextFile } from '../key/desk';
import { plan, type State } from './edits';
import type { Script, ScriptFile, ScriptNote } from './scripts';

type ToolItem = Extract<ChatItem, { type: 'tool' }>;
type Steps = Extract<ChatItem, { type: 'plan' }>['steps'];

const now = () => new Date().toISOString();
const lineAt = (text: string, at: number) => text.slice(0, at).split('\n').length;
const lines = (from: number, to: number): Range => ({
  start: { line: from, column: 0 },
  end: { line: Math.max(from, to), column: 0 },
});

/** The person stopped it. */
class Stopped extends Error {}
/** The person changed a file in a way the script doesn't know. */
class Lost extends Error {
  constructor(readonly path: ProjectPath) {
    super();
  }
}

export class Player {
  private desk: Desk;

  constructor(
    private context: DriverContext,
    private signal: AbortSignal,
    /** 1 is for people. 0 is for tests. */
    private pace: number,
  ) {
    this.desk = new Desk(context.folder, context.root);
  }

  // ---- speaking and waiting ------------------------------------------------------------------

  private rest(ms: number): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.signal.aborted) return reject(new Stopped());
      if (this.pace === 0) return resolve();
      const quit = () => {
        clearTimeout(timer);
        reject(new Stopped());
      };
      const timer = setTimeout(() => {
        this.signal.removeEventListener('abort', quit);
        resolve();
      }, ms * this.pace);
      this.signal.addEventListener('abort', quit, { once: true });
    });
  }
  /** Says something a few words at a time. */
  async say(text: string) {
    const item = { id: newId('i'), at: now(), type: 'agent' as const };
    const words = text.split(/(?<=\s)/);
    let said = '';
    try {
      for (const [index, word] of words.entries()) {
        said += word;
        if (index % 2 === 1 || index === words.length - 1) {
          this.context.say({ ...item, text: said, streaming: true });
          await this.rest(/[.:?!]\s$/.test(word) ? 170 : 42);
        }
      }
    } finally {
      this.context.say({ ...item, text: said.trimEnd(), streaming: false });
    }
  }
  private step(kind: ToolKind, title: string, path?: ProjectPath, line?: number) {
    let item: ToolItem = {
      id: newId('i'),
      at: now(),
      type: 'tool',
      kind,
      title,
      status: 'running',
      places: path ? [{ path, line }] : [],
      edits: [],
    };
    this.context.say(item);
    return {
      end: (
        status: 'done' | 'failed',
        patch: Partial<Pick<ToolItem, 'edits' | 'output' | 'places'>> = {},
      ) => {
        item = { ...item, ...patch, status, endedAt: now() };
        this.context.say(item);
      },
    };
  }
  /** Runs one step, and never leaves it looking busy. */
  private async during<T>(
    [kind, title, path, line]: [ToolKind, string, ProjectPath?, number?],
    work: () => Promise<{ value: T; show?: Partial<Pick<ToolItem, 'edits' | 'output' | 'places'>> }>,
  ): Promise<T> {
    const step = this.step(kind, title, path, line);
    try {
      const { value, show } = await work();
      step.end('done', show);
      return value;
    } catch (error) {
      step.end('failed', error instanceof Stopped ? { output: 'Stopped before this was done.' } : {});
      throw error;
    }
  }

  // ---- the play --------------------------------------------------------------------------------

  /** `introduced`: the person already heard who this is. */
  async play(script: Script, introduced: boolean): Promise<TurnResult> {
    try {
      return await this.acts(script, introduced);
    } catch (error) {
      if (error instanceof Stopped || this.signal.aborted) return { reason: 'stopped' };
      if (error instanceof Lost) {
        await this.say(this.lostWords(error.path)).catch(() => {});
        return { reason: this.signal.aborted ? 'stopped' : 'done' };
      }
      throw error;
    } finally {
      this.context.focus(null);
    }
  }
  /** Somebody else changed the same function. It can't judge that, but it can see if its own part is there. */
  async lookAgain(script: Script): Promise<TurnResult> {
    try {
      const { path, function: name } = script.reads.at(-1) ?? script.proof;
      let whole = false;
      try {
        await this.read(path, name);
        const answers = await Promise.all(
          script.question.choices.map((c) => this.survey(script.files(c.id))),
        );
        whole = answers.some((files) => files.every((f) => f.state.kind === 'done'));
      } catch (error) {
        if (!(error instanceof Lost)) throw error;
      }
      await this.say(
        whole
          ? "I read it again. Everything I added is still there, next to the other change. I follow a script, so that's all I can tell."
          : "I read it again, and not everything I added is there anymore. I follow a script, so I'm leaving it as it is. The timeline has both versions.",
      );
      return { reason: 'done' };
    } catch (error) {
      if (error instanceof Stopped || this.signal.aborted) return { reason: 'stopped' };
      throw error;
    } finally {
      this.context.focus(null);
    }
  }
  private lostWords(path: ProjectPath) {
    return `You changed ${baseName(path)} since my script was written, and I can't find my place in it. I only know the original, so I'm leaving your version alone. If you want to see me do this one, go back to the start on the timeline first.`;
  }

  private async acts(script: Script, introduced: boolean): Promise<TurnResult> {
    // Before a word is said: is there anything to do, and does it still fit?
    const first = script.question.choices[0]?.id ?? '';
    const before = await this.survey(script.files(first));
    const finished = before.filter((s) => s.state.kind === 'done').length;
    if (finished === before.length) {
      await this.say(
        "I follow a script, and this part of it is already in your project. Go back on the timeline and I'll do it again, or pick something else.",
      );
      return { reason: 'done' };
    }
    const blocked = before.find((s) => s.state.kind === 'blocked');
    if (blocked) throw new Lost(blocked.file.path);

    const who = introduced
      ? 'Still following my script.'
      : "I'm the practice agent, so this follows a script, but the code is real.";
    await this.say(
      `${who} ${finished > 0 ? 'A part of this is already here, so I pick up from there.' : script.opening}`,
    );
    await this.rest(700);
    const steps: Steps = [
      { text: 'Look at how it works now', status: 'doing' },
      ...script.files(first).map((file) => ({ text: file.step, status: 'todo' as const })),
      { text: 'Check that everything is connected', status: 'todo' },
    ];
    const planItem = { id: newId('i'), at: now(), type: 'plan' as const };
    const showPlan = (doing: number) =>
      this.context.say({
        ...planItem,
        steps: steps.map((s, i) => ({ ...s, status: i < doing ? 'done' : i === doing ? 'doing' : 'todo' })),
      });
    showPlan(0);

    for (const read of script.reads) await this.read(read.path, read.function);
    await this.lookUp(script.asksBlueprint.path, script.asksBlueprint.function);
    if (finished === 0) await this.say(script.found);
    await this.rest(500);

    const choice = await this.ask(script);
    if (choice === null) {
      await this.say("All right, I'm leaving everything as it is.");
      return { reason: 'done' };
    }
    const files = script.files(choice);
    for (const [index, file] of files.entries()) {
      showPlan(index + 1);
      await this.write(file);
      await this.leaveNotes(file.path, file.notes);
    }
    showPlan(files.length + 1);
    const { path, function: name, usedBy } = script.proof;
    const connected = (await this.lookUp(path, name)).includes(usedBy);
    showPlan(files.length + 2);
    await this.say(
      connected
        ? script.closing(choice)
        : `${script.closing(choice)} One thing: the blueprint doesn't show ${usedBy} using \`${name}\` yet, so have a look at that wire.`,
    );
    return { reason: 'done' };
  }

  private async survey(files: ScriptFile[]): Promise<Array<{ file: ScriptFile; state: State }>> {
    return Promise.all(files.map(async (file) => ({ file, state: (await this.look(file)).state })));
  }
  private async look(file: ScriptFile): Promise<{ disk: TextFile | null; state: State }> {
    const disk = await this.desk.read(file.path).catch(() => {
      throw new Lost(file.path);
    });
    if (!file.whole) return { disk, state: plan(disk?.text ?? null, file.edits ?? []) };
    const { text, name } = file.whole;
    if (disk === null) {
      return {
        disk,
        state: { kind: 'ready', after: text, typing: [{ typed: { at: 0, over: 0, text }, name }] },
      };
    }
    // The person may have made it their own since. As long as the function is there, it counts.
    return { disk, state: { kind: disk.text.includes(`function ${name}(`) ? 'done' : 'blocked' } };
  }

  private async ask(script: Script): Promise<string | null> {
    const { title, detail, choices, no } = script.question;
    this.context.focus({ doing: 'think', title: 'Waiting for your answer' });
    const answer = await Promise.race([
      this.context.ask({
        title,
        detail,
        risk: 'low',
        options: [
          ...choices.map((c) => ({ ...c, meaning: 'allow' as const })),
          { id: 'no', label: no, meaning: 'deny' as const },
        ],
      }),
      this.stopped(),
    ]);
    if (this.signal.aborted) throw new Stopped();
    return choices.some((c) => c.id === answer) ? answer : null;
  }
  private stopped(): Promise<never> {
    return new Promise((_, reject) => {
      if (this.signal.aborted) reject(new Stopped());
      this.signal.addEventListener('abort', () => reject(new Stopped()), { once: true });
    });
  }

  /** Goes through a file and stops at the function that matters. */
  private async read(path: ProjectPath, name: string) {
    const title = `Read ${baseName(path)}`;
    await this.during(['read', title, path, 1], async () => {
      const file = await this.desk.read(path);
      if (!file) throw new Lost(path);
      const graph = await this.context.graph();
      const boxes = (graph.files[path]?.symbols ?? [])
        .map((id) => graph.symbols[id])
        .filter((s) => s !== undefined)
        .filter((s) => !s.parentId && s.kind !== 'type' && s.kind !== 'value' && s.kind !== 'file')
        .sort((a, b) => a.range.start.line - b.range.start.line);
      const until = boxes.findIndex((s) => s.name === name);
      const stops = boxes.slice(0, until === -1 ? 2 : until + 1).slice(-3);
      if (stops.length === 0) this.context.focus({ doing: 'read', title, path });
      for (const [index, box] of stops.entries()) {
        this.context.focus({ doing: 'read', title, path, range: box.range, symbolId: box.id });
        await this.rest(index === stops.length - 1 ? 1100 : 550);
      }
      const last = stops.at(-1);
      return { value: undefined, show: { places: [{ path, line: last?.range.start.line ?? 1 }] } };
    });
  }

  /** The blueprint may still be busy with what was just written. */
  private find(path: ProjectPath, name: string) {
    return findSymbolSoon(this.context, path, name, (ms) => this.rest(ms));
  }

  /** Asks the real blueprint, and shows what it said. */
  private async lookUp(path: ProjectPath, name: string): Promise<string> {
    const title = `Read what ${name} connects to`;
    return this.during(['read', title, path], async () => {
      let words: string;
      try {
        const symbol = await this.find(path, name);
        this.context.focus({ doing: 'read', title, path, symbolId: symbol.id, range: symbol.range });
        await this.rest(1300);
        words = describeConnections(await this.context.graph(), path, name);
      } catch (error) {
        if (error instanceof Stopped) throw error;
        words = error instanceof AppError ? error.message : 'The blueprint is still being drawn.';
      }
      return { value: words, show: { output: words } };
    });
  }

  private async write(file: ScriptFile) {
    const { path } = file;
    const { disk, state } = await this.look(file);
    if (state.kind === 'done') return;
    if (state.kind === 'blocked') throw new Lost(path);
    const title = `${disk ? 'Edit' : 'Write'} ${baseName(path)}`;
    await this.during(['edit', title, path, 1], async () => {
      const start = await this.type(path, title, disk?.text ?? '', state);
      // They may have been typing in the same file. Then this goes around what they wrote.
      const latest = await this.look(file);
      if (this.signal.aborted) throw new Stopped();
      if (latest.state.kind === 'blocked') throw new Lost(path);
      if (latest.state.kind === 'done') return { value: undefined };
      const { after } = latest.state;
      await this.context.writeFile(path, this.desk.dress(after, latest.disk));
      return {
        value: undefined,
        show: {
          places: [{ path, line: start }],
          edits: [{ path, before: latest.disk?.text ?? null, after }],
        },
      };
    });
    await this.rest(450);
  }

  /** Types at a speed people can follow: quick in the middle of a word, slower at the end of a line. */
  private async type(
    path: ProjectPath,
    title: string,
    text: string,
    state: Extract<State, { kind: 'ready' }>,
  ) {
    let draft = text;
    let firstLine = 0;
    for (const { typed, name } of state.typing) {
      const from = lineAt(draft, typed.at) + (typed.text.startsWith('\n') ? typed.text.search(/[^\n]/) : 0);
      firstLine ||= from;
      const show = (put: string, over: number, showTyping = true) => {
        const all = draft.slice(0, typed.at) + put + draft.slice(typed.at + over);
        this.context.focus({
          doing: 'edit',
          title,
          path,
          symbolId: name ? symbolId(path, name) : undefined,
          range: lines(from, showTyping ? lineAt(all, typed.at + put.length) : from),
          draft: all,
        });
      };
      // Finds the place first, so the eye gets there before the letters do.
      show(draft.slice(typed.at, typed.at + typed.over), typed.over, false);
      await this.rest(500);
      let put = '';
      while (put.length < typed.text.length) {
        const rest = typed.text.slice(put.length);
        // Spaces at the start of a line come at once, as they do in an editor.
        const piece = /^\n[ \n]*/.exec(rest)?.[0] ?? rest.slice(0, 3).split('\n')[0] ?? '';
        put += piece || rest.slice(0, 1);
        show(put, typed.over);
        await this.rest(piece.startsWith('\n') ? 90 : 36);
      }
      draft = draft.slice(0, typed.at) + typed.text + draft.slice(typed.at + typed.over);
      await this.rest(220);
    }
    return firstLine || 1;
  }

  private async leaveNotes(path: ProjectPath, notes: ScriptNote[]) {
    if (this.context.wantsNotes() !== 'always') return;
    for (const note of notes) {
      let id: string;
      let line: number;
      try {
        const symbol = await this.find(path, note.function);
        id = symbol.id;
        line = symbol.nameRange.start.line;
      } catch (error) {
        if (error instanceof Stopped) throw error;
        // The person may have taken it out again already.
        continue;
      }
      const already = (await this.context.notes?.())?.some(
        (n) => n.symbolId === id && n.title === note.title && n.state !== 'lost',
      );
      if (already) continue;
      const title = `Leave a note on ${nameOfSymbol(id).split('.').pop()}`;
      await this.during(['note', title, path, line], async () => {
        this.context.focus({ doing: 'note', title, path, symbolId: id });
        await this.rest(800);
        if (this.signal.aborted) throw new Stopped();
        await this.context.addNote({
          path,
          symbolId: id,
          kind: note.kind,
          title: note.title,
          body: note.body,
        });
        return { value: undefined, show: { output: `${note.title}\n${note.body}` } };
      });
      await this.rest(350);
    }
  }
}
