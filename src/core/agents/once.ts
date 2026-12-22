/** One question to one agent, in a conversation nobody else sees. It can look, but not touch. */
import type { AgentKind, ChatItem, ConnectedAgent } from '../../shared';
import { AppError, newId } from '../../shared';
import { looksPrivate } from '../files/guarded';
import type { Folder } from '../platform';
import type { AgentDriver } from '../ports';
import type { OpenProject } from '../project';
import { leaves } from './talk/rules';

const PATIENCE = 180_000;
const refuse = async (): Promise<never> => {
  throw new AppError('only-planning', 'This is only a question. No files change.');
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

export interface Question {
  project: OpenProject;
  agent: ConnectedAgent;
  driver: AgentDriver;
  key: () => Promise<string | null>;
  text: string;
  /** What to do when it can't, like "write the parts yourself". */
  otherwise: string;
  patience?: number;
}
export async function askOnce(input: Question): Promise<string> {
  const { project, agent, driver, otherwise } = input;
  const kind: AgentKind = agent.kind;
  if (kind === 'practice') {
    throw new AppError(
      'practice',
      `${agent.name} follows a script, so it can't do that.`,
      `Connect a real agent for that, or ${otherwise}.`,
    );
  }
  const said = new Map<string, Extract<ChatItem, { type: 'agent' }>>();
  const sessionId = newId('ask');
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
            new AppError('too-slow', `${agent.name} is taking too long.`, `Try again, or ${otherwise}.`),
          ),
        input.patience ?? PATIENCE,
      );
    });
    const result = await Promise.race([session.send({ text: input.text }), late]);
    if (result.reason !== 'done') {
      throw new AppError('no-answer', result.message || `${agent.name} couldn't answer.`, result.hint);
    }
  } finally {
    clearTimeout(timer);
    void Promise.resolve()
      .then(() => session.close())
      .catch(() => {});
  }
  return [...said.values()].map((item) => item.text).join('\n');
}
