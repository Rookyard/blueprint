/** Asks one agent to propose who does what. It can look, but not touch. */
import type { AgentKind, ChatItem, ConnectedAgent, ProjectPath } from '../../../shared';
import { AppError, newId, toProjectPath } from '../../../shared';
import { looksPrivate } from '../../files/guarded';
import type { Folder } from '../../platform';
import type { AgentDriver } from '../../ports';
import type { OpenProject } from '../../project';
import { leaves } from '../talk/rules';
import { readSplit, splitPrompt } from './brief';

const PATIENCE = 180_000;
const refuse = async (): Promise<never> => {
  throw new AppError('only-planning', 'This is only a plan. No files change yet.');
};

function lookOnly(folder: Folder): Folder {
  const blocked = new Set<PropertyKey>(['write', 'append', 'makeFolder', 'move', 'remove']);
  return new Proxy(folder, {
    get: (target, key) => {
      if (blocked.has(key)) return refuse;
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

export async function suggestSplit(input: {
  project: OpenProject;
  agent: ConnectedAgent;
  driver: AgentDriver;
  key: () => Promise<string | null>;
  goal: string;
  parts: number;
  patience?: number;
}): Promise<Array<{ brief: string; area: ProjectPath[] }>> {
  const { project, agent, driver } = input;
  const kind: AgentKind = agent.kind;
  if (kind === 'practice') {
    throw new AppError(
      'practice',
      `${agent.name} follows a script, so it can't plan.`,
      'Connect a real agent for that, or write the parts yourself.',
    );
  }
  const said = new Map<string, Extract<ChatItem, { type: 'agent' }>>();
  const sessionId = newId('plan');
  const session = await driver.start({
    sessionId,
    agent,
    actor: { kind: 'agent', agentId: agent.id, sessionId, name: agent.name },
    folder: lookOnly(project.folder),
    root: project.root,
    isSample: project.isSample,
    key: input.key,
    say: (item) => {
      if (item.type === 'agent') said.set(item.id, item);
    },
    focus: () => {},
    // Looking around inside the project is fine. Everything else is a no.
    ask: async ({ about, options, risk }) => {
      const looking = risk === 'low' && (about?.kind === 'read' || about?.kind === 'search');
      const inside =
        about?.paths?.every((p) => !leaves(p, null) && !looksPrivate(p) && !/^[\\/]/.test(p)) ?? false;
      const want = looking && inside ? 'allow' : 'deny';
      return (options.find((o) => o.meaning === want) ?? options.at(-1))?.id ?? '';
    },
    writeFile: refuse,
    removeFile: refuse,
    willChange: () => {},
    addNote: refuse,
    graph: () => project.graph.get(),
    wantsNotes: () => 'off',
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new AppError(
              'too-slow',
              `${agent.name} is taking too long to plan.`,
              'Try again, or write the parts yourself.',
            ),
          ),
        input.patience ?? PATIENCE,
      );
    });
    const result = await Promise.race([session.send({ text: splitPrompt(input.goal, input.parts) }), late]);
    if (result.reason !== 'done') {
      throw new AppError('no-split', result.message || `${agent.name} couldn't make a plan.`, result.hint);
    }
  } finally {
    clearTimeout(timer);
    void Promise.resolve()
      .then(() => session.close())
      .catch(() => {});
  }
  const parts = readSplit([...said.values()].map((i) => i.text).join('\n'));
  if (!parts) {
    throw new AppError(
      'no-split',
      `${agent.name} answered, but not with parts that can be used.`,
      'Try again, or write the parts yourself.',
    );
  }
  return parts.map(({ brief, area }) => ({
    brief,
    area: area.flatMap((a) => {
      try {
        const path = toProjectPath(a);
        return path ? [path] : [];
      } catch {
        return [];
      }
    }),
  }));
}
