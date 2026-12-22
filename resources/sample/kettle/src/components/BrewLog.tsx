import { type Brew, countToday } from '../lib/brews';
import { formatWhen } from '../lib/clock';

export function BrewLog({ brews }: { brews: Brew[] }) {
  if (brews.length === 0) return <p>No tea yet today.</p>;

  return (
    <section>
      <h2>{countToday(brews)} today</h2>
      <ol>
        {brews.map((brew) => (
          <li key={brew.at}>
            {brew.name}, {formatWhen(brew.at)}
          </li>
        ))}
      </ol>
    </section>
  );
}
