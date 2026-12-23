/**
 * What the window may ask for: these methods with plain values, and nothing else. The services have
 * more on them than that, for the rest of the main process only.
 */
import type { Api, Domain } from '../shared';
import { AppError } from '../shared';

/** The type makes sure this list has every method of the contracts, and none that isn't there. */
const METHODS: { [D in Domain]: Record<keyof Api[D], true> } = {
  app: {
    info: true,
    windowState: true,
    setTitleBar: true,
    toggleFullscreen: true,
    playFirstOpening: true,
    behindFirstOpening: true,
    zoom: true,
    openExternal: true,
    revealInFolder: true,
    quit: true,
    confirmClose: true,
    menuBar: true,
  },
  settings: { get: true, update: true, reset: true },
  projects: {
    current: true,
    recent: true,
    pickFolder: true,
    open: true,
    create: true,
    checkNew: true,
    baseplates: true,
    newProjectPlace: true,
    openSample: true,
    close: true,
    forget: true,
    pin: true,
    show: true,
    relink: true,
  },
  files: {
    list: true,
    all: true,
    read: true,
    save: true,
    createFile: true,
    createFolder: true,
    move: true,
    duplicate: true,
    copy: true,
    trash: true,
    search: true,
    replace: true,
  },
  graph: {
    version: true,
    get: true,
    rebuild: true,
    parts: true,
    symbolAt: true,
    parseText: true,
    setDraft: true,
    hover: true,
    definition: true,
    references: true,
    complete: true,
    diagnostics: true,
  },
  history: {
    list: true,
    get: true,
    fileAt: true,
    treeAt: true,
    checkpoint: true,
    pin: true,
    planGoBack: true,
    goBack: true,
    undoOnly: true,
    writeHeld: true,
    storage: true,
    compare: true,
    likeNow: true,
  },
  notes: { list: true, add: true, edit: true, reply: true, remove: true, restore: true },
  agents: {
    catalog: true,
    detect: true,
    connected: true,
    connect: true,
    check: true,
    update: true,
    disconnect: true,
    models: true,
    signIn: true,
    install: true,
    pickProgram: true,
    forgetProgram: true,
    sessions: true,
    start: true,
    transcript: true,
    send: true,
    stop: true,
    retry: true,
    unqueue: true,
    sendQueued: true,
    find: true,
    output: true,
    allowances: true,
    takeBack: true,
    answer: true,
    setMode: true,
    setModel: true,
    rename: true,
    end: true,
    swarms: true,
    startSwarm: true,
    stopSwarm: true,
    clearSwarm: true,
    suggestSplit: true,
    planCopy: true,
    settleOverlap: true,
    conflict: true,
    settleConflict: true,
    mergeMember: true,
  },
  terminal: {
    shells: true,
    list: true,
    create: true,
    history: true,
    replay: true,
    write: true,
    received: true,
    resize: true,
    rename: true,
    restart: true,
    close: true,
  },
  git: {
    state: true,
    refresh: true,
    trust: true,
    init: true,
    setMe: true,
    change: true,
    choose: true,
    unchoose: true,
    choosePart: true,
    drop: true,
    dropPart: true,
    commit: true,
    uncommit: true,
    suggestMessage: true,
    branches: true,
    switchTo: true,
    renameBranch: true,
    removeBranch: true,
    merge: true,
    settle: true,
    finish: true,
    fetch: true,
    pull: true,
    push: true,
    addRemote: true,
    removeRemote: true,
    cancel: true,
    log: true,
    show: true,
    changeIn: true,
    revert: true,
    tag: true,
    blame: true,
    shelve: true,
    unshelve: true,
    dropShelf: true,
  },
  debug: {
    targets: true,
    targetFor: true,
    sessions: true,
    start: true,
    again: true,
    stop: true,
    clear: true,
    pause: true,
    goOn: true,
    step: true,
    runTo: true,
    stack: true,
    scopes: true,
    inside: true,
    setValue: true,
    evaluate: true,
    lines: true,
    type: true,
    breakpoints: true,
    setBreakpoint: true,
    removeBreakpoint: true,
    removeAllBreakpoints: true,
    moveBreakpoints: true,
    stopOnErrors: true,
  },
  updates: {
    state: true,
    look: true,
    get: true,
    restart: true,
    whatsNew: true,
  },
};

const own = (value: object, key: string) => Object.hasOwn(value, key);

export interface Call {
  domain: Domain;
  method: string;
  args: unknown[];
}
export function checkCall(domain: unknown, method: unknown, args: unknown): Call {
  if (typeof domain !== 'string' || typeof method !== 'string' || !Array.isArray(args)) {
    throw new AppError('bad-call', 'That call was malformed.');
  }
  if (!own(METHODS, domain) || !own(METHODS[domain as Domain], method)) {
    throw new AppError('no-method', `There's no ${domain.slice(0, 40)}.${method.slice(0, 40)}.`);
  }
  if (args.length > 8) throw new AppError('bad-call', 'That call has too many parts.');
  checkPlain(args, { left: 3_000_000, letters: 200_000_000 });
  return { domain: domain as Domain, method, args };
}

/** Texts, numbers, lists and plain objects. No names that could reach into how objects work. */
function checkPlain(value: unknown, room: { left: number; letters: number }, depth = 0): void {
  if (--room.left < 0 || depth > 24) throw new AppError('bad-call', 'That call is too big.');
  if (typeof value === 'string') {
    room.letters -= value.length;
    if (room.letters < 0) throw new AppError('bad-call', 'That call is too big.');
    return;
  }
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') {
      throw new AppError('bad-call', 'That call holds something unexpected.');
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) checkPlain(item, room, depth + 1);
    return;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== null && Object.getPrototypeOf(proto) !== null) {
    throw new AppError('bad-call', 'That call holds something unexpected.');
  }
  for (const key of Object.keys(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      throw new AppError('bad-call', 'That call holds something unexpected.');
    }
    checkPlain((value as Record<string, unknown>)[key], room, depth + 1);
  }
}
