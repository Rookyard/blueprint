import type { Tea } from '../data/teas';
import { formatTime } from '../lib/clock';
import { steepSeconds } from '../lib/steep';

interface Props {
  teas: Tea[];
  chosen: Tea;
  onChoose(tea: Tea): void;
}

export function TeaShelf({ teas, chosen, onChoose }: Props) {
  return (
    <ul className="shelf">
      {teas.map((tea) => (
        <TeaTin key={tea.id} tea={tea} chosen={tea.id === chosen.id} onChoose={onChoose} />
      ))}
    </ul>
  );
}

function TeaTin({ tea, chosen, onChoose }: { tea: Tea; chosen: boolean; onChoose(tea: Tea): void }) {
  return (
    <li>
      <button type="button" aria-pressed={chosen} onClick={() => onChoose(tea)}>
        {tea.name}
        <small>{formatTime(steepSeconds(tea))}</small>
      </button>
    </li>
  );
}
