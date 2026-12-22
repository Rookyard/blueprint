/**
 * Pages that show another page in a closed frame often take its storage away, and then even asking
 * for `localStorage` throws. The preview gets one that lasts as long as the page.
 */
const works = () => {
  try {
    return Boolean(window.localStorage);
  } catch {
    return false;
  }
};
if (!works()) {
  const kept = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return kept.size;
    },
    key: (index) => [...kept.keys()][index] ?? null,
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => void kept.set(key, String(value)),
    removeItem: (key) => void kept.delete(key),
    clear: () => kept.clear(),
  };
  Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
}

export {};
