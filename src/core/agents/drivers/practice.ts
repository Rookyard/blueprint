/**
 * v0 of the practice agent. Owned by the `own-agent` area.
 * It follows a script and says so. It never talks to any service.
 */
import { newId } from '../../../shared';
import { toText } from '../../platform';
import type { AgentDriver, DriverContext, DriverSession, TurnResult } from '../../ports';
import { PRACTICE_KIND } from '../catalog';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const practiceDriver: AgentDriver = {
  handles: (agent) => agent.kind === PRACTICE_KIND,
  check: async () => ({ ok: true, message: 'Ready. This one follows a script.' }),
  start: async (context) => new PracticeSession(context),
};

class PracticeSession implements DriverSession {
  private stopped = false;
  constructor(private context: DriverContext) {}

  async send(): Promise<TurnResult> {
    this.stopped = false;
    const { context } = this;
    const say = (text: string) =>
      context.say({ id: newId('i'), at: new Date().toISOString(), type: 'agent', text, streaming: false });
    if (!context.isSample) {
      say(
        "I'm the practice agent, so I only know the practice project. Connect a real agent to work on this one.",
      );
      return { reason: 'done' };
    }
    say(
      "I'll follow my practice script: a second cup from the same leaves needs a longer steep, so I'm adding that.",
    );
    const path = 'src/lib/steep.ts';
    const toolId = newId('i');
    const at = new Date().toISOString();
    const bytes = await context.folder.read(path);
    const before = bytes ? toText(bytes) : '';
    const addition =
      '\n/** Times for each cup you can get from the same leaves. */\nexport function cupTimes(tea: Tea, cups = 3): number[] {\n  return Array.from({ length: cups }, (_, index) => steepSeconds(tea, index + 1));\n}\n';
    if (before.includes('cupTimes')) {
      say('That part is already there, so my script is done.');
      return { reason: 'done' };
    }
    for (let i = 0; i <= addition.length; i += 6) {
      if (this.stopped) return { reason: 'stopped' };
      const draft = before + addition.slice(0, i);
      context.focus({ doing: 'edit', title: 'Writing cupTimes', path, symbolId: `${path}#cupTimes`, draft });
      await wait(30);
    }
    const after = before + addition;
    context.say({
      id: toolId,
      at,
      type: 'tool',
      kind: 'edit',
      title: 'Edit steep.ts',
      status: 'done',
      places: [{ path }],
      edits: [{ path, before, after }],
    });
    await context.writeFile(path, after);
    await context.addNote({
      path,
      symbolId: `${path}#cupTimes`,
      kind: 'why',
      title: 'One list for every cup',
      body: 'Later cups steep longer. This gives the screen all the times at once, so it never has to know the rule.',
    });
    context.focus(null);
    say('Done. `cupTimes` gives the steep time for each cup.');
    return { reason: 'done' };
  }
  async stop() {
    this.stopped = true;
  }
  async close() {
    this.stopped = true;
  }
}
