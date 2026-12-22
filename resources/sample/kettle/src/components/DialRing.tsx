const RADIUS = 90;
const LENGTH = 2 * Math.PI * RADIUS;

/** The ring that fills up while the tea steeps. `share` goes from 0 to 1. */
export function DialRing({ share }: { share: number }) {
  return (
    <svg viewBox="0 0 200 200" role="img" aria-label={`${Math.round(share * 100)}% steeped`}>
      <circle cx="100" cy="100" r={RADIUS} className="ring-back" />
      <circle
        cx="100"
        cy="100"
        r={RADIUS}
        className="ring-fill"
        strokeDasharray={LENGTH}
        strokeDashoffset={LENGTH * (1 - share)}
      />
    </svg>
  );
}
