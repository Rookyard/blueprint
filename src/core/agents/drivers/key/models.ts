/**
 * Sorting out a provider's own list of models. There is no list of models in this app: these
 * are only words that providers put in names, to choose a sensible one to start with.
 */
import type { Model } from './types';

/** Models that make pictures, sound or numbers instead of conversation, or are for one special field. */
export const notForTalking =
  /embed|image|audio|realtime|live|tts|transcri|whisper|moderation|dall-e|sora|veo|imagen|lyria|music|speech|translate|rerank|guard|instruct|davinci|babbage|robotics|computer-use|cyber|research|search|aqa|clip|ocr/i;
/** The light versions: quick and cheap, but they lose the thread in longer work. */
export const small = /mini|nano|lite|tiny|small|flash|luna|haiku|\b[1-4](\.\d)?b\b/i;

interface Listed extends Model {
  created?: number;
}
const numberOf = (id: string) => {
  const [, major, minor] = /(\d{1,2})(?:[.-](\d{1,2}))?(?!\d)/.exec(id) ?? [];
  return Number(major ?? 0) * 100 + Number(minor ?? 0);
};
/** Newest first: by the provider's own date, or by version number when it gives none. */
export function newest(models: Listed[]): Model[] {
  return [...models]
    .sort((a, b) => (b.created ?? 0) - (a.created ?? 0) || numberOf(b.id) - numberOf(a.id))
    .map(({ created: _created, ...model }) => ({
      id: model.id,
      name: model.name,
      room: model.room,
      mostOutput: model.mostOutput,
    }));
}
