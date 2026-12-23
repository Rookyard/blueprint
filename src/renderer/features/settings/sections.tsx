/** What each part of settings holds. Other features add their own with `registerSettings`. */
import { useEffect, useState } from 'react';
import { PRODUCT, type Settings, system, type TerminalApi } from '../../../shared';
import { api } from '../../api';
import { useMedia, useMotion } from '../../app/motion';
import { useHistory } from '../../state/history';
import { useProject } from '../../state/project';
import { useSettings } from '../../state/settings';
import { Button, Select, TextField, When } from '../../ui';
import { runCommand } from '../../workspace/keys';
import { commandById } from '../../workspace/registry';
import { ConnectAgents } from '../agents/public';
import { CodeSample } from './CodeSample';
import { HoursBar } from './HoursBar';
import { NameList } from './NameList';
import { ChoiceRow, NumberRow, Row, SliderRow, SwitchRow, save } from './Row';
import css from './Settings.module.css';
import { SCALES } from './scale';
import { closeSettingsDialog } from './store';
import { ThemePicker } from './ThemePicker';

/** A button for something that is also a command. */
function CommandButton({ id, label }: { id: string; label: string }) {
  const command = commandById(id);
  const run = () => {
    if (!command) return;
    closeSettingsDialog();
    void runCommand(command);
  };
  return command && <Button onClick={run}>{label}</Button>;
}

export function You() {
  const saved = useSettings((s) => s.name);
  const [name, setName] = useState(saved);
  useEffect(() => setName(saved), [saved]);
  const keep = () => name.trim() !== saved && save({ name });
  return (
    <>
      <p className={`${css.hello} voice`} aria-hidden="true">
        Nice to see you{name.trim() && `, ${name.trim()}`}
      </p>
      <Row label="Your name" help="What greetings call you, and how your changes are signed in the timeline.">
        <TextField
          label="Your name"
          quietLabel
          value={name}
          maxLength={40}
          className={css.text}
          onChange={(e) => setName(e.target.value)}
          onBlur={keep}
          onKeyDown={(e) => e.key === 'Enter' && keep()}
        />
      </Row>
      <Row
        label="Setup"
        help="The three questions from the first day. Your answers are still in them."
        keywords="start again onboarding first run"
      >
        <CommandButton id="setup.again" label="Go through it again" />
      </Row>
      <Row
        label="Show me around"
        help="The two minutes from the first project, with the code that's open now."
        keywords="walkthrough tour tutorial help learn how it works first"
      >
        <CommandButton id="walkthrough.start" label="Show me around" />
      </Row>
      <Row
        label="The opening"
        help={`How ${PRODUCT.name} starts. Appearance says how often it plays.`}
        keywords="intro animation film replay first time full screen"
      >
        <CommandButton id="opening.replay" label="Play it now" />
        <CommandButton id="opening.first" label="Play the very first one" />
      </Row>
    </>
  );
}

export function Appearance() {
  const { theme, motion, liveArt, opening, uiScale } = useSettings((s) => s.appearance);
  const { calm } = useMotion();
  const windowsContrast = useMedia('(forced-colors: active)');
  return (
    <>
      <Row
        label="Theme"
        help={
          windowsContrast
            ? `${system.name} has a contrast theme on, so its colors come first for now.`
            : undefined
        }
        keywords="dark light color mode sunrise day sunset night cyanotype vellum carbon high contrast appearance"
        wide
      >
        <ThemePicker />
      </Row>
      <Row
        label="Hours of the day"
        help={
          theme === 'auto'
            ? 'When the sky changes. Drag the posts, or select one and use the arrow keys.'
            : 'When the sky changes, for the times you follow the time of day.'
        }
        keywords="clock time schedule sunrise sunset night"
        wide
      >
        <HoursBar />
      </Row>
      <ChoiceRow
        label="Movement"
        help={
          motion === 'system'
            ? `Follows ${system.name}, which asks for ${calm ? 'less movement' : 'the usual movement'} right now.`
            : 'Calm keeps everything still that only moves for show.'
        }
        keywords="motion animation reduced"
        value={motion}
        options={[
          { value: 'system', label: `Like ${system.name}` },
          { value: 'full', label: 'Full' },
          { value: 'calm', label: 'Calm' },
        ]}
        onChange={(next) => save({ appearance: { motion: next } })}
      />
      <SwitchRow
        label="Living sky"
        help="Clouds drift and windows light up on the home screen. Off shows a still picture."
        keywords="live art animation background"
        value={liveArt}
        onChange={(next) => save({ appearance: { liveArt: next } })}
      />
      <ChoiceRow
        label="Opening"
        help={`The short film when ${PRODUCT.name} starts. Any key skips it.`}
        keywords="intro animation startup splash"
        value={opening}
        options={[
          { value: 'always', label: 'Every time' },
          { value: 'once-a-day', label: 'Once a day' },
          { value: 'never', label: 'Never' },
        ]}
        onChange={(next) => save({ appearance: { opening: next } })}
      />
      <NumberRow
        label="Size of everything"
        help="Makes the whole app bigger or smaller."
        keywords="zoom scale interface font text"
        value={uiScale}
        options={SCALES}
        say={(n) => `${Math.round(n * 100)}%`}
        onChange={(next) => save({ appearance: { uiScale: next } })}
      />
    </>
  );
}

export function HomeScreen() {
  const { greetings, shuffleSeconds, reopenLastProject } = useSettings((s) => s.home);
  return (
    <>
      <SwitchRow
        label="Greetings"
        help="A different line each time, by the hour and the day."
        value={greetings}
        onChange={(next) => save({ home: { greetings: next } })}
      />
      <NumberRow
        label="Change the greeting"
        help="How long one greeting stays while you're on the home screen."
        keywords="shuffle"
        value={shuffleSeconds}
        options={[10, 18, 30, 60, 300, 0]}
        say={(n) =>
          n === 0
            ? 'Once per visit'
            : n < 60
              ? `Every ${n} seconds`
              : n === 60
                ? 'Every minute'
                : `Every ${n / 60} minutes`
        }
        onChange={(next) => save({ home: { shuffleSeconds: next } })}
      />
      <SwitchRow
        label="Open the last project"
        help="Skips the home screen and goes back to where you were."
        keywords="startup reopen restore"
        value={reopenLastProject}
        onChange={(next) => save({ home: { reopenLastProject: next } })}
      />
    </>
  );
}

export function EditorSettings() {
  const editor = useSettings((s) => s.editor);
  const set = (patch: Partial<Settings['editor']>) => save({ editor: patch });
  return (
    <>
      <Row label="How code looks" keywords="preview sample" wide>
        <CodeSample />
      </Row>
      <SliderRow
        label="Letter size"
        keywords="font size text"
        value={editor.fontSize}
        min={10}
        max={28}
        step={0.5}
        format={(n) => `${n}px`}
        onChange={(fontSize) => set({ fontSize })}
      />
      <SliderRow
        label="Space between lines"
        keywords="line height"
        value={editor.lineHeight}
        min={1.2}
        max={2.2}
        step={0.1}
        format={(n) => n.toFixed(1)}
        onChange={(lineHeight) => set({ lineHeight })}
      />
      <NumberRow
        label="Tab width"
        help="For files that don't show their own."
        keywords="indent spaces"
        value={editor.tabSize}
        options={[2, 3, 4, 8]}
        say={(n) => `${n} spaces`}
        onChange={(tabSize) => set({ tabSize })}
      />
      <SwitchRow label="Wrap long lines" value={editor.wrap} onChange={(wrap) => set({ wrap })} />
      <SwitchRow
        label="Line numbers"
        value={editor.lineNumbers}
        onChange={(lineNumbers) => set({ lineNumbers })}
      />
      <SwitchRow
        label="Joined letters"
        help="Draws signs like => and !== as one shape."
        keywords="ligatures"
        value={editor.ligatures}
        onChange={(ligatures) => set({ ligatures })}
      />
      <SwitchRow
        label="Marks beside functions"
        help="Shows which functions have notes and which ones an agent changed lately."
        keywords="margins gutter"
        value={editor.margins}
        onChange={(margins) => set({ margins })}
      />
      <SwitchRow
        label="Save by itself"
        help="Saves a file a moment after you stop typing."
        keywords="autosave"
        value={editor.autosave}
        onChange={(autosave) => set({ autosave })}
      />
    </>
  );
}

const REACH = ['Only that function', '1 step around it', '2 steps around it', '3 steps around it'];
export function WatchSettings() {
  const watch = useSettings((s) => s.watch);
  const set = (patch: Partial<Settings['watch']>) => save({ watch: patch });
  return (
    <>
      <SwitchRow
        label="Watch your agent build"
        help="Shows the exact function an agent is working on, not the whole project."
        keywords="follow focus"
        value={watch.follow}
        onChange={(follow) => set({ follow })}
      />
      <SwitchRow
        label="Let go when I do something"
        help="Stops following as soon as you click or type somewhere else."
        keywords="pause"
        value={watch.pauseWhenIAct}
        onChange={(pauseWhenIAct) => set({ pauseWhenIAct })}
      />
      <NumberRow
        label="How much to show"
        help="Connected functions in the small blueprint while you watch."
        keywords="reach blueprint steps"
        value={watch.reach}
        options={[0, 1, 2, 3]}
        say={(n) => REACH[n] ?? String(n)}
        onChange={(reach) => set({ reach })}
      />
      <SwitchRow
        label="Show typing"
        help="Code appears as the agent writes it. Off shows each change when it's finished."
        keywords="live"
        value={watch.liveTyping}
        onChange={(liveTyping) => set({ liveTyping })}
      />
    </>
  );
}

const ASK = {
  everything:
    'Every change and every command waits for your yes. Only commands that just look around may go ahead.',
  risky:
    "Commands, deleting, git's and agents' own settings, and anything outside the project wait for your yes.",
  nothing:
    'Agents work without asking inside the project. They still ask before leaving it, or reading what looks like a key.',
};
const NOTES = {
  always: 'Agents write down why they built or changed something.',
  'when-asked': 'Agents only write a note when you ask for one.',
  off: "Agents don't write notes.",
};
const COPY = {
  shared: 'Agents in a swarm work in the project folder together, and you see each change right away.',
  'own-copy': 'Each agent in a swarm works in its own copy. You bring the results together at the end.',
};
export function AgentSettings() {
  const agents = useSettings((s) => s.agents);
  const set = (patch: Partial<Settings['agents']>) => save({ agents: patch });
  return (
    <>
      <Row label="Your agents" keywords="connect accounts api key sign in provider model" wide>
        <ConnectAgents mode="manage" />
      </Row>
      <ChoiceRow
        label="Ask me first"
        help={ASK[agents.ask]}
        keywords="permission approve risky"
        value={agents.ask}
        options={[
          { value: 'everything', label: 'Always' },
          { value: 'risky', label: 'Risky steps' },
          { value: 'nothing', label: 'Never' },
        ]}
        onChange={(ask) => set({ ask })}
      />
      <ChoiceRow
        label="Notes from agents"
        help={NOTES[agents.notes]}
        value={agents.notes}
        options={[
          { value: 'always', label: 'Always' },
          { value: 'when-asked', label: 'When I ask' },
          { value: 'off', label: 'Off' },
        ]}
        onChange={(notes) => set({ notes })}
      />
      <SliderRow
        label="Working at once"
        help="More agents finish sooner, and use up your plans faster."
        keywords="swarm parallel max limit"
        value={agents.maxAtOnce}
        min={1}
        max={16}
        format={(n) => (n === 1 ? '1 agent' : `${n} agents`)}
        onChange={(maxAtOnce) => set({ maxAtOnce })}
      />
      <ChoiceRow
        label="Where swarms work"
        help={COPY[agents.workspace]}
        keywords="shared folder own copy merge"
        value={agents.workspace}
        options={[
          { value: 'shared', label: 'Project folder' },
          { value: 'own-copy', label: 'Own copies' },
        ]}
        onChange={(workspace) => set({ workspace })}
      />
    </>
  );
}

const size = (mb: number) => (mb < 1000 ? `${mb} MB` : `${mb / 1000} GB`);
const days = (n: number) => (n % 365 === 0 ? (n === 365 ? '1 year' : `${n / 365} years`) : `${n} days`);
export function TimelineSettings() {
  const history = useSettings((s) => s.history);
  const set = (patch: Partial<Settings['history']>) => save({ history: patch });
  return (
    <>
      <Row
        label="Used now"
        help="Copies of your files as they were, so you can go back to them."
        keywords="storage space disk size"
        wide
      >
        <StorageUsed limit={history.maxSizeMb} />
      </Row>
      <NumberRow
        label="Keep changes for"
        help="Older points are cleaned up when a project opens, except the ones you pinned."
        keywords="days history"
        value={history.keepDays}
        options={[14, 30, 90, 180, 365, 1095, 3650]}
        say={days}
        onChange={(keepDays) => set({ keepDays })}
      />
      <NumberRow
        label="Use at most"
        help="Per project. When it's full, the oldest points go first."
        keywords="size limit disk"
        value={history.maxSizeMb}
        options={[250, 500, 1000, 2000, 5000, 20000]}
        say={size}
        onChange={(maxSizeMb) => set({ maxSizeMb })}
      />
      <NumberRow
        label="Biggest file to copy"
        help="Bigger files show up in the timeline, but you can't go back to an older version of them."
        keywords="max file size"
        value={history.maxFileMb}
        options={[1, 5, 10, 25, 100]}
        say={size}
        onChange={(maxFileMb) => set({ maxFileMb })}
      />
    </>
  );
}
const CELLS = 40;
function StorageUsed({ limit }: { limit: number }) {
  const project = useProject((s) => s.current);
  const latest = useHistory((s) => s.moments[0]?.id);
  const [used, setUsed] = useState<{ bytes: number; moments: number; oldest: string | null } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new moment changes the answer
  useEffect(() => {
    if (!project) {
      setUsed(null);
      return;
    }
    let gone = false;
    api.history.storage().then(
      (answer) => !gone && setUsed(answer),
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [project, latest]);
  if (!project) return <p className={css.help}>Open a project to see what its timeline uses.</p>;
  if (!used) return <p className={css.help}>Counting…</p>;
  const mb = used.bytes / 1_000_000;
  const filled = used.bytes === 0 ? 0 : Math.max(1, Math.min(CELLS, Math.round((mb / limit) * CELLS)));
  const said = mb < 0.1 ? 'Less than 0.1 MB' : `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
  return (
    <div className={css.storage}>
      <div className={css.cells} aria-hidden="true">
        {Array.from({ length: CELLS }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: forty cells that never move
          <span key={i} data-full={i < filled} />
        ))}
      </div>
      <p>
        {said} of {size(limit)} in {project.name}, for {used.moments}{' '}
        {used.moments === 1 ? 'point' : 'points'}
        {used.oldest && (
          <>
            {' '}
            since <When at={used.oldest} />
          </>
        )}
        .
      </p>
    </div>
  );
}

export function NoteSettings() {
  const keepIn = useSettings((s) => s.notes.keepIn);
  return (
    <ChoiceRow
      label="Where notes live"
      help={
        keepIn === 'app'
          ? 'On this computer only. Nothing is added to your project.'
          : `In a ${PRODUCT.projectFolder} folder inside the project, so your team gets them too.`
      }
      keywords="team share storage"
      value={keepIn}
      options={[
        { value: 'app', label: 'This computer' },
        { value: 'project', label: 'The project' },
      ]}
      onChange={(next) => save({ notes: { keepIn: next } })}
    />
  );
}

export function FileSettings() {
  const files = useSettings((s) => s.files);
  return (
    <>
      <SwitchRow
        label="Show ignored files"
        help="Files that .gitignore leaves out, shown in quiet ink."
        keywords="gitignore hidden"
        value={files.showIgnored}
        onChange={(showIgnored) => save({ files: { showIgnored } })}
      />
      <SwitchRow
        label={`Ask before moving to the ${system.trash}`}
        keywords="delete trash confirm"
        value={files.confirmTrash}
        onChange={(confirmTrash) => save({ files: { confirmTrash } })}
      />
      <Row
        label="Never show"
        help={`Files and folders with these names stay out of ${PRODUCT.name}: the file list, the blueprint and the timeline.`}
        keywords="hide exclude node_modules"
        wide
      >
        <NameList label="Name to hide" names={files.hide} onChange={(hide) => save({ files: { hide } })} />
      </Row>
    </>
  );
}

export function TerminalSettings() {
  const { shell, fontSize } = useSettings((s) => s.terminal);
  const [shells, setShells] = useState<Awaited<ReturnType<TerminalApi['shells']>>>([]);
  useEffect(() => {
    api.terminal.shells().then(setShells, () => {});
  }, []);
  return (
    <>
      {shells.length > 0 && (
        <Row
          label="Opens with"
          help="For new terminals. The ones you have open stay as they are."
          keywords="shell powershell command prompt bash"
        >
          <Select
            label="Opens with"
            value={shell && shells.some((s) => s.id === shell) ? shell : 'usual'}
            options={[
              { value: 'usual', label: 'The best one here' },
              ...shells.map((s) => ({ value: s.id, label: s.name })),
            ]}
            onChange={(next) => save({ terminal: { shell: next === 'usual' ? null : next } })}
          />
        </Row>
      )}
      <SliderRow
        label="Letter size"
        keywords="font size text"
        value={fontSize}
        min={9}
        max={28}
        step={0.5}
        format={(n) => `${n}px`}
        onChange={(next) => save({ terminal: { fontSize: next } })}
      />
    </>
  );
}
