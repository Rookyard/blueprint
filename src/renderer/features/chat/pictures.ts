/** Pictures the person pastes or drops into a message. */
import type { AgentSession, Picture } from '../../../shared';
import { useAgents } from '../../state/agents';

const TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
export const MOST_BYTES = 5 * 1024 * 1024;
export const MOST_PICTURES = 6;
export const isPicture = (file: File): boolean => TYPES.includes(file.type);
export const pictureUrl = (p: Picture): string => `data:${p.type};base64,${p.data}`;

export async function readPicture(file: File): Promise<Picture> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text = '';
  // In pieces, because a call can only take so many arguments.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return { name: file.name || 'Picture', type: file.type, data: btoa(text) };
}

/** The conversation once its program is up, and can say what it takes. */
export function whenReady(sessionId: string, patience = 30_000): Promise<AgentSession | null> {
  const now = () => {
    const session = useAgents.getState().sessions[sessionId];
    return session && session.status !== 'starting' ? session : null;
  };
  return new Promise((resolve) => {
    const known = now();
    if (known) return resolve(known);
    const done = (session: AgentSession | null) => {
      stop();
      clearTimeout(timer);
      resolve(session);
    };
    const stop = useAgents.subscribe(() => {
      const session = now();
      if (session) done(session);
    });
    const timer = setTimeout(() => done(null), patience);
  });
}
