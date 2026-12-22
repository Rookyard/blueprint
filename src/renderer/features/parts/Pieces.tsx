/** The pieces themselves: a tree you can read top to bottom, open, and go deeper into. */
import {
  ArrowRight,
  ArrowsInLineVertical,
  ArrowsOutLineVertical,
  CaretRight,
  ChatCircle,
  Code,
  Copy,
  DotsThree,
  FileCode,
} from '@phosphor-icons/react';
import { AnimatePresence, motion } from 'motion/react';
import { createContext, type KeyboardEvent, type ReactNode, use, useMemo, useState } from 'react';
import { create } from 'zustand';
import type { Part, SymbolId, SymbolNode } from '../../../shared';
import { api } from '../../api';
import { useMotion } from '../../app/motion';
import { useGraph } from '../../state/graph';
import { cx, Menu, type MenuItem, RightClickMenu, Tooltip, toast, toastError, Working } from '../../ui';
import { goTo } from '../../workspace/store';
import { askAgent as askInChat } from '../chat/public';
import { CodeBox } from '../editor/public';
import { About } from '../notes/public';
import { boxColor, kindWord, lookOf, looks } from './kinds';
import css from './Parts.module.css';
import {
  askToSplit,
  canGoDeeper,
  codeOf,
  hasBranches,
  inOrder,
  linesOf,
  opensAtFirst,
  ownBox,
  type Subject,
  shortLines,
  showsMarkup,
  usesOf,
  wholeLines,
  wordsFor,
} from './slicing';
import { useParts } from './use-parts';
import { Words } from './Words';

/** The piece that's being dragged out, so the view can show where to drop it. */
export const useDragged = create<{ part: Part; subject: Subject } | { part: null; subject: null }>(() => ({
  part: null,
  subject: null,
}));

type What = 'open' | 'code' | 'deeper';
/** What's open, by the piece's place in the tree, so the same function can be open in two spots. */
interface TreeState {
  /** Only what the person changed is kept, so new parts that arrive open the way they should. */
  is: (what: What, key: string, atFirst?: boolean) => boolean;
  set: (what: What, key: string, on: boolean) => void;
  openAll: boolean;
  focus: string | null;
  setFocus: (key: string) => void;
}
const Tree = createContext<TreeState | null>(null);
const useTree = (): TreeState => {
  const tree = use(Tree);
  if (!tree) throw new Error('Pieces need a PieceTree around them.');
  return tree;
};
interface Around {
  subject: Subject;
  /** Every box this one was reached through, to stop at circles. */
  chain: SymbolId[];
  level: number;
  /** How far inside its own function a piece is. */
  depth: number;
  /** Starts the keys of everything inside. */
  prefix: string;
}

export function PieceTree({
  subject,
  parts,
  openAll,
}: {
  subject: Subject;
  parts: Part[];
  openAll: boolean;
}) {
  const [changed, setChanged] = useState<Record<string, boolean>>({});
  const [focus, setFocus] = useState<string | null>(null);
  const state = useMemo<TreeState>(
    () => ({
      is: (what, key, atFirst = false) => changed[`${what}|${key}`] ?? atFirst,
      set: (what, key, on) => setChanged((c) => ({ ...c, [`${what}|${key}`]: on })),
      openAll,
      focus,
      setFocus,
    }),
    [changed, focus, openAll],
  );
  return (
    <Tree value={state}>
      <Sequence
        parts={parts}
        around={{ subject, chain: [subject.id], level: 1, depth: 0, prefix: '' }}
        label={`${subject.name}, taken apart`}
        root
      />
    </Tree>
  );
}

/** Pieces one after the other, joined by the wire of what happens next. */
function Sequence({
  parts,
  around,
  label,
  root,
}: {
  parts: Part[];
  around: Around;
  label?: string;
  root?: boolean;
}) {
  const ordered = inOrder(around.subject, parts) || !root;
  const symbols = useGraph((s) => s.graph.symbols);
  // The only function in a file is what someone came for, so it's open already.
  const deep = parts.filter((p) => {
    const own = ownBox(p, symbols, around.subject.path);
    return p.children.length === 0 && own && own.id !== around.subject.id && canGoDeeper(own, around.chain);
  });
  return (
    <ul
      role={root ? 'tree' : 'group'}
      aria-label={label}
      className={css.sequence}
      data-ordered={ordered}
      data-root={root}
      onKeyDown={root ? onTreeKey : undefined}
    >
      {parts.map((part, index) => (
        <Piece
          key={part.id}
          part={part}
          around={around}
          index={index}
          count={parts.length}
          only={root && deep.length === 1 && deep[0] === part}
        />
      ))}
    </ul>
  );
}

function Piece({
  part,
  around,
  index,
  count,
  branch,
  only,
}: {
  part: Part;
  around: Around;
  index: number;
  count: number;
  branch?: boolean;
  /** Nothing beside it can be opened. */
  only?: boolean;
}) {
  const tree = useTree();
  const { calm } = useMotion();
  const symbols = useGraph((s) => s.graph.symbols);
  const { subject, chain, level, depth, prefix } = around;
  const key = `${prefix}/${part.id}`;
  const own = ownBox(part, symbols, subject.path);
  const isMember = level === 1 && (subject.kind === 'file' || subject.kind === 'class');
  const look = lookOf(part.kind, own?.kind, isMember);
  const branches = hasBranches(part, branch);
  // One `if` on its own: its steps, or a way around them.
  const maybe = part.kind === 'choice' && !branch && !branches;
  const inner = part.children.length > 0;
  // A member that is a function of its own opens into that function's parts.
  const ownDeeper = !inner && own && own.id !== subject.id && canGoDeeper(own, chain) ? own : null;
  const opens = inner || Boolean(ownDeeper);
  const open = tree.is(
    'open',
    key,
    inner
      ? tree.openAll || opensAtFirst(part, depth)
      : Boolean(ownDeeper) && level === 1 && (tree.openAll || only),
  );
  const uses = ownDeeper && open ? [] : usesOf(part, symbols, subject.path, subject.id, inner && open);
  const codeOpen = tree.is('code', key);
  const first = tree.focus === null && level === 1 && index === 0;
  const current = tree.focus === key || first;
  const inside: Around = { subject, chain, level: level + 1, depth: depth + 1, prefix: key };
  const toggleCode = () => tree.set('code', key, !codeOpen);
  const toggleMain = () => (opens ? tree.set('open', key, !open) : toggleCode());

  const move = calm ? {} : { layout: 'position' as const, transition: { duration: 0.2 } };
  const items = (): MenuItem[] => pieceMenu(part, subject, codeOpen, toggleCode);
  return (
    <motion.li
      {...move}
      role="treeitem"
      aria-label={`${look.word}: ${part.label}, ${linesOf(part.range)}`}
      aria-level={level}
      aria-setsize={count}
      aria-posinset={index + 1}
      aria-expanded={opens ? open : codeOpen}
      tabIndex={current ? 0 : -1}
      className={css.item}
      data-kind={part.kind}
      data-branch={branch}
      data-key={key}
      data-piece={part.id}
      onFocus={(e) => {
        if (e.target === e.currentTarget) tree.setFocus(key);
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') toggleMain();
        else if (e.key === 'c' && !e.ctrlKey && !e.metaKey) tree.set('code', key, !codeOpen);
        else if (e.key === 'ArrowRight' && !(opens ? open : codeOpen)) toggleMain();
        else if (e.key === 'ArrowLeft' && (opens ? open : codeOpen)) toggleMain();
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {branch && <span className={css.split} aria-hidden="true" />}
      {branch && <span className={css.join} aria-hidden="true" />}
      <div className={css.pieceRow}>
        <div className={css.box}>
          <RightClickMenu items={items}>
            {/* biome-ignore lint/a11y/noStaticElementInteractions: dragging has the same request in the menu */}
            <div
              className={css.boxHead}
              draggable
              onDragStart={(e) => {
                const text = askToSplit(part, subject);
                e.dataTransfer.setData('text/plain', text);
                e.dataTransfer.effectAllowed = 'copy';
                useDragged.setState({ part, subject });
              }}
              onDragEnd={() => useDragged.setState({ part: null, subject: null })}
            >
              <button
                type="button"
                tabIndex={-1}
                className={css.headMain}
                onClick={() => {
                  tree.setFocus(key);
                  toggleMain();
                }}
              >
                <Tooltip text={look.word} side="left">
                  <span className={css.tab} style={{ background: look.color }}>
                    <look.icon size={15} aria-hidden="true" />
                  </span>
                </Tooltip>
                <Words {...wordsFor(part, own, isMember)} />
                {inner && !open && (
                  <span className={css.inside}>
                    {part.children.length} {part.children.length === 1 ? 'part' : 'parts'}
                  </span>
                )}
                <span className={css.lines}>{shortLines(part.range)}</span>
                <CaretRight
                  size={13}
                  className={css.caret}
                  data-open={opens ? open : codeOpen}
                  aria-hidden="true"
                />
              </button>
              <Tooltip text={codeOpen ? 'Hide the code' : 'Show the code'} keys="C">
                <button
                  type="button"
                  tabIndex={current ? 0 : -1}
                  className={css.tool}
                  aria-label={codeOpen ? 'Hide the code' : 'Show the code'}
                  aria-pressed={codeOpen}
                  onClick={toggleCode}
                >
                  <Code size={14} aria-hidden="true" />
                </button>
              </Tooltip>
              <Menu items={items} align="end">
                <button
                  type="button"
                  tabIndex={current ? 0 : -1}
                  className={css.tool}
                  aria-label="More for this part"
                >
                  <DotsThree size={15} weight="bold" aria-hidden="true" />
                </button>
              </Menu>
            </div>
          </RightClickMenu>
          <Fold open={codeOpen}>
            <div className={css.code}>
              <CodeBox
                path={subject.path}
                range={wholeLines(part.range)}
                editable
                fit
                onJump={() => goTo({ path: subject.path, range: part.range, saved: true })}
              />
            </div>
          </Fold>
          {opens && (
            <Fold open={open}>
              {ownDeeper ? (
                <Deeper
                  box={ownDeeper}
                  around={{ ...around, level: level + 1, depth: depth + 1, prefix: key }}
                  bare
                />
              ) : branches ? (
                <Branches part={part} around={inside} />
              ) : showsMarkup(part) ? (
                <Markup parts={part.children} around={inside} />
              ) : (
                <div className={part.kind === 'loop' ? css.loop : maybe ? css.maybe : css.nest}>
                  <Sequence parts={part.children} around={inside} />
                  {part.kind === 'loop' && <span className={css.again}>then the next one</span>}
                  {maybe && <span className={css.again}>otherwise it goes straight on</span>}
                </div>
              )}
            </Fold>
          )}
        </div>
        {uses.length > 0 && <Uses uses={uses} around={around} pieceKey={key} current={current} />}
      </div>
      {uses.map(
        (box) =>
          tree.is('deeper', `${key}>${box.id}`) && (
            <Fold key={box.id} open>
              <Deeper
                box={box}
                around={{ ...around, level: level + 1, prefix: `${key}>` }}
                onClose={() => tree.set('deeper', `${key}>${box.id}`, false)}
              />
            </Fold>
          ),
      )}
    </motion.li>
  );
}

function pieceMenu(part: Part, subject: Subject, codeOpen: boolean, toggleCode: () => void): MenuItem[] {
  return [
    { label: codeOpen ? 'Hide the code' : 'Show the code', icon: Code, run: toggleCode },
    {
      label: 'Go to this in the editor',
      icon: FileCode,
      run: () => goTo({ path: subject.path, range: part.range, saved: true }),
    },
    {
      label: 'Copy the code',
      icon: Copy,
      run: () => {
        void api.files
          .read(subject.path)
          .then(({ text }) => navigator.clipboard.writeText(codeOf(text ?? '', part.range)))
          .then(() => toast('Copied'))
          .catch(toastError);
      },
    },
    'divider',
    {
      label: 'Ask an agent to make it its own function',
      icon: ChatCircle,
      run: () => void askAgent(part, subject),
    },
  ];
}
export async function askAgent(part: Part, subject: Subject): Promise<void> {
  const range = wholeLines(part.range);
  const { text } = await api.files.read(subject.path);
  askInChat({
    text: askToSplit(part, subject),
    attach: [{ kind: 'selection', path: subject.path, range, text: codeOf(text ?? '', range) }],
  });
}

/** What a piece reaches for, on leader lines like the labels of a drawing. */
function Uses({
  uses,
  around,
  pieceKey,
  current,
  said = '',
}: {
  uses: SymbolNode[];
  around: Around;
  pieceKey: string;
  current: boolean;
  /** Words that are already there. A name in them isn't said twice. */
  said?: string;
}) {
  const tree = useTree();
  const [all, setAll] = useState(false);
  const shown = all || uses.length <= 4 ? uses : uses.slice(0, 3);
  return (
    <ul className={css.uses} aria-label="Uses">
      {shown.map((box) => {
        const deeperKey = `${pieceKey}>${box.id}`;
        const open = tree.is('deeper', deeperKey);
        return (
          <li key={box.id} className={css.use}>
            <About target={{ symbolId: box.id }} side="top">
              <button
                type="button"
                className={css.useName}
                tabIndex={current ? 0 : -1}
                aria-label={`Go to ${box.name}, ${kindWord[box.kind]}`}
                onClick={() => goTo({ symbolId: box.id })}
              >
                {said.split(/[^\w$]+/).includes(box.name) ? (
                  <ArrowRight size={13} aria-hidden="true" />
                ) : (
                  <>
                    <span className={css.useKind} style={{ background: boxColor(box.kind) }} />
                    <span className="code">{box.name}</span>
                  </>
                )}
              </button>
            </About>
            {canGoDeeper(box, around.chain) && (
              <Tooltip text={open ? `Put ${box.name} back` : `Take ${box.name} apart here`}>
                <button
                  type="button"
                  className={css.useOpen}
                  tabIndex={current ? 0 : -1}
                  aria-label={open ? `Put ${box.name} back` : `Take ${box.name} apart here`}
                  aria-pressed={open}
                  onClick={() => tree.set('deeper', deeperKey, !open)}
                >
                  {open ? (
                    <ArrowsInLineVertical size={13} aria-hidden="true" />
                  ) : (
                    <ArrowsOutLineVertical size={13} aria-hidden="true" />
                  )}
                </button>
              </Tooltip>
            )}
          </li>
        );
      })}
      {shown.length < uses.length && (
        <li className={css.use}>
          <button
            type="button"
            className={css.useName}
            tabIndex={current ? 0 : -1}
            onClick={() => setAll(true)}
          >
            {uses.length - shown.length} more
          </button>
        </li>
      )}
    </ul>
  );
}

/** One way or the other: side by side, splitting from one wire and joining again. */
function Branches({ part, around }: { part: Part; around: Around }) {
  const { children } = part;
  return (
    // biome-ignore lint/a11y/useSemanticElements: the inside of a tree item is a group, not a form
    <ul role="group" className={css.branches} data-count={children.length > 3 ? 'many' : children.length}>
      {children.map((child, index) => (
        <Piece key={child.id} part={child} around={around} index={index} count={children.length} branch />
      ))}
    </ul>
  );
}

/** What a component shows, as a small tree of its markup. */
function Markup({ parts, around }: { parts: Part[]; around: Around }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: the inside of a tree item is a group, not a form
    <ul role="group" className={css.markup}>
      {parts.map((part, index) => (
        <MarkupRow key={part.id} part={part} around={around} index={index} count={parts.length} />
      ))}
    </ul>
  );
}
function MarkupRow({
  part,
  around,
  index,
  count,
}: {
  part: Part;
  around: Around;
  index: number;
  count: number;
}) {
  const tree = useTree();
  const symbols = useGraph((s) => s.graph.symbols);
  const { subject, level, depth, prefix } = around;
  const key = `${prefix}/${part.id}`;
  const look = looks[part.kind];
  const inner = part.children.length > 0;
  const open = tree.is('open', key, inner && (tree.openAll || opensAtFirst(part, depth)));
  const uses = usesOf(part, symbols, subject.path, subject.id, inner && open);
  const codeOpen = tree.is('code', key);
  const current = tree.focus === key;
  const toggle = () => (inner ? tree.set('open', key, !open) : tree.set('code', key, !codeOpen));
  return (
    <li
      role="treeitem"
      aria-label={`${look.word}: ${part.label}, ${linesOf(part.range)}`}
      aria-level={level}
      aria-setsize={count}
      aria-posinset={index + 1}
      aria-expanded={inner ? open : codeOpen}
      tabIndex={current ? 0 : -1}
      className={css.mark}
      data-key={key}
      onFocus={(e) => e.target === e.currentTarget && tree.setFocus(key)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        const isOpen = inner ? open : codeOpen;
        const flips =
          e.key === 'Enter' ||
          e.key === ' ' ||
          (e.key === 'ArrowRight' && !isOpen) ||
          (e.key === 'ArrowLeft' && isOpen);
        if (flips) toggle();
        else if (e.key === 'c' && !e.ctrlKey && !e.metaKey) tree.set('code', key, !codeOpen);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <div className={css.markRow}>
        <button
          type="button"
          tabIndex={-1}
          className={css.markMain}
          onClick={() => {
            tree.setFocus(key);
            toggle();
          }}
        >
          <look.icon size={13} color={look.color} aria-hidden="true" />
          <span className={css.label}>{part.label}</span>
          <CaretRight
            size={11}
            className={css.caret}
            data-open={inner ? open : codeOpen}
            aria-hidden="true"
          />
        </button>
        {uses.length > 0 && (
          <Uses uses={uses} around={around} pieceKey={key} current={current} said={part.label} />
        )}
      </div>
      <Fold open={codeOpen}>
        <div className={cx(css.code, css.markCode)}>
          <CodeBox path={subject.path} range={wholeLines(part.range)} editable fit />
        </div>
      </Fold>
      {inner && (
        <Fold open={open}>
          <Markup
            parts={part.children}
            around={{ ...around, level: level + 1, depth: depth + 1, prefix: key }}
          />
        </Fold>
      )}
      {uses.map(
        (box) =>
          tree.is('deeper', `${key}>${box.id}`) && (
            <Deeper
              key={box.id}
              box={box}
              around={{ ...around, level: level + 1, prefix: `${key}>` }}
              onClose={() => tree.set('deeper', `${key}>${box.id}`, false)}
            />
          ),
      )}
    </li>
  );
}

/** Another function, taken apart right where it's used. */
function Deeper({
  box,
  around,
  bare,
  onClose,
}: {
  box: SymbolNode;
  around: Around;
  /** Inside its own piece, where a second title would only repeat the first. */
  bare?: boolean;
  onClose?: () => void;
}) {
  const { subject, parts, state } = useParts(box.id);
  if (!subject) return null;
  const inside: Around = {
    subject,
    chain: [...around.chain, box.id],
    level: around.level,
    depth: 0,
    prefix: `${around.prefix}${box.id}`,
  };
  const body =
    state === 'reading' ? (
      <Working kind="read" label="Reading it" />
    ) : parts.length > 0 ? (
      <Sequence parts={parts} around={inside} />
    ) : (
      <CodeBox path={subject.path} range={wholeLines(subject.range)} editable fit />
    );
  if (bare) return <div className={css.nest}>{body}</div>;
  return (
    <section className={css.deeper} style={{ borderColor: boxColor(box.kind) }} aria-label={box.name}>
      <header>
        <span className={css.useKind} style={{ background: boxColor(box.kind) }} />
        <strong className="code">{box.name}</strong>
        <span className={css.deeperPath}>{box.path}</span>
        <button type="button" className={css.textButton} onClick={onClose}>
          Put it back
        </button>
      </header>
      {body}
    </section>
  );
}

/** Opens and closes without squeezing: the content slides in from under its own top edge. */
function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  const { calm } = useMotion();
  if (calm) return open ? <div>{children}</div> : null;
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0, transition: { duration: 0.2, ease: [0.2, 0.8, 0.2, 1] } }}
          exit={{ opacity: 0, transition: { duration: 0.08 } }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Arrow keys walk through everything that's showing, in reading order. */
function onTreeKey(e: KeyboardEvent<HTMLElement>) {
  const target = e.target as HTMLElement;
  if (target.getAttribute('role') !== 'treeitem') return;
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="treeitem"]')];
  const at = items.indexOf(target);
  let to: HTMLElement | null | undefined;
  if (e.key === 'ArrowDown') to = items[at + 1];
  else if (e.key === 'ArrowUp') to = items[at - 1];
  else if (e.key === 'Home') to = items[0];
  else if (e.key === 'End') to = items.at(-1);
  else if (e.key === 'ArrowRight') to = target.querySelector<HTMLElement>('[role="treeitem"]');
  else if (e.key === 'ArrowLeft') to = target.parentElement?.closest<HTMLElement>('[role="treeitem"]');
  else return;
  e.preventDefault();
  e.stopPropagation();
  to?.focus();
  to?.scrollIntoView({ block: 'nearest' });
}
