import type { Tea } from '../data/teas';
import type { Countdown } from '../hooks/useCountdown';
import { formatTime } from '../lib/clock';
import { DialRing } from './DialRing';

interface Props {
  timer: Countdown;
  tea: Tea;
}

export function TimerDial({ timer, tea }: Props) {
  const share = timer.total === 0 ? 0 : 1 - timer.left / timer.total;

  return (
    <section className="dial">
      <DialRing share={share} />
      <strong>{formatTime(timer.left)}</strong>
      <p>
        {tea.name} at {tea.heat}°C
      </p>
      {timer.running ? (
        <button type="button" onClick={timer.pause}>Pause</button>
      ) : (
        <button type="button" onClick={timer.start}>Start</button>
      )}
      <button type="button" onClick={() => timer.reset()}>Reset</button>
    </section>
  );
}
