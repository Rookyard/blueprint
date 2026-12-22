import { useEffect, useState } from 'react';
import type { Moment, ProjectPath, SymbolId } from '../../../../shared';
import { api } from '../../../api';
import { lastChangeTo, useHistory } from '../../../state/history';

export interface LastChange {
  moment: Moment;
  /** `file` when nothing is known about the function itself, only about the file around it. */
  about: 'symbol' | 'file';
}
const real = (m: Moment) => m.kind !== 'start' && m.kind !== 'safety' && m.kind !== 'checkpoint';

/**
 * The newest change to a function or file. Looks through what's already loaded, and asks the
 * timeline for older ones only when a card is open. `undefined` while asking.
 */
export function useLastChange(path: ProjectPath, symbolId?: SymbolId): LastChange | null | undefined {
  const moments = useHistory((s) => s.moments);
  const more = useHistory((s) => s.more);
  const [older, setOlder] = useState<{ key: string; change: LastChange | null }>();
  const key = symbolId ?? path;

  const changes = moments.filter(real);
  const own = symbolId ? lastChangeTo(changes, path, symbolId) : undefined;
  const around = own ? undefined : lastChangeTo(changes, path);
  const needsOlder = more && !own && (Boolean(symbolId) || !around);

  useEffect(() => {
    if (!needsOlder) return;
    let current = true;
    const ask = async (): Promise<LastChange | null> => {
      if (symbolId) {
        const { moments: found } = await api.history.list({ filter: { symbolId }, limit: 5 });
        const moment = found.find(real);
        if (moment) return { moment, about: 'symbol' };
      }
      const { moments: found } = await api.history.list({ filter: { path }, limit: 5 });
      const moment = found.find(real);
      return moment ? { moment, about: 'file' } : null;
    };
    ask()
      .catch(() => null)
      .then((change) => current && setOlder({ key, change }));
    return () => {
      current = false;
    };
  }, [needsOlder, key, path, symbolId]);

  if (own) return { moment: own, about: 'symbol' };
  if (needsOlder) return older?.key === key ? older.change : undefined;
  return around ? { moment: around, about: symbolId ? 'file' : 'symbol' } : null;
}
