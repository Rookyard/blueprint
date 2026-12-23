# Design

## The idea

Blueprint is a small town you can see from your desk. The sky outside is the real time of day, every
project is a building, and wires tie things together: on the horizon, in the logo, and between the
functions in your code. The outside (opening, setup, home) is a printed picture: flat inks, chunky
dots, big friendly words. The inside (the IDE) is a calm, precise drafting table. The outside may be
fun. The inside must be fast, quiet and exact, with small moments of the outside in empty screens and
progress marks.

What it was asked to be, in the words of the person who started it: creative, modern, fun, with an opening
in the spirit of the Arc and Dia browsers and the character animation of a terminal, and it "shouldn't
scream AI: no glow elements".

Things that make software look generic or AI-made, and that this app never does:

- gradients, glow, blur, glass, soft drop shadows, neon on black, purple-to-blue anything
- sparkle, star, robot, brain or magic wand icons. No "AI-powered", no "magic"
- a centered card with an icon in a tinted circle above a heading; three equal feature cards
- a small all-caps label above every heading; numbered eyebrows; pills around everything
- every corner the same large radius; every group in its own bordered box
- hover effects that lift and grow

## Type: one family, Recursive

`--mono` 0 or 1 and `--casl` 0 or 1 choose the voice. The base stylesheet applies them to everything.

- **Tools** (labels, menus, buttons): plain, 13px, weight 400 to 560.
- **Code** (`.code`, `code`, `pre`): `--mono: 1`.
- **Voices** (`.voice`): `--casl: 1`. Greetings, and words a person or an agent wrote: notes and
  messages. It looks a little handwritten, so notes read as notes at a glance.
- Big words use weight 700 and slightly tight spacing. Sizes come from the `--text-*` variables.
- Sentence case everywhere. Numbers that change use `font-variant-numeric: tabular-nums`.

## Color

Eight themes in `src/renderer/styles/themes.ts`. The window frame carries the theme's strong color and
holds the title bar and sidebar. Panels sit on it, inset by 8px, and stay close to neutral so code is
easy to read. One accent per theme, used for the one main action, focus and the current thing.
Kinds of code have their own box colors. Agents have their own colors, always shown with their name.
Color is never the only sign: added, changed and removed also differ by mark or word.

- The first agent is teal and coral comes last: next to added and removed lines, a coral agent's work
  looks like a mistake. Words on an agent's color use `--agent-N-ink`. A bar at the left edge means
  "changed by", beside lines in the editor and beside files in a box.
- `--box-hook` and friends are bright fills with `--box-ink` on them. For a word or an icon in the
  color of a kind, use `--box-hook-text`.
- Inside `.on-frame` the same names give colors that are clear on the frame: `--ink`, `--agent-3`,
  `--box-hook`, `--added`. Nothing has to know where it is.
- `--edge` on a panel's `box-shadow` draws a hard line in the high contrast theme, and nothing in others.
- With a Windows contrast theme, every variable becomes one of the person's own colors.

## Shape and space

- Radius 4 for small things, 7 for controls, 11 for panels. Boxes in the blueprint use 7.
- The top of every view and panel is `--view-bar` high, with a 13px title and one line under it, so that
  line runs straight across the window. No second header in a different size.
- Rows are 26px, controls 30px. The IDE is dense and lines up. The outside screens have air.
- Structure comes from space and alignment first, then one-pixel lines. Not from boxes in boxes.
- Things that float (menus, dialogs) use `--lift` with `--radius-float`: a hard edge with a dot missing at
  each corner, never a soft shadow. See "Things that open".
- Icons: Phosphor, regular weight, 14 to 20px. Filled when pressed. Every icon button has a label.

## Things that open

What opens over the work is printed by the same hand as the sky, and wired like the blueprint.

- **A dialog is a box.** A head in the color of a kind, corners cut in dots of 4px, a shadow of every other
  dot. A wire runs from what was pressed into its head, the way wires reach boxes. Opened with a shortcut,
  or by the app itself, it has no wire. `ui/opened-from.ts` finds out by itself what was pressed.
- Its head has a small picture, `art`, which also picks the color. Draw a new one in `ui/pictures.ts`: at most
  13 rows, standing on the last row. It says what the dialog is about, never how it feels.
- What's behind is under the window's own ink, in dots (`ui/Shade.tsx`). Never black, never blurred.
- **A menu hangs** from its button on a short wire. Under the right mouse button it starts where the hand is.
- **A message is a note** with a piece of tape: the accent, or the color of removed things when something went
  wrong. One with a problem says what to do next.
- **A tooltip** is ink on its own. A plain `title` looks the same by itself (`ui/Titles.tsx`), so use one for
  a name or a path that's cut off, and `Tooltip` for a button.
- The command box and other quick lists don't dim anything. They're there at once.
- They're quick: 90ms for a menu, 160ms for a dialog, no bounce. Closing gives the keyboard back at once.
- A main button that can't work yet is drawn but not inked, with a dashed line like a planned box. Give it
  `waits`, a few words on what's missing. It stays in reach, and pressing it goes to the empty field.
- Making a project isn't a dialog. It's a page over the whole window (`features/new-project`): the picture
  left, the questions right on a panel of their own, and a wire from every answered one into the picture.
- No native lists or boxes: `Select` or `Menu` instead of `<select>` and `<datalist>`, `askPerson` instead
  of `confirm`.

The next one: use `Dialog`, `Menu`, `askPerson` or `toast`. For something that floats in another way, take
`--lift` and `--radius-float`. Then give it a line in `scripts/popups.mjs`, which opens all of them one by
one, and look at it by day, at night and in high contrast, also at 860x560. A test asks for that line.

## Words on the sky

- Tell the sky where words stand with `useClearSky(ref)`. Stars and birds stay away, clouds dissolve.
- Never put a tinted box behind small words: it looks like a highlighter. Cut them out of the sky with
  its own ink instead (`--print-high`, `--print-middle` from `field/inks.ts`), like a map maker does.
- Labels in the town are street signs: a framed board on two legs, with a dot missing at each corner.

## Motion

- 110ms for feedback, 200ms for things arriving, 420ms for big moves. Leaving is faster than arriving.
  Nothing bounces. Only `opacity` and `transform` animate in the IDE.
- The outside may take its time: the opening is about 3.5 seconds, and any key or click skips it.
- The very first start is a film of 15 to 17 seconds over the whole screen, once. Its beats are written down
  at the top of `features/opening/first/score.ts`. It's one shot: things turn into other things, nothing is
  cut. There's a still part before every big one. Skipping it is also one move, in under 400ms.
- A new project is a building site: the project's own lot in the town, seen from near. Every answer builds a
  part of the building, in under a second and never in the way of typing. Making it is one move back to the
  town, where the crane sets the building down, and in through its door. The times are at the end of
  `features/new-project/site/score.ts`. A building looks the same from near and in the town, because the same
  code draws both: a new kind goes into `field/town.ts`, with its door in `doorOf`.
- Ambient art runs at 12 frames a second on purpose and stops when the window is hidden.
- Character marks (`<Working kind="write" />`) show that something is busy. They look like
  letters in a terminal but are drawn, so they're the same on every computer. Never spin a circle.
- `useMotion().calm` turns movement off. The app must be just as good without it.

## Words

Written like a friend who's good at this: short, plain, and never cute when something went wrong.

- Buttons say what happens: "Go back to here", "Move to Recycle Bin". Never "OK" or "Submit".
- Errors say what happened and what to do next. Never "Oops".
- Say box, wire, blueprint, timeline, point, notes, agent, swarm, "go back". A point is what the code
  calls a `Moment`. Don't say node, edge, graph, snapshot, checkpoint, revert, instance or entity.
- No exclamation marks outside greetings. No dashes as punctuation. No emoji.
- The person has a name (`settings.name`). Agents are called by the name the person gave them.
- Never promise what isn't built. The practice agent always says it follows a script.

## Reach

- Everything works with the keyboard, in a sensible order, with a visible focus ring.
- Text reaches 4.5:1 contrast on its background. `themes.test.ts` checks the pairs.
- Screen readers get names, roles and live updates. Decorative art is hidden from them.
- Works from 860x560 up to 4K, at 100% to 200% Windows scaling, and with the interface scale setting.
- Mouse targets are at least 24px.
