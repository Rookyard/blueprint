import { useState } from 'react';
import { BrewLog } from './components/BrewLog';
import { TeaShelf } from './components/TeaShelf';
import { TimerDial } from './components/TimerDial';
import { useCountdown } from './hooks/useCountdown';
import { announce } from './lib/announce';
import { addBrew, loadBrews } from './lib/brews';
import { steepSeconds } from './lib/steep';
import { teas, type Tea } from './data/teas';

export function App() {
  const [tea, setTea] = useState<Tea>(teas[0]);
  const [brews, setBrews] = useState(loadBrews);
  const timer = useCountdown(steepSeconds(tea), finish);

  function finish() {
    announce(`${tea.name} is ready`);
    setBrews(addBrew(tea));
  }

  function choose(next: Tea) {
    timer.reset(steepSeconds(next));
    setTea(next);
  }

  return (
    <main>
      <h1>Kettle</h1>
      <TimerDial timer={timer} tea={tea} />
      <TeaShelf teas={teas} chosen={tea} onChoose={choose} />
      <BrewLog brews={brews} />
    </main>
  );
}
