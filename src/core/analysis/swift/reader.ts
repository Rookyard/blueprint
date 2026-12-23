import { swiftParts } from '../parts';
import type { LanguageReader } from '../readers';
import { files } from '../trees';
import { SwiftProject } from './links';
import { readSwift } from './read';
import { readySwift } from './ready';
import { scanSwift } from './scan';

export const reader: LanguageReader = {
  tree: {
    texts: true,
    ready: (text) => readySwift(text),
    // Both sides of an `#else` don't always make sense together.
    repairs: [(text) => (/#else/.test(text) ? readySwift(text, true) : undefined)],
    // Swift's `()` is nothing at all, and the grammar misses something in it.
    mayMiss: (text, at) => text[at - 1] === '(',
  },
  start: () => files(new SwiftProject(), readSwift, swiftParts),
  scan: scanSwift,
};
