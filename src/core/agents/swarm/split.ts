/** Asks one agent to propose who does what. It can look, but not touch. */
import type { AgentKind, ConnectedAgent, ProjectPath } from '../../../shared';
import { AppError, toProjectPath } from '../../../shared';
import type { AgentDriver } from '../../ports';
import type { OpenProject } from '../../project';
import { askOnce } from '../once';
import { readSplit, splitPrompt } from './brief';

export async function suggestSplit(input: {
  project: OpenProject;
  agent: ConnectedAgent;
  driver: AgentDriver;
  key: () => Promise<string | null>;
  goal: string;
  parts: number;
  patience?: number;
}): Promise<Array<{ brief: string; area: ProjectPath[] }>> {
  const { agent } = input;
  const kind: AgentKind = agent.kind;
  if (kind === 'practice') {
    throw new AppError(
      'practice',
      `${agent.name} follows a script, so it can't plan.`,
      'Connect a real agent for that, or write the parts yourself.',
    );
  }
  const text = await askOnce({
    ...input,
    text: splitPrompt(input.goal, input.parts),
    otherwise: 'write the parts yourself',
  });
  const parts = readSplit(text);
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
