/** Asks the timeline what's really different since a point, when someone went back in between. */
import { useEffect, useState } from 'react';
import type { FileEdit, Moment } from '../../../shared';
import { api } from '../../api';
import { pointsToCompare } from './model/changes';
import type { Since } from './model/scope';

export function useDifference(moments: readonly Moment[], since: Since | null): readonly FileEdit[] | null {
  const [found, setFound] = useState<{ key: string; files: FileEdit[] } | null>(null);
  const points = since && pointsToCompare(moments, since);
  const key = points ? `${points.earlier} ${points.later}` : '';
  // biome-ignore lint/correctness/useExhaustiveDependencies: the newest point can also grow
  useEffect(() => {
    if (!points) return;
    let isOld = false;
    // Waits while one change follows the other.
    const timer = setTimeout(() => {
      void api.history
        .compare?.(points.earlier, points.later)
        .then((files) => !isOld && setFound({ key, files }))
        .catch((error) => console.warn('[blueprint] what changed', error));
    }, 150);
    return () => {
      isOld = true;
      clearTimeout(timer);
    };
  }, [key, moments]);
  // The answer for a moment ago is closer to the truth than adding everything up.
  return points && found?.key.split(' ')[0] === points.earlier ? found.files : null;
}
