/** Settings for the debugger. */
import { useSettings } from '../../state/settings';
import { Row, SwitchRow, save } from '../settings/public';
import { StopAtErrors } from './Panel';

export function DebugSettings() {
  const { values, path, skipPackages } = useSettings((s) => s.debug);
  return (
    <>
      <SwitchRow
        label="Show values beside the code"
        help="While a program stands still, at the end of each line that led there."
        keywords="inline values debugger"
        value={values}
        onChange={(next) => save({ debug: { values: next } })}
      />
      <SwitchRow
        label="Light up the way in the blueprint"
        help="The functions it came through and the wires between them. Where it stands is marked either way."
        keywords="path call stack wires"
        value={path}
        onChange={(next) => save({ debug: { path: next } })}
      />
      <SwitchRow
        label="Step around code from packages"
        help="Steps stay in your own code instead of going into libraries."
        keywords="just my code skip node_modules"
        value={skipPackages}
        onChange={(next) => save({ debug: { skipPackages: next } })}
      />
      <Row
        label="Stop at errors"
        help="The ones nobody catches end a program. The others are often on purpose."
        keywords="exceptions uncaught throw"
      >
        <StopAtErrors />
      </Row>
    </>
  );
}
