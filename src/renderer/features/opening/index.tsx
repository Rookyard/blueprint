/** v0. Owned by the `opening` area. */
import { motion } from 'motion/react';
import { useEffect } from 'react';
import { PRODUCT } from '../../../shared';
import { useBackdrop } from '../../app/Backdrop';
import { settingsNow } from '../../state/settings';

export const shouldPlayOpening = (): boolean => settingsNow().appearance.opening !== 'never';

export function Opening({ onDone }: { onDone: () => void }) {
  const { field } = useBackdrop();
  useEffect(() => field?.growTown(), [field]);
  useEffect(() => {
    const timer = setTimeout(onDone, 2600);
    return () => clearTimeout(timer);
  }, [onDone]);
  return (
    <motion.div
      style={{ position: 'fixed', inset: 0, display: 'grid', placeItems: 'center' }}
      exit={{ opacity: 0 }}
      onClick={onDone}
    >
      <h1
        className="voice"
        style={{ position: 'absolute', fontSize: 'var(--text-hero)', color: 'var(--frame-ink)' }}
      >
        {PRODUCT.name}
      </h1>
    </motion.div>
  );
}
