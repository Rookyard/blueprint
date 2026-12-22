/** One xterm.js screen. It lives as long as its terminal, also while the panel is closed. */
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { type ILink, type ITheme, Terminal } from '@xterm/xterm';
import type { ProjectPath, TerminalEvents } from '../../../shared';
import '@xterm/xterm/css/xterm.css';
import { isMac } from '../../../shared';
import { api } from '../../api';
import { CTRL_CLICK, keysInWords, toast, toastError } from '../../ui';
import { goTo } from '../../workspace/store';
import { cleanPaste } from './paste';
import { placesIn } from './places';

/** Set in Terminal.module.css: Recursive with its code letterforms switched on, usable on a canvas. */
export const FONT = "'Recursive Code', 'Cascadia Mono', Consolas, 'DejaVu Sans Mono', monospace";
const LINE_HEIGHT = 1.3;

export interface Hint {
  text: string;
  x: number;
  y: number;
}
export interface ScreenOptions {
  theme: ITheme;
  fontSize: number;
  windows: boolean;
  root: () => string | null;
  hasFile: (path: ProjectPath) => boolean;
  onTitle: (title: string) => void;
  onHint: (hint: Hint | null) => void;
  onFind: () => void;
  onClose: () => void;
  onMatches: (at: number, count: number) => void;
  askToPaste: (lines: number) => Promise<boolean>;
}

export class Screen {
  readonly element = document.createElement('div');
  readonly term: Terminal;
  private fit = new FitAddon();
  private search = new SearchAddon({ highlightLimit: 2000 });
  private gpu: WebglAddon | null = null;
  /** How much of the output is on the screen. Null until the text so far has arrived. */
  private end: number | null = null;
  private early: Array<TerminalEvents['terminal:data']> = [];
  private ended = false;
  private typedAt = 0;
  private opened = false;
  private gone = false;

  constructor(
    readonly id: string,
    private options: ScreenOptions,
  ) {
    this.term = new Terminal({
      allowProposedApi: true,
      theme: options.theme,
      fontFamily: FONT,
      fontSize: options.fontSize,
      fontWeight: 400,
      fontWeightBold: 680,
      lineHeight: LINE_HEIGHT,
      cursorStyle: 'bar',
      cursorWidth: 2,
      cursorInactiveStyle: 'outline',
      minimumContrastRatio: 4.5,
      scrollback: 8000,
      altClickMovesCursor: true,
      // Elsewhere Shift selects while a program listens to the mouse. On a Mac that's Option.
      macOptionClickForcesSelection: true,
      // Our own console engine comes with the app, so its newest behavior can be relied on.
      ...(options.windows ? { windowsPty: { backend: 'conpty', buildNumber: 26100 } } : {}),
      linkHandler: {
        activate: (event, address) => this.follow(event, address),
        hover: (event, address) => this.hint(event, `${CTRL_CLICK} opens ${address}`),
        leave: () => options.onHint(null),
      },
    });
    this.term.loadAddon(this.fit);
    this.term.loadAddon(this.search);
    this.term.loadAddon(
      new WebLinksAddon((event, address) => this.follow(event, address), {
        hover: (event) => this.hint(event, `${CTRL_CLICK} opens it in your browser`),
        leave: () => options.onHint(null),
      }),
    );
    this.term.registerLinkProvider({ provideLinks: (y, answer) => answer(this.fileLinks(y)) });
    this.term.attachCustomKeyEventHandler((event) => this.key(event));
    this.term.onTitleChange((title) => options.onTitle(title));
    this.term.onData((data) => this.typed(data));
    this.term.onBinary((data) => this.send(data));
    this.search.onDidChangeResults(({ resultIndex, resultCount }) =>
      options.onMatches(resultIndex + 1, resultCount),
    );
    // Runs before xterm's own paste, so several lines never run by surprise.
    this.element.addEventListener('paste', this.onPaste, { capture: true });
    this.element.addEventListener('contextmenu', this.onRightClick, { capture: true });
  }

  /** Asks for the text so far, then adds what came in meanwhile. */
  async load(): Promise<void> {
    const { text, end } = await api.terminal.replay(this.id);
    if (this.gone) return;
    this.term.write(text);
    this.end = end;
    for (const event of this.early) this.add(event);
    this.early = [];
  }
  add(event: TerminalEvents['terminal:data']) {
    if (this.end === null) {
      this.early.push(event);
      return;
    }
    if (event.end !== undefined) {
      // Already part of the text so far.
      if (event.end <= this.end) return this.drew(event.data.length);
      this.end = event.end;
    }
    this.term.write(event.data, () => this.drew(event.data.length));
  }
  private drew(characters: number) {
    void api.terminal.received(this.id, characters).catch(() => {});
  }

  async open(host: HTMLElement): Promise<void> {
    host.append(this.element);
    if (!this.opened) {
      this.opened = true;
      // Letters are measured once, so the font has to be there first.
      await Promise.all([
        document.fonts.load(`${this.options.fontSize}px 'Recursive Code'`),
        document.fonts.load(`680 ${this.options.fontSize}px 'Recursive Code'`),
      ]).catch(() => {});
      if (this.gone) return;
      this.term.open(this.element);
      this.term.textarea?.setAttribute('data-first-focus', '');
      this.term.textarea?.setAttribute('aria-label', 'Terminal');
    }
    if (this.element.parentElement !== host) return;
    this.startGpu();
    this.resize();
  }
  leave() {
    // A window can only hold a few GPU surfaces, so a hidden screen gives its own back.
    this.gpu?.dispose();
    this.gpu = null;
    this.element.remove();
  }
  private startGpu() {
    if (this.gpu) return;
    try {
      const gpu = new WebglAddon();
      gpu.onContextLoss(() => {
        gpu.dispose();
        if (this.gpu === gpu) this.gpu = null;
      });
      this.term.loadAddon(gpu);
      this.gpu = gpu;
    } catch {
      // No GPU here. The plain renderer does the same, a little slower.
      this.gpu = null;
    }
  }
  /** The GPU renderer cuts letters to whole pixels. Rounds up instead when that's closer. */
  private fitLetters() {
    const width = this.options.fontSize * 0.6 * devicePixelRatio;
    const spacing = this.gpu && width % 1 >= 0.45 ? 1 / devicePixelRatio : 0;
    if (this.term.options.letterSpacing !== spacing) this.term.options.letterSpacing = spacing;
  }
  resize() {
    if (!this.opened || !this.element.isConnected || this.element.clientHeight < 20) return;
    this.fitLetters();
    const size = this.fit.proposeDimensions();
    if (!size || !Number.isFinite(size.cols) || !Number.isFinite(size.rows)) return;
    const { cols, rows } = { cols: Math.max(20, size.cols), rows: Math.max(2, size.rows) };
    if (cols !== this.term.cols || rows !== this.term.rows) this.term.resize(cols, rows);
    void api.terminal.resize(this.id, cols, rows).catch(() => {});
  }
  restyle(theme: ITheme, fontSize: number) {
    this.options.theme = theme;
    this.term.options.theme = theme;
    if (fontSize !== this.options.fontSize) {
      this.options.fontSize = fontSize;
      this.term.options.fontSize = fontSize;
      this.resize();
    }
  }
  focus() {
    this.term.focus();
  }
  dispose() {
    this.gone = true;
    this.options.onHint(null);
    this.leave();
    this.term.dispose();
  }

  /** The shell ended by itself. */
  showEnd(code: number | undefined) {
    if (this.ended) return;
    this.ended = true;
    this.term.write(
      `\r\n\x1b[90mThis shell ended${code ? ` with code ${code}` : ''}. Press Enter to start it again, or ${keysInWords(isMac ? 'Control+D' : 'Ctrl+D')} to close it.\x1b[0m\r\n`,
    );
  }
  showStart() {
    this.ended = false;
  }

  private send(data: string) {
    void api.terminal.write(this.id, data).catch(() => {});
  }
  /** The person typed `exit` a moment ago. Shells pass on the code of whatever ran before that. */
  wasAskedToEnd(): boolean {
    return Date.now() - this.typedAt < 1500;
  }
  private typed(data: string) {
    if (data === '\r' || data === '\x04') this.typedAt = Date.now();
    if (!this.ended) return this.send(data);
    if (data === '\r') void api.terminal.restart(this.id).catch(toastError);
    else if (data === '\x04') this.options.onClose();
  }

  /** False means "not for the terminal": the browser or the rest of the app gets the key. */
  private key(event: KeyboardEvent): boolean {
    if (isMac) return this.macKey(event);
    const { key, shiftKey: shift } = event;
    // Together, Ctrl and Alt are AltGr, which writes characters.
    const ctrl = event.ctrlKey && !event.altKey && !event.metaKey;
    const letter = key.toLowerCase();
    const handled = (work: () => void) => {
      event.preventDefault();
      if (event.type === 'keydown') work();
      return false;
    };
    if (ctrl && letter === 'c' && (shift || this.term.hasSelection())) return handled(() => this.copy());
    if (ctrl && key === 'Insert') return handled(() => this.copy());
    // The browser turns these into a paste event, which needs no permission.
    if (ctrl && letter === 'v') return false;
    if (shift && key === 'Insert') return false;
    if (ctrl && shift && letter === 'a') return handled(() => this.term.selectAll());
    if (ctrl && shift && letter === 'f') return handled(() => this.options.onFind());
    if (ctrl && (shift || /^(Tab|PageUp|PageDown|[0-9`,=+-])$/.test(key))) return false;
    if (/^F(1|6|11)$/.test(key)) return false;
    if (event.altKey && !event.ctrlKey && /^[0-9]$/.test(key)) return false;
    return true;
  }

  /** Command is for the app and Control is for the shell, so nothing has to be shared between them. */
  private macKey(event: KeyboardEvent): boolean {
    if (event.ctrlKey && !event.metaKey) return event.key !== 'Tab' && event.code !== 'Backquote';
    if (!event.metaKey) return true;
    const work = {
      // Without a selection there's nothing to copy, and interrupting is Control+C.
      c: () => this.copy(),
      a: () => this.term.selectAll(),
      f: () => this.options.onFind(),
      k: () => this.term.clear(),
    }[event.key.toLowerCase()];
    if (work && !event.shiftKey && !event.altKey && !event.ctrlKey) {
      event.preventDefault();
      if (event.type === 'keydown') work();
    }
    return false;
  }

  copy() {
    const text = this.term.getSelection();
    if (!text) return;
    navigator.clipboard.writeText(text).then(() => this.term.clearSelection(), toastError);
  }
  async pasteFromClipboard() {
    try {
      await this.paste(await navigator.clipboard.readText());
    } catch {
      toast("The clipboard couldn't be read.", { hint: `${keysInWords('Ctrl+V')} works too.` });
    }
    this.focus();
  }
  private async paste(raw: string) {
    const text = cleanPaste(raw);
    if (!text) return;
    const lines = text.split(/\r\n|\r|\n/).length;
    if (lines > 1 && !this.term.modes.bracketedPasteMode && !(await this.options.askToPaste(lines))) return;
    this.term.paste(text);
  }
  private onPaste = (event: ClipboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
    void this.paste(event.clipboardData?.getData('text/plain') ?? '').then(() => this.focus());
  };
  /** Like Windows Terminal: copies what's selected, or pastes when nothing is. */
  private onRightClick = (event: MouseEvent) => {
    // A program that listens to the mouse gets the click, unless Shift is held.
    if (this.term.modes.mouseTrackingMode !== 'none' && !event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (this.term.hasSelection()) this.copy();
    else void this.pasteFromClipboard();
  };

  find(text: string, by: 1 | -1, options: { caseSensitive: boolean; typing?: boolean }) {
    const { theme } = this.options;
    if (!text) return this.search.clearDecorations();
    const how = {
      caseSensitive: options.caseSensitive,
      incremental: options.typing,
      decorations: {
        matchBackground: theme.selectionInactiveBackground,
        matchOverviewRuler: theme.yellow ?? '',
        activeMatchBackground: theme.selectionBackground,
        activeMatchBorder: theme.cursor,
        activeMatchColorOverviewRuler: theme.cursor ?? '',
      },
    };
    if (by === 1) this.search.findNext(text, how);
    else this.search.findPrevious(text, how);
  }
  stopFinding() {
    this.search.clearDecorations();
  }

  private hint(event: MouseEvent, text: string) {
    this.options.onHint({ text, x: event.clientX, y: event.clientY });
  }
  private follow(event: MouseEvent, address: string) {
    if (!event.ctrlKey && !event.metaKey) return;
    this.options.onHint(null);
    api.app.openExternal(address).catch(toastError);
  }
  private fileLinks(y: number): ILink[] | undefined {
    const buffer = this.term.buffer.active;
    let first = y - 1;
    while (first > 0 && buffer.getLine(first)?.isWrapped) first--;
    let text = '';
    for (let row = first; row < first + 8; row++) {
      const line = buffer.getLine(row);
      if (!line || (row > first && !line.isWrapped)) break;
      text += line.translateToString(false);
    }
    const { cols } = this.term;
    const at = (index: number) => ({ x: (index % cols) + 1, y: first + Math.floor(index / cols) + 1 });
    return placesIn(text, this.options.root(), this.options.hasFile).map((place) => ({
      text: text.slice(place.start, place.end),
      range: { start: at(place.start), end: at(place.end - 1) },
      activate: (event) => {
        if (!event.ctrlKey && !event.metaKey) return;
        this.options.onHint(null);
        const start = { line: place.line ?? 1, column: Math.max(0, (place.column ?? 1) - 1) };
        goTo({ path: place.path, ...(place.line ? { range: { start, end: start } } : {}) });
      },
      hover: (event) => this.hint(event, `${CTRL_CLICK} opens ${place.path}`),
      leave: () => this.options.onHint(null),
    }));
  }
}
