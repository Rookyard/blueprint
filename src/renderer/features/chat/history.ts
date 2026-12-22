/** What the person wrote before, for the up arrow. Kept on this computer, per project. */
const KEEP = 60;
const key = (projectId: string) => `chat-history:${projectId}`;

export function pastPrompts(projectId: string): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key(projectId)) ?? '[]');
    return Array.isArray(saved) ? saved.filter((s): s is string => typeof s === 'string') : [];
  } catch {
    return [];
  }
}
export function rememberPrompt(projectId: string, text: string) {
  const clean = text.trim();
  if (!clean || clean.length > 8000) return;
  try {
    const list = [clean, ...pastPrompts(projectId).filter((p) => p !== clean)].slice(0, KEEP);
    localStorage.setItem(key(projectId), JSON.stringify(list));
  } catch {
    // Full or not allowed. It's a convenience, so go on without it.
  }
}
